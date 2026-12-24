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
  (100, 6, 5, 220), (100, 7, 5, 240), (100, 8, 5, 260), (100, 9, 5, 280), (100, 7, 2, 450), (100, 9, 2, 550), (100, 6, 1, 700), (100, 12, 1, 1300), (100, 30, 1, 3100),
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
    perform pg_temp.check(s >= 1 / 0.95 and s <= 1 / 0.93, 'overround in band: ' || s);
    perform pg_temp.check((select max(v::int) < 500000 from jsonb_each_text(public.casino_race_odds(c)->'trifecta') e(k, v)), 'no trifecta at the 5,000x cap: ' || c::text);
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
do $$ begin perform public.casino_race_settle(1); raise exception 'FAIL: client settle race';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_odds('[]'); raise exception 'FAIL: client odds';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_norm_bet('win', array[1], 1); raise exception 'FAIL: client norm';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_bet_payout('{}', array[1,2,3,4,5,6], '{}'); raise exception 'FAIL: client bet payout';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_price(0.5); raise exception 'FAIL: client price';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_seat_bets('{}'); raise exception 'FAIL: client seat bets';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_my_open_seat('11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client open seat';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_race_after_bet(1, '11111111-1111-1111-1111-111111111111'); raise exception 'FAIL: client after bet';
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
                     and (v->>'balance')::bigint = 10000 - 250
                     and pg_temp.bal(1) = 9750 and pg_temp.riding(1) = 250
                     and (v->>'riding')::bigint = 250 and not (v->>'settled')::boolean
                     and (v->>'race_secs')::int = 64,
                     'solo racing, not paid until the finish: ' || v::text) from ctx where k = 'solo_run';
select pg_temp.check((select phase_at between now() + interval '63 seconds' and now() + interval '65 seconds'
                        from public.casino_tables where id = (select (v->>'table_id')::bigint from ctx where k = 'solo')), 'race runs 64 s');
select pg_temp.check((select count(*) from public.casino_rounds where user_id = pg_temp.u(1) and game = 'race') = 0, 'no round before the finish');
do $$ begin perform casino_test.as_user(pg_temp.u(1)); perform public.casino_leave('race'); raise exception 'FAIL: left mid race';
exception when raise_exception then if sqlerrm not like 'casino: finish your hand%' then raise; end if; end $$;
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
select pg_temp.check(pg_temp.bal(1) = 9750 + (v->'bets'->0->>'payout')::bigint and pg_temp.riding(1) = 0, 'solo paid at the finish')
  from ctx where k = 'solo_run';
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(1)) = pg_temp.bal(1), 'ledger sums to balance');
select pg_temp.check((select count(*) from public.casino_rounds where user_id = pg_temp.u(1) and game = 'race' and status = 'done') = 1, 'bet recorded');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_leave('race')->>'ok')::boolean, 'leave solo');
select pg_temp.check((public.casino_race_state()->'table') = 'null'::jsonb, 'left: table null');
reset role;

-- 4. No-team user refused.
set role authenticated;
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin perform public.casino_race_state(); raise exception 'FAIL: no-team state';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
do $$ begin perform public.casino_race_bet(1, 10); raise exception 'FAIL: no-team bet';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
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
select pg_temp.check(pg_temp.bal(1) = (select b from before_a1 where n = 1) and pg_temp.riding(1) = 300, 'nobody paid at post time');
select public.casino_race_settle((select id from ta));
select public.casino_race_settle((select id from ta));   -- idempotent
select pg_temp.check(pg_temp.bal(1) = (select b from before_a1 where n = 1) + pg_temp.pays((select v->'horses' from ctx where k = 'A1'), 3, 300),
                     'winner paid exactly (once)');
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
select pg_temp.expire((select id from ta));
select pg_temp.check(pg_temp.state(1)->>'phase' = 'done' and (pg_temp.state(1)->>'settled')::boolean, 'race over: done and paid');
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
select pg_temp.expire((select id from ta)); select pg_temp.state(1);   -- results over -> race 3
select pg_temp.check(pg_temp.state(1)->>'phase' = 'betting' and (pg_temp.state(1)->>'race_no')::int = 3, 'race A3 open');
create temp table before_a3 as select n, pg_temp.bal(n) b from unnest(array[1, 4, 7, 8, 10]) n;
select pg_temp.bet(7, 4, 500);
select pg_temp.check(pg_temp.state(4)->>'phase' = 'betting', 'timer not up yet');
select pg_temp.check((select phase_at between now() + interval '29 seconds' and now() + interval '31 seconds' from public.casino_tables where id = (select id from ta)), 'timer is 30 s');
select pg_temp.expire((select id from ta));
insert into ctx select 'A3', pg_temp.state(4);
select pg_temp.check(v->>'phase' = 'racing' and jsonb_array_length(v->'bets') = 1, 'posted at the timer') from ctx where k = 'A3';
select public.casino_race_settle((select id from ta));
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
select public.casino_race_settle((select id from tb));
select pg_temp.check(pg_temp.bal(11) = (select b from before_b where n = 11) - 400
                       + case when (v->'order'->>0)::int = 1 then pg_temp.pays(v->'horses', 1, 400) else 0 end
                     and pg_temp.bal(12) = (select b from before_b where n = 12) - 600
                       + case when (v->'order'->>0)::int = 2 then pg_temp.pays(v->'horses', 2, 600) else 0 end,
                     'B settled independently') from ctx where k = 'B1';
