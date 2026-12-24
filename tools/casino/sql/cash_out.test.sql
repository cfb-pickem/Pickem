-- Cash out (20261225000000_casino_cash_out.sql). Run: tools/casino/run.sh cash_out
-- A pretend program pushes what the market pays; "seconds pass" by making what's there older. Money is counted to the Buck.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
create or replace function pg_temp.fails(sql text, want text) returns void language plpgsql as $$
begin execute sql; raise exception 'FAIL: no error from %', sql;
exception when others then if sqlerrm like 'FAIL:%' or sqlerrm not like '%' || want || '%' then raise exception 'FAIL: % gave "%", wanted "%"', sql, sqlerrm, want; end if; reset role; end $$;
\set L '''11111111-1111-1111-1111-111111111111'''
create or replace function pg_temp.bal() returns bigint language sql as $$ select balance from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111' $$;
create sequence pg_temp.ids start 900001;
-- a ticket written down directly: legs [{g, m, p, l, px, r}]
create or replace function pg_temp.ticket(stake_ bigint, legs jsonb) returns bigint language plpgsql as $$
declare tid bigint := nextval('public.casino_sports_tickets_id_seq'); u uuid := '11111111-1111-1111-1111-111111111111';
begin
  perform public.casino_apply(u, 'sportsbook', -stake_, jsonb_build_object('ticket', tid));
  insert into public.casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (tid, u, gen_random_uuid(), stake_,
    public.casino_sports_payout(stake_, (select array_agg((x->>'px')::int) from jsonb_array_elements(legs) x)), now() - interval '1 second');
  insert into public.casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id, result)
  select tid, g.id, x->>'m', x->>'p', (x->>'l')::numeric, (x->>'px')::int, g.start_at, g.home_id, g.away_id, x->>'r'
    from jsonb_array_elements(legs) x join public.casino_sports_games g on g.id = (x->>'g')::bigint;
  return tid;
end $$;
create or replace function pg_temp.leg(g int, m text, p text, l numeric, px int, r text default null) returns jsonb language sql as $$ select jsonb_build_object('g', g, 'm', m, 'p', p, 'l', l, 'px', px, 'r', r) $$;
-- one line's price from the program
create or replace function pg_temp.row(g int, m text, p text, l numeric, win numeric, safe numeric default null, why text default null, hs int default 14, a_s int default 7) returns jsonb language sql as $$
  select jsonb_build_object('g', g::text, 'm', m, 'p', p, 'l', l, 'age', 200, 'win', win, 'safe', coalesce(safe, win), 'why', why, 'home_id', 'h' || g, 'home', case when g not between 5 and 10 then hs end, 'away', case when g not between 5 and 10 then a_s end) $$;
create or replace function pg_temp.push(variadic rows jsonb[] default '{}') returns jsonb language sql as $$ select public.casino_cash_push(jsonb_build_object('rows', to_jsonb(rows))) $$;
create or replace function pg_temp.pass(s int) returns void language sql as $$
  update public.casino_cash_asks set asked_at = asked_at - make_interval(secs => s) where decided_at is null;
  update public.casino_cash_prices set at = at - make_interval(secs => s); $$;
create or replace function pg_temp.v(t bigint) returns text language sql as $$ select coalesce(offer::text, why) from public.casino_cash_value(t, clock_timestamp()) $$;
create or replace function pg_temp.out(t bigint, amt bigint, k uuid default gen_random_uuid()) returns jsonb language plpgsql as $$
declare r jsonb;
begin perform casino_test.as_user('11111111-1111-1111-1111-111111111111'); set local role authenticated; r := public.casino_cash_out(t, amt, k); reset role; return r; end $$;
create or replace function pg_temp.st() returns jsonb language plpgsql as $$
declare r jsonb;
begin perform casino_test.as_user('11111111-1111-1111-1111-111111111111'); set local role authenticated; r := public.casino_cash_state(); reset role; return r; end $$;
create or replace function pg_temp.ask() returns text language sql as $$ select coalesce(outcome, 'waiting') || coalesce(': ' || why, '') from public.casino_cash_asks order by id desc limit 1 $$;
create or replace function pg_temp.status(t bigint) returns text language sql as $$ select status || ' ' || payout from public.casino_sports_tickets where id = t $$;

