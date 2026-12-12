-- Multi-league rollback: puts the database back the way it was before the six *_leagues*.sql migrations, for
-- everything league 1 uses. Nothing is deleted: the leagues tables, the league_id columns and every row stay
-- (they're inert once this has run); only functions, policies, keys, defaults, triggers and cron commands go back.
--
--   supabase db query --linked --yes -f tools/leagues/rollback.sql      (production: after Charlie says so)
--   psql <local-url> -f tools/leagues/rollback.sql                       (local; tools/leagues/test_rollback.sh)
--
-- It refuses to run while any other league has rows: the old one-per-season / one-per-user keys can't hold two
-- leagues' rows. Turn multi-league off first (LEAGUES_ON = false, registry "enabled": false); a league's rows can
-- only be moved out by hand, on purpose.
--
-- One DO block, so it is all-or-nothing.
do $rollback$
declare
  t   text;
  r   record;
  n   bigint;
begin
  -- 0. only league 1 may have rows ------------------------------------------------------------------------------
  for t in select * from public.league_tables() loop
    execute format('select count(*) from public.%I where league_id <> 1', t) into n;
    if n > 0 then
      raise exception 'leagues rollback: % has % rows outside league 1; nothing changed', t, n;
    end if;
  end loop;

  -- 1. cron jobs: their original commands --------------------------------------------------------------------------
  for r in select ddl from public.leagues_rollback_ddl where kind = 'cron' loop
    if to_regclass('cron.job') is not null then
      execute r.ddl;
    end if;
  end loop;

  -- 2. old keys back (build the old unique index, drop the per-league one) -----------------------------------------
  perform 1;
  for r in select * from (values ('casino_wallets', 'user_id'), ('casino_presence', 'user_id'), ('casino_vip', 'user_id'),
                                 ('casino_cheat_grants', 'user_id'), ('casino_lord', 'id'), ('slots_jackpot', 'id'),
                                 ('blackjack_weeks', 'cfb_season, week'), ('blackjack_hole', 'cfb_season, week'),
                                 ('reveal_overrides', 'cfb_season, week'), ('playoff_autopilot', 'season')) v(tbl, cols)
  loop
    if pg_get_constraintdef((select c.oid from pg_constraint c where c.conrelid = ('public.' || r.tbl)::regclass and c.contype = 'p'))
       like 'PRIMARY KEY (league_id,%' then
      execute format('create unique index %I on public.%I (%s)', r.tbl || '_pkey_old', r.tbl, r.cols);
      execute format('alter table public.%I drop constraint %I', r.tbl, r.tbl || '_pkey');
      execute format('alter table public.%I add constraint %I primary key using index %I', r.tbl, r.tbl || '_pkey', r.tbl || '_pkey_old');
    end if;
  end loop;

  create unique index if not exists teams_user_id_unique on public.teams (user_id);
  drop index if exists public.teams_league_user_unique;

  if not exists (select 1 from pg_constraint where conname = 'playoffs_unique_seed_per_season') then
    alter table public.playoffs add constraint playoffs_unique_seed_per_season unique (season, seed);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'playoffs_unique_team_per_season') then
    alter table public.playoffs add constraint playoffs_unique_team_per_season unique (season, team_id);
  end if;
  alter table public.playoffs drop constraint if exists playoffs_unique_seed_per_league_season;
  alter table public.playoffs drop constraint if exists playoffs_unique_team_per_league_season;

  create unique index if not exists casino_rounds_one_open on public.casino_rounds (user_id, game) where (status = 'open');
  drop index if exists public.casino_rounds_one_open_per_league;
  create unique index if not exists casino_seats_one_per_game on public.casino_seats (user_id, game) where (left_at is null);
  drop index if exists public.casino_seats_one_per_game_per_league;
  create unique index if not exists casino_join_one_open on public.casino_join_requests (requester)
    where (status = any (array['pending', 'accepted']));
  drop index if exists public.casino_join_one_open_per_league;

  -- 3. function owners, then the old bodies ------------------------------------------------------------------------
  for r in select ddl from public.leagues_rollback_ddl where kind = 'owner' loop
    begin
      execute r.ddl;
    exception when undefined_function then null;   -- dropped since: nothing to give back
    end;
  end loop;
  -- anything created later that is still owned by league_scoped goes to postgres too
  for r in select p.oid::regprocedure as fn from pg_proc p where p.proowner = (select oid from pg_roles where rolname = 'league_scoped') loop
    execute format('alter function %s owner to postgres', r.fn);
  end loop;
  for r in select ddl from public.leagues_rollback_ddl where kind = 'function' order by name loop
    execute r.ddl;
  end loop;

  -- 4. policies: the ones this series added go, the ones it changed get their old expressions ----------------------
  for r in select p.tablename, p.policyname from pg_policies p
            where p.schemaname = 'public'
              and (p.policyname like '%\_league\_%' or p.policyname like '%\_scoped'
                   or p.policyname in ('leagues_read', 'league_members_read', 'league_invites_read'))
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  for r in select ddl from public.leagues_rollback_ddl where kind in ('policy', 'view') loop
    execute r.ddl;
  end loop;

  -- 5. new rows default to league 1 again; the league_id triggers go ---------------------------------------------------
  for t in select * from public.league_tables() loop
    execute format('alter table public.%I alter column league_id set default 1', t);
  end loop;
  drop trigger if exists picks_league_from_team on public.picks;
  drop trigger if exists playoffs_league_from_team on public.playoffs;
  drop trigger if exists picky_pick_blurbs_league_from_team on public.picky_pick_blurbs;
  drop trigger if exists blackjack_hands_league_from_team on public.blackjack_hands;

  -- 6. league_scoped loses what it was given (the role itself stays: NOLOGIN, owns nothing) ------------------------
  if exists (select 1 from pg_roles where rolname = 'league_scoped') then
    revoke service_role from league_scoped;
    revoke all on all tables in schema public from league_scoped;
    revoke all on all sequences in schema public from league_scoped;
    revoke all on all functions in schema public from league_scoped;
    alter default privileges for role postgres in schema public revoke all on tables from league_scoped;
    alter default privileges for role postgres in schema public revoke all on sequences from league_scoped;
    alter default privileges for role postgres in schema public revoke execute on functions from league_scoped;
    revoke usage, create on schema public from league_scoped;
  end if;

  -- 7. the switches ------------------------------------------------------------------------------------------------
  update public.leagues set public_read = true where id = 1;
  update public.site_flags set enabled = false where name = 'leagues_self_serve';

  raise notice 'leagues rollback: done (league tables, columns and rows kept)';
end
$rollback$;
