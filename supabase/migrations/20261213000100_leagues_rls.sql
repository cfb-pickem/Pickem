-- Multi-league, part 2 of 6: row-level security per league.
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

-- ---------------------------------------------------------------------------------------------------------------
-- every league table (2026-12-12 follow-up: private leagues, per-league casino and playoffs)
-- ---------------------------------------------------------------------------------------------------------------
-- The league-scoped tables: every public table with a league_id column, except the league bookkeeping itself.
create or replace function public.league_tables()
returns setof text
language sql stable
set search_path = public
as $$
  select c.relname::text
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'league_id' and not a.attisdropped
     and c.relname not in ('leagues', 'league_members', 'league_invites')
   order by 1;
$$;

create or replace function public.leagues_save_policy(p_table text, p_policy text)
returns void
language sql security definer
set search_path = public
as $$
  insert into public.leagues_rollback_ddl (name, kind, ddl)
  select 'policy ' || p.tablename || '.' || p.policyname, 'policy',
         format('alter policy %I on public.%I', p.policyname, p.tablename)
         || coalesce(' using (' || p.qual || ')', '') || coalesce(' with check (' || p.with_check || ')', '')
    from pg_policies p
   where p.schemaname = 'public' and p.tablename = p_table and p.policyname = p_policy
  on conflict (name) do nothing;
$$;
revoke execute on function public.leagues_save_policy(text, text) from public, anon, authenticated;

-- reads: a row is visible only in a league you can read (a member's leagues; league 1 while it is public).
-- writes: only into the league the request is for (the x-league-id header, league 1 without one). With
-- is_commissioner() meaning "commissioner of this request's league" (part 1), this is what keeps a league's
-- commissioner powers inside that league.
do $$
declare t text;
begin
  for t in select * from public.league_tables() loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_league_read') then
      execute format('create policy %I on public.%I as restrictive for select to anon, authenticated
                        using (league_id = any (coalesce((select public.readable_league_ids()), ''{}'')))', t || '_league_read', t);
    end if;
    execute format('create policy %I on public.%I as restrictive for insert to anon, authenticated
                      with check (league_id = (select public.request_league()))', t || '_league_ins', t);
    execute format('create policy %I on public.%I as restrictive for update to anon, authenticated
                      using (league_id = (select public.request_league())) with check (league_id = (select public.request_league()))',
                   t || '_league_upd', t);
    execute format('create policy %I on public.%I as restrictive for delete to anon, authenticated
                      using (league_id = (select public.request_league()))', t || '_league_del', t);
  end loop;
end $$;

-- picks: the reveal is per league (a league's own reveal_overrides), and the commissioner's early look at picks is
-- league 1's only. In every other league nobody, the commissioner included, sees a member's pick before kickoff.
create or replace function public.picks_revealed_for_game(p_game_id bigint, p_league_id bigint)
returns boolean
language sql stable security definer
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
                     and r.league_id = p_league_id
                )
         end
    from public.all_games g
   where g."GameId" = p_game_id;
$$;
grant execute on function public.picks_revealed_for_game(bigint, bigint) to anon, authenticated;

-- the one-argument version (Picky and older callers): the request's league
select public.leagues_save_fn('public.picks_revealed_for_game(bigint)');
create or replace function public.picks_revealed_for_game(p_game_id bigint)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.picks_revealed_for_game(p_game_id, public.request_league());
$$;

select public.leagues_save_policy('picks', 'picks_hidden_until_lock');
alter policy picks_hidden_until_lock on public.picks
  using (((select public.is_commissioner()) and league_id = 1)
         or public.owns_team(team_id) or public.picks_revealed_for_game(game_id, league_id));

-- claiming / creating your own team is league 1's flow: "you have no team yet" means no team in that league
create or replace function public.has_team_in_league(p_league_id bigint)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.teams t where t.user_id = auth.uid() and t.league_id = p_league_id);
$$;
grant execute on function public.has_team_in_league(bigint) to authenticated;

select public.leagues_save_policy('teams', 'teams_create_own');
alter policy teams_create_own on public.teams
  with check (user_id = auth.uid() and not public.has_team_in_league(league_id));

-- blackjack_bankrolls runs as its owner (no RLS): it lists only teams in leagues the caller can read
insert into public.leagues_rollback_ddl (name, kind, ddl)
values ('view blackjack_bankrolls', 'view',
        'create or replace view public.blackjack_bankrolls as ' || pg_get_viewdef('public.blackjack_bankrolls'::regclass))
on conflict (name) do nothing;
create or replace view public.blackjack_bankrolls as
 SELECT t.team_id,
    s.cfb_season,
    (1000 + (COALESCE(sum(h.payout), (0)::bigint))::integer) AS chips,
    (count(h.id) FILTER (WHERE (h.settled_at IS NOT NULL)))::integer AS hands_played,
    ((1000 + COALESCE(sum(h.payout), (0)::bigint)) <= 0) AS busted
   FROM ((teams t
     CROSS JOIN ( SELECT DISTINCT blackjack_weeks.cfb_season
           FROM blackjack_weeks) s)
     LEFT JOIN blackjack_hands h ON (((h.team_id = t.team_id) AND (h.cfb_season = s.cfb_season) AND (h.settled_at IS NOT NULL))))
  WHERE t.league_id = any (coalesce(public.readable_league_ids(), '{}'))
  GROUP BY t.team_id, s.cfb_season;