select pg_temp.check(pg_temp.bal(n) >= 0 and (select v->>'phase' from ctx where k = 'A3') = 'racing', 'table A untouched by B ' || n) from unnest(array[1]) n;

-- 6. Statistics: 2000 solo races through the real draw (commissioner at a solo table).
-- Ten calls of 200, each its own transaction: in one transaction the dead rows pile up and it takes minutes.
select pg_temp.sit(6, true);
create temp table stats (favw int, lngw int, spent bigint, back bigint);
create temp table stats_from as select pg_temp.bal(6) b;
create or replace function pg_temp.races(n int) returns void language plpgsql as $$
declare v jsonb; fav int; lng int; favw int := 0; lngw int := 0; spent bigint := 0; back bigint := 0; tid bigint;
begin
  tid := (select table_id from public.casino_seats where user_id = pg_temp.u(6) and left_at is null);
  for i in 1..n loop
    v := pg_temp.state(6);
    if v->>'phase' <> 'betting' then raise exception 'FAIL: stats not betting %', v; end if;
    select (x->>'n')::int into fav from jsonb_array_elements(v->'horses') x
     order by (x->>'num')::numeric / (x->>'den')::int, (x->>'n')::int limit 1;
    select (x->>'n')::int into lng from jsonb_array_elements(v->'horses') x
     order by (x->>'num')::numeric / (x->>'den')::int desc, (x->>'n')::int limit 1;
    v := pg_temp.bet(6, 1 + (i % 6), 1);
    spent := spent + 1; back := back + (v->'bets'->0->>'payout')::bigint;
    if (v->'order'->>0)::int = fav then favw := favw + 1; end if;
    if (v->'order'->>0)::int = lng then lngw := lngw + 1; end if;
    perform pg_temp.expire(tid);
  end loop;
  insert into stats values (favw, lngw, spent, back);
end $$;
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
select pg_temp.races(200);
do $$
declare f int; l int; s bigint; b bigint;
begin
  perform pg_temp.state(6);   -- the last race ends and pays
  select sum(favw), sum(lngw), sum(spent), sum(back) into f, l, s, b from stats;
  raise notice 'favorite won %, longest shot won %, returned % of %', f, l, b, s;
  perform pg_temp.check(s = 2000, '2000 races run');
  perform pg_temp.check(f > l * 3, format('favorite %s vs long shot %s', f, l));
  perform pg_temp.check(f between 500 and 1000, 'favorite win rate plausible ' || f);
  perform pg_temp.check(pg_temp.bal(6) = (select stats_from.b from stats_from) - s + b, 'stats balance exact');
  perform pg_temp.check((select count(*) from public.casino_rounds where user_id = pg_temp.u(6)) = 2000, '2000 bets recorded');
end $$;


