-- Tiebreaker picks lock, and reveal, at their own game's kickoff.
--
-- Charlie (commissioner), 2026-12-01: "Tiebreaker picks should all be hidden
-- until the kickoff of that specific game. You should be able to edit
-- tiebreaker picks until the kickoff of that specific game as well."
--
-- Until now a regular-season tiebreaker (conference championships, Army-Navy,
-- anything flagged `tiebreaker` in weeks 0-15) followed the week gate: it
-- locked and revealed the moment the week's FIRST game kicked off. 2026 week 14
-- shows why that is wrong: Jacksonville State-Liberty kicks Friday 5:00 PM and
-- North Texas-UTSA Saturday 7:00 PM, so the UTSA pick froze, and every other
-- member's call on it went public, 26 hours before it started.
--
-- Tiebreakers now work like playoff games: each one stays editable and hidden
-- until its own scheduled start, then locks and reveals.
--
-- ONE FUNCTION, EVERY GATE. picks_open_for_game() is what the RLS policies on
-- picks already call, so this one change moves all of them together:
--   picks_deadline_insert / _update / _delete  writes refused after kickoff
--   picks_hidden_until_lock                    others' picks hidden before it
--   picky_player()                             Picky's own picks, same reveal
--   resolve_slot_picks()                       a slots pick spins at its lock
-- No policy is touched, and the commissioner stays exempt from all of it.
--
-- WHAT DOES NOT CHANGE:
--   * Regular (picked) games: the whole week still locks at the first kickoff
--     of any picked OR tiebreaker game in it, exactly as before. Only the
--     tiebreaker game's own pick gets its own clock.
--   * Playoffs (week > 15): per game, as before.
--   * Unknown week or kickoff: closed, as before.
--   * bj_week_open() / the blackjack table have their own week gate and do not
--     call this function; chips are untouched.
--
-- Non-destructive: create or replace of one function, same signature, same
-- grants.

create or replace function public.picks_open_for_game(p_game_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
           when g.week is null or g."Start (CT)" is null then false   -- unknown: closed
           when g.week > 15 then
             (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
           -- a regular-season tiebreaker: its own kickoff, like a playoff game
           when coalesce(g.tiebreaker, false) then
             (g."Start (CT)")::timestamp > (now() at time zone 'America/Chicago')
           else not exists (
             select 1
               from public.all_games x
              where x.cfb_season = g.cfb_season
                and x.week = g.week
                and (coalesce(x.picked,false) or coalesce(x.tiebreaker,false))
                and x."Start (CT)" is not null
                and (x."Start (CT)")::timestamp <= (now() at time zone 'America/Chicago')
           )
         end
    from public.all_games g
   where g."GameId" = p_game_id;
$$;

grant execute on function public.picks_open_for_game(bigint) to anon, authenticated;
