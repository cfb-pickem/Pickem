-- Fold the every-minute 'casino-promo-wager-settle' job (20261213080000) into
-- minute-tick too (see 20261213140000 for why: one backend a minute, not eight).
-- It still runs every minute, right after bowlmania-finalize.
-- Undo: select cron.alter_job(jobid, active := true) from cron.job
--        where jobname = 'casino-promo-wager-settle';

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
                              'bowlmania-finalize', 'casino-promo-wager-settle', 'live-scores-edge',
                              'sync-live-lines',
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

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(j.jobid, active := false)
       from cron.job j
      where j.jobname = 'casino-promo-wager-settle';
  end if;
end $$;
