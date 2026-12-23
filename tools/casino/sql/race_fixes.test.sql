-- The 2026-12-23 bug hunt, racing + the $10 Million Club. Run with tools/casino/run.sh race_fixes.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$
  select ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid $$;
create or replace function pg_temp.me(n int) returns void language sql as $$ select casino_test.as_user(pg_temp.u(n)) $$;
create or replace function pg_temp.err(n int, q text) returns text language plpgsql as $$
begin perform pg_temp.me(n); execute 'select ' || q; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.tid(n int) returns bigint language sql as $$
  select table_id from public.casino_seats where user_id = pg_temp.u(n) and game = 'race' and left_at is null $$;
create or replace function pg_temp.expire(t bigint) returns void language sql as $$
  update public.casino_tables set phase_at = now() - interval '1 second' where id = t $$;
create temp table ctx (k text primary key, v jsonb);

do $$ begin for i in 7..10 loop perform pg_temp.me(i); perform public.casino_enter(); end loop; end $$;

-- 1. No max means no max: a 5M deed on a horse in the Club, 1.5M in Vegas. The main floor keeps 50,000.
update public.casino_wallets set balance = 60000000 where user_id = pg_temp.u(7);
select pg_temp.me(7); select public.casino_room('tenm') is not null; select public.casino_sit('race', true, null) is not null;
select pg_temp.check(pg_temp.err(7, $q$public.casino_race_add_bet('win', array[1], 5000000)$q$) is null, 'a 5M ticket in the Club');
select pg_temp.check(pg_temp.err(7, $q$public.casino_race_add_bet('win', array[2], 9000000000000000000)$q$) like 'casino:%', 'a silly number gets a plain answer');
select pg_temp.me(8); select public.casino_sit('race', true, null) is not null;
select pg_temp.check(pg_temp.err(8, $q$public.casino_race_add_bet('win', array[1], 1500000)$q$) like '%1 to 50,000%', 'the main floor cap');

-- 2. Video poker in the Club takes a yacht: 1 coin of 10M, 5 of 2M.
select pg_temp.check(pg_temp.err(7, $q$public.casino_vpx_deal('job', 5, 2000000)$q$) is null, '5 coins of 2M');

-- 3. Falling under 10M: off the Club table, back on the main floor, and climbing back doesn't re-enter by itself.
update public.casino_wallets set balance = 10000000 where user_id = pg_temp.u(9);
select pg_temp.me(9); select public.casino_room('tenm') is not null; select public.casino_sit('race', false, null) is not null;
select public.casino_race_add_bet('win', array[1], 500000) is not null;
select pg_temp.check(public.casino_my_room(pg_temp.u(9)) = 'tenm', 'still a member while it rides');
insert into ctx select 'club', to_jsonb(pg_temp.tid(9));
select public.casino_race_resolve(pg_temp.tid(9), array[2, 3, 4, 5, 6, 1], 1) is not null;
select pg_temp.expire(pg_temp.tid(9));
select public.casino_race_state() is not null;
select pg_temp.check((select room from public.casino_wallets where user_id = pg_temp.u(9)) = 'main', 'the room is the main floor again');
select pg_temp.check(pg_temp.tid(9) is null, 'the Club seat is gone');
select pg_temp.check(pg_temp.err(9, $q$public.casino_race_add_bet('win', array[1], 1)$q$) is not null, 'no 1-chip bets at the Club table');
-- ... and the race that did it is still there to read
insert into ctx select 'st', public.casino_race_state();
select pg_temp.check(v->'table' = 'null'::jsonb and (v->'last_result'->'order'->>0)::int = 2
  and jsonb_array_length(v->'last_result'->'horses') = 6 and jsonb_array_length(v->'last_result'->'bets') = 1
  and (v->'last_result'->'bets'->0->>'me')::boolean and (v->'last_result'->'bets'->0->>'bet')::bigint = 500000
  and not (v->'last_result'->'bets'->0 ? 'uid'), 'my last race comes with the lobby: ' || v::text) from ctx where k = 'st';
update public.casino_wallets set balance = 20000000 where user_id = pg_temp.u(9);
select pg_temp.check(public.casino_my_room(pg_temp.u(9)) = 'main', 'back over 10M: the door, not the table');
update public.casino_rounds set created_at = now() - interval '1 hour' where user_id = pg_temp.u(9);
select pg_temp.check(not (public.casino_race_state() ? 'last_result'), 'an old race is not news');

-- 4. What the result shows is what was paid: the tier / room bonus comes with it.
update public.casino_wallets set balance = 100000, broke_grants = 300 where user_id = pg_temp.u(10);
select pg_temp.me(10); select public.casino_sit('race', true, null) is not null;
select public.casino_race_add_bet('win', array[1], 10000) is not null;
select public.casino_race_resolve(pg_temp.tid(10), array[1, 2, 3, 4, 5, 6], 1) is not null;
insert into ctx select 'run', public.casino_race_state();
select pg_temp.expire(pg_temp.tid(10));
insert into ctx select 'end', public.casino_race_state();
do $$ declare r jsonb; e jsonb; paid bigint; begin
  select v->'bets'->0 into r from ctx where k = 'run';
  select v->'last_result'->'bets'->0 into e from ctx where k = 'end';
  select delta into paid from public.casino_ledger where user_id = pg_temp.u(10) and game = 'race' order by id desc limit 1;
  perform pg_temp.check((r->>'bonus')::bigint > 0, 'a Diamond win has a bonus');
  perform pg_temp.check((r->>'payout')::bigint + (r->>'bonus')::bigint = paid, 'shown at the wire = paid ' || paid);
  perform pg_temp.check((e->>'payout')::bigint + (e->>'bonus')::bigint = paid, 'and in the last result');
end $$;

-- 5. New Year's: over the budget at 10:20 PM there is no tomorrow.
do $$ declare w record; r jsonb; begin
  select * into w from public.casino_nye_window();
  update public.casino_giveaway_cfg set value = 0 where key = 'day_cap';
  r := public.casino_nye_claim_core(pg_temp.u(8), w.opens_at + interval '20 minutes');
  perform pg_temp.check(r->>'reason' = 'tapped_out' and r->>'message' not like '%tomorrow%', 'no "tomorrow": ' || r::text);
end $$;
select 'race fixes: passed';
