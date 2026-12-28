-- The Sportsbook breaks, and mends itself (20261224100000_casino_sports_fresh.sql). Run: tools/casino/run.sh sportsbook_heal
-- A pretend web and a pretend pg_cron; every failure here is one the real feed could have. Money is checked at the end
-- of each: what left the wallet and what came back, to the Buck.
create extension if not exists dblink;
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
create or replace function pg_temp.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL: % (got %, want %)', what, got, want; end if; end $$;
\set L '''11111111-1111-1111-1111-111111111111'''
create or replace function pg_temp.bal() returns bigint language sql as $$ select balance from public.casino_wallets where user_id = '11111111-1111-1111-1111-111111111111' $$;

-- the pretend web: one row per scoreboard page, or per single game
create schema if not exists extensions;
create table public.web (page text primary key, status int not null default 200, body text);
create table public.asked (url text, at timestamptz default clock_timestamp());
create or replace function extensions.http_set_curlopt(a text, b text) returns boolean language sql as $$ select true $$;
create or replace function extensions.http_get(u text) returns table (status int, content text) language plpgsql as $$
declare w public.web;
begin
  insert into public.asked values (u);
  select * into w from public.web where u like page order by length(page) desc limit 1;
  if w.status = 0 then raise exception 'Operation timed out after 6000 milliseconds'; end if;
  return query select coalesce(w.status, 200), coalesce(w.body, '{"events": []}');
end $$;
create or replace function pg_temp.ev(id bigint, ko timestamptz, st text default 'STATUS_SCHEDULED', hs int default 0, a_s int default 0, line boolean default true, k text default 'pointSpread') returns jsonb language sql as $$
  select jsonb_build_object('id', id::text, 'date', to_char(ko at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'status', jsonb_build_object('type', jsonb_build_object('name', st, 'completed', st like 'STATUS_FINAL%', 'state', case when st = 'STATUS_SCHEDULED' then 'pre' when st = 'STATUS_IN_PROGRESS' then 'in' else 'post' end)),
    'competitions', jsonb_build_array(jsonb_build_object('timeValid', true, 'status', jsonb_build_object('type', jsonb_build_object('shortDetail', '3:21 - 3rd')),
      'competitors', jsonb_build_array(
        jsonb_build_object('homeAway', 'home', 'score', hs::text, 'team', jsonb_build_object('id', 'h' || id, 'abbreviation', 'H', 'shortDisplayName', 'Home ' || id)),
        jsonb_build_object('homeAway', 'away', 'score', a_s::text, 'team', jsonb_build_object('id', 'a' || id, 'abbreviation', 'A', 'shortDisplayName', 'Away ' || id))),
      'odds', case when line then jsonb_build_array(jsonb_build_object(k, '{"home": {"close": {"line": "-3.5", "odds": "-110"}}, "away": {"close": {"line": "+3.5", "odds": "-110"}}}'::jsonb)) end))) $$;
create or replace function pg_temp.day(t timestamptz) returns date language sql as $$ select (t at time zone 'America/New_York')::date $$;
create or replace function pg_temp.serve(lg text, d date, evs jsonb, st int default 200) returns void language sql as $$
  insert into public.web values ('%/' || case lg when 'nfl' then 'football/nfl' when 'nba' then 'basketball/nba' when 'cfb' then 'football/college-football' else 'basketball/mens-college-basketball' end
    || '/scoreboard?%dates=' || to_char(d, 'YYYYMMDD'), st, jsonb_build_object('events', evs)::text)
  on conflict (page) do update set status = excluded.status, body = excluded.body $$;
-- "n minutes pass": the last reads and beats are that much older
create or replace function pg_temp.pass(m int) returns void language plpgsql as $$
begin
  update public.casino_sports_feed set fetched_at = fetched_at - make_interval(mins => m), ok_at = ok_at - make_interval(mins => m);
  update public.casino_sports_games set read_at = read_at - make_interval(mins => m), lines_at = lines_at - make_interval(mins => m), result_since = result_since - make_interval(mins => m), chased_at = chased_at - make_interval(mins => m);
  update public.casino_sports_beat set at = at - make_interval(mins => m);
end $$;
create or replace function pg_temp.bet(g bigint, stake bigint) returns bigint language plpgsql as $$
declare r jsonb;
begin
  r := public.casino_sports_place('11111111-1111-1111-1111-111111111111', jsonb_build_array(jsonb_build_object('game', g, 'market', 'spread', 'pick', 'home', 'line', -3.5, 'price', -110)), stake, gen_random_uuid());
  if not (r->>'ok')::boolean then raise exception 'bet refused: %', r; end if;
  return (r #>> '{ticket,id}')::bigint;
end $$;
create or replace function pg_temp.st(t bigint) returns text language sql as $$ select status || ' ' || payout from public.casino_sports_tickets where id = t $$;
create or replace function pg_temp.feed(lg text, d date) returns public.casino_sports_feed language sql as $$ select f from public.casino_sports_feed f where league = lg and day = d $$;
create temp table v (k text primary key, id bigint, t timestamptz);

set role authenticated; select casino_test.as_user(:L); select public.casino_enter(); reset role;
update public.casino_sports_cfg set enabled = true, per_tick = 40 where id;
-- a day of three NFL games in two days' time, three NBA games the same day
insert into v values ('ko', null, date_trunc('hour', now()) + interval '2 days');
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t), pg_temp.ev(2, t), pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.serve('nba', pg_temp.day(t), jsonb_build_array(pg_temp.ev(11, t), pg_temp.ev(12, t), pg_temp.ev(13, t))) from v where k = 'ko';
select pg_temp.eq(public.casino_sports_feed_tick(), 6, 'a normal tick reads both boards');
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where public.casino_sports_open(g, now())), 6, 'NBA games two days out are on the board');

