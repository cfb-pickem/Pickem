-- Who gets in, edge cases (adversarial pass 2026-12-10, tester 5). Run: tools/casino/run.sh access
-- Fixture users are in tools/casino/mirror.sql (L eliminated, P seeded, N no team, X Picky exhibition, C commissioner).
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- A user with two teams, one of them seeded, is a playoff user (standing only: since 2026-12-12 the
-- whole league gets in, seeded or not).
insert into auth.users values ('d0000000-0000-0000-0000-000000000001', 'two@test') on conflict do nothing;
insert into public.teams (team_id, team_name, user_id) values
  (41, 'Two A', 'd0000000-0000-0000-0000-000000000001'),
  (42, 'Two B', 'd0000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.playoffs values (2026, 42, 7, 'auto') on conflict do nothing;
select pg_temp.check(public.casino_standing('d0000000-0000-0000-0000-000000000001') = 'playoff', 'two teams, one seeded: playoff');
-- Seeded only LAST season counts for nothing this season (Loser was seeded in 2025).
select pg_temp.check(public.casino_standing('11111111-1111-1111-1111-111111111111') = 'eliminated', 'last season''s seed does not lock you out');
-- Owning only Picky's exhibition team is no team.
select pg_temp.check(public.casino_standing('55555555-5555-5555-5555-555555555555') = 'no_team', 'exhibition owner: no team');

-- Two-team playoff user (not eliminated) walks in, gets the 10,000 welcome and can play.
set role authenticated;
select casino_test.as_user('d0000000-0000-0000-0000-000000000001');
select pg_temp.check((public.casino_status()->>'allowed')::boolean, 'two-team status allowed');
select pg_temp.check((public.casino_enter()->>'balance')::bigint = 10000, 'two-team enters with 10000');
select pg_temp.check((r->>'balance')::bigint = 10000 - 100 + (r->>'payout')::bigint, 'two-team spins')
  from (select public.casino_slots_spin(100) r) x;
-- Exhibition-only owner and no-team user are not league members: refused everywhere, no wallet.
select casino_test.as_user('55555555-5555-5555-5555-555555555555');
do $$ begin perform public.casino_feed(); raise exception 'FAIL: exhibition owner read the feed'; exception when raise_exception then
  if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
select pg_temp.check((public.casino_enter()->>'allowed')::boolean = false, 'exhibition owner enter refused');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean = false, 'no-team enter refused');
-- Loser walks in (wallet for the no_playoffs check below).
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean, 'loser enters');
reset role;
select pg_temp.check(not exists (select 1 from public.casino_wallets where user_id in
  ('55555555-5555-5555-5555-555555555555', '33333333-3333-3333-3333-333333333333')),
  'refused users have no wallet');

-- A JWT for a user that no longer exists (deleted account, token still unexpired) is no team.
set role authenticated;
select casino_test.as_user('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
select pg_temp.check((public.casino_status()->>'standing') = 'no_team', 'ghost uid is no team');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean = false, 'ghost uid enter refused');
reset role;

-- No seeds for the current season yet (a new season's games land in all_games): members still get in
-- (the casino is for the whole league now). The commissioner keeps his override.
insert into public.all_games ("GameId", cfb_season) values (900, 2027) on conflict do nothing;
select pg_temp.check(public.casino_standing('11111111-1111-1111-1111-111111111111') = 'no_playoffs', 'new season: loser is no_playoffs');
select pg_temp.check(public.casino_standing('22222222-2222-2222-2222-222222222222') = 'no_playoffs', 'new season: last season''s seed is no_playoffs');
select pg_temp.check(public.casino_standing('66666666-6666-6666-6666-666666666666') = 'commissioner', 'new season: commissioner keeps the override');
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check((public.casino_status()->>'allowed')::boolean, 'no_playoffs status allowed');
select pg_temp.check((public.casino_status()->>'balance') is not null, 'no_playoffs status shows the balance');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean, 'no_playoffs member enters');
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.check((public.casino_enter()->>'balance')::bigint = 10000, 'new season: first-time member gets 10000');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check((public.casino_enter()->>'allowed')::boolean = false, 'new season: no-team still refused');
reset role;
select 'access: all passed';
