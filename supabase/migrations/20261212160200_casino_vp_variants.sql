-- Picky's Losers Casino, real-casino depth (3 of 6): video poker machines.
--
-- Three games with the real full paytables (exact RTPs with perfect play at max
-- coins, tools/casino/rtp/vp-exact.mjs over all 2,598,960 deals):
--   job     Jacks or Better 9/6           99.54%
--   deuces  Deuces Wild 25/15/9/4/4/3/2/1 98.91%
--   ddb     Double Double Bonus 9/6        98.98%
-- A bet is 1 to 5 coins times a coin value. Pays are per coin; the royal pays
-- 250 a coin on 1 to 4 coins and 800 a coin on 5. A Royal Flush on 5 coins with
-- a coin of casino_jp_cfg().min_vp_coin or more also wins the Grand Progressive
-- (on top). Every bet feeds the progressive at the deal.
--
-- DOUBLE UP: after a win the player may collect, or double: the dealer shows a
-- card from a fresh shuffled deck and the player picks one of four face down.
-- Higher (ace high) doubles the win, equal is a push, lower loses it. Up to 5
-- doubles, only while the win is at most 1,000,000. Zero house edge. The win
-- is not credited until collected (or lost), so the round stays open (and its
-- stake counts as riding) until then. Dealing a new hand collects a pending win.
--
-- Same casino_rounds row as Picky's original video poker (game 'poker', one open
-- per player). The old RPCs (casino_vp_deal / casino_vp_draw) keep working;
-- casino_vpx_state / casino_vpx_draw finish an old-style open hand too.
--
-- The paytables are written by tools/casino/gen-machines.mjs from
-- js/casino/vpVariants.js; tools/casino/sql/vp_vectors.test.sql replays
-- JS-scored hands. Additive only.

create or replace function public.casino_vpx_games()
returns jsonb language sql stable as $$
-- VP-JSON
  select $vp${"job":{"id":"job","name":"Jacks or Better","short":"9/6 Jacks","rtp":0.99544,"table":[["royal","Royal Flush",250,800],["sf","Straight Flush",50],["quads","Four of a Kind",25],["fh","Full House",9],["flush","Flush",6],["straight","Straight",4],["trips","Three of a Kind",3],["twopair","Two Pair",2],["jacks","Jacks or Better",1]]},"deuces":{"id":"deuces","name":"Deuces Wild","short":"Deuces Wild","rtp":0.98913,"table":[["royal","Natural Royal Flush",250,800],["four_deuces","Four Deuces",200],["wild_royal","Wild Royal Flush",25],["five_kind","Five of a Kind",15],["sf","Straight Flush",9],["quads","Four of a Kind",4],["fh","Full House",4],["flush","Flush",3],["straight","Straight",2],["trips","Three of a Kind",1]]},"ddb":{"id":"ddb","name":"Double Double Bonus","short":"Double Double","rtp":0.98981,"table":[["royal","Royal Flush",250,800],["aces_kick","Four Aces + 2, 3 or 4",400],["low_kick","Four 2s, 3s or 4s + A to 4",160],["aces","Four Aces",160],["low_quads","Four 2s, 3s or 4s",80],["quads","Four 5s thru Ks",50],["sf","Straight Flush",50],["fh","Full House",9],["flush","Flush",6],["straight","Straight",4],["trips","Three of a Kind",3],["twopair","Two Pair",1],["jacks","Jacks or Better",1]]}}$vp$::jsonb
-- /VP-JSON
$$;

create or replace function public.casino_vpx_straight(p_ranks int[], p_wilds int)
returns boolean language plpgsql immutable set search_path = public as $$
declare lo int; win int[];
begin
  if coalesce(cardinality(p_ranks), 0) + p_wilds <> 5 then return false; end if;
  if (select count(distinct r) from unnest(p_ranks) r) <> coalesce(cardinality(p_ranks), 0) then return false; end if;
  for lo in 0 .. 9 loop
    win := case when lo = 9 then array[9, 10, 11, 12, 0] else array[lo, lo + 1, lo + 2, lo + 3, lo + 4] end;
    if coalesce(p_ranks, '{}') <@ win then return true; end if;
  end loop;
  return false;
