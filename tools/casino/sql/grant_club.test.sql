-- Picky grants Players Club membership (20261217190000_casino_grant_club.sql).
-- Run: tools/casino/run.sh grant_club
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;

-- L = Loser (team 1), B = Loser 2 (team 4)
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select pg_temp.check(pg_temp.err('public.casino_grant_club(''44444444-4444-4444-4444-444444444444'')') like '%permission denied%',
                     'players cannot grant themselves the club');
reset role;
select pg_temp.check(pg_temp.err('public.casino_grant_club(''99999999-9999-9999-9999-999999999999'')') like '%no wallet%', 'no wallet, no club');

-- Not a member: at 0 nothing lands by itself.
update public.casino_wallets set balance = 0, broke_grants = 9 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 0, 'no club, no auto reload');

-- The grant while sitting at 0: member for life, no gift, no invite, no room; the club's 1,000 lands now.
select pg_temp.check(public.casino_grant_club('11111111-1111-1111-1111-111111111111') @> '{"ok": true, "already": false, "status": "none"}', 'granted');
select pg_temp.check((select club_at is not null and status = 'none' and invite_no = 0 and paid_invite = 0 and trips = 0
                        from public.casino_vip where user_id = '11111111-1111-1111-1111-111111111111'), 'club only: no invite, no trip');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'club bail at once, no 50,000 gift');
select pg_temp.check((select count(*) from public.casino_ledger where user_id = '11111111-1111-1111-1111-111111111111'
                        and note->>'auto' = 'players club auto-reload') = 1, 'one club reload');
select pg_temp.check((select broke_grants from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111') = 10, 'counts as a reload');
select pg_temp.check((select room from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111') = 'main', 'still on the main floor');

-- Again: nothing changes, nothing paid twice.
select pg_temp.check(public.casino_grant_club('11111111-1111-1111-1111-111111111111') @> '{"already": true}', 'second grant is a no-op');
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'no second payment');

-- Next bankruptcy: the club pays by itself.
update public.casino_wallets set balance = 0 where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111') = 1000, 'auto-reload on the next bust');

set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_status()->'diamond'->'vip' @> '{"club": true, "status": "none"}', 'page sees the club');
reset role;
select pg_temp.check((select x @> '{"club": true, "vegas": false}' from jsonb_array_elements(public.casino_badges()) x where (x->>'team_id')::int = 1), 'club badge');
select pg_temp.check(not exists (select 1 from public.casino_vip where user_id = '44444444-4444-4444-4444-444444444444' and club_at is not null), 'B untouched');
