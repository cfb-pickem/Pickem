-- Racing, the $10 Million Club and New Year's: fixes from the 2026-12-23 bug hunt (RACE-1, 4, 5, 6, 7, 8, 9).
-- Additive and re-runnable: create or replace only. Each function is its latest version with the
-- lines marked "2026-12-23" changed. Old pages ignore the new fields.

-- RACE-1: no 1,000,000 ceiling on a ticket (the room's own max is casino_take_bet's job).
create or replace function public.casino_race_norm_bet(p_type text, p_horses integer[], p_unit bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare n int; hs int[]; combos int; lo int; hi int;
begin
  if p_type is null or p_type not in ('win', 'place', 'show', 'exacta', 'exacta_box', 'trifecta', 'trifecta_box', 'quinella') then
    raise exception 'casino: pick a bet type' using errcode = 'P0001';
  end if;
  if p_horses is null or array_length(p_horses, 1) is null
     or exists (select 1 from unnest(p_horses) x where x is null or x < 1 or x > 6) then
    raise exception 'casino: pick a horse 1 to 6' using errcode = 'P0001';
  end if;
  n := array_length(p_horses, 1);
  if (select count(distinct x) from unnest(p_horses) x) <> n then
    raise exception 'casino: pick each horse once' using errcode = 'P0001';
  end if;
  lo := case p_type when 'win' then 1 when 'place' then 1 when 'show' then 1 when 'exacta' then 2 when 'quinella' then 2
                    when 'trifecta' then 3 when 'exacta_box' then 2 when 'trifecta_box' then 3 end;
  hi := case when p_type in ('exacta_box', 'trifecta_box') then 6 else lo end;
  if n < lo or n > hi then
    raise exception 'casino: that bet needs % horses', case when lo = hi then lo::text else lo || ' to ' || hi end
      using errcode = 'P0001';
  end if;
  if p_unit is null or p_unit < 1 or p_unit > 1000000000000 then   -- 2026-12-23: only so the math can't overflow
    raise exception 'casino: bets are 1 to 1,000,000,000,000 Picky Bucks' using errcode = 'P0001';
  end if;
  hs := case when p_type in ('exacta', 'trifecta') then p_horses
             else (select array_agg(x order by x) from unnest(p_horses) x) end;
  combos := case p_type when 'exacta_box' then n * (n - 1) when 'trifecta_box' then n * (n - 1) * (n - 2) else 1 end;
  return jsonb_build_object('type', p_type, 'horses', to_jsonb(hs), 'unit', p_unit,
                            'combos', combos, 'cost', p_unit * combos);
end $$;

-- RACE-7: each result carries the tier / room bonus the ledger will pay with it.
create or replace function public.casino_race_resolve(p_table bigint, p_order integer[], p_seed bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
        jsonb_build_object('table_id', t.id, 'race_no', t.hand_no))));
  end loop;
  update public.casino_tables
     set phase = 'racing', phase_at = now() + interval '64 seconds', updated_at = now(),
         state = state || jsonb_build_object('order', to_jsonb(p_order), 'seed', seed, 'results', results,
                                             'odds', odds, 'unsettled', true)
   where id = t.id;
  return results;
end $$;

