-- The Sportsbook (20261224000000_casino_sportsbook.sql). Run: tools/casino/run.sh sportsbook
-- Boards are made-up ESPN scoreboards pushed through the real parser; money is checked against numbers worked out by hand.
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
create or replace function pg_temp.err(call text) returns text language plpgsql as $$
begin execute 'select ' || call; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to anon, authenticated;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;

\set L '''11111111-1111-1111-1111-111111111111'''
\set B '''44444444-4444-4444-4444-444444444444'''
create or replace function pg_temp.l() returns uuid language sql immutable as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create temp table clock as select date_trunc('hour', now()) + interval '1 day' as ko;    -- every game kicks off then
create or replace function pg_temp.ko() returns timestamptz language sql as $$ select ko from clock $$;
create or replace function pg_temp.bal(u uuid default pg_temp.l()) returns bigint language sql as $$ select balance from public.casino_wallets where user_id = u $$;

-- one event; odds as ESPN writes them (home number first)
create or replace function pg_temp.ev(id bigint, st text default 'STATUS_SCHEDULED', hs int default 0, a_s int default 0,
  odds jsonb default null, home int default 1, away int default 2, ko timestamptz default pg_temp.ko(), tv boolean default true) returns jsonb language sql as $$
  select jsonb_build_object('id', id::text, 'date', to_char(ko at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'status', jsonb_build_object('type', jsonb_build_object('name', st, 'completed', st like 'STATUS_FINAL%',
       'state', case when st in ('STATUS_SCHEDULED') then 'pre' when st = 'STATUS_IN_PROGRESS' then 'in' else 'post' end)),
    'competitions', jsonb_build_array(jsonb_build_object('timeValid', tv, 'status', jsonb_build_object('type', jsonb_build_object('shortDetail', st)),
      'competitors', jsonb_build_array(
        jsonb_build_object('homeAway', 'home', 'score', hs::text, 'team', jsonb_build_object('id', (id * 10 + home)::text, 'abbreviation', 'H' || home, 'shortDisplayName', 'Home ' || home)),
        jsonb_build_object('homeAway', 'away', 'score', a_s::text, 'team', jsonb_build_object('id', (id * 10 + away)::text, 'abbreviation', 'A' || away, 'shortDisplayName', 'Away ' || away))),
      'odds', case when odds is null then null else jsonb_build_array(odds) end))) $$;
create or replace function pg_temp.odds(sp text, sph text, spa text, tot text, o text, u text, mlh text, mla text) returns jsonb language sql as $$
  select jsonb_build_object(
    'pointSpread', jsonb_build_object('home', jsonb_build_object('close', jsonb_build_object('line', sp, 'odds', sph)),
      'away', jsonb_build_object('close', jsonb_build_object('line', case when sp like '+%' then '-' || substr(sp, 2) when sp like '-%' then '+' || substr(sp, 2) else sp end, 'odds', spa))),
    'total', jsonb_build_object('over', jsonb_build_object('close', jsonb_build_object('line', 'o' || tot, 'odds', o)), 'under', jsonb_build_object('close', jsonb_build_object('line', 'u' || tot, 'odds', u))),
    'moneyline', jsonb_build_object('home', jsonb_build_object('close', jsonb_build_object('odds', mlh)), 'away', jsonb_build_object('close', jsonb_build_object('odds', mla)))) $$;
create or replace function pg_temp.board(evs jsonb, t timestamptz) returns int language sql as $$
  select public.casino_sports_apply('nfl', (pg_temp.ko() at time zone 'America/New_York')::date, jsonb_build_object('events', evs), t) $$;
-- a leg at the current quote, as the page would send it
create or replace function pg_temp.leg(g bigint, m text, p text) returns jsonb language sql as $$
  select jsonb_build_object('game', g, 'market', m, 'pick', p, 'line', q.line, 'price', q.price)
    from public.casino_sports_games x, lateral public.casino_sports_quote(x, m, p) q where x.id = g $$;
create or replace function pg_temp.bet(legs jsonb, stake bigint, u uuid default pg_temp.l(), t timestamptz default now(), k uuid default gen_random_uuid()) returns jsonb language sql as $$
  select public.casino_sports_place(u, legs, stake, k, t) $$;
create or replace function pg_temp.final(g bigint, hs int, a_s int, t timestamptz default pg_temp.ko() + interval '4 hours') returns void language plpgsql as $$
begin
  perform pg_temp.board(jsonb_build_array(pg_temp.ev(g, 'STATUS_FINAL', hs, a_s)), t);
  perform pg_temp.board(jsonb_build_array(pg_temp.ev(g, 'STATUS_FINAL', hs, a_s)), t + interval '5 minutes');
end $$;
create or replace function pg_temp.tk(id bigint) returns public.casino_sports_tickets language sql as $$ select * from public.casino_sports_tickets where id = $1 $$;

set role authenticated;
select casino_test.as_user(:L); select public.casino_enter();
select casino_test.as_user(:B); select public.casino_enter();
reset role;

-- ---------- the arithmetic, by hand ----------
select pg_temp.eq(public.casino_sports_payout(100, '{-110}'), 190::bigint, '100 at -110: 190.90 -> 190');
select pg_temp.eq(public.casino_sports_payout(110, '{-110}'), 210::bigint, '110 at -110: 210 exactly');
select pg_temp.eq(public.casino_sports_payout(100, '{150}'), 250::bigint, '100 at +150: 250');
select pg_temp.eq(public.casino_sports_payout(100, '{-358}'), 127::bigint, '100 at -358: 127.93 -> 127');
select pg_temp.eq(public.casino_sports_payout(100, '{100}'), 200::bigint, 'even money');
select pg_temp.eq(public.casino_sports_payout(1, '{-200}'), 1::bigint, '1 at -200: 1.5 -> 1, never under the stake');
select pg_temp.eq(public.casino_sports_payout(100, '{-110,150}'), 477::bigint, 'parlay 100 x 210/110 x 2.5 = 477.27 -> 477');
select pg_temp.eq(public.casino_sports_payout(1000, '{-110,-110,-110}'), 6957::bigint, '3 legs at -110: 6957.9 -> 6957');
select pg_temp.eq(public.casino_sports_payout(1331, '{-110,-110,-110}'), 9261::bigint, '1331 x (21/11)^3 = 9261 exactly, no float dust');
select pg_temp.eq(public.casino_sports_payout(100, '{-110,-110,-110,-110,-110,-110}'), 4841::bigint, '6 legs: 4841.3 -> 4841');
select pg_temp.eq(array[public.casino_sports_num('+7'), public.casino_sports_num('-3.5'), public.casino_sports_num('o45.5'), public.casino_sports_num('PK'), public.casino_sports_num('OFF')], array[7, -3.5, 45.5, 0, null]::numeric[], 'line text');
select pg_temp.eq(array[public.casino_sports_price('-110', null), public.casino_sports_price('+1180', null), public.casino_sports_price('EVEN', null), public.casino_sports_price(null, -110), public.casino_sports_price('OFF', -110), public.casino_sports_price('+50', -110)], array[-110, 1180, 100, -110, null, null]::int[], 'price text');

-- ---------- ships off ----------
select pg_temp.board(jsonb_build_array(pg_temp.ev(1, odds => pg_temp.odds('-3.5', '-105', '-115', '45.5', '-108', '-112', '-180', '+150'))), now());
select pg_temp.check(pg_temp.err('pg_temp.bet(jsonb_build_array(pg_temp.leg(1, ''spread'', ''home'')), 100)') like '%sportsbook is closed%', 'off: no bets');
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(public.casino_sports_state() @> '{"enabled": false, "games": []}', 'off: no board');
reset role;
update public.casino_sports_cfg set enabled = true where id;

-- ---------- the parser: missing prices, OFF, one-sided, whole/half lines, TBD, swapped home and away ----------
select pg_temp.board(jsonb_build_array(
  pg_temp.ev(20, odds => '{"spread": -6.5, "overUnder": 44, "details": "H1 -6.5"}'),
  pg_temp.ev(21, odds => pg_temp.odds('-3.5', 'OFF', 'OFF', '45.5', '-108', null, 'OFF', '+150')),
  pg_temp.ev(22, odds => '{"pointSpread": {"home": {"close": {"line": "-3", "odds": "-110"}}, "away": {"close": {"line": "+4", "odds": "-110"}}}}'),
  pg_temp.ev(23, odds => pg_temp.odds('-3.25', '-110', '-110', '45', '-110', '-110', '-150', '+130')),
  pg_temp.ev(24, tv => false, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-150', '+130')),
  pg_temp.ev(25), '{"id": "junk"}'::jsonb, pg_temp.ev(26, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-150', '+130'))), now());
select pg_temp.eq((select array[spread_home, spread_home_px, spread_away_px, total, over_px, ml_home]::numeric[] from public.casino_sports_games where id = 20), array[-6.5, -110, -110, 44, -110, null]::numeric[], 'no prices: -110 both ways, no moneyline');
select pg_temp.eq((select array[spread_home, total, over_px, under_px, ml_home, ml_away]::numeric[] from public.casino_sports_games where id = 21), array[null, 45.5, -108, -110, null, null]::numeric[], 'OFF hides a market; one missing total price is -110');
select pg_temp.check((select spread_home is null and total is null from public.casino_sports_games where id = 22), 'two sides that disagree: not offered');
select pg_temp.check((select spread_home is null and total = 45 from public.casino_sports_games where id = 23), 'quarter lines are not a thing');
select pg_temp.check(not public.casino_sports_open(g, now()), 'kickoff to be announced: no bets') from public.casino_sports_games g where id = 24;
select pg_temp.check((select read_at is not null and spread_home = -3 from public.casino_sports_games where id = 26), 'a junk event does not stop the rest');
select pg_temp.board(jsonb_build_array(pg_temp.ev(26, home => 2, away => 1, odds => pg_temp.odds('+4', '-120', '-101', '45', '-110', '-110', '+140', '-160'))), now());
select pg_temp.eq((select array[home_id::int, spread_home, spread_home_px, spread_away_px, ml_home, ml_away]::numeric[] from public.casino_sports_games where id = 26), array[261, -4, -101, -120, -160, 140]::numeric[], 'home and away swapped by the feed: our sides stay put');

-- ---------- singles: every market, win / lose / push, plus and minus prices ----------
-- (game, market, pick, home score, away score) -> payout on 100
create temp table cases (g bigint, m text, p text, hs int, a_s int, pays bigint, st text);
insert into cases values
  (101, 'spread', 'home', 24, 20, 195, 'won'),      -- -3.5 at -105: 195.23
  (102, 'spread', 'home', 23, 20, 0, 'lost'),       -- wins by 3, gave 3.5
  (103, 'spread', 'away', 23, 20, 186, 'won'),      -- +3.5 at -115: 186.95
  (104, 'spread', 'away', 24, 20, 0, 'lost'),
  (105, 'total', 'over', 24, 22, 192, 'won'),       -- 46 over 45.5 at -108: 192.59
  (106, 'total', 'over', 24, 21, 0, 'lost'),
  (107, 'total', 'under', 24, 21, 189, 'won'),      -- 45 under at -112: 189.28
  (108, 'total', 'under', 24, 22, 0, 'lost'),
  (109, 'ml', 'home', 21, 20, 155, 'won'),          -- -180: 155.55
  (110, 'ml', 'home', 20, 21, 0, 'lost'),
  (111, 'ml', 'away', 20, 21, 250, 'won'),          -- +150
  (112, 'ml', 'away', 21, 20, 0, 'lost'),
  (113, 'ml', 'home', 20, 20, 100, 'refunded'),     -- an NFL tie
  (114, 'ml', 'away', 20, 20, 100, 'refunded'),
  -- whole lines: home -3 (-110 / +100), total 45 (-120 / +105)
  (201, 'spread', 'home', 23, 20, 100, 'refunded'), (202, 'spread', 'away', 23, 20, 100, 'refunded'),
  (203, 'spread', 'home', 24, 20, 190, 'won'),      (204, 'spread', 'away', 22, 20, 200, 'won'),
  (205, 'total', 'over', 25, 20, 100, 'refunded'),  (206, 'total', 'under', 25, 20, 100, 'refunded'),
  (207, 'total', 'over', 26, 20, 183, 'won'),       (208, 'total', 'under', 24, 20, 205, 'won'),
  (209, 'spread', 'home', 22, 20, 0, 'lost'),       (210, 'total', 'under', 26, 20, 0, 'lost');
select pg_temp.board((select jsonb_agg(pg_temp.ev(g, odds => case when g < 200 then pg_temp.odds('-3.5', '-105', '-115', '45.5', '-108', '-112', '-180', '+150')
  else pg_temp.odds('-3', '-110', 'EVEN', '45', '-120', '+105', '-150', '+130') end)) from cases), now());
update public.casino_sports_cfg set max_open = 100 where id;
create temp table placed as select c.*, (pg_temp.bet(jsonb_build_array(pg_temp.leg(c.g, c.m, c.p)), 100) #>> '{ticket,id}')::bigint as tid from cases c order by g;
select pg_temp.eq(pg_temp.bal(), 10000::bigint - 2400, '24 bets of 100 left the wallet');
select pg_temp.eq(public.casino_riding(:L), 2400::bigint, 'and are riding');
select pg_temp.final(g, hs, a_s) from cases order by g;
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '5 hours'), 24, 'all 24 settle');
select pg_temp.eq(row(t.status, t.payout)::text, row(p.st, p.pays)::text, format('game %s %s %s %s-%s', p.g, p.m, p.p, p.hs, p.a_s)) from placed p join public.casino_sports_tickets t on t.id = p.tid;
select pg_temp.eq(pg_temp.bal(), 10000::bigint - 2400 + (select sum(pays)::bigint from cases), 'the wallet has exactly the payouts');
select pg_temp.eq((select sum(delta)::bigint from public.casino_ledger where user_id = :L and game = 'sportsbook'), (select sum(pays)::bigint - 2400 from cases), 'the ledger agrees');
select pg_temp.check((select bool_and((l.note->>'refund' = 'true') = (t.status = 'refunded')) from public.casino_ledger l join public.casino_sports_tickets t on t.id::text = l.note->>'ticket' where l.game = 'sportsbook' and l.delta > 0), 'refunds are marked as refunds');
-- again, and again
create temp table m0 as select pg_temp.bal() b, (select count(*) from public.casino_ledger) n;
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '5 hours'), 0, 'run twice: nothing');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '9 days'), 0, 'run again days later: nothing');
select pg_temp.check((select b = pg_temp.bal() and n = (select count(*) from public.casino_ledger) from m0), 'no money moved');
select pg_temp.check(pg_temp.err(format('public.casino_apply(%L, ''sportsbook'', 100, %L)', :L, jsonb_build_object('ticket', (select tid from placed where g = 101)))) like '%casino_ledger_sports_once%', 'the ledger refuses a second credit for a ticket');

