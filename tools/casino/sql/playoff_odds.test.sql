-- Bets on our own playoffs (20261224150000_casino_playoff_odds.sql). Run: tools/casino/run.sh playoff_odds
-- Four made-up contenders (teams 2, 5, 7, 8), one member who is out (1) and one more (4). Games move in time by changing
-- their start. The model itself is compared with js/playoffWinOdds.js in tools/casino/title-crosscheck.mjs.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
create or replace function pg_temp.fails(sql text, want text) returns void language plpgsql as $$
begin execute sql; raise exception 'FAIL: no error from %', sql;
exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not like '%' || want || '%' then raise exception 'FAIL: % gave "%", wanted "%"', sql, sqlerrm, want; end if; reset role; end $$;
create or replace function pg_temp.uid(team int) returns uuid language sql as $$ select user_id from public.teams where team_id = team $$;
create or replace function pg_temp.bal(team int) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = pg_temp.uid(team) $$;
create or replace function pg_temp.st(team int default 1) returns jsonb language plpgsql as $$ declare r jsonb;
begin perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_title_state(); reset role; return r; end $$;
create or replace function pg_temp.px(pick int) returns int language sql as $$ select (x->>'price')::int from jsonb_array_elements(pg_temp.st()->'field') x where x->>'id' = pick::text $$;
create or replace function pg_temp.bet(team int, pick int, stake bigint, px int default null, k uuid default gen_random_uuid()) returns jsonb language plpgsql as $$ declare r jsonb; q int := coalesce(px, pg_temp.px(pick), 100);
begin perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_title_bet(pick, q, stake, k); reset role; return r; end $$;
create or replace function pg_temp.ct(i interval) returns text language sql as $$ select to_char((now() + i) at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS') $$;
-- time passes for the bookkeeping: the facts were last different this long ago
create or replace function pg_temp.pass(i interval) returns void language sql as $$ update public.casino_title set facts_at = facts_at - i, champs_at = champs_at - i, paid_at = paid_at - i $$;
create or replace function pg_temp.settle() returns void language plpgsql as $$ begin perform public.casino_title_tick(); perform pg_temp.pass('6 minutes'); perform public.casino_title_tick(); end $$;
create or replace function pg_temp.game(id int, i interval, win text default null, tb boolean default false, wk int default 16) returns void language sql as $$
  insert into public.all_games ("GameId", cfb_season, week, picked, tiebreaker, "Start (CT)", "Home", "Away", line, winner, "Status")
  values (id, 2026, wk, not tb, tb, pg_temp.ct(i), 'H' || id, 'A' || id, -3.5, win, case when win is null then '' else 'final' end) $$;
create or replace function pg_temp.pick(team int, game int, side text, jp boolean default false) returns void language sql as $$
  insert into public.picks (team_id, game_id, week, pick, jackpot) values (team, game, 16, side, jp) on conflict (team_id, game_id) do update set pick = excluded.pick, jackpot = excluded.jackpot $$;

insert into public.playoffs values (2026, 7, 3, 'auto'), (2026, 8, 4, 'auto');
insert into public.playoff_autopilot values (2026, false);
do $$ declare t int; begin foreach t in array array[1, 4, 2, 5, 7, 8] loop
  perform casino_test.as_user(pg_temp.uid(t)); set local role authenticated; perform public.casino_enter(); reset role; end loop; end $$;
update public.casino_sports_cfg set enabled = true;
-- regular season: 2 leads with 3, 5 has 2, 7 and 8 have 1. Four playoff games done, 7 to come (3 on the board).
select pg_temp.game(i, '-40 days', 'H' || i, wk => 10) from generate_series(1001, 1003) i;
select pg_temp.pick(2, i, 'H' || i) from generate_series(1001, 1003) i; select pg_temp.pick(5, i, 'H' || i) from generate_series(1001, 1002) i;
select pg_temp.pick(7, 1001, 'H1001'); select pg_temp.pick(8, 1001, 'H1001');
select pg_temp.game(i, '-5 days', 'H' || i) from generate_series(2001, 2004) i;
select pg_temp.pick(t, i, case when t in (2, 5) or i = 2001 then 'H' else 'A' end || i) from generate_series(2001, 2004) i, unnest(array[2, 5, 7, 8]) t;
select pg_temp.pick(t, 2004, 'A2004') from unnest(array[2, 5]) t; select pg_temp.pick(7, 2002, 'H2002');
select pg_temp.game(i, '7 days', wk => 18) from generate_series(3001, 3003) i;

-- ---------- off until switched on; then the odds add up
select pg_temp.eq(pg_temp.st()->>'shut', 'off', 'off by default'); select pg_temp.eq(pg_temp.st()->'field', '[]'::jsonb, 'and shows nothing');
select pg_temp.eq(pg_temp.bet(1, 2, 100)->>'shut', 'off', 'the server refuses too');
update public.casino_title_cfg set enabled = true;
select pg_temp.eq(pg_temp.st()->>'shut', 'updating', 'no bets before the first look has settled');
select pg_temp.settle();
select pg_temp.eq(pg_temp.st()->>'shut', null, 'open');
select pg_temp.eq((pg_temp.st()->>'left')::int, 7, '7 games to go, 4 of them not on the board yet');
select pg_temp.check(abs(sum((x->>'p')::numeric) - 1) < 0.0003, 'the chances add up to 1') from jsonb_array_elements(pg_temp.st()->'field') x;
select pg_temp.check(sum(public.casino_sports_chance((x->>'price')::int)) between 1.10 and 1.115, 'the prices add up to 1.10: nobody can back all four and win') from jsonb_array_elements(pg_temp.st()->'field') x;
select pg_temp.eq((select string_agg(x->>'id', ' ') from jsonb_array_elements(pg_temp.st()->'field') x), '2 5 7 8', 'best chance first');
select pg_temp.eq(pg_temp.st(2)->>'mine', '2', 'a contender'); select pg_temp.eq(pg_temp.st(1)->>'mine', null, 'not a contender');

-- ---------- THE HIDDEN PICKS. Every way they can be: nothing we answer, store, charge or refuse may differ.
create temp table seen (n int, what text, v text);
create or replace function pg_temp.look(n int) returns void language plpgsql as $$ declare k uuid := '00000000-0000-0000-0000-000000000001'; r jsonb; bt timestamptz; p jsonb;
begin
  insert into seen select n, 'input', public.casino_title_input(2026)::text;
  insert into seen select n, 'odds', public.casino_title_odds(public.casino_title_input(2026))::text;
  insert into seen select n, 'state ' || t, (pg_temp.st(t) - 'now')::text from unnest(array[1, 2, 5, 7, 8]) t;
  perform public.casino_title_tick();
  insert into seen select n, 'stored', (to_jsonb(s) - 'tick_at')::text from public.casino_title s where season = 2026;
  insert into seen select n, 'problems', public.casino_title_problems()::text;
  insert into seen select n, 'shut a minute on', coalesce(public.casino_title_shut(2026, public.casino_title_input(2026), public.casino_title_odds(public.casino_title_input(2026))), 'open');
  begin
    r := pg_temp.bet(1, 5, 100, null, k); r := jsonb_build_object('ok', r->'ok', 'price', (select b.price from public.casino_future_bets b where b.ticket_id = (r->'ticket'->>'id')::bigint), 'pays', r->'ticket'->'pays', 'bal', r->'balance');
    raise exception using errcode = 'ZZ001', message = r::text;
  exception when sqlstate 'ZZ001' then insert into seen values (n, 'bet', sqlerrm); end;
  begin perform pg_temp.bet(2, 5, 100, 100, k); exception when others then reset role; insert into seen values (n, 'refused', sqlerrm); end;
  insert into seen values (n, 'wrong price', pg_temp.bet(1, 5, 100, 101, k)::text);
end $$;
select pg_temp.look(0);                                                                                  -- nobody has picked
select pg_temp.pick(2, 3001, 'H3001'); select pg_temp.look(1);                                           -- one has
select pg_temp.pick(t, i, 'H' || i) from unnest(array[2, 5, 7, 8]) t, generate_series(3001, 3003) i; select pg_temp.look(2);   -- all on one side
select pg_temp.pick(t, i, case when t = 8 then 'H' else 'A' end || i) from unnest(array[2, 5, 7, 8]) t, generate_series(3001, 3003) i; select pg_temp.look(3);  -- one against the rest
select pg_temp.pick(7, 3002, null, true); update public.picks set by_slots = true where game_id = 3002; select pg_temp.look(4); -- the slots, a popped football
select pg_temp.eq(count(distinct v), 1::bigint, 'hidden picks change nothing: ' || what) from seen group by what;
select pg_temp.eq((select count(*) from seen where n = 0), 13::bigint, 'and all of it was looked at');
select pg_temp.check(not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'casino\_title%' or proname like 'casino\_future%')
  and proname <> 'casino_title_input' and prosrc ~* 'public\.picks\M'), 'only casino_title_input reads picks');
