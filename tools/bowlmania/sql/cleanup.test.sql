-- cleanup_unpicked_games() clears started games nobody could pick, but never a Bowl Mania game.
insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", picked, tiebreaker) values
  (9301, 2026, 16, '2026-12-01 12:00', 'Away A', 'Home A', null, null),   -- started, not in any contest: goes
  (9302, 2026, 16, '2026-12-01 12:00', 'Away B', 'Home B', null, null),   -- started, Bowl Mania bowl: stays
  (9303, 2026, 16, '2026-12-01 12:00', 'Away C', 'Home C', true, null),   -- pool game: stays
  (9304, 2026, 16, '2026-12-01 12:00', 'Away D', 'Home D', null, true),   -- tiebreaker: stays
  (9305, 2026, 18, '2099-01-01 12:00', 'Away E', 'Home E', null, null);   -- not started: stays
insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home)
  values (9302, 2026, 'Test Bowl', 'bowl', '2026-12-01 12:00', 'Away B', 'Home B');
select public.cleanup_unpicked_games();
do $$ declare ids bigint[]; begin
  select array_agg("GameId" order by "GameId") into ids from public.all_games where "GameId" between 9301 and 9305;
  if ids is distinct from array[9302, 9303, 9304, 9305]::bigint[] then raise exception 'cleanup left %', ids; end if;
end $$;
