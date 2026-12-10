-- Picky's Losers Casino: horse racing fixes + real betting (Charlie, 2026-12-10).
--
-- What changes on top of 20261210150400_casino_racing.sql:
--   * Bet types: win, place, show, exacta, exacta box, trifecta, trifecta box,
--     quinella. Several bets per player per race (max 10). A box costs every
--     combo up front (combos x unit) through casino_seat_stake, so the wallet
--     can never go negative.
--   * Fixed odds for every bet, dealt WITH the card (state.odds) and shown
--     before betting. Win keeps the fractional odds. The rest are priced off the
--     same Plackett-Luce model the draw uses: pays 0.85 / chance per 1 staked
--     (house edge 15%), floor 1.05x, cap 5,000x. Stored in hundredths
--     ("mult"): a winning ticket returns floor(unit * mult / 100), stake included.
--   * Races run about a minute: the 'racing' phase is 64 s (60 s animation).
--   * Money moves when the race ENDS (racing -> done), not at post time, so no
--     balance anywhere (other games' tabs, the broke check, Picky) shows the
--     result before the horses cross the line. Bettors who walk away are still
--     paid on the next tick by anyone at the table (or themselves on return).
--   * Post time: a private (solo) table posts when its player presses Post time
--     (casino_race_ready). A shared table posts when every live seat has bet and
--     is ready, or 30 s after the first bet.
--   * casino_race_bet(horse, bet) still works: it replaces all my bets with one
--     win bet and marks me ready (old clients and tests).
--   * Card fallback (after 5000 failed tries) is now inside the house-edge band.
--
-- Additive only: create or replace, grants. No DROP / DELETE / TRUNCATE. Re-runnable.

-- A fresh random card (fallback fixed: the old one had overround 1.20, outside the band).
create or replace function public.casino_race_new_card()
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  m_num int[] := array[1, 3, 2, 5, 3, 4, 5, 8, 10, 15, 20];
  m_den int[] := array[1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1];
  names text[] := array[
    'Hook ''Em Hustle', 'Roll Tide Rocket', 'Pick Six Pete', 'Hail Mary Hooves',
    'Fourth and Long Shot', 'Flea Flicker', 'Targeting Review', 'Transfer Portal',
    'Red Zone Runner', 'Coffin Corner', 'Bowl Eligible', 'Muffed Punt',
    'Pylon Cam', 'Garbage Time Glory', 'Two Minute Drill', 'Sack Lunch',
    'Onside Surprise', 'Rivalry Week', 'Fake Punt Frank', 'Bye Week Blues'];
  silks text[] := array[
    '#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa',
    '#ff7a00', '#ffffff', '#ec407a', '#00bcd4', '#6d4c41'];
  idx int[]; fav int; s numeric; tries int := 0;
  pick_names text[]; pick_silks text[]; horses jsonb := '[]'::jsonb; k int;
begin
  loop
    tries := tries + 1;
    fav := 1 + floor(random() * 3)::int;
    idx := array[fav];
    for k in 1..5 loop
      idx := idx || (fav + 1 + floor(random() * (11 - fav))::int);
    end loop;
    s := 0;
    for k in 1..6 loop s := s + m_den[idx[k]]::numeric / (m_num[idx[k]] + m_den[idx[k]]); end loop;
    exit when (select count(*) from unnest(idx[2:6]) i where i < 8) >= 2
          and (select count(*) from unnest(idx[2:6]) i where i >= 8) >= 1
          and s >= 1 / 0.90 and s <= 1 / 0.85;
    if tries >= 5000 then
      idx := array[3, 4, 6, 7, 9, 10];  -- 2-1 favorite, overround ~1.139 (in the band)
      exit;
    end if;
  end loop;
  select array_agg(i order by random()) into idx from unnest(idx) i;
  select array_agg(x order by random()) into pick_names from (select x from unnest(names) x order by random() limit 6) q;
  select array_agg(x order by random()) into pick_silks from (select x from unnest(silks) x order by random() limit 6) q;
  for k in 1..6 loop
    horses := horses || jsonb_build_array(jsonb_build_object(
      'n', k, 'name', pick_names[k], 'num', m_num[idx[k]], 'den', m_den[idx[k]], 'color', pick_silks[k]));
  end loop;
  return horses;
end $$;

-- The price of 0.85 / chance in hundredths, floor 105 (1.05x), cap 500000 (5,000x).
-- Mirrors racingLogic.js priceOf().
create or replace function public.casino_race_price(p float8)
returns int
language sql immutable security definer set search_path = public
as $$ select least(500000, greatest(105, floor(85.0::float8 / p)::int)) $$;

-- Every price on a card: {win:{"n"}, place:{"n"}, show:{"n"}, exacta:{"a-b"},
-- quinella:{"a-b" a<b}, trifecta:{"a-b-c"}}. Mirrors racingLogic.js oddsTable()
-- (same loop order, same float8 math).
create or replace function public.casino_race_odds(p_horses jsonb)
returns jsonb
language plpgsql immutable security definer set search_path = public
as $$
declare
  w float8[] := array[0, 0, 0, 0, 0, 0]::float8[]; p float8[] := array[0, 0, 0, 0, 0, 0]::float8[];
  pl float8[] := array[0, 0, 0, 0, 0, 0]::float8[]; sh float8[] := array[0, 0, 0, 0, 0, 0]::float8[];
  s float8 := 0; h jsonb; n int; i int; j int; k int; pij float8; pijk float8;
  win jsonb := '{}'; place jsonb := '{}'; show jsonb := '{}';
  ex jsonb := '{}'; qu jsonb := '{}'; tr jsonb := '{}';
begin
  for h in select x from jsonb_array_elements(p_horses) x loop
    n := (h->>'n')::int;
    w[n] := (h->>'den')::float8 / ((h->>'num')::float8 + (h->>'den')::float8);
    win := win || jsonb_build_object(n::text, 100 + (100 * (h->>'num')::int) / (h->>'den')::int);
  end loop;
  for i in 1..6 loop s := s + w[i]; end loop;
  for i in 1..6 loop p[i] := w[i] / s; end loop;
  for i in 1..6 loop
    for j in 1..6 loop
      continue when j = i;
      pij := p[i] * p[j] / (1 - p[i]);
      ex := ex || jsonb_build_object(i || '-' || j, public.casino_race_price(pij));
      pl[i] := pl[i] + pij; pl[j] := pl[j] + pij;
      for k in 1..6 loop
        continue when k = i or k = j;
        pijk := pij * p[k] / (1 - p[i] - p[j]);
        tr := tr || jsonb_build_object(i || '-' || j || '-' || k, public.casino_race_price(pijk));
        sh[i] := sh[i] + pijk; sh[j] := sh[j] + pijk; sh[k] := sh[k] + pijk;
      end loop;
    end loop;
  end loop;
  for i in 1..5 loop
    for j in i + 1..6 loop
      qu := qu || jsonb_build_object(i || '-' || j,
        public.casino_race_price(p[i] * p[j] / (1 - p[i]) + p[j] * p[i] / (1 - p[j])));
    end loop;
  end loop;
  for i in 1..6 loop
    place := place || jsonb_build_object(i::text, public.casino_race_price(pl[i]));
    show := show || jsonb_build_object(i::text, public.casino_race_price(sh[i]));
  end loop;
  return jsonb_build_object('win', win, 'place', place, 'show', show,
                            'exacta', ex, 'quinella', qu, 'trifecta', tr);
end $$;

-- Validate a bet and price its cost: {type, horses, unit, combos, cost}.
-- Exacta/trifecta keep the order picked; boxes and quinella are sorted.
create or replace function public.casino_race_norm_bet(p_type text, p_horses int[], p_unit bigint)
returns jsonb
language plpgsql immutable security definer set search_path = public
as $$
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
  if p_unit is null or p_unit < 1 or p_unit > 1000000 then
    raise exception 'casino: bets are 1 to 1,000,000 Picky Bucks' using errcode = 'P0001';
  end if;
  hs := case when p_type in ('exacta', 'trifecta') then p_horses
             else (select array_agg(x order by x) from unnest(p_horses) x) end;
  combos := case p_type when 'exacta_box' then n * (n - 1) when 'trifecta_box' then n * (n - 1) * (n - 2) else 1 end;
  return jsonb_build_object('type', p_type, 'horses', to_jsonb(hs), 'unit', p_unit,
                            'combos', combos, 'cost', p_unit * combos);
end $$;

-- What one ticket returns (stake included) for a finishing order. 0 = lost.
create or replace function public.casino_race_bet_payout(p_bet jsonb, p_order int[], p_odds jsonb)
returns bigint
language plpgsql immutable security definer set search_path = public
as $$
declare
  hs int[] := array(select (x)::int from jsonb_array_elements_text(p_bet->'horses') x);
  o1 int := p_order[1]; o2 int := p_order[2]; o3 int := p_order[3];
  m int;
begin
  m := case p_bet->>'type'
    when 'win' then case when hs[1] = o1 then (p_odds->'win'->>hs[1]::text)::int end
    when 'place' then case when hs[1] in (o1, o2) then (p_odds->'place'->>hs[1]::text)::int end
    when 'show' then case when hs[1] in (o1, o2, o3) then (p_odds->'show'->>hs[1]::text)::int end
    when 'exacta' then case when hs[1] = o1 and hs[2] = o2 then (p_odds->'exacta'->>(o1 || '-' || o2))::int end
    when 'exacta_box' then case when o1 = any(hs) and o2 = any(hs) then (p_odds->'exacta'->>(o1 || '-' || o2))::int end
    when 'trifecta' then case when hs[1] = o1 and hs[2] = o2 and hs[3] = o3
                              then (p_odds->'trifecta'->>(o1 || '-' || o2 || '-' || o3))::int end
    when 'trifecta_box' then case when o1 = any(hs) and o2 = any(hs) and o3 = any(hs)
                                  then (p_odds->'trifecta'->>(o1 || '-' || o2 || '-' || o3))::int end
    when 'quinella' then case when least(o1, o2) = least(hs[1], hs[2]) and greatest(o1, o2) = greatest(hs[1], hs[2])
                              then (p_odds->'quinella'->>(least(o1, o2) || '-' || greatest(o1, o2)))::int end
  end;
  return coalesce(floor((p_bet->>'unit')::numeric * m / 100)::bigint, 0);
end $$;

-- A seat's bets on its current race as an array (reads the pre-2026-12-10
-- single win bet {race_no, horse, bet} too, for seats caught mid-bet by the deploy).
create or replace function public.casino_race_seat_bets(p_state jsonb)
returns jsonb
language sql immutable security definer set search_path = public
as $$
  select case
    when jsonb_typeof(p_state->'bets') = 'array' then p_state->'bets'
    when p_state ? 'horse' then jsonb_build_array(jsonb_build_object('type', 'win',
      'horses', jsonb_build_array((p_state->>'horse')::int), 'unit', (p_state->>'bet')::bigint,
      'combos', 1, 'cost', (p_state->>'bet')::bigint))
    else '[]'::jsonb end
