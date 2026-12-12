-- Picky's Casino Las Vegas, the Players Clubs, the heist and Evil Picky's Casino,
-- and the $10 Million Club's door (Charlie, 2026-12-12).
--
-- VEGAS. Crossing 100,000 Picky Bucks gets an invitation (status 'invited').
-- Accepting it pays 50,000 (once per invitation: casino_vip.paid_invite, so a
-- double tap or a retry can't pay twice) and opens the Vegas room: every game,
-- the regular 50,000 cap, wins pay +2% on top of any Diamond tier (additive:
-- Diamond 5 -> 7, Black Diamond 10 -> 12). "Not now" is only the page: the
-- invitation stays while they're at or above 100,000.
-- KICKED OUT. "Their balance" is the wallet plus what's still riding on the
-- felt, so a bet never kicks anybody out; losing it does, once the hand
-- settles. Under 100,000 -> status 'out' (kick_no + 1), the room drops to the
-- main floor. The page shows the throw-out once per kick (kick_seen_no) and
-- then the curb: rob the casino (one try per kick, casino_rob) or go back.
-- Climbing back over 100,000 is a new invitation (and a new 50,000).
-- PLAYERS CLUBS. Accepting any Vegas trip once = Picky's Players Club for
-- life; robbing the casino once = Evil Picky's Players Club for life. Either
-- one: at exactly 0 with nothing riding, 1,000 lands by itself (no statement),
-- counted as a reload (broke_grants + 1), logged as 'players club auto-reload'.
-- Both clubs still pay once per bankruptcy (it's one wallet update).
-- THE HEIST. casino_rob: secure server-side roll (gen_random_uuid bytes),
-- success 20% (cfg). Success: +150,000 and straight into Evil Picky's Casino
-- (status 'evil', same 100,000 gate, wins pay -2% + tier: Diamond 3, Black 8,
-- never less than the stake back). Failure: the wallet is seized to 0 (logged
-- 'robbery failed'); a club member's bail (the auto-reload) follows at once.
-- THE $10 MILLION CLUB (room 'tenm'): open while wallet + riding >= 10,000,000.
-- No max bet, 100,000 minimum, no extra odds (cfg tenm_pct = 0).
-- Every rule is enforced here; the page only animates it. All names casino_*.

create table if not exists public.casino_vip (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  status        text not null default 'none' check (status in ('none', 'invited', 'vegas', 'evil', 'out')),
  invite_no     integer not null default 0,
  paid_invite   integer not null default 0,
  trips         integer not null default 0,
  kick_no       integer not null default 0,
  kick_from     text,
  kicked_at     timestamptz,
  kick_seen_no  integer not null default 0,
  curb_done_no  integer not null default 0,
  robbed_kick   integer not null default 0,
  club_at       timestamptz,
  evil_club_at  timestamptz,
  updated_at    timestamptz not null default now()
);
create table if not exists public.casino_rob_log (
  id              bigserial primary key,
  user_id         uuid not null references auth.users(id) on delete cascade,
  kick_no         integer not null,
  success         boolean not null,
  roll            double precision not null,
  odds            double precision not null,
  balance_before  bigint not null,
  at              timestamptz not null default now()
);
alter table public.casino_vip enable row level security;
alter table public.casino_rob_log enable row level security;
revoke all on public.casino_vip from public, anon, authenticated;
revoke all on public.casino_rob_log from public, anon, authenticated;
revoke all on sequence public.casino_rob_log_id_seq from public, anon, authenticated;

-- Every knob in one place.
create or replace function public.casino_vip_cfg()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'at', 100000, 'gift', 50000, 'vegas_pct', 2, 'evil_pct', -2,
    'club_name', 'Picky''s Players Club', 'evil_club_name', 'Evil Picky''s Players Club', 'club_reload', 1000,
    'rob_odds', 0.20, 'rob_loot', 150000,
    'tenm_at', 10000000, 'tenm_pct', 0, 'tenm_min', 100000)
$$;

-- Wallet plus money on the felt.
create or replace function public.casino_total(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select balance from public.casino_wallets where user_id = p_uid), 0) + public.casino_riding(p_uid)
$$;

-- A number in [0, 1) from the strong random source (gen_random_uuid: 48 random bits).
create or replace function public.casino_secure_roll()
returns double precision language sql volatile as $$
  select ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint / 281474976710656.0
$$;

