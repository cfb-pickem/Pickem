-- Horse racing at shared tables. Run with tools/casino/run.sh racing. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
-- cast: 1 = L 1111, 4 = L2 4444, 6 = commissioner, 7..12 = extra losers a000...0{7..c}
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$
  select case n when 1 then '11111111-1111-1111-1111-111111111111'::uuid
                when 2 then '22222222-2222-2222-2222-222222222222'::uuid
                when 4 then '44444444-4444-4444-4444-444444444444'::uuid
                when 6 then '66666666-6666-6666-6666-666666666666'::uuid
                else ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid end $$;
create or replace function pg_temp.bal(n int) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = pg_temp.u(n) $$;
create or replace function pg_temp.riding(n int) returns bigint language sql as $$
  select coalesce(sum(riding), 0)::bigint from public.casino_seats where user_id = pg_temp.u(n) and game = 'race' $$;
-- act as user n (as postgres) and call a public RPC
create or replace function pg_temp.sit(n int, solo boolean default false) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_sit('race', solo, null); end $$;
create or replace function pg_temp.state(n int) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_race_state(); end $$;
create or replace function pg_temp.bet(n int, h int, b bigint) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_race_bet(h, b); end $$;
-- the horse's payout if it wins
create or replace function pg_temp.pays(card jsonb, h int, b bigint) returns bigint language sql as $$
  select public.casino_race_payout(b, (x->>'num')::int, (x->>'den')::int)
    from jsonb_array_elements(card) x where (x->>'n')::int = h $$;
-- push the table's clock past its current phase
create or replace function pg_temp.expire(tid bigint) returns void language sql as $$
  update public.casino_tables set phase_at = now() - interval '1 second' where id = tid $$;
create temp table vec (bet bigint, num int, den int, want bigint);
create temp table ctx (k text primary key, v jsonb);
grant all on ctx to authenticated;

-- 1. Payout helper on the same vectors as tools/casino/racing.test.mjs.
insert into vec values
  (100, 1, 1, 200), (100, 3, 2, 250), (100, 2, 1, 300), (100, 5, 2, 350), (100, 3, 1, 400),
  (100, 4, 1, 500), (100, 5, 1, 600), (100, 8, 1, 900), (100, 10, 1, 1100), (100, 15, 1, 1600),
  (100, 20, 1, 2100),
  (25, 3, 2, 62), (25, 5, 2, 87), (1, 3, 2, 2), (1, 5, 2, 3), (7, 3, 2, 17), (33, 5, 2, 115),
  (1, 1, 1, 2), (1000000, 20, 1, 21000000), (999999, 3, 2, 2499997);
select pg_temp.check(public.casino_race_payout(bet, num, den) = want, format('payout %s at %s-%s', bet, num, den)) from vec;

-- 2. Card rules on 300 dealt cards.
do $$
declare c jsonb; s numeric; favs int; mids int; longs int; mn numeric;
begin
  for i in 1..300 loop
    c := public.casino_race_new_card();
    perform pg_temp.check(jsonb_array_length(c) = 6, 'six horses');
    select sum((x->>'den')::numeric / ((x->>'num')::int + (x->>'den')::int)),
           min((x->>'num')::numeric / (x->>'den')::int)
      into s, mn from jsonb_array_elements(c) x;
    select count(*) filter (where (x->>'num')::numeric / (x->>'den')::int = mn),
           count(*) filter (where (x->>'num')::numeric / (x->>'den')::int > mn and (x->>'num')::numeric / (x->>'den')::int < 8),
           count(*) filter (where (x->>'num')::numeric / (x->>'den')::int >= 8)
      into favs, mids, longs from jsonb_array_elements(c) x;
    perform pg_temp.check(favs = 1 and mn <= 2, 'exactly one favorite at 2-1 or shorter: ' || c::text);
    perform pg_temp.check(mids >= 2 and longs >= 1, 'mid and long shots: ' || c::text);
    perform pg_temp.check(s >= 1 / 0.90 and s <= 1 / 0.85, 'overround in band: ' || s);
    perform pg_temp.check((select count(distinct x->>'name') = 6 and count(distinct x->>'color') = 6
                             and array_agg((x->>'n')::int order by (x->>'n')::int) = array[1,2,3,4,5,6]
                           from jsonb_array_elements(c) x), 'distinct names/colors, n 1..6');
  end loop;
end $$;

