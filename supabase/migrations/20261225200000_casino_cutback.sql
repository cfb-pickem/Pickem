-- Cutting the casino back until the database's free disk allowance is safe (Charlie, 2026-12-25). docs/casino.md, "Closed for now".
-- Table games can be switched off one by one (tools/casino/games.sh), and a spin's answer carries the history with it.

create table if not exists public.casino_games_cfg (game text primary key check (game in ('house', 'holdem', 'race', 'blackjack', 'floor')), closed boolean not null default false, closed_at timestamptz);
alter table public.casino_games_cfg enable row level security;
revoke all on public.casino_games_cfg from public, anon, authenticated;
insert into public.casino_games_cfg (game, closed) values ('holdem', false), ('race', false), ('blackjack', false), ('floor', false), ('house', false) on conflict (game) do nothing;

-- 'floor' is playing together: shared tables, who's here, asking to join, table chat. Its live connection (Supabase Realtime) holds three
-- database connections that ask something every 2 seconds for as long as one page is open.
-- New seats and buy-ins only: whoever is sitting finishes the hand and stands up with their chips.
create or replace function public.casino_open_check(p_game text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from casino_games_cfg where game = p_game and closed) then
    raise exception 'casino: %', case p_game when 'holdem' then 'Hold''em is closed for now.' when 'race' then 'The races are closed for now.'
      when 'floor' then 'Shared tables are closed for now. Play solo.' else 'Blackjack is closed for now.' end using errcode = 'P0001';
  end if;
end $$;

create or replace function public.casino_house_closed() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select closed from casino_games_cfg where game = 'house'), false)
$$;

-- What the page shows as closed to this player. A seat or an open bet of theirs keeps that one on the page until it's done.
-- 'house' is the whole casino: the page is one line and asks for nothing. Somebody with chips still out gets in, to that game only.
create or replace function public.casino_closed(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  with mine as (select game from casino_seats where user_id = p_uid and left_at is null
                union select game from casino_rounds where user_id = p_uid and status = 'open'),
       house as (select casino_house_closed() as shut, casino_riding(p_uid) as riding)
  select coalesce(jsonb_agg(x.game order by x.game), '[]'::jsonb) from (
    select 'house' as game from house where shut and riding = 0
    union
    select g from house, unnest(array['slots', 'video', 'roulette', 'craps', 'vp', 'holdem', 'race', 'blackjack', 'floor']) g
     where shut and riding > 0 and not exists (select 1 from mine where mine.game = g or (g = 'vp' and mine.game in ('poker', 'vpoker')))
    union
    select c.game from casino_games_cfg c where c.closed and c.game <> 'house' and not exists (select 1 from mine where mine.game = c.game)
    union
    select 'sportsbook' where not (select enabled from casino_sports_cfg where id) and not (select enabled from casino_mkt_cfg where id)
       and not (select enabled from casino_title_cfg where id)
       and not exists (select 1 from casino_sports_tickets t where t.user_id = p_uid and t.status = 'open')
       and not exists (select 1 from casino_mkt_tickets t where t.user_id = p_uid and t.status = 'open')) x
$$;

-- Everything a player does goes through here. House closed: nothing new, unless they have chips out (a hand, a table, an open bet): that they finish.
create or replace function public.casino_require_loser() returns uuid language plpgsql security definer set search_path = public as $$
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
  return u;
end $$;

-- Close or open the whole casino (tools/casino/games.sh). Nobody loses anything to the time in between: open offers and running
-- bonus clocks stand still (a year ahead, so no sweep ends them), and a daily streak that was alive is alive again.
create or replace function public.casino_house(p_close boolean) returns text language plpgsql security definer set search_path = public as $$
declare c casino_games_cfg; gone interval; d date := casino_chicago_day(); n int; m int;
begin
  select * into c from casino_games_cfg where game = 'house' for update;
  if c.closed = p_close then return case when p_close then 'already closed' else 'already open' end; end if;
  if p_close then
    update casino_games_cfg set closed = true, closed_at = now() where game = 'house';
    update casino_promo_offers set expires_at = expires_at + interval '365 days' where status = 'offered' and expires_at > now();
    get diagnostics n = row_count;
    update casino_promo_offers set arm_until = arm_until + interval '365 days' where status = 'armed' and arm_until > now();
    get diagnostics m = row_count; n := n + m;
    update casino_promo_offers set wager_until = wager_until + interval '365 days' where settled_at is null and wager_until > now();
    return 'closed, ' || n || ' offers on hold';
  end if;
  gone := now() - c.closed_at - interval '365 days';
  update casino_promo_offers set expires_at = expires_at + gone where status = 'offered' and expires_at > c.closed_at + interval '365 days';
  get diagnostics n = row_count;
  update casino_promo_offers set arm_until = arm_until + gone where status = 'armed' and arm_until > c.closed_at + interval '365 days';
  get diagnostics m = row_count; n := n + m;
  update casino_promo_offers set wager_until = wager_until + gone where settled_at is null and wager_until > c.closed_at + interval '365 days';
  insert into casino_daily_claims (user_id, day, streak, amount, paused)
    select distinct on (user_id) user_id, d - 1, streak, 0, true from casino_daily_claims
     where day between (c.closed_at at time zone 'America/Chicago')::date - 1 and d - 1 order by user_id, day desc
    on conflict (user_id, day) do nothing;
  get diagnostics m = row_count;
  update casino_games_cfg set closed = false, closed_at = null where game = 'house';
  return 'open, ' || n || ' offers and ' || m || ' streaks picked up where they were';
end $$;
revoke execute on function public.casino_house_closed(), public.casino_house(boolean) from public, anon, authenticated;
revoke execute on function public.casino_open_check(text), public.casino_closed(uuid) from public, anon, authenticated;

create or replace function public.casino_history_rows(p_uid uuid, p_game text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'bet', r.bet, 'payout', r.payout,
           'net', r.payout - r.bet, 'summary', r.summary, 'at', r.created_at) order by r.id desc)
      from (select * from casino_results where user_id = p_uid and game = p_game order by id desc limit 20) r), '[]'::jsonb)