-- ---------- parlays ----------
select pg_temp.board((select jsonb_agg(pg_temp.ev(g, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150'))) from generate_series(301, 330) g), now());
create or replace function pg_temp.par(variadic gs bigint[]) returns jsonb language sql as $$ select jsonb_agg(pg_temp.leg(g, 'spread', 'home') order by g) from unnest(gs) g $$;
create temp table par (name text, tid bigint);
insert into par values
  ('win',    (pg_temp.bet(pg_temp.par(301, 302, 303), 1000) #>> '{ticket,id}')::bigint),
  ('push',   (pg_temp.bet(pg_temp.par(301, 304, 303), 1000) #>> '{ticket,id}')::bigint),
  ('void',   (pg_temp.bet(pg_temp.par(301, 305), 1000) #>> '{ticket,id}')::bigint),
  ('lose',   (pg_temp.bet(pg_temp.par(306, 307), 1000) #>> '{ticket,id}')::bigint),
  ('allpush',(pg_temp.bet(pg_temp.par(304, 305), 1000) #>> '{ticket,id}')::bigint),
  ('mixed',  (pg_temp.bet(jsonb_build_array(pg_temp.leg(301, 'spread', 'home'), pg_temp.leg(302, 'ml', 'away'), pg_temp.leg(303, 'total', 'over')), 100) #>> '{ticket,id}')::bigint);
select pg_temp.eq((select pays from public.casino_sports_tickets where id = (select tid from par where name = 'win')), 6957::bigint, 'the slip shows 6,957');
select pg_temp.eq((select pays from public.casino_sports_tickets where id = (select tid from par where name = 'mixed')), 911::bigint, '100 x 21/11 x 2.5 x 21/11 = 911.15');
-- 301, 302, 303 win by 7 (302's moneyline dog loses), 304 pushes by 3, 305 is postponed, 306 loses, 307 hasn't been played
select pg_temp.final(301, 27, 20); select pg_temp.final(302, 27, 20); select pg_temp.final(303, 27, 20); select pg_temp.final(304, 23, 20); select pg_temp.final(306, 20, 27);
select pg_temp.board(jsonb_build_array(pg_temp.ev(305, 'STATUS_POSTPONED')), pg_temp.ko() + interval '1 hour');
create temp table b1 as select pg_temp.bal() b;
select public.casino_sports_settle(pg_temp.ko() + interval '5 hours');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'void'))).status, 'open', 'postponed once: wait for the second read');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'lose'))).status, 'lost', 'one loser ends a parlay without waiting for the rest');
select pg_temp.board(jsonb_build_array(pg_temp.ev(305, 'STATUS_POSTPONED')), pg_temp.ko() + interval '70 minutes');
select public.casino_sports_settle(pg_temp.ko() + interval '5 hours');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'win'))).payout, 6957::bigint, 'three winners');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'push'))).payout, 3644::bigint, 'the push drops out: 1000 x (21/11)^2 = 3644.6');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'void'))).payout, 1909::bigint, 'the postponed game drops out: a single at -110');
select pg_temp.eq(row((pg_temp.tk((select tid from par where name = 'allpush'))).status, (pg_temp.tk((select tid from par where name = 'allpush'))).payout)::text, '(refunded,1000)', 'push + postponed: the stake back');
select pg_temp.eq((pg_temp.tk((select tid from par where name = 'mixed'))).status, 'lost', 'a losing moneyline leg');
select pg_temp.eq(pg_temp.bal() - (select b from b1), (6957 + 3644 + 1909 + 1000)::bigint, 'and the wallet got exactly that');