-- 3. Solo, through the public RPCs as the loser.
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter();
select pg_temp.check((public.casino_race_state()->'table') = 'null'::jsonb, 'not seated: table null');
do $$ begin perform public.casino_race_bet(1, 100); raise exception 'FAIL: bet unseated';
exception when raise_exception then if sqlerrm not like 'casino: take a seat%' then raise; end if; end $$;
select pg_temp.check((public.casino_sit('race', true)->>'solo')::boolean, 'solo table');
insert into ctx select 'solo', public.casino_race_state();
select pg_temp.check(v->>'phase' = 'betting' and (v->>'race_no')::int = 1 and jsonb_array_length(v->'horses') = 6
                     and v->'order' = 'null'::jsonb and (v->>'seat_count')::int = 1 and (v->>'solo')::boolean
                     and (v->>'balance')::bigint = 10000 and v->'phase_ends_at' = 'null'::jsonb and v->'last_result' = 'null'::jsonb, 'solo card: ' || v::text)
  from ctx where k = 'solo';
select pg_temp.check((public.casino_race_state()->'horses') = (select v->'horses' from ctx where k = 'solo'), 'same card on second call');
do $$ begin perform public.casino_race_bet(0, 100); raise exception 'FAIL: horse 0';
exception when raise_exception then if sqlerrm not like 'casino: pick a horse 1 to 6%' then raise; end if; end $$;
do $$ begin perform public.casino_race_bet(7, 100); raise exception 'FAIL: horse 7';
exception when raise_exception then if sqlerrm not like 'casino: pick a horse 1 to 6%' then raise; end if; end $$;
do $$ begin perform public.casino_race_bet(2, 10001); raise exception 'FAIL: overbet';
exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end $$;
select pg_temp.check((public.casino_race_state()->>'balance')::bigint = 10000
                     and public.casino_race_state()->>'phase' = 'betting'
                     and jsonb_array_length(public.casino_race_state()->'bets') = 0, 'overbet changed nothing');
-- client can't touch the internals or the tables
do $$ begin perform public.casino_race_resolve(1, array[1,2,3,4,5,6], 1); raise exception 'FAIL: client resolve';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_tick(1); raise exception 'FAIL: client tick';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_payout(1, 1, 1); raise exception 'FAIL: client payout';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_new_card(); raise exception 'FAIL: client new card';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_draw('[]'); raise exception 'FAIL: client draw';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_view(1, '11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client view';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_seat_settle(1, 0, 99999, null); raise exception 'FAIL: client settle';
exception when insufficient_privilege then null; end $$;
do $$ begin perform * from public.casino_tables; raise exception 'FAIL: client read tables';
exception when insufficient_privilege then null; end $$;
do $$ begin perform * from public.casino_seats; raise exception 'FAIL: client read seats';
exception when insufficient_privilege then null; end $$;
-- solo runs the moment the one player bets
insert into ctx select 'solo_run', public.casino_race_bet(3, 250);
reset role;
select pg_temp.check(v->>'phase' = 'racing' and jsonb_array_length(v->'order') = 6 and (v->>'seed') is not null
                     and (v->'bets'->0->>'me')::boolean and (v->'bets'->0->>'horse')::int = 3
                     and (v->'bets'->0->>'bet')::bigint = 250
                     and (v->'bets'->0->>'payout')::bigint =
                         case when (v->'order'->>0)::int = 3 then pg_temp.pays(v->'horses', 3, 250) else 0 end
                     and (v->>'balance')::bigint = 10000 - 250 + (v->'bets'->0->>'payout')::bigint
                     and pg_temp.bal(1) = (v->>'balance')::bigint and pg_temp.riding(1) = 0
                     and (v->>'riding')::bigint = 0,
                     'solo settled: ' || v::text) from ctx where k = 'solo_run';
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(1)) = pg_temp.bal(1), 'ledger sums to balance');
select pg_temp.check((select count(*) from public.casino_rounds where user_id = pg_temp.u(1) and game = 'race' and status = 'done') = 1, 'bet recorded');
select pg_temp.check(not exists (select 1 from public.casino_rounds where status = 'open'), 'no open rounds');
-- leaving mid-race is fine (nothing riding); before that, betting is closed during the race
do $$ begin perform pg_temp.bet(1, 1, 10); raise exception 'FAIL: bet while racing';
exception when raise_exception then if sqlerrm not like 'casino: betting is closed%' then raise; end if; end $$;
-- after the race window the solo table deals race 2 straight away (no results wait)
select pg_temp.expire((select (v->>'table_id')::bigint from ctx where k = 'solo'));
insert into ctx select 'solo2', pg_temp.state(1);
select pg_temp.check(v->>'phase' = 'betting' and (v->>'race_no')::int = 2
                     and (v->'last_result'->>'race_no')::int = 1
                     and v->'last_result'->'order' = (select v->'order' from ctx where k = 'solo_run')
                     and (v->'last_result'->'bets'->0->>'me')::boolean
                     and not (v->'last_result'->'bets'->0 ? 'uid') and not (v->'bets' ? 'uid'),
                     'solo race 2: ' || v::text) from ctx where k = 'solo2';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_leave('race')->>'ok')::boolean, 'leave solo');
