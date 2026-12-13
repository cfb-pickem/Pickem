-- Picky's Losers Casino: live tables (Charlie 2026-12-12, "make multiplayer feel
-- like you're waiting for people's hands and can see how much they bet").
--
-- A shared blackjack table now plays in turn like a real one:
--   TURNS. After the deal (and insurance), seats act one at a time, lowest seat
--     first. Only the acting seat may hit / stand / double / split / surrender;
--     anyone else gets 'casino: wait for your turn'. Insurance stays all at once
--     (the dealer asks the whole table), as before.
--   TURN CLOCK. casino_bj_turn_secs() (20 s) per decision, from the later of the
--     phase start and the table's last move. When it runs out the seat stands
--     (every hand it has left) and the next seat gets a fresh clock, so one AFK
--     player costs the table one clock, never the whole night. Solo tables have
--     no clock, as before.
--   LAST MOVE. Every move (and a timeout) is written on the seat as
--     last_act {a, amt, at, n} so every screen can show "Hit", "Double 200",
--     "Timed out" as it happens. A new bet rebuilds the seat state, which clears it.
-- casino_bj_view adds what the felt needs: turn_seat / turn_ends_at / turn_secs /
-- bet_secs / server_now, and per seat: stack (wallet), locked (bet in for the
-- next hand), turn, last_act and net (payout minus everything staked) once settled.
-- casino_race_view adds each seat's stack (the race rail shows it).
-- Additive only: create or replace + new helpers, same signatures.

create or replace function public.casino_bj_turn_secs()
returns int language sql immutable as $$ select 20 $$;

-- The seat to act: lowest seat number that still has a hand to play.
create or replace function public.casino_bj_turn(p_table bigint, p_hand int)
returns public.casino_seats
language sql stable set search_path = public
as $$
  select s.* from public.casino_seats s
   where s.table_id = p_table and (s.state->>'hand')::int = p_hand
     and public.casino_bj_seat_active(s.state) is not null
   order by s.seat, s.id
   limit 1
$$;

-- When the current turn started: the later of the phase start and the last move
-- anyone at the table made this hand.
create or replace function public.casino_bj_turn_at(p_table bigint)
returns timestamptz
language sql stable set search_path = public
as $$
  select greatest(t.phase_at, (select max((s.state->>'acted_at')::timestamptz)
                                 from public.casino_seats s
                                where s.table_id = t.id and (s.state->>'hand')::int = t.hand_no))
    from public.casino_tables t where t.id = p_table
$$;

create or replace function public.casino_bj_last_act(p_state jsonb, p_action text, p_amount bigint)
returns jsonb
language sql stable set search_path = public
as $$
  select jsonb_build_object('a', p_action, 'amt', p_amount, 'at', now(),
                            'n', coalesce((p_state->'last_act'->>'n')::int, 0) + 1)
$$;