-- 8. Every bet type on a fixed card and a fixed order (vectors shared with racing.test.mjs).
create temp table gold (k text primary key, v jsonb);
insert into gold values ('card', '[{"n":1,"num":3,"den":2,"name":"Hook ''Em Hustle","color":"#e53935"},{"n":2,"num":5,"den":2,"name":"Pylon Cam","color":"#1e88e5"},{"n":3,"num":4,"den":1,"name":"Sack Lunch","color":"#fdd835"},{"n":4,"num":8,"den":1,"name":"Muffed Punt","color":"#43a047"},{"n":5,"num":10,"den":1,"name":"Flea Flicker","color":"#8e24aa"},{"n":6,"num":15,"den":1,"name":"Rivalry Week","color":"#ff7a00"}]'),
  ('odds', '{"win": {"1": 250, "2": 350, "3": 500, "4": 900, "5": 1100, "6": 1600}, "show": {"1": 114, "2": 131, "3": 161, "4": 258, "5": 308, "6": 434}, "place": {"1": 150, "2": 189, "3": 255, "4": 438, "5": 531, "6": 763}, "exacta": {"1-2": 709, "1-3": 1013, "1-4": 1825, "1-5": 2230, "1-6": 3244, "2-1": 817, "2-3": 1635, "2-4": 2944, "2-5": 3598, "2-6": 5234, "3-1": 1284, "3-2": 1797, "3-4": 4623, "3-5": 5650, "3-6": 8219, "4-1": 2527, "4-2": 3539, "4-3": 5055, "4-5": 11122, "4-6": 16178, "5-1": 3149, "5-2": 4409, "5-3": 6299, "5-4": 11339, "5-6": 20158, "6-1": 4704, "6-2": 6586, "6-3": 9408, "6-4": 16935, "6-5": 20699}, "quinella": {"1-2": 380, "1-3": 566, "1-4": 1059, "1-5": 1305, "1-6": 1920, "2-3": 856, "2-4": 1607, "2-5": 1981, "2-6": 2916, "3-4": 2414, "3-5": 2978, "3-6": 4386, "4-5": 5614, "4-6": 8274, "5-6": 10212}, "trifecta": {"1-2-3": 1648, "1-2-4": 2967, "1-2-5": 3626, "1-2-6": 5275, "1-3-2": 1952, "1-3-4": 5021, "1-3-5": 6137, "1-3-6": 8926, "1-4-2": 4082, "1-4-3": 5832, "1-4-5": 12831, "1-4-6": 18663, "1-5-2": 5147, "1-5-3": 7353, "1-5-4": 13236, "1-5-6": 23532, "1-6-2": 7810, "1-6-3": 11157, "1-6-4": 20083, "1-6-5": 24546, "2-1-3": 1899, "2-1-4": 3419, "2-1-5": 4179, "2-1-6": 6078, "2-3-1": 2717, "2-3-4": 9783, "2-3-5": 11957, "2-3-6": 17392, "2-4-1": 5545, "2-4-3": 11091, "2-4-5": 24401, "2-4-6": 35493, "2-5-1": 6960, "2-5-3": 13920, "2-5-4": 25056, "2-5-6": 44544, "2-6-1": 10495, "2-6-3": 20990, "2-6-4": 37783, "2-6-5": 46180, "3-1-2": 2473, "3-1-4": 6359, "3-1-5": 7773, "3-1-6": 11306, "3-2-1": 2986, "3-2-4": 10753, "3-2-5": 13142, "3-2-6": 19116, "3-4-1": 9698, "3-4-2": 13578, "3-4-5": 42675, "3-4-6": 62073, "3-5-1": 12139, "3-5-2": 16995, "3-5-4": 43702, "3-5-6": 77693, "3-6-1": 18241, "3-6-2": 25537, "3-6-4": 65669, "3-6-5": 80262, "4-1-2": 5654, "4-1-3": 8078, "4-1-5": 17772, "4-1-6": 25850, "4-2-1": 6665, "4-2-3": 13331, "4-2-5": 29330, "4-2-6": 42662, "4-3-1": 10606, "4-3-2": 14848, "4-3-5": 46667, "4-3-6": 67879, "4-5-1": 26367, "4-5-2": 36913, "4-5-3": 52734, "4-5-6": 168749, "4-6-1": 39501, "4-6-2": 55301, "4-6-3": 79002, "4-6-5": 173805, "5-1-2": 7268, "5-1-3": 10383, "5-1-4": 18690, "5-1-6": 33227, "5-2-1": 8528, "5-2-3": 17056, "5-2-4": 30702, "5-2-6": 54581, "5-3-1": 13533, "5-3-2": 18946, "5-3-4": 48719, "5-3-6": 86613, "5-4-1": 26879, "5-4-2": 37631, "5-4-3": 53759, "5-4-6": 172030, "5-6-1": 50236, "5-6-2": 70330, "5-6-3": 100472, "5-6-4": 180849, "6-1-2": 11323, "6-1-3": 16176, "6-1-4": 29117, "6-1-5": 35588, "6-2-1": 13205, "6-2-3": 26410, "6-2-4": 47539, "6-2-5": 58103, "6-3-1": 20880, "6-3-2": 29233, "6-3-4": 75171, "6-3-5": 91876, "6-4-1": 41349, "6-4-2": 57888, "6-4-3": 82698, "6-4-5": 181936, "6-5-1": 51583, "6-5-2": 72216, "6-5-3": 103166, "6-5-4": 185699}}');
