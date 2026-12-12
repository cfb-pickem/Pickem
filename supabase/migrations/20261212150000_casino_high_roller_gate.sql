-- High Roller Room: Black Diamond (500 reloads) or the commissioner. The
-- current Lord no longer gets a pass (Charlie 2026-12-12). Additive: create or
-- replace only. A Lord sitting in the room falls back to main through
-- casino_my_room (casino_room_ok -> casino_high_ok) like any dethroned player.

create or replace function public.casino_high_ok(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_uid is not null and (
    public.casino_is_black(p_uid)
    or exists (select 1 from public.teams t where t.user_id = p_uid and t.commissioner is true));
$$;
revoke execute on function public.casino_high_ok(uuid) from public, anon, authenticated;

create or replace function public.casino_join_why_not(p_req uuid, p_host uuid, p_game text)
returns text language plpgsql stable security definer set search_path = public as $$
declare hs public.casino_seats; t public.casino_tables; n int;
begin
  if p_req = p_host then return 'that''s you'; end if;
  if p_game not in ('blackjack', 'race', 'holdem') then return 'not a table game'; end if;
  hs := public.casino_my_seat(p_host, p_game);
  if hs.id is null then return 'not at a table'; end if;
  select * into t from public.casino_tables where id = hs.table_id;
  if exists (select 1 from public.casino_seats s where s.table_id = t.id and s.user_id = p_req and s.left_at is null) then
    return 'already at that table';
  end if;
  if p_game = 'holdem' and t.private then return 'playing Picky''s bots'; end if;
  if t.room = 'high' and not public.casino_high_ok(p_req) then
    return 'High Roller Room: Black Diamond or the commissioner only';
  end if;
  if t.room = 'vegas' and not public.casino_room_ok(p_req, 'vegas') then
    return 'Picky''s Casino Las Vegas: invited guests only';
  end if;
  if t.room = 'evil' and not public.casino_room_ok(p_req, 'evil') then
    return 'Evil Picky''s Casino: you have to break in';
  end if;
  if t.room = 'tenm' and not public.casino_room_ok(p_req, 'tenm') then
    return 'the $10 Million Club: 10,000,000 Picky Bucks to get in';
  end if;
  if not t.private then
    select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
    if n >= t.max_seats then return 'table full'; end if;
  end if;
  return null;
end $$;
revoke execute on function public.casino_join_why_not(uuid, uuid, text) from public, anon, authenticated;
