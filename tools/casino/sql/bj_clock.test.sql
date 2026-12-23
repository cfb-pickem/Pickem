-- Blackjack clocks wait for the cards (20261223161000_casino_bj_fixes.sql), and the
-- $10 Million Club takes insurance on a hand that met its minimum.
-- Run: tools/casino/run.sh bj_clock. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.u(i int) returns uuid language sql as $$
  select ('a0000000-0000-0000-0000-00000000000' || to_hex(i + 6))::uuid $$;   -- 1..6
create or replace function pg_temp.age(tbl bigint, secs numeric) returns void language sql as $$
  update public.casino_tables set phase_at = phase_at - make_interval(secs => secs) where id = tbl;
  update public.casino_seats set state = jsonb_set(state, '{acted_at}',
           to_jsonb((state->>'acted_at')::timestamptz - make_interval(secs => secs)))
   where table_id = tbl and state->>'acted_at' is not null;
$$;
-- n players at a fresh shared table, all in for 100, dealt from this deck
create or replace function pg_temp.deal(n int, deck int[]) returns bigint language plpgsql as $$
declare tid bigint;
begin
  update public.casino_seats set left_at = now(), riding = 0 where left_at is null;   -- everybody up from the last one
  insert into public.casino_tables (game, private, max_seats) values ('blackjack', false, 6) returning id into tid;
  for i in 1 .. n loop
    perform casino_test.as_user(pg_temp.u(i));
    perform public.casino_sit('blackjack', false, tid);
  end loop;
  for i in 1 .. n loop perform public.casino_bj_place(pg_temp.u(i), 100, deck); end loop;
  return tid;
end $$;
create or replace function pg_temp.phase(tbl bigint) returns text language sql as $$
  select phase from public.casino_tables where id = tbl $$;
create or replace function pg_temp.left_s(v jsonb, k text) returns numeric language sql as $$
  select extract(epoch from (v->>k)::timestamptz - (v->>'server_now')::timestamptz) $$;

do $$ begin for i in 1 .. 6 loop perform casino_test.as_user(pg_temp.u(i)); perform public.casino_enter(); end loop; end $$;

-- six seats, a fresh shoe, an ace up: the page needs 6.3 s of cards after a 1.9 s shuffle
do $$
declare t bigint; v jsonb;
begin
  t := pg_temp.deal(6, array[9,9,9,9,9,9, 0, 8,8,8,8,8,8, 5, 9,9,9]);
  v := public.casino_bj_view(t, pg_temp.u(1));
  perform pg_temp.check(v->>'phase' = 'insurance' and pg_temp.left_s(v, 'phase_ends_at') between 18 and 22,
    'full table: 10 s to answer once the ace has landed, got ' || pg_temp.left_s(v, 'phase_ends_at'));
  perform pg_temp.age(t, 17);
  perform public.casino_bj_tick(t);
  perform pg_temp.check(pg_temp.phase(t) = 'insurance', 'nobody is answered for while the clock on screen runs');
  perform pg_temp.age(t, 6);
  perform public.casino_bj_tick(t);
  v := public.casino_bj_view(t, pg_temp.u(1));
  perform pg_temp.check(v->>'phase' = 'playing', 'and then the table moves on');
  perform pg_temp.check(pg_temp.left_s(v, 'turn_ends_at') between 20 and 21.5, 'first seat: 20 s after the peek');
  -- the second seat's clock runs from the first seat's move
  perform pg_temp.age(t, 5);
  v := public.casino_bj_move(pg_temp.u(1), 'stand');
  perform pg_temp.check(pg_temp.left_s(v, 'turn_ends_at') between 19 and 20.5, 'second seat: a plain 20 s');
end $$;

-- no ace: the first seat's 20 s start when the deal has landed; a move during the deal doesn't cost the next seat
do $$
declare t bigint; v jsonb;
begin
  t := pg_temp.deal(6, array[9,9,9,9,9,9, 8, 8,8,8,8,8,8, 5, 9,9,9]);
  v := public.casino_bj_view(t, pg_temp.u(1));
  perform pg_temp.check(pg_temp.left_s(v, 'turn_ends_at') between 28 and 32, 'full table: 20 s after the deal, got ' || pg_temp.left_s(v, 'turn_ends_at'));
  perform pg_temp.age(t, 24);
  perform public.casino_bj_tick(t);
  v := public.casino_bj_view(t, pg_temp.u(1));
  perform pg_temp.check((v->>'turn_seat')::int = 1 and (v->'can'->>'hit')::boolean, 'seat 1 still up 24 s in');
  perform pg_temp.age(t, 8);
  perform public.casino_bj_tick(t);
  v := public.casino_bj_view(t, pg_temp.u(2));
  perform pg_temp.check((v->>'turn_seat')::int = 2, 'then the clock stands seat 1');
