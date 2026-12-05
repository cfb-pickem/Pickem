-- Other members' picks (and Picky's) stay hidden until the SITE reveals them.
--
-- Audit 2026-12-04, item 1 (Charlie: "1 fix"). Week 14 locked in the database
-- at 5:00 PM Friday (Jacksonville State-Liberty, a tiebreaker, kicked first),
-- but the leaderboard reveals a regular week's pool picks at the first POOL
-- game's kickoff (TTU-Utah, 7:00 PM). picks_hidden_until_lock opened every pool
-- pick at the DB lock, so for those two hours anyone with the public anon key
-- could read them from /rest/v1/picks, and picky_player() (same gate) let the
-- picks page paint "Picky took X" early. The 7 PM wait was browser-only.
--
-- NOW: reads go through picks_revealed_for_game(), the database twin of the
-- leaderboard's reveal (index.html: showPicks = isWeekLocked(pool games) ||
-- commissionerRevealActive):
--   * regular pool game: never before the DB lock (picks_open_for_game), then
--     at the first kickoff of a picked, non-tiebreaker game in that week, or
--     earlier once a commissioner reveal_overrides row for the week has passed
--     (20261204233000, "reveal now");
--   * regular-season tiebreaker and playoff game: its own kickoff, which is
--     already its lock (20261201120000). Unchanged.
--   * unknown week or kickoff: hidden, as before.
--
-- WHAT DOES NOT CHANGE: writes. picks_deadline_insert/_update/_delete still use
-- picks_open_for_game, so the week still locks at its first kickoff of ANY
-- picked or tiebreaker game. Owners always see their own picks; the
-- commissioner stays exempt. resolve_slot_picks still spins at the lock.
--
-- Non-destructive: one new function, ALTER POLICY on picks_hidden_until_lock
-- (same name, same roles, stricter USING), CREATE OR REPLACE of picky_player
-- (same signature and grants, only the reveal predicate changes).
-- Rollback SQL is in reports/audit-20261204.md, "Fixes shipped 2026-12-04".
-- Test: tools/reveal-gate/run.sh (throwaway local Postgres).

create or replace function public.picks_revealed_for_game(p_game_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
           when g.week is null or g."Start (CT)" is null then false   -- unknown: hidden
           -- playoffs and tiebreakers reveal at their own kickoff, which is their lock
           when g.week > 15 or coalesce(g.tiebreaker, false) then
             not public.picks_open_for_game(g."GameId")
           -- a regular pick never shows while it can still change
           when public.picks_open_for_game(g."GameId") then false
           else exists (
                  select 1
                    from public.all_games x
                   where x.cfb_season = g.cfb_season
                     and x.week = g.week
                     and coalesce(x.picked, false)
                     and not coalesce(x.tiebreaker, false)
                     and x."Start (CT)" is not null
                     and (x."Start (CT)")::timestamp <= (now() at time zone 'America/Chicago')
                )
             or exists (
                  select 1
                    from public.reveal_overrides r
                   where r.cfb_season = g.cfb_season
                     and r.week = g.week
                     and r.reveal_at <= now()
                )
         end
    from public.all_games g
   where g."GameId" = p_game_id;
$$;

comment on function public.picks_revealed_for_game(bigint) is
  'True once other members may see picks on this game: the site''s reveal (first pool kickoff of the week or a passed reveal_overrides row, never before the DB lock); tiebreakers and playoffs at their own kickoff. Reads only; writes use picks_open_for_game.';

grant execute on function public.picks_revealed_for_game(bigint) to anon, authenticated;

alter policy picks_hidden_until_lock on public.picks
  using (public.is_commissioner() or public.owns_team(team_id) or public.picks_revealed_for_game(game_id));

comment on policy picks_hidden_until_lock on public.picks is
  'Others'' picks hidden until the site reveals them (picks_revealed_for_game, 20261205020000). Name kept from when this was the DB lock.';

create or replace function public.picky_player(p_season integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'team_id', t.team_id,
    'team_name', t.team_name,
    'picks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'game_id', p.game_id,
               'week', g.week,
               'pick', p.pick,
               'away', g."Away",
               'home', g."Home",
               'line', g.line,
               'status', g."Status",
               'winner', g.winner,
               'tiebreaker', coalesce(g.tiebreaker, false),
               'start', g."Start (CT)",
               'method', b.method,
               'reason', b.reason,
               'blurb', b.blurb
             ) order by g."Start (CT)", p.game_id)
        from public.picks p
        join public.all_games g on g."GameId" = p.game_id
        left join public.picky_pick_blurbs b on b.team_id = p.team_id and b.game_id = p.game_id
       where p.team_id = t.team_id
         and g.cfb_season = p_season
         and (public.is_commissioner() or public.picks_revealed_for_game(p.game_id))
    ), '[]'::jsonb)
  )
  from public.teams t
  where t.is_exhibition
  order by t.team_id
  limit 1;
$$;

grant execute on function public.picky_player(integer) to anon, authenticated;