$$;
revoke execute on function public.casino_history_rows(uuid, text) from public, anon, authenticated;

create or replace function public.casino_history(p_game text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return public.casino_history_rows(public.casino_require_loser(), p_game);
end $$;

-- a page checks in once a minute now, not every 20 s
create or replace function public.casino_join_cfg() returns jsonb language sql immutable as $$
  select jsonb_build_object('ttl_s', 30, 'presence_s', 90, 'cooldown_s', 60, 'seat_wait_s', 180)
$$;

create or replace function public.casino_roulette_spin(p_wheel text, p_bets jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; r jsonb;
begin
  u := public.casino_require_loser();
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  r := public.casino_roulette_resolve(u, p_wheel, p_bets,
    public.casino_rand_int(case p_wheel when 'european' then 37 else 38 end));
  return r || jsonb_build_object('history', public.casino_history_rows(u, 'roulette'));
end $$;

CREATE OR REPLACE FUNCTION public.casino_slot_spin(p_machine text, p_bet bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; r jsonb; wins jsonb; b0 bigint; bal bigint; stops int[] := '{}'; i int;
begin
  u := public.casino_require_loser();
  if p_machine = 'classic' then
    perform public.casino_promo_wager_settle(u);                                       -- added
    select balance into b0 from public.casino_wallets where user_id = u for update;    -- changed: locked
    for i in 0 .. 2 loop
      stops := stops || public.casino_rand_int(array_length(public.casino_slots_strip(i), 1));
    end loop;
    r := public.casino_slots_resolve(u, p_bet, stops);
    wins := public.casino_jp_contribute(u, 'slots', p_bet, null, null, 'classic');
    select balance into bal from public.casino_wallets where user_id = u;
    perform public.casino_result_log(u, 'slots', 'classic', p_bet, bal - b0 + p_bet,
      jsonb_build_object('machine', 'classic', 'pay', (r->>'payout')::bigint, 'win', r->'win'->>'name'));
    return r || jsonb_build_object('machine', 'classic', 'jackpots', wins, 'balance', bal, 'paid', bal - b0 + p_bet, 'history', public.casino_history_rows(u, 'slots'));
  end if;
  r := public.casino_slot_resolve(u, p_machine, p_bet, null, true);
  return r || jsonb_build_object('history', public.casino_history_rows(u, 'slots'));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_sit(p_game text, p_solo boolean DEFAULT false, p_table bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; me public.casino_seats; t public.casino_tables; free_seat int; rm text;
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
  else
    select tt.* into t from public.casino_tables tt
     where tt.game = p_game and not tt.private
       and (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) < tt.max_seats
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
  update public.casino_tables set updated_at = now() where id = t.id;
  return jsonb_build_object('table_id', t.id, 'seat', free_seat, 'solo', t.private, 'room', t.room);
end $function$;

CREATE OR REPLACE FUNCTION public.casino_holdem_solo(p_bots integer DEFAULT 3, p_buyin bigint DEFAULT 2000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; me public.casino_seats; t public.casino_tables; sid bigint; i int;
begin
  u := public.casino_require_loser();
  perform pg_advisory_xact_lock(hashtext('casino_sit:holdem'));
  me := public.casino_my_seat(u, 'holdem');
  if me.id is not null then
    if public.casino_holdem_is_bot_table(me.table_id) then
      perform public.casino_holdem_enter(u);
      return public.casino_holdem_view(me.table_id, u);
    end if;
    raise exception 'casino: leave your table first' using errcode = 'P0001';
  end if;
  perform public.casino_open_check('holdem');
  p_bots := coalesce(p_bots, 3);
  if p_bots < 1 or p_bots > 5 then
    raise exception 'casino: pick 1 to 5 bots' using errcode = 'P0001';
  end if;
  if p_buyin is null or p_buyin < 400 or p_buyin > 10000 then
    raise exception 'casino: the buy-in is 400 to 10,000' using errcode = 'P0001';
  end if;
  insert into public.casino_tables (game, private, max_seats, state)
  values ('holdem', true, p_bots + 1, jsonb_build_object('bots', p_bots, 'bot_buyin', p_buyin))
  returning * into t;
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, 1, 'holdem', u, public.casino_name(u)) returning id into sid;
  perform public.casino_holdem_sync(t.id);
  perform public.casino_seat_stake(sid, p_buyin, jsonb_build_object('what', 'holdem buy-in', 'table', t.id, 'solo', true));
  for i in 1..p_bots loop
    perform public.casino_holdem_add_bot(t.id, i + 1, p_buyin);
  end loop;
  perform 1 from public.casino_tables where id = t.id for update;
  perform public.casino_holdem_tick(t.id);
  return public.casino_holdem_view(t.id, u);
end $function$;

CREATE OR REPLACE FUNCTION public.casino_holdem_buyin(p_amount bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; me public.casino_seats; t public.casino_tables; p public.casino_holdem_nl_players;
begin
  u := public.casino_require_loser();
  perform public.casino_open_check('holdem');
  me := public.casino_my_seat(u, 'holdem');
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  select * into t from public.casino_tables where id = me.table_id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') then
    me := public.casino_holdem_enter(u);   -- brings the hand up to date
  else
    -- between hands: the chips go in first, the next hand is dealt after (casino_holdem_enter would deal it now)
    update public.casino_seats set last_seen = now() where id = me.id and left_at is null returning * into me;
    perform public.casino_holdem_sync(t.id);
  end if;
  if me.id is null then raise exception 'casino: sit down at a table first' using errcode = 'P0001'; end if;
  select * into t from public.casino_tables where id = me.table_id;
  select * into p from public.casino_holdem_nl_players where seat_id = me.id;
  if t.phase in ('preflop', 'flop', 'turn', 'river') and p.in_hand then
    raise exception 'casino: top up between hands' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount < 1 or me.riding + p_amount > 10000 then
    raise exception 'casino: you can have 400 to 10,000 on the table (you have %)', me.riding using errcode = 'P0001';
  end if;
  if me.riding + p_amount < 400 then
    raise exception 'casino: the buy-in is at least 400' using errcode = 'P0001';
  end if;
  perform public.casino_seat_stake(me.id, p_amount,
    jsonb_build_object('what', 'holdem buy-in', 'table', me.table_id));
  update public.casino_holdem_nl_players set sitting_out = false, timeouts = 0, leaving = false where seat_id = me.id;
  -- a bot table that was waiting on your chips deals right away
  perform public.casino_holdem_tick(me.table_id);
  return public.casino_holdem_view(me.table_id, u);
end $function$;

CREATE OR REPLACE FUNCTION public.casino_enter()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); s text; created boolean := false; b bigint;
begin
  s := public.casino_standing(u);
  if not public.casino_allowed(s) then
    return jsonb_build_object('standing', s, 'allowed', false);
  end if;
  insert into public.casino_wallets (user_id, balance) values (u, 0)
  on conflict (user_id) do nothing
  returning true into created;
  if coalesce(created, false) then
    update public.casino_wallets
       set lord_seen_reign = coalesce((select l.reign from public.casino_lord l where l.active), 0) where user_id = u;
    b := public.casino_apply(u, 'welcome', 10000, null);
  else
    select balance into b from public.casino_wallets where user_id = u;
  end if;
  return jsonb_build_object('standing', s, 'allowed', true, 'first_visit', coalesce(created, false), 'balance', b,
    'name', public.casino_name(u), 'lord', public.casino_lord_view(u), 'diamond', public.casino_diamond_view(u),
    'phrase', public.casino_reload_phrase(), 'closed', public.casino_closed(u));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid := auth.uid(); s text; b bigint; d jsonb;
begin
  s := public.casino_standing(u);
  if public.casino_allowed(s) then
    select balance into b from public.casino_wallets where user_id = u;
    d := public.casino_diamond_view(u);
  end if;
  return jsonb_build_object('standing', s, 'allowed', public.casino_allowed(s), 'balance', b,
    'riding', public.casino_riding(u), 'name', public.casino_name(u), 'lord', public.casino_lord_view(u),
    'diamond', d, 'phrase', public.casino_reload_phrase(), 'closed', public.casino_closed(u));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_join_request(p_presence bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; p public.casino_presence; why text; hn text;
begin
  u := public.casino_require_loser();
  perform public.casino_open_check('floor');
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
end $function$;
