-- Picky's Losers Casino: horse racing (win bets only), at shared tables.
--
-- Tables and seats are the core ones (casino_tables game 'race', casino_seats).
-- Solo = a private one-seat table (casino_sit('race', true)). Everyone at a table
-- bets on the SAME race and watches the same animation.
--
-- Phases (casino_tables.phase; phase_at = when the current phase ENDS):
--   betting  the card for race hand_no is up; each seated player places ONE win
--            bet (placing again replaces it: old stake refunded, new one taken).
--            Post time = every live seat has bet, or 20 s after the first bet
--            (phase_at is 'infinity' until somebody bets). A solo table posts the
--            moment its one player bets.
--   racing   the order is drawn HERE and every bettor is settled at once
--            (casino_seat_settle: release = bet, payout = total returned). 8 s on
--            the server clock so late pollers still see the race.
--   done     results, 5 s (0 s at a solo table), then the next card.
-- The animation is deterministic from (order, seed), both stored on the table,
-- so every client renders an identical race (js/casino/racingLogic.js racePlan).
--
-- No cron: every public RPC first ticks the caller's table under SELECT ... FOR
-- UPDATE (casino_race_tick), touching last_seen and standing up seats idle 90 s
-- with nothing riding.
--
-- True win chance = normalized implied chance den/(num+den), so the expected
-- total returned per chip on ANY horse is 1 / overround; cards are only dealt
-- with an overround between 1/0.90 and 1/0.85 (house edge 10% to 15%).
--
-- Mirrors js/casino/racingLogic.js (names, silks, odds menu, card rules, payout).
-- Additive only: functions and grants. No DROP / DELETE / TRUNCATE. Re-runnable.

-- Pure payout: total returned on a winning bet (stake included).
create or replace function public.casino_race_payout(p_bet bigint, p_num int, p_den int)
returns bigint
language sql immutable security definer set search_path = public
as $$
  select p_bet + floor(p_bet::numeric * p_num / p_den)::bigint
$$;

-- A fresh random card: [{n, name, num, den, color}] x 6.
create or replace function public.casino_race_new_card()
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  -- Same order as ODDS_MENU in racingLogic.js. idx 1..3 can be the favorite,
  -- idx 8..11 (8-1 and longer) are long shots.
  m_num int[] := array[1, 3, 2, 5, 3, 4, 5, 8, 10, 15, 20];
  m_den int[] := array[1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 1];
  -- NAMES (keep in sync with racingLogic.js; the node test compares them)
  names text[] := array[
    'Hook ''Em Hustle', 'Roll Tide Rocket', 'Pick Six Pete', 'Hail Mary Hooves',
    'Fourth and Long Shot', 'Flea Flicker', 'Targeting Review', 'Transfer Portal',
    'Red Zone Runner', 'Coffin Corner', 'Bowl Eligible', 'Muffed Punt',
    'Pylon Cam', 'Garbage Time Glory', 'Two Minute Drill', 'Sack Lunch',
    'Onside Surprise', 'Rivalry Week', 'Fake Punt Frank', 'Bye Week Blues'];
  -- SILKS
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
      idx := array[2, 5, 6, 8, 9, 10];  -- 3-2 favorite, overround ~1.115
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

-- Draw a full finishing order (horse numbers, winner first) for a card:
-- weighted by den/(num+den), without replacement.
create or replace function public.casino_race_draw(p_horses jsonb)
returns int[]
language plpgsql volatile security definer set search_path = public
as $$
declare
  ns int[]; ws float8[]; tot float8; r float8; k int; ord int[] := '{}';
begin
  select array_agg((h->>'n')::int order by (h->>'n')::int),
         array_agg((h->>'den')::float8 / ((h->>'num')::float8 + (h->>'den')::float8) order by (h->>'n')::int)
    into ns, ws
    from jsonb_array_elements(p_horses) h;
  while coalesce(array_length(ns, 1), 0) > 0 loop
    tot := 0;
    for k in 1..array_length(ns, 1) loop tot := tot + ws[k]; end loop;
    r := random() * tot;
    k := 1;
    while k < array_length(ns, 1) loop
      r := r - ws[k];
      exit when r <= 0;
      k := k + 1;
    end loop;
    ord := ord || ns[k];
    ns := ns[1:k-1] || ns[k+1:];
    ws := ws[1:k-1] || ws[k+1:];
  end loop;
  return ord;