-- ---------- 1. ESPN errors: back off, ask the other host, keep the last good lines, hide them when old ----------
update public.web set status = 500 where page like '%/nfl/%';
do $$ declare w int; i int := 0; d date := pg_temp.day((select t from v where k = 'ko')); begin
  perform pg_temp.pass(16);
  foreach w in array array[1, 2, 4, 8, 15, 15] loop
    perform public.casino_sports_feed_tick(); i := i + 1;
    perform pg_temp.eq((pg_temp.feed('nfl', d)).fails, i, 'fails in a row');
    perform pg_temp.check(not exists (select 1 from public.casino_sports_due(now() + make_interval(mins => w, secs => -20)) where league = 'nfl' and day = d), 'not before ' || w || ' minutes');
    perform pg_temp.check(exists (select 1 from public.casino_sports_due(now() + make_interval(mins => w)) where league = 'nfl' and day = d), 'again after ' || w || ' minutes');
    perform pg_temp.pass(w);
  end loop;
end $$;
select pg_temp.check((select count(*) filter (where url like '%site.web.api.espn.com%/nfl/%') = 3 and count(*) filter (where url like '%//site.api.espn.com%/nfl/%dates=' || to_char(pg_temp.day(t), 'YYYYMMDD')) = 4 from public.asked, v where k = 'ko'), 'every other retry asks the second host');
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and spread_home = -3.5), 3, 'the last good lines are kept');
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now())), 0, 'but an hour old they are off the board');
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nba' and public.casino_sports_open(g, now())), 3, 'the other league never noticed');
-- only the second host works: that's enough
update public.web set status = 200 where page like '%/nfl/%';
insert into public.web select 'https://site.api.espn.com/%/nfl/%', 0, null; update public.web set page = replace(page, '%/football', 'https://site.web.api.espn.com/%/football') where page like '%football/nfl/scoreboard%';
select pg_temp.pass(15); select public.casino_sports_feed_tick(); select pg_temp.pass(15); select public.casino_sports_feed_tick();
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now())), 3, 'back by itself through the second host');
delete from public.web where status = 0; update public.web set page = replace(page, 'https://site.web.api.espn.com/%/football', '%/football') where page like '%football/nfl%';

