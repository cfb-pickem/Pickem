-- Picky's Video Poker: evaluator, stacked-deck payouts, gates, no deck leaks.
-- Run with tools/casino/run.sh poker. Any raised exception = FAIL.
create or replace function pg_temp.check(cond boolean, what text) returns void language plpgsql as $$
begin if cond is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- 'AS' / '10H' / 'KD' -> 0..51 (rank = c % 13 with A = 0, suit = c / 13 in S H D C order).
create or replace function pg_temp.card(t text) returns int language sql immutable as $$
  select (case upper(left(t, length(t) - 1)) when 'A' then 0 when 'J' then 10 when 'Q' then 11
            when 'K' then 12 when 'T' then 9 else left(t, length(t) - 1)::int - 1 end)
         + 13 * (strpos('SHDC', upper(right(t, 1))) - 1)
$$;
create or replace function pg_temp.hand(t text) returns int[] language sql immutable as $$
  select array(select pg_temp.card(x) from unnest(string_to_array(btrim(t), ' ')) with ordinality u(x, i) order by i)
$$;
-- A full deck that starts with the given cards, the rest ascending.
create or replace function pg_temp.deck(t text) returns int[] language sql immutable as $$
  select pg_temp.hand(t) || array(select g from generate_series(0, 51) g where g <> all(pg_temp.hand(t)) order by g)
$$;

select pg_temp.check(pg_temp.hand('AS 10H KD 2C') = array[0, 22, 38, 40], 'card parser');

-- ---------------------------------------------------------------------------
-- Evaluator. tools/casino/poker.test.mjs parses these exact rows and expects
-- pokerLogic.rankHand to give the same ids, so keep the ('name', 'cards', id) shape.
-- ---------------------------------------------------------------------------
create temp table vectors (name text, cards text, want int);
insert into vectors values
  ('royal spades', '10S JS QS KS AS', 9),
  ('royal hearts unordered', 'AH 10H KH JH QH', 9),
  ('straight flush K high', '9D 10D JD QD KD', 8),
  ('steel wheel', 'AC 2C 3C 4C 5C', 8),
  ('straight flush 6 high', '2H 3H 4H 5H 6H', 8),
  ('quad aces', 'AS AH AD AC 7S', 7),
  ('quad twos', '2S 2H 2D 2C KS', 7),
  ('full house kings', 'KS KH KD 3C 3S', 6),
  ('full house twos over aces', '2S 2H 2D AC AS', 6),
  ('flush', '2D 7D 9D JD KD', 5),
  ('ace flush not straight', 'AH 2H 3H 4H 6H', 5),
  ('broadway mixed', '10S JH QD KC AS', 4),
  ('wheel mixed', 'AS 2H 3D 4C 5S', 4),
  ('straight middle', '5C 6D 7H 8S 9C', 4),
  ('straight K high not flush', '9H 10H JH QH KS', 4),
  ('no wraparound straight', 'QS KH AD 2C 3S', 0),
  ('trips sevens', '7S 7H 7D KC 2S', 3),
  ('trips aces', 'AS AH AD 9C 4S', 3),
  ('two pair kings fours', 'KS KH 4D 4C 9S', 2),
  ('two pair low', '2S 2H 3D 3C 9S', 2),
  ('pair of jacks', 'JS JH 4D 7C 9S', 1),
  ('pair of queens', 'QS QD 2H 5C 8S', 1),
  ('pair of kings', 'KS KH 2D 5C 8S', 1),
  ('pair of aces', 'AS AD 2H 5C 8S', 1),
  ('pair of tens pays nothing', '10S 10H 4D 7C 9S', 0),
  ('pair of twos pays nothing', '2S 2H 4D 7C 9S', 0),
  ('high card', '2S 4H 7D 9C JS', 0),
  ('four to a flush', '2H 5H 8H JH KS', 0),
  ('four to a straight', '5S 6H 7D 8C KS', 0),
  ('ace king junk', 'AS KH QD JC 9S', 0);

