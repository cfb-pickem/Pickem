-- Picky's security desk (20261231000000_casino_security.sql). Run: tools/casino/run.sh security
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm || coalesce('|' || (select h from (select null::text h) x), ''); end $$;
create or replace function pg_temp.req(fn text) returns void language sql as $$ select set_config('request.path', '/rpc/' || fn, false) $$;
create or replace function pg_temp.call(fn text, args text) returns text language plpgsql as $$
begin perform pg_temp.req(fn); return coalesce(pg_temp.err('public.' || fn || '(' || args || ')'), 'ok'); end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.open(k text, u uuid, x jsonb default '{}') returns jsonb language sql as $$
  select public.casino_case_open(jsonb_build_object('key', k, 'uid', u, 'rule', 'r', 'want', 'auto', 'minutes', 10, 'badge_hours', 24, 'scene', 'bot', 'happened_at', now()) || x) $$;
\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
select casino_test.as_user(:B); select public.casino_enter();
select casino_test.as_user(:L); select public.casino_enter();
update public.casino_wallets set balance = 50000;

-- SHIPS WATCH ONLY: an open-and-shut case is written down and nothing happens to anybody
select pg_temp.check((select detect and not punish from public.casino_security_cfg), 'ships watching, not punishing');
select pg_temp.check(pg_temp.open('w1', :L)->>'status' = 'watch', 'only written down');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok', 'he plays on');
select pg_temp.check(public.casino_backroom() = '{"on": false}', 'the page hears nothing');

-- ON: only for what happens from now on
update public.casino_security_cfg set punish = true, punish_since = now();
select pg_temp.check(pg_temp.open('old', :L, jsonb_build_object('happened_at', now() - interval '1 minute'))->>'status' = 'watch', 'before the rules: never');
select pg_temp.check(pg_temp.open('c1', :L)->>'status' = 'live', 'live');
select pg_temp.check(pg_temp.open('c1', :L)->>'already' = 'true' and (select count(*) = 1 from public.casino_cases where key = 'c1'), 'the same thing twice is one case');
select pg_temp.check(pg_temp.open('c2', :L)->>'status' = 'watch', 'not two time-outs in 12 hours');
select pg_temp.check((select name from public.casino_cases where key = 'c1') = 'Loser', 'with a name');

-- the time-out: no new chips, on every kind of table, before and after the scene
create temp table f(fn text, args text);
insert into f values ('casino_slots_spin', '10'), ('casino_bj_bet', '10'), ('casino_vpx_deal', '''job'', 1, 10'), ('casino_holdem_buyin', '2000'), ('casino_race_bet', '1, 10'), ('casino_craps_roll', '''[]''');
select pg_temp.check(pg_temp.call(fn, args) like '%wants a word%', fn || ' waits for the scene: ' || pg_temp.call(fn, args)) from f;
select pg_temp.check(public.casino_backroom() #>> '{case,seen}' = 'false' and public.casino_backroom() #>> '{case,until}' is null, 'the clock has not started');
select pg_temp.check(public.casino_backroom()->'watched' = '[]', 'no badge before he has been in');
-- somebody else hears nothing, plays on, and can't start or end it
select casino_test.as_user(:B);
select pg_temp.check(public.casino_backroom()->'case' = 'null' and pg_temp.call('casino_slots_spin', '10') = 'ok', 'nobody else is touched');
select public.casino_backroom((select id from public.casino_cases where key = 'c1'));
select pg_temp.check((select seen_at is null from public.casino_cases where key = 'c1'), 'not theirs to start');
select casino_test.as_user(:L);
select public.casino_backroom((select id from public.casino_cases where key = 'c1'));
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%Back at the tables in 10 min%', 'ten minutes');
select public.casino_backroom((select id from public.casino_cases where key = 'c1'));
select pg_temp.check((select until <= now() + interval '10 minutes' from public.casino_cases where key = 'c1'), 'looking again does not start it over');
-- what stays open: looking, his seat, finishing a hand, free things
select pg_temp.check(pg_temp.call(fn, args) not like '%sitting this%' and pg_temp.call(fn, args) not like '%a word%', fn || ' stays open') from (values
  ('casino_bj_state', ''), ('casino_bj_act', '''stand'''), ('casino_vpx_draw', '''{}'''), ('casino_holdem_act', '''fold'', 0'), ('casino_feed', ''), ('casino_daily_claim', ''), ('casino_offers', ''),
  ('casino_leave', '''blackjack'''), ('casino_promo_spin', '1')) t(fn, args);
