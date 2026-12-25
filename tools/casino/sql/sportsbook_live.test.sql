-- In-game betting (20261224120000_casino_sports_ingame.sql). Run: tools/casino/run.sh sportsbook_live
-- A pretend feed pushes scores and prices; "seconds pass" by making what's there older. Money is counted to the Buck.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
\set L '''11111111-1111-1111-1111-111111111111'''
create or replace function pg_temp.bal() returns bigint language sql as $$ select balance from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111' $$;
create or replace function pg_temp.g(i bigint, hs int, a_s int, ml jsonb default '[0.60, 0.61]', x jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', i::text, 'age', 200, 'home_id', 'h' || i, 'away_id', 'a' || i, 'home', hs, 'away', a_s, 'detail', '8:00 - 3rd', 'paused', null,
    'ml', ml, 'spread', '[-3.5, 0.50, 0.52]'::jsonb, 'total', '[45.5, 0.48, 0.50]'::jsonb) || x $$;
create or replace function pg_temp.push(variadic gs jsonb[] default '{}') returns jsonb language sql as $$ select public.casino_sports_live_push(jsonb_build_object('note', 'test', 'games', to_jsonb(gs))) $$;
create or replace function pg_temp.pass(s int) returns void language sql as $$
  update public.casino_sports_asks set asked_at = asked_at - make_interval(secs => s) where decided_at is null;
  update public.casino_sports_live set at = at - make_interval(secs => s);
  update public.casino_sports_games set live_at = live_at - make_interval(secs => s), score_at = score_at - make_interval(secs => s); $$;
-- the player's side, as the player
create or replace function pg_temp.bet(g bigint, m text, p text, l numeric, px int, stake bigint, k uuid default gen_random_uuid()) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111'); set local role authenticated;
  r := public.casino_sports_live_bet(g, m, p, l, px, stake, k); reset role; return r;
end $$;
create or replace function pg_temp.fails(sql text, want text) returns void language plpgsql as $$
begin execute sql; raise exception 'FAIL: no error from %', sql;
exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not like '%' || want || '%' then raise exception 'FAIL: % gave "%", wanted "%"', sql, sqlerrm, want; end if; reset role; end $$;
create or replace function pg_temp.ask() returns text language sql as $$ select coalesce(outcome, 'waiting') || coalesce(': ' || why, '') from public.casino_sports_asks order by id desc limit 1 $$;
create or replace function pg_temp.live(i bigint) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform casino_test.as_user('11111111-1111-1111-1111-111111111111'); set local role authenticated;
  select x into r from jsonb_array_elements(public.casino_sports_live_state()->'live') x where (x->>'id')::bigint = i; reset role; return r;
end $$;

set role authenticated; select casino_test.as_user(:L); select public.casino_enter(); reset role;
update public.casino_sports_cfg set enabled = true where id;
insert into public.casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, read_at)
select i, lg, current_date, now() - interval '1 hour', 'in', 'h' || i, 'a' || i, 'Home' || i, 'Away' || i, 'H', 'A', 14, 7, now()
  from (values (1, 'cfb'), (2, 'cfb'), (3, 'nba'), (4, 'nfl')) x(i, lg);
create temp table m as select pg_temp.bal() as start;

-- ---------- switches: off by default, by league, by game
select pg_temp.push(pg_temp.g(1, 14, 7), pg_temp.g(2, 14, 7), pg_temp.g(3, 14, 7), pg_temp.g(4, 14, 7));
select pg_temp.eq(pg_temp.live(1)->>'shut', 'off', 'off until switched on');
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 100)->>'open', 'false', 'and the server refuses too');
update public.casino_sports_cfg set live_enabled = true where id;
select pg_temp.eq(pg_temp.live(1)->>'shut', null, 'on');
update public.casino_sports_leagues set live = false where key = 'nba';
update public.casino_sports_games set live_off = true where id = 4;
select pg_temp.eq(pg_temp.live(3)->>'shut', 'off', 'one league off');
select pg_temp.eq(pg_temp.live(4)->>'shut', 'off', 'one game off');
select pg_temp.eq((pg_temp.push()->'leagues') ? 'nba', false, 'the feed hears about it');
update public.casino_sports_leagues set live = true; update public.casino_sports_games set live_off = false;

