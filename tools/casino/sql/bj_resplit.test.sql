-- Blackjack re-splits: up to three splits, four hands (Charlie, 2026-12-24).
-- Every order of splitting reaches four hands and never five; each split takes one more
-- stake; short of chips, aces, dealer blackjack, doubles, a shared table and a clock that
-- runs out. After every hand the wallet equals its ledger. Run: tools/casino/run.sh bj_resplit
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.hands(u uuid) returns jsonb language sql as $$
  select state->'hands' from public.casino_seats where user_id = u and left_at is null and game = 'blackjack' $$;
create or replace function pg_temp.books(u uuid, what text) returns void language plpgsql as $$
begin
  perform pg_temp.check(pg_temp.bal(u) = (select coalesce(sum(delta), 0) from public.casino_ledger where user_id = u), what || ': wallet = ledger');
  perform pg_temp.check(public.casino_riding(u) = 0, what || ': nothing riding');
end $$;
create or replace function pg_temp.refused(u uuid, act text, msg text, what text) returns void language plpgsql as $$
declare b bigint := pg_temp.bal(u); r bigint := public.casino_riding(u); h jsonb := pg_temp.hands(u); n bigint := (select count(*) from public.casino_ledger);
begin
  begin perform public.casino_bj_move(u, act); raise exception 'FAIL: % went through (%)', act, what;
  exception when raise_exception then if sqlerrm not like msg then raise exception 'FAIL: %: %', what, sqlerrm; end if; end;
  perform pg_temp.check(pg_temp.bal(u) = b and public.casino_riding(u) = r and pg_temp.hands(u) is not distinct from h
    and (select count(*) from public.casino_ledger) = n, what || ': a refusal changes nothing');
end $$;
-- the tests' players (mirror.sql); a fresh balance through the ledger
create or replace function pg_temp.seat(u uuid, solo boolean, tbl bigint, want bigint) returns bigint language plpgsql as $$
begin
  perform casino_test.as_user(u);
  perform public.casino_enter();
  perform public.casino_leave('blackjack');
  perform public.casino_apply(u, 'test', want - pg_temp.bal(u), null);
  return (public.casino_sit('blackjack', solo, tbl)->>'table_id')::bigint;
end $$;

-- ---------- every order of splitting ----------
-- At each step with a pair in play either split it or stand on it: every path, every hand count.
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; b0 bigint; code int; bits int; splits int; steps int; i int; nh int;
        shape text; shapes text[] := '{}'; staked bigint; paid bigint; four int := 0;
begin
  perform pg_temp.seat(u, true, null, 40000);
  for code in 0 .. 127 loop
    b0 := pg_temp.bal(u); bits := code; splits := 0; steps := 0; shape := '';
    -- all 8s (7 and 7 mod 13), dealer 10 + 7: every hand is always a pair until it is played
    v := public.casino_bj_place(u, 100, array[7, 9, 20, 6] || array(select 7 + 13 * (g % 4) from generate_series(1, 40) g));
    while public.casino_riding(u) > 0 loop
      steps := steps + 1; exit when steps > 20;
      nh := jsonb_array_length(pg_temp.hands(u));
      i := public.casino_bj_seat_active((select state from public.casino_seats where user_id = u and left_at is null));
      perform pg_temp.check((v->'can'->>'split')::boolean = (nh < 4), format('split offered with %s hands', nh));
      if nh = 4 then perform pg_temp.refused(u, 'split', 'casino: can''t split now', 'a fourth split'); end if;
      if nh < 4 and bits % 2 = 1 then
        v := public.casino_bj_move(u, 'split'); splits := splits + 1; shape := shape || i;
        perform pg_temp.check(jsonb_array_length(pg_temp.hands(u)) = nh + 1 and public.casino_riding(u) = 100 * (splits + 1)
          and pg_temp.bal(u) = b0 - 100 * (splits + 1), 'a split is one more hand for one more stake');
      else v := public.casino_bj_move(u, 'stand'); end if;
      bits := bits / 2;
    end loop;
    select -sum(delta) filter (where delta < 0), coalesce(sum(delta) filter (where delta > 0), 0) into staked, paid from public.casino_ledger
      where user_id = u and note->>'table' = v->>'table_id' and note->>'hand' = v->>'hand_no';
    perform pg_temp.check(staked = 100 * (splits + 1) and paid = 0 and pg_temp.bal(u) = b0 - staked, 'sixteens lose to 17, once each');
    perform pg_temp.check((select count(*) from public.casino_ledger where user_id = u and note->>'kind' = 'split' and note->>'table' = v->>'table_id' and note->>'hand' = v->>'hand_no') = splits, 'one ledger row a split');
    if splits = 3 and not shape = any (shapes) then shapes := shapes || shape; end if;
    if splits = 3 then four := four + 1; end if;
    perform pg_temp.books(u, 'order ' || code);
  end loop;
  -- the first split is hand 0; the next two can each be any hand not yet stood on
  perform pg_temp.check(shapes @> array['000', '001', '002', '011', '012'] and array_length(shapes, 1) = 5, 'every way to four hands: ' || shapes::text);
