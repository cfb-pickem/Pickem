-- Playing now + join a friend's table (Charlie, 2026-12-12).
--
-- "I can tell when Steve is playing blackjack and I can choose to join his
-- table and he can accept me."
--
--   * casino_presence: one row per player, the game tab they have open and when
--     the page last checked in (casino_here, every few seconds). Gone from the
--     "Playing now" list 45 s after the page stops checking in.
--   * casino_join_requests: requester -> host for the host's table in one game.
--     pending (30 s for the host to answer) -> accepted -> seated, or declined /
--     expired / cancelled. One open request per requester; a 60 s cooldown on
--     the same host after a decline or a timeout.
--   * Only the host can answer (casino_join_answer checks host = auth.uid()), and
--     a seat is only ever granted by casino_join_try_seat for an accepted request.
--   * Seating waits for a hand boundary: a solo (private) blackjack / race table
--     turns into a shared one only once the host has nothing riding, and the
--     requester moves only once nothing of theirs is riding in that game (or
--     anywhere, when the move changes rooms). Either party's next check-in
--     retries; an accepted request that can't seat in 3 minutes expires.
--   * Room rules: a High Roller table takes only Black Diamond / the Lord / the
--     commissioner (casino_high_ok); seats are capped by max_seats (6). Hold'em
--     bot tables are Picky's bots only (no human seat to give).
-- Every name is casino_* (server/league_rules.py ignores ^casino_).

create table if not exists public.casino_presence (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  id       bigint generated always as identity unique,
  game     text not null,
  seen_at  timestamptz not null default now()
);

create table if not exists public.casino_join_requests (
  id          bigserial primary key,
  requester   uuid not null references auth.users(id) on delete cascade,
  host        uuid not null references auth.users(id) on delete cascade,
  game        text not null,
  table_id    bigint references public.casino_tables(id) on delete set null,
  status      text not null default 'pending'
              check (status in ('pending', 'accepted', 'seated', 'declined', 'expired', 'cancelled')),
  note        text,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  seated_at   timestamptz
);
create unique index if not exists casino_join_one_open
  on public.casino_join_requests (requester) where status in ('pending', 'accepted');
create index if not exists casino_join_host_idx on public.casino_join_requests (host, status);

alter table public.casino_presence enable row level security;
alter table public.casino_join_requests enable row level security;
revoke all on public.casino_presence from public, anon, authenticated;
revoke all on public.casino_join_requests from public, anon, authenticated;
revoke all on sequence public.casino_join_requests_id_seq from public, anon, authenticated;

-- The knobs, in one place.
create or replace function public.casino_join_cfg()
returns jsonb language sql immutable as $$
  select jsonb_build_object('ttl_s', 30, 'presence_s', 45, 'cooldown_s', 60, 'seat_wait_s', 180)
$$;

create or replace function public.casino_join_expire()
returns void language sql security definer set search_path = public as $$
  update public.casino_join_requests
     set status = 'expired', decided_at = coalesce(decided_at, now()),
         note = coalesce(note, case when status = 'pending' then 'timeout' else 'seat_wait' end)
   where (status = 'pending'
          and created_at < now() - make_interval(secs => (public.casino_join_cfg()->>'ttl_s')::int))
      or (status = 'accepted'
          and decided_at < now() - make_interval(secs => (public.casino_join_cfg()->>'seat_wait_s')::int));
$$;

-- Why p_req can't join p_host's p_game table right now (null = they can).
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
    return 'High Roller Room: Black Diamond, the Lord or the commissioner only';
  end if;
  if not t.private then
    select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
    if n >= t.max_seats then return 'table full'; end if;
  end if;
  return null;
end $$;

