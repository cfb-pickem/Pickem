-- Casino money fixes from the 12-23 bug hunt (MONEY-4, 5, 6, 7, 12, 13, SLOTS-4, 15).
-- Additive and re-runnable: create or replace only, no table changes, no DROP / DELETE / TRUNCATE.
-- Every function below is its latest version with only the marked lines changed.

-- ---------- 1. A bet going in while the player is moved off his seat (MONEY-4, 13) ----------
-- The mover read "nothing riding" before the bet committed, then stamped the seat left with the
-- chips on it: never dealt, raced or refunded. Now the mover takes the seat row first (a bet in
-- flight finishes, then shows) and never stamps a seat that has chips on it.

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
    update public.casino_seats set left_at = now() where user_id = r.requester and left_at is null and riding = 0;
    update public.casino_wallets set room = t.room where user_id = r.requester;
  elsif me.id is not null then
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

create or replace function public.casino_vip_accept()
returns jsonb language plpgsql security definer set search_path = public as $$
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
      update public.casino_seats set left_at = now() where user_id = u and left_at is null and riding = 0;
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
    update public.casino_seats set left_at = now() where user_id = u and left_at is null and riding = 0;
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $$;

create or replace function public.casino_room(p_room text)
returns jsonb language plpgsql security definer set search_path = public as $$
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
  update public.casino_seats set left_at = now() where user_id = u and left_at is null and riding = 0;
  update public.casino_wallets set room = p_room where user_id = u;
  return jsonb_build_object('ok', true, 'room', public.casino_my_room(u), 'diamond', public.casino_diamond_view(u));
end $$;

create or replace function public.casino_rob_resolve(p_uid uuid, p_roll double precision)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    update public.casino_seats set left_at = now() where user_id = p_uid and left_at is null and riding = 0;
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

-- ---------- 2. The bonus clock: only chips really put in play count (MONEY-5, 6) ----------
-- A cancelled race bet or a craps bet taken down is not a wager. Per race / craps round the
-- refunds come off the wagers, but never below 0: taking back a bet from before the claim costs
-- nothing. After the buzzer a refund comes off the clock's wagers only once it is more than what
-- was bet there since.

create or replace function public.casino_promo_wagered(o public.casino_promo_offers)
returns bigint language sql stable security definer set search_path = public as $$
  with rows as (
    select l.id, -l.delta as d, l.created_at <= o.wager_until as intime,
           case l.game when 'race' then concat_ws(':', l.game, l.note->>'table_id', l.note->>'race_no')
                       when 'craps' then concat_ws(':', l.game, l.note->>'round_id') else l.game end as k
      from public.casino_ledger l
     where l.user_id = o.user_id and l.id > o.wager_mark and public.casino_promo_wager_game(l.game)
       and (l.delta < 0 or (l.game in ('race', 'craps') and l.note->>'refund' = 'true'))
  ), runs as (
    select k, intime, d, sum(d) over (partition by k, intime order by id) as run from rows
  ), parts as (
    select k, intime, sum(d) as s, least(0, min(run)) as low from runs group by k, intime
  )
  select coalesce(sum(w), 0)::bigint from (
    select greatest(0, coalesce(sum(s - low) filter (where intime), 0) + coalesce(sum(low) filter (where not intime), 0)) as w
      from parts group by k) x
$$;

create or replace function public.casino_promo_wager_settle(p_uid uuid default null, p_early boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare r record; o public.casino_promo_offers; w bigint; b bigint; claw bigint; n int := 0; out_ bigint; parked bigint;
begin
  for r in select x.id, x.user_id from public.casino_promo_offers x
            where x.wager_until is not null and x.settled_at is null
              and (p_uid is null or x.user_id = p_uid)
              and (x.wager_until <= now() or p_early)
            order by x.id loop
    perform 1 from public.casino_wallets where user_id = r.user_id for update;   -- wallet first
    select * into o from public.casino_promo_offers where id = r.id for update;
    continue when o.settled_at is not null;
    w := public.casino_promo_wagered(o);
    -- race and craps bets still out can be taken back: they don't close the clock early
    out_ := case when o.wager_until > now() then
        coalesce((select sum(s.riding) from public.casino_seats s join public.casino_tables t on t.id = s.table_id
                   where s.user_id = o.user_id and s.game = 'race' and s.left_at is null and t.phase = 'betting'), 0)
      + coalesce((select sum(c.bet) from public.casino_rounds c where c.user_id = o.user_id and c.game = 'craps' and c.status = 'open'), 0)
      else 0 end;
    if o.wager_until > now() and w - out_ < o.wager_need then continue; end if;   -- still running
    select balance into b from public.casino_wallets where user_id = o.user_id;
    claw := greatest(0, least(o.wager_need - least(w, o.wager_need), coalesce(b, 0)));
    if claw > 0 then
      perform public.casino_apply(o.user_id, 'promo', -claw,
        jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'unwagered bonus',
                           'wagered', least(w, o.wager_need), 'need', o.wager_need));
    end if;
    -- what the wallet couldn't cover, up to the chips on the hold'em table: owed when they come back
    parked := least(o.wager_need - least(w, o.wager_need) - claw,
      coalesce((select sum(s.riding) from public.casino_seats s where s.user_id = o.user_id and s.game = 'holdem' and s.left_at is null), 0));
    update public.casino_promo_offers
       set wagered = least(w, o.wager_need), clawed = claw, settled_at = now(),
           paid = paid - claw,
           result = coalesce(result, '{}'::jsonb) || jsonb_build_object('wagered', least(w, o.wager_need), 'clawed', claw)
                    || case when parked > 0 then jsonb_build_object('parked', parked) else '{}'::jsonb end
     where id = o.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- After the clock is settled, the unearned part can still come back to the wallet two ways:
