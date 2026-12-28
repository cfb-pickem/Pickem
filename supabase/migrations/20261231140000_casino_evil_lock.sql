-- Locked in Evil Picky's Casino for a while (Charlie, 2026-12-27: "punished to 1 day in evil Picky's casino and you can't
-- leave for 24 hours", then "it should happen next time they try to play a game a security cut scene"). One row per lock. Armed:
-- the next time he tries to play anything, that bet is refused, the clock starts and the page plays the scene. It's on while now()
-- is before "until" and nobody let him out, so it ends by itself.
-- Everything else (casino_vip's status, the wallet's room, the chips) carries on underneath by the normal rules and is what
-- he comes back to. Nothing is paid or taken. On and off: tools/casino/evil-lock.sh
set local lock_timeout = '5s';

create table if not exists public.casino_evil_locks (
  id bigint generated always as identity primary key,
  key text not null unique,                 -- the same key again changes nothing
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  why text not null default '',             -- one line above it
  say text not null default '',             -- what Picky says on the card
  hours numeric not null,
  armed_at timestamptz not null default now(),
  locked_at timestamptz,                    -- caught: the clock starts. null: still armed
  until timestamptz,
  freed_at timestamptz,                     -- let out early
  seen_at timestamptz                       -- he opened the casino and saw the card
);
create index if not exists casino_evil_locks_user on public.casino_evil_locks (user_id, until);
alter table public.casino_evil_locks enable row level security;
revoke all on public.casino_evil_locks from public, anon, authenticated;