select pg_temp.check(public.casino_race_odds((select v from gold where k = 'card')) = (select v from gold where k = 'odds'), 'odds = golden table (same as the JS mirror)');
select pg_temp.check((select count(*) from jsonb_object_keys(v->'trifecta')) = 120 and (select count(*) from jsonb_object_keys(v->'exacta')) = 30
                     and (select count(*) from jsonb_object_keys(v->'quinella')) = 15, 'price table sizes') from gold where k = 'odds';
create temp table bv (type text, horses int[], unit bigint, want bigint, cost bigint);
insert into bv values
  ('win', '{3}', 100, 500, 100), ('win', '{1}', 100, 0, 100), ('win', '{3}', 7, 35, 7),
  ('place', '{3}', 100, 255, 100), ('place', '{1}', 100, 150, 100), ('place', '{2}', 100, 0, 100), ('place', '{1}', 3, 4, 3),
  ('show', '{2}', 100, 131, 100), ('show', '{1}', 50, 57, 50), ('show', '{6}', 100, 0, 100),
  ('exacta', '{3,1}', 10, null, 10), ('exacta', '{1,3}', 10, 0, 10), ('exacta_box', '{1,3}', 10, null, 20), ('exacta_box', '{1,2,3}', 10, null, 60),
  ('trifecta', '{3,1,2}', 10, 247, 10), ('trifecta', '{1,3,2}', 10, 0, 10),
  ('trifecta_box', '{1,2,3}', 10, 247, 60), ('trifecta_box', '{1,2,3,4}', 1, 24, 24), ('trifecta_box', '{1,2,4}', 10, 0, 60),
  ('quinella', '{1,3}', 10, null, 10), ('quinella', '{3,1}', 10, null, 10), ('quinella', '{2,3}', 10, 0, 10);
update bv set want = (select floor(unit * (v->'exacta'->>'3-1')::numeric / 100) from gold where k = 'odds') where type in ('exacta', 'exacta_box') and want is null;
update bv set want = (select floor(unit * (v->'quinella'->>'1-3')::numeric / 100) from gold where k = 'odds') where type = 'quinella' and want is null;
select pg_temp.check(public.casino_race_bet_payout(public.casino_race_norm_bet(type, horses, unit), array[3,1,2,6,5,4], (select v from gold where k = 'odds')) = want,
                     format('pays %s %s x%s', type, horses, unit))
  from bv;
select pg_temp.check((public.casino_race_norm_bet(type, horses, unit)->>'cost')::bigint = cost, format('cost %s %s x%s', type, horses, unit)) from bv;
-- bad bets
do $$ declare b record; begin
  for b in select * from (values ('nope', '{1}'::int[], 10::bigint, 'pick a bet type'), ('win', '{1,2}', 10, 'needs 1 horses'),
      ('exacta', '{2,2}', 10, 'each horse once'), ('trifecta', '{1,2}', 10, 'needs 3'), ('trifecta_box', '{1,2}', 10, 'needs 3 to 6'),
      ('exacta_box', '{1,2,3,4,5,6,7}', 10, 'horse 1 to 6'), ('show', '{0}', 10, 'horse 1 to 6'), ('place', '{2}', 0, 'bets are 1'),
      ('quinella', null, 10, 'horse 1 to 6'), ('win', '{null}', 10, 'horse 1 to 6'), ('win', '{1}', null, 'bets are 1')) x(t, h, u, msg) loop
    begin perform public.casino_race_norm_bet(b.t, b.h, b.u); raise exception 'FAIL: bad bet accepted % %', b.t, b.h;
    exception when raise_exception then if sqlerrm not like '%' || b.msg || '%' then raise; end if; end;
  end loop;
