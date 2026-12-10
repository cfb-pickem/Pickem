-- Picky's Losers Casino: Picky's Video Poker (Jacks or Better, 9/6).
--
-- Deal five from a deck shuffled here in Postgres, the member holds what they
-- like, the draw replaces the rest with the deck's next cards in order, and the
-- final hand pays bet * multiplier (one casino_apply credit; nothing on a loss).
-- The deck lives in casino_rounds.state and never leaves the database.
--
-- Rank ids (mirrored by js/casino/pokerLogic.js):
--   0 nothing, 1 jacks or better, 2 two pair, 3 three of a kind, 4 straight,
--   5 flush, 6 full house, 7 four of a kind, 8 straight flush, 9 royal flush.
-- Multipliers: 0, 1, 2, 3, 4, 6, 9, 25, 50, 800.
--
-- Public: casino_vp_state(), casino_vp_deal(bet), casino_vp_draw(holds).
-- Internal (EXECUTE revoked from the API roles): casino_vp_rank,
-- casino_vp_multiplier, casino_vp_label, casino_vp_view, casino_vp_start
-- (takes the deck), casino_vp_finish.
--
-- Additive only: functions and grants. Safe to re-run.

-- Rank id of a 5-card hand.
create or replace function public.casino_vp_rank(p_cards int[])
returns int
language plpgsql immutable set search_path = public
as $$
declare
  ranks int[]; shape int[]; nsuits int; lo int; hi int; distinct_n int;
  flush boolean; broadway boolean; straight boolean; pair_rank int;
begin
  if p_cards is null or cardinality(p_cards) <> 5
     or (select count(distinct c) from unnest(p_cards) c where c between 0 and 51) <> 5 then
    raise exception 'casino: a poker hand is 5 different cards' using errcode = 'P0001';
  end if;
  select array_agg(c % 13), count(distinct c / 13), min(c % 13), max(c % 13), count(distinct c % 13)
    into ranks, nsuits, lo, hi, distinct_n
    from unnest(p_cards) c;
  select array_agg(n order by n desc) into shape
    from (select count(*)::int n from unnest(ranks) r group by r) g;
  flush := nsuits = 1;
  -- Ace is rank 0, so the wheel A-2-3-4-5 is 0..4; broadway is A,10,J,Q,K.
  broadway := distinct_n = 5 and ranks @> array[0, 9, 10, 11, 12];
  straight := distinct_n = 5 and (hi - lo = 4 or broadway);

  if flush and broadway then return 9; end if;
  if flush and straight then return 8; end if;
  if shape[1] = 4 then return 7; end if;
  if shape[1] = 3 and shape[2] = 2 then return 6; end if;
  if flush then return 5; end if;
  if straight then return 4; end if;
  if shape[1] = 3 then return 3; end if;
  if shape[1] = 2 and shape[2] = 2 then return 2; end if;
  if shape[1] = 2 then
    select r into pair_rank from unnest(ranks) r group by r having count(*) = 2;
    if pair_rank = 0 or pair_rank >= 10 then return 1; end if;
  end if;
  return 0;
end $$;

-- Total returned per 1 bet for a rank id.
create or replace function public.casino_vp_multiplier(p_rank int)
returns int
language sql immutable set search_path = public
as $$
  select coalesce((array[0, 1, 2, 3, 4, 6, 9, 25, 50, 800])[p_rank + 1], 0)
$$;

-- Screen label: 'Pair of Kings', 'Two Pair', 'Royal Flush'; null when it pays nothing.
create or replace function public.casino_vp_label(p_cards int[])
returns text
language plpgsql immutable set search_path = public
as $$
declare k int := public.casino_vp_rank(p_cards); pr int;
begin
  if k = 0 then return null; end if;
  if k = 1 then
    select r into pr from unnest(p_cards) c, lateral (select c % 13 r) x group by r having count(*) = 2;
    return 'Pair of ' || (array['Aces', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights',
                                'Nines', 'Tens', 'Jacks', 'Queens', 'Kings'])[pr + 1];
  end if;
  return (array['Jacks or Better', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush', 'Full House',
                'Four of a Kind', 'Straight Flush', 'Royal Flush'])[k];
end $$;

-- What the browser may see of a round. Never the deck.
create or replace function public.casino_vp_view(p_round public.casino_rounds)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare b bigint; v jsonb;
begin
  select balance into b from public.casino_wallets where user_id = p_round.user_id;
  if p_round.status = 'open' then
    v := jsonb_build_object(
      'round_id', p_round.id, 'status', 'open', 'bet', p_round.bet,
      'cards', p_round.state->'cards',
      'hand', public.casino_vp_label(array(select jsonb_array_elements_text(p_round.state->'cards')::int)),
      'balance', b);
  else
    v := jsonb_build_object(
      'round_id', p_round.id, 'status', 'done', 'bet', p_round.bet,
      'cards', p_round.state->'final', 'held', p_round.state->'held',
      'hand', (p_round.state->>'rank')::int, 'hand_name', p_round.state->>'hand_name',
      'multiplier', (p_round.state->>'multiplier')::int, 'payout', p_round.payout,
      'balance', b);
  end if;
  return v;