set role authenticated; select casino_test.as_user(:L); select public.casino_enter(); reset role;
select public.casino_apply(:L::uuid, 'test', 1000000, '{}');
update public.casino_sports_cfg set enabled = true, live_enabled = true where id;
-- 1 to 4 and 11 being played (1, 2, 11 football), 5 to 9 tomorrow, 10 in ten minutes
insert into public.casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, read_at)
select i, case when i <= 2 then 'cfb' when i = 3 then 'nba' when i = 4 then 'cbb' else 'nfl' end, current_date,
       now() + case when i <= 4 or i = 11 then interval '-1 hour' when i = 10 then interval '10 minutes' else interval '1 day' end,
       case when i <= 4 or i = 11 then 'in' else 'pre' end, 'h' || i, 'a' || i, 'Home' || i, 'Away' || i, 'H' || i, 'A' || i, 14, 7, now() from generate_series(1, 11) i;

-- ---------- off until switched on; the switch works alone, and so does the whole book's
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(1, 'ml', 'home', null, 100))) as a \gset
select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.v(:a), 'off', 'off by default');
select pg_temp.eq(pg_temp.out(:a, 1000)->>'why', 'off', 'and the server refuses');
update public.casino_cash_cfg set enabled = true where id;
select pg_temp.check(pg_temp.v(:a)::int > 0, 'on');
update public.casino_sports_cfg set enabled = false where id; select pg_temp.eq(pg_temp.v(:a), 'off', 'the book closed'); update public.casino_sports_cfg set enabled = true where id;

-- ---------- the amount: 1000 at even money, the market pays 60 cents: worth 1200, cut 4% x sqrt(.4/.6) = 3.27%
select pg_temp.eq(pg_temp.v(:a), '1160', 'single');
select pg_temp.eq((pg_temp.st() #>> '{tickets,0,offer}'), '1160', 'the page sees the same');
-- a whole-number line: wins 50, wins or pushes 56 -> (d-1) x .50 + .56 = 1.06 a chip
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(11, 'spread', 'away', 3, 100))) as b \gset
select pg_temp.push(pg_temp.row(11, 'spread', 'away', 3, 0.50, 0.56));
select pg_temp.eq(worth::int, 1060, 'a push gives the stake back') from public.casino_cash_value(:b, clock_timestamp());
-- parlay: won leg exactly 2.5, pushed leg 1, one being played at 50 cents, one not started at 40 less half a cent
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(5, 'ml', 'home', null, 150, 'win'), pg_temp.leg(6, 'spread', 'home', -3, -110, 'push'),
  pg_temp.leg(3, 'total', 'over', 210.5, 100), pg_temp.leg(7, 'ml', 'away', null, 150))) as c \gset
select pg_temp.eq(pg_temp.v(:c), 'no fresh price', 'one leg without a price: none for the ticket');
select pg_temp.push(pg_temp.row(3, 'total', 'over', 210.5, 0.50), pg_temp.row(7, 'ml', 'away', null, 0.40));
select pg_temp.eq(worth, 1000 * 2.5 * (2 * 0.50) * (2.5 * 0.395), 'parlay worth, exactly') from public.casino_cash_value(:c, clock_timestamp());
select pg_temp.check(offer < worth and offer > worth * 0.93, 'parlay offer ' || offer) from public.casino_cash_value(:c, clock_timestamp());