$$;

-- Post time with a GIVEN finishing order: price every ticket and start the race.
-- No money moves here (casino_race_settle pays when the race ends). Internal:
-- the tick passes a random order, SQL tests pass a fixed one.
create or replace function public.casino_race_resolve(p_table bigint, p_order int[], p_seed bigint default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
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
      'bet', s.riding, 'payout', tot));
  end loop;
  update public.casino_tables
     set phase = 'racing', phase_at = now() + interval '64 seconds', updated_at = now(),
         state = state || jsonb_build_object('order', to_jsonb(p_order), 'seed', seed, 'results', results,
                                             'odds', odds, 'unsettled', true)
   where id = t.id;
  return results;
end $$;

-- The race is over: pay every ticket priced at post time (also seats that left
-- or stopped polling), record each bettor's round, clear the seats. Idempotent.
create or replace function public.casino_race_settle(p_table bigint)
returns void
language plpgsql security definer set search_path = public
as $$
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
      'order', t.state->'order', 'seed', t.state->'seed'));
  end loop;
  update public.casino_tables set state = state - 'unsettled', updated_at = now() where id = t.id;
end $$;

-- Advance the table through every phase whose timer has run out. Locks the table.
create or replace function public.casino_race_tick(p_table bigint)
returns public.casino_tables
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; live int; bettors int; readies int; i int := 0; card jsonb;
begin
  select * into t from public.casino_tables where id = p_table and game = 'race' for update;
  if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  update public.casino_seats set left_at = now()
   where table_id = t.id and left_at is null and riding = 0
     and last_seen < now() - interval '90 seconds';
  loop
    i := i + 1;
    exit when i > 8;
    if t.phase not in ('betting', 'racing', 'done') or t.state->'horses' is null
       or (t.phase = 'done' and now() >= t.phase_at) then
      perform public.casino_race_settle(t.id);   -- never deal over an unpaid race
      select * into t from public.casino_tables where id = t.id;
      card := public.casino_race_new_card();
      update public.casino_tables
         set phase = 'betting', phase_at = 'infinity', hand_no = hand_no + 1, updated_at = now(),
             state = jsonb_build_object('horses', card, 'odds', public.casino_race_odds(card),
               'last_result', case when t.state ? 'order' then jsonb_build_object(
                 'race_no', t.hand_no, 'horses', t.state->'horses', 'order', t.state->'order',
                 'winner', (t.state->'order'->>0)::int, 'seed', t.state->'seed',
                 'bets', coalesce(t.state->'results', '[]'::jsonb))
               else t.state->'last_result' end)
       where id = t.id returning * into t;
    elsif t.phase = 'betting' then
      select count(*),
             count(*) filter (where riding > 0 and (state->>'race_no')::int = t.hand_no),
             count(*) filter (where riding > 0 and (state->>'race_no')::int = t.hand_no
                                and coalesce((state->>'ready')::boolean, false))
        into live, bettors, readies
        from public.casino_seats where table_id = t.id and left_at is null;
      if bettors = 0 then
        -- every bet was taken back: stop the post clock until somebody bets again
        if t.phase_at <> 'infinity' then
          update public.casino_tables set phase_at = 'infinity' where id = t.id returning * into t;
        end if;
        exit;
      end if;
      exit when not (readies = live or (not t.private and now() >= t.phase_at));
      perform public.casino_race_resolve(t.id, public.casino_race_draw(t.state->'horses'), null);
      select * into t from public.casino_tables where id = t.id;
    elsif t.phase = 'racing' and now() >= t.phase_at then
      perform public.casino_race_settle(t.id);
      update public.casino_tables
         set phase = 'done', updated_at = now(),
             phase_at = t.phase_at + case when t.private then interval '0 seconds' else interval '6 seconds' end
       where id = t.id returning * into t;
    else
      exit;
    end if;
  end loop;
  return t;