end $$;

-- 8b. The same bets through the public RPCs on a solo table holding the golden card.
select pg_temp.sit(4, true) from (select casino_test.as_user(pg_temp.u(4)), public.casino_leave('race')) q;
insert into ctx select 'G', pg_temp.state(4);
update public.casino_tables set state = jsonb_build_object('horses', (select v from gold where k = 'card'), 'odds', (select v from gold where k = 'odds'))
 where id = (select (v->>'table_id')::bigint from ctx where k = 'G');
create temp table gb as select pg_temp.bal(4) b;
create or replace function pg_temp.add(n int, t text, h int[], u bigint) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_race_add_bet(t, h, u); end $$;
create or replace function pg_temp.ready(n int) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_race_ready(); end $$;
create or replace function pg_temp.cancel(n int, i int) returns jsonb language plpgsql as $$
begin perform casino_test.as_user(pg_temp.u(n)); return public.casino_race_cancel(i); end $$;
do $$ begin perform pg_temp.ready(4); raise exception 'FAIL: ready with no bets';
exception when raise_exception then if sqlerrm not like 'casino: place a bet first%' then raise; end if; end $$;
select pg_temp.add(4, type, horses, unit) from (select * from bv limit 10) q;
select pg_temp.check(pg_temp.state(4)->>'phase' = 'betting', 'solo: adding bets never posts');
do $$ begin perform pg_temp.add(4, 'win', array[1], 1); raise exception 'FAIL: 11th bet';
exception when raise_exception then if sqlerrm not like 'casino: ten bets%' then raise; end if; end $$;
select pg_temp.check(pg_temp.riding(4) = (select sum(cost) from (select cost from bv limit 10) q)
                     and pg_temp.bal(4) = (select b from gb) - pg_temp.riding(4), 'ten bets staked');
-- take back bets 0..9 one at a time from the front until the slip is empty, then re-add all 22 in two races
select pg_temp.cancel(4, 0) from generate_series(1, 10);
select pg_temp.check(pg_temp.riding(4) = 0 and pg_temp.bal(4) = (select b from gb), 'every bet refunded exactly');
do $$ begin perform pg_temp.cancel(4, 0); raise exception 'FAIL: cancel nothing';
exception when raise_exception then if sqlerrm not like 'casino: no such bet%' then raise; end if; end $$;
-- a box that costs more than the wallet is refused and changes nothing
select public.casino_apply(pg_temp.u(4), 'test', 100 - (select b from gb), null);
do $$ begin perform pg_temp.add(4, 'trifecta_box', array[1,2,3,4,5,6], 1); raise exception 'FAIL: overbet box';
exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end $$;
select pg_temp.check(pg_temp.bal(4) = 100 and pg_temp.riding(4) = 0, 'refused box changed nothing');
select pg_temp.add(4, 'trifecta_box', array[1,2,3,4], 4);   -- 24 x 4 = 96
select pg_temp.check(pg_temp.bal(4) = 4 and pg_temp.riding(4) = 96, 'box costs every combo up front');
do $$ begin perform pg_temp.add(4, 'exacta_box', array[1,2,3], 1); raise exception 'FAIL: 6 > 4';
exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end $$;
select pg_temp.cancel(4, 0);
select public.casino_apply(pg_temp.u(4), 'test', (select b from gb) - 100, null);
-- race G1: bets 1..11 of the vectors; race G2: bets 12..22. Fixed order 3-1-2-6-5-4.
do $$ declare part int; tid bigint := (select (v->>'table_id')::bigint from ctx where k = 'G'); b0 bigint; vv jsonb; want bigint; cost bigint;
begin
  for part in 0..1 loop
    if part = 1 then
      update public.casino_tables set state = jsonb_build_object('horses', (select v from gold where k = 'card'), 'odds', (select v from gold where k = 'odds'),
             'last_result', state->'last_result') where id = tid;
    end if;
    b0 := pg_temp.bal(4);
    perform pg_temp.add(4, type, horses, unit) from (select *, row_number() over () r from bv) q where r > part * 11 and r <= part * 11 + 10;
    select sum(q.want), sum(q.cost) into want, cost from (select *, row_number() over () r from bv) q where r > part * 11 and r <= part * 11 + 10;
    perform pg_temp.check(pg_temp.riding(4) = cost, 'riding = all costs');
    perform public.casino_race_resolve(tid, array[3,1,2,6,5,4], 9);
    vv := pg_temp.state(4);
    perform pg_temp.check(vv->>'phase' = 'racing' and (vv->'bets'->0->>'payout')::bigint = want and jsonb_array_length(vv->'bets'->0->'bets') = 10,
                          format('part %s priced %s: %s', part, want, vv->'bets'));
    perform pg_temp.check((select bool_and((b->>'payout')::bigint = q.want) from jsonb_array_elements(vv->'bets'->0->'bets') with ordinality e(b, i)
                             join (select *, row_number() over () r from bv) q on q.r = part * 11 + e.i), 'each ticket priced right');
    perform pg_temp.check(pg_temp.bal(4) = b0 - cost, 'not paid while racing');
    perform pg_temp.expire(tid);
    vv := pg_temp.state(4);
    perform pg_temp.check(vv->>'phase' = 'betting' and pg_temp.bal(4) = b0 - cost + want and pg_temp.riding(4) = 0, format('part %s paid at the finish', part));
  end loop;
