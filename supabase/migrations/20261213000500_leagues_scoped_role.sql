-- Multi-league, part 6 of 6: every league-1 function now runs per league, without rewriting it.
--
-- The casino, playoffs, slots and blackjack are ~150 SECURITY DEFINER functions that read "the wallet", "the
-- Lord", "every team", "the seeds" and were written for one league. Instead of adding a league filter to every
-- query in every one of them (and to every casino function written after today), they now run as a role that
-- can only see one league at a time:
--
--   league_scoped   a NOLOGIN role without BYPASSRLS. It owns those functions, so their queries go through row
--                   level security. Its policies: on every league table, league_id = current_league(); on every
--                   shared table (games, logos, lines, flags, leagues), everything.
--
-- So inside casino_enter(), "the caller's wallet" is the caller's wallet in this request's league, the Lord is
-- this league's Lord, playoff_compute() ranks this league's teams. With no x-league-id header that is league 1,
-- so today's site and Picky get exactly what they got before. A caller who isn't a member of the league they ask
-- for gets an error (current_league()), never rows.
--
-- What stays owned by postgres (sees every league, and checks leagues explicitly): the league functions
-- themselves, functions used inside RLS policies, and anything that doesn't read a league table.
--
-- CREATE OR REPLACE keeps a function's owner, so later edits of a scoped function stay scoped. A NEW function
-- that reads league tables starts out owned by postgres: run `select public.league_rescope()` after adding one
-- (tools/leagues/test_isolation.sh fails until you do; `select * from public.league_unscoped()` lists them).
--
-- Cron: the four per-league jobs (blackjack open/settle, slots resolution, playoff autopilot) run once per league
-- through for_each_league().
--
-- Rollback: tools/leagues/rollback.sql (owners back to postgres, old bodies, old cron commands, old keys).

-- ---------------------------------------------------------------------------------------------------------------
-- the role
-- ---------------------------------------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'league_scoped') then
    create role league_scoped nologin inherit nobypassrls;
  end if;
end $$;
grant league_scoped to postgres;
-- service_role's privileges (the auth schema for auth.uid(), extensions, every table), NOT its BYPASSRLS: role
-- attributes aren't inherited, so row level security still applies. No public policy is written TO service_role
-- (league_unscoped() checks), so service_role membership opens no rows either.
grant service_role to league_scoped;
grant usage, create on schema public to league_scoped;
grant all on all tables in schema public to league_scoped;
grant all on all sequences in schema public to league_scoped;
grant execute on all functions in schema public to league_scoped;
alter default privileges for role postgres in schema public grant all on tables to league_scoped;
alter default privileges for role postgres in schema public grant all on sequences to league_scoped;
alter default privileges for role postgres in schema public grant execute on functions to league_scoped;

-- ---------------------------------------------------------------------------------------------------------------
-- which functions see every league
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.league_cross_functions()
returns text[]
language sql immutable
as $$
  select array[
    -- the league machinery
    'team_league', 'is_league_member', 'is_league_commissioner', 'league_readable', 'league_feature', 'owns_team',
    'is_commissioner', 'readable_league_ids', 'commissioner_league_ids', 'league_from_team', 'request_league',
    'current_league', 'create_league_for', 'create_league_invite', 'revoke_league_invite', 'invite_preview',
    'join_league', 'update_league', 'league_set_pick', 'my_leagues', 'league_pick_progress',
    'league_submission_status', 'for_each_league', 'league_rescope', 'league_unscoped', 'leagues_save_fn',
    'leagues_save_policy', 'leagues_swap_pkey', 'league_patch_conflicts', 'league_tables',
    'league_cross_functions', 'league_conflict_keys', 'league_conflict_re', 'league_rowcast_re',
    'league_rowcast_tables', 'has_team_in_league',
    -- explicit about the league they read (team_league / p_league_id)
    'picks_revealed_for_game', 'playoff_pick_blocked', 'pick_progress', 'submission_status'];
$$;

-- functions that read a league table and should run as league_scoped
create or replace function public.league_scoped_candidates()
returns table(fn regprocedure, owner text)
language sql stable
set search_path = public
as $$
  with lt as (select string_agg(t, '|') re from public.league_tables() t),
       pol as (select string_agg(coalesce(qual, '') || ' ' || coalesce(with_check, ''), ' ') txt
                 from pg_policies where schemaname = 'public')
  select p.oid::regprocedure, pg_get_userbyid(p.proowner)::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lt cross join pol
   where n.nspname = 'public' and p.prokind = 'f' and p.prosecdef
     and p.proname not like 'bach\_%'
     and p.proname <> all (public.league_cross_functions())
     -- reads a league table, or calls a casino / blackjack / slots / playoff function (so an invoker helper it calls
     -- runs as league_scoped too)
     and (p.prosrc ~* ('\m(' || lt.re || '|casino_\w+|bj_\w+|slots_\w+|playoff_\w+|_po_\w+)\M')
          or p.proname ~ '^(casino|bj|slots|playoff)_')
     -- used inside a policy: stays cross-league (policies for anon/authenticated must never error on a header)
     and pol.txt !~ ('\m' || p.proname || '\(');
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- rescope: (1) ON CONFLICT targets, (2) league_scoped policies on every table, (3) owners. Idempotent; run it after
-- any migration that adds a league table or a function that reads one.
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.league_rescope()
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  t record;
  f record;
  n_patch int;
  n_pol int := 0;
  n_own int := 0;