-- Seat the requester of an ACCEPTED request at the host's table, if the hand
-- boundaries allow it now. true = seated (or already was).
create or replace function public.casino_join_try_seat(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare r public.casino_join_requests; hs public.casino_seats; me public.casino_seats; t public.casino_tables;
        why text; n int; free_seat int;
begin
  select * into r from public.casino_join_requests where id = p_id for update;
  if r.id is null or r.status <> 'accepted' then return r.status = 'seated'; end if;
  perform pg_advisory_xact_lock(hashtext('casino_sit:' || r.game));
  hs := public.casino_my_seat(r.host, r.game);
  why := public.casino_join_why_not(r.requester, r.host, r.game);
  if why = 'already at that table' then
    update public.casino_join_requests set status = 'seated', seated_at = now() where id = r.id;
    return true;
  end if;
  if why is not null then
    update public.casino_join_requests set status = 'expired', note = why where id = r.id;
    return false;
  end if;
  select * into t from public.casino_tables where id = hs.table_id for update;
  -- the host's solo table opens up only between hands
  if t.private then
    if hs.riding > 0 or (r.game = 'blackjack' and t.phase = 'playing') or (r.game = 'race' and t.phase = 'racing') then
      return false;
    end if;
  end if;
  -- the requester leaves their own seat in this game only between hands
  me := public.casino_my_seat(r.requester, r.game);
  if me.id is not null and me.riding > 0 then return false; end if;
  if public.casino_my_room(r.requester) <> t.room
     and exists (select 1 from public.casino_seats s where s.user_id = r.requester and s.left_at is null and s.riding > 0) then
    return false;
  end if;

  if t.private then
    update public.casino_tables
       set private = false, max_seats = 6, updated_at = now(),
           phase_at = case when r.game = 'race' and t.phase = 'betting' then 'infinity'::timestamptz
                           when r.game = 'race' then t.phase_at else now() end
     where id = t.id returning * into t;
  end if;
  if public.casino_my_room(r.requester) <> t.room then
    update public.casino_seats set left_at = now() where user_id = r.requester and left_at is null;
    update public.casino_wallets set room = t.room where user_id = r.requester;
  elsif me.id is not null then
    update public.casino_seats set left_at = now() where id = me.id;
  end if;
  select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
  if n >= t.max_seats then
    update public.casino_join_requests set status = 'expired', note = 'table full' where id = r.id;
    return false;
  end if;
  select min(x) into free_seat from generate_series(1, t.max_seats) x
   where not exists (select 1 from public.casino_seats s where s.table_id = t.id and s.seat = x and s.left_at is null);
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, free_seat, r.game, r.requester, public.casino_name(r.requester));
  update public.casino_tables set updated_at = now() where id = t.id;
  update public.casino_join_requests set status = 'seated', seated_at = now(), table_id = t.id where id = r.id;
  return true;
end $$;

-- What the caller sees: who's playing what, requests waiting on them, and their own latest request.
create or replace function public.casino_join_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare playing jsonb; incoming jsonb; outgoing jsonb;
begin
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into playing from (
    select jsonb_build_object('id', p.id, 'name', public.casino_name(p.user_id), 'game', p.game,
             'room', public.casino_my_room(p.user_id), 'me', p.user_id = p_uid,
             'why_not', w.why, 'joinable', p.user_id <> p_uid and w.why is null) x
      from public.casino_presence p
      join public.casino_wallets wl on wl.user_id = p.user_id
      cross join lateral (select public.casino_join_why_not(p_uid, p.user_id, p.game) why) w
     where p.seen_at > now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int)
       and p.game in ('blackjack', 'race', 'holdem', 'slots', 'poker')) q;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', public.casino_name(r.requester), 'game', r.game,
           'expires_in', greatest(0, (public.casino_join_cfg()->>'ttl_s')::int
                                     - extract(epoch from now() - r.created_at)::int)) order by r.id), '[]'::jsonb)
    into incoming
    from public.casino_join_requests r where r.host = p_uid and r.status = 'pending';
  select jsonb_build_object('id', r.id, 'status', r.status, 'host', public.casino_name(r.host), 'game', r.game,
           'note', r.note)
    into outgoing
    from public.casino_join_requests r
   where r.requester = p_uid and r.created_at > now() - interval '5 minutes'
   order by r.id desc limit 1;
  return jsonb_build_object('playing', playing, 'incoming', incoming, 'outgoing', outgoing);
end $$;

