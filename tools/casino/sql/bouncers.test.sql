-- Picky's bouncers: only what they see counts (20261231234500_casino_bouncers.sql). Run: tools/casino/run.sh bouncers
-- The numbers here are the test's own. The real ones are private and come from the desk with every visit.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.call(fn text, args text) returns text language plpgsql as $$
begin perform set_config('request.path', '/rpc/' || fn, false); execute 'select public.' || fn || '(' || args || ')'; return 'ok'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.start(u uuid, x jsonb default '{}') returns jsonb language sql as $$
  select public.casino_watch_start(jsonb_build_object('uid', u, 'reason', 'double', 'plan', '{"minutes": 30, "quiet": 5, "first": 6, "look": [10, 20], "away": [10, 20], "lo": 1.5, "hi": 3, "jump": 3, "pause": 300,
    "warn": 2, "toss": 2, "cool": 2, "stands": 9, "grace_in": 2, "grace_out": 1, "warning": {"scene": "warn", "minutes": 0, "told": {"why": "w"}},
    "out": {"scene": "double", "minutes": 15, "told": {"why": "o"}}, "count": {"scene": "count", "minutes": 0, "told": {"why": "c"}}}'::jsonb) || x) $$;
-- the clock of the test: he plays at second s of a visit where they look from 100 to 200 and from 300 to 400 (his page has shown them since 0)
create table pg_temp.clock (t0 timestamptz);
insert into pg_temp.clock values (now() - interval '1000 seconds');
create or replace function pg_temp.at(s numeric) returns timestamptz language sql as $$ select t0 + make_interval(secs => s) from pg_temp.clock $$;
create or replace function pg_temp.set_looks(u uuid) returns void language sql as $$
  update public.casino_watch set shown_at = pg_temp.at(0), served_to = now() + interval '200 seconds', looks = jsonb_build_array(jsonb_build_array(extract(epoch from pg_temp.at(100)), extract(epoch from pg_temp.at(200))),
    jsonb_build_array(extract(epoch from pg_temp.at(300)), extract(epoch from pg_temp.at(400)))) where user_id = u and ended_at is null $$;
-- a hand the way the casino writes one; x: what else he put down on it; took: how long the hand went on after the bet
create or replace function pg_temp.hand(u uuid, s numeric, bet bigint, res text, x bigint default 0, side bigint default 0, took numeric default 4) returns void language plpgsql as $$
begin
  insert into public.casino_ledger (user_id, game, delta, balance_after, note, created_at) values (u, 'blackjack', -bet - side, 0, '{"kind": "bet"}', pg_temp.at(s));
  if x > 0 then insert into public.casino_ledger (user_id, game, delta, balance_after, note, created_at) values (u, 'blackjack', -x, 0, '{"kind": "double"}', pg_temp.at(s + 1)); end if;
  insert into public.casino_results (user_id, game, kind, bet, payout, summary, created_at) values (u, 'blackjack', 'hand', bet + x + side, case res when 'W' then 2 * (bet + x + side) when 'P' then bet + x + side else 0 end,
    jsonb_build_object('hands', '[]'::jsonb, 'side', jsonb_build_object('pp', jsonb_build_object('amount', side))), pg_temp.at(s + took));
end $$;
create or replace function pg_temp.w(u uuid) returns text language sql as $$ select heat || ' ' || seen || ' ' || snuck from public.casino_watch where user_id = u order by id desc limit 1 $$;
create or replace function pg_temp.cases() returns text language sql as $$ select coalesce(string_agg(rule || ' ' || status || ' ' || minutes, ', ' order by id), '-') from public.casino_cases $$;
create or replace function pg_temp.again(u uuid) returns void language sql as $$
  update public.casino_watch set ended_at = now() where user_id = u and ended_at is null; delete from public.casino_results where user_id = u; delete from public.casino_ledger where user_id = u and game = 'blackjack' $$;
\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
select casino_test.as_user(:B); select public.casino_enter();
select casino_test.as_user(:L); select public.casino_enter();
update public.casino_wallets set balance = 50000;
update public.casino_security_cfg set punish = true, punish_since = now() - interval '1 hour', doubling = true, doubling_since = now() - interval '1 hour';

-- SHIPS OFF, and doubling off keeps them away too
select pg_temp.check((select not bouncers from public.casino_security_cfg) and pg_temp.start(:L) = '{"off": true}', 'ships off');
update public.casino_security_cfg set bouncers = true, bouncers_since = now() - interval '1 minute', doubling = false;
select pg_temp.check(pg_temp.start(:L) = '{"off": true}', 'needs the rule itself on');
update public.casino_security_cfg set doubling = true;

-- WHEN THEY LOOK is drawn up at the start, apart from each other, and only he is told
select pg_temp.check((pg_temp.start(:L)->>'id') is not null and (pg_temp.start(:L)->>'already')::boolean, 'one visit at a time');
select pg_temp.check((select bool_and(b - a between 9.9 and 20.1 and coalesce(a - pb between 9.9 and 20.1, a >= extract(epoch from now()) + 5.9)) and count(*) > 40
  from (select (x->>0)::numeric a, (x->>1)::numeric b, lag((x->>1)::numeric) over (order by n) pb from public.casino_watch, jsonb_array_elements(looks) with ordinality k(x, n)) y), 'looks and breaks as the desk said');
create temp table v as select public.casino_backroom()->'watch' j;
select pg_temp.check((select (j->>'mood')::int = 0 and jsonb_array_length(j->'looks') between 4 and 11 and not (j->>'shown')::boolean and not j ?| array['plan', 'heat', 'grace_in'] and j::text !~ 'grace|toss|cool' from v), 'his page: the next few minutes, no numbers');
select casino_test.as_user(:B);
select pg_temp.check(public.casino_backroom()->'watch' = 'null' and public.casino_watch_shown() = '{"ok": false}', 'nobody else ever sees them');
select casino_test.as_user(:L);
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok' and pg_temp.call('casino_slots_spin', '20') = 'ok' and pg_temp.w(:L) = '0 0 0', 'not on his screen yet: nothing counts');
do $$ begin perform public.casino_watch_shown(); end $$;
select pg_temp.check((select shown_at is not null from public.casino_watch), 'his page says they are up');

-- SEEN and NOT SEEN
select pg_temp.again(:L); select pg_temp.start(:L); select pg_temp.set_looks(:L);
select pg_temp.hand(:L, 10, 100, 'L'), pg_temp.hand(:L, 30, 200, 'L'), pg_temp.hand(:L, 50, 400, 'L'), pg_temp.hand(:L, 70, 800, 'L');
select pg_temp.check(pg_temp.w(:L) = '0 0 3' and public.casino_backroom() #>> '{watch,last,what}' = 'snuck', 'while they look away he gets away with all of it');
select pg_temp.hand(:L, 120, 800, 'L'), pg_temp.hand(:L, 130, 800, 'W'), pg_temp.hand(:L, 140, 1600, 'W');
select pg_temp.check(pg_temp.w(:L) = '0 0 3', 'the same bet again, and more after a win: nothing to see');
select pg_temp.hand(:L, 150, 100, 'L', 100), pg_temp.hand(:L, 160, 100, 'L', 100, 50);
select pg_temp.check(pg_temp.w(:L) = '0 0 3', 'doubling down and side bets are play');
select pg_temp.hand(:L, 170, 200, 'L');
select pg_temp.check(pg_temp.w(:L) = '1 1 3' and pg_temp.cases() = '-' and public.casino_backroom() #>> '{watch,mood}' = '1', 'seen once: they are on to him, no case');

-- A SLOW CONNECTION: near the edges of a look nothing counts, and a hand counts by when the bet was made, not when it ended
select pg_temp.again(:L); select pg_temp.start(:L); select pg_temp.set_looks(:L);
select pg_temp.hand(:L, 90, 100, 'L', took => 2), pg_temp.hand(:L, 101.5, 200, 'L', took => 2), pg_temp.hand(:L, 199.5, 400, 'L', took => 2), pg_temp.hand(:L, 299, 800, 'L', took => 60);
select pg_temp.check(pg_temp.w(:L) = '0 0 3', 'just as they turn, just before they turn away, and a long hand bet in time');
select pg_temp.hand(:L, 370, 100, 'L'); update public.casino_watch set served_to = pg_temp.at(371) where ended_at is null; select pg_temp.hand(:L, 380, 200, 'L');
select pg_temp.check(pg_temp.w(:L) = '0 0 4', 'a look his page had not been told about does not count');
select pg_temp.hand(:L, 382, 100, 'L', took => 2); update public.casino_watch set served_to = now(), shown_at = pg_temp.at(384) where ended_at is null; select pg_temp.hand(:L, 385, 200, 'L');
select pg_temp.check(pg_temp.w(:L) = '0 0 5', 'nor one in the first moment they are on his screen');

-- COOLING OFF
select pg_temp.again(:L); select pg_temp.start(:L); select pg_temp.set_looks(:L);
select pg_temp.hand(:L, 105, 100, 'L'), pg_temp.hand(:L, 110, 200, 'L'), pg_temp.hand(:L, 120, 200, 'L');
select pg_temp.check(pg_temp.w(:L) = '1 1 0', 'one normal bet');
select pg_temp.hand(:L, 130, 200, 'W');
select pg_temp.check(pg_temp.w(:L) = '0 1 0' and public.casino_backroom() #>> '{watch,last,what}' = 'cool' and (select first_at is null from public.casino_watch where ended_at is null), 'a few normal bets and it is forgotten');

-- THE WARNING, then nothing until he has read it
select pg_temp.hand(:L, 140, 100, 'L'), pg_temp.hand(:L, 150, 200, 'L'), pg_temp.hand(:L, 160, 400, 'L');
select pg_temp.check(pg_temp.cases() = 'double live 0' and (select texted_at is not null and (evidence->>'seen')::int = 3 from public.casino_cases), 'seen again: the warning, and Charlie gets no text for it');
select pg_temp.check(public.casino_backroom() #>> '{case,scene}' = 'warn' and pg_temp.call('casino_slots_spin', '10') like '%Picky stopped that bet%', 'it waits at the next bet');
select pg_temp.hand(:L, 170, 800, 'L'), pg_temp.hand(:L, 180, 1600, 'L');
select pg_temp.check(pg_temp.cases() = 'double live 0', 'not read: nothing more, whatever they see');
do $$ begin perform public.casino_backroom((select id from public.casino_cases)); update public.casino_cases set seen_at = pg_temp.at(290); end $$;
select pg_temp.check((public.casino_backroom()->'watch'->>'mood')::int = 1 and public.casino_backroom()->'case' = 'null', 'read: they stay, and they remember');
-- THE TIME-OUT: only for what they see after that
select pg_temp.hand(:L, 291, 100, 'L'), pg_temp.hand(:L, 292, 200, 'L'), pg_temp.hand(:L, 293, 400, 'L'), pg_temp.hand(:L, 294, 800, 'L');
select pg_temp.check(pg_temp.cases() = 'double live 0' and pg_temp.w(:L) like '0 %', 'hidden: still no time-out');
select pg_temp.hand(:L, 310, 100, 'L'), pg_temp.hand(:L, 320, 200, 'L');
select pg_temp.check(pg_temp.cases() = 'double live 0' and (public.casino_backroom()->'watch'->>'mood')::int = 2, 'seen once after the warning: last chance');
select pg_temp.hand(:L, 330, 400, 'L');
select pg_temp.check(pg_temp.cases() = 'double live 0, double live 15' and public.casino_backroom()->'watch' = 'null' and public.casino_backroom() #>> '{case,minutes}' = '15', 'seen again: out for fifteen minutes, and the bouncers go with him');
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') like '%wants a word%' and pg_temp.start(:L)->>'skipped' = 'has just been out', 'no bets, and no new visit after a time-out');
select pg_temp.check((select sum(taken) = 0 from public.casino_cases), 'never a chip');
-- UNDO, and OFF
select public.casino_case_undo((select max(id) from public.casino_cases));
select pg_temp.check(pg_temp.call('casino_slots_spin', '10') = 'ok', 'undone: he plays');
update public.casino_cases set status = 'denied', decided_at = now() - interval '2 hours', undone_at = null;
select pg_temp.again(:L); select pg_temp.start(:L);
select pg_temp.check(public.casino_backroom()->'watch' <> 'null', 'back at the table');
insert into public.casino_cases (key, user_id, rule, status, undone_at) values ('u', :L, 'double', 'undone', now());
select pg_temp.check(public.casino_backroom()->'watch' = 'null', 'one of his taken back: they leave him alone');
delete from public.casino_cases;
update public.casino_security_cfg set bouncers = false;
select pg_temp.check(public.casino_backroom()->'watch' = 'null' and (public.casino_security_bets('{}')->>'on')::boolean and not (public.casino_security_bets('{}')->>'bouncers')::boolean, 'bouncers off: gone, the rule itself goes on');
update public.casino_security_cfg set bouncers = true, bouncers_since = clock_timestamp();
select pg_temp.check(public.casino_backroom()->'watch' = 'null', 'on again: not the old visit');
select pg_temp.start(:L); update public.casino_watch set until = now() - interval '1 second' where ended_at is null;
select pg_temp.check(public.casino_backroom()->'watch' = 'null' and (pg_temp.start(:L)->>'already') is null, 'they leave by themselves, and can come back');

-- COUNTING CARDS: big jumps up while they look; the old joke and a new shoe, never a time-out
select pg_temp.again(:L); select pg_temp.start(:L, '{"reason": "count"}'); select pg_temp.set_looks(:L);
select pg_temp.hand(:L, 10, 100, 'W'), pg_temp.hand(:L, 20, 500, 'W'), pg_temp.hand(:L, 110, 100, 'W'), pg_temp.hand(:L, 120, 200, 'W'), pg_temp.hand(:L, 130, 100, 'W'), pg_temp.hand(:L, 140, 500, 'W');
select pg_temp.check(pg_temp.w(:L) = '1 1 1' and pg_temp.cases() = '-', 'one jump hidden, one seen, small steps are fine');
select pg_temp.hand(:L, 150, 100, 'W'), pg_temp.hand(:L, 160, 500, 'W');
select pg_temp.check(pg_temp.cases() = 'count live 0' and public.casino_backroom()->'watch' = 'null' and pg_temp.call('casino_slots_spin', '10') = 'ok', 'seen again: the joke, and he plays on');

-- the other games, a round that breaks the judge, and the locks
delete from public.casino_cases; select pg_temp.again(:L); select pg_temp.start(:L); select pg_temp.set_looks(:L);
insert into public.casino_results (user_id, game, bet, payout, summary, created_at) values (:L, 'craps', 60, 0, '{"results": [{"k": "pass", "stake": 60, "result": "lose"}]}', pg_temp.at(110)),
  (:L, 'craps', 120, 0, '{"results": [{"k": "pass", "stake": 120, "result": "lose"}]}', pg_temp.at(120)), (:L, 'craps', 240, 0, '{"results": [{"stake": 200, "result": "lose"}, {"stake": 40, "result": "lose"}]}', pg_temp.at(130));
select pg_temp.check(pg_temp.w(:L) = '1 1 0', 'craps: one bet, decided');
update public.casino_watch set plan = '{"lo": "x"}' where ended_at is null;
select pg_temp.hand(:L, 140, 100, 'L'), pg_temp.hand(:L, 150, 200, 'L');
select pg_temp.check((select count(*) = 2 from public.casino_results where user_id = :L and game = 'blackjack'), 'whatever breaks behind it, the round stands');
insert into public.casino_human (user_id, session_id, agent, how) values (:B, '*', '*', 'test') on conflict do nothing;
select pg_temp.check(pg_temp.start(:B)->>'skipped' = 'not a player' and (pg_temp.start(:B, '{"test": true}')->>'id') is not null, 'test players only on purpose');
select pg_temp.check(not has_function_privilege(r, f, 'execute'), f || ' is not for ' || r)
  from unnest(array['public.casino_watch_start(jsonb)', 'public.casino_watch_of(uuid)', 'public.casino_watch_judge(casino_results)', 'public.casino_watch_view(casino_watch)', 'public.casino_security_bets(jsonb)']) f, unnest(array['anon', 'authenticated']) r;
select pg_temp.check(not has_table_privilege('authenticated', 'public.casino_watch', 'select') and has_function_privilege('authenticated', 'public.casino_watch_shown()', 'execute') and not has_function_privilege('anon', 'public.casino_watch_shown()', 'execute'), 'the table is closed');
select pg_temp.check((select prosrc !~ '[0-9]\.[0-9]' from pg_proc where proname = 'casino_watch_judge'), 'no private number in the judge');