select casino_test.as_user(:B);
select pg_temp.check(public.casino_backroom()->'watched' = '[1]' and public.casino_backroom()::text not like '%bot%', 'the others see a badge, not a reason');
select casino_test.as_user(:L);
select pg_temp.check((select public.casino_pulse('{"casino_backroom":{}}') #>> '{casino_backroom,data,case,minutes}') = '10', 'in the minute call');
-- a bonus clock running: that is played out first
insert into public.casino_promo_offers (user_id, kind, mech, params, source, status, expires_at, wager_need, wager_mark, wager_until, paid)
  values (:L, 'drop', 'chips', '{}', 'test', 'used', now() + interval '1 day', 1000, 0, now() + interval '5 minutes', 100);
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok', 'a bonus clock comes first');
update public.casino_promo_offers set settled_at = now() where source = 'test';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%Back at%', 'then the rest of it');

-- IT ENDS BY ITSELF: ten minutes later he plays, a day later the badge is gone
update public.casino_cases set until = now() - interval '1 second' where key = 'c1';
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom()->'case' = 'null', 'time served');
select pg_temp.check(public.casino_backroom()->'watched' = '[1]', 'badge still on');
update public.casino_cases set badge_until = now() - interval '1 second' where key = 'c1';
select pg_temp.check(public.casino_backroom()->'watched' = '[]', 'badge off');

-- UNDO, and the switch
update public.casino_cases set until = now() - interval '13 hours' where key = 'c1';
select pg_temp.open('c3', :L); select public.casino_backroom((select id from public.casino_cases where key = 'c3'));
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%Back at%', 'a new one');
update public.casino_security_cfg set punish = false;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom() = '{"on": false}', 'switch off: over at once');
update public.casino_security_cfg set punish = true;
select public.casino_case_undo((select id from public.casino_cases where key = 'c3'));
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom()->'watched' = '[]' and public.casino_backroom()->'case' = 'null', 'undone: time-out and badge gone');
select pg_temp.check(public.casino_case_undo((select id from public.casino_cases where key = 'c3'))->>'already' = 'true', 'undone once');

-- CHIPS ONLY ON A YES
select pg_temp.check(pg_temp.err($$pg_temp.open('t0', '11111111-1111-1111-1111-111111111111', '{"take": 5}')$$) like '%want = ask%', 'never by itself');
update public.casino_wallets set balance = 120000 where user_id = :L;
select pg_temp.check((select status = 'invited' and invite_no = 1 from public.casino_vip where user_id = :L), 'invited to Vegas');
select pg_temp.open('t1', :L, '{"want": "ask", "take": 30000, "minutes": 0}');
select pg_temp.check(pg_temp.bal(:L) = 120000 and (select status from public.casino_cases where key = 't1') = 'waiting', 'waits');
select pg_temp.check(public.casino_backroom()->'case' = 'null', 'he hears nothing while it waits');
select pg_temp.check((public.casino_case_decide((select id from public.casino_cases where key = 't1'), true)->>'taken')::int = 30000 and pg_temp.bal(:L) = 90000, 'a yes takes that much');
select pg_temp.check(public.casino_case_decide((select id from public.casino_cases where key = 't1'), true)->>'already' = 'true' and pg_temp.bal(:L) = 90000, 'a second yes takes nothing');
select pg_temp.check(not public.casino_in_custody(:L), 'not an arrest');
select pg_temp.check((public.casino_case_undo((select id from public.casino_cases where key = 't1'))->>'returned')::int = 30000 and pg_temp.bal(:L) = 120000, 'an undo gives it back');
select pg_temp.check((select status = 'invited' and invite_no = 1 from public.casino_vip where user_id = :L), 'and no second trip out of it');
select pg_temp.open('t2', :L, '{"want": "ask", "take": 999999, "minutes": 0}');
select pg_temp.check((public.casino_case_decide((select id from public.casino_cases where key = 't2'), true)->>'taken')::int = 120000 and pg_temp.bal(:L) = 0, 'never below zero');
select public.casino_case_undo((select id from public.casino_cases where key = 't2'));
select pg_temp.open('t3', :L, '{"want": "ask", "take": 10}');
select public.casino_case_decide((select id from public.casino_cases where key = 't3'), false);
select pg_temp.check(pg_temp.bal(:L) = 120000 and (select status from public.casino_cases where key = 't3') = 'denied', 'a no does nothing');
select pg_temp.check((select sum(delta) from public.casino_ledger where user_id = :L and game = 'security') = 0, 'the ledger adds up');

-- TEST PLAYERS are left out, and a stranger has no case
insert into public.casino_human (user_id, session_id, agent, how) values (:B, '*', '*', 'test');
select pg_temp.check(pg_temp.open('z1', :B) ? 'skipped' and pg_temp.open('z2', gen_random_uuid()) ? 'skipped', 'skipped');
select pg_temp.check(not (public.casino_security_feed('{}')->'players') ? :B and (public.casino_security_feed('{}')->'players') ? :L, 'not in the feed either');
update public.casino_human set how = 'page' where user_id = :B;

-- A LATE BET is called off, a bet in time never is
insert into public.casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, read_at, result_since)
  values (901, 'cfb', current_date, now() - interval '1 hour', 'in', 'h', 'a', 'H', 'A', 'H', 'A', now(), null), (902, 'cfb', current_date, now() - interval '4 hours', 'final', 'h', 'a', 'H', 'A', 'H', 'A', now(), now() - interval '10 minutes');
insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at, live) values
  (9001, :L, gen_random_uuid(), 500, 900, now() - interval '30 minutes', null), (9002, :L, gen_random_uuid(), 500, 900, now() - interval '61 minutes', null),
  (9003, :L, gen_random_uuid(), 500, 900, now() - interval '11 minutes', '{}'), (9004, :L, gen_random_uuid(), 500, 900, now() - interval '9 minutes', '{}');
insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id)
  select t, g, 'ml', 'home', null, -120, now() - k, 'h', 'a' from (values (9001, 901, interval '1 hour'), (9002, 901, interval '1 hour'), (9003, 902, interval '4 hours'), (9004, 902, interval '4 hours')) x(t, g, k);
select pg_temp.check((select jsonb_agg(x->'id' order by x->'id') from jsonb_array_elements(public.casino_security_feed('{}')->'late') x) = '[9001, 9004]', 'the two late ones');
update public.casino_security_cfg set punish_since = now() - interval '1 day';
select pg_temp.check((pg_temp.open('l1', :L, '{"ticket": 9001, "minutes": 0}')->>'voided')::boolean and pg_temp.bal(:L) = 120500, 'called off, stake back');
select pg_temp.check(not (pg_temp.open('l2', :L, '{"ticket": 9002, "minutes": 0}')->>'voided')::boolean and pg_temp.bal(:L) = 120500
  and (select status from public.casino_sports_tickets where id = 9002) = 'open', 'an honest bet is left alone whatever the program says');
select pg_temp.check(not (public.casino_case_open(jsonb_build_object('key', 'l3', 'uid', :B, 'rule', 'r', 'want', 'watch', 'ticket', 9004)) ->> 'voided')::boolean, 'watching never calls one off');

-- A NEW SHOE for the whole table, from the next hand: the hand on the felt keeps its cards
select public.casino_sit('blackjack', true);
select set_config('request.path', '', false);
select public.casino_bj_place(:L, 100);
do $$
declare t public.casino_tables; k bigint;
begin
  select * into t from public.casino_tables where game = 'blackjack' order by id desc limit 1;
  perform pg_temp.check(public.casino_security_shuffle(t.id), 'the cut card moves up');
  perform pg_temp.check((select state - 'cut' = t.state - 'cut' and phase = t.phase from public.casino_tables where id = t.id), 'nothing else moves');
  perform pg_temp.check((select public.casino_bj_shoe(state, null)->>'shoe_no' = ((t.state->>'shoe_no')::int + 1)::text from public.casino_tables where id = t.id), 'next deal: a new shoe');
  perform pg_temp.check(not public.casino_security_shuffle(t.id), 'once');
end $$;

-- THE VEGAS GIFT, once in so many days, off as shipped
select pg_temp.check((select gift_days from public.casino_security_cfg) is null, 'off');
update public.casino_wallets set balance = 200000 where user_id = :B;
select casino_test.as_user(:B);
select public.casino_vip_accept(); select pg_temp.check(pg_temp.bal(:B) = 250000, 'the gift');
update public.casino_wallets set balance = 5000 where user_id = :B; update public.casino_wallets set balance = 100000 where user_id = :B;
select public.casino_vip_accept(); select pg_temp.check(pg_temp.bal(:B) = 150000, 'and again: as always while it is off');
update public.casino_security_cfg set gift_days = 7;
update public.casino_wallets set balance = 5000 where user_id = :B; update public.casino_wallets set balance = 100000 where user_id = :B;
select pg_temp.check((select status = 'invited' and paid_invite = invite_no from public.casino_vip where user_id = :B), 'on: the invitation says no gift');
select public.casino_vip_accept(); select pg_temp.check(pg_temp.bal(:B) = 100000 and (select status from public.casino_vip where user_id = :B) = 'vegas', 'in, without one');
update public.casino_ledger set created_at = created_at - interval '8 days' where user_id = :B and game = 'vegas';
update public.casino_wallets set balance = 5000 where user_id = :B; update public.casino_wallets set balance = 100000 where user_id = :B;
select public.casino_vip_accept(); select pg_temp.check(pg_temp.bal(:B) = 150000, 'a week later: a gift again');

-- THE SWITCH FOR THE WHOLE THING, and who may call what
update public.casino_security_cfg set detect = false;
select pg_temp.check(pg_temp.open('off', :L) ? 'off' and not public.casino_security_feed('{}') ? 'results', 'off: nothing read, nothing written');
select pg_temp.check(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f || ' is not for players') from unnest(array[
  'public.casino_case_open(jsonb)', 'public.casino_case_decide(bigint, boolean)', 'public.casino_case_undo(bigint)', 'public.casino_security_feed(jsonb)', 'public.casino_case_gate(uuid)',
  'public.casino_security_void(bigint)', 'public.casino_security_shuffle(bigint)', 'public.casino_case_texted(bigint[])', 'public.casino_security_test(uuid)', 'public.casino_security_late(bigint)']) f;
select pg_temp.check(not has_table_privilege('authenticated', t, 'select'), t || ' is closed') from unnest(array['public.casino_cases', 'public.casino_security_cfg']) t;
select pg_temp.check(has_function_privilege('authenticated', 'public.casino_backroom(bigint)', 'execute') and not has_function_privilege('anon', 'public.casino_backroom(bigint)', 'execute'), 'signed in only');