do $$ declare v record; got int; begin
  for v in select * from vectors loop
    got := public.casino_vp_rank(pg_temp.hand(v.cards));
    if got <> v.want then raise exception 'FAIL: rank % (%) got % want %', v.name, v.cards, got, v.want; end if;
  end loop;
end $$;

select pg_temp.check(array(select public.casino_vp_multiplier(k) from generate_series(0, 9) k)
                     = array[0, 1, 2, 3, 4, 6, 9, 25, 50, 800], 'multipliers');
select pg_temp.check(public.casino_vp_label(pg_temp.hand('KS KH 2D 5C 8S')) = 'Pair of Kings', 'label kings');
select pg_temp.check(public.casino_vp_label(pg_temp.hand('AS AD 2H 5C 8S')) = 'Pair of Aces', 'label aces');
select pg_temp.check(public.casino_vp_label(pg_temp.hand('10S 10H 4D 7C 9S')) is null, 'label low pair null');
select pg_temp.check(public.casino_vp_label(pg_temp.hand('KS KH 4D 4C 9S')) = 'Two Pair', 'label two pair');
select pg_temp.check(public.casino_vp_label(pg_temp.hand('10S JS QS KS AS')) = 'Royal Flush', 'label royal');
do $$ begin perform public.casino_vp_rank(array[1, 1, 2, 3, 4]); raise exception 'FAIL: dup cards ranked';
exception when raise_exception then if sqlerrm not like 'casino: a poker hand%' then raise; end if; end $$;
do $$ begin perform public.casino_vp_rank(array[1, 2, 3, 4]); raise exception 'FAIL: 4 cards ranked';
exception when raise_exception then if sqlerrm not like 'casino: a poker hand%' then raise; end if; end $$;

-- ---------------------------------------------------------------------------
-- Stacked decks through the internals, as postgres, on L2 (4444...).
-- ---------------------------------------------------------------------------
set role authenticated;
select casino_test.as_user('44444444-4444-4444-4444-444444444444');
select public.casino_enter();
reset role;

create or replace function pg_temp.bal(u uuid) returns bigint language sql as $$
  select balance from public.casino_wallets where user_id = u $$;
create or replace function pg_temp.ledger_sum(u uuid) returns bigint language sql as $$
  select coalesce(sum(delta), 0) from public.casino_ledger where user_id = u $$;
create or replace function pg_temp.ledger_n(u uuid) returns bigint language sql as $$
  select count(*) from public.casino_ledger where user_id = u $$;

-- Royal flush dealt pat, bet 10, hold all five: 10 * 800 = 8000 returned.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; w jsonb; n0 bigint := pg_temp.ledger_n(u);
begin
  v := public.casino_vp_start(u, 10, pg_temp.deck('AS KS QS JS 10S'));
  perform pg_temp.check(v->>'status' = 'open', 'royal open');
  perform pg_temp.check((v->>'balance')::bigint = 9990, 'royal bet taken');
  perform pg_temp.check(v->>'hand' = 'Royal Flush', 'royal label on deal');
  perform pg_temp.check(not (v ? 'deck') and not (v::text like '%deck%'), 'open view has no deck');
  perform pg_temp.check(v->'cards' = to_jsonb(pg_temp.hand('AS KS QS JS 10S')), 'dealt the top five');
  w := public.casino_vp_finish(u, array[0, 1, 2, 3, 4]);
  perform pg_temp.check(w->>'status' = 'done', 'royal done');
  perform pg_temp.check((w->>'hand')::int = 9 and w->>'hand_name' = 'Royal Flush', 'royal rank');
  perform pg_temp.check((w->>'multiplier')::int = 800 and (w->>'payout')::bigint = 8000, 'royal pays 800x');
  perform pg_temp.check((w->>'balance')::bigint = 17990 and pg_temp.bal(u) = 17990, 'royal balance');
  perform pg_temp.check(w->'held' = '[0,1,2,3,4]'::jsonb, 'royal held');
  perform pg_temp.check(not (w ? 'deck') and not (w::text like '%deck%'), 'done view has no deck');
  perform pg_temp.check(pg_temp.ledger_n(u) = n0 + 2, 'royal two ledger rows');
  perform pg_temp.check((select array_agg(delta order by id) from (select * from public.casino_ledger
                          where user_id = u order by id desc limit 2) z) = array[-10, 8000]::bigint[], 'royal ledger deltas');
  perform pg_temp.check((select payout from public.casino_rounds where id = (w->>'round_id')::bigint) = 8000, 'royal payout stored');