do $$ begin perform casino_test.as_user(pg_temp.uid(1)); set local role authenticated; perform public.casino_title_input(2026); raise exception 'FAIL: a member could call the input';
exception when insufficient_privilege then reset role; end $$;
do $$ begin set local role authenticated; perform 1 from public.casino_title; raise exception 'FAIL: a member could read the table'; exception when insufficient_privilege then reset role; end $$;

-- ---------- betting: the price on the page or nothing, once, and only on yourself while you're alive
select pg_temp.eq(pg_temp.bet(1, 5, 100, pg_temp.px(5) + 5) - 'price', '{"ok": false, "reason": "changed", "shut": null}'::jsonb, 'another price: nothing taken');
select pg_temp.eq(pg_temp.bal(1), 10000::bigint, 'the wallet agrees');
select pg_temp.fails('select pg_temp.bet(2, 5, 100)', 'only bet on yourself'); select pg_temp.fails('select pg_temp.bet(8, 2, 100)', 'only bet on yourself');
select pg_temp.fails('select pg_temp.bet(1, 4, 100, 150)', 'isn''t in the playoffs');
select pg_temp.fails('select pg_temp.bet(1, 5, 0)', 'missing something'); select pg_temp.fails('select pg_temp.bet(1, 5, 20000)', 'not enough');
create temp table px as select t as team, pg_temp.px(t) as px from unnest(array[2, 5, 7, 8]) t;
select pg_temp.eq(pg_temp.bet(1, 5, 1000, null, '10000000-0000-0000-0000-000000000001')->>'ok', 'true', 'the member who is out backs 5');
select pg_temp.eq(pg_temp.bet(1, 5, 1000, null, '10000000-0000-0000-0000-000000000001')->>'ok', 'true', 'the same tap again');
select pg_temp.eq(pg_temp.bal(1), 9000::bigint, 'paid for once');
select pg_temp.bet(4, 8, 500); select pg_temp.bet(5, 5, 300); select pg_temp.bet(2, 2, 200); select pg_temp.bet(8, 8, 100);
select pg_temp.eq(public.casino_riding(pg_temp.uid(1)), 1000::bigint, 'it counts as riding');
update public.casino_wallets set balance = 5000000 where user_id = pg_temp.uid(4);
select pg_temp.fails('select pg_temp.bet(4, 8, 50000), pg_temp.bet(4, 8, 50000), pg_temp.bet(4, 8, 50000)', 'all together');
update public.casino_wallets set balance = 9500 where user_id = pg_temp.uid(4);
-- the other tabs: futures show on their own, and nothing calls them overdue
create or replace function pg_temp.sports(team int) returns jsonb language plpgsql as $$ declare r jsonb; begin perform casino_test.as_user(pg_temp.uid(team)); set local role authenticated; r := public.casino_sports_state(); reset role; return r; end $$;
select pg_temp.eq(pg_temp.sports(1)->'open', '[]'::jsonb, 'not among the game tickets');
select pg_temp.eq(pg_temp.sports(1)#>>'{futures,0,label}', (select team_name from public.teams where team_id = 5), 'but there, by name');
select pg_temp.eq((public.casino_sports_health()->>'overdue')::int, 0, 'an open future isn''t overdue');
-- covering everybody at better prices than today's: refused
do $$ declare k bigint; u uuid := pg_temp.uid(4); begin
  perform public.casino_future_place(u, gen_random_uuid(), 100, 'x', '1', 'a', 't', 'a', 150, array['a', 'b']);
  perform public.casino_future_place(u, gen_random_uuid(), 100, 'x', '1', 'b', 't', 'b', 150, array['a', 'b']);
  raise exception 'FAIL: a sure win went in';
exception when others then if sqlerrm not like '%can''t lose%' then raise; end if; end $$;

-- ---------- a kickoff: shut 10 minutes before, while it's on, and 5 minutes after it's graded
update public.all_games set "Start (CT)" = pg_temp.ct('11 minutes') where "GameId" = 3001; select pg_temp.eq(pg_temp.st()->>'shut', null, '11 minutes out: open');
update public.all_games set "Start (CT)" = pg_temp.ct('9 minutes') where "GameId" = 3001; select pg_temp.eq(pg_temp.st()->>'shut', 'kickoff', '9 minutes out: shut');
select pg_temp.eq(pg_temp.bet(1, 5, 100, 200)->>'shut', 'kickoff', 'the server says so too'); select pg_temp.eq(pg_temp.bal(1), 9000::bigint, 'nothing taken');
create temp table p0 as select x->>'id' as id, (x->>'p')::numeric as p from jsonb_array_elements(pg_temp.st()->'field') x;
update public.all_games set "Start (CT)" = pg_temp.ct('-1 minute'), "Status" = 'in_progress', "Period" = 1, "Clock" = '14:00', "HomePts" = 0, "AwayPts" = 0 where "GameId" = 3001;
select pg_temp.eq(pg_temp.st()->>'shut', 'playing', 'on: shut');
select pg_temp.check((select (x->>'p')::numeric from jsonb_array_elements(pg_temp.st()->'field') x where x->>'id' = '8') <> (select p from p0 where id = '8'), 'the picks showed, so the chance moved');
create temp table p1 as select x->>'id' as id, (x->>'p')::numeric as p from jsonb_array_elements(pg_temp.st()->'field') x;
update public.all_games set "HomePts" = 21, "Period" = 3 where "GameId" = 3001;
select pg_temp.check((select (x->>'p')::numeric from jsonb_array_elements(pg_temp.st()->'field') x where x->>'id' = '8') > (select p from p1 where id = '8') + 0.02, 'the home side runs away: 8, alone on it, goes up live');
update public.all_games set "Status" = 'final', winner = 'H3001' where "GameId" = 3001;
select pg_temp.eq(pg_temp.st()->>'shut', 'updating', 'graded: wait');
select public.casino_title_tick(); select pg_temp.pass('4 minutes'); select public.casino_title_tick(); select pg_temp.eq(pg_temp.st()->>'shut', 'updating', '4 minutes on: still');
select pg_temp.pass('2 minutes'); select public.casino_title_tick(); select pg_temp.eq(pg_temp.st()->>'shut', null, 'open again');
update public.casino_title set tick_at = now() - interval '6 minutes'; select pg_temp.eq(pg_temp.st()->>'shut', 'updating', 'the minute job stopped: shut by itself');
select pg_temp.check((public.casino_sports_heal()->'did') ? 'updated the playoff odds', 'and the watchdog''s heal starts it again'); select pg_temp.eq(pg_temp.st()->>'shut', null, 'open');

-- ---------- a correction that puts somebody back in: their bet on another goes back
insert into public.all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, winner, "Status") select i, 2026, 18, true, pg_temp.ct('-1 day'), 'H' || i, 'A' || i, -3.5, 'H' || i, 'final' from generate_series(4001, 4004) i;
update public.all_games set "Start (CT)" = pg_temp.ct('-1 day'), winner = 'H' || "GameId", "Status" = 'final' where "GameId" in (3002, 3003);
select pg_temp.pick(t, i, case when t = 2 or (t = 5 and i < 4004) then 'H' else 'A' end || i) from unnest(array[2, 5, 7, 8]) t, unnest(array[3002, 3003, 4001, 4002, 4003]) i;
select pg_temp.pick(7, i, 'A' || i) from unnest(array[3001, 3002]) i;
update public.all_games set winner = null, "Status" = '', "Start (CT)" = pg_temp.ct('2 days') where "GameId" in (4002, 4003, 4004);
select pg_temp.settle();
select pg_temp.eq(pg_temp.st(7)->>'mine', null, '7 can''t catch up: out');
select pg_temp.eq(pg_temp.bet(7, 5, 400)->>'ok', 'true', 'so 7 may back 5'); select pg_temp.eq(pg_temp.bal(7), 9600::bigint, '400 down');
update public.all_games set winner = 'A' || "GameId" where "GameId" in (3001, 3002, 3003); select public.casino_title_tick();
select pg_temp.eq(pg_temp.st(7)->>'mine', '7', 'corrected: 7 is alive'); select pg_temp.eq(pg_temp.bal(7), 9600::bigint, 'a slip fixed at once refunds nobody');
select pg_temp.settle(); select pg_temp.eq(pg_temp.bal(7), 10000::bigint, 'still so 5 minutes later: the 400 goes back');
select pg_temp.eq((select k.status || ' ' || b.why from public.casino_future_bets b join public.casino_sports_tickets k on k.id = b.ticket_id where k.user_id = pg_temp.uid(7)), 'refunded You''re back in the playoffs, so this one is off.', 'and says why');
update public.all_games set winner = 'H' || "GameId" where "GameId" in (3001, 3002, 3003);

