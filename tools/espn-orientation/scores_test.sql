-- Neutral-site SCORE orientation (20261205040000). UCLA @ Indiana, Big Ten title game at
-- Lucas Oil: our row (CFBD) is Away UCLA, Home Indiana, Indiana -13.5. Indiana wins 31-17
-- and covers, so the winner must be Indiana. ESPN listed UCLA as home until Tue 12-01; had
-- that held through the final, HomePts/AwayPts would swap and the game would grade for UCLA.
-- Run with -v swapped, agrees, live_ids bound to the fixture JSON.

\set ON_ERROR_STOP 1
set client_min_messages = notice;
create temp table checks (name text, ok boolean, got text);

create or replace function pg_temp.fresh(p_home_espn_id int, p_home text default 'Indiana', p_away text default 'UCLA')
returns void language sql as $$
  delete from all_games where "GameId" = 401869534;
  insert into all_games ("GameId","Start (CT)","Away","Home",line,picked,"Status",home_espn_id)
  values (401869534, '2026-12-05 19:00', p_away, p_home, -13.5, true, 'scheduled', p_home_espn_id);
$$;

-- 1. ESPN swapped, final, our home_espn_id known (sync_espn_lines set it: Indiana = 84)
select pg_temp.fresh(84);
select public.apply_espn_scoreboard(:'swapped'::jsonb);
insert into checks select '1 swapped + id: Indiana (home) 31', "HomePts" = 31, "HomePts"::text from all_games where "GameId" = 401869534;
insert into checks select '1 swapped + id: UCLA (away) 17', "AwayPts" = 17, "AwayPts"::text from all_games where "GameId" = 401869534;
insert into checks select '1 swapped + id: graded for Indiana', winner = 'Indiana', winner from all_games where "GameId" = 401869534;

-- 2. ESPN agrees with us: unchanged
select pg_temp.fresh(84);
select public.apply_espn_scoreboard(:'agrees'::jsonb);
insert into checks select '2 agrees: 31-17 Indiana, graded Indiana', "HomePts" = 31 and "AwayPts" = 17 and winner = 'Indiana',
  "HomePts" || '-' || "AwayPts" || ' ' || coalesce(winner, 'null') from all_games where "GameId" = 401869534;

-- 3. ESPN swapped, no home_espn_id yet: names decide (full scoreboard), and the id is saved
select pg_temp.fresh(null);
select public.apply_espn_scoreboard(:'swapped'::jsonb);
insert into checks select '3 swapped, names: 31-17 Indiana, graded Indiana', "HomePts" = 31 and "AwayPts" = 17 and winner = 'Indiana',
  "HomePts" || '-' || "AwayPts" || ' ' || coalesce(winner, 'null') from all_games where "GameId" = 401869534;
insert into checks select '3 swapped, names: home_espn_id saved as Indiana''s 84', home_espn_id = 84, home_espn_id::text from all_games where "GameId" = 401869534;

-- 4. ... so the 10-second edge pass (ids only, no names) right after agrees with it
update all_games set "Status" = 'in_progress', winner = null, "HomePts" = null, "AwayPts" = null where "GameId" = 401869534;
select public.apply_espn_scoreboard(:'live_ids'::jsonb);
insert into checks select '4 edge ids-only after 3: Indiana 24-10', "HomePts" = 24 and "AwayPts" = 10, "HomePts" || '-' || "AwayPts" from all_games where "GameId" = 401869534;
insert into checks select '4 edge ids-only: Indiana (our home) has the ball', possession = 'home', possession from all_games where "GameId" = 401869534;

-- 5. Edge pass with the id known from the start
select pg_temp.fresh(84);
select public.apply_espn_scoreboard(:'live_ids'::jsonb);
insert into checks select '5 edge ids-only + id: Indiana 24-10, ball home', "HomePts" = 24 and "AwayPts" = 10 and possession = 'home',
  "HomePts" || '-' || "AwayPts" || ' ' || coalesce(possession, 'null') from all_games where "GameId" = 401869534;

-- 6. Names that match neither ESPN team and no id: ESPN's slots, as before
select pg_temp.fresh(null, 'Team Y', 'Team X');
select public.apply_espn_scoreboard(:'swapped'::jsonb);
insert into checks select '6 unmatched: ESPN home score kept (17-31)', "HomePts" = 17 and "AwayPts" = 31 and home_espn_id is null,
  "HomePts" || '-' || "AwayPts" from all_games where "GameId" = 401869534;

-- 7. A stale/foreign id that is neither ESPN team: fall back to names
select pg_temp.fresh(99999);
select public.apply_espn_scoreboard(:'swapped'::jsonb);
insert into checks select '7 foreign id, names decide: 31-17 Indiana', "HomePts" = 31 and "AwayPts" = 17,
  "HomePts" || '-' || "AwayPts" from all_games where "GameId" = 401869534;

select case when ok then 'PASS ' else 'FAIL ' end || name || ' (got ' || coalesce(got, 'null') || ')' from checks;
select count(*) filter (where ok) || '/' || count(*) || ' passed' from checks;