-- ---------- no payout before the second read; a changed first final starts over ----------
create temp table o (name text, tid bigint);
insert into o values ('two', (pg_temp.bet(pg_temp.par(310), 100) #>> '{ticket,id}')::bigint);
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL', 27, 20)), pg_temp.ko() + interval '3 hours');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '3 hours'), 0, 'one read of a final pays nothing');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL', 27, 20)), pg_temp.ko() + interval '3 hours 1 minute');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '3 hours 1 minute'), 0, 'a second read a minute later is too soon');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL', 20, 27)), pg_temp.ko() + interval '3 hours 6 minutes');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '3 hours 6 minutes'), 0, 'the score changed: start over');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_IN_PROGRESS', 20, 27)), pg_temp.ko() + interval '3 hours 8 minutes');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL', 30, 27)), pg_temp.ko() + interval '3 hours 20 minutes');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '3 hours 20 minutes'), 0, 'back in play, then final (overtime): start over');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL_OT', 31, 27)), pg_temp.ko() + interval '3 hours 25 minutes');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL_OT', 31, 27)), pg_temp.ko() + interval '3 hours 30 minutes');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '3 hours 30 minutes'), 1, 'the overtime score, read twice, pays');
select pg_temp.eq((pg_temp.tk((select tid from o where name = 'two'))).payout, 190::bigint, '-3 with a 4 point overtime win');
-- corrected after the payout: flagged, nobody's money moves
create temp table m1 as select pg_temp.bal() b;
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL_OT', 28, 27)), pg_temp.ko() + interval '6 hours');
select public.casino_sports_settle(pg_temp.ko() + interval '6 hours');
select pg_temp.eq(pg_temp.bal(), (select b from m1), 'no clawback');
select pg_temp.eq(jsonb_array_length(public.casino_sports_health(pg_temp.ko() + interval '6 hours')->'corrected'), 1, 'flagged for a person');
select pg_temp.eq((select home_score from public.casino_sports_games where id = 310), 31, 'the score we paid on stays on the ticket');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL_OT', 30, 27)), pg_temp.ko() + interval '7 hours');
select pg_temp.eq(jsonb_array_length(public.casino_sports_health(pg_temp.ko() + interval '7 hours')->'corrected'), 1, 'a 3 point win would have pushed: still flagged');
select pg_temp.board(jsonb_build_array(pg_temp.ev(310, 'STATUS_FINAL_OT', 31, 27)), pg_temp.ko() + interval '8 hours');
select pg_temp.eq(jsonb_array_length(public.casino_sports_health(pg_temp.ko() + interval '8 hours')->'corrected'), 0, 'corrected back: the flag comes down');