-- ---------- the end. 5 catches 2 on points, and every step of the tiebreakers
create or replace function pg_temp.champs() returns text language sql as $$ select (public.casino_title_odds(public.casino_title_input(2026))->'champs')::text $$;
update public.all_games set "Start (CT)" = pg_temp.ct('-5 hours'), "Status" = 'final', winner = 'H' || "GameId" where "GameId" in (4002, 4003);
update public.all_games set "Start (CT)" = pg_temp.ct('-3 hours'), "Status" = 'in_progress', "Period" = 4, "Clock" = '0:10', "HomePts" = 40, "AwayPts" = 0 where "GameId" = 4004;
select pg_temp.pick(t, 4004, 'A4004') from unnest(array[2, 5, 7, 8]) t; select public.casino_title_tick();
select pg_temp.eq(pg_temp.champs(), 'null', 'the last game isn''t graded: no champion yet');
select pg_temp.eq(pg_temp.st()->>'shut', 'decided', '2 has it: no price on anybody'); select pg_temp.eq((select count(*) from jsonb_array_elements(pg_temp.st()->'field') x where x->>'price' is not null), 0::bigint, 'none');
update public.all_games set "Status" = 'final', winner = 'H4004' where "GameId" = 4004;
create or replace function pg_temp.tie(yes boolean) returns void language sql as $$ select pg_temp.pick(5, i, case when yes then 'H' else 'A' end || i) from generate_series(3001, 3003) i; select pg_temp.pick(2, i, 'H' || i) from generate_series(3001, 3003) i $$;
select pg_temp.tie(true);
select pg_temp.eq(pg_temp.champs(), '[2]', 'level on points: 2 on regular season points');
select pg_temp.game(5001, '-10 days', 'Army', true, 15); update public.all_games set "Home" = 'Army', "Away" = 'Navy' where "GameId" = 5001; select pg_temp.pick(5, 5001, 'Army'); select pg_temp.pick(2, 5001, 'Navy');
select pg_temp.eq(pg_temp.champs(), '[5]', 'Army-Navy comes first');
update public.playoff_autopilot set army_navy_used = true; select pg_temp.eq(pg_temp.champs(), '[2]', 'unless it set the field');
delete from public.picks where team_id = 2 and game_id = 1003;
select pg_temp.eq(pg_temp.champs(), '[2, 5]', 'level on everything: both');
select pg_temp.game(5002, '-1 day', null, true, 17); select pg_temp.pick(5, 5002, 'H5002'); select pg_temp.pick(2, 5002, 'A5002');
select pg_temp.eq(pg_temp.champs(), 'null', 'another bowl decides it, and it isn''t graded: wait');
update public.all_games set winner = 'H5002' where "GameId" = 5002; select pg_temp.eq(pg_temp.champs(), '[5]', 'the other bowls');
update public.all_games set winner = 'A5002' where "GameId" = 5002;