end $$;

-- the pause after a hand: long enough for the dealer's cards, never under 4 s
do $$
declare t bigint; v jsonb;
begin
  -- dealer 2,2 draws 2,2,3,2,3,6: eight cards
  t := pg_temp.deal(2, array[9,9, 1, 9,8, 14, 27,40,2,1,15,5, 9,9]);
  perform public.casino_bj_move(pg_temp.u(1), 'stand');
  v := public.casino_bj_move(pg_temp.u(2), 'stand');
  perform pg_temp.check(v->>'phase' = 'done' and jsonb_array_length(v->'dealer'->'cards') = 8, 'long draw: ' || (v->'dealer')::text);
  perform pg_temp.check(pg_temp.left_s(v, 'phase_ends_at') between 6 and 8, 'long draw stays up, got ' || pg_temp.left_s(v, 'phase_ends_at'));
  perform pg_temp.age(t, 5);
  perform public.casino_bj_tick(t);
  perform pg_temp.check(pg_temp.phase(t) = 'done', 'no betting over cards still landing');
  perform pg_temp.age(t, 3);
  perform public.casino_bj_tick(t);
  perform pg_temp.check(pg_temp.phase(t) = 'betting', 'then bets open');
  -- two blackjacks end the hand on the deal: every opening card is still to come
  t := pg_temp.deal(2, array[0,0, 5, 9,9, 9, 9]);
  v := public.casino_bj_view(t, pg_temp.u(1));
  perform pg_temp.check(v->>'phase' = 'done' and pg_temp.left_s(v, 'phase_ends_at') between 9 and 12, 'over on the deal, got ' || pg_temp.left_s(v, 'phase_ends_at'));
  -- an ordinary hand keeps its 4 s
  t := pg_temp.deal(1, array[9, 9, 8, 7, 4]);
  v := public.casino_bj_move(pg_temp.u(1), 'stand');
  perform pg_temp.check(pg_temp.left_s(v, 'phase_ends_at') = 4, 'two dealer cards: 4 s, got ' || pg_temp.left_s(v, 'phase_ends_at'));
end $$;

-- the $10 Million Club: 100,000 opens a hand; insurance (50,000) and a side bet ride on it
do $$
declare u uuid := pg_temp.u(1); v jsonb; b bigint; e text;
begin
  perform casino_test.as_user(u);
  perform public.casino_leave('blackjack');
  update public.casino_wallets set balance = 20000000, room = 'tenm' where user_id = u;
  perform public.casino_sit('blackjack', true);
  begin perform public.casino_bj_place(u, 99999, array[9, 0, 8, 5, 9]); e := null; exception when raise_exception then e := sqlerrm; end;
  perform pg_temp.check(e like '%smallest bet is a diamond%', 'the opening bet still has the minimum');
  v := public.casino_bj_place2(u, 100000, 25000, 0, array[9, 0, 8, 5, 9]);
  perform pg_temp.check((v->'can'->>'insurance')::boolean, 'insurance offered');
  b := (v->>'balance')::bigint;
  v := public.casino_bj_move(u, 'insurance');
  perform pg_temp.check((v->>'balance')::bigint = b - 50000, 'insurance taken for 50,000');
  begin perform public.casino_take_bet(u, 'slots', 50000, '{"kind": "side"}'); e := null; exception when raise_exception then e := sqlerrm; end;
  perform pg_temp.check(e like '%smallest bet is a diamond%', 'no way round it in another game');
end $$;

-- main floor: two side bets over the limit together say so
do $$
declare u uuid := pg_temp.u(2); e text;
begin
  perform casino_test.as_user(u);
  perform public.casino_leave('blackjack');
  update public.casino_wallets set balance = 90000 where user_id = u;
  perform public.casino_sit('blackjack', true);
  begin perform public.casino_bj_place2(u, 30000, 30000, 30000); e := null; exception when raise_exception then e := sqlerrm; end;
  perform pg_temp.check(e like '%both side bets together%', 'side bets: ' || coalesce(e, 'accepted'));
  perform pg_temp.check((select balance from public.casino_wallets where user_id = u) = 90000, 'nothing taken');
end $$;