-- Public: the page checks in (every few seconds) with the game tab it has open.
create or replace function public.casino_here(p_game text default 'lobby')
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; g text; rid bigint;
begin
  u := public.casino_require_loser();
  g := case when p_game in ('blackjack', 'race', 'holdem', 'slots', 'poker', 'leaderboard') then p_game else 'lobby' end;
  perform public.casino_join_expire();
  insert into public.casino_presence (user_id, game, seen_at) values (u, g, now())
  on conflict (user_id) do update set game = excluded.game, seen_at = now();
  for rid in select id from public.casino_join_requests
              where status = 'accepted' and (requester = u or host = u) loop
    begin
      perform public.casino_join_try_seat(rid);
    exception when others then
      update public.casino_join_requests set status = 'expired', note = left(sqlerrm, 120) where id = rid;
    end;
  end loop;
  return public.casino_join_view(u);
end $$;

-- Public: ask to join whoever is behind "Playing now" row p_presence.
create or replace function public.casino_join_request(p_presence bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; p public.casino_presence; why text; hn text;
begin
  u := public.casino_require_loser();
  perform pg_advisory_xact_lock(hashtext('casino_join:' || u::text));
  perform public.casino_join_expire();
  select * into p from public.casino_presence where id = p_presence
     and seen_at > now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int);
  if p.user_id is null then raise exception 'casino: they just left' using errcode = 'P0001'; end if;
  why := public.casino_join_why_not(u, p.user_id, p.game);
  if why is not null then raise exception 'casino: can''t join: %', why using errcode = 'P0001'; end if;
  if exists (select 1 from public.casino_join_requests where requester = u and status in ('pending', 'accepted')) then
    raise exception 'casino: you already have a request out' using errcode = 'P0001';
  end if;
  hn := public.casino_name(p.user_id);
  if exists (select 1 from public.casino_join_requests
              where requester = u and host = p.user_id and status in ('declined', 'expired')
                and coalesce(decided_at, created_at) > now() - make_interval(secs => (public.casino_join_cfg()->>'cooldown_s')::int)) then
    raise exception 'casino: % passed. Give it a minute.', hn using errcode = 'P0001';
  end if;
  insert into public.casino_join_requests (requester, host, game, table_id)
  values (u, p.user_id, p.game, (public.casino_my_seat(p.user_id, p.game)).table_id);
  return public.casino_join_view(u);
end $$;

-- Public: take back my pending request.
create or replace function public.casino_join_cancel()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_join_requests set status = 'cancelled', decided_at = now()
   where requester = u and status = 'pending';
  return public.casino_join_view(u);
end $$;

-- Public: the HOST answers. Anybody else gets 'no such request'.
create or replace function public.casino_join_answer(p_id bigint, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; r public.casino_join_requests; why text;
begin
  u := public.casino_require_loser();
  perform public.casino_join_expire();
  select * into r from public.casino_join_requests where id = p_id and host = u for update;
  if r.id is null then raise exception 'casino: no such request' using errcode = 'P0001'; end if;
  if r.status <> 'pending' then raise exception 'casino: that request already %', r.status using errcode = 'P0001'; end if;
  if not coalesce(p_accept, false) then
    update public.casino_join_requests set status = 'declined', decided_at = now() where id = r.id;
  else
    why := public.casino_join_why_not(r.requester, r.host, r.game);
    if why is not null then
      update public.casino_join_requests set status = 'expired', decided_at = now(), note = why where id = r.id;
      raise exception 'casino: can''t seat them: %', why using errcode = 'P0001';
    end if;
    update public.casino_join_requests set status = 'accepted', decided_at = now() where id = r.id;
    perform public.casino_join_try_seat(r.id);
  end if;
  return public.casino_join_view(u) || jsonb_build_object('answered',
    (select jsonb_build_object('id', id, 'status', status) from public.casino_join_requests where id = r.id));
end $$;

revoke execute on function public.casino_join_cfg() from public, anon, authenticated;
revoke execute on function public.casino_join_expire() from public, anon, authenticated;
revoke execute on function public.casino_join_why_not(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_join_try_seat(bigint) from public, anon, authenticated;
revoke execute on function public.casino_join_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_here(text) from public, anon;
revoke execute on function public.casino_join_request(bigint) from public, anon;
revoke execute on function public.casino_join_cancel() from public, anon;
revoke execute on function public.casino_join_answer(bigint, boolean) from public, anon;
grant execute on function public.casino_here(text) to authenticated;
grant execute on function public.casino_join_request(bigint) to authenticated;
grant execute on function public.casino_join_cancel() to authenticated;
grant execute on function public.casino_join_answer(bigint, boolean) to authenticated;
