-- cleanup_unpicked_games() belongs to the nightly cron job (runs as postgres). No page calls it, so no
-- browser role needs it, and like every other definer function here it gets a pinned search_path.
alter function public.cleanup_unpicked_games() set search_path = public;
revoke execute on function public.cleanup_unpicked_games() from public, anon, authenticated;