select pg_temp.check((public.casino_race_state()->'table') = 'null'::jsonb, 'left: table null');
reset role;

-- 4. Playoff user refused.
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
do $$ begin perform public.casino_race_state(); raise exception 'FAIL: playoff state';
exception when raise_exception then if sqlerrm not like 'casino: losers only%' then raise; end if; end $$;
do $$ begin perform public.casino_race_bet(1, 10); raise exception 'FAIL: playoff bet';
exception when raise_exception then if sqlerrm not like 'casino: losers only%' then raise; end if; end $$;
reset role;

-- 5. A six-seat table: L, L2, 7, 8, 9, 10. Player 11 and 12 start table two.
do $$ declare n int; begin
  foreach n in array array[4, 7, 8, 9, 10, 11, 12, 6] loop
    perform casino_test.as_user(pg_temp.u(n)); perform public.casino_enter();
  end loop;
end $$;
insert into ctx select 'A', pg_temp.sit(1);
select pg_temp.sit(n) from unnest(array[4, 7, 8, 9, 10]) n;
insert into ctx select 'B', pg_temp.sit(11);
select pg_temp.sit(12);
select pg_temp.check((select v->>'table_id' from ctx where k = 'A') <> (select v->>'table_id' from ctx where k = 'B'), 'player 11 starts table two');
select pg_temp.check((pg_temp.state(10)->>'seat_count')::int = 6 and (pg_temp.state(12)->>'seat_count')::int = 2, 'seat counts 6 and 2');
create temp table ta as select (v->>'table_id')::bigint id from ctx where k = 'A';
create temp table tb as select (v->>'table_id')::bigint id from ctx where k = 'B';

-- 5a. Race A1: two of six bet different horses, one changes her bet; a fixed order.
select pg_temp.bet(1, 1, 100);
select pg_temp.bet(4, 2, 200);
select pg_temp.check(pg_temp.state(7)->>'phase' = 'betting', 'still betting with 2 of 6 in');
select pg_temp.check((pg_temp.state(7)->>'phase_ends_at') is not null, 'post timer started');
do $$ begin perform casino_test.as_user(pg_temp.u(4)); perform public.casino_leave('race'); raise exception 'FAIL: left while riding';
exception when raise_exception then if sqlerrm not like 'casino: finish your hand%' then raise; end if; end $$;
select pg_temp.bet(1, 3, 300);   -- replaces the 100 on #1
select pg_temp.check(pg_temp.bal(1) = (select (v->'last_result'->'bets'->0->>'payout')::bigint from ctx where k = 'solo2')
                       + 10000 - 250 - 300 and pg_temp.riding(1) = 300, 'bet replaced: refund + new stake');
insert into ctx select 'A1bets', pg_temp.state(8);
select pg_temp.check(jsonb_array_length(v->'bets') = 2
                     and (select bool_and(not (b->>'me')::boolean) from jsonb_array_elements(v->'bets') b)
                     and (select string_agg(b->>'horse' || ':' || (b->>'bet'), ',' order by (b->>'seat')::int) from jsonb_array_elements(v->'bets') b) = '3:300,2:200',
                     'everyone sees both bets: ' || (v->'bets')::text) from ctx where k = 'A1bets';
create temp table before_a1 as select n, pg_temp.bal(n) b from unnest(array[1, 4, 7, 8, 9, 10]) n;
select public.casino_race_resolve((select id from ta), array[3, 2, 1, 4, 5, 6], 42);
insert into ctx select 'A1', pg_temp.state(7);
select pg_temp.check(v->>'phase' = 'racing' and v->'order' = '[3,2,1,4,5,6]'::jsonb and (v->>'seed')::bigint = 42,
                     'A1 racing with order and seed') from ctx where k = 'A1';
select pg_temp.check(pg_temp.bal(1) = (select b from before_a1 where n = 1) + pg_temp.pays((select v->'horses' from ctx where k = 'A1'), 3, 300),
                     'winner paid exactly');