-- ---------- 2. ESPN changes the page ----------
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((pg_temp.feed('nfl', pg_temp.day(t))).fails, 0, 'healthy again') from v where k = 'ko';
-- the odds move to another field: every line gone at once
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t, k => 'spreadLine'), pg_temp.ev(2, t, k => 'spreadLine'), pg_temp.ev(3, t, k => 'spreadLine'))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((pg_temp.feed('nfl', pg_temp.day(t))).error, 'every line vanished at once', 'noticed') from v where k = 'ko';
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now()) and lines_at < now() - interval '15 minutes'), 3, 'the good lines stay, with their real age');
do $$ begin for i in 1..5 loop perform pg_temp.pass(15); perform public.casino_sports_feed_tick(); end loop; end $$;
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now())), 0, 'and run out like any old line');
-- the sportsbook behind ESPN takes the whole day down (12-27: every NFL game of the next week said OFF during the Sunday games).
-- The page is fine: no error, the lines are hidden at once (never put back), and they return by themselves
create or replace function pg_temp.off(e jsonb, sp text default '{"home": {"close": {"line": "-3.5", "odds": "OFF"}}, "away": {"close": {"line": "+3.5", "odds": "OFF"}}}', k text default 'pointSpread') returns jsonb language sql as $$
  select jsonb_set(e, '{competitions,0,odds}', jsonb_build_array(jsonb_build_object(k, sp::jsonb, 'moneyline', '{"home": {"close": {"odds": "OFF"}}, "away": {"close": {"odds": "OFF"}}}'::jsonb))) $$;
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t), pg_temp.ev(2, t), pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now()) and spread_home is not null), 3, 'three lines before the book pulls them');
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.off(pg_temp.ev(1, t)), pg_temp.off(pg_temp.ev(2, t)),
  pg_temp.off(pg_temp.ev(3, t), '{"home": {"close": {"line": "-3.5", "odds": "OFF"}}, "away": {"close": {"line": "+3.5", "odds": "-114"}}}'))) from v where k = 'ko';
