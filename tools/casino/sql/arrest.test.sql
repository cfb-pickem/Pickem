-- Arrest, seizure and undo (20261223040100_casino_arrest.sql).
-- Run: tools/casino/run.sh arrest
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;

-- L = Loser (team 1), B = Loser 2 (team 4)
\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
create or replace function pg_temp.rows(u uuid) returns bigint language sql as $$ select count(*) from public.casino_ledger where user_id = u $$;
set role authenticated;
select casino_test.as_user(:L); select public.casino_enter();
select casino_test.as_user(:B); select public.casino_enter();
select pg_temp.check(public.casino_arrest() is null, 'nobody arrested');
select pg_temp.check(pg_temp.err('public.casino_arrest_seize(''x'', ''44444444-4444-4444-4444-444444444444'', ''{}'')') like '%permission denied%', 'players cannot arrest');
select pg_temp.check(pg_temp.err('public.casino_arrest_undo(''x'')') like '%permission denied%', 'players cannot undo');
reset role;

-- L: a club member who wears the crown, with chips on the felt at a table.
select public.casino_grant_club(:L);
select public.casino_apply(:L, 'test', 11117, null);
insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance, moved) values ('crowned', :L, 1, 'Loser', 21117, true);
insert into public.casino_lord (id, user_id, team_id, team_name, balance_at_crowning, active, reign, moved)
  values (true, :L, 1, 'Loser', 21117, true, (select max(reign) from public.casino_lord_reigns), true);
select pg_temp.check((select user_id from public.casino_lord) = :L, 'L is the Lord');

begin;
select pg_temp.check(public.casino_arrest_seize('k1', :L, '{"hands": 14}') @> '{"already": false, "seized": 21117, "riding": 0, "was_lord": true}', 'the whole wallet');
commit;
select pg_temp.check(pg_temp.bal(:L) = 0, 'zero, and the Players Club did not bail him out');
select pg_temp.check((select delta = -21117 and balance_after = 0 and note->>'key' = 'k1' from public.casino_ledger l join public.casino_arrests a on a.ledger_id = l.id), 'one ledger row');
select pg_temp.check((select not active from public.casino_lord) and public.casino_reload_phrase() like 'Chuck P is%',
                     'an arrested Lord loses the crown; nobody has a million, so there is no Lord');
select pg_temp.check((select (x->>'allowed')::boolean from jsonb_array_elements(public.casino_promo_stats()) x where x->>'user_id' = :L) is false, 'no promos for him');
select pg_temp.check((select (x->>'allowed')::boolean from jsonb_array_elements(public.casino_promo_stats()) x where x->>'user_id' = :B), 'promos for the others');
-- Again: nothing more.
select pg_temp.check(public.casino_arrest_seize('k1', :L, '{}') @> '{"already": true, "seized": 21117}', 'once per key');
select pg_temp.check((select count(*) from public.casino_ledger where game = 'seizure') = 1, 'still one row');

-- The page: everyone sees it once, he sees it as himself.
set role authenticated;
select casino_test.as_user(:B);
select pg_temp.check(public.casino_arrest() @> '{"name": "Loser", "is_me": false, "seen": false, "seized": 21117, "charges": {"hands": 14}}', 'B sees it');
select pg_temp.check(not public.casino_arrest() ? 'user_id', 'no user ids');
select public.casino_arrest_seen((public.casino_arrest()->>'id')::bigint);
select public.casino_arrest_seen((public.casino_arrest()->>'id')::bigint);
select pg_temp.check(public.casino_arrest() @> '{"seen": true}', 'once');
select casino_test.as_user(:L);
select pg_temp.check(public.casino_arrest() is null, 'his own waits for a human pass (the section at the end)');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(public.casino_arrest() is null, 'league members only');
-- Bail works like any reload, and the club works again afterwards.
select casino_test.as_user(:L);
select pg_temp.check(public.casino_broke(public.casino_status()->>'phrase') @> '{"ok": true, "balance": 1000}', 'he posts bail with the statement');
reset role;
select public.casino_take_bet(:L, 'slots', 1000, '{"bet": 1000}');
select pg_temp.check(pg_temp.bal(:L) = 1000, 'next bust: the club pays as before');

-- Undo: exactly what was taken, once, and the scene goes away.
begin;
select pg_temp.check(public.casino_arrest_undo('k1') @> '{"already": false, "returned": 21117, "balance": 22117}', 'undone');
commit;
select pg_temp.check(public.casino_arrest_undo('k1') @> '{"already": true}', 'once');
select pg_temp.check(pg_temp.bal(:L) = 22117, 'paid back once, no bonus on top');
select pg_temp.check((select sum(delta) from public.casino_ledger where game = 'seizure') = 0, 'nets to zero');
set role authenticated;
select pg_temp.check(public.casino_arrest() is null, 'no scene after the undo');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(public.casino_feed()) f where f->>'game' = 'seizure'), 'not a big win on the feed');
reset role;

