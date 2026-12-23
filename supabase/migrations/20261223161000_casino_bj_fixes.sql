-- Blackjack fixes from the 2026-12-23 bug hunt (findings BJ-1, BJ-2, BJ-3, BJ-9).
--
-- The page deals one card at a time (js/casino/pace.js), so at a full table the
-- opening deal takes up to 9 seconds. The insurance and turn clocks used to start
-- with the first card and could run out before the buttons came up. Now they start
-- when the deal has landed, and the pause after a hand grows with the cards still
-- to come. Nothing is dealt faster and nothing stored changes shape.

-- Seconds the page needs before the first decision of the phase t is in: the scoop,
-- a shuffle, two rounds of cards and the peek. After insurance only the peek is left.
create or replace function public.casino_bj_deal_secs(p_table bigint)
returns numeric
language sql stable set search_path = public
as $$
  select case when t.phase = 'playing' and up = 0 then 0.9
              else 1.7 + 0.45 * (2 * n + 2)
                   + case when coalesce((t.state->>'new_shoe')::boolean, false) then 1.9 else 0 end
                   + case when up >= 9 then 0.9 else 0 end end
    from (select tt.*, coalesce((tt.state->'dealer'->>0)::int % 13, 1) as up,
                 (select count(*) from public.casino_seats s
                   where s.table_id = tt.id and (s.state->>'hand')::int = tt.hand_no) as n
            from public.casino_tables tt where tt.id = p_table) t
$$;

-- Seconds a settled hand stays up: the dealer's cards, the chips paid seat by seat,
-- then time to read it. Never under the old 4. A hand that ended on the deal (nobody
-- had a move) still has all of its opening cards to come.
create or replace function public.casino_bj_done_secs(p_table bigint)
returns numeric
language sql stable set search_path = public
as $$
  select greatest(4, 2.74 + 0.45 * jsonb_array_length(coalesce(t.state->'dealer', '[]'::jsonb)) + 0.26 * count(s.id))
         + case when count(s.state->>'acted_at') = 0 and coalesce((t.state->'dealer'->>0)::int % 13, 0) <> 0
                then public.casino_bj_deal_secs(t.id) else 0 end
    from public.casino_tables t
    left join public.casino_seats s on s.table_id = t.id and (s.state->>'hand')::int = t.hand_no
   where t.id = p_table group by t.id
$$;
revoke execute on function public.casino_bj_deal_secs(bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_done_secs(bigint) from public, anon, authenticated;

-- the turn clock: from the end of the deal, or the last move
CREATE OR REPLACE FUNCTION public.casino_bj_turn_at(p_table bigint)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select greatest(t.phase_at + make_interval(secs => public.casino_bj_deal_secs(t.id)), (select max((s.state->>'acted_at')::timestamptz)
                                 from public.casino_seats s
                                where s.table_id = t.id and (s.state->>'hand')::int = t.hand_no))
    from public.casino_tables t where t.id = p_table
$function$;

-- insurance and the pause between hands
CREATE OR REPLACE FUNCTION public.casino_bj_tick(p_table bigint, p_shoe integer[] DEFAULT NULL::integer[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      if not t.private and now() >= t.phase_at + make_interval(secs => secs + public.casino_bj_deal_secs(t.id)) then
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
      if now() >= t.phase_at + make_interval(secs => public.casino_bj_done_secs(t.id)) then
        update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
        continue;
      end if;
      return;
    else
      return;
    end if;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.casino_bj_view(p_table bigint, p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    if not t.private then ends := t.phase_at + make_interval(secs => (rules->>'insurance_secs')::int + public.casino_bj_deal_secs(t.id)); end if;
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
    ends := t.phase_at + make_interval(secs => public.casino_bj_done_secs(t.id));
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
end $function$;

-- two side bets over the room's limit get a refusal that says so
CREATE OR REPLACE FUNCTION public.casino_bj_place2(p_uid uuid, p_bet bigint, p_pp bigint, p_t3 bigint, p_shoe integer[] DEFAULT NULL::integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.casino_seats; t public.casino_tables; pp bigint := coalesce(p_pp, 0); t3 bigint := coalesce(p_t3, 0);
begin
  if pp < 0 or t3 < 0 or pp > p_bet or t3 > p_bet then
    raise exception 'casino: a side bet is 0 up to your main bet' using errcode = 'P0001';
  end if;
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id, p_shoe);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id;
  if me.left_at is not null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  if t.phase not in ('betting', 'waiting') then raise exception 'casino: bets are closed' using errcode = 'P0001'; end if;
  if (me.state->>'hand')::int = t.hand_no + 1 then raise exception 'casino: you already bet' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_seats
                  where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1) then
    update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
  end if;
  -- the main bet goes through the room's limits by itself, then the side bets
  perform public.casino_seat_stake(me.id, coalesce(p_bet, 0), jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'bet'));
  if pp + t3 > 0 then
    if pp + t3 > public.casino_bet_cap() and public.casino_my_room(p_uid) not in ('high', 'tenm', 'vegas', 'evil') then
      raise exception 'casino: both side bets together can be up to 50,000 here' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, pp + t3, jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'side',
      'pp', pp, 't3', t3));
  end if;
  update public.casino_seats
     set state = jsonb_build_object('hand', t.hand_no + 1, 'bet', p_bet, 'side', jsonb_build_object('pp', pp, 't3', t3),
                                    'hands', '[]'::jsonb, 'payout', null, 'acted_at', null)
   where id = me.id;
  perform public.casino_bj_tick(t.id, p_shoe);
  return public.casino_bj_view(t.id, p_uid);
end $function$;

-- the $10 Million Club's minimum is for the bet that opens the hand, like Vegas
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare rm text := public.casino_my_room(p_uid); mn bigint; stake bigint;
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and rm not in ('high', 'tenm', 'vegas', 'evil')) then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room or Vegas)' using errcode = 'P0001';
  end if;
  -- a blackjack double, split, insurance or side bet rides on a hand that already met it
  if rm = 'tenm' and not (p_game = 'blackjack' and coalesce(p_note->>'kind', 'bet') <> 'bet')
     and p_bet < (public.casino_vip_cfg()->>'tenm_min')::bigint then
    raise exception 'casino: the $10 Million Club''s smallest bet is a diamond (100,000)' using errcode = 'P0001';
  end if;
  -- Vegas and Evil Picky's: 5,000 minimum per hand / spin / ticket. What counts is
  -- the stake that opens the round; a blackjack double, split, insurance or side
  -- bet rides on a hand that already met it. Craps and hold'em count what is
  -- already on the felt / at the table plus the new chips. Nobody gets stuck: the
  -- room needs 100,000, so 5,000 is always there.
  if rm in ('vegas', 'evil') then
    mn := (public.casino_vip_cfg()->>'vip_min')::bigint;
    stake := case
      when p_game = 'blackjack' then case when coalesce(p_note->>'kind', 'bet') = 'bet' then p_bet end
      when p_game = 'craps' then p_bet + coalesce((select r.bet from public.casino_rounds r
                                   where r.user_id = p_uid and r.game = 'craps' and r.status = 'open'), 0)
      when p_game = 'holdem' then p_bet + coalesce((select sum(s.riding) from public.casino_seats s
                                   where s.user_id = p_uid and s.game = 'holdem' and s.left_at is null), 0)
      else p_bet end;
    if stake is not null and stake < mn then
      raise exception 'casino: Table minimum in % is %', case rm when 'vegas' then 'Vegas' else 'Evil Picky''s Casino' end,
        to_char(mn, 'FM999,999,999') using errcode = 'P0001';
    end if;
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $$;
