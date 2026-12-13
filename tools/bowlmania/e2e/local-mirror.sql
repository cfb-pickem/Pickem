-- Local Supabase stack only (tools/bowlmania/e2e/local-setup.sh): just enough of
-- production for the casino + Bowl Mania migrations and the page. Never run on prod.
create table if not exists public.teams (
  team_id bigint primary key, team_name text, user_id uuid,
  commissioner boolean default false, active boolean default true, is_exhibition boolean default false);
create table if not exists public.playoffs (
  season integer not null, team_id bigint not null, seed integer not null, source text,
  primary key (season, seed));
create table if not exists public.all_games ("GameId" bigint primary key, cfb_season integer,
  week integer, picked boolean, tiebreaker boolean, "Start (CT)" timestamp,
  "Away" text, "Home" text, "AwayPts" bigint, "HomePts" bigint, "Status" text, winner text, line numeric);
alter table public.teams enable row level security;
alter table public.playoffs enable row level security;
alter table public.all_games enable row level security;
do $$ begin
  create policy teams_read on public.teams for select using (true);
  create policy playoffs_read on public.playoffs for select using (true);
  create policy games_read on public.all_games for select using (true);
exception when duplicate_object then null; end $$;
create or replace function public.is_commissioner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams t where t.user_id = auth.uid() and t.commissioner is true); $$;
create or replace function public.owns_team(p_team_id bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams t where t.team_id = p_team_id and t.user_id = auth.uid()); $$;
-- ATS (20261213150000): the pool's line + lock/reveal migrations load too (local-setup.sh).
alter table public.all_games add column if not exists line_open numeric;
alter table public.all_games add column if not exists fpi_margin numeric;
alter table public.all_games add column if not exists fpi_win_prob numeric;
alter table public.all_games add column if not exists fpi_updated_at timestamptz;
create table if not exists public.picks (team_id bigint, game_id bigint, pick text);
alter table public.picks enable row level security;
do $$ begin
  create policy picks_hidden_until_lock on public.picks for select using (true);
exception when duplicate_object then null; end $$;
create table if not exists public.picky_pick_blurbs (team_id bigint, game_id bigint, method text, reason text, blurb text);
-- Someone holds a seed this season, so a member without one is 'eliminated'.
insert into public.teams (team_id, team_name) values (1, 'Seeded Champ') on conflict do nothing;
insert into public.playoffs values (2026, 1, 1, 'auto') on conflict do nothing;