-- Chips on the felt stay on the felt; only the wallet goes.
update public.casino_wallets set balance = 5000 where user_id = :B;
insert into public.casino_rounds (user_id, game, status, bet, state) values (:B, 'craps', 'open', 700, '{}');
begin;
select pg_temp.check(public.casino_arrest_seize('k2', :B, '{}') @> '{"seized": 5000, "riding": 700}', 'riding kept');
commit;
select pg_temp.check(pg_temp.bal(:B) = 0 and public.casino_riding(:B) = 700, 'the felt is untouched');
-- An empty wallet: a case, no ledger row, nothing breaks.
begin;
select pg_temp.check(public.casino_arrest_seize('k3', :B, '{}') @> '{"seized": 0}', 'nothing to take');
select public.casino_arrest_undo('k3');
select public.casino_arrest_undo('k2');
commit;
select pg_temp.check(pg_temp.bal(:B) = 5000, 'B whole again');

-- A Vegas guest: thrown out by the seizure, back in Vegas after the undo with no second 50,000 gift on offer.
update public.casino_wallets set balance = 150000 where user_id = :B;
update public.casino_vip set status = 'vegas', paid_invite = invite_no where user_id = :B;
begin; select public.casino_arrest_seize('k4', :B, '{}'); commit;
select pg_temp.check((select status from public.casino_vip where user_id = :B) = 'out', 'out of Vegas');
begin; select public.casino_arrest_undo('k4'); commit;
select pg_temp.check((select status = 'vegas' and invite_no = paid_invite from public.casino_vip where user_id = :B), 'back as a guest, no new invitation');
select pg_temp.check(pg_temp.bal(:B) = 150000, 'the exact balance');
-- The books balance: every wallet change above that went through the ledger.
select pg_temp.check((select l.balance_after from public.casino_ledger l where l.user_id = :B order by id desc limit 1) = pg_temp.bal(:B), 'ledger agrees with the wallet');

-- "Only eligible for Evil Picky": B is caught, wins his way back over 100,000, and Las Vegas is closed to him.
select public.casino_arrest_seize('k-evil', :B, '{}');
select public.casino_apply(:B, 'test', 120000, null);
select public.casino_vip_sync(:B);
set role authenticated; select casino_test.as_user(:B);
select pg_temp.check((select v->>'status' = 'invited' and (v->>'evil_only')::boolean from (select public.casino_status()->'diamond'->'vip' v) x), 'invited, to the only room he gets');
select pg_temp.check(public.casino_vip_accept() @> '{"ok": true, "evil": true, "balance": 120000}', 'Evil Picky''s, and no 50,000 gift');
select pg_temp.check((select v->>'status' = 'evil' and (v->>'evil_club')::boolean from (select public.casino_status()->'diamond'->'vip' v) x), 'an Evil Club member');
select pg_temp.check(pg_temp.err('public.casino_room(''vegas'')') like '%invitation only%', 'no Vegas');
reset role;
select pg_temp.check((select room = 'evil' from public.casino_wallets where user_id = :B), 'in the evil room');
-- down and back up: a new invitation is still Evil Picky's
select public.casino_apply(:B, 'test', -60000, null); select public.casino_vip_sync(:B);
select public.casino_apply(:B, 'test', 60000, null); select public.casino_vip_sync(:B);
set role authenticated; select pg_temp.check(public.casino_vip_accept() @> '{"evil": true, "balance": 120000}', 'every time'); reset role;
-- the switch: evil_only = false (or an undo) and the gold invitation is back
update public.casino_arrests set evil_only = false where key = 'k-evil';
select public.casino_apply(:B, 'test', -60000, null); select public.casino_vip_sync(:B);
select public.casino_apply(:B, 'test', 60000, null); select public.casino_vip_sync(:B);
set role authenticated;
select pg_temp.check(public.casino_vip_accept() @> '{"balance": 170000}', 'Las Vegas, and the gift he never had');
select pg_temp.check((select v->>'status' = 'vegas' and not (v->>'evil_only')::boolean from (select public.casino_status()->'diamond'->'vip' v) x), 'back in Vegas');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- His own scene waits for a person (20261223140000_casino_arrest_verified.sql). The door is on; L is caught again.
create or replace function pg_temp.req(fn text, ua text, sid text) returns void language sql as $$
  select set_config('request.path', '/rpc/' || fn, false),
         set_config('request.headers', json_build_object('user-agent', ua)::text, false),
         set_config('request.jwt.claims', json_build_object('session_id', sid)::text, false) $$;
create or replace function pg_temp.call(fn text, args text, ua text, sid text) returns text language plpgsql as $$
declare h text; begin perform pg_temp.req(fn, ua, sid);
  execute 'select public.' || fn || '(' || args || ')'; return null;
exception when others then get stacked diagnostics h = pg_exception_hint; return h; end $$;
create or replace function pg_temp.views(u uuid) returns bigint language sql security definer as $$
  select count(*) from public.casino_arrest_views v join public.casino_arrests a on a.id = v.arrest_id where a.key = 'k-own' and v.user_id = u $$;