-- ---------- bet and cash out at once always loses: every chance, 1 to 6 legs, before a game (the book half a cent too kind) and during one
do $$
declare p numeric; n int; d numeric; w numeric; got numeric; px int; c numeric := 0.04; i int;
begin
  for i in 40..950 loop
    p := i / 1000.0;
    for n in 1..6 loop
      px := public.casino_sports_american(p - 0.005);                              -- the kindest price the book may show before a game
      d := public.casino_cash_odds(px); w := d * (p - 0.0005 - 0.005);             -- the market pays a hair under its middle; we take price_tol off
      got := w ^ n * (1 - least(0.5, sqrt(n * c * c * (d - w) / w)));
      if got >= 1 then raise exception 'FAIL: % legs at % give back %', n, p, got; end if;
    end loop;
    d := public.casino_cash_odds(public.casino_sports_american(p + 0.005)); w := d * p;   -- in-game at the edge of what the wait allows (live_margin - live_slack), on a market with no gap at all
    if w * (1 - c * sqrt((d - w) / w)) >= 1 then raise exception 'FAIL: in-game round trip at %', p; end if;
  end loop;
end $$;
select pg_temp.ticket(1, jsonb_build_array(pg_temp.leg(4, 'ml', 'home', null, -110))) as one \gset
select pg_temp.push(pg_temp.row(4, 'ml', 'home', null, 0.50));
select pg_temp.eq(pg_temp.v(:one), 'nothing', 'one chip: nothing left to pay');

-- ---------- a cash out: asks, waits, pays once, exactly
select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60));
select pg_temp.bal() as m0, public.casino_total(:L::uuid) as t0 \gset
select gen_random_uuid() as k \gset
select pg_temp.eq(pg_temp.out(:a, 1160, :'k') #>> '{ask,amount}', '1160', 'asked');
select pg_temp.eq(pg_temp.bal(), :m0::bigint, 'nothing moves while it waits');
select pg_temp.eq(public.casino_total(:L::uuid), :t0::bigint, 'and it still rides');
select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.ask(), 'waiting', 'not before the wait is over');
select pg_temp.pass(9);
select public.casino_cash_decide();
select pg_temp.eq(pg_temp.ask(), 'waiting', 'an old read decides nothing');
select pg_temp.eq(pg_temp.out(:a, 1160, :'k') #>> '{ask,key}', :'k', 'a double tap is the same ask');
select pg_temp.eq(pg_temp.out(:a, 1160) #>> '{ask,key}', :'k', 'and so is another phone');
select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.ask(), 'paid', 'paid');
select pg_temp.eq(pg_temp.bal(), (:m0 + 1160)::bigint, 'exactly the amount');
select pg_temp.eq(pg_temp.status(:a), 'cashed 1160', 'closed');
select pg_temp.eq(public.casino_total(:L::uuid), (:t0 - 1000 + 1160)::bigint, 'the stake rides no more');
select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60)); select pg_temp.pass(20); select pg_temp.push(pg_temp.row(1, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.out(:a, 1160, :'k') #>> '{ask,outcome}', 'paid', 'the same key again: what happened');
select pg_temp.eq(pg_temp.out(:a, 1160)->>'why', 'settled', 'a new one: it is closed');
-- the game ends, is corrected, is called off: nothing more for that ticket
update public.casino_sports_games set status = 'final', home_score = 30, away_score = 3, result_since = now() - interval '9 minutes', result_ok_at = now() - interval '5 minutes' where id = 1;
select public.casino_sports_settle();
update public.casino_sports_games set status = 'off' where id = 1; select public.casino_sports_settle(); select public.casino_sports_settle(now() + interval '60 hours');
select pg_temp.eq(pg_temp.bal(), (:m0 + 1160)::bigint, 'settling never pays it again');
select pg_temp.eq(pg_temp.status(:a), 'cashed 1160', 'still cashed');
select pg_temp.fails(format($$ select public.casino_apply(%L, 'sportsbook', 5, '{"ticket": %s}') $$, :L, :a), 'casino_ledger_sports_once');

-- ---------- knowing first is worth nothing
create or replace function pg_temp.attack(t bigint, then_ jsonb, what text, want text) returns void language plpgsql as $$
declare m bigint := pg_temp.bal(); amt bigint;
begin
  perform pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60));
  amt := pg_temp.v(t)::bigint;
  perform pg_temp.out(t, amt); perform pg_temp.pass(9); perform pg_temp.push(then_);
  if pg_temp.ask() not like want then raise exception 'FAIL: %: %', what, pg_temp.ask(); end if;
  if want <> 'paid' and (pg_temp.bal() <> m or pg_temp.status(t) <> 'open 0') then raise exception 'FAIL: %: something moved', what; end if;
  if want = 'paid' and pg_temp.bal() <> m + amt then raise exception 'FAIL: %: paid % not %', what, pg_temp.bal() - m, amt; end if;
