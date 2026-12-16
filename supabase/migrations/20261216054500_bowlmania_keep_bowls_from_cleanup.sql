-- 2026-12-15: the nightly cleanup_unpicked_games() cron (04:40 UTC = 22:40 CT) removed two Bowl Mania
-- bowls from all_games, one of them mid-game, because they aren't pool games (picked/tiebreaker unset).
-- Bowl Mania reads scores and finals from all_games, so those picks could never be graded.
-- Same function, one more condition: anything on the Bowl Mania slate stays.
create or replace function public.cleanup_unpicked_games()
 returns void
 language plpgsql
 security definer
as $function$begin
  delete from all_games
  where "Start (CT)" < now()
    and (picked is distinct from true)
    and (tiebreaker is distinct from true)
    and not exists (select 1 from public.bowlmania_games b where b.game_id = all_games."GameId");
end;$function$;
