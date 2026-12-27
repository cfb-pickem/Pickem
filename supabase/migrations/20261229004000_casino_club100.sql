-- The $100 Million Club, and Too Big to Fail (Charlie, 2026-12-26): "make a 100m club that's even better and keep teasing the 10m club
-- guys that they are broke"; "When you hit the $100m club if you go broke you should have a bunch of options to stay alive rather than
-- rob the casino ... Each w a 20% shot of bailing you back to $1m. That's after the margin call". docs/casino.md has both.
-- Off: tools/casino/friends.sh off club100, off bailout.
--
-- THE ROOM ('club100'): open while wallet + riding is 100,000,000 or more. No max, 1,000,000 minimum, no extra odds, nothing given for
-- getting in. Under it the room closes when the round settles: into the $10 Million Club if there's ten million left, or the main floor.
-- Everybody who walks in gets a number for good (test players don't).

create or replace function public.casino_club100_cfg() returns jsonb language sql immutable as $$
  select '{"at": 100000000, "min": 1000000, "bail": 1000000, "bail_pct": 20}'::jsonb $$;
create table if not exists public.casino_club100 (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  no       int unique,
  first_at timestamptz not null default now());
create table if not exists public.casino_bailouts (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  pick       text not null check (pick in ('president', 'cfo', 'merger', 'yacht', 'tv', 'passed')),
  won        boolean not null default false,
  created_at timestamptz not null default now(),
  seen_at    timestamptz);
create index if not exists casino_bailouts_user on public.casino_bailouts (user_id, id desc);
create unique index if not exists casino_ledger_bailout_once on public.casino_ledger ((note->>'bailout')) where game = 'bailout';
do $$ declare t text; begin
  foreach t in array array['casino_club100', 'casino_bailouts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- made for testing: the ones the smoke tests use
create or replace function public.casino_is_test(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_human where user_id = p_uid and how = 'test') or coalesce(casino_name(p_uid) ilike 'zz %', false)
$$;

-- ---------------------------------------------------------------- the room's limits, one place for all of them
create or replace function public.casino_room_nomax(p_room text) returns boolean language sql immutable as $$
  select p_room in ('high', 'tenm', 'vegas', 'evil', 'club100') $$;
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
    when 'club100' then public.casino_extra_on('club100') and public.casino_total(p_uid) >= (public.casino_club100_cfg()->>'at')::bigint
    else false end
$$;
create or replace function public.casino_room(p_room text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_room is null or p_room not in ('main', 'high', 'vegas', 'evil', 'tenm', 'club100') then
    raise exception 'casino: no such room' using errcode = 'P0001';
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
end $$;
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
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
    mn := (public.casino_vip_cfg()->>'vip_min')::bigint;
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
end $$;
CREATE OR REPLACE FUNCTION public.casino_bj_place2(p_uid uuid, p_bet bigint, p_pp bigint, p_t3 bigint, p_shoe integer[] DEFAULT NULL::integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.casino_seats; t public.casino_tables; pp bigint := coalesce(p_pp, 0); t3 bigint := coalesce(p_t3, 0);
begin
  if pp < 0 or t3 < 0 or pp > p_bet or t3 > p_bet then
    raise exception 'casino: a side bet is 0 up to your main bet' using errcode = 'P0001';
  end if;
  me := public.casino_my_seat(p_uid, 'blackjack');
  if me.id is null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  perform public.casino_bj_tick(me.table_id, p_shoe);
  select * into t from public.casino_tables where id = me.table_id;
  select * into me from public.casino_seats where id = me.id;
  if me.left_at is not null then raise exception 'casino: sit down first' using errcode = 'P0001'; end if;
  if t.phase not in ('betting', 'waiting') then raise exception 'casino: bets are closed' using errcode = 'P0001'; end if;
  if (me.state->>'hand')::int = t.hand_no + 1 then raise exception 'casino: you already bet' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_seats
                  where table_id = t.id and left_at is null and (state->>'hand')::int = t.hand_no + 1) then
    update public.casino_tables set phase = 'betting', phase_at = now(), updated_at = now() where id = t.id;
  end if;
  -- the main bet goes through the room's limits by itself, then the side bets
  perform public.casino_seat_stake(me.id, coalesce(p_bet, 0), jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'bet'));
  if pp + t3 > 0 then
    if pp + t3 > public.casino_bet_cap() and not public.casino_room_nomax(public.casino_my_room(p_uid)) then
      raise exception 'casino: both side bets together can be up to 50,000 here' using errcode = 'P0001';
    end if;
    perform public.casino_seat_stake(me.id, pp + t3, jsonb_build_object('table', t.id, 'hand', t.hand_no + 1, 'kind', 'side',
      'pp', pp, 't3', t3));
  end if;
  update public.casino_seats
     set state = jsonb_build_object('hand', t.hand_no + 1, 'bet', p_bet, 'side', jsonb_build_object('pp', pp, 't3', t3),
                                    'hands', '[]'::jsonb, 'payout', null, 'acted_at', null)
   where id = me.id;
  perform public.casino_bj_tick(t.id, p_shoe);
  return public.casino_bj_view(t.id, p_uid);
end $function$;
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
    'granted_why', (select g.why from public.casino_cheat_grants g where g.user_id = p_uid),
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', rm,
    'room_pct', public.casino_room_pct(rm),
    'high_ok', public.casino_high_ok(p_uid),
    'max_bet', case when public.casino_room_nomax(rm) then null else public.casino_bet_cap() end,
    'min_bet', case when rm = 'club100' then (public.casino_club100_cfg()->>'min')::bigint
                    when rm = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint
                    when rm in ('vegas', 'evil') then (public.casino_vip_cfg()->>'vip_min')::bigint else 1 end,
    'vip', public.casino_vip_view(p_uid),
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end) || public.casino_extras_view(p_uid);
end $$;
create or replace function public.casino_badges()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', (select t.team_id from public.teams t
                        where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1),
           'vegas', coalesce(v.status = 'vegas', false), 'evil', coalesce(v.status = 'evil', false),
           'club', v.club_at is not null, 'evil_club', v.evil_club_at is not null,
           'club100', public.casino_extra_on('club100') and public.casino_total(w.user_id) >= (public.casino_club100_cfg()->>'at')::bigint,
           'tenm', public.casino_total(w.user_id) >= (public.casino_vip_cfg()->>'tenm_at')::bigint)), '[]'::jsonb)
    from public.casino_wallets w left join public.casino_vip v on v.user_id = w.user_id