end $$;
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(2, 'ml', 'home', null, 100))) as d \gset
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, 0.30), 'the price fell', 'moved');
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, 0.58), 'it fell by more than the slack', 'moved');
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, 0.60, null, null, 14, 14), 'they scored and the price hasn''t caught it', 'moved: just scored');
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, null, null, 'just scored'), 'paused for the score', 'paused: just scored');
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, null, null, 'final'), 'the game ended', 'settled: final');
select pg_temp.attack(:d, pg_temp.row(2, 'ml', 'home', null, 0), 'nobody buys it any more', 'paused: nothing');
-- the program stops: 45 seconds later it is off for good, whatever arrives after that
select pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60)); select pg_temp.out(:d, 1160); select pg_temp.pass(20);
select pg_temp.eq(pg_temp.v(:d), 'no fresh price', 'old prices don''t exist');
select pg_temp.pass(30); select pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.ask(), 'late', 'too late'); select pg_temp.eq(pg_temp.status(:d), 'open 0', 'the bet stays on');
-- asking for more than it's worth, or for a price that's gone
select pg_temp.eq(pg_temp.out(:d, 1200) - 'balance', '{"ok": false, "offer": 1160, "why": "moved"}'::jsonb, 'not at that amount');
select pg_temp.eq(pg_temp.out(:d, 900) #>> '{ask,amount}', '1160', 'it went up since: the better one');
-- switched off while it waits
update public.casino_cash_cfg set enabled = false where id; select pg_temp.pass(9); select pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.ask(), 'paused: off', 'the switch stops a waiting one'); update public.casino_cash_cfg set enabled = true where id;
-- the bet settles while it waits
select pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60)); select pg_temp.out(:d, 1160);
update public.casino_sports_games set status = 'final', home_score = 0, away_score = 3, result_since = now() - interval '9 minutes', result_ok_at = now() - interval '5 minutes' where id = 2;
select pg_temp.bal() as m1 \gset
select public.casino_sports_settle(); select pg_temp.pass(9); select pg_temp.push(pg_temp.row(2, 'ml', 'home', null, 0.60));
select pg_temp.eq(pg_temp.ask() || ' ' || pg_temp.status(:d), 'settled lost 0', 'settled first');
-- small moves: down inside the slack pays what was promised, up pays what was promised. Never more than it's worth.
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(3, 'ml', 'home', null, 100))) as e \gset
select pg_temp.push(pg_temp.row(3, 'ml', 'home', null, 0.60)); select pg_temp.out(:e, 1160); select pg_temp.pass(9);
select pg_temp.push(pg_temp.row(3, 'ml', 'home', null, 0.59, null, null, 16, 9));
select pg_temp.eq(pg_temp.ask() || ' ' || pg_temp.status(:e), 'paid cashed 1160', 'basketball: a basket each, a cent down');
select pg_temp.check(bool_and(amount < worth), 'always less than it was worth') from public.casino_cash_asks where outcome = 'paid';