end $$;

-- What the caller may see of a table. Never exposes user ids or seat ids.
create or replace function public.casino_race_view(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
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
    'table_id', t.id, 'solo', t.private, 'phase', t.phase,
    'phase_ends_at', case when t.phase_at = 'infinity' then null else t.phase_at end,
    'server_now', now(), 'race_no', t.hand_no, 'race_secs', 64,
    'horses', t.state->'horses',
    'odds', coalesce(t.state->'odds', case when t.state->'horses' is not null then public.casino_race_odds(t.state->'horses') end),
    'seed', case when t.phase = 'betting' then null else t.state->'seed' end,
    'order', case when t.phase = 'betting' then null else t.state->'order' end,
    'settled', not coalesce((t.state->>'unsettled')::boolean, false),
    'bets', bets,
    'seats', (select coalesce(jsonb_agg(jsonb_build_object('seat', s.seat, 'name', s.name, 'me', s.user_id = p_uid)
                order by s.seat), '[]'::jsonb)
                from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'seat_count', (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null),
    'my_seat', me.seat, 'riding', coalesce(me.riding, 0),
    'last_result', lr,
    'balance', (select balance from public.casino_wallets where user_id = p_uid));
end $$;

-- Public: tick my table and show it. {"table": null, "balance"} when not seated.
-- Locks the table BEFORE touching my seat (same order as the tick and the payout).
create or replace function public.casino_race_state()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; t public.casino_tables;
begin
  u := public.casino_require_loser();
  me := public.casino_my_seat(u, 'race');
  if me.id is null then
    return jsonb_build_object('table', null,
      'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  t := public.casino_race_tick(me.table_id);
  return public.casino_race_view(t.id, u);
end $$;

-- Shared front half of the bet RPCs: my seat, ticked, betting open, locked.
create or replace function public.casino_race_my_open_seat(p_uid uuid)
returns public.casino_seats
language plpgsql security definer set search_path = public
as $$
declare me public.casino_seats; t public.casino_tables;
begin
  me := public.casino_my_seat(p_uid, 'race');
  if me.id is null then raise exception 'casino: take a seat first' using errcode = 'P0001'; end if;
  -- LOCK ORDER: table, then seats (as the tick and the payout do). Touching the
  -- seat first deadlocked against the end-of-race payout (seen 2026-12-10).
  perform 1 from public.casino_tables where id = me.table_id for update;
  update public.casino_seats set last_seen = now() where id = me.id;
  t := public.casino_race_tick(me.table_id);
  if t.phase <> 'betting' then
    raise exception 'casino: betting is closed, next race is coming' using errcode = 'P0001';
  end if;
  select * into me from public.casino_seats where id = me.id for update;
  if not (me.riding > 0 and (me.state->>'race_no')::int = t.hand_no) then
    me.state := jsonb_build_object('race_no', t.hand_no, 'bets', '[]'::jsonb, 'ready', false);
  end if;
  return me;
end $$;

-- After a bet: start the shared table's post clock, tick (may post), show.
create or replace function public.casino_race_after_bet(p_table bigint, p_uid uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables;
begin
  update public.casino_tables set phase_at = now() + interval '30 seconds'
   where id = p_table and not private and phase = 'betting' and phase_at = 'infinity';
  t := public.casino_race_tick(p_table);
  return public.casino_race_view(t.id, p_uid);
end $$;

-- Public: add one bet (any type) to my slip for the current card.
create or replace function public.casino_race_add_bet(p_type text, p_horses int[], p_unit bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; b jsonb; bets jsonb;
begin
  u := public.casino_require_loser();
  b := public.casino_race_norm_bet(p_type, p_horses, p_unit);
  me := public.casino_race_my_open_seat(u);
  bets := public.casino_race_seat_bets(me.state);
  if jsonb_array_length(bets) >= 10 then
    raise exception 'casino: ten bets a race is plenty' using errcode = 'P0001';
  end if;
  perform public.casino_seat_stake(me.id, (b->>'cost')::bigint,
    jsonb_build_object('table_id', me.table_id, 'race_no', (me.state->>'race_no')::int, 'bet', b));
  update public.casino_seats
     set state = jsonb_build_object('race_no', (me.state->>'race_no')::int, 'bets', bets || jsonb_build_array(b),
                                    'ready', coalesce((me.state->>'ready')::boolean, false))
   where id = me.id;
  return public.casino_race_after_bet(me.table_id, u);
end $$;

-- Public: take back one bet (0-based index into my slip) while betting is open.
create or replace function public.casino_race_cancel(p_idx int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; bets jsonb; b jsonb;
begin
  u := public.casino_require_loser();
  me := public.casino_race_my_open_seat(u);
  bets := public.casino_race_seat_bets(me.state);
  if p_idx is null or p_idx < 0 or p_idx >= jsonb_array_length(bets) then
    raise exception 'casino: no such bet' using errcode = 'P0001';
  end if;
  b := bets->p_idx;
  perform public.casino_seat_settle(me.id, (b->>'cost')::bigint, (b->>'cost')::bigint,
    jsonb_build_object('table_id', me.table_id, 'race_no', (me.state->>'race_no')::int, 'refund', true));
  bets := bets - p_idx;
  update public.casino_seats
     set state = jsonb_build_object('race_no', (me.state->>'race_no')::int, 'bets', bets,
                                    'ready', jsonb_array_length(bets) > 0 and coalesce((me.state->>'ready')::boolean, false))
   where id = me.id;
  return public.casino_race_view(me.table_id, u);
end $$;

-- Public: I'm done betting. Solo: the race goes off now. Shared: off when everyone is ready.
create or replace function public.casino_race_ready()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats;
begin
  u := public.casino_require_loser();
  me := public.casino_race_my_open_seat(u);
  if jsonb_array_length(public.casino_race_seat_bets(me.state)) = 0 then
    raise exception 'casino: place a bet first' using errcode = 'P0001';
  end if;
  update public.casino_seats set state = me.state || jsonb_build_object('ready', true) where id = me.id;
  return public.casino_race_after_bet(me.table_id, u);
end $$;

-- Public (old clients): replace all my bets with ONE win bet and say I'm ready.
create or replace function public.casino_race_bet(p_horse int, p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; b jsonb;
begin
  u := public.casino_require_loser();
  if p_horse is null or p_horse < 1 or p_horse > 6 then
    raise exception 'casino: pick a horse 1 to 6' using errcode = 'P0001';
  end if;
  b := public.casino_race_norm_bet('win', array[p_horse], p_bet);
  me := public.casino_race_my_open_seat(u);
  if me.riding > 0 then
    perform public.casino_seat_settle(me.id, me.riding, me.riding,
      jsonb_build_object('table_id', me.table_id, 'race_no', (me.state->>'race_no')::int, 'refund', true));
  end if;
  perform public.casino_seat_stake(me.id, (b->>'cost')::bigint,
    jsonb_build_object('table_id', me.table_id, 'race_no', (me.state->>'race_no')::int, 'bet', b));
  update public.casino_seats
     set state = jsonb_build_object('race_no', (me.state->>'race_no')::int, 'bets', jsonb_build_array(b), 'ready', true)
   where id = me.id;
  return public.casino_race_after_bet(me.table_id, u);
end $$;

revoke execute on function public.casino_race_new_card() from public, anon, authenticated;
revoke execute on function public.casino_race_price(float8) from public, anon, authenticated;
revoke execute on function public.casino_race_odds(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_race_norm_bet(text, int[], bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_bet_payout(jsonb, int[], jsonb) from public, anon, authenticated;
revoke execute on function public.casino_race_seat_bets(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_race_resolve(bigint, int[], bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_settle(bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_tick(bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_race_my_open_seat(uuid) from public, anon, authenticated;
revoke execute on function public.casino_race_after_bet(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_race_add_bet(text, int[], bigint) from public, anon;
revoke execute on function public.casino_race_cancel(int) from public, anon;
revoke execute on function public.casino_race_ready() from public, anon;
revoke execute on function public.casino_race_bet(int, bigint) from public, anon;
revoke execute on function public.casino_race_state() from public, anon;
grant execute on function public.casino_race_add_bet(text, int[], bigint) to authenticated;
grant execute on function public.casino_race_cancel(int) to authenticated;
grant execute on function public.casino_race_ready() to authenticated;
grant execute on function public.casino_race_bet(int, bigint) to authenticated;
grant execute on function public.casino_race_state() to authenticated;
