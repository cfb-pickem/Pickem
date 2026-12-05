-- pick_progress(): how far along each team is with its picks, as counts only (audit 2026-12-04, item 5 / P1).
--
-- submission_status() answers "has this team made ANY pick this week?", so one saved pick out of four showed
-- "Made Picks" on the leaderboard, and in the playoffs every seed but you read "Not Yet" (the board can only
-- see your own picks before kickoff). This returns per team:
--   picked            how many of the in-scope games it has a pick on (a side, or "let the slots decide")
--   total             how many games are in scope
--   first_missing_at  kickoff (CT) of its earliest in-scope game it hasn't picked yet, null if none
-- Scope:
--   p_week 0-15  that week's pool games (picked, not tiebreakers), started or not
--   p_week null  the playoffs: every playoff game (week > 15) that hasn't kicked off yet - the ones still
--                pickable, since each locks at its own kickoff
-- Never a pick value, never which side: the same kind of fact the public Weekly Submissions panel already
-- shows, at the resolution of a count. SECURITY DEFINER for that reason (picks RLS hides others' rows).
-- Non-destructive: one new function, granted like submission_status.

create or replace function public.pick_progress(p_season integer, p_week integer default null)
returns table(team_id bigint, team_name text, picked integer, total integer, first_missing_at timestamp)
language sql
stable
security definer
set search_path = public
as $$
  with scope as (
    select g."GameId" gid, (g."Start (CT)")::timestamp kick
      from public.all_games g
     where g.cfb_season = p_season
       and coalesce(g.picked, false)
       and not coalesce(g.tiebreaker, false)
       and case when p_week is null
                then g.week > 15
                     and g."Start (CT)" is not null
                     and (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
                else g.week = p_week end
  )
  select t.team_id,
         t.team_name,
         count(p.game_id)::int as picked,
         (select count(*) from scope)::int as total,
         min(s.kick) filter (where p.game_id is null) as first_missing_at
    from public.teams t
    cross join scope s
    left join public.picks p
      on p.team_id = t.team_id and p.game_id = s.gid
     and (p.by_slots or (p.pick is not null and btrim(p.pick) <> ''))
   group by t.team_id, t.team_name
  union all
  -- no games in scope: every team at 0 of 0
  select t.team_id, t.team_name, 0, 0, null::timestamp
    from public.teams t
   where not exists (select 1 from scope)
   order by 2;
$$;

grant execute on function public.pick_progress(integer, integer) to anon, authenticated;
