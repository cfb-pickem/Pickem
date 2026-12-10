-- Picky's Losers Casino: blackjack at shared tables (1 to 6 seats; solo is a
-- private one-seat table). Built on the core's casino_tables / casino_seats.
--
-- Every card is dealt and every chip settled here; js/casino/blackjack.js only
-- draws what these functions return. js/casino/blackjackLogic.js mirrors the
-- arithmetic and the table engine, and tools/casino/sql/blackjack.test.sql holds
-- the shared vectors both implementations are tested against.
--
-- House rules: a fresh 6-deck shoe shuffled in SQL for each hand (shoe values
-- 0..311, card = v % 52, rank = card % 13 with 0 = A). Deal order: every seat
-- that bet (seat order), dealer up, every seat again, dealer hole. Dealer stands
-- on all 17s and peeks: a dealer blackjack ends the hand on the deal (player
-- blackjack pushes, everything else loses the original bet). Blackjack pays 3:2
-- (bet + floor(bet*3/2)). Double on any first two cards (after a split too, not
-- split aces): one more bet, one card, stand. Split once on equal blackjack
-- value (K+Q splits); split aces get one card each; 21 on a split hand pays 1:1.
-- No insurance, no surrender. The dealer only draws when some hand at the table
-- is still live (not bust, not a blackjack).
--
-- Table phases (casino_tables.phase / phase_at):
--   betting  ('waiting' on a brand-new table means the same). phase_at = when
--            betting opened, then when the first bet landed. Deals as soon as
--            every seated player has bet, or 12 s after the first bet (seats
--            that didn't bet sit the hand out). A private table deals on its bet.
--   playing  phase_at = the deal. Everyone plays their own hands at once; draws
--            are serialized by the table row lock. A seat that hasn't acted for
--            20 s (since the deal or its last action) is stood (public tables
--            only). When every hand is done the dealer plays and every seat
--            settles through casino_seat_settle.
--   done     phase_at = settlement. Results stay up 4 s, then betting again. A
--            private table skips this and reopens betting at once.
-- No cron: casino_bj_tick() runs at the start of every public RPC under
-- SELECT ... FOR UPDATE on the table row. It also stands up seats idle 90 s with
-- nothing riding.
--
-- casino_tables.state = {deck, pos, dealer}: never leaves the server.
-- casino_seats.state  = {hand, bet, hands: [{cards, bet, done, doubled, split,
--   split_aces, result, payout}], payout, acted_at}. hand = the table hand_no the
--   seat bet into (hand_no + 1 while the bet waits for the deal).
--
-- Public: casino_bj_state(), casino_bj_bet(bigint), casino_bj_act(text); seating
-- is the core's casino_sit('blackjack', ...) / casino_leave('blackjack').
-- Internal (no API EXECUTE) and stackable for tests: casino_bj_tick(table, shoe),
-- casino_bj_deal_internal(table, shoe), casino_bj_place(uid, bet, shoe),
-- casino_bj_move(uid, action), plus the pure helpers.
-- Additive only, safe to re-run; rows are never removed, only flagged.

-- ---------- pure helpers ---------------------------------------------------

create or replace function public.casino_bj_value(p_card int)
returns int language sql immutable set search_path = public as $$
  select case when p_card % 13 = 0 then 11 when p_card % 13 >= 9 then 10 else p_card % 13 + 1 end
$$;

-- Aces at eleven, demoted one at a time while over 21. Same loop as handTotal().
create or replace function public.casino_bj_count(p_cards int[], out total int, out aces int)
language plpgsql immutable set search_path = public as $$
declare c int; v int;
begin
  total := 0; aces := 0;
  foreach c in array coalesce(p_cards, '{}'::int[]) loop
    v := public.casino_bj_value(c);
    total := total + v;
    if v = 11 then aces := aces + 1; end if;
  end loop;
  while total > 21 and aces > 0 loop total := total - 10; aces := aces - 1; end loop;
end $$;

create or replace function public.casino_bj_total(p_cards int[])
returns int language sql immutable set search_path = public as $$
  select (public.casino_bj_count(p_cards)).total
$$;

create or replace function public.casino_bj_soft(p_cards int[])
returns boolean language sql immutable set search_path = public as $$
  select (public.casino_bj_count(p_cards)).aces > 0
$$;

create or replace function public.casino_bj_natural(p_cards int[])
returns boolean language sql immutable set search_path = public as $$
  select coalesce(cardinality(p_cards), 0) = 2 and public.casino_bj_total(p_cards) = 21
$$;

create or replace function public.casino_bj_can_split(p_cards int[])
returns boolean language sql immutable set search_path = public as $$
  select coalesce(cardinality(p_cards), 0) = 2
     and public.casino_bj_value(p_cards[1]) = public.casino_bj_value(p_cards[2])
$$;

-- Dealer draws from p_next (in order, already % 52) to 17 and stands on all 17s.
create or replace function public.casino_bj_dealer_play(p_dealer int[], p_next int[])
returns int[] language plpgsql immutable set search_path = public as $$
declare hand int[] := p_dealer; i int := 1;
begin
  while public.casino_bj_total(hand) < 17 loop
    if i > coalesce(cardinality(p_next), 0) then
      raise exception 'casino: shoe ran out' using errcode = 'P0001';
    end if;
    hand := hand || p_next[i];
    i := i + 1;
  end loop;
  return hand;
end $$;

-- One hand against the final dealer hand. p_bet is the hand's whole stake.
-- Returns {"result", "payout"}; payout is what goes back to the wallet.
create or replace function public.casino_bj_settle_hand(p_cards int[], p_bet bigint, p_split boolean, p_dealer int[])
returns jsonb language plpgsql immutable set search_path = public as $$
declare p int := public.casino_bj_total(p_cards); d int := public.casino_bj_total(p_dealer);
        pbj boolean := not coalesce(p_split, false) and public.casino_bj_natural(p_cards);
        dbj boolean := public.casino_bj_natural(p_dealer);
begin
  if p > 21 then return jsonb_build_object('result', 'bust', 'payout', 0); end if;
  if pbj and dbj then return jsonb_build_object('result', 'push', 'payout', p_bet); end if;
  if dbj then return jsonb_build_object('result', 'lose', 'payout', 0); end if;
  if pbj then return jsonb_build_object('result', 'blackjack', 'payout', p_bet + (p_bet * 3) / 2); end if;
  if d > 21 or p > d then return jsonb_build_object('result', 'win', 'payout', p_bet * 2); end if;
  if p = d then return jsonb_build_object('result', 'push', 'payout', p_bet); end if;
  return jsonb_build_object('result', 'lose', 'payout', 0);
end $$;

create or replace function public.casino_bj_ints(p jsonb)
returns int[] language sql immutable set search_path = public as $$
  select coalesce(array(select (x)::int from jsonb_array_elements_text(coalesce(p, '[]'::jsonb)) with ordinality t(x, n) order by n), '{}'::int[])
$$;

-- Next card off a shoe state {deck, pos}.
create or replace function public.casino_bj_draw(inout st jsonb, out card int)
language plpgsql immutable set search_path = public as $$
declare pos int := (st->>'pos')::int;
begin
  if pos >= jsonb_array_length(st->'deck') then
    raise exception 'casino: shoe ran out' using errcode = 'P0001';
  end if;
  card := (st->'deck'->>pos)::int % 52;
  st := jsonb_set(st, '{pos}', to_jsonb(pos + 1));
end $$;

-- Index of the seat's first unfinished hand, or null.
create or replace function public.casino_bj_seat_active(p_seat_state jsonb)
returns int language sql immutable set search_path = public as $$
  select (n - 1)::int from jsonb_array_elements(coalesce(p_seat_state->'hands', '[]'::jsonb)) with ordinality t(x, n)
   where not (x->>'done')::boolean order by n limit 1
$$;

-- Live (not bust, not a blackjack): the dealer has to play against it.
create or replace function public.casino_bj_hand_live(p_hand jsonb)
returns boolean language sql immutable set search_path = public as $$
  select public.casino_bj_total(public.casino_bj_ints(p_hand->'cards')) <= 21
     and not (not (p_hand->>'split')::boolean and public.casino_bj_natural(public.casino_bj_ints(p_hand->'cards')))
$$;

create or replace function public.casino_bj_hand_view(p_hand jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'cards', p_hand->'cards',
    'bet', (p_hand->>'bet')::bigint,
    'total', public.casino_bj_total(public.casino_bj_ints(p_hand->'cards')),
    'soft', public.casino_bj_soft(public.casino_bj_ints(p_hand->'cards')),
    'done', (p_hand->>'done')::boolean,
    'doubled', (p_hand->>'doubled')::boolean,
    'result', coalesce(p_hand->'result', 'null'::jsonb),
    'payout', coalesce(p_hand->'payout', 'null'::jsonb))
$$;

create or replace function public.casino_bj_shuffle()
returns int[] language sql volatile set search_path = public as $$
  select array_agg(i order by random()) from generate_series(0, 311) i
$$;

-- ---------- the table engine (internal) ----------------------------------------

-- Dealer plays (if anything is live) and every seat in the hand settles.
create or replace function public.casino_bj_finish_table(p_table bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; st jsonb; dealer int[]; final int[]; rest int[]; pos int;
        s public.casino_seats; hands jsonb; h jsonb; r jsonb; i int; total bigint; rel bigint;
begin
  select * into t from public.casino_tables where id = p_table for update;
  if t.phase <> 'playing' then return; end if;
  st := t.state;
  dealer := public.casino_bj_ints(st->'dealer');
  if exists (select 1 from public.casino_seats s2, jsonb_array_elements(s2.state->'hands') x
              where s2.table_id = t.id and (s2.state->>'hand')::int = t.hand_no and public.casino_bj_hand_live(x)) then
    pos := (st->>'pos')::int;
    rest := array(select (x)::int % 52 from jsonb_array_elements_text(st->'deck') with ordinality q(x, n)
                   where n > pos order by n);
    final := public.casino_bj_dealer_play(dealer, rest);
    st := jsonb_set(st, '{pos}', to_jsonb(pos + cardinality(final) - cardinality(dealer)));
    dealer := final;
    st := jsonb_set(st, '{dealer}', to_jsonb(dealer));
  end if;
  -- Every seat that played this hand, including one that has since stood up.
  for s in select * from public.casino_seats
            where table_id = t.id and (state->>'hand')::int = t.hand_no
              and jsonb_array_length(coalesce(state->'hands', '[]'::jsonb)) > 0
            order by seat, id loop
    hands := s.state->'hands'; total := 0; rel := 0;
    for i in 0 .. jsonb_array_length(hands) - 1 loop
      h := hands->i;
      r := public.casino_bj_settle_hand(public.casino_bj_ints(h->'cards'), (h->>'bet')::bigint, (h->>'split')::boolean, dealer);
      hands := jsonb_set(hands, array[i::text], h || r || '{"done": true}');
      total := total + (r->>'payout')::bigint;
      rel := rel + (h->>'bet')::bigint;
    end loop;
    update public.casino_seats set state = state || jsonb_build_object('hands', hands, 'payout', total) where id = s.id;
    perform public.casino_seat_settle(s.id, rel, total,
      jsonb_build_object('table', t.id, 'hand', t.hand_no, 'kind', 'payout'));
  end loop;
  update public.casino_tables
     set state = st, phase = case when t.private then 'betting' else 'done' end, phase_at = now(), updated_at = now()
   where id = t.id;
end $$;

-- Deal hand_no + 1 from p_shoe to every live seat that bet into it.
create or replace function public.casino_bj_deal_internal(p_table bigint, p_shoe int[])
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; st jsonb; ids bigint[]; bets bigint[]; c1 int[] := '{}'; c2 int[] := '{}';
        up int; hole int; c int; i int; n int; dbj boolean;
begin
  select * into t from public.casino_tables where id = p_table for update;
  if t.id is null or t.game <> 'blackjack' then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  if t.phase not in ('betting', 'waiting') then raise exception 'casino: bets are closed' using errcode = 'P0001'; end if;
  select array_agg(id order by seat), array_agg((state->>'bet')::bigint order by seat) into ids, bets
    from public.casino_seats
   where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
  n := coalesce(cardinality(ids), 0);
  if n = 0 then raise exception 'casino: no bets on the table' using errcode = 'P0001'; end if;

  st := jsonb_build_object('deck', to_jsonb(p_shoe), 'pos', 0);
  for i in 1 .. n loop select d.st, d.card into st, c from public.casino_bj_draw(st) d; c1 := c1 || c; end loop;
  select d.st, d.card into st, up from public.casino_bj_draw(st) d;
  for i in 1 .. n loop select d.st, d.card into st, c from public.casino_bj_draw(st) d; c2 := c2 || c; end loop;
  select d.st, d.card into st, hole from public.casino_bj_draw(st) d;
  dbj := public.casino_bj_natural(array[up, hole]);   -- the peek

  for i in 1 .. n loop
    update public.casino_seats
       set state = state || jsonb_build_object(
             'hands', jsonb_build_array(jsonb_build_object(
               'cards', jsonb_build_array(c1[i], c2[i]), 'bet', bets[i],
               'done', dbj or public.casino_bj_total(array[c1[i], c2[i]]) >= 21,
               'doubled', false, 'split', false, 'split_aces', false, 'result', null, 'payout', null)),
             'payout', null, 'acted_at', null)
     where id = ids[i];
  end loop;
  update public.casino_tables
     set hand_no = t.hand_no + 1, phase = 'playing', phase_at = now(), updated_at = now(),
         state = st || jsonb_build_object('dealer', jsonb_build_array(up, hole))
   where id = t.id;
  if not exists (select 1 from public.casino_seats
                  where table_id = t.id and (state->>'hand')::int = t.hand_no + 1
                    and public.casino_bj_seat_active(state) is not null) then
    perform public.casino_bj_finish_table(t.id);
  end if;
end $$;

-- Advance whatever the clock says is due. Locks the table row. p_shoe stacks the
-- deal if one happens (tests); null shuffles a fresh shoe.
create or replace function public.casino_bj_tick(p_table bigint, p_shoe int[] default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; nb int; ns int; k int;
begin
  for k in 1 .. 4 loop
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
        perform public.casino_bj_deal_internal(t.id, coalesce(p_shoe, public.casino_bj_shuffle()));
        continue;
      end if;
      return;
    elsif t.phase = 'playing' then
      if not t.private then
        update public.casino_seats
           set state = jsonb_set(state, '{hands}',
                 (select jsonb_agg(x || '{"done": true}' order by n)
                    from jsonb_array_elements(state->'hands') with ordinality q(x, n)))
         where table_id = t.id and (state->>'hand')::int = t.hand_no
           and public.casino_bj_seat_active(state) is not null
           and greatest(t.phase_at, (state->>'acted_at')::timestamptz) + interval '20 seconds' <= now();
      end if;
      if not exists (select 1 from public.casino_seats
                      where table_id = t.id and (state->>'hand')::int = t.hand_no
                        and public.casino_bj_seat_active(state) is not null) then
        perform public.casino_bj_finish_table(t.id);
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

-- What p_uid may see of the table: every seat's cards (public in blackjack),
-- never the shoe, never the hole card while hands are being played.
create or replace function public.casino_bj_view(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare t public.casino_tables; me public.casino_seats; bal bigint; phase text; dealer int[];
        nb int; ends timestamptz; a int; h jsonb; cards int[]; mine boolean;
        can jsonb := jsonb_build_object('bet', false, 'hit', false, 'stand', false, 'double', false, 'split', false);
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = t.id and user_id = p_uid and left_at is null;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  phase := case when t.phase = 'waiting' then 'betting' else t.phase end;
  dealer := public.casino_bj_ints(t.state->'dealer');
  mine := me.id is not null and (me.state->>'hand')::int = t.hand_no and t.hand_no > 0;

  if phase = 'betting' then
    select count(*) into nb from public.casino_seats
     where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
    if nb > 0 and not t.private then ends := t.phase_at + interval '12 seconds'; end if;
    if me.id is not null and (me.state->>'hand')::int is distinct from t.hand_no + 1 and bal >= 1 then
      can := can || '{"bet": true}';
    end if;
  elsif phase = 'playing' then
    a := case when mine then public.casino_bj_seat_active(me.state) end;
    -- the caller's own act clock while they have a hand to play, else the
    -- soonest clock of anyone still playing
    if not t.private then
      select min(greatest(t.phase_at, (s.state->>'acted_at')::timestamptz) + interval '20 seconds') into ends
        from public.casino_seats s
       where s.table_id = t.id and (s.state->>'hand')::int = t.hand_no
         and public.casino_bj_seat_active(s.state) is not null
         and (a is null or s.id = me.id);
    end if;
    if a is not null then
      h := me.state->'hands'->a;
      cards := public.casino_bj_ints(h->'cards');
      can := can || jsonb_build_object(
        'hit', true,
        'stand', true,
        'double', cardinality(cards) = 2 and not (h->>'split_aces')::boolean and bal >= (h->>'bet')::bigint,
        'split', jsonb_array_length(me.state->'hands') = 1 and public.casino_bj_can_split(cards) and bal >= (h->>'bet')::bigint);
    end if;
  elsif phase = 'done' then
    ends := t.phase_at + interval '4 seconds';
  end if;

  return jsonb_build_object(
    'table_id', t.id,
    'solo', t.private,
    'phase', phase,
    'phase_ends_at', ends,
    'hand_no', t.hand_no,
    'dealer', case
      when t.hand_no = 0 or cardinality(dealer) = 0 then jsonb_build_object('cards', '[]'::jsonb, 'total', 0)
      when phase = 'playing' then jsonb_build_object('cards', jsonb_build_array(dealer[1], null), 'total', public.casino_bj_total(dealer[1:1]))
      else jsonb_build_object('cards', to_jsonb(dealer), 'total', public.casino_bj_total(dealer)) end,
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', s.seat,
        'name', s.name,
        'me', s.user_id = p_uid,
        'bet', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1)
                    then coalesce((s.state->>'bet')::bigint, 0) else 0 end,
        'hands', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                      then coalesce((select jsonb_agg(public.casino_bj_hand_view(x) order by n)
                                       from jsonb_array_elements(s.state->'hands') with ordinality q(x, n)), '[]'::jsonb)
                      else '[]'::jsonb end,
        'active', case when phase = 'playing' and (s.state->>'hand')::int = t.hand_no
                       then public.casino_bj_seat_active(s.state) end,
        'payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                       then coalesce(s.state->'payout', 'null'::jsonb) else 'null'::jsonb end)
        order by s.seat)
        from public.casino_seats s where s.table_id = t.id and s.left_at is null), '[]'::jsonb),
    'can', can,
    'balance', bal);