$$;

-- ---------------------------------------------------------------- Too Big to Fail
-- Somebody who made it to the club, went broke, and has no margin hand left to play picks ONE way out, instead of the robbery. Every one
-- is the same 20%, on the screen before he picks. It works: exactly 1,000,000. It doesn't: still 0, and the usual refill. Either way it
-- takes a new 100,000,000 to get another (the ledger's 'bailout' or 'broke' row ends the run, casino_runs_reset).
create or replace function public.casino_bailout_run(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_extra_on('bailout') and coalesce((select hundred from casino_runs where user_id = p_uid), false)
$$;
create or replace function public.casino_bailout_offer(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_bailout_run(p_uid) and coalesce((select balance = 0 from casino_wallets where user_id = p_uid), false)
     and casino_riding(p_uid) = 0 and not casino_in_custody(p_uid) and not casino_margin_waits(p_uid) and not casino_taxed_out(p_uid)
$$;
create or replace function public.casino_bailout_roll() returns boolean language sql volatile security definer set search_path = public as $$
  select casino_rand_int(100) < (casino_club100_cfg()->>'bail_pct')::int $$;
create or replace function public.casino_bailout_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b casino_bailouts;
begin
  select * into b from casino_bailouts where user_id = p_uid order by id desc limit 1;
  if b.id is not null and b.seen_at is null then   -- how it went, until it's been watched
    return jsonb_build_object('id', b.id, 'pick', b.pick, 'won', b.won, 'amount', casino_club100_cfg()->'bail', 'refill', casino_refill(p_uid));
  end if;
  if not casino_bailout_offer(p_uid) then return null; end if;
  return jsonb_build_object('offer', true, 'pct', casino_club100_cfg()->'bail_pct', 'amount', casino_club100_cfg()->'bail', 'refill', casino_refill(p_uid));
end $$;
create or replace function public.casino_bailout_state() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin return casino_bailout_view(casino_require_loser()); end $$;
-- p_won is for the tests; the page's one rolls.
create or replace function public.casino_bailout_take(p_uid uuid, p_pick text, p_won boolean default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare w boolean; i bigint; amt bigint := (casino_club100_cfg()->>'bail')::bigint;
begin
  if p_pick is null or p_pick not in ('president', 'cfo', 'merger', 'yacht', 'tv', 'passed') then raise exception 'casino: pick one' using errcode = 'P0001'; end if;
  perform 1 from casino_wallets where user_id = p_uid for update;   -- one at a time, whichever tab or phone
  if casino_bailout_offer(p_uid) then
    update casino_runs set hundred = false where user_id = p_uid;   -- used, whatever happens next
    w := p_pick <> 'passed' and coalesce(p_won, casino_bailout_roll());
    insert into casino_bailouts (user_id, pick, won, seen_at) values (p_uid, p_pick, w, case when p_pick = 'passed' then now() end) returning id into i;
    if w then perform casino_apply(p_uid, 'bailout', amt - casino_total(p_uid), jsonb_build_object('bailout', i, 'pick', p_pick));
    else perform casino_vip_sync(p_uid); end if;   -- the Players Clubs' own reload waited for this
  end if;
  return casino_bailout_view(p_uid);
end $$;
create or replace function public.casino_bailout_deal(p_pick text) returns jsonb language plpgsql security definer set search_path = public as $$
begin return casino_bailout_take(casino_require_loser(), p_pick); end $$;
create or replace function public.casino_bailout_seen() returns void language sql security definer set search_path = public as $$
  update casino_bailouts set seen_at = now() where user_id = auth.uid() and seen_at is null
$$;

-- The robbery is for everybody else, exactly as it was: on a 100M run the way out is Too Big to Fail.
create or replace function public.casino_rob()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.casino_bailout_run(auth.uid()) then raise exception 'casino: Too rich for a ski mask. Picky has other ideas for you.' using errcode = 'P0001'; end if;
  return public.casino_rob_resolve(public.casino_require_loser(), public.casino_secure_roll());
end $$;
create or replace function public.casino_vip_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
              'can_rob', coalesce(v.status = 'out' and v.kick_no > v.robbed_kick, false) and not public.casino_bailout_run(p_uid)),
    'rob_loot', (c->>'rob_loot')::bigint, 'last_rob', rob,
    'last_auto', auto,
    'tenm', tot >= (c->>'tenm_at')::bigint, 'tenm_at', (c->>'tenm_at')::bigint, 'tenm_min', (c->>'tenm_min')::bigint,
    'evil_only', public.casino_evil_only(p_uid),
    'total', tot, 'name', nm,
    'last_name', coalesce(nullif(regexp_replace(trim(nm), '^.*\s', ''), ''), nm));
end $function$;
-- As 20261229002000, plus the club's door and a reload that waits for the bailout too.
create or replace function public.casino_vip_sync(p_uid uuid)
returns void
language plpgsql security definer set search_path = public as $$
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
  perform public.casino_runs_mark(p_uid, tot);
  -- under 10M the room is the main floor again (the total here is final: deferred trigger)
  if tot < (c->>'tenm_at')::bigint then
    update public.casino_wallets set room = 'main' where user_id = p_uid and room = 'tenm';
  end if;
  if tot < (public.casino_club100_cfg()->>'at')::bigint then   -- out of the big room: one floor down if there's enough left for it
    update public.casino_wallets set room = case when tot >= (c->>'tenm_at')::bigint then 'tenm' else 'main' end where user_id = p_uid and room = 'club100';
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
      -- off the VIP floor: the room is the main floor again (a seat at a table is his to keep)
      update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
    end if;
    -- the Players Clubs: broke (0, nothing riding) -> 1,000 by itself, counted as a reload
    if bal = 0 and rid = 0 and (v.club_at is not null or v.evil_club_at is not null)
       and not public.casino_in_custody(p_uid) and not public.casino_margin_waits(p_uid) and not public.casino_bailout_offer(p_uid) then
      which := case when v.club_at is not null and not public.casino_evil_only(p_uid) then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', greatest((c->>'club_reload')::bigint, public.casino_refill(p_uid)),
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;

-- What a $10 Million Club member (or better) sees of it: nobody poorer hears about it here.
create or replace function public.casino_club100_view(p_uid uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := casino_club100_cfg(); tot bigint;
begin
  if not casino_extra_on('club100') then return null; end if;
  tot := casino_total(p_uid);
  if tot < (casino_vip_cfg()->>'tenm_at')::bigint then return null; end if;
  return jsonb_build_object('at', c->'at', 'min', c->'min', 'open', tot >= (c->>'at')::bigint, 'total', tot,
    'no', (select no from casino_club100 where user_id = p_uid), 'been', exists (select 1 from casino_club100 where user_id = p_uid),
    'next', (select coalesce(max(no), 0) + 1 from casino_club100),
    'members', (select jsonb_agg(jsonb_build_object('no', m.no, 'name', casino_name(m.user_id)) order by m.no) from (select * from casino_club100 where no is not null order by no limit 12) m));
end $$;
create or replace function public.casino_extras_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('punish', casino_punish_due(p_uid), 'margin', casino_margin_view(p_uid), 'bail', casino_bailout_view(p_uid), 'club100', casino_club100_view(p_uid))
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'casino\_bailout\_%' or p.proname like 'casino\_club100\_%' or p.proname in ('casino_is_test', 'casino_room_nomax')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_bailout_state', 'casino_bailout_deal', 'casino_bailout_seen') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
