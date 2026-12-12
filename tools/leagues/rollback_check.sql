-- Rollback proof, run by tools/leagues/test_rollback.sh against a LOCAL database with the production schema and
-- none of the league migrations: snapshot every function (body + owner), policy, key, index, view and the four
-- cron commands; apply the six migrations; run rollback.sql; everything that existed before must be identical.
-- One transaction, rolled back.
\set ON_ERROR_STOP 1
begin;
create schema rbtest;
create function rbtest.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ROLLBACK FAIL: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

-- production's cron jobs (local has none)
select cron.schedule('blackjack-open', '* * * * *', 'select public.bj_open_week()');
select cron.schedule('blackjack-settle', '* * * * *', 'select public.bj_settle_week()');
select cron.schedule('resolve-slot-picks', '* * * * *', 'select public.resolve_slot_picks()');
select cron.schedule('playoff-autopilot', '*/10 * * * *', 'select public.playoff_autopilot_tick();');

create function rbtest.state() returns table(kind text, name text, body text) language sql as $$
  select 'function', p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) || ' ' || pg_get_userbyid(p.proowner)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
  union all
  select 'policy', tablename || '.' || policyname,
         permissive || ' ' || array_to_string(roles, ',') || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '')
    from pg_policies where schemaname = 'public'
  union all
  select 'constraint', c.conrelid::regclass::text || '.' || c.conname, pg_get_constraintdef(c.oid)
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'
  union all
  select 'index', i.indexrelid::regclass::text, pg_get_indexdef(i.indexrelid)
    from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all
  select 'view', c.relname, pg_get_viewdef(c.oid) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
  union all
  select 'cron', jobname, command from cron.job
  union all
  select 'trigger', tgrelid::regclass::text || '.' || tgname, pg_get_triggerdef(oid) from pg_trigger
   where not tgisinternal and tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public')
  union all
  select 'acl', p.oid::regprocedure::text, coalesce(p.proacl::text, '')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f';
$$;
create table rbtest.before as select * from rbtest.state();

\i :migdir/20261213000000_leagues.sql
\i :migdir/20261213000100_leagues_rls.sql
\i :migdir/20261213000200_leagues_rpcs.sql
\i :migdir/20261213000300_leagues_scope_current.sql
\i :migdir/20261213000400_leagues_per_league_keys.sql
\i :migdir/20261213000500_leagues_scoped_role.sql

select rbtest.ok((select count(*) from cron.job where command like '%for_each_league%') = 4, 'migrations: the four league jobs run per league');
select rbtest.ok((select count(*) from pg_proc where proowner = 'league_scoped'::regrole) > 100, 'migrations: scoped functions');
select rbtest.ok((select count(*) from rbtest.before b join rbtest.state() s using (kind, name) where b.body <> s.body) > 100,
                 'migrations: lots changed');

\i :here/rollback.sql

select rbtest.ok(not exists (select 1 from rbtest.before b left join rbtest.state() s using (kind, name)
                              where s.body is distinct from b.body),
                 'every function body and owner, grant, policy, key, index, view, trigger and cron command that existed before is back exactly');
-- what's left over is only the new, inert pieces: the league tables and functions, league_id columns and their
-- foreign keys and indexes
select rbtest.ok(not exists (select 1 from rbtest.state() s left join rbtest.before b using (kind, name)
                              where b.name is null
                                and not (s.kind in ('function', 'acl'))
                                and not (s.kind = 'constraint' and (s.name like 'league%' or s.body like '%league_id%'))
                                and not (s.kind = 'index' and (s.name like 'league%' or s.body like '%league_id%'))),
                 'nothing else is left behind (only inert league tables, functions and league_id columns)');
select rbtest.ok(not exists (select 1 from pg_policies where schemaname = 'public' and policyname like '%\_scoped'),
                 'no league_scoped policies left');
\echo ALL ROLLBACK CHECKS PASSED
rollback;