begin
  -- new casino tables get league_id like the old ones
  for t in select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
            where ns.nspname = 'public' and c.relkind = 'r' and c.relname like 'casino\_%'
              and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'league_id'
                                                            and not a.attisdropped)
  loop
    execute format('alter table public.%I add column league_id bigint not null default 1 references public.leagues(id)', t.relname);
    execute format('alter table public.%I alter column league_id set default public.current_league()', t.relname);
    execute format('alter table public.%I enable row level security', t.relname);
    execute format('create policy %I on public.%I as restrictive for select to anon, authenticated
                      using (league_id = any (coalesce((select public.readable_league_ids()), ''{}'')))', t.relname || '_league_read', t.relname);
    execute format('create policy %I on public.%I as restrictive for insert to anon, authenticated
                      with check (league_id = (select public.request_league()))', t.relname || '_league_ins', t.relname);
    execute format('create policy %I on public.%I as restrictive for update to anon, authenticated
                      using (league_id = (select public.request_league())) with check (league_id = (select public.request_league()))',
                   t.relname || '_league_upd', t.relname);
    execute format('create policy %I on public.%I as restrictive for delete to anon, authenticated
                      using (league_id = (select public.request_league()))', t.relname || '_league_del', t.relname);
  end loop;

  n_patch := public.league_patch_conflicts();

  for t in select c.relname, (c.relname in (select * from public.league_tables())) as scoped
             from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
            where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
              and c.relname not like 'bach\_%' and c.relname <> 'leagues_rollback_ddl'
              and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                                                            and p.policyname = c.relname || '_scoped')
  loop
    if t.scoped then
      execute format('create policy %I on public.%I for all to league_scoped
                        using (league_id = (select public.current_league()))
                        with check (league_id = (select public.current_league()))', t.relname || '_scoped', t.relname);
    else
      execute format('create policy %I on public.%I for all to league_scoped using (true) with check (true)',
                     t.relname || '_scoped', t.relname);
    end if;
    n_pol := n_pol + 1;
  end loop;

  for f in select * from public.league_scoped_candidates() where owner <> 'league_scoped' loop
    insert into public.leagues_rollback_ddl (name, kind, ddl)
    values ('owner ' || f.fn::text, 'owner', format('alter function %s owner to %I', f.fn, f.owner))
    on conflict (name) do nothing;
    execute format('alter function %s owner to league_scoped', f.fn);
    n_own := n_own + 1;
  end loop;

  return jsonb_build_object('conflicts_patched', n_patch, 'policies_added', n_pol, 'functions_scoped', n_own);
end;
$$;
revoke execute on function public.league_rescope() from public, anon, authenticated;

-- what still needs a rescope (empty = every league table and function is per league)
create or replace function public.league_unscoped()
returns table(kind text, name text)
language sql stable
set search_path = public
as $$
  select 'function not scoped', fn::text from public.league_scoped_candidates() where owner <> 'league_scoped'
  union all
  select 'on conflict on an old key', p.oid::regprocedure::text
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace, public.league_conflict_keys() k
   where ns.nspname = 'public' and p.prokind = 'f'
     and p.prosrc ~* public.league_conflict_re(k.tbl, k.old_cols)
  union all
  select 'row cast without league_id', p.oid::regprocedure::text
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace, public.league_rowcast_tables() t
   where ns.nspname = 'public' and p.prokind = 'f' and p.prosrc ~* public.league_rowcast_re(t)
  union all
  select 'casino table without league_id', c.relname::text
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind = 'r' and c.relname like 'casino\_%'
     and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'league_id' and not a.attisdropped)
  union all
  select 'table without a league_scoped policy', c.relname::text
    from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     and c.relname not like 'bach\_%' and c.relname <> 'leagues_rollback_ddl'
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                                                   and p.policyname = c.relname || '_scoped')
  union all
  select 'policy to service_role (league_scoped inherits it)', p.tablename || '.' || p.policyname
    from pg_policies p
   where p.schemaname = 'public' and 'service_role' = any (p.roles)
  union all
  select 'league table without row level security', t
    from public.league_tables() t
   where not (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass);
$$;
revoke execute on function public.league_unscoped() from public, anon, authenticated;

select public.league_rescope();

-- ---------------------------------------------------------------------------------------------------------------
-- cron: once per league
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.for_each_league(p_sql text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  l      bigint;
  failed text;
begin
  for l in select id from public.leagues order by id loop
    begin
      perform set_config('app.league', l::text, true);
      execute p_sql;
    exception when others then
      -- one league's failure doesn't stop the others; league 1's still fails the job, as it did before
      raise warning 'for_each_league: league %: %', l, sqlerrm;
      if l = 1 then failed := sqlerrm; end if;
    end;
  end loop;
  perform set_config('app.league', '', true);
  if failed is not null then
    raise exception 'for_each_league: league 1: %', failed;
  end if;
end;
$$;
revoke execute on function public.for_each_league(text) from public, anon, authenticated;

do $$
declare j record;
begin
  if to_regclass('cron.job') is null then
    return;
  end if;
  for j in select jobid, jobname, command from cron.job
            where jobname in ('blackjack-open', 'blackjack-settle', 'resolve-slot-picks', 'playoff-autopilot')
              and command not like '%for_each_league%'
  loop
    insert into public.leagues_rollback_ddl (name, kind, ddl)
    values ('cron ' || j.jobname, 'cron',
            format('select cron.alter_job(jobid, command := %L) from cron.job where jobname = %L', j.command, j.jobname))
    on conflict (name) do nothing;
    perform cron.alter_job(j.jobid, command := format('select public.for_each_league(%L)', btrim(j.command)));
  end loop;
end $$;