end $$;

-- Category key of a final hand (null = no win). Same as handKey() in vpVariants.js.
create or replace function public.casino_vpx_key(p_game text, p_cards int[])
returns text language plpgsql immutable set search_path = public as $$
declare k int; keys text[] := array['jacks', 'twopair', 'trips', 'straight', 'flush', 'fh', 'quads', 'sf', 'royal'];
        q int; kick int; w int; nat int[]; ranks int[]; flush boolean; top int; dn int; sh int[]; straight boolean;
begin
  k := public.casino_vp_rank(p_cards);   -- also validates: 5 different cards 0..51
  if p_game = 'job' then return case when k = 0 then null else keys[k] end; end if;
  if p_game = 'ddb' then
    if k = 0 then return null; end if;
    if k <> 7 then return keys[k]; end if;
    select r into q from unnest(p_cards) c, lateral (select c % 13 r) x group by r having count(*) = 4;
    select c % 13 into kick from unnest(p_cards) c where c % 13 <> q;
    if q = 0 then return case when kick in (1, 2, 3) then 'aces_kick' else 'aces' end; end if;
    if q in (1, 2, 3) then return case when kick in (0, 1, 2, 3) then 'low_kick' else 'low_quads' end; end if;
    return 'quads';
  end if;
  if p_game <> 'deuces' then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  if k = 9 then return 'royal'; end if;
  w := (select count(*) from unnest(p_cards) c where c % 13 = 1);
  if w = 4 then return 'four_deuces'; end if;
  nat := array(select c from unnest(p_cards) c where c % 13 <> 1);
  ranks := array(select c % 13 from unnest(nat) c);
  flush := (select count(distinct c / 13) from unnest(nat) c) <= 1;
  sh := coalesce(array(select count(*)::int from unnest(ranks) r group by r order by 1 desc), '{}');
  top := coalesce(sh[1], 0);
  dn := cardinality(sh);
  if w > 0 and flush and dn = cardinality(nat) and ranks <@ array[0, 9, 10, 11, 12] then return 'wild_royal'; end if;
  if top + w >= 5 then return 'five_kind'; end if;
  straight := dn = cardinality(nat) and public.casino_vpx_straight(ranks, w);
  if flush and straight then return 'sf'; end if;
  if top + w >= 4 then return 'quads'; end if;
  if w = 0 and sh[1] = 3 and sh[2] = 2 then return 'fh'; end if;
  if w = 1 and dn = 2 and sh[1] = 2 and sh[2] = 2 then return 'fh'; end if;
  if flush then return 'flush'; end if;
  if straight then return 'straight'; end if;
  if top + w >= 3 then return 'trips'; end if;
  return null;
end $$;

create or replace function public.casino_vpx_row(p_game text, p_key text)
returns jsonb language sql stable set search_path = public as $$
  select x from jsonb_array_elements(public.casino_vpx_games()->p_game->'table') x where x->>0 = p_key
$$;

-- Pay per coin at this many coins.
create or replace function public.casino_vpx_per_coin(p_game text, p_key text, p_coins int)
returns int language sql stable set search_path = public as $$
  select coalesce((select case when p_coins >= 5 and jsonb_array_length(r) > 3 then (r->>3)::int else (r->>2)::int end
                     from public.casino_vpx_row(p_game, p_key) r), 0)
$$;

create or replace function public.casino_vpx_ints(p jsonb)
returns int[] language sql immutable as $$
  select coalesce(array(select (x)::int from jsonb_array_elements_text(coalesce(p, '[]'::jsonb)) with ordinality t(x, n) order by n), '{}'::int[])
$$;