-- ---------- a price the market had already left when it was taken (the pregame check may be a minute old): no profit from bet, cash out
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(8, 'ml', 'home', null, 100))) as s1 \gset
select pg_temp.eq(pg_temp.v(:s1), 'no fresh price', 'nothing before the first read');
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.60));
select pg_temp.check(pg_temp.v(:s1)::int < 1000, 'bought at 50, the market was at 60 already: less than the stake back');
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.75)); select pg_temp.check(pg_temp.v(:s1)::int between 1180 and 1260, 'moves after that count: ' || pg_temp.v(:s1));
-- the same bet when the market moved later: all of it is the player's
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(8, 'ml', 'home', null, 100))) as s2 \gset
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.50)); select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.60));
select pg_temp.check(pg_temp.v(:s2)::int between 1140 and 1170, 'an honest move: ' || pg_temp.v(:s2));
-- a bet from before anybody read (cash out was off, the Mac was down)
select pg_temp.ticket(1000, jsonb_build_array(pg_temp.leg(8, 'ml', 'home', null, 100))) as s3 \gset
update public.casino_sports_tickets set placed_at = now() - interval '1 hour' where id = :s3; delete from public.casino_cash_start where ticket_id = :s3;
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.60)); select pg_temp.check(pg_temp.v(:s3)::int between 1140 and 1170, 'older bets start from what they are');
update public.casino_sports_tickets set status = 'refunded' where id in (:s1, :s2, :s3); delete from public.casino_cash_prices where game_id = 8;

-- ---------- decided or half decided tickets
update public.casino_sports_games set status = 'final', home_score = 99, away_score = 90, result_since = now() where id = 3;
select pg_temp.eq(pg_temp.v(:c), 'final', 'a final nobody has confirmed yet');
update public.casino_sports_legs set result = 'lose' where ticket_id = :c and game_id = 3; select pg_temp.eq(pg_temp.v(:c), 'lost', 'one lost leg');
-- a price from the wrong pair of teams, or a game that swapped them
select pg_temp.ticket(500, jsonb_build_array(pg_temp.leg(8, 'ml', 'home', null, 100))) as f \gset
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.5) || '{"home_id": "x"}'); select pg_temp.eq(pg_temp.v(:f), 'no fresh price', 'not our home team');
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.5)); select pg_temp.check(pg_temp.v(:f)::int between 460 and 495, 'before a game');
select pg_temp.pass(59); select pg_temp.check(pg_temp.v(:f)::int > 0, 'an hour before, a minute is fresh');
select pg_temp.pass(5); select pg_temp.eq(pg_temp.v(:f), 'no fresh price', 'not longer');
update public.casino_sports_games set start_at = now() - interval '1 minute' where id = 8;
select pg_temp.push(pg_temp.row(8, 'ml', 'home', null, 0.5)); select pg_temp.pass(16); select pg_temp.eq(pg_temp.v(:f), 'no fresh price', 'should have started: live rules');
-- a game moved past the refund window: winners don't get the market's price and losers their stake back
select pg_temp.ticket(500, jsonb_build_array(pg_temp.leg(7, 'ml', 'home', null, 100))) as pp \gset
select pg_temp.push(pg_temp.row(7, 'ml', 'home', null, 0.8)); select pg_temp.check(pg_temp.v(:pp) <> 'postponed', 'on schedule');
update public.casino_sports_games set start_at = start_at + interval '20 hours' where id = 7; select pg_temp.check(pg_temp.v(:pp) <> 'postponed', 'a day later still counts');
update public.casino_sports_games set start_at = start_at + interval '5 days' where id = 7; select pg_temp.eq(pg_temp.v(:pp), 'postponed', 'next week');
select pg_temp.eq(pg_temp.out(:pp, 100)->>'why', 'postponed', 'and nothing is paid');
update public.casino_sports_games set start_at = start_at - interval '140 hours' where id = 7;
-- started, stopped, back on the schedule; also for somebody who bet during it
select pg_temp.ticket(500, jsonb_build_array(pg_temp.leg(4, 'ml', 'home', null, 100))) as pq \gset
select pg_temp.push(pg_temp.row(4, 'ml', 'home', null, 0.8)); select pg_temp.check(pg_temp.v(:pq)::int > 0, 'being played');
update public.casino_sports_games set status = 'pre', start_at = now() + interval '3 hours' where id = 4;
select pg_temp.push(pg_temp.row(4, 'ml', 'home', null, 0.8) || '{"home": null, "away": null}'); select pg_temp.eq(pg_temp.v(:pq), 'postponed', 'it had started');
update public.casino_sports_games set status = 'in', start_at = now() - interval '1 hour' where id = 4;
-- the list the program reads: open tickets, legs still to play, each line once
select pg_temp.ticket(500, jsonb_build_array(pg_temp.leg(9, 'spread', 'home', -7.5, 100), pg_temp.leg(10, 'ml', 'home', null, 100)));
select pg_temp.ticket(500, jsonb_build_array(pg_temp.leg(9, 'spread', 'home', -7.5, 100)));
select pg_temp.eq((select count(*)::int from jsonb_array_elements(pg_temp.push()->'want') w where w->>'g' = '9'), 1, 'one line once');
select pg_temp.eq((select count(*)::int from jsonb_array_elements(pg_temp.push()->'want') w where w->>'g' in ('1', '2', '3')), 0, 'nothing for games that are over');

