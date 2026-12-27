-- Ask to join any table you see (Charlie, 2026-12-26: "I should be able to ask to join Brian's").
--
--   * casino_join_table(table): the page asks for the table it shows, so an old "who's here" answer can't hide the button.
--     casino_join_request (by presence row) stays for pages opened before this.
--   * A table that opened up because its player let somebody in has a host (casino_tables.host). While he sits there, the
--     limits of HIS room go for everybody (casino_seat_stake), and only people who may walk into his room can sit down
--     (casino_room_shut). Odds stay each player's own, and nobody's room changes. Every other shared table is as it was
--     (20261223210000: each player's own limits, any room).
--   * Test players ("zz ...", or let in as a test) and real players (casino_is_test) don't see each other: who's here, asking, the seat
--     casino_sit picks, the feed, the Leaderboard, Picky's Ten.
--
-- Additive and re-runnable. Functions that existed are copies of what was live on 2026-12-26 plus the marked lines.
-- Tests: tools/casino/run.sh join ask_join play_together

alter table public.casino_tables add column if not exists host uuid references auth.users(id) on delete set null;
alter table public.casino_seats add column if not exists limit_room text;   -- the limits the bet on the felt went in under (null: his own room's)

-- The room whose limits a table goes by, while its host sits there. Null: no host, everybody plays by their own room.
create or replace function public.casino_table_room(p_table bigint) returns text language sql stable security definer set search_path = public as $$
  select public.casino_my_room(t.host) from public.casino_tables t
   where t.id = p_table and t.host is not null and not t.private
     and exists (select 1 from public.casino_seats s where s.table_id = t.id and s.user_id = t.host and s.left_at is null)
$$;

-- A room's limits, as casino_take_bet has them. max null: no max.
create or replace function public.casino_room_limits(p_room text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('room', p_room,
    'min', case when p_room = 'club100' then (public.casino_club100_cfg()->>'min')::bigint
                when p_room = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint
                when p_room in ('vegas', 'evil') then (public.casino_vip_cfg()->>'vip_min')::bigint else 1 end,
    'max', case when not public.casino_room_nomax(p_room) then public.casino_bet_cap() end)
$$;

-- What the page shows a player at this table: the host's limits, or null when they're his own room's anyway.
create or replace function public.casino_table_limits(p_table bigint, p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select public.casino_room_limits(r) from public.casino_table_room(p_table) r where r is not null and r <> public.casino_my_room(p_uid)
$$;

-- Why this room is shut to him, in a few words (null: he may walk in).
create or replace function public.casino_room_shut(p_uid uuid, p_room text) returns text language sql stable security definer set search_path = public as $$
  select case when p_room is null or public.casino_room_ok(p_uid, p_room) then null
    else case p_room when 'tenm' then 'the $10 Million Club takes 10,000,000 Picky Bucks' when 'vegas' then 'Vegas is invitation only'
      when 'high' then 'the High Roller Room is Black Diamond only' when 'evil' then 'Evil Picky''s doesn''t take guests' when 'club100' then 'the $100 Million Club takes 100,000,000 Picky Bucks' else 'that room is members only' end end
$$;

create or replace function public.casino_seat_stake(p_seat_id bigint, p_amount bigint, p_note jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.casino_seats; b bigint; rm text; lim text; l jsonb;
begin
  select * into s from public.casino_seats where id = p_seat_id and left_at is null for update;
  if s.id is null then raise exception 'casino: not seated' using errcode = 'P0001'; end if;
  rm := public.casino_my_room(s.user_id);   -- before the chips leave the wallet
  -- 2026-12-26: at a host's table his room's limits; what rides on a bet goes by the limits that bet went in under
  lim := case when s.riding = 0 then public.casino_table_room(s.table_id) else s.limit_room end;
  if lim is null or s.game = 'holdem' then
    b := public.casino_take_bet(s.user_id, s.game, p_amount, p_note);
  else
    l := public.casino_room_limits(lim);
    if p_amount is null or p_amount < 1 or p_amount > (l->>'max')::bigint then
      raise exception 'casino: bets at this table are 1 to %', to_char(coalesce((l->>'max')::bigint, 50000), 'FM999,999,999') using errcode = 'P0001';
    end if;
    if p_amount < (l->>'min')::bigint and not (s.game = 'blackjack' and coalesce(p_note->>'kind', 'bet') <> 'bet') then
      raise exception 'casino: the smallest bet at this table is %', to_char((l->>'min')::bigint, 'FM999,999,999') using errcode = 'P0001';
    end if;
    b := public.casino_apply(s.user_id, s.game, -p_amount, p_note);
  end if;
  update public.casino_seats set riding = riding + p_amount, bet_room = case when riding = 0 then rm else bet_room end, limit_room = lim where id = s.id;
  return b;
end $function$;

create or replace function public.casino_join_why_not(p_req uuid, p_host uuid, p_game text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare hs public.casino_seats; t public.casino_tables; n int; shut text;
begin
  if p_req = p_host then return 'that''s you'; end if;
  if p_game not in ('blackjack', 'race', 'holdem') then return 'not a table game'; end if;
  if public.casino_is_test(p_req) <> public.casino_is_test(p_host) then return 'not at a table'; end if;   -- 2026-12-26
  hs := public.casino_my_seat(p_host, p_game);
  if hs.id is null then return 'not at a table'; end if;
  select * into t from public.casino_tables where id = hs.table_id;
  if exists (select 1 from public.casino_seats s where s.table_id = t.id and s.user_id = p_req and s.left_at is null) then
    return 'already at that table';
  end if;
  if p_game = 'holdem' and t.private then return 'playing Picky''s bots'; end if;
  shut := public.casino_room_shut(p_req, case when t.private then public.casino_my_room(p_host) else public.casino_table_room(t.id) end);   -- 2026-12-26
  if shut is not null then return shut; end if;
  if not t.private then
    select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
    if n >= t.max_seats then return 'table full'; end if;
  end if;
  return null;
end $function$;

create or replace function public.casino_join_try_seat(p_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  select * into hs from public.casino_seats where id = hs.id;   -- again: his own bet may just have landed
  if hs.left_at is not null then return false; end if;
  -- the host's solo table opens up only between hands
  if t.private then
    if hs.riding > 0 or (r.game = 'blackjack' and t.phase = 'playing') or (r.game = 'race' and t.phase = 'racing') then
      return false;
    end if;
  end if;
  -- the requester leaves their own seat in this game only between hands (a bet going in lands first)
  perform 1 from public.casino_seats where user_id = r.requester and left_at is null order by id for update;
  me := public.casino_my_seat(r.requester, r.game);
  if me.id is not null and me.riding > 0 then return false; end if;

  if t.private then
    update public.casino_tables
       set private = false, max_seats = 6, updated_at = now(), host = r.host,   -- host: 2026-12-26
           phase_at = case when r.game = 'race' and t.phase = 'betting' then 'infinity'::timestamptz
                           when r.game = 'race' then t.phase_at else now() end
     where id = t.id returning * into t;
  end if;
  if me.id is not null then
    update public.casino_seats set left_at = now() where id = me.id and riding = 0;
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
end $function$;

create or replace function public.casino_sit(p_game text, p_solo boolean DEFAULT false, p_table bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; me public.casino_seats; t public.casino_tables; free_seat int; rm text; tst boolean; shut text;
begin
  u := public.casino_require_loser();
  if p_game is null or p_game not in ('blackjack', 'holdem', 'race') then
    raise exception 'casino: no such table game' using errcode = 'P0001';
  end if;
  if p_solo and p_game = 'holdem' then
    raise exception 'casino: hold''em needs at least two players' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('casino_sit:' || p_game));
  rm := public.casino_my_room(u);
  me := public.casino_my_seat(u, p_game);
  if me.id is not null then
    if (p_table is not null and p_table <> me.table_id)
       or (p_solo and not (select private from public.casino_tables where id = me.table_id))
       or (not p_solo and p_table is null and (select private from public.casino_tables where id = me.table_id)) then
      raise exception 'casino: leave your table first' using errcode = 'P0001';
    end if;
    update public.casino_seats set last_seen = now() where id = me.id;
    return jsonb_build_object('table_id', me.table_id, 'seat', me.seat, 'solo',
      (select private from public.casino_tables where id = me.table_id),
      'room', (select room from public.casino_tables where id = me.table_id));
  end if;

  perform public.casino_open_check(p_game);
  if not coalesce(p_solo, false) then perform public.casino_open_check('floor'); end if;
  if p_solo then
    insert into public.casino_tables (game, private, max_seats, room) values (p_game, true, 1, rm) returning * into t;
  elsif p_table is not null then
    select * into t from public.casino_tables where id = p_table and game = p_game for update;
    if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
    if t.private or (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      raise exception 'casino: table full' using errcode = 'P0001';
    end if;
    shut := public.casino_room_shut(u, public.casino_table_room(t.id));   -- 2026-12-26: a host's table takes who his room takes
    if shut is not null then raise exception 'casino: %', shut using errcode = 'P0001'; end if;
  else
    tst := public.casino_is_test(u);
    select tt.* into t from public.casino_tables tt
     where tt.game = p_game and not tt.private
       and (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) < tt.max_seats
       -- 2026-12-26: not to a table with a host (his limits, his room), and test players sit with test players
       and public.casino_table_room(tt.id) is null
       and not exists (select 1 from public.casino_seats s where s.table_id = tt.id and s.left_at is null and public.casino_is_test(s.user_id) <> tst)
     order by (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) desc, tt.id
     limit 1
     for update of tt;
    if t.id is not null
       and (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      t := null;
    end if;
    if t.id is null then
      insert into public.casino_tables (game, private, max_seats, room) values (p_game, false, 6, rm) returning * into t;
    end if;
  end if;

  select min(n) into free_seat from generate_series(1, t.max_seats) n
   where not exists (select 1 from public.casino_seats s where s.table_id = t.id and s.seat = n and s.left_at is null);
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, free_seat, p_game, u, public.casino_name(u));
  update public.casino_tables set updated_at = now(), host = case when public.casino_table_room(id) is not null then host end where id = t.id;   -- a host who left isn't it any more
  return jsonb_build_object('table_id', t.id, 'seat', free_seat, 'solo', t.private, 'room', t.room);
end $function$;

-- Asking, once who's being asked is known: one open request, a minute's rest after a no.
create or replace function public.casino_join_ask(u uuid, p_host uuid, p_game text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare why text; hn text;
begin
  why := public.casino_join_why_not(u, p_host, p_game);
  if why is not null then raise exception 'casino: can''t join: %', why using errcode = 'P0001'; end if;
  if exists (select 1 from public.casino_join_requests where requester = u and status in ('pending', 'accepted')) then
    raise exception 'casino: you already have a request out' using errcode = 'P0001';
  end if;
  hn := public.casino_name(p_host);
  if exists (select 1 from public.casino_join_requests
              where requester = u and host = p_host and status in ('declined', 'expired')
                and coalesce(decided_at, created_at) > now() - make_interval(secs => (public.casino_join_cfg()->>'cooldown_s')::int)) then
    raise exception 'casino: % passed. Give it a minute.', hn using errcode = 'P0001';
  end if;
  insert into public.casino_join_requests (requester, host, game, table_id)
  values (u, p_host, p_game, (public.casino_my_seat(p_host, p_game)).table_id);
  return public.casino_join_view(u);
end $$;

-- Public: ask whoever sits at this solo table. His page must have checked in (or his table asked for its state) lately.
create or replace function public.casino_join_table(p_table bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; s public.casino_seats;
begin
  u := public.casino_require_loser();
  perform public.casino_open_check('floor');
  perform pg_advisory_xact_lock(hashtext('casino_join:' || u::text));
  perform public.casino_join_expire();
  select x.* into s from public.casino_seats x join public.casino_tables t on t.id = x.table_id
   where x.table_id = p_table and x.left_at is null order by (x.user_id = t.host) desc nulls last, x.seat limit 1;
  if s.id is null or greatest(s.last_seen, (select seen_at from public.casino_presence where user_id = s.user_id))
       < now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int) then
    raise exception 'casino: they just left' using errcode = 'P0001';
  end if;
  return public.casino_join_ask(u, s.user_id, s.game);
end $$;

create or replace function public.casino_join_request(p_presence bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; p public.casino_presence;
begin
  u := public.casino_require_loser();
  perform public.casino_open_check('floor');
  perform pg_advisory_xact_lock(hashtext('casino_join:' || u::text));
  perform public.casino_join_expire();
  select * into p from public.casino_presence where id = p_presence
     and seen_at > now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int);
  if p.user_id is null then raise exception 'casino: they just left' using errcode = 'P0001'; end if;
  return public.casino_join_ask(u, p.user_id, p.game);
end $function$;

create or replace function public.casino_join_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tst boolean := public.casino_is_test(p_uid); playing jsonb; incoming jsonb; outgoing jsonb;
begin
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into playing from (
    select jsonb_build_object('id', p.id, 'name', public.casino_name(p.user_id), 'game', p.game,
             'room', public.casino_my_room(p.user_id), 'me', p.user_id = p_uid,
             'why_not', w.why, 'joinable', p.user_id <> p_uid and w.why is null,
             'table', t.id, 'solo', t.private,
             'seats', case when t.id is null then null
                           else (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) end,
             'max', t.max_seats) x
      from public.casino_presence p
      join public.casino_wallets wl on wl.user_id = p.user_id
      cross join lateral (select public.casino_join_why_not(p_uid, p.user_id, p.game) why) w
      left join lateral (select ct.* from public.casino_seats hs join public.casino_tables ct on ct.id = hs.table_id
                          where hs.user_id = p.user_id and hs.game = p.game and hs.left_at is null
                            and p.game in ('blackjack', 'race', 'holdem') limit 1) t on true
     where p.seen_at > now() - make_interval(secs => (public.casino_join_cfg()->>'presence_s')::int)
       and p.game in ('blackjack', 'race', 'holdem', 'slots', 'poker')
       and public.casino_is_test(p.user_id) = tst) q;   -- 2026-12-26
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
end $function$;

create or replace function public.casino_bj_view(p_table bigint, p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.casino_tables; me public.casino_seats; ts public.casino_seats; bal bigint; phase text; dealer int[];
        rules jsonb := public.casino_bj_rules(); turn_ends timestamptz;
        nb int; ends timestamptz; a int; h jsonb; cards int[]; mine boolean; nh int; st jsonb; len int; pos int;
        can jsonb := jsonb_build_object('bet', false, 'hit', false, 'stand', false, 'double', false, 'split', false,
                                        'surrender', false, 'insurance', false, 'no_insurance', false, 'even_money', false);
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = t.id and user_id = p_uid and left_at is null;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  phase := case when t.phase = 'waiting' then 'betting' else t.phase end;
  dealer := public.casino_bj_ints(t.state->'dealer');
  mine := me.id is not null and (me.state->>'hand')::int = t.hand_no and t.hand_no > 0;
  st := t.state;
  if phase = 'betting' then
    select count(*) into nb from public.casino_seats
     where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1;
    if nb > 0 and not t.private then ends := t.phase_at + interval '12 seconds'; end if;
    if me.id is not null and (me.state->>'hand')::int is distinct from t.hand_no + 1 and bal >= 1 then
      can := can || '{"bet": true}';
    end if;
  elsif phase = 'insurance' then
    if not t.private then ends := t.phase_at + make_interval(secs => (rules->>'insurance_secs')::int + public.casino_bj_deal_secs(t.id)); end if;
    if mine and me.state->'ins' = 'null'::jsonb then
      h := me.state->'hands'->0;
      cards := public.casino_bj_ints(h->'cards');
      can := can || jsonb_build_object('no_insurance', true,
        'insurance', bal >= (h->>'bet')::bigint / 2 and (h->>'bet')::bigint / 2 >= 1 and not public.casino_bj_natural(cards),
        'even_money', public.casino_bj_natural(cards));
    end if;
  elsif phase = 'playing' then
    ts := public.casino_bj_turn(t.id, t.hand_no);
    a := case when mine and ts.id = me.id then public.casino_bj_seat_active(me.state) end;
    if not t.private and ts.id is not null then
      turn_ends := public.casino_bj_turn_at(t.id) + make_interval(secs => public.casino_bj_turn_secs());
      ends := turn_ends;
    end if;
    if a is not null then
      h := me.state->'hands'->a;
      cards := public.casino_bj_ints(h->'cards');
      nh := jsonb_array_length(me.state->'hands');
      can := can || jsonb_build_object(
        'hit', true,
        'stand', true,
        'double', cardinality(cards) = 2 and not coalesce((h->>'split_aces')::boolean, false)
                  and (not coalesce((h->>'split')::boolean, false) or (rules->>'das')::boolean)
                  and bal >= (h->>'bet')::bigint,
        'split', public.casino_bj_can_split2(h, nh) and bal >= (h->>'bet')::bigint,
        'surrender', (rules->>'surrender')::boolean and cardinality(cards) = 2 and nh = 1
                     and not coalesce((h->>'split')::boolean, false));
    end if;
  elsif phase = 'done' then
    ends := t.phase_at + make_interval(secs => public.casino_bj_done_secs(t.id));
  end if;
  len := coalesce(jsonb_array_length(st->'deck'), 0);
  pos := coalesce((st->>'pos')::int, 0);

  return jsonb_build_object(
    'table_id', t.id,
    'solo', t.private,
    'limits', public.casino_table_limits(t.id, p_uid),   -- 2026-12-26
    'phase', phase,
    'phase_ends_at', ends,
    'hand_no', t.hand_no,
    'server_now', now(),
    'turn_seat', ts.seat,
    'turn_ends_at', turn_ends,
    'turn_secs', public.casino_bj_turn_secs(),
    'bet_secs', 12,
    'insurance_secs', (rules->>'insurance_secs')::int,
    'rules', rules - 'pp' - 't3' || jsonb_build_object('pp', rules->'pp', 't3', rules->'t3'),
    'shoe', jsonb_build_object('decks', (rules->>'decks')::int, 'total', len, 'left', greatest(len - pos, 0),
              'dealt', pos, 'cut', st->'cut', 'shoe_no', coalesce((st->>'shoe_no')::int, 0),
              'past_cut', st->>'cut' is not null and pos >= (st->>'cut')::int,
              'new_shoe', coalesce((st->>'new_shoe')::boolean, false),
              'discards', case when phase in ('playing', 'insurance') then coalesce((st->>'hand_pos')::int, 0) else pos end),
    'dealer', case
      when t.hand_no = 0 or cardinality(dealer) = 0 then jsonb_build_object('cards', '[]'::jsonb, 'total', 0)
      when phase in ('playing', 'insurance') then jsonb_build_object('cards', jsonb_build_array(dealer[1], null), 'total', public.casino_bj_total(dealer[1:1]))
      else jsonb_build_object('cards', to_jsonb(dealer), 'total', public.casino_bj_total(dealer),
                              'blackjack', public.casino_bj_natural(dealer)) end,
    'seats', coalesce((
      select jsonb_agg(jsonb_build_object(
        'seat', s.seat,
        'name', s.name,
        'me', s.user_id = p_uid,
        'stack', (select w.balance from public.casino_wallets w where w.user_id = s.user_id),
        'locked', coalesce((s.state->>'hand')::int = t.hand_no + 1, false),
        'turn', ts.id is not null and s.id = ts.id,
        'bet', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1)
                    then coalesce((s.state->>'bet')::bigint, 0) else 0 end,
        'side', case when (s.state->>'hand')::int in (t.hand_no, t.hand_no + 1) then coalesce(s.state->'side', '{}'::jsonb) else '{}'::jsonb end,
        'side_res', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'side_res' else null end,
        'insurance', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins' else null end,
        'ins_payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'ins_payout' else null end,
        'last_act', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 then s.state->'last_act' else null end,
        'hands', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                      then coalesce((select jsonb_agg(public.casino_bj_hand_view(x) order by n)
                                       from jsonb_array_elements(s.state->'hands') with ordinality q(x, n)), '[]'::jsonb)
                      else '[]'::jsonb end,
        'active', case when phase = 'playing' and (s.state->>'hand')::int = t.hand_no
                       then public.casino_bj_seat_active(s.state) end,
        'payout', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0
                       then coalesce(s.state->'payout', 'null'::jsonb) else 'null'::jsonb end,
        'net', case when (s.state->>'hand')::int = t.hand_no and t.hand_no > 0 and jsonb_typeof(s.state->'payout') = 'number'
                    then (s.state->>'payout')::bigint
                         - (select coalesce(sum((x->>'bet')::bigint), 0) from jsonb_array_elements(s.state->'hands') x)
                         - coalesce((s.state->>'ins')::bigint, 0)
                         - coalesce((s.state->'side'->>'pp')::bigint, 0) - coalesce((s.state->'side'->>'t3')::bigint, 0) end)
        order by s.seat)
        from public.casino_seats s where s.table_id = t.id and s.left_at is null), '[]'::jsonb),
    'can', can,
    'balance', bal);
end $function$;

create or replace function public.casino_race_view(p_table bigint, p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.casino_tables; bets jsonb; lr jsonb; me public.casino_seats;
begin
  select * into t from public.casino_tables where id = p_table;
  select * into me from public.casino_seats where table_id = p_table and user_id = p_uid and left_at is null;
  if t.phase = 'betting' then
    select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid,
             'horse', (public.casino_race_seat_bets(s.state)->0->'horses'->>0)::int,
             'bets', public.casino_race_seat_bets(s.state), 'bet', s.riding,
             'ready', coalesce((s.state->>'ready')::boolean, false), 'payout', null) order by s.seat), '[]'::jsonb)
      into bets
      from public.casino_seats s
     where s.table_id = t.id and s.left_at is null and s.riding > 0 and (s.state->>'race_no')::int = t.hand_no;
  else
    select coalesce(jsonb_agg((r - 'uid' - 'seat_id') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
      into bets from jsonb_array_elements(coalesce(t.state->'results', '[]'::jsonb)) r;
  end if;
  lr := t.state->'last_result';
  if jsonb_typeof(lr) = 'object' then
    lr := lr || jsonb_build_object('bets', (
      select coalesce(jsonb_agg((r - 'uid' - 'seat_id') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
        from jsonb_array_elements(coalesce(lr->'bets', '[]'::jsonb)) r));
  else
    lr := null;
  end if;
  return jsonb_build_object(
    'table_id', t.id, 'solo', t.private, 'phase', t.phase, 'limits', public.casino_table_limits(t.id, p_uid),   -- limits: 2026-12-26
    'phase_ends_at', case when t.phase_at = 'infinity' then null else t.phase_at end,
    'server_now', now(), 'race_no', t.hand_no, 'race_secs', 64,
    'horses', t.state->'horses',
    'odds', coalesce(t.state->'odds', case when t.state->'horses' is not null then public.casino_race_odds(t.state->'horses') end),
    'seed', case when t.phase = 'betting' then null else t.state->'seed' end,
    'order', case when t.phase = 'betting' then null else t.state->'order' end,
    'settled', not coalesce((t.state->>'unsettled')::boolean, false),
    'bets', bets,
    'seats', (select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid,
                'stack', (select w.balance from public.casino_wallets w where w.user_id = s.user_id))
                order by s.seat), '[]'::jsonb)
                from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'seat_count', (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'my_seat', me.seat, 'riding', coalesce(me.riding, 0),
    'last_result', lr,
    'balance', (select balance from public.casino_wallets where user_id = p_uid));
end $function$;

create or replace function public.casino_feed()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare tst boolean := public.casino_is_test(auth.uid());
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at, 'net', l.net,
                                        'kind', case when l.game = 'promo' and l.note->>'kind' = 'nye' then 'nye' end)
                     order by l.id desc)
      from (select c.*, case when c.game in ('slots', 'roulette', 'craps', 'poker', 'blackjack', 'race', 'plinko', 'rocket') then public.casino_feed_net(c) end as net from public.casino_ledger c
             where (tst or not public.casino_is_test(c.user_id)) and (c.game in ('welcome', 'broke')   -- first line: 2026-12-26
                -- a big payout (stake included) that actually won something. Hold'em
                -- credits are cash-outs of a stack, not wins, so they stay off the
                -- feed; refunds (a changed race bet) and pushes are not wins either.
                or (c.delta >= 1000 and c.game <> 'holdem'
                    and c.game <> 'bug'
                    and not coalesce(c.note->>'refund' = 'true', false)
                    and public.casino_feed_net(c) > 0))
             order by c.id desc limit 15) l), '[]'::jsonb);
end $function$;

create or replace function public.casino_leaderboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with lord as (select l.user_id from public.casino_lord l where l.active),
  boss as (select distinct t.user_id from public.teams t where t.commissioner is true and t.user_id is not null),
  -- casino_feed_net() word for word, but blackjack and racing add up a hand's earlier rows in one pass over the ledger:
  -- asked row by row, that was 4 seconds a call
  hands as (
    select c.user_id, c.delta, c.note,
           case when c.game = 'blackjack' then c.note->>'table' else c.note->>'table_id' end as tbl,
           case when c.game = 'blackjack' then c.note->>'hand' else c.note->>'race_no' end as hand,
           sum(c.delta) over (partition by c.user_id, c.game,
               case when c.game = 'blackjack' then c.note->>'table' else c.note->>'table_id' end,
               case when c.game = 'blackjack' then c.note->>'hand' else c.note->>'race_no' end
             order by c.id rows between unbounded preceding and 1 preceding) as before
      from public.casino_ledger c where c.game in ('blackjack', 'race')),
  wins as (
    select z.user_id, max(z.net) as best from (
      select c.user_id, public.casino_feed_net(c) as net
        from public.casino_ledger c
       where c.delta > 0 and c.game in ('slots', 'poker') and not coalesce(c.note->>'refund' = 'true', false)
      union all
      select h.user_id, h.delta + case when h.tbl is null or h.hand is null then 0 else coalesce(h.before, 0) end
        from hands h where h.delta > 0 and not coalesce(h.note->>'refund' = 'true', false)) z
     group by z.user_id),
  peaks as (select c.user_id, max(c.balance_after) as peak from public.casino_ledger c group by c.user_id),
  plays as (
    select c.user_id, jsonb_build_object(
        'blackjack', count(distinct case when c.game = 'blackjack' then (c.note->>'table') || ':' || (c.note->>'hand') end),
        'slots', count(*) filter (where c.game = 'slots'),
        'poker', count(*) filter (where c.game = 'poker' and coalesce(c.note->>'what', 'deal') = 'deal'),
        'holdem', count(distinct case when c.game = 'holdem' then coalesce(c.note->>'table', c.id::text) end),
        'race', count(distinct case when c.game = 'race' then (c.note->>'table_id') || ':' || (c.note->>'race_no') end)) as n
      from public.casino_ledger c
     where c.delta < 0 and c.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
     group by c.user_id),
  rows as (
    select w.user_id, public.casino_total(w.user_id) as balance, w.broke_grants,
           greatest(w.balance, coalesce(p.peak, 0)) as peak,
           greatest(coalesce(x.best, 0), 0) as best,
           coalesce(pl.n, '{"blackjack": 0, "slots": 0, "poker": 0, "holdem": 0, "race": 0}'::jsonb) as plays,
           public.casino_name(w.user_id) as name,
           (select t.team_id from public.teams t
             where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1) as team_id
      from public.casino_wallets w
      left join peaks p on p.user_id = w.user_id
      left join wins x on x.user_id = w.user_id
      left join plays pl on pl.user_id = w.user_id
     where public.casino_is_test(auth.uid()) or not public.casino_is_test(w.user_id))   -- 2026-12-26
  select jsonb_build_object(
    'lord_at', 1000000,
    'diamond_at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'lord', public.casino_lord_view(auth.uid()),
    'house', public.casino_house(),
    'players', coalesce(jsonb_agg(jsonb_build_object(
        'rank', r.rk, 'team_id', r.team_id, 'name', r.name, 'balance', r.balance, 'peak', r.peak,
        'broke', r.broke_grants, 'biggest_win', r.best,
        'progress', least(100, round(r.balance * 100.0 / 1000000, 2)),
        'is_lord', exists (select 1 from lord where lord.user_id = r.user_id),
        'commissioner', exists (select 1 from boss where boss.user_id = r.user_id),
        'diamond', public.casino_is_diamond(r.user_id),
        'tier', public.casino_tier(r.user_id)->>'key',
        'plays', r.plays,
        'is_me', auth.uid() is not null and r.user_id = auth.uid())
      order by r.rk, r.name), '[]'::jsonb))
  from (select rows.*, rank() over (order by balance desc) as rk from rows) r;
$function$;

create or replace function public.casino_ten_board(p_day date) returns table (user_id uuid, score bigint, place int, log jsonb, finished_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.user_id, r.stack, (rank() over (order by r.stack desc))::int, r.log, r.finished_at from casino_ten_runs r where r.day = p_day and r.finished_at is not null
     and (casino_is_test(auth.uid()) or not casino_is_test(r.user_id))   -- 2026-12-26
$$;

create or replace function public.casino_ten_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb := casino_ten_cfg(); d date := casino_ten_day(); r casino_ten_runs; last date; out_ jsonb;
begin
  if not casino_fun_on('ten') then return '{"on": false}'; end if;
  select * into r from casino_ten_runs where day = d and user_id = p_uid;
  out_ := jsonb_build_object('on', true, 'day', d, 'rules', c,
    'ends_at', ((d + 1)::timestamp + interval '5 hours') at time zone 'America/Chicago',
    'finished', (select count(*) from casino_ten_board(d)));
  if r.user_id is not null then
    out_ := out_ || jsonb_build_object('me', jsonb_build_object('stack', r.stack, 'hand_no', r.hand_no, 'done', r.finished_at is not null, 'log', r.log,
      'live', case when r.live is not null then jsonb_build_object('dealer', jsonb_build_array(r.live->'dealer'->0), 'active', casino_bj_seat_active(r.live),
        'hands', (select jsonb_agg(casino_bj_hand_view(h) order by n) from jsonb_array_elements(r.live->'hands') with ordinality q(h, n)), 'can', casino_ten_can(r.live, r.stack)) end));
  end if;
  -- nobody sees the others' cards or scores before their own ten are played
  if r.finished_at is not null then
    out_ := out_ || jsonb_build_object('board', (select jsonb_agg(jsonb_build_object('name', casino_name(b.user_id), 'score', b.score, 'place', b.place, 'me', b.user_id = p_uid, 'log', b.log)
      order by b.place, b.finished_at) from casino_ten_board(d) b));
  end if;
  -- the last day somebody finished one
  select max(x.day) into last from casino_ten_runs x where x.day < d and x.day >= d - 7 and x.finished_at is not null;
  if last is not null then
    out_ := out_ || jsonb_build_object('last', jsonb_build_object('day', last, 'yesterday', last = d - 1, 'players', (select count(*) from casino_ten_board(last)),
      'score', (select max(b.score) from casino_ten_board(last) b),
      'winners', (select jsonb_agg(casino_name(b.user_id) order by b.finished_at) from casino_ten_board(last) b where b.place = 1),
      'my_place', (select b.place from casino_ten_board(last) b where b.user_id = p_uid)));
  end if;
  return out_;
end $function$;

-- The casino's own database closes new functions by itself; football's doesn't.
revoke execute on function public.casino_table_room(bigint), public.casino_room_limits(text), public.casino_table_limits(bigint, uuid),
  public.casino_room_shut(uuid, text), public.casino_join_ask(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_join_table(bigint) from public, anon;
grant execute on function public.casino_join_table(bigint) to authenticated;
