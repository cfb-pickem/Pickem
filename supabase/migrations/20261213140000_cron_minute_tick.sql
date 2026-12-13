-- One pg_cron job a minute instead of seven.
--
-- Why: the project runs on the free Nano instance (0.5 GB RAM). Every pg_cron
-- run opens a brand-new backend, and seven every-minute jobs all fired at :00,
-- so each minute started with seven fresh backends (plus libcurl for the ESPN
-- fetch) on a box that was already swapping. That swap traffic was what drained
-- the Disk IO budget (Supabase warning 2026-12-12). DB queries themselves were
-- tiny: the whole database is ~50 MB.
--
-- What: cron_minute_tick() runs the same jobs one after another in ONE backend,
-- committing after each so no step holds another's locks. The old jobs stay
-- registered but INACTIVE; the tick runs each one's stored command, so the
-- live-scores-edge headers never get copied into this (public) repo, and any
-- later cron.schedule() edit to those jobs' commands still flows through.
-- If one of them is switched back on by hand, the tick skips it (no double runs).
--
-- Gates (same results, less work):
--   * live-scores-edge only posts when live_feed_dates() has a date (the edge
--     function itself returns {idle:true} otherwise, after 2 RPCs + an UPDATE).
--   * sync-espn-scores runs every minute while a game is live or about to kick
--     (live_feed_dates covers kickoff - 10 min through final), else every 10th
--     minute (its own full-range sweep is what it did on those minutes anyway).
--
-- Undo: select cron.unschedule('minute-tick'); then
--   select cron.alter_job(jobid, active := true) from cron.job
--    where jobname in ('resolve-slot-picks','blackjack-open','blackjack-settle',
--                      'bowlmania-finalize','live-scores-edge','sync-live-lines',
--                      'sync-espn-scores');

create or replace procedure public.cron_minute_tick()
language plpgsql
-- No SET clause: a procedure with one can't COMMIT. Every name below is qualified.
as $$
declare
  live boolean;
  m int := extract(minute from now())::int;
  errs text[] := '{}';
  step text;
  cmd text;
begin
  begin
    live := cardinality(public.live_feed_dates()) > 0;
  exception when others then
    live := true;  -- can't tell: behave like before (run everything)
    errs := errs || ('live_feed_dates: ' || sqlerrm);
  end;

  -- DB-only steps first (fast), HTTP steps last.
  foreach step in array array['resolve-slot-picks', 'blackjack-open', 'blackjack-settle',
                              'bowlmania-finalize', 'live-scores-edge', 'sync-live-lines',
                              'sync-espn-scores'] loop
    continue when step = 'live-scores-edge' and not live;
    continue when step = 'sync-espn-scores' and not live and m % 10 <> 0;

    select j.command into cmd from cron.job j where j.jobname = step and not j.active;
    continue when cmd is null;  -- gone, or active on its own schedule

    begin
      execute cmd;
    exception when others then
      errs := errs || (step || ': ' || sqlerrm);
    end;
    commit;
  end loop;

  if cardinality(errs) > 0 then
    raise exception 'minute-tick: %', array_to_string(errs, ' | ');
  end if;
end;
$$;

revoke all on procedure public.cron_minute_tick() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(j.jobid, active := false)
       from cron.job j
      where j.jobname in ('resolve-slot-picks', 'blackjack-open', 'blackjack-settle',
                          'bowlmania-finalize', 'live-scores-edge', 'sync-live-lines',
                          'sync-espn-scores');
    perform cron.schedule('minute-tick', '* * * * *', 'call public.cron_minute_tick()');
  end if;
end $$;