end $$;

-- Place a bet for the next hand. Ticks before and after, so the bet that
-- completes the table (or any bet at a private table) deals right away.
create or replace function public.casino_bj_place(p_uid uuid, p_bet bigint, p_shoe int[] default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables;
begin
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
  perform public.casino_seat_stake(me.id, p_bet, jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'bet'));
  update public.casino_seats
     set state = jsonb_build_object('hand', t.hand_no + 1, 'bet', p_bet, 'hands', '[]'::jsonb, 'payout', null, 'acted_at', null)
   where id = me.id;
  perform public.casino_bj_tick(t.id, p_shoe);
  return public.casino_bj_view(t.id, p_uid);
end $$;

-- Hit / stand / double / split on the caller's active hand.
create or replace function public.casino_bj_move(p_uid uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables; st jsonb; hands jsonb; a int; h jsonb; h2 jsonb;
        cards int[]; c int; c2 int; bet bigint; aces boolean; k text; note jsonb;
begin
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id for update;
  if t.phase <> 'playing' or (me.state->>'hand')::int is distinct from t.hand_no then
    raise exception 'casino: no hand in play' using errcode = 'P0001';
  end if;
  a := public.casino_bj_seat_active(me.state);
  if a is null then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  st := t.state;
  hands := me.state->'hands';
  h := hands->a;
  cards := public.casino_bj_ints(h->'cards');
  bet := (h->>'bet')::bigint;
  note := jsonb_build_object('table', t.id, 'hand', t.hand_no, 'kind', p_action);

  if p_action = 'hit' then
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    cards := cards || c;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards), 'done', public.casino_bj_total(cards) >= 21));
  elsif p_action = 'stand' then
    hands := jsonb_set(hands, array[a::text], h || '{"done": true}');
  elsif p_action = 'double' then
    if cardinality(cards) <> 2 or (h->>'split_aces')::boolean then
      raise exception 'casino: can''t double now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    hands := jsonb_set(hands, array[a::text],
      h || jsonb_build_object('cards', to_jsonb(cards || c), 'bet', bet * 2, 'doubled', true, 'done', true));
  elsif p_action = 'split' then
    if jsonb_array_length(hands) <> 1 or not public.casino_bj_can_split(cards) then
      raise exception 'casino: can''t split now' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, bet, note);
    aces := cards[1] % 13 = 0;
    select d.st, d.card into st, c from public.casino_bj_draw(st) d;
    select d.st, d.card into st, c2 from public.casino_bj_draw(st) d;
    h2 := h || jsonb_build_object('cards', jsonb_build_array(cards[2], c2), 'split', true, 'split_aces', aces,
                                  'done', aces or public.casino_bj_total(array[cards[2], c2]) >= 21);
    h := h || jsonb_build_object('cards', jsonb_build_array(cards[1], c), 'split', true, 'split_aces', aces,
                                 'done', aces or public.casino_bj_total(array[cards[1], c]) >= 21);
    hands := jsonb_build_array(h, h2);
  else
    k := case when p_action ~ '^[a-z]{1,12}$' then p_action else 'do that' end;
    raise exception 'casino: can''t % now', k using errcode = 'P0001';
  end if;

  update public.casino_seats
     set state = state || jsonb_build_object('hands', hands, 'acted_at', now())
   where id = me.id;
  update public.casino_tables set state = st, updated_at = now() where id = t.id;
  perform public.casino_bj_tick(t.id);
  return public.casino_bj_view(t.id, p_uid);