-- ---------- no result: 48 hours, and only while our reads work ----------
insert into o values ('gone', (pg_temp.bet(pg_temp.par(311), 100) #>> '{ticket,id}')::bigint), ('teams', (pg_temp.bet(pg_temp.par(312), 100) #>> '{ticket,id}')::bigint);
select pg_temp.board(jsonb_build_array(pg_temp.ev(312, 'STATUS_FINAL', 40, 0, home => 7)), pg_temp.ko() + interval '4 hours');
select pg_temp.board(jsonb_build_array(pg_temp.ev(312, 'STATUS_FINAL', 40, 0, home => 7)), pg_temp.ko() + interval '5 hours');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '47 hours'), 0, 'not yet');
select pg_temp.eq((public.casino_sports_health(pg_temp.ko() + interval '9 hours')->>'overdue')::int, 2, 'the watchdog hears about both long before');
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '49 hours'), 0, 'our own reads are down: wait');
insert into public.casino_sports_feed (league, day, fetched_at, ok_at) select 'nfl', day, now(), pg_temp.ko() + interval '48 hours 30 minutes' from public.casino_sports_games where id = 311;
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '49 hours'), 2, 'reads work and there is still no result: refunded');
select pg_temp.eq((select array_agg((pg_temp.tk(tid)).status) from o where name in ('gone', 'teams')), array['refunded', 'refunded'], 'a different team showing up voids the bet too');