end $$;

-- Two pair: hold the two pairs, the 6th deck card replaces position 4. Bet 100 -> 200.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; w jsonb; b0 bigint := pg_temp.bal(u);
begin
  v := public.casino_vp_start(u, 100, pg_temp.deck('KS KH 4D 4C 9S 7H 8H'));
  perform pg_temp.check(v->>'hand' = 'Two Pair', 'two pair label on deal');
  w := public.casino_vp_finish(u, array[3, 2, 1, 0]);
  perform pg_temp.check(w->'cards' = to_jsonb(pg_temp.hand('KS KH 4D 4C 7H')), 'two pair final cards');
  perform pg_temp.check((w->>'hand')::int = 2 and (w->>'payout')::bigint = 200, 'two pair pays 2x');
  perform pg_temp.check(pg_temp.bal(u) = b0 + 100 and (w->>'balance')::bigint = b0 + 100, 'two pair balance');
end $$;

-- Jacks or better: hold JJ, positions 2,3,4 get deck cards 6,7,8 in order. Bet back.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; w jsonb; b0 bigint := pg_temp.bal(u); n0 bigint := pg_temp.ledger_n(u);
begin
  v := public.casino_vp_start(u, 250, pg_temp.deck('JS JH 4D 7C 9S 2C 5D 8H'));
  perform pg_temp.check(v->>'hand' = 'Pair of Jacks', 'jacks label on deal');
  w := public.casino_vp_finish(u, array[0, 1]);
  perform pg_temp.check(w->'cards' = to_jsonb(pg_temp.hand('JS JH 2C 5D 8H')), 'jacks draw order');
  perform pg_temp.check((w->>'hand')::int = 1 and w->>'hand_name' = 'Pair of Jacks', 'jacks rank');
  perform pg_temp.check((w->>'payout')::bigint = 250 and pg_temp.bal(u) = b0, 'jacks returns the bet');
  perform pg_temp.check(pg_temp.ledger_n(u) = n0 + 2, 'jacks ledger -250 +250');
end $$;

-- Low pair pays nothing and writes no credit.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; v jsonb; w jsonb; b0 bigint := pg_temp.bal(u); n0 bigint := pg_temp.ledger_n(u);
begin
  v := public.casino_vp_start(u, 300, pg_temp.deck('10S 10H 4D 7C 9S 2C 5D 8H'));
  perform pg_temp.check(v->'hand' = 'null'::jsonb, 'low pair no label');
  w := public.casino_vp_finish(u, array[0, 1]);
  perform pg_temp.check(w->'cards' = to_jsonb(pg_temp.hand('10S 10H 2C 5D 8H')), 'low pair draw order');
  perform pg_temp.check((w->>'hand')::int = 0 and w->>'hand_name' = 'No win', 'low pair rank 0');
  perform pg_temp.check((w->>'payout')::bigint = 0 and (w->>'multiplier')::int = 0, 'low pair pays 0');
  perform pg_temp.check(pg_temp.bal(u) = b0 - 300, 'low pair balance');
  perform pg_temp.check(pg_temp.ledger_n(u) = n0 + 1, 'low pair only the bet row');
end $$;

-- Holds: unordered + duplicates, held 0 and 4, replacements 1,2,3 in deck order.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; w jsonb;
begin
  perform public.casino_vp_start(u, 5, pg_temp.deck('AS 2H 3D 4C 6S 9H 10H JH QH'));
  w := public.casino_vp_finish(u, array[4, 0, 0, 4]);
  perform pg_temp.check(w->'held' = '[0,4]'::jsonb, 'holds deduped and sorted');
  perform pg_temp.check(w->'cards' = to_jsonb(pg_temp.hand('AS 9H 10H JH 6S')), 'holds keep 0 and 4');
end $$;