-- hold'em chips cashed out ('parked' above), and a race or craps bet that counted and is then taken
-- back. It goes back to Picky right there: never more than is still owed, never more than what
-- just came back. Hold'em chips lost at the table, or added after the buzzer, are never chased.
create or replace function public.casino_promo_wager_late(p_row public.casino_ledger)
returns bigint language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; w bigint; claw bigint; back bigint := greatest(0, p_row.delta); total bigint := 0;
begin
  for o in select * from public.casino_promo_offers
            where user_id = p_row.user_id and settled_at is not null and wagered is not null
              and case when p_row.game = 'holdem' then result ? 'parked' else wager_until > now() - interval '1 day' end
            order by id for update loop
    if p_row.game = 'holdem' then
      if p_row.delta < 0 then   -- a new buy-in: only what is left of the parked chips is still owed
        update public.casino_promo_offers set result = result || jsonb_build_object('parked', least((result->>'parked')::bigint,
            coalesce((select sum(s.riding) from public.casino_seats s
                       where s.user_id = o.user_id and s.game = 'holdem' and s.left_at is null), 0))) where id = o.id;
        continue;
      end if;
      w := o.wagered;
      claw := least((o.result->>'parked')::bigint, back);
    else
      w := least(o.wagered, public.casino_promo_wagered(o));
      claw := least(o.wagered - w, back);
    end if;
    if claw > 0 then
      perform public.casino_apply(o.user_id, 'promo', -claw,
        jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'unwagered bonus', 'wagered', w, 'need', o.wager_need));
    end if;
    update public.casino_promo_offers
       set wagered = w, clawed = clawed + claw, paid = paid - claw,
           result = (result - 'parked') || jsonb_build_object('wagered', w, 'clawed', clawed + claw)
     where id = o.id and (claw > 0 or p_row.game = 'holdem');
    back := back - claw; total := total + claw;
  end loop;
  return total;
end $$;
revoke execute on function public.casino_promo_wager_late(public.casino_ledger) from public, anon, authenticated;

create or replace function public.casino_promo_ledger_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.game in ('broke', 'slots', 'poker', 'blackjack', 'race') and new.delta > 0
     and exists (select 1 from public.casino_promo_offers
                  where user_id = new.user_id and status = 'armed' and mech in ('reload_match', 'win_boost')) then
    begin
      perform public.casino_promo_fire(new);
    exception when others then
      raise warning 'casino promo fire failed: %', sqlerrm;   -- a promo hiccup never breaks a payout
    end;
  end if;
  if (new.game = 'holdem' or (new.game in ('race', 'craps') and new.note->>'refund' = 'true'))
     and exists (select 1 from public.casino_promo_offers where user_id = new.user_id and settled_at is not null) then
    begin
      perform public.casino_promo_wager_late(new);
    exception when others then
      raise warning 'casino promo late claw failed: %', sqlerrm;
    end;
  end if;
  return null;
end $$;

-- ---------- 3. Free spins play in every room (MONEY-7) ----------
-- The spin is Picky's money at a fixed bet: it plays by the main floor's rules (no room minimum,
-- no room odds) and the player stays in his room. An overdue bonus clock is settled before the
-- spin, so what it takes back is not booked as this spin's loss (SLOTS-4); the balance in the
-- answer has a win boost in it (SLOTS-15).