-- ---------- kickoff, early starts, stale lines, moved lines ----------
create temp table m2 as select pg_temp.bal() b, (select count(*) from public.casino_sports_tickets) n;
select pg_temp.board(jsonb_build_array(pg_temp.ev(320, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150')),
  pg_temp.ev(321, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150'))), pg_temp.ko() - interval '10 minutes');
select pg_temp.eq(pg_temp.bet(pg_temp.par(320), 100, t => pg_temp.ko()) - 'balance', '{"ok": false, "reason": "changed", "legs": [{"game": 320, "open": false}]}'::jsonb, 'at kickoff: closed');
select pg_temp.check(not (pg_temp.bet(pg_temp.par(320), 100, t => pg_temp.ko() + interval '1 second')->>'ok')::boolean, 'after kickoff: closed');
select pg_temp.check(not (pg_temp.bet(pg_temp.par(320, 321), 100, t => pg_temp.ko() + interval '1 second')->>'ok')::boolean, 'a parlay with a started game: closed');
create temp table q as select pg_temp.par(320) l;
select pg_temp.board(jsonb_build_array(pg_temp.ev(320, 'STATUS_IN_PROGRESS')), pg_temp.ko() - interval '8 minutes');
select pg_temp.check(not (pg_temp.bet((select l from q), 100, t => pg_temp.ko() - interval '7 minutes')->>'ok')::boolean, 'started early: closed before the scheduled time');
insert into public.all_games ("GameId", "Status") values (321, 'in_progress');
select pg_temp.check(not (pg_temp.bet(pg_temp.par(321), 100, t => pg_temp.ko() - interval '7 minutes')->>'ok')::boolean, 'the site''s own live feed says it started: closed');
update public.all_games set "Status" = 'scheduled' where "GameId" = 321;
select pg_temp.check(not (pg_temp.bet(pg_temp.par(322), 100, t => now() + interval '46 minutes')->>'ok')::boolean, 'a line 46 minutes old: closed');
create temp table q2 as select pg_temp.par(321) l;
select pg_temp.board(jsonb_build_array(pg_temp.ev(321, odds => pg_temp.odds('-4', '-110', '-110', '45', '-110', '-110', '-180', '+150'))), pg_temp.ko() - interval '9 minutes');
select pg_temp.eq(pg_temp.bet((select l from q2), 100, t => pg_temp.ko() - interval '8 minutes'), '{"ok": false, "reason": "changed", "legs": [{"game": 321, "open": true, "line": -4, "price": -110}]}'::jsonb, 'the line moved: the new one comes back');
select pg_temp.board(jsonb_build_array(pg_temp.ev(321, odds => pg_temp.odds('-3', '-115', '-105', '45', '-110', '-110', '-180', '+150'))), pg_temp.ko() - interval '8 minutes');
select pg_temp.eq(pg_temp.bet((select l from q2), 100, t => pg_temp.ko() - interval '8 minutes') #> '{legs,0,price}', '-115'::jsonb, 'only the price moved: same thing');
select pg_temp.check((select b = pg_temp.bal() and n = (select count(*) from public.casino_sports_tickets) from m2), 'none of that took a chip');
select pg_temp.check((pg_temp.bet(pg_temp.par(321), 100, t => pg_temp.ko() - interval '7 minutes')->>'ok')::boolean, 'confirmed at the new price: in');

-- ---------- double submit, limits, bad slips ----------
create temp table k as select gen_random_uuid() k, pg_temp.bal() b;
create temp table d as select pg_temp.bet(pg_temp.par(323), 500, k => (select k from k)) r1;
select pg_temp.check((select x @> '{"ok": true, "already": true}' and x #> '{ticket,id}' = (select r1 #> '{ticket,id}' from d) from (select pg_temp.bet(pg_temp.par(323), 500, k => (select k from k)) x) y), 'the same slip twice is one ticket');
select pg_temp.eq(pg_temp.bal(), (select b from k) - 500, 'and one stake');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), 0)') like '%bets are 1 to 50,000%', 'zero');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), -5)') like '%bets are 1 to 50,000%', 'negative');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), null)') like '%missing something%', 'no stake');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), 50001)') like '%bets are 1 to 50,000%', 'over the room''s max');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), 40000)') like '%not enough%', 'over the balance');
select pg_temp.check(pg_temp.err('pg_temp.bet(''[]'', 5)') like '%1 to 6%', 'empty');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(322,323,324,325,326,327,328), 5)') like '%1 to 6%', 'seven legs');
select pg_temp.check(pg_temp.err('pg_temp.bet(jsonb_build_array(pg_temp.leg(324, ''spread'', ''home''), pg_temp.leg(324, ''total'', ''over'')), 5)') like '%one pick per game%', 'two legs from one game');
select pg_temp.check(pg_temp.err('pg_temp.bet(jsonb_build_array(pg_temp.leg(324, ''spread'', ''home'') || ''{"market": "moon"}''), 5)') like '%no such bet%', 'a made-up market');
select pg_temp.check(not (pg_temp.bet(jsonb_build_array(pg_temp.leg(324, 'spread', 'home') || '{"price": 5000}'), 5)->>'ok')::boolean, 'a made-up price');
select pg_temp.check(not (pg_temp.bet(jsonb_build_array(pg_temp.leg(324, 'spread', 'home') || '{"pick": "over"}'), 5)->>'ok')::boolean, 'a side that is not in that market');
select public.casino_apply(:L, 'test', 60000, null);
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(322,323,324,325,326,327), 25000)') like '%pays 1,000,000 at most%', 'the most a ticket can pay');
update public.casino_sports_cfg set max_open = 2 where id;
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), 5)') like '%2 open tickets is the limit%', 'too many open tickets');
update public.casino_sports_cfg set max_open = 100 where id;
-- a Vegas player has the room's 5,000 minimum here too, and no bonus on the way back
select public.casino_apply(:B, 'test', 150000, null);
do $$ begin perform public.casino_vip_sync('44444444-4444-4444-4444-444444444444'); end $$;
update public.casino_vip set status = 'vegas' where user_id = :B; update public.casino_wallets set room = 'vegas', broke_grants = 600 where user_id = :B;
select pg_temp.eq(public.casino_my_room(:B), 'vegas', 'B is in Vegas, and a Black Diamond');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(325), 4999, ''44444444-4444-4444-4444-444444444444'')') like '%Table minimum in Vegas%', 'the Vegas minimum');
create temp table v as select pg_temp.bal(:B) b, (pg_temp.bet(pg_temp.par(325), 11000, :B) #>> '{ticket,id}')::bigint tid;
select pg_temp.final(325, 30, 0); select public.casino_sports_settle(pg_temp.ko() + interval '5 hours');
select pg_temp.eq(pg_temp.bal(:B), (select b from v) + 10000, 'room and Diamond odds bonuses do not touch a sports bet');

-- ---------- money riding: the reload, VIP, the Lord, the house ----------
-- L, down to 0 with a live ticket, isn't broke
select public.casino_apply(:L, 'test', 500 - pg_temp.bal(), null);
create temp table w as select (pg_temp.bet(pg_temp.par(326), 500) #>> '{ticket,id}')::bigint tid;
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check((public.casino_status()->>'balance')::bigint = 0 and (public.casino_status()->>'riding')::bigint >= 500, 'at 0 with chips riding');
select pg_temp.check(public.casino_broke(public.casino_status()->>'phrase') @> '{"ok": false, "reason": "open_hand"}', 'no reload while a ticket is live');
reset role;
-- the other open tickets go first, so only this one decides
select pg_temp.final(321, 30, 0); select pg_temp.final(323, 0, 30); select pg_temp.final(326, 0, 30, pg_temp.ko() + interval '10 hours');
create temp table g0 as select broke_grants n from public.casino_wallets where user_id = :L;
update public.casino_wallets set balance = 0 where user_id = :L;
select public.casino_sports_settle(pg_temp.ko() + interval '11 hours');
select pg_temp.eq(public.casino_riding(:L), 0::bigint, 'nothing riding once they are settled');
update public.casino_wallets set balance = 0 where user_id = :L;
set role authenticated; select casino_test.as_user(:L);
select pg_temp.check(public.casino_broke(public.casino_status()->>'phrase') @> '{"ok": true, "balance": 1000}', 'now the reload pays');
reset role;
-- VIP: a big ticket never kicks anyone out; losing it does. A club member's 1,000 comes when the ticket dies, not before.
update public.casino_vip set club_at = now(), status = 'vegas' where user_id = :B; update public.casino_wallets set room = 'vegas' where user_id = :B;
select public.casino_apply(:B, 'test', 120000 - pg_temp.bal(:B), null);
update public.casino_sports_cfg set max_payout = 5000000 where id;
create temp table vb as select (pg_temp.bet(pg_temp.par(327), 120000, :B) #>> '{ticket,id}')::bigint tid;
select pg_temp.eq(row(pg_temp.bal(:B), public.casino_total(:B), (select status from public.casino_vip where user_id = :B))::text, '(0,120000,vegas)', 'all in on a ticket: still in Vegas, no reload');
select pg_temp.final(327, 0, 30); select public.casino_sports_settle(pg_temp.ko() + interval '5 hours');
select pg_temp.eq(row(pg_temp.bal(:B), (select status from public.casino_vip where user_id = :B), (select room from public.casino_wallets where user_id = :B))::text, '(1000,out,main)', 'it loses: out of Vegas, and the Players Club 1,000 lands');
-- the Lord keeps the crown while his chips are on a ticket, and loses it with them
select public.casino_apply(:B, 'test', 1500000, null);
select pg_temp.eq((select user_id from public.casino_lord where active), :B::uuid, 'B is the Lord');
select public.casino_apply(:L, 'test', 1000000, null);
update public.casino_sports_cfg set max_payout = 50000000 where id;
update public.casino_wallets set room = 'high' where user_id = :B;
create temp table lb as select (pg_temp.bet(pg_temp.par(328), 1400000, :B) #>> '{ticket,id}')::bigint tid;
select pg_temp.eq((select user_id from public.casino_lord where active), :B::uuid, 'still the Lord with 1,400,000 riding');
create temp table h0 as select (public.casino_house()->>'net')::bigint n;
select pg_temp.final(328, 0, 30); select public.casino_sports_settle(pg_temp.ko() + interval '5 hours');
select pg_temp.eq((select user_id from public.casino_lord where active), :L::uuid, 'the ticket loses, the crown moves');
select pg_temp.eq((public.casino_house()->>'net')::bigint - (select n from h0), 1400000::bigint, 'the house books it when it loses, not when it is placed');

-- ---------- nobody else's business ----------
create temp table s as select (pg_temp.bet(pg_temp.par(329), 77) #>> '{ticket,id}')::bigint tid;
set role authenticated; select casino_test.as_user(:B);
select pg_temp.check(not (public.casino_sports_state()->'open' @> '[{"stake": 77}]'), 'B cannot see L''s ticket');
select pg_temp.check(pg_temp.err('(select count(*) from public.casino_sports_tickets)') like '%permission denied%', 'nor read the table');
select pg_temp.check(pg_temp.err('public.casino_sports_place(auth.uid(), ''[]'', 5, gen_random_uuid(), now())') like '%permission denied%', 'nor pick the clock');
select pg_temp.check(pg_temp.err('public.casino_sports_settle(now())') like '%permission denied%', 'nor settle');
select pg_temp.check(pg_temp.err('public.casino_sports_apply(''nfl'', current_date, ''{}'', now())') like '%permission denied%', 'nor post a score');
select casino_test.as_user(:L);
select pg_temp.check(public.casino_sports_state()->'open' @> '[{"stake": 77, "pays": 147, "legs": [{"market": "spread", "pick": "home", "line": -3, "price": -110}]}]', 'L sees it');
-- the public call, end to end
select pg_temp.check((public.casino_sports_bet('[{"game": 330, "market": "ml", "pick": "away", "line": null, "price": 150}]', 40, gen_random_uuid()) @> '{"ok": true, "ticket": {"pays": 100}}'), 'casino_sports_bet');
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
select pg_temp.check(pg_temp.err('public.casino_sports_state()') like '%league members only%', 'members only');
select pg_temp.check(pg_temp.err('public.casino_sports_bet(''[]'', 5, gen_random_uuid())') like '%league members only%', 'members only, betting too');
reset role;
set role anon; select casino_test.as_user(null);
select pg_temp.check(pg_temp.err('public.casino_sports_state()') like '%permission denied%', 'signed out: no');
reset role;
-- off again: no board, no bets, but open tickets settle
update public.casino_sports_cfg set enabled = false where id;
select pg_temp.final(329, 30, 0);
select pg_temp.eq(public.casino_sports_settle(pg_temp.ko() + interval '5 hours'), 1, 'switched off: open tickets still settle');
select pg_temp.eq((pg_temp.tk((select tid from s))).payout, 147::bigint, '77 at -110');
update public.casino_sports_cfg set enabled = true where id;

-- ---------- a called-off game that gets a new date can be bet again; old tickets stay refunded ----------
select pg_temp.board(jsonb_build_array(pg_temp.ev(305, ko => pg_temp.ko() + interval '3 days', odds => pg_temp.odds('-1', '-110', '-110', '45', '-110', '-110', '-120', '+100'))), pg_temp.ko() + interval '2 days');
select pg_temp.check((pg_temp.bet(pg_temp.par(305), 100, t => pg_temp.ko() + interval '2 days')->>'ok')::boolean, 'rescheduled: open again');

-- ---------- the reading list ----------
select pg_temp.eq((select count(*)::int from public.casino_sports_due(now())), 8, 'eight reads a minute at most');
select pg_temp.check((select count(*) from public.casino_sports_due(now()) where league = 'nfl') >= 0, 'due() runs');

-- ---------- two phones, one wallet: the same slip and an overdraft, for real ----------
select dblink_connect('c1', format('dbname=%s host=%s port=%s user=postgres', current_database(), current_setting('unix_socket_directories'), current_setting('port')));
select dblink_connect('c2', format('dbname=%s host=%s port=%s user=postgres', current_database(), current_setting('unix_socket_directories'), current_setting('port')));
update public.casino_wallets set balance = 100 where user_id = :L;
create temp table dbl as select pg_temp.leg(322, 'spread', 'home') l;
select dblink_exec('c1', 'begin');
select pg_temp.check((select r::jsonb->>'ok' from dblink('c1', format('select public.casino_sports_place(%L, jsonb_build_array(%L::jsonb), 100, %L)::text', :L, (select l from dbl), 'aaaaaaaa-0000-0000-0000-000000000001')) x(r text)) = 'true', 'phone one bets everything');
select dblink_send_query('c2', format('select public.casino_sports_place(%L, jsonb_build_array(%L::jsonb), 100, %L)::text', :L, (select l from dbl), 'aaaaaaaa-0000-0000-0000-000000000001'));
select pg_sleep(0.3);
select pg_temp.eq(dblink_is_busy('c2'), 1, 'phone two waits its turn');
select dblink_exec('c1', 'commit');
select pg_temp.check((select r::jsonb @> '{"ok": true, "already": true}' from dblink_get_result('c2') x(r text)), 'and gets the same ticket');
select pg_temp.eq(pg_temp.bal(), 0::bigint, 'one stake');

-- ---------- from the independent review (2026-12-23) ----------
-- 1. A board being written never blocks a bet, even in the opposite game order.
update public.casino_sports_cfg set max_payout = 1000000 where id;
select public.casino_apply(:L, 'test', 20000, null);
select * from dblink_get_result('c2') x(r text);   -- drain
select dblink_exec('c1', 'begin');
select * from dblink('c1', 'select id from public.casino_sports_games where id in (323, 324) order by id desc for no key update') x(id bigint);
select dblink_send_query('c2', format('select public.casino_sports_place(%L, %L::jsonb, 100, %L)::text', :L, pg_temp.par(322, 324), 'aaaaaaaa-0000-0000-0000-000000000002'));
select pg_sleep(0.4);
select pg_temp.eq(dblink_is_busy('c2'), 0, 'a bet goes through while the feed is writing that game');
select pg_temp.check((select r::jsonb->>'ok' from dblink_get_result('c2') x(r text)) = 'true', 'and it is placed');
select * from dblink_get_result('c2') x(r text);
select dblink_exec('c1', 'rollback');
select pg_temp.check(pg_get_functiondef('public.casino_sports_apply_board'::regproc) like '%for no key update%', 'casino_sports_apply takes the light lock');
-- 3. A result read once, then gone from the board: refunded after the window, not stuck.
select pg_temp.board(jsonb_build_array(pg_temp.ev(401, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150')), pg_temp.ev(402, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150'))), now());
insert into o values ('once1', (pg_temp.bet(pg_temp.par(401), 100) #>> '{ticket,id}')::bigint), ('once2', (pg_temp.bet(pg_temp.par(402), 100) #>> '{ticket,id}')::bigint);
select pg_temp.board(jsonb_build_array(pg_temp.ev(401, 'STATUS_POSTPONED'), pg_temp.ev(402, 'STATUS_FINAL', 30, 0)), pg_temp.ko() + interval '1 hour');
update public.casino_sports_feed set ok_at = pg_temp.ko() + interval '49 hours' where league = 'nfl';
select public.casino_sports_settle(pg_temp.ko() + interval '49 hours');
select pg_temp.eq((select array_agg((pg_temp.tk(tid)).status) from o where name like 'once%'), array['refunded', 'refunded'], 'read once and dropped: refunded');
-- 4. No sports bets while a bonus clock runs.
insert into public.casino_promo_offers (user_id, kind, mech, status, source, expires_at, wager_need, wager_until, params)
  values (:L, 'bounce_back', 'chips', 'used', 'promo', now() + interval '1 day', 20000, now() + interval '10 minutes', '{}');
select pg_temp.check(pg_temp.err('pg_temp.bet(pg_temp.par(324), 100)') like '%bonus at the tables first%', 'a bonus is played at the tables');
delete from public.casino_promo_offers where user_id = :L;
-- 6 and 7. Sports counts as playing; the board ranks with what's riding; the house card doesn't book open stakes.
delete from public.casino_ledger where user_id = :B; update public.casino_wallets set balance = 1000 where user_id = :B;
create temp table h1 as select (public.casino_house()->'by_game'->>'sportsbook')::bigint n;
create temp table lb0 as select x from jsonb_array_elements(public.casino_leaderboard()->'players') x where x->>'name' = 'Loser 2';
select pg_temp.check((pg_temp.bet(pg_temp.par(324), 900, :B)->>'ok')::boolean, 'B bets 900 of 1,000');
select pg_temp.eq((public.casino_house()->'by_game'->>'sportsbook')::bigint, (select n from h1), 'an open bet isn''t the house''s yet');
select pg_temp.eq((select row(x->>'balance', x->>'rank')::text from jsonb_array_elements(public.casino_leaderboard()->'players') x where x->>'name' = 'Loser 2'), (select row(x->>'balance', x->>'rank')::text from lb0), 'same spot on the board');
select pg_temp.check((select (x->>'plays_7d')::int = 1 and x->>'last_play' is not null from jsonb_array_elements(public.casino_promo_stats()) x where x->>'user_id' = :B), 'a sports bettor is an active player');
-- hardening: prices you could bet both sides of and always win; one game spelled two ways
select pg_temp.board(jsonb_build_array(pg_temp.ev(403, odds => pg_temp.odds('-3', '+120', '-110', '45', '+105', '+105', '+150', '+150')), pg_temp.ev(404, odds => pg_temp.odds('-3', '+100', '-110', '45', '-110', '+105', '+100', '+100'))), now());
select pg_temp.eq((select row(spread_home, total, ml_home)::text from public.casino_sports_games where id = 403), '(,,)', 'free money is not offered');
select pg_temp.eq((select row(spread_home, total, ml_home)::text from public.casino_sports_games where id = 404), '(-3,45,100)', 'fair prices are');
select pg_temp.check(pg_temp.err('pg_temp.bet(jsonb_build_array(pg_temp.leg(324, ''spread'', ''home''), pg_temp.leg(324, ''total'', ''over'') || ''{"game": "0324"}''), 5)') like '%one pick per game%', 'one game, spelled two ways');

-- ---------- the feed job, with a pretend web ----------
create schema if not exists extensions;
create or replace function extensions.http_set_curlopt(a text, b text) returns boolean language sql as $$ select true $$;
create temp table web (url text, at timestamptz default clock_timestamp());
create or replace function extensions.http_get(u text) returns table (status int, content text) language plpgsql as $$
begin insert into pg_temp.web values (u);
  if u like '%/nba/%' then return query select 500, 'oops'; elsif u like '%mens-college%' then return query select 200, '<html>'; 
  else return query select 200, jsonb_build_object('events', jsonb_build_array(pg_temp.ev(case when u like '%/nfl/%' then 501 else 502 end + 0, odds => pg_temp.odds('-3', '-110', '-110', '45', '-110', '-110', '-180', '+150'))))::text; end if; end $$;
delete from public.casino_sports_feed; update public.casino_sports_cfg set per_tick = 40 where id;
select pg_temp.check(public.casino_sports_feed_tick() > 0, 'a tick reads');
select pg_temp.check((select count(*) = count(distinct url) and bool_and(url ~ '^https://site\.api\.espn\.com/apis/site/v2/sports/(football|basketball)/[a-z-]+/scoreboard\?limit=400(&groups=\d+)?&dates=2\d{7}$') from web), 'one read per league and day');
select pg_temp.eq((select count(*)::int from public.casino_sports_games where id in (501, 502) and spread_home = -3), 2, 'and the games are in');
select pg_temp.check((select bool_and(case league when 'nba' then error = 'http 500' and ok_at is null when 'cbb' then error like '%json%' else error is null and ok_at is not null and events = 1 end) from public.casino_sports_feed), 'a bad answer is noted and stops nothing');
select pg_temp.eq((select count(*)::int from public.casino_sports_due(now()) where league in ('cfb', 'nfl')), 0, 'nothing is read again right away');