end $$;
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(4)) = pg_temp.bal(4), 'G ledger exact');

-- 9. Shared table, different bet types on one race; ready flags; a bettor who walks away is paid.
do $$ declare n int; begin
  foreach n in array array[1, 7, 8, 9, 10, 11, 12] loop perform casino_test.as_user(pg_temp.u(n)); perform public.casino_leave('race'); end loop;
end $$;
-- a fresh shared table (the busiest-table pick could land on table A mid-race: timing dependent)
create temp table tm as with t as (insert into public.casino_tables (game, private, max_seats) values ('race', false, 6) returning id) select id from t;
do $$ declare n int; begin
  foreach n in array array[7, 8] loop
    perform casino_test.as_user(pg_temp.u(n)); perform public.casino_sit('race', false, (select id from tm));
  end loop;
end $$;
select pg_temp.check((pg_temp.state(7)->>'table_id')::bigint = (select id from tm) and (pg_temp.state(8)->>'seat_count')::int = 2, 'two at one table');
update public.casino_tables set state = jsonb_build_object('horses', (select v from gold where k = 'card'), 'odds', (select v from gold where k = 'odds'))
 where id = (select id from tm);
create temp table before_m as select n, pg_temp.bal(n) b from unnest(array[7, 8]) n;
select pg_temp.add(7, 'exacta_box', array[1,3], 50);     -- 100, hits 3-1
select pg_temp.add(8, 'trifecta', array[3,1,2], 5);      -- hits
select pg_temp.add(8, 'show', array[6], 20);             -- misses
select pg_temp.check((select phase_at between now() + interval '29 seconds' and now() + interval '31 seconds' from public.casino_tables where id = (select id from tm)), 'shared: 30 s clock from the first bet');
select pg_temp.ready(7);
insert into ctx select 'M1', pg_temp.state(8);
select pg_temp.check(v->>'phase' = 'betting' and (select bool_and((b->>'name' = 'Loser 7') = (b->>'ready')::boolean) from jsonb_array_elements(v->'bets') b)
                     and (select jsonb_array_length(b->'bets') from jsonb_array_elements(v->'bets') b where (b->>'me')::boolean) = 2,
                     'one ready, one not: still betting ' || (v->'bets')::text) from ctx where k = 'M1';
-- player 7 walks away (stops polling); player 8 says ready -> post (random order, so fix it by resolving first)
update public.casino_seats set last_seen = now() - interval '10 minutes' where user_id = pg_temp.u(7) and left_at is null;
select public.casino_race_resolve((select id from tm), array[3,1,2,6,5,4], 5);
do $$ begin perform pg_temp.ready(8); raise exception 'FAIL: ready after post';
exception when raise_exception then if sqlerrm not like 'casino: betting is closed%' then raise; end if; end $$;
select pg_temp.state(8);   -- 7 is idle but riding: must NOT be stood up
select pg_temp.check(exists (select 1 from public.casino_seats where user_id = pg_temp.u(7) and left_at is null), 'riding walk-away keeps the seat');
select pg_temp.expire((select id from tm));
select pg_temp.state(8);   -- the race ends: everyone is paid, 7 included
select pg_temp.check(pg_temp.bal(7) = (select b from before_m where n = 7) - 100 + (select floor(50 * (v->'exacta'->>'3-1')::numeric / 100) from gold where k = 'odds'),
                     'walk-away exacta box paid');
