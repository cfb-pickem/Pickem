-- No max bet in Vegas or Evil Picky's Casino; the main floor keeps its 50,000 cap
-- and the 5,000 Vegas/Evil minimum stays (20261213035000_casino_vegas_no_max.sql).
-- Run: tools/casino/run.sh vegas_nomax.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;

-- A = Seeded (team 2, goes to Vegas), B = Loser 2 (team 4, robs into Evil), L = Loser (team 1, main floor).
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222'); select public.casino_enter();
select casino_test.as_user('44444444-4444-4444-4444-444444444444'); select public.casino_enter();
select casino_test.as_user('11111111-1111-1111-1111-111111111111'); select public.casino_enter();
reset role;

-- MAIN FLOOR: still capped at 50,000, even with 400,000 in the wallet.
update public.casino_wallets set balance = 90000 where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "main", "max_bet": 50000}', 'main floor shows the 50,000 max');
reset role;
select pg_temp.check(pg_temp.err('public.casino_take_bet(''11111111-1111-1111-1111-111111111111'', ''slots'', 50001)') like '%1 to 50,000%', 'main floor: 50,001 refused');
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''11111111-1111-1111-1111-111111111111'', 60000, array[6, 2, 2])') like '%1 to 50,000%', 'main floor slots: 60,000 refused');

-- VEGAS: a 200,000 bet plays; the 5,000 minimum still holds.
update public.casino_wallets set balance = 400000 where user_id = '22222222-2222-2222-2222-222222222222';
set role authenticated;
select casino_test.as_user('22222222-2222-2222-2222-222222222222');
select public.casino_vip_accept();
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "vegas", "min_bet": 5000, "max_bet": null}', 'Vegas: no max on the page');
reset role;
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''22222222-2222-2222-2222-222222222222'', 200000, array[6, 2, 2])') is null, 'Vegas: 200,000 slots bet plays');
select pg_temp.check((select delta from public.casino_ledger where user_id = '22222222-2222-2222-2222-222222222222' and game = 'slots' order by id limit 1) = -200000, 'the 200,000 was taken');
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''22222222-2222-2222-2222-222222222222'', 4999, array[6, 2, 2])') like '%Table minimum in Vegas is 5,000%', 'Vegas minimum stays');
select pg_temp.check(pg_temp.err('public.casino_take_bet(''22222222-2222-2222-2222-222222222222'', ''slots'', 100000000)') not like '%1 to 50,000%', 'Vegas: only the wallet limits a bet');

-- EVIL (B robs in): a 200,000 bet plays there too.
insert into public.casino_vip (user_id, status, invite_no, paid_invite, trips, kick_no, kick_from)
values ('44444444-4444-4444-4444-444444444444', 'out', 1, 1, 1, 1, 'vegas')
on conflict (user_id) do update set status = 'out', kick_no = 1, kick_from = 'vegas';
update public.casino_wallets set balance = 90000 where user_id = '44444444-4444-4444-4444-444444444444';
select public.casino_rob_resolve('44444444-4444-4444-4444-444444444444', 0.0);
select pg_temp.check(public.casino_my_room('44444444-4444-4444-4444-444444444444') = 'evil' and pg_temp.bal('44444444-4444-4444-4444-444444444444') = 240000, 'B in Evil with 240,000');
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.check(public.casino_status()->'diamond' @> '{"room": "evil", "min_bet": 5000, "max_bet": null}', 'Evil: no max on the page');
reset role;
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''44444444-4444-4444-4444-444444444444'', 200000, array[6, 2, 2])') is null, 'Evil: 200,000 slots bet plays');
select pg_temp.check(pg_temp.err('public.casino_slots_resolve(''44444444-4444-4444-4444-444444444444'', 4000, array[6, 2, 2])') like '%Table minimum in Evil%', 'Evil minimum stays');