do $$ begin for i in 1..11 loop perform pg_temp.pass(16); perform public.casino_sports_feed_tick(); end loop; end $$;
select pg_temp.eq(coalesce(f.error, 'ok') || ' ' || f.fails || ' ' || f.lined, 'ok 0 0', 'a day the book took down is a good read') from v, lateral pg_temp.feed('nfl', pg_temp.day(t)) f where k = 'ko';
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and (spread_home is not null or total is not null or ml_home is not null)), 0, 'and not one pulled line stays');
select pg_temp.eq(public.casino_sports_health()->'problems', '[]'::jsonb, 'nothing to tell anybody, the games are days away');
select pg_temp.check(public.casino_sports_health(t - interval '3 hours')->>'problems' like '%NFL: 3 games in the next 4 hours and no lines%', 'still no lines close to the start: that is a problem') from v where k = 'ko';
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t), pg_temp.ev(2, t), pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((select count(*)::int from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now()) and spread_home = -3.5), 3, 'the book posts again: back by themselves');
-- the spread moves to another field while the moneyline says OFF: that is still a changed page
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.off(pg_temp.ev(1, t), k => 'spreadLine'), pg_temp.off(pg_temp.ev(2, t), k => 'spreadLine'), pg_temp.off(pg_temp.ev(3, t), k => 'spreadLine'))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((pg_temp.feed('nfl', pg_temp.day(t))).error, 'every line vanished at once', 'an OFF on another market explains nothing') from v where k = 'ko';
-- one pulled line is news, not a broken page
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t, line => false), pg_temp.ev(2, t), pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((select array_agg(id order by id) from public.casino_sports_games g where league = 'nfl' and public.casino_sports_open(g, now()) and spread_home is not null), array[2, 3]::bigint[], 'one line pulled: hidden at once, the rest stay');
-- the whole board answers empty, or in a shape with no games in it
select pg_temp.serve('nfl', pg_temp.day(t), '[]') from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq(f.error || ' ' || f.events, 'the whole board vanished 3', 'an empty answer where there were games') from v, lateral pg_temp.feed('nfl', pg_temp.day(t)) f where k = 'ko';
select pg_temp.serve('nfl', pg_temp.day(t), '[{"gameId": 1}, {"gameId": 2}, {"gameId": 3}]') from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((pg_temp.feed('nfl', pg_temp.day(t))).error, 'not one game could be read', 'games without ids') from v where k = 'ko';
-- one broken game between two good ones
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t), jsonb_set(pg_temp.ev(2, t), '{date}', '"tomorrow-ish"'), '{"id": "x"}', pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq(f.events || ' read, ' || f.bad || ' bad, ' || coalesce(f.error, 'ok'), '2 read, 2 bad, ok', 'one bad game stops nothing') from v, lateral pg_temp.feed('nfl', pg_temp.day(t)) f where k = 'ko';
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(1, t), pg_temp.ev(2, t), pg_temp.ev(3, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();

-- ---------- 3. bets on it all, then a stopped minute tick, a hung read, missing job rows ----------
select pg_temp.eq(pg_temp.bal(), 10000::bigint, 'nothing so far touched the wallet');
insert into v select 'win', pg_temp.bet(1, 1000); insert into v select 'lose', pg_temp.bet(2, 500); insert into v select 'moved', pg_temp.bet(3, 300); insert into v select 'off', pg_temp.bet(11, 200);
select pg_temp.eq(pg_temp.bal(), 8000::bigint, '2,000 on four tickets');
create schema if not exists cron;
create table cron.job (jobid bigserial, jobname text unique, schedule text, command text, active boolean default true);
create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create or replace function cron.alter_job(job_id bigint, active boolean) returns void language sql as $$ update cron.job j set active = $2 where j.jobid = $1 $$;
select pg_temp.eq(public.casino_sports_heal()->'did', '["put back the job casino-sports-settle", "put back the job casino-title", "put back the job casino-sports-feed"]'::jsonb, 'missing job rows are put back');
select pg_temp.eq((select count(*)::int from cron.job where not active), 3, 'inactive, the way the minute tick wants them');
select pg_temp.eq(public.casino_sports_heal()->'did', '[]'::jsonb, 'healthy: healing again does nothing');
-- the tick stops; the games move to now and get played
update public.casino_sports_games set start_at = now() - interval '3 hours', day = pg_temp.day(now() - interval '3 hours') where id in (1, 2, 11);
update public.casino_sports_legs set kickoff = now() - interval '3 hours' where game_id in (1, 2, 11);
select pg_temp.serve('nfl', pg_temp.day(now() - interval '3 hours'), jsonb_build_array(pg_temp.ev(1, now() - interval '3 hours', 'STATUS_IN_PROGRESS', 21, 10), pg_temp.ev(2, now() - interval '3 hours', 'STATUS_IN_PROGRESS', 7, 14)));
select pg_temp.serve('nba', pg_temp.day(now() - interval '3 hours'), jsonb_build_array(pg_temp.ev(11, now() - interval '3 hours', 'STATUS_POSTPONED')));
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(3, t))), pg_temp.serve('nba', pg_temp.day(t), jsonb_build_array(pg_temp.ev(12, t), pg_temp.ev(13, t))) from v where k = 'ko';
select pg_temp.pass(4);
select pg_temp.check(public.casino_sports_heal()->>'did' like '%read%games%', 'the minute tick is 4 minutes late: healing reads instead');
select pg_temp.eq((select home_score || '-' || away_score || ' ' || status from public.casino_sports_games where id = 1), '21-10 in', 'and the live score is in');
select pg_temp.pass(31);
select pg_temp.check((public.casino_sports_health()->>'problems') like '%minute job stopped 3_ minutes ago%', 'half an hour without the tick is something to say out loud');
select pg_temp.serve('nfl', pg_temp.day(now() - interval '3 hours'), jsonb_build_array(pg_temp.ev(1, now() - interval '3 hours', 'STATUS_FINAL', 24, 10), pg_temp.ev(2, now() - interval '3 hours', 'STATUS_FINAL', 7, 14)));
select public.casino_sports_heal();
select pg_temp.eq(pg_temp.st((select id from v where k = 'win')), 'open 0', 'a final read once pays nothing');
select public.casino_sports_heal(); select public.casino_sports_heal();
select pg_temp.eq(pg_temp.st((select id from v where k = 'win')), 'open 0', 'no matter how often healing runs');
select pg_temp.pass(4); select public.casino_sports_heal(); select public.casino_sports_heal();
select pg_temp.eq(pg_temp.st((select id from v where k = 'win')), 'won 1909', 'read twice, 4 minutes apart: 1,000 at -110 returns 1,909');
select pg_temp.eq(pg_temp.st((select id from v where k = 'lose')), 'lost 0', 'and the other one lost');
select pg_temp.eq(pg_temp.st((select id from v where k = 'off')), 'refunded 200', 'called off: stake back');
select pg_temp.eq(pg_temp.bal(), 8000::bigint + 1909 + 200, 'paid once, exactly');

