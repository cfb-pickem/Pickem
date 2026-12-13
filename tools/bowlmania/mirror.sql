-- tools/bowlmania/mirror.sql: what Bowl Mania needs on top of tools/casino/mirror.sql
-- (+ the casino migrations, for casino_standing and casino_wallets). Local only.
alter table public.all_games add column if not exists "Away" text;
alter table public.all_games add column if not exists "Home" text;
alter table public.all_games add column if not exists "AwayPts" bigint;
alter table public.all_games add column if not exists "HomePts" bigint;
alter table public.all_games add column if not exists "Status" text;

create or replace function public.is_commissioner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams t where t.user_id = auth.uid() and t.commissioner is true);
$$;
create or replace function public.owns_team(p_team_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams t where t.team_id = p_team_id and t.user_id = auth.uid());
$$;
grant execute on function public.is_commissioner() to anon, authenticated;
grant execute on function public.owns_team(bigint) to anon, authenticated;
-- Production types (the casino mirror keeps "Start (CT)" as text; prod is timestamp, AwayPts bigint).
alter table public.all_games alter column "Start (CT)" type timestamp using nullif("Start (CT)", '')::timestamp;

-- ATS (20261213150000): the pool's line + lock/reveal migrations load on top of this
-- (run.sh applies the real files), so they need these columns and stand-ins.
alter table public.all_games add column if not exists line numeric;
alter table public.all_games add column if not exists line_open numeric;
alter table public.all_games add column if not exists winner text;
alter table public.all_games add column if not exists fpi_margin numeric;
alter table public.all_games add column if not exists fpi_win_prob numeric;
alter table public.all_games add column if not exists fpi_updated_at timestamptz;
create schema if not exists extensions;
-- The pool's picks table, only so 20261205020000 can ALTER its policy and build picky_player.
create table if not exists public.picks (team_id bigint, game_id bigint, pick text);
alter table public.picks enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'picks' and policyname = 'picks_hidden_until_lock') then
    create policy picks_hidden_until_lock on public.picks for select using (true);
  end if;
end $$;
create table if not exists public.picky_pick_blurbs (team_id bigint, game_id bigint, method text, reason text, blurb text);