end $$;

-- Internal: open a hand for p_uid with the given deck (a permutation of 0..51).
create or replace function public.casino_vp_start(p_uid uuid, p_bet bigint, p_deck int[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r public.casino_rounds;
begin
  if p_deck is null or cardinality(p_deck) <> 52
     or (select count(distinct c) from unnest(p_deck) c where c between 0 and 51) <> 52 then
    raise exception 'casino: bad deck' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  if exists (select 1 from public.casino_rounds
              where user_id = p_uid and game = 'poker' and status = 'open') then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  begin
    insert into public.casino_rounds (user_id, game, status, bet, state)
    values (p_uid, 'poker', 'open', greatest(coalesce(p_bet, 0), 0),
            jsonb_build_object('deck', to_jsonb(p_deck), 'cards', to_jsonb(p_deck[1:5])))
    returning * into r;
  exception when unique_violation then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end;
  perform public.casino_take_bet(p_uid, 'poker', p_bet, jsonb_build_object('round_id', r.id, 'what', 'deal'));
  return public.casino_vp_view(r);
end $$;

-- Internal: draw and settle p_uid's open hand, keeping positions p_holds (0..4).
create or replace function public.casino_vp_finish(p_uid uuid, p_holds int[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r public.casino_rounds; deck int[]; cards int[]; holds int[]; nxt int := 6;
  k int; m int; pay bigint;
begin
  select * into r from public.casino_rounds
   where user_id = p_uid and game = 'poker' and status = 'open'
   for update;
  if not found then
    raise exception 'casino: no hand in play' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_holds, '{}')) h where h is null or h < 0 or h > 4) then
    raise exception 'casino: holds are card positions 0 to 4' using errcode = 'P0001';
  end if;
  holds := coalesce(array(select distinct h from unnest(p_holds) h order by h), '{}');
  deck := array(select jsonb_array_elements_text(r.state->'deck')::int);
  cards := deck[1:5];
  for i in 1..5 loop
    if not ((i - 1) = any(holds)) then
      cards[i] := deck[nxt];
      nxt := nxt + 1;
    end if;
  end loop;
  k := public.casino_vp_rank(cards);
  m := public.casino_vp_multiplier(k);
  pay := r.bet * m;
  if pay > 0 then
    perform public.casino_apply(p_uid, 'poker', pay,
      jsonb_build_object('round_id', r.id, 'what', 'win', 'hand', k));
  end if;
  update public.casino_rounds
     set status = 'done', payout = pay, updated_at = now(),
         state = state || jsonb_build_object(
           'final', to_jsonb(cards), 'held', to_jsonb(holds), 'rank', k, 'multiplier', m,
           'hand_name', coalesce(public.casino_vp_label(cards), 'No win'))
   where id = r.id
  returning * into r;
  return public.casino_vp_view(r);
end $$;

-- Public: the caller's open hand, or {"round": null, "balance": n}.
create or replace function public.casino_vp_state()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u uuid; r public.casino_rounds;
begin
  u := public.casino_require_loser();
  select * into r from public.casino_rounds
   where user_id = u and game = 'poker' and status = 'open';
  if not found then
    return jsonb_build_object('round', null,
      'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  return public.casino_vp_view(r);
end $$;

-- Public: shuffle a fresh deck and deal five.
create or replace function public.casino_vp_deal(p_bet bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return public.casino_vp_start(u, p_bet,
    array(select g from generate_series(0, 51) g order by gen_random_uuid()));
end $$;

-- Public: draw on the open hand and get paid.
create or replace function public.casino_vp_draw(p_holds int[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return public.casino_vp_finish(u, p_holds);
end $$;

revoke execute on function public.casino_vp_rank(int[]) from public, anon, authenticated;
revoke execute on function public.casino_vp_multiplier(int) from public, anon, authenticated;
revoke execute on function public.casino_vp_label(int[]) from public, anon, authenticated;
revoke execute on function public.casino_vp_view(public.casino_rounds) from public, anon, authenticated;
revoke execute on function public.casino_vp_start(uuid, bigint, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vp_finish(uuid, int[]) from public, anon, authenticated;
revoke execute on function public.casino_vp_state() from public, anon;
revoke execute on function public.casino_vp_deal(bigint) from public, anon;
revoke execute on function public.casino_vp_draw(int[]) from public, anon;
grant execute on function public.casino_vp_state() to authenticated;
grant execute on function public.casino_vp_deal(bigint) to authenticated;
grant execute on function public.casino_vp_draw(int[]) to authenticated;
