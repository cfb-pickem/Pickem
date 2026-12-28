-- An ad for Picky's Store where the Picky Punishment was (Charlie, 2026-12-27: "when people go bankrupt or play for 30 mins we send
-- them an ad instead of the wife notif", then "every 30 mins of total gameplay"). docs/casino.md, "The store's ad". Additive only.
--
-- It takes over by itself, player by player, the moment the store is open to them (casino_store_on: a preview pass counts). Until
-- then, and with tools/casino/friends.sh off ad, the wife version works exactly as before (20261231070000).
--   'broke'  the sixth refill of a night, once a night, as before
--   'total'  every 30 minutes of play, added up over visits and days. Instead of 'long' (half an hour straight, once a day)
-- An ad gives nothing: no refill, chip, odds or price depends on it.

alter table public.casino_extras_cfg drop constraint if exists casino_extras_cfg_part_check;   -- the same list and 'ad'
alter table public.casino_extras_cfg add constraint casino_extras_cfg_part_check check (part in ('punish', 'margin', 'club100', 'bailout', 'grudge', 'call', 'ad'));
insert into public.casino_extras_cfg (part, enabled) values ('ad', true) on conflict (part) do nothing;

alter table public.casino_play_streaks
  add column if not exists ad_secs double precision not null default 0,   -- play since the last ad
  add column if not exists ad_at   timestamptz,                           -- when that was
  add column if not exists ad_seen text[] not null default '{}';          -- the items they've been shown, latest first: nothing twice in a row

create or replace function public.casino_ad_on(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_extra_on('ad') and casino_store_on(p_uid)
$$;
create or replace function public.casino_ad_every() returns interval language sql immutable as $$ select interval '30 minutes' $$;
create or replace function public.casino_ad_gap() returns interval language sql immutable as $$ select interval '10 minutes' $$;   -- between any two, by the clock on the wall

-- The store opens: everybody starts at zero, Charlie's preview too.
create or replace function public.casino_ad_zero_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin update casino_play_streaks set ad_secs = 0, started_at = null, last_at = null where user_id is not null; return null; end $$;
create or replace trigger casino_ad_zero after update of store on public.casino_lounge_cfg for each row when (new.store and not old.store) execute function public.casino_ad_zero_trg();

-- As 20261231060000, plus the total: the time from one bet to the next, unless it was a break. The same row, so no extra write.
create or replace function public.casino_play_mark(p_uid uuid, p_at timestamptz) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_uid is null then return; end if;
  insert into casino_play_streaks as s (user_id, started_at, last_at) values (p_uid, p_at, p_at)
    on conflict (user_id) do update set last_at = greatest(s.last_at, p_at),
      started_at = case when s.last_at >= p_at - casino_play_break() then s.started_at else p_at end,
      ad_secs = s.ad_secs + case when p_at > s.last_at and s.last_at >= p_at - casino_play_break()
        then case when casino_ad_on(p_uid) then extract(epoch from p_at - s.last_at) else 0 end else 0 end;
exception when others then raise warning 'casino_play_mark: %', sqlerrm;   -- a joke can never break a bet
end $$;

create or replace function public.casino_punish_why(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when not casino_extra_on('punish') then null
    when x.ad and exists (select 1 from casino_play_streaks s where s.user_id = p_uid and s.ad_at > now() - casino_ad_gap()) then null   -- never one on top of another
    when exists (select 1 from casino_broke_nights n
      where n.user_id = p_uid and n.night = casino_night() and n.refills >= casino_punish_at() and n.shown_at is null) then 'broke'
    when x.ad then case when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.ad_secs >= extract(epoch from casino_ad_every()) and s.last_at >= now() - casino_play_break())
      then case when not casino_mid_round(p_uid) then 'total' end end
    when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.last_at - s.started_at >= casino_punish_straight() and s.last_at >= now() - casino_play_break()
        and (s.shown_at is null or casino_night(s.shown_at) < casino_night()))
      then case when not casino_mid_round(p_uid) then 'long' end
  end from (select casino_ad_on(p_uid) as ad) x
$$;
create or replace function public.casino_punish_take() returns text language plpgsql volatile security definer set search_path = public as $$
declare u uuid := auth.uid(); why text := casino_punish_why(u); ad boolean := casino_ad_on(u);
begin
  if why = 'broke' then
    update casino_broke_nights set shown_at = now() where user_id = u and night = casino_night() and shown_at is null;
    if not found then return null; end if;
    if ad then insert into casino_play_streaks (user_id, ad_at) values (u, now()) on conflict (user_id) do update set started_at = null, last_at = null, ad_secs = 0, ad_at = now();
    else update casino_play_streaks set started_at = null, last_at = null where user_id = u; end if;
  elsif why = 'total' then
    update casino_play_streaks set started_at = null, last_at = null, ad_secs = 0, ad_at = now()
      where user_id = u and ad_secs >= extract(epoch from casino_ad_every());
    if not found then return null; end if;
  elsif why = 'long' then
    update casino_play_streaks set started_at = null, last_at = null, shown = shown + 1, shown_at = now()
      where user_id = u and last_at - started_at >= casino_punish_straight() and (shown_at is null or casino_night(shown_at) < casino_night());
    if not found then return null; end if;
  end if;
  return why;
end $$;

-- What the page needs to pick one (js/casino/pitch.js). Null: no ad for this player, so it's the wife version.
create or replace function public.casino_pitch() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid(); s jsonb;
begin
  if not casino_ad_on(u) then return null; end if;
  s := casino_store();
  if s is null then return null; end if;
  return s || jsonb_build_object('shown', casino_store_shown(), 'seen', coalesce((select to_jsonb(ad_seen) from casino_play_streaks where user_id = u), '[]'));
end $$;
create or replace function public.casino_pitch_seen(p_item text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not casino_ad_on(auth.uid()) or not exists (select 1 from casino_store_items where id = p_item) then return; end if;
  insert into casino_play_streaks as s (user_id, ad_seen) values (auth.uid(), array[p_item])
    on conflict (user_id) do update set ad_seen = (array_prepend(p_item, array_remove(s.ad_seen, p_item)))[1:40];
end $$;

-- Only the page's calls, and only where the casino lives now (casino_home_set() hands the rest over when it moves)
do $$ declare f record; page text[] := array['casino_pitch', 'casino_pitch_seen', 'casino_punish_take']; here_ boolean := (select here from public.casino_home); begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('casino_ad_on', 'casino_ad_every', 'casino_ad_gap', 'casino_ad_zero_trg', 'casino_play_mark', 'casino_punish_why', 'casino_punish_take', 'casino_pitch', 'casino_pitch_seen') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    continue when not f.proname = any(page);
    if here_ then execute format('grant execute on function %s to authenticated', f.sig);
    else update public.casino_home set grants = coalesce(grants, '[]') || jsonb_build_object('f', f.sig::text, 'r', 'authenticated')
      where id and not coalesce(grants, '[]') @> jsonb_build_array(jsonb_build_object('f', f.sig::text, 'r', 'authenticated')); end if;
  end loop;
end $$;
