-- Multi-league, part 4 of 6: the progress / submissions functions answer for the request's league.
--
-- These read "every team" and were written when there was one league. They now mean the league the request is
-- for (current_league(): the x-league-id header, league 1 without one, members only), so the site and Picky get
-- each league's own list from the same call. With no header, or only league 1 in the tables (today), every one
-- returns exactly what it did. Everything else that reads league tables is scoped in part 5.
-- New bodies for existing functions (create or replace), same signatures: nothing dropped; the old bodies are
-- saved for tools/leagues/rollback.sql.

select public.leagues_save_fn('public.pick_progress(integer,integer)');
select public.leagues_save_fn('public.submission_status(integer,integer)');
select public.leagues_save_fn('public.playoff_pick_blocked(bigint,bigint)');

-- pick_progress (20261205050000) = league_pick_progress for the request's league
create or replace function public.pick_progress(p_season integer, p_week integer default null)
returns table(team_id bigint, team_name text, picked integer, total integer, first_missing_at timestamp)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.league_pick_progress(public.current_league(), p_season, p_week);
$$;

-- submission_status (20260911120000) = league_submission_status for the request's league
create or replace function public.submission_status(p_season int, p_week int)
returns table(team_id bigint, team_name text, submitted boolean)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.league_submission_status(public.current_league(), p_season, p_week);
$$;

-- playoff_pick_blocked (20261116140000): the seeds that count are the ones in the picking team's own league, so a
-- league without playoffs isn't locked out of bowl-season picks by league 1's field
create or replace function public.playoff_pick_blocked(p_team_id bigint, p_game_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.all_games g
     where g."GameId" = p_game_id
       and g.week > 15
       and exists (select 1 from public.playoffs po
                    where po.season = g.cfb_season and po.league_id = public.team_league(p_team_id))
       and not exists (select 1 from public.playoffs po
                        where po.season = g.cfb_season and po.team_id = p_team_id)
  );
$$;