-- ---------- prices: the market's asking price plus 2 cents, rounded against the player, both sides cost over 100
select pg_temp.eq(pg_temp.live(1)->'ml', '{"home": -171, "away": 138}'::jsonb, 'moneyline 60/61');                -- 0.63 and 0.42
select pg_temp.eq(pg_temp.live(1)->'spread', '{"line": -3.5, "home": -118, "away": -109}'::jsonb, 'spread 50/52');  -- 0.54 and 0.52
select pg_temp.eq(pg_temp.live(1)->'total', '{"line": 45.5, "over": -109, "under": -118}'::jsonb, 'total 48/50');
select pg_temp.check(bool_and(public.casino_sports_chance(public.casino_sports_american(p / 1000.0)) >= p / 1000.0), 'never rounded for the player') from generate_series(30, 970) p;
select pg_temp.push(pg_temp.g(1, 14, 7, '[0.60, 0.66]'));
select pg_temp.eq(pg_temp.live(1)->>'ml', null, 'a market that wide is not offered');
select pg_temp.push(pg_temp.g(1, 14, 7, '[0.97, 0.98]'));
select pg_temp.eq(pg_temp.live(1)->>'ml', null, 'nor one as good as decided');
select pg_temp.push(pg_temp.g(1, 14, 7, '[0.61, 0.60]', '{"spread": [-3, 0.5, 0.51], "total": null}'));
select pg_temp.check(pg_temp.live(1)->>'ml' is null and pg_temp.live(1)->>'spread' is null and pg_temp.live(1)->>'total' is null, 'crossed, whole-number and missing markets are not offered');

-- ---------- a bet waits, then goes in at the price seen
select pg_temp.push(pg_temp.g(1, 14, 7));
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 1000, '00000000-0000-0000-0000-000000000001')->>'ok', 'true', 'asked');
select pg_temp.push(pg_temp.g(1, 14, 7));
select pg_temp.eq(pg_temp.ask(), 'waiting', 'nothing is decided before the wait is over');
select pg_temp.eq(pg_temp.bal(), (select start - 1000 from m), 'the stake is in from the moment of asking');
select pg_temp.eq(public.casino_riding(:L), 1000::bigint, 'and counts as riding: no reload while it waits');
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 1000, '00000000-0000-0000-0000-000000000001') #>> '{ask,outcome}', null, 'a double tap is the same bet');
select pg_temp.fails($$select pg_temp.bet(2, 'ml', 'home', null, -171, 100)$$, 'One live bet at a time');
select pg_temp.pass(9);
select public.casino_sports_live_decide();
select pg_temp.eq(pg_temp.ask(), 'waiting', 'a price read before the wait was over decides nothing');
select pg_temp.push(pg_temp.g(1, 14, 7, '[0.61, 0.62]'));     -- one cent: inside the slack
select pg_temp.eq(pg_temp.ask(), 'placed', 'placed on a fresh read');
select pg_temp.eq(pg_temp.bal(), (select start - 1000 from m), 'the stake left once');
select pg_temp.eq((select price || ' ' || pays || ' ' || (live->>'home') || '-' || (live->>'away') from public.casino_sports_tickets join public.casino_sports_legs on ticket_id = id), '-171 1584 14-7', 'at the price seen, with the score it was made at');
select pg_temp.push(pg_temp.g(1, 14, 7)); select public.casino_sports_live_decide();
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 1000, '00000000-0000-0000-0000-000000000001') #>> '{ask,ticket,stake}', '1000', 'the same key again answers with the ticket');
select pg_temp.eq((select count(*)::int from public.casino_sports_tickets), 1, 'one ticket');

