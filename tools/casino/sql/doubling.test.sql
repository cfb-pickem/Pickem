-- Doubling after every loss: the warning, the time-out and the switch (20261231230000_casino_doubling.sql). Run: tools/casino/run.sh doubling
-- What counts as clear is the desk's (private); here is what the server holds whatever the desk says.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.call(fn text, args text) returns text language plpgsql as $$
begin perform set_config('request.path', '/rpc/' || fn, false); execute 'select public.' || fn || '(' || args || ')'; return 'ok'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.warn(k text, u uuid, x jsonb default '{}') returns text language sql as $$
  select public.casino_case_open(jsonb_build_object('key', k, 'uid', u, 'rule', 'double', 'want', 'auto', 'scene', 'warn', 'happened_at', clock_timestamp(), 'told', '{"why":"w"}'::jsonb) || x)->>'status' $$;
create or replace function pg_temp.toss(k text, u uuid, x jsonb default '{}') returns text language sql as $$ select pg_temp.warn(k, u, '{"scene": "double", "minutes": 15}'::jsonb || x) $$;
create or replace function pg_temp.id(k text) returns bigint language sql as $$ select id from public.casino_cases where key = k $$;
\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
select casino_test.as_user(:B); select public.casino_enter();
select casino_test.as_user(:L); select public.casino_enter();
update public.casino_wallets set balance = 50000;
update public.casino_security_cfg set punish = true, punish_since = now() - interval '1 hour';

-- SHIPS OFF: nothing read, nothing shown
select pg_temp.check((select not doubling from public.casino_security_cfg) and public.casino_security_bets('{}') = '{"on": false}', 'ships off');
select pg_temp.check(pg_temp.warn('off', :L) = 'watch' and pg_temp.call('casino_slots_spin', '10') = 'ok', 'off: written down, he plays on');
update public.casino_security_cfg set doubling = true, doubling_since = clock_timestamp();

-- NO TIME-OUT WITHOUT A WARNING HE HAS READ
select pg_temp.check(pg_temp.toss('t0', :L) = 'watch', 'no warning: no time-out');
select pg_temp.check(pg_temp.warn('old', :L, jsonb_build_object('happened_at', now() - interval '1 minute')) = 'watch', 'before the switch: never');
select pg_temp.check(pg_temp.warn('w1', :L) = 'live' and pg_temp.warn('w1b', :L) = 'watch', 'one warning at a time');
select pg_temp.check(pg_temp.toss('t1', :L) = 'watch', 'not read yet: no time-out');
-- the warning waits at the next bet, takes nothing, and leaves a hand that is out alone
create temp table was as select pg_temp.bal(:L) b;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%Picky stopped that bet%' and pg_temp.bal(:L) = (select b from was), 'the next bet waits for it');
select pg_temp.check(pg_temp.call('casino_bj_act', '''stand''') not like '%Picky stopped%' and pg_temp.call('casino_feed', '') = 'ok', 'a hand is finished, looking is free');
select pg_temp.check(public.casino_backroom() #>> '{case,scene}' = 'warn' and public.casino_backroom() #>> '{case,minutes}' = '0' and public.casino_backroom()->'watched' = '[]', 'he hears it, nobody else');
select casino_test.as_user(:B);
select pg_temp.check(public.casino_backroom()->'case' = 'null' and pg_temp.call('casino_slots_spin', '10') = 'ok', 'somebody else plays on');
select casino_test.as_user(:L);
do $$ begin perform public.casino_backroom(pg_temp.id('w1')); end $$;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom()->'case' = 'null', 'read: he plays on');