\set phone '''Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1'''
\set linux '''Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'''
select public.casino_arrest_undo('k-evil');   -- B is just another player from here on
update public.casino_wallets set balance = 5000 where user_id = :L;
select public.casino_arrest_seize('k-own', :L, '{"hands": 14}');
update public.casino_wallets set balance = 5000 where user_id = :L;
update public.casino_door_cfg set enabled = true, sitekey = 'k' where id;
select id as own from public.casino_arrests where key = 'k-own' \gset
set role authenticated; select casino_test.as_user(:L);
-- No pass: no scene (the page is told to show the check), no view, no bet.
select pg_temp.check(pg_temp.call('casino_arrest', '', :phone, 's1') = 'human_check', 'no pass: the check, not the scene');
select pg_temp.check(pg_temp.call('casino_arrest_seen', :'own', :phone, 's1') is not null, 'no pass: a view is refused');
select pg_temp.check(pg_temp.views(:L) = 0, 'and nothing is recorded');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') = 'human_check', 'no pass, no bet');
-- A pass on another login or another browser is not his.
reset role; select public.casino_human_grant(:L, 's1', :phone); set role authenticated;
select pg_temp.check(pg_temp.call('casino_arrest', '', :linux, 's2') = 'human_check', 'another login: no scene');
select pg_temp.check(pg_temp.call('casino_arrest', '', :linux, 's1') = 'human_check', 'another browser: no scene');
select pg_temp.check(pg_temp.call('casino_arrest_seen', :'own', :linux, 's1') is not null and pg_temp.views(:L) = 0, 'and no view');
-- A pass from this morning is too old for it.
reset role; update public.casino_human set verified_at = now() - interval '3 hours' where user_id = :L; set role authenticated;
select pg_temp.check(pg_temp.call('casino_arrest', '', :phone, 's1') = 'human_check', 'a stale pass: check again');
reset role; select public.casino_human_grant(:L, 's1', :phone); set role authenticated;
-- With the pass: the scene first, then the chips.
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') = 'arrest', 'passed, but the scene comes before any bet');
reset role; select pg_temp.check(pg_temp.bal(:L) = 5000, 'no chips moved'); set role authenticated;
select pg_temp.check(pg_temp.call('casino_craps_state', '', :phone, 's1') is null, 'looking is fine');
select pg_temp.req('casino_arrest', :phone, 's1');
select pg_temp.check(public.casino_arrest() @> '{"is_me": true, "seen": false, "charges": {"hands": 14}}', 'the scene plays for him');
select pg_temp.check(pg_temp.call('casino_arrest_seen', :'own', :phone, 's1') is null and pg_temp.views(:L) = 1, 'and the view is recorded');
select pg_temp.check(public.casino_arrest() @> '{"seen": true}', 'once');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') is null, 'now he can bet');
-- Everybody else: no check to see it, bets as before.
select casino_test.as_user(:B);
select pg_temp.req('casino_arrest', :linux, 'b1');
select pg_temp.check(public.casino_arrest() @> '{"is_me": false, "seen": false}', 'B needs no check for the scene');
reset role; select public.casino_human_grant(:B, 'b1', :linux); update public.casino_wallets set balance = 5000 where user_id = :B; set role authenticated;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 'b1') is null, 'B bets without watching it');
select pg_temp.check(pg_temp.call('casino_arrest_seen', :'own', :linux, 'b2') is null and pg_temp.views(:B) = 1, 'B''s view needs no pass');
-- The door off: he walks in and plays, the scene keeps waiting; a bot still can't use it up.
reset role;
update public.casino_door_cfg set enabled = false where id;
select public.casino_arrest_seize('k-off', :L, '{}'); update public.casino_wallets set balance = 5000 where user_id = :L;
select id as off from public.casino_arrests where key = 'k-off' \gset
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(pg_temp.call('casino_arrest', '', :linux, 's7') is null and public.casino_arrest() is null, 'door off: no check, no scene');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 's7') is null, 'door off: he can play');
select pg_temp.check(pg_temp.call('casino_arrest_seen', :'off', :linux, 's7') is not null, 'door off: still no view without a pass');
-- It waits as long as it takes (the two weeks are for the others), and an undo ends it.
reset role;
update public.casino_door_cfg set enabled = true where id;
update public.casino_arrests set arrested_at = now() - interval '60 days';
set role authenticated;
select pg_temp.check(pg_temp.call('casino_arrest', '', :linux, 's7') = 'human_check', 'two months later: still waiting');
select casino_test.as_user(:B);
select pg_temp.check(pg_temp.call('casino_arrest', '', :linux, 'b1') is null and public.casino_arrest() is null, 'over for the others');
reset role; select public.casino_arrest_undo('k-off'); select public.casino_human_grant(:L, 's7', :linux);
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 's7') is null, 'undone: nothing waits');
reset role;
