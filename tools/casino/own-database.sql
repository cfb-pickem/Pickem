-- What only the casino's own database has (docs/casino.md, "Its own database"). Run once there, after the schema and every
-- migration; safe to run again. Never on football's database: the first lines stop it.
\set ON_ERROR_STOP 1
do $$ begin
  if exists (select 1 from cron.job where jobname = 'minute-tick') then raise exception 'this is football''s database'; end if;
  if (select part from public.casino_home) = 'football' then
    perform public.casino_home_set(false);
    update public.casino_home set part = 'casino' where id;
  end if;
end $$;

-- Football's tables here are copies that football sends (casino_mirror_put): its own rules already ran, and players read none of it.
do $$ declare t text; r record; begin
  foreach t in array public.casino_mirror_tables() loop execute format('alter table public.%I disable trigger user', t); end loop;
  for r in select c.relname, c.relkind from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'S') and c.relname not like 'casino\_%' loop
    execute format('revoke all on %s public.%I from public, anon, authenticated', case when r.relkind = 'S' then 'sequence' else 'table' end, r.relname);
  end loop;
  for r in select p.oid::regprocedure as f, p.prokind from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not like 'casino\_%' and p.prokind in ('f', 'p') loop
    execute format('revoke all on %s %s from public, anon, authenticated', case when r.prokind = 'p' then 'procedure' else 'function' end, r.f);
  end loop;
end $$;
-- a later migration has to say who may call what
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;

-- The casino's minute. The four steps are looked up by name (casino_minute_tick), so they're listed but not active.
select cron.schedule('casino-minute-tick', '* * * * *', 'call public.casino_minute_tick()');
select cron.schedule('purge-cron-history', '17 4 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
select cron.alter_job(cron.schedule('casino-promo-wager-settle', '* * * * *', 'select public.casino_promo_wager_settle(null)'), active := false);
select cron.alter_job(cron.schedule('casino-sports-settle', '* * * * *', 'select public.casino_sports_settle()'), active := false);
select cron.alter_job(cron.schedule('casino-title', '* * * * *', 'select public.casino_title_tick()'), active := false);
select cron.alter_job(cron.schedule('casino-sports-feed', '* * * * *', 'select public.casino_sports_feed_tick()'), active := false);
notify pgrst, 'reload schema';