-- a read that hangs holds the lock; five minutes on it is ended and the next one goes through
select dblink_connect('hung', format('dbname=%s host=%s port=%s user=postgres', current_database(), current_setting('unix_socket_directories'), current_setting('port')));
select dblink_exec('hung', 'begin'); select * from dblink('hung', $$select pg_try_advisory_xact_lock(hashtext('casino_sports_feed'))$$) x(ok boolean);
select pg_temp.pass(20);
select pg_temp.eq(public.casino_sports_feed_tick(), 0, 'a second read waits for nobody, it just steps aside');
select pg_temp.eq(public.casino_sports_heal()->'did', '[]'::jsonb, 'a lock held for a second is not a hung one');
-- (five minutes can''t pass in a test: the same function with the limit at 0)
do $$ begin execute replace(pg_get_functiondef('public.casino_sports_heal'::regproc), 'interval ''5 minutes''', 'interval ''0 minutes'''); end $$;
select pg_temp.check(public.casino_sports_heal()->>'did' like '%ended a hung read%read%', 'the hung session is ended and the read happens');
select pg_temp.check((select count(*) = 0 from pg_locks where locktype = 'advisory' and pid <> pg_backend_pid()
  and database = (select oid from pg_database where datname = current_database())), 'no lock left behind');

-- ---------- 4. a game that moved to another day ----------
delete from public.asked;
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(4, t), pg_temp.ev(5, t))) from v where k = 'ko';
insert into public.web select '%/scoreboard/3', 200, pg_temp.ev(3, t + interval '1 day')::text from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick(); select pg_temp.pass(16); select public.casino_sports_feed_tick();
select pg_temp.eq((select day from public.casino_sports_games where id = 3), pg_temp.day(t + interval '1 day'), 'gone from its day: asked for by id, found on the next') from v where k = 'ko';
select pg_temp.eq((select count(*)::int from public.asked where url like '%/scoreboard/3'), 1, 'asked once');
select pg_temp.eq(pg_temp.st((select id from v where k = 'moved')), 'open 0', 'the bet still stands');
select pg_temp.serve('nfl', pg_temp.day(now() - interval '2 hours'), jsonb_build_array(pg_temp.ev(3, now() - interval '2 hours', 'STATUS_FINAL', 20, 0)));
select pg_temp.serve('nfl', pg_temp.day(t + interval '1 day'), jsonb_build_array(pg_temp.ev(6, t), pg_temp.ev(7, t))) from v where k = 'ko';
update public.web set body = pg_temp.ev(3, now() - interval '2 hours', 'STATUS_FINAL', 20, 0)::text where page = '%/scoreboard/3';
update public.casino_sports_legs set kickoff = now() - interval '9 hours' where game_id = 3; update public.casino_sports_games set start_at = now() - interval '9 hours' where id = 3;
select pg_temp.pass(5);
select pg_temp.check((public.casino_sports_health()->>'problems') like '%1 bets waiting too long%', 'nine hours after kickoff it is overdue');
select public.casino_sports_heal(); select pg_temp.pass(12); select public.casino_sports_heal(); select pg_temp.pass(12); select public.casino_sports_heal();
select pg_temp.eq(pg_temp.st((select id from v where k = 'moved')), 'won 572', 'healing finds it again and it pays: 300 at -110 returns 572');
select pg_temp.eq(pg_temp.bal(), 8000::bigint + 1909 + 200 + 572, 'to the Buck');
select public.casino_sports_feed_tick();
select pg_temp.eq(public.casino_sports_health()->'overdue', '0'::jsonb, 'nothing overdue');