-- ---------- not yours, not signed in, not callable
select pg_temp.fails(format($$ select casino_test.as_user('22222222-2222-2222-2222-222222222222'); set local role authenticated; select public.casino_cash_out(%s, 100, gen_random_uuid()) $$, :f), 'casino:');
select pg_temp.check(not has_function_privilege('authenticated', 'public.casino_cash_push(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.casino_cash_decide()', 'execute')
  and not has_function_privilege('authenticated', 'public.casino_cash_pay(uuid, bigint, bigint)', 'execute') and not has_function_privilege('anon', 'public.casino_cash_out(bigint, bigint, uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.casino_cash_asks', 'select'), 'players get two functions and nothing else');
select pg_temp.eq((public.casino_cash_health()->>'wrong')::int, 0, 'health: nothing wrong');

-- ---------- 200 random bets through the real thing: 1 to 6 games, any stake, the kindest prices, random books. Out at once: never the stake back.
update public.casino_sports_tickets set status = 'refunded' where status = 'open'; update public.casino_sports_games set start_at = now() + interval '1 day' where id = 8;
select public.casino_apply(:L::uuid, 'test', 9000000, '{}');
do $$
declare i int; n int; g int; p numeric; legs jsonb; rows jsonb[]; st bigint; t bigint; v record; worst numeric := 0; none int := 0; live boolean;
begin
  perform setseed(0.42);
  for i in 1..200 loop
    live := i % 4 = 0; n := case when live then 1 else 1 + floor(random() * 6)::int end; legs := '[]'; rows := '{}'; st := greatest(1, floor(10 ^ (random() * 4.3))::bigint);
    for g in select x from generate_series(5, 10) x order by random() limit n loop
      if live then g := 4; end if;
      p := round((0.06 + random() * 0.88)::numeric, 3);                                      -- the market's middle
      legs := legs || pg_temp.leg(g, 'ml', 'home', null, public.casino_sports_american(p + case when live then 0.005 else -0.005 end));
      rows := rows || pg_temp.row(g, 'ml', 'home', null, p + (case when live then 0 when random() < 0.3 then 0.03 else -0.005 * random() end)::numeric);
    end loop;
    t := pg_temp.ticket(st, legs); perform pg_temp.push(variadic rows);
    select * into v from public.casino_cash_value(t, clock_timestamp());
    if v.offer is null and v.why <> 'nothing' then raise exception 'FAIL: random % %: %', i, legs, v.why; end if;
    if v.offer is null then none := none + 1; end if;
    if v.offer >= st or v.offer + 0.75 * (v.worth - v.offer) >= st then raise exception 'FAIL: bet % at %, straight out for % (worth %)', st, legs, v.offer, v.worth; end if;
    worst := greatest(worst, coalesce(v.offer, 0)::numeric / st);
    update public.casino_sports_tickets set status = 'refunded' where id = t;
  end loop;
  raise notice 'best round trip gives back %', round(worst, 4);
end $$;