-- THE TIME-OUT: only for bets made after he read it
truncate was; insert into was select pg_temp.bal(:L);
select pg_temp.check(pg_temp.toss('t2', :L, jsonb_build_object('happened_at', (select seen_at - interval '1 second' from public.casino_cases where key = 'w1'))) = 'watch', 'bets from before he read it do not count');
select pg_temp.check(pg_temp.toss('t3', :L) = 'live' and pg_temp.call('casino_slots_spin', '10') like '%wants a word%', 'carried on: out');
do $$ begin perform public.casino_backroom(pg_temp.id('t3')); end $$;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%Back at the tables in 15 min%', 'fifteen minutes');
select pg_temp.check(pg_temp.call('casino_bj_act', '''stand''') not like '%sitting this%', 'a hand on the felt is finished');
select pg_temp.check(public.casino_backroom()->'watched' = '[]' and (select taken = 0 from public.casino_cases where key = 't3') and pg_temp.bal(:L) = (select b from was), 'no tag, no chips');
select pg_temp.check(pg_temp.toss('t4', :L) = 'watch', 'one time-out in 12 hours');
-- UNDO: over at once, and from then on the desk asks
select pg_temp.check(not (public.casino_security_bets('{}')->>'stopped')::boolean, 'by itself so far');
select public.casino_case_undo(pg_temp.id('t3'));
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and (public.casino_security_bets('{}')->>'stopped')::boolean, 'undone: he plays, and the desk hears it was wrong');
-- OFF ends a warning and a time-out at once; on again starts clean
update public.casino_cases set until = now() - interval '13 hours' where key = 't3';
select pg_temp.check(pg_temp.toss('t5', :L) = 'live', 'out again');
update public.casino_security_cfg set doubling = false;
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom()->'case' = 'null', 'off: over at once');
update public.casino_security_cfg set doubling = true, doubling_since = clock_timestamp();
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and public.casino_backroom()->'case' = 'null' and not (public.casino_security_bets('{}')->>'stopped')::boolean
  and public.casino_security_bets('{}')->'warned' = '{}', 'on again: nothing from before');
-- every other rule is as it was
select pg_temp.check(public.casino_case_open(jsonb_build_object('key', 'bot1', 'uid', :B, 'rule', 'bot', 'want', 'auto', 'minutes', 10, 'happened_at', now()))->>'status' = 'live', 'another rule needs no warning');

-- WHAT THE DESK READS: the first bet of a hand, never what was added to it, and no bonus bets
insert into public.casino_ledger (user_id, game, delta, balance_after, note, created_at) values
  (:L, 'blackjack', -130, 1000, '{"kind": "bet", "table": 9, "hand": 1}', clock_timestamp()), (:L, 'blackjack', -100, 900, '{"kind": "double", "table": 9, "hand": 1}', clock_timestamp()),
  (:L, 'blackjack', -50, 850, '{"kind": "insurance", "table": 9, "hand": 1}', clock_timestamp());
insert into public.casino_results (user_id, game, kind, bet, payout, summary, created_at) values
  (:L, 'blackjack', 'hand', 280, 0, '{"hands": [{"bet": 200, "result": "lose"}], "side": {"pp": {"amount": 20}, "t3": {"amount": 10}}, "dealer": [1, 2]}', clock_timestamp()),
  (:L, 'craps', 'roll', 60, 0, '{"results": [{"k": "pass", "stake": 60, "result": "lose"}]}', clock_timestamp());
create temp table b as select public.casino_security_bets('{"after": 0}') j;
select pg_temp.check((select jsonb_agg(x->'open') = '[100]' from b, jsonb_array_elements(j->'rounds') x where x->>'game' = 'blackjack'), 'the first bet alone');
select pg_temp.check((select jsonb_array_length(x->'craps') = 1 and x->'open' = 'null' from b, jsonb_array_elements(j->'rounds') x where x->>'game' = 'craps'), 'craps: what was decided');
select pg_temp.check((select (j->'players') ? :L from b) and not (public.casino_security_bets('{}') #> '{players}') ? :L, 'only who has played since the last look');
insert into public.casino_human (user_id, session_id, agent, how) values (:L, '*', '*', 'test') on conflict do nothing;
select pg_temp.check(not (public.casino_security_bets('{"after": 0}')->'players') ? :L, 'test players are left out');
select pg_temp.check(position('casino_bonus' in prosrc) = 0, 'bonus bets are not read') from pg_proc where proname = 'casino_security_bets';
update public.casino_security_cfg set punish = false;
select pg_temp.check(public.casino_security_bets('{}') = '{"on": false}', 'punishing off: this is off too');
select pg_temp.check(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f || ' is not for players')
  from unnest(array['public.casino_security_bets(jsonb)', 'public.casino_case_counts(text, timestamptz)', 'public.casino_case_open(jsonb)', 'public.casino_case_gate(uuid)']) f;