-- ---------- THE TOUCHDOWN ATTACK. The home team just scored. The player saw it live; ESPN and our score haven't.
-- a) our price is still the old one when they tap; the market has moved by the time the wait is over
create temp table before as select pg_temp.bal() as b;
select pg_temp.push(pg_temp.g(1, 14, 7));
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 5000)->>'ok', 'true', 'the attack gets as far as asking');
select pg_temp.pass(9); select pg_temp.push(pg_temp.g(1, 14, 7, '[0.80, 0.81]'));
select pg_temp.eq(pg_temp.ask(), 'moved', 'the price moved: no bet');
-- b) the market moved by less than usual, but the score has come in
select pg_temp.push(pg_temp.g(1, 14, 7)); select pg_temp.bet(1, 'ml', 'home', null, -171, 5000);
select pg_temp.pass(9); select pg_temp.push(pg_temp.g(1, 20, 7, '[0.60, 0.61]'));
select pg_temp.eq(pg_temp.ask(), 'moved: just scored', 'the score changed: no bet, whatever the price says');
select pg_temp.eq((select home_score from public.casino_sports_games where id = 1), 20, 'the fast score is on the board');
-- c) the feed froze: no read after the wait. Nothing is ever placed on an old one, and 45 seconds later it's over
select pg_temp.push(pg_temp.g(1, 20, 7)); select pg_temp.bet(1, 'ml', 'home', null, -171, 5000);
select pg_temp.pass(20); select public.casino_sports_live_decide();
select pg_temp.eq(pg_temp.ask(), 'waiting', 'frozen feed: still nothing');
select pg_temp.pass(30); select pg_temp.push(pg_temp.g(1, 20, 7));
select pg_temp.eq(pg_temp.ask(), 'late', 'too late is no bet, even when the feed is back at the same price');
-- d) the feed says stop (just scored, two feeds disagree, almost over)
select pg_temp.push(pg_temp.g(1, 20, 7)); select pg_temp.bet(1, 'ml', 'home', null, -171, 5000);
select pg_temp.pass(9); select pg_temp.push(pg_temp.g(1, 20, 7, '[0.60, 0.61]', '{"paused": "two feeds disagree"}'));
select pg_temp.eq(pg_temp.ask(), 'closed: two feeds disagree', 'a pause during the wait: no bet');
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 100)->>'why', 'two feeds disagree', 'nor a new one');
-- e) ESPN's own minute read has a newer score than the prices
select pg_temp.push(pg_temp.g(1, 20, 7)); select pg_temp.bet(1, 'spread', 'home', -3.5, -118, 5000);
update public.casino_sports_games set home_score = 21 where id = 1;
select pg_temp.eq(pg_temp.live(1)->>'shut', 'just scored', 'prices behind the score are hidden');
select pg_temp.pass(9); select public.casino_sports_live_decide(); select pg_temp.pass(40); select public.casino_sports_live_decide();
select pg_temp.eq(pg_temp.ask(), 'late', 'and never bet');
-- f) the line itself moved
select pg_temp.push(pg_temp.g(1, 21, 7)); select pg_temp.bet(1, 'spread', 'home', -3.5, -118, 5000);
select pg_temp.pass(9); select pg_temp.push(pg_temp.g(1, 21, 7, '[0.6, 0.61]', '{"spread": [-6.5, 0.50, 0.52]}'));
select pg_temp.eq(pg_temp.ask(), 'moved', 'another line: no bet');
-- g) a made-up price, line, or a stale one from an old page
select pg_temp.push(pg_temp.g(1, 21, 7));
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, 150, 100)->>'price', '-171', 'a made-up price gets the real one back');
select pg_temp.eq(pg_temp.bet(1, 'spread', 'home', 3.5, -118, 100)->>'line', '-3.5', 'a made-up line too');
select pg_temp.pass(16);
select pg_temp.eq(pg_temp.bet(1, 'ml', 'home', null, -171, 100)->>'why', 'no fresh price', 'nothing on a price over 15 seconds old');
select pg_temp.eq(pg_temp.live(1)->>'ml', null, 'and none shown');
select pg_temp.eq(pg_temp.bal(), (select b from before), 'every one of those took nothing');
select pg_temp.eq((select count(*)::int from public.casino_sports_tickets), 1, 'and wrote no ticket');
-- What the slack allows can't pay: even a player who picks only the bets that moved their way by the full slack stays behind.
select pg_temp.check(live_slack < live_margin, 'the slack is smaller than the margin') from public.casino_sports_cfg;