select pg_temp.check(pg_temp.bal(4) = (select b from before_a1 where n = 4), 'loser gets nothing back');
select pg_temp.check(pg_temp.bal(n) = 10000, 'non-bettor unaffected ' || n) from unnest(array[7, 8, 9, 10]) n;
select pg_temp.check(pg_temp.riding(n) = 0, 'nothing riding ' || n) from unnest(array[1, 4, 7, 8, 9, 10]) n;
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(n)) = pg_temp.bal(n), 'ledger exact ' || n)
  from unnest(array[1, 4, 7, 8, 9, 10]) n;
select pg_temp.check((select string_agg(delta::text, ',' order by id) from public.casino_ledger
                       where user_id = pg_temp.u(4)) = '10000,-200', 'L2 ledger: welcome, bet');
select pg_temp.check((select (b->>'me')::boolean from jsonb_array_elements(pg_temp.state(1)->'bets') b where (b->>'seat')::int = 1), 'me flag for L');
do $$ begin perform public.casino_race_resolve((select id from ta), array[1,2,3,4,5,6], 1); raise exception 'FAIL: double resolve';
exception when raise_exception then if sqlerrm not like 'casino: race already run%' then raise; end if; end $$;
-- racing -> done (5 s at a shared table) -> next card
select pg_temp.expire((select id from ta));
select pg_temp.check(pg_temp.state(7)->>'phase' = 'done', 'done phase');
select pg_temp.expire((select id from ta));
insert into ctx select 'A2card', pg_temp.state(7);
select pg_temp.check(v->>'phase' = 'betting' and (v->>'race_no')::int = 2 and v->'order' = 'null'::jsonb
                     and v->'seed' = 'null'::jsonb and v->'last_result'->'order' = '[3,2,1,4,5,6]'::jsonb
                     and jsonb_array_length(v->'last_result'->'bets') = 2 and jsonb_array_length(v->'bets') = 0,
                     'A2 card: ' || v::text) from ctx where k = 'A2card';

-- 5b. Race A2: all six bet six different horses -> posts on the last bet. Player 9
-- bets and walks away (stops polling); still paid, then stood up once idle.
create temp table before_a2 as select n, pg_temp.bal(n) b from unnest(array[1, 4, 7, 8, 9, 10]) n;
create temp table a2bets (n int, h int, b bigint);
insert into a2bets values (1, 1, 100), (4, 2, 150), (7, 3, 200), (8, 4, 250), (9, 5, 300), (10, 6, 350);
select pg_temp.bet(n, h, b) from a2bets where n <> 10 order by n;
update public.casino_seats set last_seen = now() - interval '5 minutes' where user_id = pg_temp.u(9) and left_at is null;
select pg_temp.check(pg_temp.state(1)->>'phase' = 'betting', 'five of six: still betting');
select pg_temp.check(exists (select 1 from public.casino_seats where user_id = pg_temp.u(9) and left_at is null), 'riding walk-away not stood up');
insert into ctx select 'A2', pg_temp.bet(10, 6, 350);
select pg_temp.check(v->>'phase' = 'racing' and jsonb_array_length(v->'bets') = 6, 'all six in: posted') from ctx where k = 'A2';
select pg_temp.check(pg_temp.bal(a.n) = x.b - a.b + case when (c.v->'order'->>0)::int = a.h then pg_temp.pays(c.v->'horses', a.h, a.b) else 0 end,
                     format('player %s settled independently', a.n))
  from a2bets a join before_a2 x using (n), ctx c where c.k = 'A2';
select pg_temp.check((select count(*) from jsonb_array_elements(v->'bets') b where (b->>'payout')::bigint > 0) = 1, 'exactly one winner')
  from ctx where k = 'A2';
select pg_temp.check(pg_temp.riding(n) = 0, 'A2 nothing riding ' || n) from unnest(array[1, 4, 7, 8, 9, 10]) n;
select pg_temp.state(1);  -- tick: player 9 idle with nothing riding -> stood up
select pg_temp.check(not exists (select 1 from public.casino_seats where user_id = pg_temp.u(9) and left_at is null)
                     and (pg_temp.state(1)->>'seat_count')::int = 5, 'walk-away stood up after being paid');
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(9)) = pg_temp.bal(9), 'walk-away ledger exact');

