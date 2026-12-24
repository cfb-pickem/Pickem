-- Play together from any room (Charlie, 2026-12-23: "no matter what room or where people are at the casino if it's the
-- same game they should be able to play together").
--
-- One table of blackjack, hold'em or the races seats players from every room. Nobody changes room to sit down. What a
-- player may bet and what a win pays go by THEIR room (casino_wallets.room, checked by casino_my_room), never by the
-- table's or the host's. casino_tables.room stays and is still filled in (the room of whoever opened the table), but
-- nothing decides by it any more, and changing rooms no longer stands anybody up.
--
-- Additive and re-runnable. Every function is a copy of its latest definition (as of 20261223165000) minus the room rules.
-- Tests: tools/casino/run.sh play_together

-- ---------- 1. money: each player's own room ----------
-- Limits: casino_take_bet already goes by the player's own room. Hold'em is the one game where the stacks play each
-- other, so it has ONE rule for everybody: 400 to 10,000 on the table (casino_holdem_buyin / _solo), no room minimum.
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare rm text := public.casino_my_room(p_uid); mn bigint; stake bigint;
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and rm not in ('high', 'tenm', 'vegas', 'evil')) then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room or Vegas)' using errcode = 'P0001';
  end if;
  -- a blackjack double, split, insurance or side bet rides on a hand that already met it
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