-- ---------- limits, and a stake that's gone by the time the wait is over
select pg_temp.push(pg_temp.g(1, 21, 7));
select pg_temp.fails($$select pg_temp.bet(1, 'ml', 'home', null, -171, 999999)$$, '');
select pg_temp.fails($$select pg_temp.bet(1, 'ml', 'home', null, -171, 0)$$, 'missing something');
select pg_temp.fails($$select pg_temp.bet(1, 'ml', 'home', null, -171, null)$$, 'missing something');
-- the free look: everything on the bet, then try to spend it, or close the slip's key, during the wait. The bet goes in anyway.
create temp table all_in as select pg_temp.bal() as b;
select pg_temp.bet(1, 'ml', 'home', null, -171, pg_temp.bal(), '00000000-0000-0000-0000-0000000000f1');
select pg_temp.eq(pg_temp.bal(), 0::bigint, 'nothing left to spend during the wait');
select pg_temp.fails($$select public.casino_take_bet('11111111-1111-1111-1111-111111111111', 'slots', 1, '{}')$$, 'not enough');
insert into public.casino_sports_tickets (user_id, key, stake, pays, status) values (:L, '00000000-0000-0000-0000-0000000000f1', 1, 2, 'lost');
select pg_temp.pass(9); select pg_temp.push(pg_temp.g(1, 21, 7));
select pg_temp.eq(pg_temp.ask(), 'placed', 'the bet goes in whatever the player did meanwhile');
select pg_temp.eq(pg_temp.bal(), 0::bigint, 'taken once');
-- the program died with a bet waiting: the stake comes back by itself, once
update public.casino_wallets set balance = 5000 where user_id = :L;
select pg_temp.push(pg_temp.g(3, 14, 7)); select pg_temp.bet(3, 'ml', 'home', null, -171, 5000);
select pg_temp.pass(61); select public.casino_sports_asks_expire(); select public.casino_sports_asks_expire(); select public.casino_sports_live_decide();
select pg_temp.eq(pg_temp.ask() || ' ' || pg_temp.bal() || ' ' || public.casino_riding(:L) - (select b from all_in), 'late 5000 1000', 'an expired bet is given back once');
-- a bonus clock running: no in-game bets either
select pg_temp.push(pg_temp.g(3, 14, 7));
insert into public.casino_promo_offers (user_id, kind, mech, expires_at, wager_until) values (:L, 'test', 'chips', now(), now() + interval '5 minutes');
select pg_temp.fails($$select pg_temp.bet(3, 'ml', 'home', null, -171, 100)$$, 'play your bonus at the tables first');
update public.casino_promo_offers set settled_at = now() where kind = 'test';
select public.casino_apply(:L, 'sportsbook', stake, jsonb_build_object('ticket', id, 'refund', true)) from public.casino_sports_tickets where user_id = :L and stake = (select b from all_in);
update public.casino_wallets set balance = (select b from before) where user_id = :L;
update public.casino_sports_tickets set status = 'refunded', settled_at = now() where user_id = :L and stake = (select b from all_in);