-- What the page may see of a round. Never the deck, never the double-up cards
-- before the pick.
create or replace function public.casino_vpx_view(p_round public.casino_rounds)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s jsonb := p_round.state; g text := coalesce(s->>'variant', 'job'); cards int[]; key text; du jsonb;
begin
  if s->>'variant' is null then
    return public.casino_vp_view(p_round) || jsonb_build_object('legacy', true, 'game', 'job');
  end if;
  cards := public.casino_vpx_ints(coalesce(s->'final', s->'cards'));
  key := public.casino_vpx_key(g, cards);
  if s ? 'du' then
    du := jsonb_build_object('dealer', s->'du'->'dealer', 'picked', s->'du'->'picked', 'result', s->'du'->'result',
      'cards', case when s->'du' ? 'picked' then s->'du'->'cards' else '[null, null, null, null]'::jsonb end);
  end if;
  return jsonb_build_object(
    'round_id', p_round.id, 'status', p_round.status, 'game', g, 'phase', s->>'phase',
    'coins', (s->>'coins')::int, 'coin', (s->>'coin')::bigint, 'bet', p_round.bet,
    'cards', to_jsonb(cards), 'held', coalesce(s->'held', '[]'::jsonb),
    'hand', key, 'hand_name', (public.casino_vpx_row(g, key))->>1,
    'per_coin', public.casino_vpx_per_coin(g, key, (s->>'coins')::int),
    'pending', coalesce((s->>'pending')::bigint, 0), 'doubles', coalesce((s->>'doubles')::int, 0),
    'can_double', p_round.status = 'open' and s->>'phase' = 'won' and coalesce((s->>'doubles')::int, 0) < 5
                  and coalesce((s->>'pending')::bigint, 0) <= 1000000,
    'double', du, 'payout', p_round.payout, 'jackpots', coalesce(s->'jackpots', '[]'::jsonb),
    'balance', (select balance from public.casino_wallets where user_id = p_round.user_id));
end $$;

-- Internal: collect a pending win (or settle a lost double) and close the round.
create or replace function public.casino_vpx_settle(p_round_id bigint)
returns public.casino_rounds language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; pend bigint; b0 bigint; b1 bigint;
begin
  select * into r from public.casino_rounds where id = p_round_id for update;
  pend := coalesce((r.state->>'pending')::bigint, 0);
  select balance into b0 from public.casino_wallets where user_id = r.user_id;
  if pend > 0 then
    -- bonus_cap: the odds modifier counts the hand's win before any double up, so
    -- doubling can't grow the expected bonus (casino_feed_net reads it)
    perform public.casino_apply(r.user_id, 'poker', pend, jsonb_build_object('round_id', r.id, 'what', 'win',
      'hand', r.state->>'hand', 'doubles', coalesce((r.state->>'doubles')::int, 0),
      'bonus_cap', coalesce((r.state->>'won_pay')::bigint, pend)));
  end if;
  select balance into b1 from public.casino_wallets where user_id = r.user_id;
  update public.casino_rounds set status = 'done', payout = pend, updated_at = now(),
         state = state || jsonb_build_object('phase', 'done')
   where id = r.id returning * into r;
  perform public.casino_result_log(r.user_id, 'poker', r.state->>'variant', r.bet,
    ((b1 - b0) + coalesce((select sum((x->>'amount')::bigint) from jsonb_array_elements(r.state->'jackpots') x), 0))::bigint,
    jsonb_build_object('game', r.state->>'variant', 'hand', r.state->>'hand', 'cards', r.state->'final',
      'doubles', coalesce((r.state->>'doubles')::int, 0), 'pay', pend));
  return r;
end $$;

