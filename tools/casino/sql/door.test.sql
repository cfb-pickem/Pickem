-- The door: bot checks on every game RPC (20261223040000_casino_door.sql).
-- Run: tools/casino/run.sh door
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;

-- L = Loser (team 1), B = Loser 2 (team 4)
-- One API request: which RPC, which browser, which login.
create or replace function pg_temp.req(fn text, ua text, sid text) returns void language sql as $$
  select set_config('request.path', '/rpc/' || fn, false),
         set_config('request.headers', json_build_object('user-agent', ua)::text, false),
         set_config('request.jwt.claims', json_build_object('session_id', sid)::text, false) $$;
create or replace function pg_temp.call(fn text, args text, ua text, sid text) returns text language plpgsql as $$
begin perform pg_temp.req(fn, ua, sid); return pg_temp.err('public.' || fn || '(' || args || ')'); end $$;
create or replace function pg_temp.pass(sid text, ua text) returns void language sql as $$
  select public.casino_human_grant('11111111-1111-1111-1111-111111111111', sid, ua) $$;
\set L '''11111111-1111-1111-1111-111111111111'''
\set phone '''Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1'''
\set agent '''Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/159.0.0.0 Safari/537.36'''
\set linux '''Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'''
select casino_test.as_user(:L); select public.casino_enter();
update public.casino_wallets set balance = 900000 where user_id = :L;

-- Off (how it ships): nobody is checked, not even a declared bot.
select pg_temp.check(not (select enabled from public.casino_door_cfg), 'ships off');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :agent, 's1') is null, 'off: a bot plays');
select pg_temp.check((select count(*) from public.casino_human) = 0, 'off: nothing kept');

-- A trial user is checked while it's off for everyone else.
update public.casino_door_cfg set trial_users = array[:L]::uuid[] where id;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') like '%human first%', 'trial user is checked');
update public.casino_door_cfg set trial_users = '{}', enabled = true, sitekey = 'k' where id;

-- On: declared bots and scripts are refused everywhere chips move, pass or not.
select pg_temp.pass('s1', :agent);
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', ua, 's1') like '%No bots%', 'refused: ' || ua)
  from unnest(array[:agent, 'python-requests/2.32', 'node', 'curl/8.7.1', '', 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/159.0', 'SomeBot/2.0']) ua;
select pg_temp.check(pg_temp.call('casino_bj_act', '''hit''', :agent, 's1') like '%No bots%', 'a bot cannot play a hand either');

-- A real browser with no pass: every playing RPC asks for one; looking never does.
select pg_temp.check(pg_temp.call(fn, args, :phone, 's1') like '%human first%', fn || ' needs a pass') from (values
  ('casino_slots_spin', '10'), ('casino_slot_spin', '''classic'', 10'), ('casino_bj_bet', '10'), ('casino_bj_bet2', '10, 0, 0'), ('casino_bj_act', '''hit'''),
  ('casino_vp_deal', '10'), ('casino_vp_draw', '''{}'''), ('casino_vpx_deal', '''jacks'', 1, 10'), ('casino_vpx_draw', '''{}'''), ('casino_vpx_double', ''), ('casino_vpx_pick', '1'),
  ('casino_roulette_spin', '''eu'', ''[]'''), ('casino_craps_roll', '''[]'''), ('casino_race_bet', '1, 10'), ('casino_race_add_bet', '''win'', ''{1}'', 10'), ('casino_race_ready', ''),
  ('casino_holdem_solo', '3, 2000'), ('casino_holdem_buyin', '2000'), ('casino_holdem_act', '''fold'', 0'), ('casino_rob', ''), ('casino_daily_claim', ''),
  ('casino_nye_claim', ''), ('casino_offer_redeem', '1'), ('casino_promo_spin', '1'), ('casino_vip_accept', ''), ('casino_broke', '''x'''), ('casino_broke_tap', '''x''')) t(fn, args);
select pg_temp.check(coalesce(pg_temp.call(fn, args, :phone, 's1'), '') not like '%human first%', fn || ' is never checked') from (values
  ('casino_bj_state', ''), ('casino_holdem_state', ''), ('casino_race_state', ''), ('casino_craps_state', ''), ('casino_vp_state', ''), ('casino_vpx_state', ''),
  ('casino_feed', ''), ('casino_here', '''slots'''), ('casino_history', '''slots'''), ('casino_offers', ''), ('casino_daily', ''), ('casino_sit', '''blackjack'', true'),
  ('casino_leave', '''blackjack'''), ('casino_holdem_stand', ''), ('casino_vpx_collect', '')) t(fn, args);
-- Every gated RPC a player can call is either on one list or the other: a new game is checked by default.
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, '') like '%human first%', 'no session id: no pass');
do $$ begin perform set_config('request.path', '/rpc/casino%5Fslots%5Fspin', false); end $$;
select pg_temp.check(pg_temp.err('public.casino_slots_spin(10)') like '%human first%', 'an oddly spelled path is checked');

-- With the pass, on that login and browser only.
select pg_temp.pass('s1', :phone);
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') is null, 'a person plays');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') like '%One bet at a time%', 'not faster than a thumb');
update public.casino_human set last_stake_at = now() - interval '2 seconds' where session_id = 's1';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') is null, 'normal pace is fine');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 's2') like '%human first%', 'signed in as me elsewhere: my pass does not cover it');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 's1') like '%human first%', 'my token copied to another browser: no');