select pg_temp.check(pg_temp.bal(8) = (select b from before_m where n = 8) - 25 + (select floor(5 * (v->'trifecta'->>'3-1-2')::numeric / 100) from gold where k = 'odds'),
                     'trifecta paid, show lost');
select pg_temp.state(8);
select pg_temp.check(not exists (select 1 from public.casino_seats where user_id = pg_temp.u(7) and left_at is null), 'paid walk-away stood up');
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = pg_temp.u(n)) = pg_temp.bal(n), 'M ledger ' || n) from unnest(array[7, 8]) n;
select pg_temp.check((select count(*) from public.casino_wallets where balance < 0) = 0, 'no negative wallet anywhere');

-- 10. Old-format seat caught mid-bet by the deploy ({race_no, horse, bet}) still settles.
select pg_temp.sit(9, true);
create temp table to_ as select table_id id from public.casino_seats where user_id = pg_temp.u(9) and left_at is null;
select pg_temp.state(9);
update public.casino_tables set state = jsonb_build_object('horses', (select v from gold where k = 'card')) where id = (select id from to_);
create temp table b9 as select pg_temp.bal(9) b;
select public.casino_apply(pg_temp.u(9), 'race', -40, null);
update public.casino_seats set riding = 40, state = jsonb_build_object('race_no', (select hand_no from public.casino_tables where id = (select id from to_)), 'horse', 3, 'bet', 40)
 where user_id = pg_temp.u(9) and left_at is null;
select public.casino_race_resolve((select id from to_), array[3,1,2,6,5,4], 1);
select public.casino_race_settle((select id from to_));
select pg_temp.check(pg_temp.bal(9) = (select b from b9) - 40 + 200 and pg_temp.riding(9) = 0, 'old-format win bet paid 4-1');

-- 12. Post clock resets when every bet is taken back (else the next bet posts at once).
create temp table tc as with t as (insert into public.casino_tables (game, private, max_seats) values ('race', false, 6) returning id) select id from t;
do $$ declare n int; begin
  foreach n in array array[11, 12] loop
    perform casino_test.as_user(pg_temp.u(n)); perform public.casino_sit('race', false, (select id from tc));
  end loop;
end $$;
select pg_temp.state(11);
select pg_temp.check((select count(*) from public.casino_seats where table_id = (select id from tc) and left_at is null) = 2, 'clock table: two seats');
select pg_temp.add(11, 'win', array[1], 10);
select pg_temp.check((select phase_at <> 'infinity' from public.casino_tables where id = (select id from tc)), 'clock started');
select pg_temp.cancel(11, 0);
select pg_temp.state(12);
select pg_temp.check((select phase_at = 'infinity' from public.casino_tables where id = (select id from tc)), 'no bets left: clock stopped');
update public.casino_tables set updated_at = now() where id = (select id from tc);
select pg_temp.add(12, 'show', array[2], 10);
select pg_temp.check(pg_temp.state(11)->>'phase' = 'betting'
                     and (select phase_at between now() + interval '29 seconds' and now() + interval '31 seconds' from public.casino_tables where id = (select id from tc)),
                     'next bet: fresh 30 s clock, no instant post');

-- 11. Lock order (deadlock seen 2026-12-10: a poll locked its seat, then waited on the
-- table while the end-of-race payout held the table and waited on that seat).
-- Every racing function that touches a seat's last_seen locks the table first.
select pg_temp.check(position('for update' in prosrc) between 1 and position('last_seen = now()' in prosrc), 'table locked before seat: ' || proname)
  from pg_proc where proname in ('casino_race_state', 'casino_race_my_open_seat');

-- 7. No DELETE anywhere in the racing functions.
select pg_temp.check(not exists (select 1 from pg_proc where proname like 'casino_race%' and prosrc ~* '\mdelete\M'), 'no DELETE in racing functions');
select 'racing: all passed';