-- ---------- paying: the same champion for 30 minutes, then once. 2 is champion.
create temp table b0 as select t, pg_temp.bal(t) as b from unnest(array[1, 4, 2, 5, 7, 8]) t;
select public.casino_title_tick(); select pg_temp.pass('20 minutes'); select public.casino_title_tick(); select pg_temp.eq((select count(*) from b0 where b <> pg_temp.bal(t)), 0::bigint, '20 minutes: nobody paid');
update public.all_games set winner = 'H5002' where "GameId" = 5002; select public.casino_title_tick(); select pg_temp.pass('29 minutes'); select public.casino_title_tick();
select pg_temp.eq((select count(*) from b0 where b <> pg_temp.bal(t)), 0::bigint, 'corrected in time: the wait starts over');
select pg_temp.pass('2 minutes');
select public.casino_title_tick(); select public.casino_title_tick();                                       -- 5 is champion
select pg_temp.eq(pg_temp.bal(1), 9000 + public.casino_sports_payout(1000, array[(select px from px where team = 5)]), 'the backer of 5: to the Buck');
select pg_temp.eq(pg_temp.bal(5), 9700 + public.casino_sports_payout(300, array[(select px from px where team = 5)]), '5, on themselves');
select pg_temp.eq(pg_temp.bal(4) || ' ' || pg_temp.bal(2) || ' ' || pg_temp.bal(8), '9500 9800 9900', 'the others get nothing');
select pg_temp.eq((select count(*) from public.casino_sports_tickets where status = 'open'), 0::bigint, 'nothing left open');
select pg_temp.eq((select count(*) from public.casino_ledger where game = 'sportsbook' and delta > 0), 3::bigint, 'two wins and the one refund, once each');
select pg_temp.eq(pg_temp.st()->>'shut', 'decided', 'over'); select pg_temp.eq(pg_temp.st()->'paid', '[5]'::jsonb, 'and who won');
-- the champion changes after that: nothing is clawed back, a person hears about it
update public.all_games set winner = 'A5002' where "GameId" = 5002; select public.casino_title_tick(); select pg_temp.pass('1 hour'); select public.casino_title_tick();
select pg_temp.eq(pg_temp.bal(5), 9700 + public.casino_sports_payout(300, array[(select px from px where team = 5)]), 'paid is paid');
select pg_temp.check(array_to_string(public.casino_title_problems(), '; ') like '%changed after%' and (public.casino_sports_health()->'problems')::text like '%changed after%', 'the watchdog says so');