-- Advance whatever the clock says is due (20261212160500 + turns).
create or replace function public.casino_bj_tick(p_table bigint, p_shoe int[] default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; ts public.casino_seats; nb int; ns int; k int;
        secs int := (public.casino_bj_rules()->>'insurance_secs')::int;
begin
  for k in 1 .. 5 loop
    select * into t from public.casino_tables where id = p_table for update;
    if t.id is null then return; end if;
    if k = 1 then
      update public.casino_seats set left_at = now()
       where table_id = t.id and left_at is null and riding = 0 and last_seen < now() - interval '90 seconds';
    end if;
    if t.phase in ('betting', 'waiting') then
      select count(*) filter (where (state->>'hand')::int = t.hand_no + 1), count(*) into nb, ns
        from public.casino_seats where table_id = t.id and left_at is null;
      if nb > 0 and (nb >= ns or now() >= t.phase_at + interval '12 seconds') then
        perform public.casino_bj_deal_internal(t.id, p_shoe);
        continue;
      end if;
      return;
    elsif t.phase = 'insurance' then
      if not t.private and now() >= t.phase_at + make_interval(secs => secs) then
        update public.casino_seats
           set state = state || jsonb_build_object('ins', 0, 'last_act', public.casino_bj_last_act(state, 'timeout', null))
         where table_id = t.id and (state->>'hand')::int = t.hand_no and state->'ins' = 'null'::jsonb;
      end if;
      if not exists (select 1 from public.casino_seats where table_id = t.id and (state->>'hand')::int = t.hand_no
                       and state->'ins' = 'null'::jsonb) then
        perform public.casino_bj_after_insurance(t.id);
        continue;
      end if;
      return;
    elsif t.phase = 'playing' then
      ts := public.casino_bj_turn(t.id, t.hand_no);
      if ts.id is null then
        perform public.casino_bj_finish_table(t.id);
        continue;
      end if;
      if not t.private
         and public.casino_bj_turn_at(t.id) + make_interval(secs => public.casino_bj_turn_secs()) <= now() then
        -- out of time: stand every hand it has left; the next seat's clock starts now
        update public.casino_seats
           set state = jsonb_set(state, '{hands}',
                 (select jsonb_agg(x || '{"done": true}' order by n)
                    from jsonb_array_elements(state->'hands') with ordinality q(x, n)))
               || jsonb_build_object('acted_at', now(), 'last_act', public.casino_bj_last_act(state, 'timeout', null))
         where id = ts.id;
        continue;
      end if;
      return;
    elsif t.phase = 'done' then
      if now() >= t.phase_at + interval '4 seconds' then
        update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
        continue;
      end if;
      return;
    else
      return;
    end if;
  end loop;
end $$;

-- What p_uid may see (20261212160500 + the live-table fields).
create or replace function public.casino_bj_view(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare t public.casino_tables; me public.casino_seats; ts public.casino_seats; bal bigint; phase text; dealer int[];
        rules jsonb := public.casino_bj_rules(); turn_ends timestamptz;
        nb int; ends timestamptz; a int; h jsonb; cards int[]; mine boolean; nh int; st jsonb; len int; pos int;
        can jsonb := jsonb_build_object('bet', false, 'hit', false, 'stand', false, 'double', false, 'split', false,
                                        'surrender', false, 'insurance', false, 'no_insurance', false, 'even_money', false);
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = t.id and user_id = p_uid and left_at is null;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  phase := case when t.phase = 'waiting' then 'betting' else t.phase end;
  dealer := public.casino_bj_ints(t.state->'dealer');
  mine := me.id is not null and (me.state->>'hand')::int = t.hand_no and t.hand_no > 0;
  st := t.state;
  if phase = 'betting' then
    select count(*) into nb from public.casino_seats
     where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
    if nb > 0 and not t.private then ends := t.phase_at + interval '12 seconds'; end if;
    if me.id is not null and (me.state->>'hand')::int is distinct from t.hand_no + 1 and bal >= 1 then
      can := can || '{"bet": true}';
    end if;
  elsif phase = 'insurance' then
    if not t.private then ends := t.phase_at + make_interval(secs => (rules->>'insurance_secs')::int); end if;
    if mine and me.state->'ins' = 'null'::jsonb then
      h := me.state->'hands'->0;
      cards := public.casino_bj_ints(h->'cards');
      can := can || jsonb_build_object('no_insurance', true,
        'insurance', bal >= (h->>'bet')::bigint / 2 and (h->>'bet')::bigint / 2 >= 1 and not public.casino_bj_natural(cards),
        'even_money', public.casino_bj_natural(cards));
    end if;
  elsif phase = 'playing' then
    ts := public.casino_bj_turn(t.id, t.hand_no);
    a := case when mine and ts.id = me.id then public.casino_bj_seat_active(me.state) end;
    if not t.private and ts.id is not null then
      turn_ends := public.casino_bj_turn_at(t.id) + make_interval(secs => public.casino_bj_turn_secs());
      ends := turn_ends;
    end if;
    if a is not null then
      h := me.state->'hands'->a;
      cards := public.casino_bj_ints(h->'cards');
      nh := jsonb_array_length(me.state->'hands');
      can := can || jsonb_build_object(
        'hit', true,
        'stand', true,
        'double', cardinality(cards) = 2 and not coalesce((h->>'split_aces')::boolean, false)
                  and (not coalesce((h->>'split')::boolean, false) or (rules->>'das')::boolean)
                  and bal >= (h->>'bet')::bigint,
        'split', public.casino_bj_can_split2(h, nh) and bal >= (h->>'bet')::bigint,
        'surrender', (rules->>'surrender')::boolean and cardinality(cards) = 2 and nh = 1
                     and not coalesce((h->>'split')::boolean, false));
    end if;
  elsif phase = 'done' then
    ends := t.phase_at + interval '4 seconds';
  end if;
  len := coalesce(jsonb_array_length(st->'deck'), 0);
  pos := coalesce((st->>'pos')::int, 0);

  return jsonb_build_object(
    'table_id', t.id,
    'solo', t.private,
    'phase', phase,
    'phase_ends_at', ends,
    'hand_no', t.hand_no,
    'server_now', now(),
    'turn_seat', ts.seat,
    'turn_ends_at', turn_ends,
    'turn_secs', public.casino_bj_turn_secs(),
    'bet_secs', 12,
    'insurance_secs', (rules->>'insurance_secs')::int,
    'rules', rules - 'pp' - 't3' || jsonb_build_object('pp', rules->'pp', 't3', rules->'t3'),
    'shoe', jsonb_build_object('decks', (rules->>'decks')::int, 'total', len, 'left', greatest(len - pos, 0),
              'dealt', pos, 'cut', st->'cut', 'shoe_no', coalesce((st->>'shoe_no')::int, 0),
              'past_cut', st->>'cut' is not null and pos >= (st->>'cut')::int,
              'new_shoe', coalesce((st->>'new_shoe')::boolean, false),
              'discards', case when phase in ('playing', 'insurance') then coalesce((st->>'hand_pos')::int, 0) else pos end),
    'dealer', case
      when t.hand_no = 0 or cardinality(dealer) = 0 then jsonb_build_object('cards', '[]'::jsonb, 'total', 0)
      when phase in ('playing', 'insurance') then jsonb_build_object('cards', jsonb_build_array(dealer[1], null), 'total', public.casino_bj_total(dealer[1:1]))
      else jsonb_build_object('cards', to_jsonb(dealer), 'total', public.casino_bj_total(dealer),
                              'blackjack', public.casino_bj_natural(dealer)) end,
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', s.seat,
        'name', s.name,
        'me', s.user_id = p_uid,
        'stack', (select w.balance from public.casino_wallets w where w.user_id = s.user_id),
        'locked', coalesce((s.state->>'hand')::int = t.hand_no + 1, false),
        'turn', ts.id is not null and s.id = ts.id,
        'bet', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1)
                    then coalesce((s.state->>'bet')::bigint, 0) else 0 end,
        'side', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1) then coalesce(s.state->'side', '{}'::jsonb) else '{}'::jsonb end,
        'side_res', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'side_res' else null end,
        'insurance', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins' else null end,
        'ins_payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins_payout' else null end,
        'last_act', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'last_act' else null end,
        'hands', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                      then coalesce((select jsonb_agg(public.casino_bj_hand_view(x) order by n)
                                       from jsonb_array_elements(s.state->'hands') with ordinality q(x, n)), '[]'::jsonb)
                      else '[]'::jsonb end,
        'active', case when phase = 'playing' and (s.state->>'hand')::int = t.hand_no
                       then public.casino_bj_seat_active(s.state) end,
        'payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                       then coalesce(s.state->'payout', 'null'::jsonb) else 'null'::jsonb end,
        'net', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 and jsonb_typeof(s.state->'payout') = 'number'
                    then (s.state->>'payout')::bigint
                         - (select coalesce(sum((x->>'bet')::bigint), 0) from jsonb_array_elements(s.state->'hands') x)
                         - coalesce((s.state->>'ins')::bigint, 0)
                         - coalesce((s.state->'side'->>'pp')::bigint, 0) - coalesce((s.state->'side'->>'t3')::bigint, 0) end)
        order by s.seat)
        from public.casino_seats s where s.table_id = t.id and s.left_at is null), '[]'::jsonb),
    'can', can,
    'balance', bal);