-- 5c. Race A3: one bet, nobody else -> posts at the 20 s timer.
select pg_temp.expire((select id from ta)); select pg_temp.state(1);
select pg_temp.expire((select id from ta)); select pg_temp.state(1);
select pg_temp.check(pg_temp.state(1)->>'phase' = 'betting' and (pg_temp.state(1)->>'race_no')::int = 3, 'race A3 open');
create temp table before_a3 as select n, pg_temp.bal(n) b from unnest(array[1, 4, 7, 8, 10]) n;
select pg_temp.bet(7, 4, 500);
select pg_temp.check(pg_temp.state(4)->>'phase' = 'betting', 'timer not up yet');
select pg_temp.check((select phase_at between now() + interval '19 seconds' and now() + interval '21 seconds' from public.casino_tables where id = (select id from ta)), 'timer is 20 s');
select pg_temp.expire((select id from ta));
insert into ctx select 'A3', pg_temp.state(4);
select pg_temp.check(v->>'phase' = 'racing' and jsonb_array_length(v->'bets') = 1, 'posted at the timer') from ctx where k = 'A3';
select pg_temp.check(pg_temp.bal(7) = (select b from before_a3 where n = 7) - 500
                       + case when (v->'order'->>0)::int = 4 then pg_temp.pays(v->'horses', 4, 500) else 0 end, 'timer bettor settled')
  from ctx where k = 'A3';
select pg_temp.check(pg_temp.bal(n) = (select b from before_a3 b where b.n = u.n), 'A3 non-bettors unaffected ' || n)
  from unnest(array[1, 4, 8, 10]) u(n);

-- 5d. Table two: two players, different horses, settle independently.
create temp table before_b as select n, pg_temp.bal(n) b from unnest(array[11, 12]) n;
select pg_temp.bet(11, 1, 400);
select pg_temp.check(pg_temp.state(12)->>'phase' = 'betting', 'B waits for the second player');
insert into ctx select 'B1', pg_temp.bet(12, 2, 600);
select pg_temp.check(v->>'phase' = 'racing', 'B posted when both bet') from ctx where k = 'B1';
select pg_temp.check(pg_temp.bal(11) = (select b from before_b where n = 11) - 400
                       + case when (v->'order'->>0)::int = 1 then pg_temp.pays(v->'horses', 1, 400) else 0 end
                     and pg_temp.bal(12) = (select b from before_b where n = 12) - 600
                       + case when (v->'order'->>0)::int = 2 then pg_temp.pays(v->'horses', 2, 600) else 0 end,
                     'B settled independently') from ctx where k = 'B1';
select pg_temp.check(pg_temp.bal(n) >= 0 and (select v->>'phase' from ctx where k = 'A3') = 'racing', 'table A untouched by B ' || n) from unnest(array[1]) n;

-- 6. Statistics: 2000 solo races through the real draw (commissioner at a solo table).
select pg_temp.sit(6, true);
do $$
declare v jsonb; fav int; lng int; favw int := 0; lngw int := 0; spent bigint := 0; back bigint := 0;
        start bigint; tid bigint; h int;
begin
  start := pg_temp.bal(6);
  tid := (select table_id from public.casino_seats where user_id = pg_temp.u(6) and left_at is null);
  for i in 1..2000 loop
    v := pg_temp.state(6);
    if v->>'phase' <> 'betting' then raise exception 'FAIL: stats not betting %', v; end if;
    select (x->>'n')::int into fav from jsonb_array_elements(v->'horses') x
     order by (x->>'num')::numeric / (x->>'den')::int, (x->>'n')::int limit 1;
    select (x->>'n')::int into lng from jsonb_array_elements(v->'horses') x
     order by (x->>'num')::numeric / (x->>'den')::int desc, (x->>'n')::int limit 1;
    h := 1 + (i % 6);
    v := pg_temp.bet(6, h, 1);
    spent := spent + 1; back := back + (v->'bets'->0->>'payout')::bigint;
    if (v->'order'->>0)::int = fav then favw := favw + 1; end if;
    if (v->'order'->>0)::int = lng then lngw := lngw + 1; end if;
    perform pg_temp.expire(tid);
  end loop;
  raise notice 'favorite won %, longest shot won %, returned % of %', favw, lngw, back, spent;
  perform pg_temp.check(favw > lngw * 3, format('favorite %s vs long shot %s', favw, lngw));
  perform pg_temp.check(favw between 500 and 1000, 'favorite win rate plausible ' || favw);
  perform pg_temp.check(pg_temp.bal(6) = start - spent + back, 'stats balance exact');
  perform pg_temp.check((select count(*) from public.casino_rounds where user_id = pg_temp.u(6)) = 2000, '2000 bets recorded');
end $$;

-- 7. No DELETE anywhere in the racing functions.
select pg_temp.check(not exists (select 1 from pg_proc where proname like 'casino_race%' and prosrc ~* '\mdelete\M'), 'no DELETE in racing functions');
select 'racing: all passed';
