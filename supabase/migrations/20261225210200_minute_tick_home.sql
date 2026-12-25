-- The minute tick, with the casino possibly in its own database (20261225210000): then its steps run there, and this one
-- tells it what changed in football. While the casino is here this does exactly what it did.
CREATE OR REPLACE PROCEDURE public.cron_minute_tick()
 LANGUAGE plpgsql
AS $procedure$
declare
  live boolean;
  casino_here boolean := true;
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

  begin
    select here into casino_here from public.casino_home;   -- its own database does its own minute (casino_minute_tick)
  exception when others then
    errs := errs || ('casino_home: ' || sqlerrm);
  end;

  -- DB-only steps first (fast), HTTP steps last.
  foreach step in array array['resolve-slot-picks', 'blackjack-open', 'blackjack-settle',
                              'bowlmania-finalize', 'casino-promo-wager-settle', 'casino-sports-settle', 'casino-title',
                              'live-scores-edge', 'sync-live-lines',
                              'sync-espn-scores', 'casino-sports-feed'] loop
    continue when step = 'live-scores-edge' and not live;
    continue when step = 'sync-espn-scores' and not live and m % 10 <> 0;

    continue when step like 'casino-%' and not casino_here;
    select j.command into cmd from cron.job j where j.jobname = step and not j.active;
    continue when cmd is null;  -- gone, or active on its own schedule

    begin
      execute cmd;
    exception when others then
      errs := errs || (step || ': ' || sqlerrm);
    end;
    commit;
  end loop;

  if not casino_here then   -- last, so it carries this minute's scores
    begin
      perform public.casino_mirror_tick();
    exception when others then
      errs := errs || ('casino-mirror: ' || sqlerrm);
    end;
    commit;
  end if;

  if cardinality(errs) > 0 then
    raise exception 'minute-tick: %', array_to_string(errs, ' | ');
  end if;
end;
$procedure$;