-- ---------- 5. one ticket that can't be paid doesn't hold up the next ----------
select pg_temp.serve('nfl', pg_temp.day(t), jsonb_build_array(pg_temp.ev(4, t), pg_temp.ev(5, t))) from v where k = 'ko';
select pg_temp.pass(16); select public.casino_sports_feed_tick();
insert into v select 'stuck', pg_temp.bet(4, 100); insert into v select 'fine', pg_temp.bet(5, 100);
create or replace function pg_temp.boom() returns trigger language plpgsql as $$ begin if new.id = (select id from v where k = 'stuck') and new.status <> 'open' then raise exception 'boom'; end if; return new; end $$;
create trigger boom before update on public.casino_sports_tickets for each row execute function pg_temp.boom();
select public.casino_sports_apply('nfl', pg_temp.day(t), jsonb_build_object('events', jsonb_build_array(pg_temp.ev(4, t, 'STATUS_FINAL', 30, 0), pg_temp.ev(5, t, 'STATUS_FINAL', 30, 0))), now() - m * interval '1 minute') from v, unnest(array[20, 15]) m where k = 'ko';
select public.casino_sports_settle(now() - interval '12 minutes');
select pg_temp.eq(pg_temp.st((select id from v where k = 'fine')), 'won 190', 'the good one is paid');
select pg_temp.check((public.casino_sports_health()->>'problems') like '%1 bets waiting too long%', 'the stuck one is reported');
drop trigger boom on public.casino_sports_tickets;
select public.casino_sports_heal();
select pg_temp.eq(pg_temp.st((select id from v where k = 'stuck')), 'won 190', 'and paid as soon as it can be');
select pg_temp.eq((select sum(delta)::bigint from public.casino_ledger where user_id = :L and game = 'sportsbook'), (-2200 + 1909 + 200 + 572 + 380)::bigint, 'the ledger adds up');
select pg_temp.eq((select count(*)::int from (select note->>'ticket', delta > 0 from public.casino_ledger where game = 'sportsbook' group by 1, 2 having count(*) > 1) x), 0, 'no ticket paid or charged twice');