end $$;

-- Every action on the caller's seat (20261212160500 + turns + last_act).
create or replace function public.casino_bj_move(p_uid uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables; st jsonb; hands jsonb; a int; h jsonb; h2 jsonb; rules jsonb := public.casino_bj_rules();
        cards int[]; c int; bet bigint; aces boolean; k text; note jsonb; nh int; ins bigint; amt bigint;
begin
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id for update;
  if (me.state->>'hand')::int is distinct from t.hand_no or t.phase not in ('playing', 'insurance') then
    raise exception 'casino: no hand in play' using errcode = 'P0001';
  end if;
  note := jsonb_build_object('table', t.id, 'hand', t.hand_no, 'kind', p_action);
  hands := me.state->'hands';

  if t.phase = 'insurance' then
    if me.state->'ins' <> 'null'::jsonb then raise exception 'casino: you already answered' using errcode = 'P0001'; end if;
    h := hands->0;
    cards := public.casino_bj_ints(h->'cards');
    bet := (h->>'bet')::bigint;
    if p_action = 'insurance' then
      ins := bet / 2;
      if ins < 1 then raise exception 'casino: bet at least 2 to insure' using errcode = 'P0001'; end if;
      if public.casino_bj_natural(cards) then raise exception 'casino: take even money instead' using errcode = 'P0001'; end if;
      perform public.casino_seat_stake(me.id, ins, note);
      update public.casino_seats set state = state || jsonb_build_object('ins', ins, 'acted_at', now(),
               'last_act', public.casino_bj_last_act(state, 'insurance', ins)) where id = me.id;
    elsif p_action = 'no_insurance' then
      update public.casino_seats set state = state || jsonb_build_object('ins', 0, 'acted_at', now(),
               'last_act', public.casino_bj_last_act(state, 'no_insurance', null)) where id = me.id;
    elsif p_action = 'even_money' then
      if not public.casino_bj_natural(cards) then raise exception 'casino: even money is for a blackjack' using errcode = 'P0001'; end if;
      update public.casino_seats
         set state = state || jsonb_build_object('ins', 0, 'acted_at', now(),
               'last_act', public.casino_bj_last_act(state, 'even_money', null),
               'hands', jsonb_set(hands, '{0}', h || '{"even_money": true, "done": true}'))
       where id = me.id;
    else
      raise exception 'casino: insurance first: take it or not' using errcode = 'P0001';
    end if;
    perform public.casino_bj_tick(t.id);
    return public.casino_bj_view(t.id, p_uid);
  end if;

  a := public.casino_bj_seat_active(me.state);
  if a is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  if (public.casino_bj_turn(t.id, t.hand_no)).id is distinct from me.id then
    raise exception 'casino: wait for your turn' using errcode = 'P0001';
  end if;
  st := t.state;
  nh := jsonb_array_length(hands);
  h := hands->a;
  cards := public.casino_bj_ints(h->'cards');
  bet := (h->>'bet')::bigint;

  if p_action = 'hit' then
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    cards := cards || c;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards), 'done', public.casino_bj_total(cards) >= 21));
  elsif p_action = 'stand' then
    hands := jsonb_set(hands, array[a::text], h || '{"done": true}');
  elsif p_action = 'double' then
    if cardinality(cards) <> 2 or coalesce((h->>'split_aces')::boolean, false)
       or (coalesce((h->>'split')::boolean, false) and not (rules->>'das')::boolean) then
      raise exception 'casino: can''t double now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    amt := bet;
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards || c), 'bet', bet * 2, 'doubled', true, 'done', true));
  elsif p_action = 'surrender' then
    if not (rules->>'surrender')::boolean or cardinality(cards) <> 2 or nh <> 1 or coalesce((h->>'split')::boolean, false) then
      raise exception 'casino: can''t surrender now' using errcode = 'P0001';
    end if;
    hands := jsonb_set(hands, array[a::text], h || '{"surrendered": true, "done": true}');
  elsif p_action = 'split' then
    if not public.casino_bj_can_split2(h, nh) then
      raise exception 'casino: can''t split now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    amt := bet;
    aces := cards[1] % 13 = 0;
    -- hand 1 draws its second card, then the new hand, straight away (dealing order)
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    h := h || jsonb_build_object('cards', jsonb_build_array(cards[1], c), 'split', true, 'split_aces', aces,
                                 'done', aces or public.casino_bj_total(array[cards[1], c]) >= 21);
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    h2 := h || jsonb_build_object('cards', jsonb_build_array(cards[2], c),
                                  'done', aces or public.casino_bj_total(array[cards[2], c]) >= 21);
    hands := (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 < a)
             || jsonb_build_array(h, h2)
             || (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(hands) with ordinality q(x, n) where n - 1 > a);
  else
    k := case when p_action ~ '^[a-z_]{1,14}$' then replace(p_action, '_', ' ') else 'do that' end;
    raise exception 'casino: can''t % now', k using errcode = 'P0001';
  end if;

  update public.casino_seats
     set state = state || jsonb_build_object('hands', hands, 'acted_at', now(),
                                             'last_act', public.casino_bj_last_act(me.state, p_action, amt))
   where id = me.id;
  update public.casino_tables set state = st, updated_at = now() where id = t.id;
  perform public.casino_bj_tick(t.id);
  return public.casino_bj_view(t.id, p_uid);
