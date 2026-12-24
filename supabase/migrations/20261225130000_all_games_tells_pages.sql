-- The board and the stats page listened to all_games through Realtime's database-change feed. While anybody has either
-- page open, that feed holds four database connections and reads the change log twice a second, on a box so short of
-- memory that it swaps to disk (docs/casino.md, "What a call costs"). They only ever used it as a nudge to refresh, so the
-- row now sends that nudge itself, over the broadcast line the casino already uses. A score can never fail because of it.
-- all_games stays in the supabase_realtime publication for pages opened before this shipped.
create or replace function public.all_games_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('GameId', new."GameId", 'winner', new.winner), 'changed', 'all-games', false);
  return null;
exception when others then return null;   -- the pages still ask on their own every 30 seconds
end $$;
revoke all on function public.all_games_changed() from public, anon, authenticated;

drop trigger if exists trg_tell_pages on public.all_games;
create trigger trg_tell_pages after update on public.all_games
  for each row when (old.* is distinct from new.*) execute function public.all_games_changed();