-- Keep a player's VIP status in line with their money. Called (deferred) after
-- every wallet / seat / round change, and by the VIP RPCs. Never raises: a VIP
-- hiccup must never break a bet.
create or replace function public.casino_vip_sync(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; bal bigint; rid bigint;
        at_ bigint := (c->>'at')::bigint; which text;
begin
  select balance into bal from public.casino_wallets where user_id = p_uid;
  if bal is null then return; end if;
  rid := public.casino_riding(p_uid);
  tot := bal + rid;
  select * into v from public.casino_vip where user_id = p_uid for update;
  if v.user_id is null then
    if tot < at_ then return; end if;   -- nothing to track yet
    insert into public.casino_vip (user_id) values (p_uid) on conflict (user_id) do nothing;
    select * into v from public.casino_vip where user_id = p_uid for update;
  end if;
  if tot >= at_ then
    if v.status in ('none', 'out') then
      update public.casino_vip set status = 'invited', invite_no = invite_no + 1, updated_at = now() where user_id = p_uid;
    end if;
  else
    if v.status = 'invited' then
      update public.casino_vip set status = 'none', updated_at = now() where user_id = p_uid;
    elsif v.status in ('vegas', 'evil') then
      update public.casino_vip
         set status = 'out', kick_no = kick_no + 1, kick_from = v.status, kicked_at = now(), updated_at = now()
       where user_id = p_uid;
      -- off the VIP floor: empty VIP seats go, the room is the main floor again
      update public.casino_seats s set left_at = now()
        from public.casino_tables t
       where t.id = s.table_id and s.user_id = p_uid and s.left_at is null and s.riding = 0
         and t.room in ('vegas', 'evil');
      update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
    end if;
    -- the Players Clubs: broke (0, nothing riding) -> 1,000 by itself, counted as a reload
    if bal = 0 and rid = 0 and (v.club_at is not null or v.evil_club_at is not null) then
      which := case when v.club_at is not null then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', (c->>'club_reload')::bigint,
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;

create or replace function public.casino_vip_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.casino_vip_sync(new.user_id);
  return null;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_vip_wallet') then
    create constraint trigger casino_vip_wallet after insert or update of balance on public.casino_wallets
      deferrable initially deferred for each row execute function public.casino_vip_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_vip_seat') then
    create constraint trigger casino_vip_seat after insert or update of riding, left_at on public.casino_seats
      deferrable initially deferred for each row execute function public.casino_vip_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_vip_round') then
    create constraint trigger casino_vip_round after insert or update of bet, status on public.casino_rounds
      deferrable initially deferred for each row execute function public.casino_vip_trg();
  end if;
end $$;

-- Rooms. main: everyone; high: casino_high_ok; vegas / evil: that status and
-- 100,000+; tenm: 10,000,000+.
create or replace function public.casino_room_ok(p_uid uuid, p_room text)
returns boolean language sql stable security definer set search_path = public as $$
  select case p_room
    when 'main' then true
    when 'high' then public.casino_high_ok(p_uid)
    -- status is the truth (casino_vip_sync flips it as money moves), so a
    -- payout mid-hand never sees a half-settled total and loses its room
    when 'vegas' then coalesce((select status = 'vegas' from public.casino_vip where user_id = p_uid), false)
    when 'evil' then coalesce((select status = 'evil' from public.casino_vip where user_id = p_uid), false)
    when 'tenm' then public.casino_total(p_uid) >= (public.casino_vip_cfg()->>'tenm_at')::bigint
    else false end
$$;

create or replace function public.casino_my_room(p_uid uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case when public.casino_room_ok(p_uid, w.room) then w.room else 'main' end
    from (select coalesce((select room from public.casino_wallets where user_id = p_uid), 'main') as room) w
$$;

-- The odds change a room puts on top of the tier (percent of the winnings).
create or replace function public.casino_room_pct(p_room text)
returns int language sql stable as $$
  select case p_room when 'vegas' then (public.casino_vip_cfg()->>'vegas_pct')::int
                     when 'evil' then (public.casino_vip_cfg()->>'evil_pct')::int
                     when 'tenm' then (public.casino_vip_cfg()->>'tenm_pct')::int
                     else 0 end
$$;

-- Walk into (or out of) a room. Stands the player up from every table first;
-- refused while money is still out on one.
create or replace function public.casino_room(p_room text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_room is null or p_room not in ('main', 'high', 'vegas', 'evil', 'tenm') then
    raise exception 'casino: no such room' using errcode = 'P0001';
  end if;
  if not public.casino_room_ok(u, p_room) then
    raise exception '%', case p_room
      when 'high' then 'casino: Black Diamond only: 500 reloads'
      when 'vegas' then 'casino: Picky''s Casino Las Vegas is invitation only'
      when 'evil' then 'casino: Evil Picky''s Casino doesn''t take guests. You have to break in.'
      else 'casino: the $10 Million Club opens at 10,000,000 Picky Bucks' end using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;
  if exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_seats set left_at = now() where user_id = u and left_at is null;
  update public.casino_wallets set room = p_room where user_id = u;
  return jsonb_build_object('ok', true, 'room', public.casino_my_room(u), 'diamond', public.casino_diamond_view(u));
end $$;

-- Take a bet: 50,000 max except the High Roller Room and the $10 Million Club
-- (no max there; the Club's smallest bet is a diamond, 100,000).
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare rm text := public.casino_my_room(p_uid);
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and rm not in ('high', 'tenm')) then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room)' using errcode = 'P0001';
  end if;
  if rm = 'tenm' and p_bet < (public.casino_vip_cfg()->>'tenm_min')::bigint then
    raise exception 'casino: the $10 Million Club''s smallest bet is a diamond (100,000)' using errcode = 'P0001';
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $$;

-- A winning payout's odds change: tier + room (Vegas +2, Evil -2, ...), on the
-- winnings only, and a win never pays back less than its stake.
create or replace function public.casino_diamond_bonus(p_uid uuid, p_game text, p_delta bigint, p_note jsonb)
returns bigint
language plpgsql stable security definer set search_path = public
as $$
declare net bigint; pct int;
begin
  if p_delta is null or p_delta <= 0 or p_game is null or p_game not in ('slots', 'poker', 'blackjack', 'race') then
    return 0;
  end if;
  if coalesce(p_note->>'refund' = 'true', false) then return 0; end if;
  pct := coalesce((public.casino_tier(p_uid)->>'pct')::int, 0) + public.casino_room_pct(public.casino_my_room(p_uid));
  if pct = 0 then return 0; end if;
  net := public.casino_feed_net(row(9223372036854775807, p_uid, p_game, p_delta, 0, p_note, now())::public.casino_ledger);
  if net is null or net <= 0 then return 0; end if;
  if pct > 0 then return ceil(net * pct / 100.0)::bigint; end if;
  return -least(net, floor(net * (-pct) / 100.0)::bigint);
end $$;

-- Move chips (as 20261212080000), now folding in a negative odds change too.
create or replace function public.casino_apply(p_uid uuid, p_game text, p_delta bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare v bigint; bonus bigint := 0;
begin
  if p_delta > 0 then
    bonus := public.casino_diamond_bonus(p_uid, p_game, p_delta, p_note);
    if bonus <> 0 then
      p_delta := p_delta + bonus;
      p_note := coalesce(p_note, '{}'::jsonb) || jsonb_build_object('diamond_bonus', bonus,
                  'room', public.casino_my_room(p_uid));
    end if;
  end if;
  update public.casino_wallets
     set balance = balance + p_delta, updated_at = now()
   where user_id = p_uid and balance + p_delta >= 0
  returning balance into v;
  if v is null then
    if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
      raise exception 'casino: no wallet yet' using errcode = 'P0001';
    end if;
    raise exception 'casino: not enough Picky Bucks' using errcode = 'P0001';
  end if;
  if p_delta <> 0 then
    insert into public.casino_ledger (user_id, game, delta, balance_after, note)
    values (p_uid, p_game, p_delta, v, p_note);
  end if;
  return v;
end $$;

-- What the page needs about the VIP side.
create or replace function public.casino_vip_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; nm text; auto jsonb; rob jsonb;
begin
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then return null; end if;
  select * into v from public.casino_vip where user_id = p_uid;
  tot := public.casino_total(p_uid);
  nm := public.casino_name(p_uid);
  select jsonb_build_object('id', l.id, 'amount', l.delta, 'club', l.note->>'club') into auto
    from public.casino_ledger l where l.user_id = p_uid and l.game = 'broke' and l.note ? 'auto'
   order by l.id desc limit 1;
  select jsonb_build_object('id', r.id, 'kick_no', r.kick_no, 'success', r.success, 'seized', r.balance_before,
           'loot', case when r.success then (c->>'rob_loot')::bigint end) into rob
    from public.casino_rob_log r where r.user_id = p_uid order by r.id desc limit 1;
  return jsonb_build_object(
    'status', coalesce(v.status, 'none'), 'invite_no', coalesce(v.invite_no, 0),
    'paid', coalesce(v.paid_invite, 0) >= coalesce(v.invite_no, 0) and coalesce(v.invite_no, 0) > 0,
    'trips', coalesce(v.trips, 0), 'at', (c->>'at')::bigint, 'gift', (c->>'gift')::bigint,
    'vegas_pct', (c->>'vegas_pct')::int, 'evil_pct', (c->>'evil_pct')::int,
    'club', v.club_at is not null, 'club_name', c->>'club_name',
    'evil_club', v.evil_club_at is not null, 'evil_club_name', c->>'evil_club_name',
    'club_reload', (c->>'club_reload')::bigint,
    'kick', jsonb_build_object('no', coalesce(v.kick_no, 0), 'from', v.kick_from,
              'unseen', coalesce(v.kick_no, 0) > coalesce(v.kick_seen_no, 0),
              'curb', coalesce(v.status = 'out' and v.kick_no > v.curb_done_no, false),
              'can_rob', coalesce(v.status = 'out' and v.kick_no > v.robbed_kick, false)),
    'rob_odds', (c->>'rob_odds')::float, 'rob_loot', (c->>'rob_loot')::bigint, 'last_rob', rob,
    'last_auto', auto,
    'tenm', tot >= (c->>'tenm_at')::bigint, 'tenm_at', (c->>'tenm_at')::bigint, 'tenm_min', (c->>'tenm_min')::bigint,
    'total', tot, 'name', nm,
    'last_name', coalesce(nullif(regexp_replace(trim(nm), '^.*\s', ''), ''), nm));
end $$;

-- The page's Diamond / room block, now with the VIP side and each room's odds.
create or replace function public.casino_diamond_view(p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare w public.casino_wallets; t jsonb; rm text;
begin
  select * into w from public.casino_wallets where user_id = p_uid;
  if w.user_id is null then return null; end if;
  t := public.casino_tier(p_uid);
  rm := public.casino_my_room(p_uid);
  return jsonb_build_object(
    'unlocked', t is not null,
    'tier', t->>'key',
    'name', t->>'name',
    'pct', (t->>'pct')::int,
    'seen', case t->>'key' when 'black' then w.black_seen_at is not null else w.diamond_seen_at is not null end,
    'reloads', w.broke_grants,
    'granted', public.casino_diamond_granted(p_uid),
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', rm,
    'room_pct', public.casino_room_pct(rm),
    'high_ok', public.casino_high_ok(p_uid),
    'max_bet', case when rm in ('high', 'tenm') then null else public.casino_bet_cap() end,
    'min_bet', case when rm = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint else 1 end,
    'vip', public.casino_vip_view(p_uid),
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end);
end $$;

-- Joining a friend's table: the VIP rooms have the same door as walking in.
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

-- Public: accept the Vegas invitation. Pays the gift once per invitation.
create or replace function public.casino_vip_accept()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
  perform public.casino_vip_sync(u);
  select * into v from public.casino_vip where user_id = u for update;
  if v.user_id is null or v.status <> 'invited' then
    raise exception 'casino: no invitation right now' using errcode = 'P0001';
  end if;
  update public.casino_vip
     set status = 'vegas', trips = trips + 1, club_at = coalesce(club_at, now()), updated_at = now()
   where user_id = u;
  if v.paid_invite < v.invite_no then
    update public.casino_vip set paid_invite = v.invite_no where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_seats set left_at = now() where user_id = u and left_at is null;
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $$;

-- Public: the page showed kick-out number p_kick (the throw-out plays once).
create or replace function public.casino_vip_seen(p_kick int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_vip set kick_seen_no = greatest(kick_seen_no, least(coalesce(p_kick, 0), kick_no))
   where user_id = u;
  return jsonb_build_object('ok', true, 'diamond', public.casino_diamond_view(u));
end $$;

-- Public: on the curb, "Go back to the regular casino".
create or replace function public.casino_vip_back()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_vip set curb_done_no = kick_no, kick_seen_no = kick_no where user_id = u;
  return jsonb_build_object('ok', true, 'diamond', public.casino_diamond_view(u));
end $$;

-- The heist itself, with the roll passed in (internal: tests stack it; the
-- public casino_rob draws it).
create or replace function public.casino_rob_resolve(p_uid uuid, p_roll double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.casino_vip; c jsonb := public.casino_vip_cfg(); bal bigint; ok boolean; odds float;
begin
  select * into v from public.casino_vip where user_id = p_uid for update;
  if v.user_id is null or v.status <> 'out' or v.kick_no = 0 then
    raise exception 'casino: you have to get thrown out first' using errcode = 'P0001';
  end if;
  if v.robbed_kick >= v.kick_no then
    raise exception 'casino: one heist per throw-out' using errcode = 'P0001';
  end if;
  if public.casino_riding(p_uid) > 0 then
    raise exception 'casino: finish your hands first' using errcode = 'P0001';
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid for update;
  odds := (c->>'rob_odds')::float;
  ok := p_roll < odds;
  update public.casino_vip set robbed_kick = kick_no, curb_done_no = kick_no, kick_seen_no = kick_no, updated_at = now()
   where user_id = p_uid;
  insert into public.casino_rob_log (user_id, kick_no, success, roll, odds, balance_before)
  values (p_uid, v.kick_no, ok, p_roll, odds, bal);
  if ok then
    update public.casino_vip set status = 'evil', evil_club_at = coalesce(evil_club_at, now()), updated_at = now()
     where user_id = p_uid;
    perform public.casino_apply(p_uid, 'robbery', (c->>'rob_loot')::bigint,
      jsonb_build_object('robbery', 'success', 'kick', v.kick_no));
    update public.casino_seats set left_at = now() where user_id = p_uid and left_at is null;
    update public.casino_wallets set room = 'evil' where user_id = p_uid;
  else
    if bal > 0 then
      perform public.casino_apply(p_uid, 'robbery', -bal,
        jsonb_build_object('robbery', 'failed', 'what', 'robbery failed', 'kick', v.kick_no));
    end if;
  end if;
  perform public.casino_vip_sync(p_uid);   -- a club member's bail lands now, not at commit
  return jsonb_build_object('ok', true, 'success', ok, 'seized', case when ok then 0 else bal end,
    'loot', case when ok then (c->>'rob_loot')::bigint else 0 end,
    'balance', (select balance from public.casino_wallets where user_id = p_uid),
    'diamond', public.casino_diamond_view(p_uid));
end $$;

-- Public: try to rob the casino (one try per throw-out).
create or replace function public.casino_rob()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_rob_resolve(public.casino_require_loser(), public.casino_secure_roll());
end $$;

-- Public (like the Leaderboard): who wears which badge.
create or replace function public.casino_badges()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', (select t.team_id from public.teams t
                        where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1),
           'vegas', coalesce(v.status = 'vegas', false), 'evil', coalesce(v.status = 'evil', false),
           'club', v.club_at is not null, 'evil_club', v.evil_club_at is not null,
           'tenm', public.casino_total(w.user_id) >= (public.casino_vip_cfg()->>'tenm_at')::bigint)), '[]'::jsonb)
    from public.casino_wallets w left join public.casino_vip v on v.user_id = w.user_id
$$;

revoke execute on function public.casino_vip_cfg() from public, anon, authenticated;
revoke execute on function public.casino_total(uuid) from public, anon, authenticated;
revoke execute on function public.casino_secure_roll() from public, anon, authenticated;
revoke execute on function public.casino_vip_sync(uuid) from public, anon, authenticated;
revoke execute on function public.casino_vip_trg() from public, anon, authenticated;
revoke execute on function public.casino_room_ok(uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_my_room(uuid) from public, anon, authenticated;
revoke execute on function public.casino_room_pct(text) from public, anon, authenticated;
revoke execute on function public.casino_take_bet(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_diamond_bonus(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_apply(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_vip_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_diamond_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_rob_resolve(uuid, double precision) from public, anon, authenticated;
revoke execute on function public.casino_join_why_not(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_room(text) from public, anon;
revoke execute on function public.casino_vip_accept() from public, anon;
revoke execute on function public.casino_vip_seen(int) from public, anon;
revoke execute on function public.casino_vip_back() from public, anon;
revoke execute on function public.casino_rob() from public, anon;
grant execute on function public.casino_room(text) to authenticated;
grant execute on function public.casino_vip_accept() to authenticated;
grant execute on function public.casino_vip_seen(int) to authenticated;
grant execute on function public.casino_vip_back() to authenticated;
grant execute on function public.casino_rob() to authenticated;
revoke execute on function public.casino_badges() from public;
grant execute on function public.casino_badges() to anon, authenticated;