end $$;

-- ---------- money ----------
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; b0 bigint; n int;
begin
  -- enough for the bet and exactly n splits
  for n in 0 .. 2 loop
    perform pg_temp.seat(u, true, null, 100 * (n + 1) + 99);
    v := public.casino_bj_place(u, 100, array[7, 9, 20, 6] || array_fill(7, array[20]));
    for i in 1 .. n loop v := public.casino_bj_move(u, 'split'); end loop;
    perform pg_temp.check(not (v->'can'->>'split')::boolean, 'not offered without the chips');
    perform pg_temp.refused(u, 'split', 'casino: not enough%', format('split %s without the chips', n + 1));
    while public.casino_riding(u) > 0 loop v := public.casino_bj_move(u, 'stand'); end loop;
    perform pg_temp.check(pg_temp.bal(u) = 99, 'only the stakes went');
    perform pg_temp.books(u, 'short of chips');
  end loop;
  -- four hands, all doubled: eight stakes; 8 + 3 + 10 = 21 beats 17 every time
  perform pg_temp.seat(u, true, null, 5000);
  v := public.casino_bj_place(u, 100, array[7, 9, 20, 6,  33, 2,  46, 15,  2, 28,  9, 9, 9, 9]);
  v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split');
  for i in 1 .. 4 loop v := public.casino_bj_move(u, 'double'); end loop;
  perform pg_temp.check(pg_temp.bal(u) = 5000 + 800, 'four doubled hands won: ' || pg_temp.bal(u));
  perform pg_temp.check((select r.bet = 800 and r.payout = 1600 and jsonb_array_length(r.summary->'hands') = 4 from public.casino_results r where r.user_id = u order by id desc limit 1), 'one result with four hands');
  perform pg_temp.check((select count(*) from public.casino_ledger where user_id = u and note->>'kind' = 'payout' and note->>'hand' = v->>'hand_no' and note->>'table' = v->>'table_id') = 1, 'one payout');
  perform pg_temp.books(u, 'four doubles');
  -- one of each: 8+3+10 = 21 wins, 8+3+6 = 17 pushes, 8+3+10 doubled... then a bust and a loss
  b0 := pg_temp.bal(u);
  v := public.casino_bj_place(u, 100, array[7, 9, 20, 6,  33, 1,  46, 15,  2, 28,  9,  5,  8, 9,  6]);
  v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split');
  v := public.casino_bj_move(u, 'hit');                                     -- 8 3 10 = 21, win
  v := public.casino_bj_move(u, 'hit'); v := public.casino_bj_move(u, 'stand');   -- 8 3 6 = 17, push
  v := public.casino_bj_move(u, 'hit'); v := public.casino_bj_move(u, 'hit');     -- 8 3 9 10, bust
  v := public.casino_bj_move(u, 'stand');                                   -- 8 2 = 10, lose
  perform pg_temp.check((select jsonb_agg(h->'result') from jsonb_array_elements(pg_temp.hands(u)) h) = '["win", "push", "bust", "lose"]'
    and pg_temp.bal(u) = b0 - 100, 'win, push, bust, lose: ' || pg_temp.hands(u)::text);
  perform pg_temp.books(u, 'one of each');
end $$;