end $$;

-- ---------- public RPCs -------------------------------------------------------

-- Tick the caller's table and show it. {"table": null, "balance"} if not seated.
create or replace function public.casino_bj_state()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats;
begin
  u := public.casino_require_loser();
  me := public.casino_my_seat(u, 'blackjack');
  if me.id is not null then
    perform 1 from public.casino_tables where id = me.table_id for update;
    update public.casino_seats set last_seen = now() where id = me.id;
    perform public.casino_bj_tick(me.table_id);
    me := public.casino_my_seat(u, 'blackjack');
  end if;
  if me.id is null then
    return jsonb_build_object('table', null, 'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  return public.casino_bj_view(me.table_id, u);
end $$;

create or replace function public.casino_bj_bet(p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  return public.casino_bj_place(public.casino_require_loser(), p_bet, null);
end $$;

create or replace function public.casino_bj_act(p_action text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  return public.casino_bj_move(public.casino_require_loser(), p_action);
end $$;

-- Supabase hands EXECUTE on every new function to the API roles. Take it back
-- from everything but the three public RPCs.
revoke execute on function public.casino_bj_value(int) from public, anon, authenticated;
revoke execute on function public.casino_bj_count(int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_total(int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_soft(int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_natural(int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_can_split(int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_dealer_play(int[], int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_settle_hand(int[], bigint, boolean, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_ints(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_draw(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_seat_active(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_hand_live(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_hand_view(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_bj_shuffle() from public, anon, authenticated;
revoke execute on function public.casino_bj_finish_table(bigint) from public, anon, authenticated;
revoke execute on function public.casino_bj_deal_internal(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_tick(bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_bj_place(uuid, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_bj_move(uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_bj_state() from public, anon;
revoke execute on function public.casino_bj_bet(bigint) from public, anon;
revoke execute on function public.casino_bj_act(text) from public, anon;
grant execute on function public.casino_bj_state() to authenticated;
grant execute on function public.casino_bj_bet(bigint) to authenticated;
grant execute on function public.casino_bj_act(text) to authenticated;
