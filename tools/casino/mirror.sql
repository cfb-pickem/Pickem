-- tools/casino/mirror.sql: just enough of production for the casino migrations
-- to run on a throwaway local Postgres (tools/casino/run.sh). Never run on prod.
--
-- Supabase-isms reproduced: the anon/authenticated/service_role roles, auth.users,
-- auth.uid() reading the request's JWT sub, and the default privileges that hand
-- EXECUTE on every new public function (and ALL on every new table) to the API
-- roles. The last one is why the migrations must revoke their internals.

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create table if not exists public.teams (
  team_id bigint primary key, team_name text, user_id uuid,
  commissioner boolean default false, active boolean default true, is_exhibition boolean default false);
create table if not exists public.playoffs (
  season integer not null, team_id bigint not null, seed integer not null, source text,
  primary key (season, seed));
create table if not exists public.all_games ("GameId" bigint primary key, cfb_season integer,
  week integer, picked boolean, tiebreaker boolean, "Start (CT)" text);
-- The live score columns sync_espn_scores keeps current, and Bowl Mania's bowl list
-- (20261213050000_bowlmania.sql): the casino's bowl rooms read both.
alter table public.all_games add column if not exists "Status" text, add column if not exists "Away" text,
  add column if not exists "Home" text, add column if not exists "AwayPts" bigint, add column if not exists "HomePts" bigint,
  add column if not exists "Period" integer, add column if not exists "Clock" text,
  add column if not exists status_name text, add column if not exists possession text, add column if not exists is_red_zone boolean,
  add column if not exists home_espn_id integer, add column if not exists "SourceUpdatedAt" timestamptz;
-- What the playoff odds read (20261224150000_casino_playoff_odds.sql): lines, results, picks and the site's one reveal
-- rule, word for word (20261201120000 picks_open_for_game, 20261205020000 picks_revealed_for_game).
alter table public.all_games add column if not exists line numeric, add column if not exists winner text,
  add column if not exists line_live numeric, add column if not exists line_live_kind text, add column if not exists line_live_at timestamptz;
create table if not exists public.picks (team_id bigint, game_id bigint, week bigint, pick text, by_slots boolean, jackpot boolean,
  primary key (team_id, game_id));
create table if not exists public.playoff_autopilot (season integer primary key, army_navy_used boolean);
create table if not exists public.reveal_overrides (cfb_season integer, week integer, reveal_at timestamptz, primary key (cfb_season, week));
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
create table if not exists public.bowlmania_games (
  game_id bigint primary key, season integer not null, bowl text not null,
  kind text not null default 'bowl' check (kind in ('bowl', 'cfp')), start_ct timestamp,
  away text, home text, void boolean not null default false, updated_at timestamptz not null default now());

-- Cast:
--   L  = 1111... eliminated (team 1)        L2 = 4444... eliminated (team 4)
--   P  = 2222... playoff seed (team 2)      N  = 3333... signed up, no team
--   X  = 5555... owns only Picky's exhibition team (team 3)
--   C  = 6666... the commissioner, seeded in the playoffs (team 5): allowed in
insert into auth.users values
  ('11111111-1111-1111-1111-111111111111', 'loser@test'),
  ('22222222-2222-2222-2222-222222222222', 'playoff@test'),
  ('33333333-3333-3333-3333-333333333333', 'noteam@test'),
  ('44444444-4444-4444-4444-444444444444', 'loser2@test'),
  ('55555555-5555-5555-5555-555555555555', 'picky@test'),
  ('66666666-6666-6666-6666-666666666666', 'commish@test')
on conflict do nothing;
insert into public.teams (team_id, team_name, user_id, is_exhibition) values
  (1, 'Loser',   '11111111-1111-1111-1111-111111111111', false),
  (2, 'Seeded',  '22222222-2222-2222-2222-222222222222', false),
  (3, 'Picky',   '55555555-5555-5555-5555-555555555555', true),
  (4, 'Loser 2', '44444444-4444-4444-4444-444444444444', false)
on conflict do nothing;
-- The commissioner holds a playoff seed and still gets in (override).
insert into public.teams (team_id, team_name, user_id, is_exhibition, commissioner) values
  (5, 'Commish', '66666666-6666-6666-6666-666666666666', false, true)
on conflict do nothing;
insert into public.all_games ("GameId", cfb_season) values (1, 2025), (2, 2026) on conflict do nothing;
-- Last season Loser made it; this season only Seeded did.
insert into public.playoffs values (2025, 1, 1, 'commissioner'), (2026, 2, 1, 'auto'), (2026, 5, 2, 'auto') on conflict do nothing;

-- More losers for table tests: users 7..12 -> teams 7..12, all eliminated.
--   'a0000000-0000-0000-0000-00000000000N' for N = 7..12 (hex: 7 8 9 a b c)
insert into auth.users
  select ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid, 'loser' || n || '@test'
    from generate_series(7, 12) n on conflict do nothing;
insert into public.teams (team_id, team_name, user_id)
  select n, 'Loser ' || n, ('a0000000-0000-0000-0000-00000000000' || to_hex(n))::uuid
    from generate_series(7, 12) n on conflict do nothing;

-- Test helpers (local only): act as a user. Use with `set role authenticated;`.
create schema if not exists casino_test;
create or replace function casino_test.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(u::text, ''), false)
$$;
grant usage on schema casino_test to anon, authenticated;
grant execute on function casino_test.as_user(uuid) to anon, authenticated;
