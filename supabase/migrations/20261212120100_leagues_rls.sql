-- Multi-league, part 2 of 4: row-level security per league.
--
-- Every policy here is AS RESTRICTIVE: Postgres ANDs it with the permissive policies already in place, so it can
-- only narrow what today's policies allow, never widen it. For league 1 each one is true for everyone who could
-- read or write the row before (league 1 is public_read, its members and commissioner come from teams.user_id),
-- so league 1 behaves exactly as it did.
--
-- What it adds for leagues 2+:
--   * reads: a members-only league's teams, picks, seeds and standings rows are invisible to non-members
--     (signed out, or members of some other league);
--   * picks: only the team's owner, or THAT league's commissioner, writes them. is_commissioner() still means "a
--     league-1 commissioner" everywhere, and these checks stop it reaching into another league's picks;
--   * teams: rows in a league without the legacy claim flow can't be created or claimed from the client
--     (create_league / join_league do that), so an unowned team in league B can't be grabbed by a stranger;
--   * slots picks and playoff seeds only in leagues with that feature on (league 1).

-- Per-query helpers: wrapped in (select ...) below they run once per statement (an InitPlan), not once per row, so
-- the season-long picks reads don't pay a lookup per pick.
create or replace function public.readable_league_ids()
returns bigint[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(l.id), '{}') from public.leagues l
   where l.public_read
      or exists (select 1 from public.league_members m where m.league_id = l.id and m.user_id = auth.uid())
      or exists (select 1 from public.teams t where t.league_id = l.id and t.user_id = auth.uid());
$$;

create or replace function public.commissioner_league_ids()
returns bigint[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(l.id), '{}') from public.leagues l
   where public.is_league_commissioner(l.id);
$$;

grant execute on function public.readable_league_ids(), public.commissioner_league_ids() to anon, authenticated;

-- teams ----------------------------------------------------------------------------------------------------------
create policy teams_league_read on public.teams as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));

create policy teams_league_insert on public.teams as restrictive for insert to anon, authenticated
  with check (public.league_feature(league_id, 'claim_teams'));

create policy teams_league_update on public.teams as restrictive for update to anon, authenticated
  using (public.league_feature(league_id, 'claim_teams') or public.owns_team(team_id)
         or public.is_league_commissioner(league_id))
  with check (public.league_feature(league_id, 'claim_teams') or user_id is null);

-- picks ----------------------------------------------------------------------------------------------------------
create policy picks_league_read on public.picks as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));

-- hidden picks: league 1's commissioner sees them before lock (picks_hidden_until_lock: is_commissioner() is a
-- league-1 commissioner). That power stays in league 1: in any other league a pick is hidden from everyone but its
-- owner until it locks, the commissioner included (they fix picks with league_set_pick, part 3)
create policy picks_league_hidden on public.picks as restrictive for select to anon, authenticated
  using (not (select public.is_commissioner())
         or league_id = any (coalesce((select public.commissioner_league_ids()), '{}'))
         or public.owns_team(team_id) or public.picks_revealed_for_game(game_id));

create policy picks_league_insert on public.picks as restrictive for insert to anon, authenticated
  with check ((public.owns_team(team_id) or public.is_league_commissioner(league_id))
              and (not by_slots or public.league_feature(league_id, 'slots')));

create policy picks_league_update on public.picks as restrictive for update to anon, authenticated
  using (public.owns_team(team_id) or public.is_league_commissioner(league_id))
  with check ((public.owns_team(team_id) or public.is_league_commissioner(league_id))
              and (not by_slots or public.league_feature(league_id, 'slots')));

create policy picks_league_delete on public.picks as restrictive for delete to anon, authenticated
  using (public.owns_team(team_id) or public.is_league_commissioner(league_id));

-- playoffs -------------------------------------------------------------------------------------------------------
create policy playoffs_league_read on public.playoffs as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));

create policy playoffs_league_insert on public.playoffs as restrictive for insert to anon, authenticated
  with check (public.is_league_commissioner(league_id) and public.league_feature(league_id, 'playoffs'));

create policy playoffs_league_update on public.playoffs as restrictive for update to anon, authenticated
  using (public.is_league_commissioner(league_id))
  with check (public.is_league_commissioner(league_id) and public.league_feature(league_id, 'playoffs'));

create policy playoffs_league_delete on public.playoffs as restrictive for delete to anon, authenticated
  using (public.is_league_commissioner(league_id));

-- league-1 feature tables: readable where the league is ----------------------------------------------------------
create policy playoff_autopilot_league_read on public.playoff_autopilot as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));
create policy playoff_autopilot_log_league_read on public.playoff_autopilot_log as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));
create policy reveal_overrides_league_read on public.reveal_overrides as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));
create policy slots_jackpot_league_read on public.slots_jackpot as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));
create policy blackjack_hands_league_read on public.blackjack_hands as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));
create policy blackjack_weeks_league_read on public.blackjack_weeks as restrictive for select to anon, authenticated
  using (league_id = any (coalesce((select public.readable_league_ids()), '{}')));

-- the league tables themselves (writes only through the SECURITY DEFINER functions in part 3) ---------------------
create policy leagues_read on public.leagues for select to anon, authenticated
  using (public_read or public.is_league_member(id));

create policy league_members_read on public.league_members for select to authenticated
  using (user_id = auth.uid() or public.is_league_member(league_id));

create policy league_invites_read on public.league_invites for select to authenticated
  using (public.is_league_commissioner(league_id));