create or replace function public.casino_promo_spin_resolve(p_uid uuid, p_id bigint, p_stops int[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b0 bigint; r jsonb; bet bigint; rm text;
begin
  select * into o from public.casino_promo_offers where id = p_id for update;
  if o.id is null or o.user_id is distinct from p_uid or o.mech <> 'free_spins' then
    raise exception 'casino: no such offer' using errcode = 'P0001';
  end if;
  if o.status = 'offered' then raise exception 'casino: redeem it first' using errcode = 'P0001'; end if;
  if o.status <> 'armed' or coalesce(o.spins_left, 0) <= 0 then
    raise exception 'casino: no free spins left' using errcode = 'P0001';
  end if;
  if o.arm_until <= now() then raise exception 'casino: offer expired' using errcode = 'P0001'; end if;
  bet := (o.params->>'bet')::bigint;
  perform public.casino_promo_wager_settle(p_uid);
  select balance, room into b0, rm from public.casino_wallets where user_id = p_uid for update;
  update public.casino_wallets set room = 'main' where user_id = p_uid and room <> 'main';
  perform public.casino_apply(p_uid, 'promo', bet, jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free spin'));
  r := public.casino_slots_resolve(p_uid, bet, p_stops);
  update public.casino_wallets set room = rm where user_id = p_uid and room <> rm;
  update public.casino_promo_offers
     set spins_left = spins_left - 1,
         paid = paid + ((r->>'balance')::bigint - b0),
         status = case when spins_left - 1 <= 0 then 'used' else status end,
         used_at = case when spins_left - 1 <= 0 then now() end
   where id = o.id returning * into o;
  return r || jsonb_build_object('spins_left', o.spins_left, 'offer', public.casino_promo_view(o), 'won', (r->>'balance')::bigint - b0,
    'balance', (select balance from public.casino_wallets where user_id = p_uid));
end $$;

-- ---------- 4. Null arguments (MONEY-12) ----------

create or replace function public.casino_sit(p_game text, p_solo boolean default false, p_table bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    if t.room <> rm then raise exception 'casino: that table is in the other room' using errcode = 'P0001'; end if;
    if t.private or (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      raise exception 'casino: table full' using errcode = 'P0001';
    end if;
  else
    select tt.* into t from public.casino_tables tt
     where tt.game = p_game and not tt.private and tt.room = rm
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

create or replace function public.casino_offer_optout(p_out boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_out is null then raise exception 'casino: offers on or off?' using errcode = 'P0001'; end if;
  perform public.casino_promo_set_optout(u, p_out, 'page');
  return jsonb_build_object('opted_out', p_out);
end $$;

create or replace function public.casino_roulette_resolve(p_uid uuid, p_wheel text, p_bets jsonb, p_pocket int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b jsonb; i int := 0; total bigint := 0; pay bigint := 0; amt bigint; cov int[]; wins jsonb := '[]'::jsonb;
        bets jsonb := '[]'::jsonb; b0 bigint; bal bigint; np int;
begin
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  if p_bets is null or jsonb_typeof(p_bets) <> 'array' or jsonb_array_length(p_bets) < 1 or jsonb_array_length(p_bets) > 40 then
    raise exception 'casino: 1 to 40 bets a spin' using errcode = 'P0001';
  end if;
  np := case p_wheel when 'european' then 37 else 38 end;
  if p_pocket is null or p_pocket < 0 or p_pocket >= np then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  for b in select x from jsonb_array_elements(p_bets) x loop
    if jsonb_typeof(b->'amount') is distinct from 'number' or (b->>'amount') !~ '^[0-9]+$' then
      raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001';
    end if;
    amt := (b->>'amount')::bigint;
    if amt < 1 then raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001'; end if;
    cov := public.casino_roulette_cover(p_wheel, b);
    total := total + amt;
    bets := bets || jsonb_build_array(jsonb_build_object('kind', b->>'kind', 'nums', to_jsonb(cov), 'n', b->'n', 'amount', amt));
    if p_pocket = any(cov) then
      pay := pay + amt * (public.casino_roulette_pays(b->>'kind') + 1);
      wins := wins || jsonb_build_array(jsonb_build_object('i', i, 'kind', b->>'kind', 'amount', amt,
                'ret', amt * (public.casino_roulette_pays(b->>'kind') + 1)));
    end if;
    i := i + 1;
  end loop;
  b0 := public.casino_take_bet(p_uid, 'roulette', total, jsonb_build_object('bet', total, 'wheel', p_wheel, 'what', 'spin'));
  if pay > 0 then
    perform public.casino_apply(p_uid, 'roulette', pay, jsonb_build_object('bet', total, 'wheel', p_wheel, 'pocket', p_pocket));
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  perform public.casino_result_log(p_uid, 'roulette', p_wheel, total, bal - b0 + total,
    jsonb_build_object('pocket', p_pocket, 'wheel', p_wheel, 'bets', jsonb_array_length(p_bets), 'pay', pay));
  return jsonb_build_object('pocket', p_pocket, 'label', case when p_pocket = 37 then '00' else p_pocket::text end,
    'color', case when p_pocket in (0, 37) then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end,
    'wheel', p_wheel, 'total', total, 'payout', pay, 'paid', bal - b0 + total, 'wins', wins, 'bets', bets, 'balance', bal);
end $$;

create or replace function public.casino_roulette_spin(p_wheel text, p_bets jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  return public.casino_roulette_resolve(u, p_wheel, p_bets,
    public.casino_rand_int(case p_wheel when 'european' then 37 else 38 end));
end $$;