-- ---------- the feed: one bad game, a swap at a neutral site, an old read, a finished game
select pg_temp.eq((pg_temp.push(pg_temp.g(1, 21, 7), pg_temp.g(2, 14, 7, '["x", 1]'), pg_temp.g(3, 50, 48), pg_temp.g(99, 1, 0))->>'n')::int, 2, 'one bad game and one unknown: the rest go in');
select pg_temp.push(pg_temp.g(2, 7, 14, '[0.39, 0.40]', '{"home_id": "a2", "away_id": "h2", "spread": [3.5, 0.48, 0.50]}'));
select pg_temp.eq(jsonb_build_array(pg_temp.live(2)->'home_score', pg_temp.live(2)->'ml', pg_temp.live(2)->'spread'), '[14, {"home": -171, "away": 138}, {"line": -3.5, "home": -118, "away": -109}]'::jsonb, 'swapped sides are turned back');
select pg_temp.push(pg_temp.g(2, 99, 0, '[0.6, 0.61]', '{"home_id": "zzz"}'));
select pg_temp.eq((select home_score from public.casino_sports_games where id = 2), 14, 'another team''s score is not taken');
select pg_temp.push(pg_temp.g(2, 13, 0, '[0.6, 0.61]', '{"age": 60000}'));
select pg_temp.eq((select home_score from public.casino_sports_games where id = 2), 14, 'nor an older read');
update public.casino_sports_games set status = 'final', home_score = 28, away_score = 21, result_since = now(), result_ok_at = null where id = 2;
select pg_temp.push(pg_temp.g(2, 24, 21));
select pg_temp.eq((select status || home_score from public.casino_sports_games where id = 2), 'final28', 'a final stays final');
select pg_temp.eq(pg_temp.live(2)->>'ml', null, 'and has no price');
insert into public.casino_sports_games (id, league, day, start_at, home_id, away_id, home, away, read_at, lines_at, spread_home, spread_home_px, spread_away_px)
values (5, 'nfl', current_date, now() + interval '10 minutes', 'h5', 'a5', 'H', 'A', now(), now(), -3, -110, -110), (6, 'nfl', current_date, now() + interval '2 days', 'h6', 'a6', 'H', 'A', now(), now(), -3, -110, -110);
select pg_temp.push(pg_temp.g(5, 0, 0), pg_temp.g(6, 0, 0));
select pg_temp.eq((select string_agg(status, ' ' order by id) from public.casino_sports_games where id in (5, 6)), 'in pre', 'an early kickoff closes pregame betting; a game days away can''t be live');
select pg_temp.check(not public.casino_sports_open(g, now()), 'no pregame bet on it') from public.casino_sports_games g where id = 5;

-- ---------- paid on ESPN's final score, like any other bet; health; who may call what
update public.casino_sports_games set status = 'final', home_score = 24, away_score = 23, result_since = now() - interval '4 minutes', result_ok_at = now() where id = 1;
select public.casino_sports_settle(); select public.casino_sports_settle();
select pg_temp.eq(pg_temp.bal(), (select start - 1000 + 1584 from m), 'the winner is paid once, exactly');
select pg_temp.eq(sum(delta)::bigint, 584::bigint, 'and the ledger agrees') from public.casino_ledger where game = 'sportsbook' and user_id = :L;
select pg_temp.eq(public.casino_sports_live_health()->>'on', 'true', 'health: on');
select pg_temp.check((public.casino_sports_live_health()->>'beat_minutes')::numeric < 1, 'health: alive');
select pg_temp.eq(public.casino_sports_live_health(clock_timestamp() + interval '20 minutes')->>'fresh', '0', 'health: nothing fresh once it stops');
insert into public.casino_sports_beat (part, at) values ('page', clock_timestamp()) on conflict (part) do update set at = excluded.at;
select pg_temp.eq(public.casino_sports_live_health(clock_timestamp() + interval '25 seconds')->>'fresh', '0', 'health: somebody on the Sports tab, 25 seconds is late');
delete from public.casino_sports_beat where part = 'page';
select pg_temp.check((public.casino_sports_live_health(clock_timestamp() + interval '25 seconds')->>'fresh')::int > 0, 'health: nobody on it, 25 seconds is on time');
select pg_temp.eq(public.casino_sports_live_health(clock_timestamp() + interval '60 seconds')->>'fresh', '0', 'health: nobody on it, a minute is not');
select pg_temp.check(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f || ' is not for players')
  from unnest(array['public.casino_sports_live_push(jsonb)', 'public.casino_sports_live_decide()', 'public.casino_sports_live_health(timestamptz)', 'public.casino_sports_live_games(timestamptz)',
    'public.casino_sports_ask_view(public.casino_sports_asks)', 'public.casino_sports_live_quote(public.casino_sports_live, text, text)']) f;