-- Internal: deal a hand with this deck.
create or replace function public.casino_vpx_start(p_uid uuid, p_game text, p_coins int, p_coin bigint, p_deck int[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; old public.casino_rounds; bet bigint; wins jsonb;
begin
  if public.casino_vpx_games()->p_game is null then raise exception 'casino: no such game' using errcode = 'P0001'; end if;
  if p_coins is null or p_coins < 1 or p_coins > 5 then raise exception 'casino: 1 to 5 coins' using errcode = 'P0001'; end if;
  if p_coin is null or p_coin < 1 or p_coin > 1000000 then raise exception 'casino: bad coin' using errcode = 'P0001'; end if;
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

-- Internal: draw, score, and either close (no win) or hold the win for collect / double.
create or replace function public.casino_vpx_finish(p_uid uuid, p_holds int[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; deck int[]; cards int[]; holds int[]; nxt int := 6; g text; key text; pc int;
        pay bigint; coins int; coin bigint; wins jsonb := '[]'::jsonb; cfg jsonb := public.casino_jp_cfg();
begin
  select * into r from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if not found then raise exception 'casino: no hand in play' using errcode = 'P0001'; end if;
  if r.state->>'variant' is null then
    return public.casino_vp_finish(p_uid, p_holds) || jsonb_build_object('legacy', true, 'game', 'job');
  end if;
  if r.state->>'phase' <> 'deal' then raise exception 'casino: already drawn' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(coalesce(p_holds, '{}')) h where h is null or h < 0 or h > 4) then
    raise exception 'casino: holds are card positions 0 to 4' using errcode = 'P0001';
  end if;
  g := r.state->>'variant'; coins := (r.state->>'coins')::int; coin := (r.state->>'coin')::bigint;
  holds := coalesce(array(select distinct h from unnest(p_holds) h order by h), '{}');
  deck := public.casino_vpx_ints(r.state->'deck');
  cards := deck[1:5];
  for i in 1 .. 5 loop
    if not ((i - 1) = any(holds)) then cards[i] := deck[nxt]; nxt := nxt + 1; end if;
  end loop;
  key := public.casino_vpx_key(g, cards);
  pc := public.casino_vpx_per_coin(g, key, coins);
  pay := pc::bigint * coins * coin;
  if key = 'royal' and coins >= (cfg->>'vp_coins')::int and coin >= (cfg->>'min_vp_coin')::bigint then
    wins := public.casino_jp_award(p_uid, 'grand', 'poker', 'royal', r.bet, g);
  end if;
  update public.casino_rounds
     set state = state || jsonb_build_object('final', to_jsonb(cards), 'held', to_jsonb(holds), 'hand', key,
                 'pending', pay, 'won_pay', pay, 'phase', case when pay > 0 then 'won' else 'done' end,
                 'jackpots', coalesce(state->'jackpots', '[]'::jsonb) || wins),
         updated_at = now()
   where id = r.id returning * into r;
  if pay = 0 then r := public.casino_vpx_settle(r.id); end if;
  return public.casino_vpx_view(r);
end $$;

create or replace function public.casino_vpx_collect_internal(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds;
begin
  select * into r from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if r.id is null or r.state->>'phase' <> 'won' then raise exception 'casino: nothing to collect' using errcode = 'P0001'; end if;
  return public.casino_vpx_view(public.casino_vpx_settle(r.id));
end $$;

-- Internal: start a double-up (p_deck stacks it for tests).
create or replace function public.casino_vpx_double_start(p_uid uuid, p_deck int[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; d int[];
begin
  select * into r from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if r.id is null or r.state->>'phase' <> 'won' then raise exception 'casino: no win to double' using errcode = 'P0001'; end if;
  if coalesce((r.state->>'doubles')::int, 0) >= 5 then raise exception 'casino: five doubles is the limit' using errcode = 'P0001'; end if;
  if (r.state->>'pending')::bigint > 1000000 then raise exception 'casino: double up is for wins up to 1,000,000' using errcode = 'P0001'; end if;
  d := coalesce(p_deck, public.casino_shuffle(52));
  if cardinality(d) < 5 or (select count(distinct c) from unnest(d[1:5]) c where c between 0 and 51) <> 5 then
    raise exception 'casino: bad deck' using errcode = 'P0001';
  end if;
  update public.casino_rounds
     set state = state || jsonb_build_object('phase', 'double',
                 'du', jsonb_build_object('dealer', d[1], 'cards', to_jsonb(d[2:5]))), updated_at = now()
   where id = r.id returning * into r;
  return public.casino_vpx_view(r);
end $$;

-- Internal: pick one of the four (0..3).
create or replace function public.casino_vpx_double_pick(p_uid uuid, p_idx int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; dealer int; pick int; a int; b int; res text; pend bigint;
begin
  select * into r from public.casino_rounds where user_id = p_uid and game = 'poker' and status = 'open' for update;
  if r.id is null or r.state->>'phase' <> 'double' then raise exception 'casino: no double up going' using errcode = 'P0001'; end if;
  if p_idx is null or p_idx < 0 or p_idx > 3 then raise exception 'casino: pick card 1 to 4' using errcode = 'P0001'; end if;
  dealer := (r.state->'du'->>'dealer')::int;
  pick := (r.state->'du'->'cards'->>p_idx)::int;
  a := case when pick % 13 = 0 then 14 else pick % 13 + 1 end;
  b := case when dealer % 13 = 0 then 14 else dealer % 13 + 1 end;
  res := case when a > b then 'win' when a = b then 'push' else 'lose' end;
  pend := (r.state->>'pending')::bigint;
  pend := case res when 'win' then pend * 2 when 'push' then pend else 0 end;
  update public.casino_rounds
     set state = state || jsonb_build_object('pending', pend, 'doubles', coalesce((state->>'doubles')::int, 0) + 1,
                 'phase', case when res = 'lose' then 'done' else 'won' end,
                 'du', (state->'du') || jsonb_build_object('picked', p_idx, 'result', res)),
         updated_at = now()
   where id = r.id returning * into r;
  if res = 'lose' then r := public.casino_vpx_settle(r.id); end if;
  return public.casino_vpx_view(r);
end $$;

-- ---------- public
create or replace function public.casino_vpx_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid; r public.casino_rounds;
begin
  u := public.casino_require_loser();
  select * into r from public.casino_rounds where user_id = u and game = 'poker' and status = 'open';
  if not found then
    return jsonb_build_object('round', null, 'balance', (select balance from public.casino_wallets where user_id = u),
      'games', public.casino_vpx_games(), 'jackpot', public.casino_jp_cfg());
  end if;
  return public.casino_vpx_view(r) || jsonb_build_object('games', public.casino_vpx_games(), 'jackpot', public.casino_jp_cfg());
end $$;

create or replace function public.casino_vpx_deal(p_game text, p_coins int, p_coin bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_vpx_start(public.casino_require_loser(), p_game, p_coins, p_coin, public.casino_shuffle(52));
end $$;
create or replace function public.casino_vpx_draw(p_holds int[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_vpx_finish(public.casino_require_loser(), p_holds); end $$;
create or replace function public.casino_vpx_collect()
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_vpx_collect_internal(public.casino_require_loser()); end $$;
create or replace function public.casino_vpx_double()
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_vpx_double_start(public.casino_require_loser(), null); end $$;
create or replace function public.casino_vpx_pick(p_idx int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_vpx_double_pick(public.casino_require_loser(), p_idx); end $$;

revoke execute on function public.casino_vpx_games() from public, anon, authenticated;
revoke execute on function public.casino_vpx_straight(int[], int) from public, anon, authenticated;
revoke execute on function public.casino_vpx_key(text, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vpx_row(text, text) from public, anon, authenticated;
revoke execute on function public.casino_vpx_per_coin(text, text, int) from public, anon, authenticated;
revoke execute on function public.casino_vpx_ints(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_vpx_view(public.casino_rounds) from public, anon, authenticated;
revoke execute on function public.casino_vpx_settle(bigint) from public, anon, authenticated;
revoke execute on function public.casino_vpx_start(uuid, text, int, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vpx_finish(uuid, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vpx_collect_internal(uuid) from public, anon, authenticated;
revoke execute on function public.casino_vpx_double_start(uuid, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vpx_double_pick(uuid, int) from public, anon, authenticated;
revoke execute on function public.casino_vpx_state() from public, anon;
revoke execute on function public.casino_vpx_deal(text, int, bigint) from public, anon;
revoke execute on function public.casino_vpx_draw(int[]) from public, anon;
revoke execute on function public.casino_vpx_collect() from public, anon;
revoke execute on function public.casino_vpx_double() from public, anon;
revoke execute on function public.casino_vpx_pick(int) from public, anon;
grant execute on function public.casino_vpx_state() to authenticated;
grant execute on function public.casino_vpx_deal(text, int, bigint) to authenticated;
grant execute on function public.casino_vpx_draw(int[]) to authenticated;
grant execute on function public.casino_vpx_collect() to authenticated;
grant execute on function public.casino_vpx_double() to authenticated;
grant execute on function public.casino_vpx_pick(int) to authenticated;