end $$;

-- The race table's view (20261210170600) + each seat's chip stack for the rail.
create or replace function public.casino_race_view(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare t public.casino_tables; bets jsonb; lr jsonb; me public.casino_seats;
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = p_table and user_id = p_uid and left_at is null;
  if t.phase = 'betting' then
    select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid,
             'horse', (public.casino_race_seat_bets(s.state)->0->'horses'->>0)::int,
             'bets', public.casino_race_seat_bets(s.state), 'bet', s.riding,
             'ready', coalesce((s.state->>'ready')::boolean, false), 'payout', null) order by s.seat), '[]'::jsonb)
      into bets
      from public.casino_seats s
     where s.table_id = t.id and s.left_at is null and s.riding > 0 and (s.state->>'race_no')::int = t.hand_no;
  else
    select coalesce(jsonb_agg((r - 'uid' - 'seat_id') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
      into bets from jsonb_array_elements(coalesce(t.state->'results', '[]'::jsonb)) r;
  end if;
  lr := t.state->'last_result';
  if jsonb_typeof(lr) = 'object' then
    lr := lr || jsonb_build_object('bets', (
      select coalesce(jsonb_agg((r - 'uid' - 'seat_id') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
        from jsonb_array_elements(coalesce(lr->'bets', '[]'::jsonb)) r));
  else
    lr := null;
  end if;
  return jsonb_build_object(
    'table_id', t.id, 'solo', t.private, 'phase', t.phase,
    'phase_ends_at', case when t.phase_at = 'infinity' then null else t.phase_at end,
    'server_now', now(), 'race_no', t.hand_no, 'race_secs', 64,
    'horses', t.state->'horses',
    'odds', coalesce(t.state->'odds', case when t.state->'horses' is not null then public.casino_race_odds(t.state->'horses') end),
    'seed', case when t.phase = 'betting' then null else t.state->'seed' end,
    'order', case when t.phase = 'betting' then null else t.state->'order' end,
    'settled', not coalesce((t.state->>'unsettled')::boolean, false),
    'bets', bets,
    'seats', (select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid,
                'stack', (select w.balance from public.casino_wallets w where w.user_id = s.user_id))
                order by s.seat), '[]'::jsonb)
                from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'seat_count', (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'my_seat', me.seat, 'riding', coalesce(me.riding, 0),
    'last_result', lr,
    'balance', (select balance from public.casino_wallets where user_id = p_uid));
end $$;

revoke execute on function public.casino_bj_turn_secs() from public, anon, authenticated;
revoke execute on function public.casino_bj_turn(bigint, int) from public, anon, authenticated;
revoke execute on function public.casino_bj_turn_at(bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_last_act(jsonb, text, bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_tick(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_bj_move(uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_race_view(bigint, uuid) from public, anon, authenticated;