-- ---------- aces, 21 after a split, dealer blackjack ----------
do $$
declare u uuid := '11111111-1111-1111-1111-111111111111'; v jsonb; b0 bigint;
begin
  perform pg_temp.seat(u, true, null, 5000);
  -- aces: one card each and the hand is over, even when that card is another ace
  b0 := pg_temp.bal(u);
  v := public.casino_bj_place(u, 100, array[0, 9, 13, 6, 26, 12, 5, 5]);
  v := public.casino_bj_move(u, 'split');
  perform pg_temp.check(public.casino_riding(u) = 0 and (select jsonb_agg(h->'result') from jsonb_array_elements(pg_temp.hands(u)) h) = '["lose", "win"]', 'A A = 12 loses, A K = 21 wins');
  perform pg_temp.check(pg_temp.bal(u) = b0, 'A K after a split pays 1:1');
  perform pg_temp.refused(u, 'split', 'casino: no hand in play', 'aces again');
  -- tens three times, an ace on each: 21, not blackjack; those hands play themselves
  b0 := pg_temp.bal(u);
  v := public.casino_bj_place(u, 100, array[12, 9, 25, 6, 38, 0, 51, 0, 0, 0]);
  v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split');
  perform pg_temp.check(public.casino_riding(u) = 0 and pg_temp.bal(u) = b0 + 400, 'four 21s pay 1:1 and settle at once: ' || pg_temp.bal(u) - b0);
  -- dealer blackjack: with a ten up the hand is over before a split, with an ace up right after insurance
  b0 := pg_temp.bal(u);
  v := public.casino_bj_place(u, 100, array[7, 9, 20, 0, 5, 5]);
  perform pg_temp.refused(u, 'split', 'casino: no hand in play', 'split into a dealer blackjack');
  perform pg_temp.check(pg_temp.bal(u) = b0 - 100, 'one bet lost');
  v := public.casino_bj_place(u, 100, array[7, 0, 20, 9, 5, 5]);
  perform pg_temp.refused(u, 'split', 'casino: insurance first%', 'split before the peek');
  v := public.casino_bj_move(u, 'no_insurance');
  perform pg_temp.refused(u, 'split', 'casino: no hand in play', 'split after the peek');
  perform pg_temp.check(pg_temp.bal(u) = b0 - 200, 'two bets lost');
  -- an ace up, no blackjack, insured: the re-splits ride with it
  b0 := pg_temp.bal(u);
  v := public.casino_bj_place(u, 100, array[7, 0, 20, 8, 33, 9, 46, 9, 9, 9]);
  v := public.casino_bj_move(u, 'insurance');
  v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split'); v := public.casino_bj_move(u, 'split');
  perform pg_temp.check(public.casino_riding(u) = 450, 'four stakes and the insurance riding');
  while public.casino_riding(u) > 0 loop v := public.casino_bj_move(u, 'stand'); end loop;
  perform pg_temp.check(pg_temp.bal(u) = b0 - 450, 'eighteens lose to 20');
  perform pg_temp.books(u, 'dealer');
end $$;

-- ---------- a shared table: turns, a reload, a clock that runs out ----------
do $$
declare a uuid := '11111111-1111-1111-1111-111111111111'; b uuid := '44444444-4444-4444-4444-444444444444'; t bigint; v jsonb; w jsonb;
        shoe int[] := array[7, 7, 9, 20, 20, 6] || array_fill(7, array[60]);
begin
  insert into public.casino_tables (game, private, max_seats) values ('blackjack', false, 6) returning id into t;
  perform pg_temp.seat(a, false, t, 5000); perform pg_temp.seat(b, false, t, 5000);
  perform public.casino_bj_place(a, 100, shoe); perform public.casino_bj_place(b, 100, shoe);
  perform pg_temp.refused(b, 'split', 'casino: wait for your turn', 'split out of turn');
  v := public.casino_bj_move(a, 'split'); v := public.casino_bj_move(a, 'split');
  -- the answer got lost: the state has the same three hands and the same money
  perform casino_test.as_user(a);
  w := public.casino_bj_state();
  perform pg_temp.check((select s->'hands' from jsonb_array_elements(w->'seats') s where (s->>'me')::boolean) = (select s->'hands' from jsonb_array_elements(v->'seats') s where (s->>'me')::boolean)
    and w->'balance' = v->'balance' and w->'can' = v->'can', 'a reload sees the same hand');
  v := public.casino_bj_move(a, 'split');
  for i in 1 .. 4 loop v := public.casino_bj_move(a, 'stand'); end loop;
  -- b splits three times and goes quiet: the clock stands all four
  for i in 1 .. 3 loop perform public.casino_bj_move(b, 'split'); end loop;
  update public.casino_tables set phase_at = phase_at - interval '60 seconds' where id = t;
  update public.casino_seats set state = jsonb_set(state, '{acted_at}', to_jsonb(now() - interval '60 seconds')) where table_id = t;
  perform public.casino_bj_tick(t);
  perform pg_temp.check((select bool_and((state->>'payout')::bigint = 0 and jsonb_array_length(state->'hands') = 4) from public.casino_seats where table_id = t), 'both settled with four hands');
  perform pg_temp.check(pg_temp.bal(a) = 4600 and pg_temp.bal(b) = 4600, 'four stakes each');
  perform pg_temp.books(a, 'shared a'); perform pg_temp.books(b, 'shared b');
end $$;
select 'bj_resplit: all passed';