-- ---------- the other endings, each from an open book: what each result pays
create or replace function pg_temp.reopen() returns void language plpgsql as $$ begin
  update public.casino_title set paid = null, paid_at = null, call_team = null, champs = null, champs_at = null;
  insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select nextval('public.casino_sports_tickets_id_seq'), pg_temp.uid(4), gen_random_uuid(), 100, 501, now() from generate_series(1, 2);
  insert into public.casino_future_bets (ticket_id, source, market, pick, title, label, price) select k.id, 'title', '2026', case when row_number() over (order by k.id) = 1 then '5' else '8' end, 't', 'l', 401 from public.casino_sports_tickets k where k.status = 'open';
  update public.casino_wallets set balance = 1000 where user_id = pg_temp.uid(4); end $$;
create or replace function pg_temp.res() returns text language sql as $$ select string_agg(k.status || coalesce(' ' || nullif(k.payout, 0), ''), ', ' order by k.id) from (select * from public.casino_sports_tickets where user_id = pg_temp.uid(4) order by id desc limit 2) k $$;
delete from public.picks where game_id = 5002;                                                              -- 2 and 5 level on everything
select pg_temp.reopen(); select pg_temp.settle(); select pg_temp.pass('1 hour'); select public.casino_title_tick();
select pg_temp.eq(pg_temp.res(), 'open, open', 'a tie nothing breaks waits for the commissioner'); select pg_temp.check(public.casino_title_problems()::text like '%tie nothing breaks%', 'and asks');
select pg_temp.pass('48 hours'); select public.casino_title_tick(); select pg_temp.eq(pg_temp.res() || ' ' || pg_temp.bal(4), 'won 250, lost 1250', 'no word in 48 hours: a dead heat pays half, rounded down');
select pg_temp.reopen(); select pg_temp.settle(); update public.casino_title set call_team = 5; select pg_temp.pass('1 hour'); select public.casino_title_tick();
select pg_temp.eq(pg_temp.res() || ' ' || pg_temp.bal(4), 'won 501, lost 1501', 'the commissioner''s word: paid in full');
select pg_temp.reopen(); update public.all_games set winner = null where "GameId" = 4004; select pg_temp.settle(); select pg_temp.eq(pg_temp.res(), 'open, open', 'a game never graded: wait');
update public.all_games set "Start (CT)" = pg_temp.ct('-3 days') where "GameId" = 4004; select pg_temp.check(public.casino_title_problems()::text like '%no result two days%', 'a person hears about it');
update public.all_games set "Start (CT)" = pg_temp.ct('-31 days') where cfb_season = 2026 and week > 15 and "GameId" <> 5001; select public.casino_title_tick();
select pg_temp.eq(pg_temp.res() || ' ' || pg_temp.bal(4), 'refunded 100, refunded 100 1200', 'no champion after 30 days: everything back');
-- seeds changed under an open bet
update public.all_games set winner = 'H4004' where "GameId" = 4004; select pg_temp.reopen(); update public.playoffs set team_id = 9 where season = 2026 and team_id = 8;
select public.casino_title_tick(); select pg_temp.eq(pg_temp.res(), 'open, open', 'a moment''s mistake'); select pg_temp.pass('6 minutes'); select public.casino_title_tick(); select pg_temp.eq(pg_temp.res(), 'open, refunded 100', '8 isn''t in it any more: that one goes back');
delete from public.playoffs where season = 2026; select public.casino_title_tick(); select pg_temp.pass('6 minutes'); select public.casino_title_tick(); select pg_temp.eq(pg_temp.res(), 'refunded 100, refunded 100', 'the seeds were undone');
select pg_temp.eq(pg_temp.st()->>'shut', 'off', 'no field, no board');

-- ---------- it never writes to the pick'em
select pg_temp.check(not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'casino\_title%' or proname like 'casino\_future%')
  and prosrc ~* '(insert into|update|delete from)\s+(public\.)?(picks|all_games|playoffs|playoff_autopilot|teams|blackjack_bankrolls)\M'), 'reads only');
select pg_temp.eq((select sum(delta)::bigint from public.casino_ledger l where user_id = pg_temp.uid(1)), pg_temp.bal(1), 'ledger and wallet agree');
