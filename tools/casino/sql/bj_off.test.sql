-- The tiebreaker blackjack pit (bj_week_open) goes dark once playoff seeds exist,
-- and the site_flags toggle brings it back. Migration 20261210150600.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;

-- A future tiebreaker game in 2026 week 15 and in 2027 week 1 (no seeds in 2027).
insert into public.all_games values
  (100, 2026, 15, false, true, to_char((now() at time zone 'America/Chicago') + interval '2 days', 'YYYY-MM-DD HH24:MI:SS')),
  (200, 2027, 1, true, false, to_char((now() at time zone 'America/Chicago') + interval '2 days', 'YYYY-MM-DD HH24:MI:SS'));

select pg_temp.check(not public.bj_enabled_for(2026), '2026 has seeds: pit off');
select pg_temp.check(not public.bj_week_open(2026, 15), 'week 15 closed in the playoffs');
select pg_temp.check(public.bj_enabled_for(2027), 'no seeds: pit on');
select pg_temp.check(public.bj_week_open(2027, 1), 'regular season week still opens');
select pg_temp.check(public.bj_enabled(), 'current season (2027 here) on');

update public.site_flags set enabled = true where name = 'tiebreaker_blackjack_in_playoffs';
select pg_temp.check(public.bj_week_open(2026, 15), 'flag on: playoff week opens again');
update public.site_flags set enabled = false where name = 'tiebreaker_blackjack_in_playoffs';

set role anon;
select pg_temp.check((select count(*) from public.site_flags) = 1, 'anon reads flags');
do $$ begin update public.site_flags set enabled = true; raise exception 'FAIL: anon flipped flag';
exception when insufficient_privilege then null; end $$;
reset role;
select 'bj_off: all passed';