select pg_temp.check(not has_table_privilege('authenticated', t, 'select'), t || ' is not readable') from unnest(array['public.casino_sports_live', 'public.casino_sports_asks']) t;
select pg_temp.check(has_function_privilege('service_role', 'public.casino_sports_live_push(jsonb)', 'execute'), 'the feed may push');

-- ---------- one score at a time (20261225110000): the minute tick's older page never puts a live score or clock back
insert into public.casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_score, away_score, read_at)
values (7, 'cfb', current_date, now() - interval '1 hour', 'in', 'h7', 'a7', 'H', 'A', 10, 17, now());
create or replace function pg_temp.page(hs int, a_s int, clock text, st text default 'STATUS_IN_PROGRESS') returns void language sql as $$
  select public.casino_sports_apply('cfb', current_date, jsonb_build_object('events', jsonb_build_array(jsonb_build_object('id', '7', 'date', to_char((now() - interval '1 hour') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'status', jsonb_build_object('type', jsonb_build_object('name', st, 'state', case when st = 'STATUS_FINAL' then 'post' else 'in' end, 'completed', st = 'STATUS_FINAL')),
    'competitions', jsonb_build_array(jsonb_build_object('timeValid', true, 'status', jsonb_build_object('type', jsonb_build_object('shortDetail', clock)),
      'competitors', jsonb_build_array(jsonb_build_object('homeAway', 'home', 'score', hs::text, 'team', '{"id": "h7", "abbreviation": "H", "shortDisplayName": "H"}'::jsonb),
        jsonb_build_object('homeAway', 'away', 'score', a_s::text, 'team', '{"id": "a7", "abbreviation": "A", "shortDisplayName": "A"}'::jsonb))))))), clock_timestamp()); $$;
create or replace function pg_temp.now7() returns text language sql as $$ select away_score || '-' || home_score || ' ' || detail || ' ' || status from public.casino_sports_games where id = 7 $$;
select pg_temp.push(pg_temp.g(7, 10, 24, '[0.2, 0.21]', '{"detail": "6:00 - 2nd"}'));
select pg_temp.pass(10);                                   -- ten quiet seconds: nothing to write
select pg_temp.page(10, 17, '6:41 - 2nd');
select pg_temp.eq(pg_temp.now7(), '24-10 6:00 - 2nd in', 'an old page changes nothing while the feed is alive');
select pg_temp.eq(pg_temp.live(7)->>'shut', null, 'and doesn''t stop the betting');
select pg_temp.pass(40);
select pg_temp.page(10, 31, '5:10 - 2nd');
select pg_temp.eq(pg_temp.now7(), '31-10 5:10 - 2nd in', 'the feed is gone: the minute tick has the score');
select pg_temp.push(pg_temp.g(7, 10, 31, '[0.2, 0.21]', '{"detail": "4:00 - 2nd"}'));
select pg_temp.page(10, 38, 'Final', 'STATUS_FINAL');
select pg_temp.eq(pg_temp.now7(), '38-10 Final final', 'a final is always the tick''s, feed or no feed');