create or replace function public.casino_evil_locked(p_uid uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select max(until) from casino_evil_locks where user_id = p_uid and until > now() and freed_at is null $$;

-- Picky's Store ads: how often for this player, and at which refill of a night (why: with the ads, below)
create or replace function public.casino_ad_every(p_uid uuid) returns interval language sql stable security definer set search_path = public as $$
  select case when casino_evil_locked(p_uid) is not null then interval '5 minutes' else casino_ad_every() end $$;
create or replace function public.casino_punish_at(p_uid uuid) returns int language sql stable security definer set search_path = public as $$
  select casino_punish_at() / case when casino_evil_locked(p_uid) is not null and casino_ad_on(p_uid) then 2 else 1 end $$;

create or replace function public.casino_evil_when(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select to_char(casino_evil_locked(p_uid) at time zone 'America/Chicago', 'FMHH12:MI AM FMDay') || ' (Central)' $$;

create or replace function public.casino_evil_lock_view(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'until', until, 'left_s', ceil(extract(epoch from until - now()))::int, 'why', why, 'say', say, 'seen', seen_at is not null,
      'ads_every', case when casino_extra_on('punish') and casino_ad_on(p_uid) then (extract(epoch from casino_ad_every(p_uid)) / 60)::int end)
    from casino_evil_locks where user_id = p_uid and until > now() and freed_at is null order by until desc limit 1 $$;

create or replace function public.casino_vip_min(p_uid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select case when casino_evil_locked(p_uid) is not null and casino_total(p_uid) < (casino_vip_cfg()->>'at')::bigint then 1
              else (casino_vip_cfg()->>'vip_min')::bigint end $$;

-- Chips on a hand or an open round: that finishes first. (Open sports bets ride for days and don't count.)
create or replace function public.casino_evil_busy(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_seats where user_id = p_uid and left_at is null and riding > 0)
      or exists (select 1 from casino_rounds where user_id = p_uid and status = 'open' and updated_at >= now() - casino_play_break()) $$;

-- The clock starts: up from the old room's tables, and Picky's Store ads count from zero.
create or replace function public.casino_evil_start(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  update casino_evil_locks set locked_at = now(), until = now() + make_interval(secs => (hours * 3600)::float8)
   where id = p_id and locked_at is null and freed_at is null returning user_id into u;
  if u is null then return; end if;
  update casino_seats set left_at = now() where user_id = u and left_at is null and riding = 0;
  update casino_play_streaks set ad_secs = 0 where user_id = u;
end $$;

-- On every casino call (casino_require_loser): an armed player putting chips down is stopped here. Nothing else is, so looking around spoils nothing.
create or replace function public.casino_evil_gate(p_uid uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare fn text := substring(coalesce(current_setting('request.path', true), '') from '([^/]+)/?$');
begin
  if fn is null or fn !~ '(_bet2?|_spin|_roll|_deal|_buyin|_solo)$'
     or fn in ('casino_escape_spin', 'casino_promo_spin', 'casino_offer_roulette_spin', 'casino_margin_deal', 'casino_bailout_deal') then return; end if;
  if not exists (select 1 from casino_evil_locks where user_id = p_uid and locked_at is null and freed_at is null) or casino_evil_busy(p_uid) then return; end if;
  raise exception 'casino: Security wants a word with you first. Refresh the page and try again.' using errcode = 'P0001', hint = 'evil_lock_scene';
end $$;

-- The page's answer to that, before the scene starts: the clock runs from here whether it plays or not. True once, so it plays once.
create or replace function public.casino_evil_caught() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser(); k bigint;
begin
  perform 1 from casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from casino_wallets where user_id = u for update;
  select id into k from casino_evil_locks where user_id = u and locked_at is null and freed_at is null order by id limit 1 for update;
  if k is not null and not casino_evil_busy(u) then perform casino_evil_start(k); else k := null; end if;
  return jsonb_build_object('scene', k is not null, 'diamond', casino_diamond_view(u));
end $$;

-- Arm it, or lock somebody in right now (p_now). Never in the middle of a hand: it says so, and the tool tries again.
create or replace function public.casino_evil_lock(p_key text, p_uid uuid, p_hours numeric, p_why text, p_say text, p_now boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k casino_evil_locks;
begin
  if p_hours is null or p_hours <= 0 or p_hours > 72 then raise exception 'casino: 72 hours at the most' using errcode = 'P0001'; end if;
  -- same order as a bet (seats, wallet)
  perform 1 from casino_seats where user_id = p_uid and left_at is null order by id for update;
  perform 1 from casino_wallets where user_id = p_uid for update;
  if not found then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  select * into k from casino_evil_locks where key = p_key;
  if k.id is null then
    if casino_evil_busy(p_uid) then raise exception 'casino: mid-hand, try again' using errcode = 'P0001'; end if;
    insert into casino_evil_locks (key, user_id, name, why, say, hours)
      values (p_key, p_uid, casino_name(p_uid), coalesce(p_why, ''), coalesce(p_say, ''), p_hours) returning * into k;
    if p_now then perform casino_evil_start(k.id); select * into k from casino_evil_locks where id = k.id; end if;
  end if;
  return to_jsonb(k) - 'say' - 'why' || jsonb_build_object('on', casino_evil_locked(p_uid) is not null, 'room', casino_my_room(p_uid));
end $$;

create or replace function public.casino_evil_free(p_uid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform 1 from casino_wallets where user_id = p_uid for update;
  update casino_evil_locks set freed_at = now() where user_id = p_uid and freed_at is null and (until > now() or locked_at is null);
  get diagnostics n = row_count;
  return jsonb_build_object('name', casino_name(p_uid), 'let_out', n > 0, 'room', casino_my_room(p_uid));
end $$;

revoke all on function public.casino_evil_locked(uuid), public.casino_evil_when(uuid), public.casino_evil_lock_view(uuid), public.casino_vip_min(uuid),
  public.casino_evil_busy(uuid), public.casino_evil_start(bigint), public.casino_evil_gate(uuid), public.casino_evil_caught(),
  public.casino_evil_lock(text, uuid, numeric, text, text, boolean), public.casino_evil_free(uuid) from public, anon, authenticated;
grant execute on function public.casino_evil_lock(text, uuid, numeric, text, text, boolean), public.casino_evil_free(uuid) to service_role;
grant execute on function public.casino_evil_caught() to authenticated;

-- The rooms. While he is locked in, the only room is Evil Picky's, whatever the balance or the wallet's own room says.
create or replace function public.casino_room_ok(p_uid uuid, p_room text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when public.casino_evil_locked(p_uid) is not null then coalesce(p_room = 'evil', false) else case p_room
    when 'main' then true
    when 'high' then public.casino_high_ok(p_uid)
    -- status is the truth (casino_vip_sync flips it as money moves), so a
    -- payout mid-hand never sees a half-settled total and loses its room
    when 'vegas' then coalesce((select status = 'vegas' from public.casino_vip where user_id = p_uid), false)
    when 'evil' then coalesce((select status = 'evil' from public.casino_vip where user_id = p_uid), false)
    when 'tenm' then public.casino_total(p_uid) >= (public.casino_vip_cfg()->>'tenm_at')::bigint
    when 'club100' then public.casino_extra_on('club100') and public.casino_total(p_uid) >= (public.casino_club100_cfg()->>'at')::bigint
    else false end end
$function$;

create or replace function public.casino_my_room(p_uid uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when public.casino_evil_locked(p_uid) is not null then 'evil' when public.casino_room_ok(p_uid, w.room) then w.room else 'main' end
    from (select coalesce((select room from public.casino_wallets where user_id = p_uid), 'main') as room) w
$function$;

create or replace function public.casino_room_shut(p_uid uuid, p_room text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when p_room is null or public.casino_room_ok(p_uid, p_room) then null
    when public.casino_evil_locked(p_uid) is not null then 'you can''t leave Evil Picky''s Casino yet'
    else case p_room when 'tenm' then 'the $10 Million Club takes 10,000,000 Picky Bucks' when 'vegas' then 'Vegas is invitation only'
      when 'high' then 'the High Roller Room is Black Diamond only' when 'evil' then 'Evil Picky''s doesn''t take guests' when 'club100' then 'the $100 Million Club takes 100,000,000 Picky Bucks' else 'that room is members only' end end
$function$;

create or replace function public.casino_room(p_room text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_room is null or p_room not in ('main', 'high', 'vegas', 'evil', 'tenm', 'club100') then
    raise exception 'casino: no such room' using errcode = 'P0001';
  end if;
  if p_room <> 'evil' and public.casino_evil_locked(u) is not null then
    raise exception 'casino: You can''t leave Evil Picky''s Casino until %.', public.casino_evil_when(u) using errcode = 'P0001', hint = 'evil_lock';
  end if;
  if not public.casino_room_ok(u, p_room) then
    raise exception '%', case p_room
      when 'high' then 'casino: Black Diamond only: 500 reloads'
      when 'vegas' then 'casino: Picky''s Casino Las Vegas is invitation only'
      when 'evil' then 'casino: Evil Picky''s Casino doesn''t take guests. You have to break in.'
      when 'club100' then 'casino: the $100 Million Club opens at 100,000,000 Picky Bucks'
      else 'casino: the $10 Million Club opens at 10,000,000 Picky Bucks' end using errcode = 'P0001';
  end if;
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = u for update;
  if exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_wallets set room = p_room where user_id = u;
  if p_room = 'club100' and not exists (select 1 from public.casino_club100 where user_id = u) then   -- the first time: a number, for good
    perform pg_advisory_xact_lock(hashtext('casino_club100'));
    insert into public.casino_club100 (user_id, no) values (u, case when not public.casino_is_test(u) then (select coalesce(max(no), 0) + 1 from public.casino_club100) end)
      on conflict (user_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'room', public.casino_my_room(u), 'diamond', public.casino_diamond_view(u));
end $function$;

-- No Vegas invitation and no heist from inside.
create or replace function public.casino_vip_accept()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
  if public.casino_evil_locked(u) is not null then raise exception 'casino: You can''t leave Evil Picky''s Casino until %.', public.casino_evil_when(u) using errcode = 'P0001', hint = 'evil_lock'; end if;
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = u for update;
  perform public.casino_vip_sync(u);
  select * into v from public.casino_vip where user_id = u for update;
  if v.user_id is null or v.status <> 'invited' then
    raise exception 'casino: no invitation right now' using errcode = 'P0001';
  end if;
  if public.casino_evil_only(u) then   -- no jet, no gift: Evil Picky's, for life
    update public.casino_vip
       set status = 'evil', evil_club_at = coalesce(evil_club_at, now()), paid_invite = v.invite_no, updated_at = now()
     where user_id = u;
    if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
      update public.casino_wallets set room = 'evil' where user_id = u;
    end if;
    return jsonb_build_object('ok', true, 'evil', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                              'diamond', public.casino_diamond_view(u));
  end if;
  update public.casino_vip
     set status = 'vegas', trips = trips + 1, club_at = coalesce(club_at, now()), updated_at = now()
   where user_id = u;
  if v.gift_at is null and v.paid_invite < v.invite_no then
    update public.casino_vip set paid_invite = v.invite_no, gift_at = now() where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $function$;

create or replace function public.casino_rob_resolve(p_uid uuid, p_roll double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v public.casino_vip; c jsonb := public.casino_vip_cfg(); bal bigint; ok boolean; odds float;
begin
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = p_uid and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  if public.casino_evil_locked(p_uid) is not null then raise exception 'casino: You can''t leave Evil Picky''s Casino until %.', public.casino_evil_when(p_uid) using errcode = 'P0001', hint = 'evil_lock'; end if;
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
end $function$;

-- The room's 5,000 minimum assumes 100,000 in the wallet. Locked in with less, the smallest bet is 1, so nobody is stuck.
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb DEFAULT NULL::jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare rm text := public.casino_my_room(p_uid); mn bigint; stake bigint;
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and not public.casino_room_nomax(rm)) then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room or Vegas)' using errcode = 'P0001';
  end if;
  -- a blackjack double, split, insurance or side bet rides on a hand that already met it
  if rm = 'club100' and p_game <> 'holdem' and not (p_game = 'blackjack' and coalesce(p_note->>'kind', 'bet') <> 'bet')
     and p_bet < (public.casino_club100_cfg()->>'min')::bigint then
    raise exception 'casino: the $100 Million Club''s smallest bet is a castle (1,000,000)' using errcode = 'P0001';
  end if;
  if rm = 'tenm' and p_game <> 'holdem' and not (p_game = 'blackjack' and coalesce(p_note->>'kind', 'bet') <> 'bet')
     and p_bet < (public.casino_vip_cfg()->>'tenm_min')::bigint then
    raise exception 'casino: the $10 Million Club''s smallest bet is a diamond (100,000)' using errcode = 'P0001';
  end if;
  -- Vegas and Evil Picky's: 5,000 minimum per hand / spin / ticket. What counts is
  -- the stake that opens the round; a blackjack double, split, insurance or side
  -- bet rides on a hand that already met it. Craps counts what is already on the
  -- felt plus the new chips; hold'em has its own limits. Nobody gets stuck: the
  -- room needs 100,000, so 5,000 is always there.
  if rm in ('vegas', 'evil') then
    mn := public.casino_vip_min(p_uid);
    stake := case
      when p_game = 'blackjack' then case when coalesce(p_note->>'kind', 'bet') = 'bet' then p_bet end
      when p_game = 'craps' then p_bet + coalesce((select r.bet from public.casino_rounds r
                                   where r.user_id = p_uid and r.game = 'craps' and r.status = 'open'), 0)
      when p_game = 'holdem' then null
      else p_bet end;
    if stake is not null and stake < mn then
      raise exception 'casino: Table minimum in % is %', case rm when 'vegas' then 'Vegas' else 'Evil Picky''s Casino' end,
        to_char(mn, 'FM999,999,999') using errcode = 'P0001';
    end if;
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $function$;

create or replace function public.casino_diamond_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'granted_why', (select g.why from public.casino_cheat_grants g where g.user_id = p_uid),
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', rm,
    'room_pct', public.casino_room_pct(rm),
    'high_ok', public.casino_high_ok(p_uid) and public.casino_evil_locked(p_uid) is null,
    'max_bet', case when public.casino_room_nomax(rm) then null else public.casino_bet_cap() end,
    'min_bet', case when rm = 'club100' then (public.casino_club100_cfg()->>'min')::bigint
                    when rm = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint
                    when rm in ('vegas', 'evil') then public.casino_vip_min(p_uid) else 1 end,
    'vip', public.casino_vip_view(p_uid),
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end) || public.casino_extras_view(p_uid);
end $function$;

-- What the page sees while the lock is on: Evil Picky's, no invitation, no throw-out, no heist, no way up, and the lock itself.
create or replace function public.casino_vip_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; nm text; auto jsonb; rob jsonb; lk jsonb;
begin
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then return null; end if;
  select * into v from public.casino_vip where user_id = p_uid;
  tot := public.casino_total(p_uid);
  lk := public.casino_evil_lock_view(p_uid);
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
              'can_rob', coalesce(v.status = 'out' and v.kick_no > v.robbed_kick, false) and not public.casino_bailout_run(p_uid)),
    'rob_loot', (c->>'rob_loot')::bigint, 'last_rob', rob,
    'last_auto', auto,
    'tenm', tot >= (c->>'tenm_at')::bigint, 'tenm_at', (c->>'tenm_at')::bigint, 'tenm_min', (c->>'tenm_min')::bigint,
    'evil_only', public.casino_evil_only(p_uid),
    'total', tot, 'name', nm,
    'last_name', coalesce(nullif(regexp_replace(trim(nm), '^.*\s', ''), ''), nm))
    || case when lk is null then '{}'::jsonb else jsonb_build_object('lock', lk, 'status', 'evil', 'tenm', false,
         'kick', jsonb_build_object('no', coalesce(v.kick_no, 0), 'from', v.kick_from, 'unseen', false, 'curb', false, 'can_rob', false)) end;
end $function$;

create or replace function public.casino_vip_seen(p_kick integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_vip set kick_seen_no = greatest(kick_seen_no, least(coalesce(p_kick, 0), kick_no))
   where user_id = u;
  update public.casino_evil_locks set seen_at = now() where user_id = u and seen_at is null;   -- the page only calls this with the card up
  return jsonb_build_object('ok', true, 'diamond', public.casino_diamond_view(u));
end $function$;

-- Nobody else is told: on the floor list he is just in the casino.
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
             'room', case when p.user_id <> p_uid and public.casino_evil_locked(p.user_id) is not null then 'main' else public.casino_my_room(p.user_id) end, 'me', p.user_id = p_uid,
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
  if t.private and public.casino_evil_locked(p_host) is not null then return 'that room is members only'; end if;
  shut := public.casino_room_shut(p_req, case when t.private then public.casino_my_room(p_host) else public.casino_table_room(t.id) end);   -- 2026-12-26
  if shut is not null then return shut; end if;
  if not t.private then
    select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
    if n >= t.max_seats then return 'table full'; end if;
  end if;
  return null;
end $function$;

-- No offers from Picky meanwhile.
create or replace function public.casino_promo_stats()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with plays as (
    select l.user_id, l.game, l.created_at from public.casino_ledger l
     where l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'sportsbook') and l.delta < 0
       and l.created_at > now() - interval '30 days')
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', w.user_id, 'team_id', t.team_id, 'team', t.team_name,
    'balance', w.balance, 'total', public.casino_total(w.user_id), 'broke_grants', w.broke_grants,
    'tier', public.casino_tier(w.user_id)->>'key',
    'vip', coalesce((select v.status from public.casino_vip v where v.user_id = w.user_id), 'none'),
    'vip_at', (public.casino_vip_cfg()->>'at')::bigint,
    'allowed', public.casino_allowed(public.casino_standing(w.user_id)) and not public.casino_arrested(w.user_id) and public.casino_evil_locked(w.user_id) is null,
    'wallet_at', w.created_at,
    'last_play', (select max(l.created_at) from public.casino_ledger l where l.user_id = w.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'sportsbook')),
    'plays_30d', coalesce((select jsonb_object_agg(g, n) from (select p.game g, count(*) n from plays p
                             where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'plays_7d', (select count(*) from plays p where p.user_id = w.user_id and p.created_at > now() - interval '7 days'),
    'days_14', coalesce((select jsonb_agg(d order by d desc) from (select distinct (p.created_at at time zone 'America/Chicago')::date d
                          from plays p where p.user_id = w.user_id and p.created_at > now() - interval '14 days') x), '[]'::jsonb),
    'hours', coalesce((select jsonb_object_agg(h, n) from (select extract(hour from p.created_at at time zone 'America/Chicago')::int h, count(*) n
                         from plays p where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'optout', coalesce((select o.out from public.casino_promo_optout o where o.user_id = w.user_id), false),
    'promos_7d', (select count(*) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and o.sent_at > now() - interval '7 days'),
    'last_promo', (select max(o.sent_at) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')),
    'open_offer', exists (select 1 from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and ((o.status = 'offered' and o.expires_at > now() and o.sent_at is not null)
                         or (o.status = 'armed' and o.arm_until > now())))
  )), '[]'::jsonb)
  from public.casino_wallets w
  left join lateral (select t.team_id, t.team_name from public.teams t
                      where t.user_id = w.user_id and not coalesce(t.is_exhibition, false)
                      order by t.team_id limit 1) t on true
$function$;

-- The gate, on every call.
create or replace function public.casino_require_loser()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); s text;
begin
  s := public.casino_standing(u);
  if s = 'signed_out' then raise exception 'casino: sign in first' using errcode = 'P0001'; end if;
  if not public.casino_allowed(s) then raise exception 'casino: league members only' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_wallets where user_id = u) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  if public.casino_house_closed() and public.casino_riding(u) = 0 then
    raise exception 'casino: The casino is closed for now. Your Picky Bucks are safe.' using errcode = 'P0001';
  end if;
  perform public.casino_door(u);
  perform public.casino_case_gate(u);
  perform public.casino_evil_gate(u);
  return u;
end $function$;

-- More ads while he's in (Charlie: "give them double ads for those 24 hours", then "ads every 5 mins for them too and make sure it's
-- clear it's part of their punishment"): every 5 minutes of play instead of 30, and at the third refill of a night instead of the
-- sixth. Back to normal with the lock. Everything else about an ad is as in 20261231120000.
revoke all on function public.casino_ad_every(uuid), public.casino_punish_at(uuid) from public, anon, authenticated;
create or replace function public.casino_punish_why(p_uid uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when not casino_extra_on('punish') then null
    when x.ad and exists (select 1 from casino_play_streaks s where s.user_id = p_uid and s.ad_at > now() - least(casino_ad_gap(), casino_ad_every(p_uid) * 0.8)) then null   -- never one on top of another
    when exists (select 1 from casino_broke_nights n
      where n.user_id = p_uid and n.night = casino_night() and n.refills >= casino_punish_at(p_uid) and n.shown_at is null) then 'broke'
    when x.ad then case when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.ad_secs >= extract(epoch from casino_ad_every(p_uid)) and s.last_at >= now() - casino_play_break())
      then case when not casino_mid_round(p_uid) then 'total' end end
    when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.last_at - s.started_at >= casino_punish_straight() and s.last_at >= now() - casino_play_break()
        and (s.shown_at is null or casino_night(s.shown_at) < casino_night()))
      then case when not casino_mid_round(p_uid) then 'long' end
  end from (select casino_ad_on(p_uid) as ad) x
$function$;

create or replace function public.casino_punish_take()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); why text := casino_punish_why(u); ad boolean := casino_ad_on(u);
begin
  if why = 'broke' then
    update casino_broke_nights set shown_at = now() where user_id = u and night = casino_night() and shown_at is null;
    if not found then return null; end if;
    if ad then insert into casino_play_streaks (user_id, ad_at) values (u, now()) on conflict (user_id) do update set started_at = null, last_at = null, ad_secs = 0, ad_at = now();
    else update casino_play_streaks set started_at = null, last_at = null where user_id = u; end if;
  elsif why = 'total' then
    update casino_play_streaks set started_at = null, last_at = null, ad_secs = 0, ad_at = now()
      where user_id = u and ad_secs >= extract(epoch from casino_ad_every(u));
    if not found then return null; end if;
  elsif why = 'long' then
    update casino_play_streaks set started_at = null, last_at = null, shown = shown + 1, shown_at = now()
      where user_id = u and last_at - started_at >= casino_punish_straight() and (shown_at is null or casino_night(shown_at) < casino_night());
    if not found then return null; end if;
  end if;
  return why;
end $function$;