-- ---------- 6. an empty league that should have games ----------
select public.casino_sports_feed_tick();
select pg_temp.eq(public.casino_sports_health()->'problems', '[]'::jsonb, 'all quiet');
select pg_temp.serve('nba', pg_temp.day(now() + interval '2 hours'), jsonb_build_array(pg_temp.ev(21, now() + interval '2 hours', line => false), pg_temp.ev(22, now() + interval '2 hours', line => false)));
select pg_temp.pass(31); select public.casino_sports_feed_tick();
select pg_temp.eq(public.casino_sports_health()->'problems', '["NBA: 2 games in the next 4 hours and no lines"]'::jsonb, 'games about to start and nothing on offer');
select pg_temp.serve('nba', pg_temp.day(now() + interval '2 hours'), jsonb_build_array(pg_temp.ev(21, now() + interval '2 hours'), pg_temp.ev(22, now() + interval '2 hours')));
select pg_temp.pass(3); select public.casino_sports_feed_tick();
select pg_temp.eq(public.casino_sports_health()->'problems', '[]'::jsonb, 'over when the lines come');
-- close to the start a line has to be fresh
select pg_temp.check(public.casino_sports_open(g, now() + interval '14 minutes') and not public.casino_sports_open(g, now() + interval '16 minutes'), 'within 3 hours of the start: 15 minutes old at most') from public.casino_sports_games g where id = 21;

-- games against small schools: ESPN gives those teams no conference and no odds, and no book prices them (12-28: ten in one morning, a text)
create or replace function pg_temp.conf(e jsonb, h text, a text) returns jsonb language sql as $$
  select jsonb_set(jsonb_set(e, '{competitions,0,competitors,0,team,conferenceId}', coalesce(to_jsonb(h), 'null')), '{competitions,0,competitors,1,team,conferenceId}', coalesce(to_jsonb(a), 'null')) $$;
create or replace function pg_temp.cbb(h text, a text, bad_odds boolean default false) returns jsonb language plpgsql as $$
declare t timestamptz := now() + interval '2 hours';
begin
  perform pg_temp.serve('cbb', pg_temp.day(t), (select jsonb_agg(pg_temp.conf(pg_temp.ev(40 + n, t, line => bad_odds, k => 'spreadLine'), h, a)) from generate_series(1, 12) n));
  perform pg_temp.pass(31); perform public.casino_sports_feed_tick();
  return public.casino_sports_health()->'problems';
end $$;
select pg_temp.eq(pg_temp.cbb('10', null), '[]'::jsonb, 'twelve small-school games without a line are nobody''s problem');
select pg_temp.eq(pg_temp.cbb('10', '2'), '["College basketball: 12 games in the next 4 hours and no lines"]'::jsonb, 'twelve real games without one are');
select pg_temp.eq(pg_temp.cbb(null, null), '["College basketball: 12 games in the next 4 hours and no lines"]'::jsonb, 'ESPN stops sending conferences: the alarm still works');
select pg_temp.eq(pg_temp.cbb('10', null, true), '["College basketball: 12 games in the next 4 hours and no lines"]'::jsonb, 'odds are there and we can''t read them: a problem, small school or not');
select pg_temp.serve('cbb', pg_temp.day(now() + interval '2 hours'), (select jsonb_agg(pg_temp.conf(pg_temp.ev(40 + n, now() + interval '2 hours', line => n > 4), '10', case when n > 4 then '2' end)) from generate_series(1, 12) n));
select pg_temp.pass(31); select public.casino_sports_feed_tick();
select pg_temp.eq(public.casino_sports_health()->'problems', '[]'::jsonb, 'the lines come: over');
select pg_temp.eq((select count(*) filter (where small) || ' small, ' || count(*) filter (where spread_home is not null) || ' with a line' from public.casino_sports_games where league = 'cbb'), '4 small, 8 with a line', 'and each game is what it is');

-- ---------- 7. only the service may heal ----------
select pg_temp.check(not has_function_privilege('authenticated', 'public.casino_sports_heal()', 'execute') and not has_function_privilege('anon', 'public.casino_sports_heal()', 'execute')
  and not has_function_privilege('authenticated', 'public.casino_sports_read(int, int, int)', 'execute') and has_function_privilege('service_role', 'public.casino_sports_heal()', 'execute'), 'players can''t touch it');
