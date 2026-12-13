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
