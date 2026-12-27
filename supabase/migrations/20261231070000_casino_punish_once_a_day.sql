-- Picky Punishment after half an hour straight: once a day a player (Charlie, 2026-12-27: "Don't do it every 30 just once a day").
-- As 20261231060000 otherwise. The day is the sixth refill's own, casino_night(): noon to noon Chicago. shown_at already says when it
-- last came, so anybody who had it today is done for today. The sixth refill keeps its own once a night: a player can get one of each.
create or replace function public.casino_punish_why(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when not casino_extra_on('punish') then null
    when exists (select 1 from casino_broke_nights n
      where n.user_id = p_uid and n.night = casino_night() and n.refills >= casino_punish_at() and n.shown_at is null) then 'broke'
    when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.last_at - s.started_at >= casino_punish_straight() and s.last_at >= now() - casino_play_break()
        and (s.shown_at is null or casino_night(s.shown_at) < casino_night()))
      then case when not casino_mid_round(p_uid) then 'long' end
  end
$$;
create or replace function public.casino_punish_take() returns text language plpgsql volatile security definer set search_path = public as $$
declare u uuid := auth.uid(); why text := casino_punish_why(u);
begin
  if why = 'broke' then
    update casino_broke_nights set shown_at = now() where user_id = u and night = casino_night() and shown_at is null;
    if not found then return null; end if;
    update casino_play_streaks set started_at = null, last_at = null where user_id = u;
  elsif why = 'long' then
    update casino_play_streaks set started_at = null, last_at = null, shown = shown + 1, shown_at = now()
      where user_id = u and last_at - started_at >= casino_punish_straight() and (shown_at is null or casino_night(shown_at) < casino_night());
    if not found then return null; end if;
  end if;
  return why;
end $$;
revoke execute on function public.casino_punish_why(uuid), public.casino_punish_take() from public, anon, authenticated;
grant execute on function public.casino_punish_take() to authenticated;