-- The room a seat's bet was made in. A player can be thrown out of Vegas (or Evil Picky's) by losing at another game while
-- a hand or race is still going: that bet settles at the odds of the room it was bet in, whatever room he is in by then.
-- Null (a bet from before this migration): his room at the payout, as before.
alter table public.casino_seats add column if not exists bet_room text;
create or replace function public.casino_seat_stake(p_seat_id bigint, p_amount bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare s public.casino_seats; b bigint; rm text;
begin
  select * into s from public.casino_seats where id = p_seat_id and left_at is null for update;
  if s.id is null then raise exception 'casino: not seated' using errcode = 'P0001'; end if;
  rm := public.casino_my_room(s.user_id);   -- before the chips leave the wallet
  b := public.casino_take_bet(s.user_id, s.game, p_amount, p_note);
  update public.casino_seats set riding = riding + p_amount, bet_room = case when riding = 0 then rm else bet_room end where id = s.id;
  return b;
end $$;

create or replace function public.casino_seat_settle(p_seat_id bigint, p_release bigint, p_payout bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare s public.casino_seats; b bigint;
begin
  select * into s from public.casino_seats where id = p_seat_id for update;
  if s.id is null then raise exception 'casino: no such seat' using errcode = 'P0001'; end if;
  if p_release < 0 or p_release > s.riding or p_payout < 0 then
    raise exception 'casino: bad settlement' using errcode = 'P0001';
  end if;
  update public.casino_seats set riding = riding - p_release where id = s.id;
  if p_payout > 0 and s.bet_room is distinct from public.casino_my_room(s.user_id) and s.bet_room is not null then
    p_note := coalesce(p_note, '{}'::jsonb) || jsonb_build_object('bet_room', s.bet_room);
  end if;
  b := public.casino_apply(s.user_id, s.game, p_payout, p_note);
  return b;
end $$;

create or replace function public.casino_diamond_bonus(p_uid uuid, p_game text, p_delta bigint, p_note jsonb)
returns bigint
language plpgsql stable security definer set search_path = public as $$
declare net bigint; pct int;
begin
  if p_delta is null or p_delta <= 0 or p_game is null
     or p_game not in ('slots', 'poker', 'blackjack', 'race', 'roulette', 'craps') then
    return 0;
  end if;
  if coalesce(p_note->>'refund' = 'true', false) then return 0; end if;
  pct := coalesce((public.casino_tier(p_uid)->>'pct')::int, 0) + public.casino_room_pct(coalesce(p_note->>'bet_room', public.casino_my_room(p_uid)));
  if pct = 0 then return 0; end if;
  net := public.casino_feed_net(row(9223372036854775807, p_uid, p_game, p_delta, 0, p_note, now())::public.casino_ledger);
  if net is null or net <= 0 then return 0; end if;
  if pct > 0 then return ceil(net * pct / 100.0)::bigint; end if;
  return -least(net, floor(net * (-pct) / 100.0)::bigint);
end $$;

create or replace function public.casino_apply(p_uid uuid, p_game text, p_delta bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint; bonus bigint := 0;
begin
  if p_delta < 0 and p_game <> 'promo'
     and exists (select 1 from public.casino_promo_offers x
                  where x.user_id = p_uid and x.wager_until is not null and x.settled_at is null
                    and x.wager_until <= now()) then
    perform public.casino_promo_wager_settle(p_uid);
  end if;
  if p_delta > 0 then
    bonus := public.casino_diamond_bonus(p_uid, p_game, p_delta, p_note);
    if bonus <> 0 then
      p_delta := p_delta + bonus;
      p_note := coalesce(p_note, '{}'::jsonb) || jsonb_build_object('diamond_bonus', bonus,
                  'room', coalesce(p_note->>'bet_room', public.casino_my_room(p_uid)));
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

-- The result says what the payout will really be (20261223165000), so it goes by the same room.
create or replace function public.casino_race_resolve(p_table bigint, p_order integer[], p_seed bigint DEFAULT NULL::bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t public.casino_tables; s public.casino_seats; odds jsonb; bets jsonb; b jsonb; priced jsonb;
  pay bigint; tot bigint; results jsonb := '[]'::jsonb; seed bigint;
begin
  select * into t from public.casino_tables where id = p_table and game = 'race' for update;
  if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  if t.phase <> 'betting' then raise exception 'casino: race already run' using errcode = 'P0001'; end if;
  if p_order is null or array_length(p_order, 1) is distinct from 6
     or (select array_agg(x order by x) from unnest(p_order) x) is distinct from array[1, 2, 3, 4, 5, 6] then
    raise exception 'casino: bad finishing order' using errcode = 'P0001';
  end if;
  seed := coalesce(p_seed, floor(random() * 2147483647)::bigint);
  odds := coalesce(t.state->'odds', public.casino_race_odds(t.state->'horses'));
  for s in select * from public.casino_seats
            where table_id = t.id and riding > 0 and (state->>'race_no')::int = t.hand_no
            order by seat, id loop
    bets := public.casino_race_seat_bets(s.state);
    priced := '[]'::jsonb; tot := 0;
    for b in select x from jsonb_array_elements(bets) x loop
      pay := public.casino_race_bet_payout(b, p_order, odds);
      tot := tot + pay;
      priced := priced || jsonb_build_array(b || jsonb_build_object('payout', pay));
    end loop;
    results := results || jsonb_build_array(jsonb_build_object(
      'seat_id', s.id, 'seat', s.seat, 'uid', s.user_id, 'name', s.name,
      'horse', (bets->0->'horses'->>0)::int, 'bets', priced,
      'bet', s.riding, 'payout', tot,
      'bonus', public.casino_diamond_bonus(s.user_id, 'race', tot,   -- 2026-12-23
        jsonb_build_object('table_id', t.id, 'race_no', t.hand_no, 'bet_room', s.bet_room))));
  end loop;
  update public.casino_tables
     set phase = 'racing', phase_at = now() + interval '64 seconds', updated_at = now(),
         state = state || jsonb_build_object('order', to_jsonb(p_order), 'seed', seed, 'results', results,
                                             'odds', odds, 'unsettled', true)
   where id = t.id;
  return results;
end $$;

-- ---------- 2. sitting down: same game, any table ----------
create or replace function public.casino_sit(p_game text, p_solo boolean DEFAULT false, p_table bigint DEFAULT NULL::bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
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
end $$;

create or replace function public.casino_join_why_not(p_req uuid, p_host uuid, p_game text)
returns text
language plpgsql stable security definer set search_path = public as $$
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
  if not t.private then
    select count(*) into n from public.casino_seats s where s.table_id = t.id and s.left_at is null;
    if n >= t.max_seats then return 'table full'; end if;
  end if;
  return null;
end $$;

-- The guest keeps the room he is in: only his seat in this game moves.
create or replace function public.casino_join_try_seat(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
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
       set private = false, max_seats = 6, updated_at = now(),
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
end $$;

-- ---------- 3. changing rooms: the seats stay ----------
-- Still only between hands (nothing riding), so a bet is never carried from one room's limits into another's.
create or replace function public.casino_room(p_room text)
returns jsonb
language plpgsql security definer set search_path = public as $$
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
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = u for update;
  if exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_wallets set room = p_room where user_id = u;
  return jsonb_build_object('ok', true, 'room', public.casino_my_room(u), 'diamond', public.casino_diamond_view(u));
end $$;

create or replace function public.casino_vip_accept()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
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
  if v.paid_invite < v.invite_no then
    update public.casino_vip set paid_invite = v.invite_no where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $$;

create or replace function public.casino_rob_resolve(p_uid uuid, p_roll double precision)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.casino_vip; c jsonb := public.casino_vip_cfg(); bal bigint; ok boolean; odds float;
begin
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = p_uid and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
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
end $$;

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
  -- under 10M the room is the main floor again (the total here is final: deferred trigger)
  if tot < (c->>'tenm_at')::bigint then
    update public.casino_wallets set room = 'main' where user_id = p_uid and room = 'tenm';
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
       and not public.casino_in_custody(p_uid) then
      which := case when v.club_at is not null and not public.casino_evil_only(p_uid) then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', (c->>'club_reload')::bigint,
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;

-- the races' poll: a seat that moved while the answer waited is looked up again
create or replace function public.casino_race_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare u uuid; me public.casino_seats; t public.casino_tables; r public.casino_rounds;
begin
  u := public.casino_require_loser();
  me := public.casino_my_seat(u, 'race');
  if me.id is null then
    select * into r from public.casino_rounds where user_id = u and game = 'race' and status = 'done'
     order by id desc limit 1;
    return jsonb_build_object('table', null,
      'balance', (select balance from public.casino_wallets where user_id = u))
      || case when r.state ? 'horses' and r.created_at > now() - interval '10 minutes' then
           jsonb_build_object('last_result', jsonb_build_object('table_id', r.state->'table_id', 'race_no', r.state->'race_no',
             'horses', r.state->'horses', 'order', r.state->'order', 'winner', (r.state->'order'->>0)::int, 'seed', r.state->'seed',
             'bets', jsonb_build_array(jsonb_build_object('me', true, 'name', r.state->'name', 'horse', r.state->'horse',
               'bets', r.state->'bets', 'bet', r.bet, 'payout', r.payout, 'bonus', r.state->'bonus'))))
         else '{}'::jsonb end;
  end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id and left_at is null;
  if not found then return public.casino_race_state(); end if;   -- stood up or moved to a friend's table while this waited
  t := public.casino_race_tick(me.table_id);
  return public.casino_race_view(t.id, u);
end $$;