-- RACE-8: the round keeps the horses, so the race can still be shown after the seat is gone.
create or replace function public.casino_race_settle(p_table bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare t public.casino_tables; r jsonb; s public.casino_seats;
begin
  select * into t from public.casino_tables where id = p_table and game = 'race' for update;
  if t.id is null or not coalesce((t.state->>'unsettled')::boolean, false) then return; end if;
  for r in select x from jsonb_array_elements(coalesce(t.state->'results', '[]'::jsonb)) x loop
    select * into s from public.casino_seats where id = (r->>'seat_id')::bigint for update;
    continue when s.id is null;
    perform public.casino_seat_settle(s.id, least(s.riding, (r->>'bet')::bigint), (r->>'payout')::bigint,
      jsonb_build_object('table_id', t.id, 'race_no', t.hand_no, 'won', (r->>'payout')::bigint > 0));
    update public.casino_seats set state = '{}'::jsonb where id = s.id;
    insert into public.casino_rounds (user_id, game, status, bet, payout, state)
    values (s.user_id, 'race', 'done', (r->>'bet')::bigint, (r->>'payout')::bigint, jsonb_build_object(
      'table_id', t.id, 'race_no', t.hand_no, 'horse', (r->>'horse')::int, 'bets', r->'bets',
      'order', t.state->'order', 'seed', t.state->'seed',
      'name', r->>'name', 'bonus', r->'bonus', 'horses', t.state->'horses'));   -- 2026-12-23
  end loop;
  update public.casino_tables set state = state - 'unsettled', updated_at = now() where id = t.id;
end $$;

-- ... and the lobby answer carries my last race for 10 minutes (hidden tab, stood up, or off the Club's list).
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
  if (select left_at from public.casino_seats where id = me.id) is not null then   -- stood up while this waited
    return public.casino_race_state();
  end if;
  update public.casino_seats set last_seen = now() where id = me.id;
  t := public.casino_race_tick(me.table_id);
  return public.casino_race_view(t.id, u);
end $$;

-- RACE-5, RACE-6: under 10,000,000 the Club seat and the Club room go, like Vegas's.
create or replace function public.casino_vip_sync(p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
  -- 2026-12-23: empty Club seats go and the room is the main floor again (the total here is final: deferred trigger)
  if tot < (c->>'tenm_at')::bigint then
    update public.casino_seats s set left_at = now()
      from public.casino_tables t
     where t.id = s.table_id and s.user_id = p_uid and s.left_at is null and s.riding = 0 and t.room = 'tenm';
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
      -- off the VIP floor: empty VIP seats go, the room is the main floor again
      update public.casino_seats s set left_at = now()
        from public.casino_tables t
       where t.id = s.table_id and s.user_id = p_uid and s.left_at is null and s.riding = 0
         and t.room in ('vegas', 'evil');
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

-- RACE-4: video poker coins past 1,000,000 where the room has no max.
create or replace function public.casino_vpx_start(p_uid uuid, p_game text, p_coins integer, p_coin bigint, p_deck integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare r public.casino_rounds; old public.casino_rounds; bet bigint; wins jsonb;
begin
  if public.casino_vpx_games()->p_game is null then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  if p_coins is null or p_coins < 1 or p_coins > 5 then raise exception 'casino: 1 to 5 coins' using errcode = 'P0001'; end if;
  if p_coin is null or p_coin < 1 or p_coin > 1000000000000 then raise exception 'casino: bad coin' using errcode = 'P0001'; end if;
  if p_deck is null or cardinality(p_deck) <> 52
     or (select count(distinct c) from unnest(p_deck) c where c between 0 and 51) <> 52 then
    raise exception 'casino: bad deck' using errcode = 'P0001';
  end if;
  bet := p_coins * p_coin;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  select * into old from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if old.id is not null then
    if old.state->>'phase' = 'won' then perform public.casino_vpx_settle(old.id);
    else raise exception 'casino: finish your hand first' using errcode = 'P0001'; end if;
  end if;
  begin
    insert into public.casino_rounds (user_id, game, status, bet, state)
    values (p_uid, 'poker', 'open', bet, jsonb_build_object('variant', p_game, 'coins', p_coins, 'coin', p_coin,
            'deck', to_jsonb(p_deck), 'cards', to_jsonb(p_deck[1:5]), 'phase', 'deal'))
    returning * into r;
  exception when unique_violation then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end;
  perform public.casino_take_bet(p_uid, 'poker', bet, jsonb_build_object('round_id', r.id, 'what', 'deal', 'game', p_game));
  wins := public.casino_jp_contribute(p_uid, 'poker', bet, null, null, p_game);
  update public.casino_rounds set state = state || jsonb_build_object('jackpots', wins) where id = r.id returning * into r;
  return public.casino_vpx_view(r);
end $$;

-- RACE-9: the bubbly is tonight only, so "back tomorrow" was wrong.
create or replace function public.casino_nye_claim_core(p_uid uuid, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare w record; amt bigint := public.casino_giveaway_cfg('nye_bonus'); b bigint; ins integer; budget bigint;
begin
  select * into w from public.casino_nye_window();
  if p_at < w.opens_at or p_at >= w.closes_at then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', false, 'balance', b,
             'reason', case when p_at < w.opens_at then 'early' else 'late' end,
             'message', case when p_at < w.opens_at
               then 'The bubbly pops at midnight in Aruba: 10:00 PM Central on New Year''s Eve.'
               else 'Missed it. The bubbly went flat at 10:30. Happy New Year anyway.' end);
  end if;
  -- Ask the budget first: casino_giveaway_left takes the budget lock until commit (like the
  -- daily chest), so a second tap racing this one waits here and then sees the claim below.
  budget := public.casino_giveaway_left(p_uid);
  if exists (select 1 from public.casino_nye_claims where user_id = p_uid and year = w.yr) then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', true, 'balance', b,
             'message', 'You already popped yours. One pop per loser.');
  end if;
  -- Over the budget: refused, nothing used up. The ledger guard is the hard backstop.
  if amt <= 0 or amt > budget then
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', false, 'reason', 'tapped_out', 'balance', b,
             'message', 'Picky''s out of free chips for tonight. The bubbly is gone. Happy New Year anyway.');
  end if;
  insert into public.casino_nye_claims (user_id, year, amount) values (p_uid, w.yr, amt)
  on conflict (user_id, year) do nothing;
  get diagnostics ins = row_count;
  if ins = 0 then
    -- a second tap that raced the first: same answer, nothing paid
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', true, 'balance', b,
             'message', 'You already popped yours. One pop per loser.');
  end if;
  b := public.casino_apply(p_uid, 'promo', amt, jsonb_build_object('kind', 'nye', 'what', 'Midnight in Aruba', 'year', w.yr));
  return public.casino_nye_view(p_uid, p_at) || jsonb_build_object('ok', true, 'already', false, 'paid', amt, 'balance', b,
           'message', 'Happy New Year from Aruba! ' || to_char(amt, 'FM999,999') || ' Picky Bucks. Don''t spend it all in one hand.');
end $$;