-- Two logins betting at once: whoever passed before the other one bet shows it again.
select pg_temp.pass('s2', :linux);
update public.casino_human set verified_at = now() - interval '10 minutes', last_stake_at = null;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :linux, 's2') is null, 'the second login bets');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') like '%human first%', 'two places at once: check again');
update public.casino_human set last_stake_at = now() - interval '10 minutes' where session_id = 's2';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') is null, 'the other login left: fine');

-- A pass wears out (time, bets), but a dealt hand can always be finished.
update public.casino_human set verified_at = now() - interval '3 hours', last_stake_at = null where session_id = 's1';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') like '%human first%', 'two hours');
select pg_temp.check(pg_temp.call('casino_bj_act', '''hit''', :phone, 's1') not like '%human first%', 'the hand in play goes on');
update public.casino_human set verified_at = now() - interval '2 days' where session_id = 's1';
select pg_temp.check(pg_temp.call('casino_bj_act', '''hit''', :phone, 's1') like '%human first%', 'not days later');
select pg_temp.pass('s1', :phone);
update public.casino_human set stakes = 500, last_stake_at = null where session_id = 's1';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', :phone, 's1') like '%human first%', '500 bets');
select pg_temp.pass('s1', :phone);
select pg_temp.check((select stakes from public.casino_human where session_id = 's1') = 0, 'a new pass starts over');

-- Test accounts (service key), and calls that aren't API requests.
insert into public.casino_human (user_id, session_id, agent, how) values (:L, '*', '', 'test');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', 'node', 's9') is null, 'a marked test account plays');
update public.casino_human set verified_at = now() - interval '2 days' where session_id = '*';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10', 'node', 's9') like '%No bots%', 'for a day');
do $$ begin perform set_config('request.path', '', false); end $$;
select pg_temp.check(pg_temp.err('public.casino_slots_spin(10)') is null, 'psql and cron are not requests');

-- Players can't write themselves a pass or read the settings; the verify RPC refuses bots and junk.
set role authenticated;
select pg_temp.check(pg_temp.err('public.casino_human_grant(''11111111-1111-1111-1111-111111111111'', ''s1'', ''x'')') like '%permission denied%', 'no self-made pass');
select pg_temp.check(pg_temp.err('public.casino_door(''11111111-1111-1111-1111-111111111111'')') like '%permission denied%', 'internal');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_human)') like '%permission denied%', 'passes are private');
select pg_temp.check(pg_temp.err('(select sitekey from public.casino_door_cfg)') like '%permission denied%', 'settings are private');
select pg_temp.check(pg_temp.call('casino_human_verify', '''t''', :agent, 's1') like '%No bots%', 'a bot cannot ask for a pass');
select pg_temp.check(pg_temp.call('casino_human_verify', '''''', :phone, 's1') like '%didn''t finish%', 'no token');