-- No holds (and null holds): all five replaced by deck cards 6..10. Draw into a straight.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; w jsonb; b0 bigint := pg_temp.bal(u);
begin
  perform public.casino_vp_start(u, 10, pg_temp.deck('2S 4H 7D 9C JS 5C 6D 7H 8S 9D'));
  w := public.casino_vp_finish(u, null);
  perform pg_temp.check(w->'held' = '[]'::jsonb, 'null holds = none');
  perform pg_temp.check(w->'cards' = to_jsonb(pg_temp.hand('5C 6D 7H 8S 9D')), 'draw five');
  perform pg_temp.check((w->>'hand')::int = 4 and (w->>'payout')::bigint = 40, 'straight pays 4x');
  perform pg_temp.check(pg_temp.bal(u) = b0 + 30, 'straight balance');
  perform public.casino_vp_start(u, 10, pg_temp.deck('2S 4H 7D 9C JS 3H 3D 3C 3S 9D'));
  w := public.casino_vp_finish(u, '{}');
  perform pg_temp.check((w->>'hand')::int = 7 and (w->>'payout')::bigint = 250, 'quads pays 25x');
end $$;

-- Every line pays bet * multiplier.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; w jsonb; t record; b0 bigint;
begin
  for t in select * from (values
      ('9D 10D JD QD KD', 8, 50), ('KS KH KD 3C 3S', 6, 9), ('2D 7D 9D JD KD', 5, 6),
      ('7S 7H 7D KC 2S', 3, 3)) x(cards, k, m) loop
    b0 := pg_temp.bal(u);
    perform public.casino_vp_start(u, 7, pg_temp.deck(t.cards));
    w := public.casino_vp_finish(u, array[0, 1, 2, 3, 4]);
    perform pg_temp.check((w->>'hand')::int = t.k and (w->>'payout')::bigint = 7 * t.m, 'line ' || t.cards);
    perform pg_temp.check(pg_temp.bal(u) = b0 - 7 + 7 * t.m, 'line balance ' || t.cards);
  end loop;
end $$;