end $$;

-- Post time with a GIVEN finishing order: settle every bettor on race hand_no
-- and move the table to 'racing'. Internal: the tick passes a random order,
-- SQL tests pass a fixed one. Bettors who walked away are still paid.
create or replace function public.casino_race_resolve(p_table bigint, p_order int[], p_seed bigint default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  t public.casino_tables; s public.casino_seats; h jsonb; hn int; b bigint; pay bigint;
  results jsonb := '[]'::jsonb; seed bigint;
begin
  select * into t from public.casino_tables where id = p_table and game = 'race' for update;
  if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
  if t.phase <> 'betting' then raise exception 'casino: race already run' using errcode = 'P0001'; end if;
  if p_order is null or array_length(p_order, 1) is distinct from 6
     or (select array_agg(x order by x) from unnest(p_order) x) is distinct from array[1, 2, 3, 4, 5, 6] then
    raise exception 'casino: bad finishing order' using errcode = 'P0001';
  end if;
  seed := coalesce(p_seed, floor(random() * 2147483647)::bigint);
  for s in select * from public.casino_seats
            where table_id = t.id and riding > 0 and (state->>'race_no')::int = t.hand_no
            order by seat, id
            for update loop
    hn := (s.state->>'horse')::int;
    b := (s.state->>'bet')::bigint;
    select x into h from jsonb_array_elements(t.state->'horses') x where (x->>'n')::int = hn;
    pay := case when p_order[1] = hn then public.casino_race_payout(b, (h->>'num')::int, (h->>'den')::int) else 0 end;
    perform public.casino_seat_settle(s.id, b, pay,
      jsonb_build_object('table_id', t.id, 'race_no', t.hand_no, 'horse', hn, 'won', pay > 0));
    update public.casino_seats set state = '{}'::jsonb where id = s.id;
    -- a permanent record of each bet (status 'done', never an open round)
    insert into public.casino_rounds (user_id, game, status, bet, payout, state)
    values (s.user_id, 'race', 'done', b, pay, jsonb_build_object(
      'table_id', t.id, 'race_no', t.hand_no, 'horse', hn, 'order', to_jsonb(p_order), 'seed', seed));
    results := results || jsonb_build_array(jsonb_build_object(
      'seat', s.seat, 'uid', s.user_id, 'name', s.name, 'horse', hn, 'bet', b, 'payout', pay));
  end loop;
  update public.casino_tables
     set phase = 'racing', phase_at = now() + interval '8 seconds', updated_at = now(),
         state = state || jsonb_build_object('order', to_jsonb(p_order), 'seed', seed, 'results', results)
   where id = t.id;
  return results;
end $$;

-- Advance the table through every phase whose timer has run out. Locks the table.
create or replace function public.casino_race_tick(p_table bigint)
returns public.casino_tables
language plpgsql security definer set search_path = public
as $$
declare t public.casino_tables; live int; bettors int; i int := 0;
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
      -- deal the next card (from a fresh table, or after the results)
      update public.casino_tables
         set phase = 'betting', phase_at = 'infinity', hand_no = hand_no + 1, updated_at = now(),
             state = jsonb_build_object('horses', public.casino_race_new_card(),
               'last_result', case when t.state ? 'order' then jsonb_build_object(
                 'race_no', t.hand_no, 'horses', t.state->'horses', 'order', t.state->'order',
                 'winner', (t.state->'order'->>0)::int, 'seed', t.state->'seed',
                 'bets', coalesce(t.state->'results', '[]'::jsonb))
               else t.state->'last_result' end)
       where id = t.id returning * into t;
    elsif t.phase = 'betting' then
      select count(*), count(*) filter (where riding > 0 and (state->>'race_no')::int = t.hand_no)
        into live, bettors
        from public.casino_seats where table_id = t.id and left_at is null;
      exit when bettors = 0 or (bettors < live and now() < t.phase_at);
      perform public.casino_race_resolve(t.id, public.casino_race_draw(t.state->'horses'), null);
      select * into t from public.casino_tables where id = t.id;
    elsif t.phase = 'racing' and now() >= t.phase_at then
      update public.casino_tables
         set phase = 'done', updated_at = now(),
             phase_at = t.phase_at + case when t.private then interval '0 seconds' else interval '5 seconds' end
       where id = t.id returning * into t;
    else
      exit;
    end if;
  end loop;
  return t;
end $$;

-- What the caller may see of a table. Never exposes user ids.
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
             'horse', (s.state->>'horse')::int, 'bet', (s.state->>'bet')::bigint, 'payout', null) order by s.seat), '[]'::jsonb)
      into bets
      from public.casino_seats s
     where s.table_id = t.id and s.riding > 0 and (s.state->>'race_no')::int = t.hand_no;
  else
    select coalesce(jsonb_agg((r - 'uid') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
      into bets from jsonb_array_elements(coalesce(t.state->'results', '[]'::jsonb)) r;
  end if;
  lr := t.state->'last_result';
  if jsonb_typeof(lr) = 'object' then
    lr := lr || jsonb_build_object('bets', (
      select coalesce(jsonb_agg((r - 'uid') || jsonb_build_object('me', (r->>'uid')::uuid = p_uid)), '[]'::jsonb)
        from jsonb_array_elements(coalesce(lr->'bets', '[]'::jsonb)) r));
  else
    lr := null;
  end if;
  return jsonb_build_object(
    'table_id', t.id, 'solo', t.private, 'phase', t.phase,
    'phase_ends_at', case when t.phase_at = 'infinity' then null else t.phase_at end,
    'server_now', now(), 'race_no', t.hand_no, 'horses', t.state->'horses',
    'seed', case when t.phase = 'betting' then null else t.state->'seed' end,
    'order', case when t.phase = 'betting' then null else t.state->'order' end,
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
  update public.casino_seats set last_seen = now() where id = me.id;
  t := public.casino_race_tick(me.table_id);
  return public.casino_race_view(t.id, u);
end $$;

-- Public: place (or replace) my win bet on the current card.
create or replace function public.casino_race_bet(p_horse int, p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; t public.casino_tables;
begin
  u := public.casino_require_loser();
  if p_horse is null or p_horse < 1 or p_horse > 6 then
    raise exception 'casino: pick a horse 1 to 6' using errcode = 'P0001';
  end if;
  me := public.casino_my_seat(u, 'race');
  if me.id is null then raise exception 'casino: take a seat first' using errcode = 'P0001'; end if;
  update public.casino_seats set last_seen = now() where id = me.id;
  t := public.casino_race_tick(me.table_id);
  if t.phase <> 'betting' then
    raise exception 'casino: betting is closed, next race is coming' using errcode = 'P0001';
  end if;
  select * into me from public.casino_seats where id = me.id for update;
  if me.riding > 0 and (me.state->>'race_no')::int = t.hand_no then
    perform public.casino_seat_settle(me.id, (me.state->>'bet')::bigint, (me.state->>'bet')::bigint,
      jsonb_build_object('table_id', t.id, 'race_no', t.hand_no, 'refund', true));
  end if;
  perform public.casino_seat_stake(me.id, p_bet,
    jsonb_build_object('table_id', t.id, 'race_no', t.hand_no, 'horse', p_horse));
  update public.casino_seats
     set state = jsonb_build_object('race_no', t.hand_no, 'horse', p_horse, 'bet', p_bet)
   where id = me.id;
  if t.phase_at = 'infinity' then
    update public.casino_tables set phase_at = now() + interval '20 seconds' where id = t.id;
  end if;
  t := public.casino_race_tick(t.id);
  return public.casino_race_view(t.id, u);
end $$;

revoke execute on function public.casino_race_payout(bigint, int, int) from public, anon, authenticated;
revoke execute on function public.casino_race_new_card() from public, anon, authenticated;
revoke execute on function public.casino_race_draw(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_race_resolve(bigint, int[], bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_tick(bigint) from public, anon, authenticated;
revoke execute on function public.casino_race_view(bigint, uuid) from public, anon, authenticated;
revoke execute on function public.casino_race_state() from public, anon;
revoke execute on function public.casino_race_bet(int, bigint) from public, anon;
grant execute on function public.casino_race_state() to authenticated;
grant execute on function public.casino_race_bet(int, bigint) to authenticated;