-- Refusals.
do $$ declare u uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint;
begin
  begin perform public.casino_vp_finish(u, '{}'); raise exception 'FAIL: draw with no hand';
  exception when raise_exception then if sqlerrm not like 'casino: no hand in play%' then raise; end if; end;

  b0 := pg_temp.bal(u);
  begin perform public.casino_vp_start(u, b0 + 1, pg_temp.deck('AS')); raise exception 'FAIL: bet over balance';
  exception when raise_exception then if sqlerrm not like 'casino: not enough%' then raise; end if; end;
  perform pg_temp.check(not exists (select 1 from public.casino_rounds where user_id = u and status = 'open'), 'refused bet left no round');
  perform pg_temp.check(pg_temp.bal(u) = b0, 'refused bet took nothing');
  begin perform public.casino_vp_start(u, 0, pg_temp.deck('AS')); raise exception 'FAIL: zero bet';
  exception when raise_exception then if sqlerrm not like 'casino: bets are%' then raise; end if; end;
  -- adversarial bets (tester #3): null, negative, over the 1,000,000 cap, all refused, nothing moved
  begin perform public.casino_vp_start(u, null, pg_temp.deck('AS')); raise exception 'FAIL: null bet';
  exception when raise_exception then if sqlerrm not like 'casino: %' then raise; end if; end;
  begin perform public.casino_vp_start(u, -5, pg_temp.deck('AS')); raise exception 'FAIL: negative bet';
  exception when raise_exception then if sqlerrm not like 'casino: %' then raise; end if; end;
  begin perform public.casino_vp_start(u, 1000001, pg_temp.deck('AS')); raise exception 'FAIL: bet over the cap';
  exception when raise_exception then if sqlerrm not like 'casino: %' then raise; end if; end;
  perform pg_temp.check(pg_temp.bal(u) = b0 and not exists (select 1 from public.casino_rounds where user_id = u and status = 'open'),
    'adversarial bets moved nothing');
  begin perform public.casino_vp_start(u, 10, array[1, 2, 3, 4, 5]); raise exception 'FAIL: short deck';
  exception when raise_exception then if sqlerrm not like 'casino: bad deck%' then raise; end if; end;

  perform public.casino_vp_start(u, 10, pg_temp.deck('AS'));
  begin perform public.casino_vp_start(u, 10, pg_temp.deck('KS')); raise exception 'FAIL: second deal while open';
  exception when raise_exception then if sqlerrm not like 'casino: finish your hand first%' then raise; end if; end;
  perform pg_temp.check(pg_temp.bal(u) = b0 - 10, 'refused second deal took nothing');
  perform pg_temp.check(public.casino_riding(u) = 10, 'open hand counts as riding');
  begin perform public.casino_vp_finish(u, array[5]); raise exception 'FAIL: hold 5';
  exception when raise_exception then if sqlerrm not like 'casino: holds are%' then raise; end if; end;
  begin perform public.casino_vp_finish(u, array[-1]); raise exception 'FAIL: hold -1';
  exception when raise_exception then if sqlerrm not like 'casino: holds are%' then raise; end if; end;
  begin perform public.casino_vp_finish(u, array[null]::int[]); raise exception 'FAIL: hold null';
  exception when raise_exception then if sqlerrm not like 'casino: holds are%' then raise; end if; end;
  perform pg_temp.check(public.casino_riding(u) = 10, 'refused holds left the hand open');
  perform public.casino_vp_finish(u, '{}');
end $$;

-- Wallet and ledger agree exactly after all of it.
select pg_temp.check(pg_temp.bal('44444444-4444-4444-4444-444444444444')
                     = pg_temp.ledger_sum('44444444-4444-4444-4444-444444444444'), 'L2 balance = ledger sum');
select pg_temp.check((select count(*) from public.casino_rounds where game = 'poker'
                       and user_id = '44444444-4444-4444-4444-444444444444' and status = 'done' and payout is not null)
                     = (select count(*) from public.casino_rounds where game = 'poker'
                       and user_id = '44444444-4444-4444-4444-444444444444'), 'every L2 round settled');

-- ---------------------------------------------------------------------------
-- Public RPCs as real API users.
-- ---------------------------------------------------------------------------
set role authenticated;
select casino_test.as_user('11111111-1111-1111-1111-111111111111');
select public.casino_enter();
create temp table pub (k text primary key, v jsonb);
grant all on pub to authenticated;
do $$ declare s jsonb; d jsonb; s2 jsonb; w jsonb;
begin
  s := public.casino_vp_state();
  perform pg_temp.check(s->'round' = 'null'::jsonb and (s->>'balance')::bigint = 10000, 'state empty');
  d := public.casino_vp_deal(100);
  perform pg_temp.check(d->>'status' = 'open' and (d->>'balance')::bigint = 9900, 'public deal');
  perform pg_temp.check(jsonb_array_length(d->'cards') = 5, 'five cards');
  perform pg_temp.check((select count(distinct x::int) from jsonb_array_elements_text(d->'cards') x
                          where x::int between 0 and 51) = 5, 'five distinct real cards');
  perform pg_temp.check(not (d::text like '%deck%'), 'public deal view has no deck');
  s2 := public.casino_vp_state();
  perform pg_temp.check(s2->'round_id' = d->'round_id' and s2->'cards' = d->'cards'
                        and s2->>'status' = 'open' and (s2->>'bet')::bigint = 100, 'state resumes the hand');
  perform pg_temp.check(not (s2::text like '%deck%'), 'state view has no deck');
  begin perform public.casino_vp_deal(100); raise exception 'FAIL: public deal while open';
  exception when raise_exception then if sqlerrm not like 'casino: finish your hand first%' then raise; end if; end;
  w := public.casino_vp_draw(array[0, 1]);
  perform pg_temp.check(w->>'status' = 'done' and w->'round_id' = d->'round_id', 'public draw');
  perform pg_temp.check(w->'cards'->0 = d->'cards'->0 and w->'cards'->1 = d->'cards'->1, 'held cards kept');
  perform pg_temp.check((w->>'balance')::bigint = 9900 + (w->>'payout')::bigint, 'public balance');
  perform pg_temp.check(not (w::text like '%deck%'), 'draw view has no deck');
  insert into pub values ('deal', d), ('draw', w);
  perform pg_temp.check(public.casino_vp_state()->'round' = 'null'::jsonb, 'state empty after draw');
  begin perform public.casino_vp_draw('{}'); raise exception 'FAIL: public draw with no hand';
  exception when raise_exception then if sqlerrm not like 'casino: no hand in play%' then raise; end if; end;
  perform pg_temp.check((select sum(delta) from public.casino_ledger) = (w->>'balance')::bigint, 'L ledger matches');
end $$;

-- The client can't call any internal.
do $$ begin perform public.casino_vp_start('11111111-1111-1111-1111-111111111111', 1, pg_temp.deck('AS KS QS JS 10S'));
  raise exception 'FAIL: client called vp_start'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_vp_finish('11111111-1111-1111-1111-111111111111', '{}');
  raise exception 'FAIL: client called vp_finish'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_vp_rank(array[0, 1, 2, 3, 4]);
  raise exception 'FAIL: client called vp_rank'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_vp_multiplier(9);
  raise exception 'FAIL: client called vp_multiplier'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_vp_label(array[0, 1, 2, 3, 4]);
  raise exception 'FAIL: client called vp_label'; exception when insufficient_privilege then null; end $$;
do $$ begin perform * from public.casino_rounds;
  raise exception 'FAIL: client read rounds'; exception when insufficient_privilege then null; end $$;

-- A user with no league team is turned away at every door.
select casino_test.as_user('33333333-3333-3333-3333-333333333333');
do $$ begin perform public.casino_vp_state(); raise exception 'FAIL: P state';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
do $$ begin perform public.casino_vp_deal(100); raise exception 'FAIL: P deal';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
do $$ begin perform public.casino_vp_draw('{}'); raise exception 'FAIL: P draw';
exception when raise_exception then if sqlerrm not like 'casino: league members only%' then raise; end if; end $$;
reset role;

-- Anon can't even reach the public ones.
set role anon;
select casino_test.as_user(null);
do $$ begin perform public.casino_vp_deal(100); raise exception 'FAIL: anon deal';
exception when insufficient_privilege then null; end $$;
do $$ begin perform public.casino_vp_state(); raise exception 'FAIL: anon state';
exception when insufficient_privilege then null; end $$;
reset role;

-- Back as postgres: the public hand was paid by the table, with a real shuffled deck.
do $$ declare d jsonb := (select v from pub where k = 'deal'); w jsonb := (select v from pub where k = 'draw'); r public.casino_rounds;
begin
  select * into r from public.casino_rounds where id = (d->>'round_id')::bigint;
  perform pg_temp.check(r.game = 'poker' and r.status = 'done' and r.bet = 100, 'public round row');
  perform pg_temp.check((select count(distinct x) from jsonb_array_elements_text(r.state->'deck') x) = 52, 'deck is 52 distinct');
  perform pg_temp.check(r.state->'cards' = d->'cards', 'dealt = deck top five');
  perform pg_temp.check((w->>'hand')::int = public.casino_vp_rank(array(select jsonb_array_elements_text(w->'cards')::int)), 'public rank');
  perform pg_temp.check((w->>'payout')::bigint = 100 * public.casino_vp_multiplier((w->>'hand')::int), 'public payout');
  perform pg_temp.check(pg_temp.bal('11111111-1111-1111-1111-111111111111')
                        = pg_temp.ledger_sum('11111111-1111-1111-1111-111111111111'), 'L balance = ledger sum');
end $$;

-- The shuffle isn't stuck: 20 deals don't all start with the same card.
do $$ declare firsts int[] := '{}'; v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  for i in 1..20 loop
    v := public.casino_vp_deal(1);
    firsts := firsts || (v->'cards'->>0)::int;
    perform public.casino_vp_draw(array[0, 1, 2, 3, 4]);
  end loop;
  perform pg_temp.check((select count(distinct x) from unnest(firsts) x) > 3, 'shuffle varies');
end $$;

select 'poker: all passed';
