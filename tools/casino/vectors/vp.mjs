// Shared video poker vectors: a deck, the holds, the game and the bet; the JS
// scores the final hand, the SQL deals the same deck through casino_vpx_start /
// casino_vpx_finish and must land on the same hand and the same pay.
import { GAMES, handKey, perCoin } from '../../../js/casino/vpVariants.js';
import { rng } from '../rtp/modifier.mjs';

const C = (r, s) => s * 13 + r; // rank 0..12 (A=0), suit 0..3
// Hand-built finals that hit every category of every game (first five of the deck, all held).
const FIXED = [
  [C(0, 0), C(9, 0), C(10, 0), C(11, 0), C(12, 0)],      // royal
  [C(4, 1), C(5, 1), C(6, 1), C(7, 1), C(8, 1)],         // straight flush 5-9
  [C(0, 2), C(1, 2), C(2, 2), C(3, 2), C(4, 2)],         // steel wheel
  [C(0, 0), C(0, 1), C(0, 2), C(0, 3), C(2, 0)],         // four aces + 3 kicker
  [C(0, 0), C(0, 1), C(0, 2), C(0, 3), C(9, 0)],         // four aces, 10 kicker
  [C(2, 0), C(2, 1), C(2, 2), C(2, 3), C(0, 0)],         // four 3s + ace
  [C(3, 0), C(3, 1), C(3, 2), C(3, 3), C(8, 0)],         // four 4s + 9
  [C(7, 0), C(7, 1), C(7, 2), C(7, 3), C(1, 0)],         // four 8s
  [C(1, 0), C(1, 1), C(1, 2), C(1, 3), C(5, 0)],         // four deuces
  [C(1, 0), C(9, 2), C(10, 2), C(11, 2), C(12, 2)],      // wild royal
  [C(1, 0), C(1, 1), C(6, 0), C(6, 1), C(6, 2)],         // five 7s (deuces)
  [C(1, 0), C(4, 3), C(5, 3), C(7, 3), C(8, 3)],         // wild straight flush
  [C(1, 0), C(6, 0), C(6, 1), C(9, 2), C(9, 3)],         // wild full house
  [C(5, 0), C(5, 1), C(5, 2), C(9, 2), C(9, 3)],         // full house
  [C(0, 3), C(3, 3), C(6, 3), C(8, 3), C(11, 3)],        // flush
  [C(9, 0), C(10, 1), C(11, 2), C(12, 3), C(0, 0)],      // broadway
  [C(0, 0), C(1, 1), C(2, 2), C(3, 3), C(4, 0)],         // wheel (a deuce in it)
  [C(1, 0), C(2, 1), C(4, 2), C(5, 3), C(3, 0)],         // deuce straight
  [C(6, 0), C(6, 1), C(6, 2), C(9, 2), C(12, 3)],        // trips
  [C(6, 0), C(6, 1), C(9, 2), C(9, 3), C(12, 3)],        // two pair
  [C(10, 0), C(10, 1), C(3, 2), C(5, 3), C(8, 0)],       // jacks
  [C(9, 0), C(9, 1), C(3, 2), C(5, 3), C(8, 0)],         // tens: nothing
  [C(1, 0), C(1, 1), C(3, 2), C(7, 3), C(11, 0)],        // two deuces: trips in deuces
  [C(1, 0), C(1, 1), C(1, 2), C(7, 3), C(11, 0)],        // three deuces: quads
  [C(1, 0), C(1, 1), C(1, 2), C(9, 3), C(11, 3)],        // three deuces + Q, 10 suited: wild royal
];

function deckWith(first, R) {
  const rest = [];
  for (let c = 0; c < 52; c++) if (!first.includes(c)) rest.push(c);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return first.concat(rest);
}

export function finalCards(deck, holds) {
  const cards = deck.slice(0, 5); let nxt = 5;
  for (let i = 0; i < 5; i++) if (!holds.includes(i)) cards[i] = deck[nxt++];
  return cards;
}

export function rescore(v) {
  const cards = finalCards(v.deck, v.holds);
  const key = handKey(v.game, cards);
  const pc = perCoin(v.game, key, v.coins);
  return { cards, key, per_coin: pc, pay: pc * v.coins * v.coin };
}

export function build(seed = 9) {
  const R = rng(seed); const out = [];
  for (const game of Object.keys(GAMES)) {
    for (const f of FIXED) for (const coins of [5, 1]) {
      const v = { game, coins, coin: coins === 5 ? 1000 : 3, deck: deckWith(f, R), holds: [0, 1, 2, 3, 4] };
      out.push({ ...v, ...rescore(v) });
    }
    for (let i = 0; i < 60; i++) {
      const holds = [0, 1, 2, 3, 4].filter(() => R() < 0.45);
      const v = { game, coins: 1 + (i % 5), coin: [1, 5, 25, 100][i % 4], deck: deckWith([], R), holds };
      out.push({ ...v, ...rescore(v) });
    }
  }
  return out;
}

export const sql = json => `
-- Video poker: every JS-scored hand dealt and drawn through the real round functions.
insert into public.casino_wallets (user_id, balance) values ('44444444-4444-4444-4444-444444444444', 0);
select public.casino_apply('44444444-4444-4444-4444-444444444444', 'test', 100000000000, null);
do $$
declare v jsonb; r jsonb; i int := 0; uid uuid := '44444444-4444-4444-4444-444444444444'; b0 bigint; b1 bigint;
begin
  for v in select x from jsonb_array_elements($vectors$${json}$vectors$::jsonb) x loop
    i := i + 1;
    perform pg_temp.check(coalesce(public.casino_vpx_key(v->>'game', array(select jsonb_array_elements_text(v->'cards')::int)), '-')
                          = coalesce(v->>'key', '-'), format('#%s %s key %s', i, v->>'game', v->'cards'));
    select balance into b0 from public.casino_wallets where user_id = uid;
    perform public.casino_vpx_start(uid, v->>'game', (v->>'coins')::int, (v->>'coin')::bigint,
      array(select jsonb_array_elements_text(v->'deck')::int));
    r := public.casino_vpx_finish(uid, array(select jsonb_array_elements_text(v->'holds')::int));
    perform pg_temp.check(r->'cards' = v->'cards', format('#%s cards %s vs %s', i, r->'cards', v->'cards'));
    perform pg_temp.check(coalesce(r->>'hand', '-') = coalesce(v->>'key', '-'), format('#%s hand', i));
    perform pg_temp.check((r->>'per_coin')::int = (v->>'per_coin')::int, format('#%s per coin', i));
    perform pg_temp.check((r->>'pending')::bigint = (v->>'pay')::bigint, format('#%s pay %s vs %s', i, r->>'pending', v->>'pay'));
    if (v->>'pay')::bigint > 0 then
      perform pg_temp.check(r->>'phase' = 'won' and r->>'status' = 'open', format('#%s waits for collect', i));
      r := public.casino_vpx_collect_internal(uid);
    end if;
    perform pg_temp.check(r->>'status' = 'done', format('#%s closed', i));
    select balance into b1 from public.casino_wallets where user_id = uid;
    perform pg_temp.check(b1 - b0 = (v->>'pay')::bigint - (v->>'coins')::bigint * (v->>'coin')::bigint
        + coalesce((select sum((x->>'amount')::bigint) from jsonb_array_elements(r->'jackpots') x), 0),
      format('#%s wallet moved %s', i, b1 - b0));
  end loop;
  perform pg_temp.check(i > 200, 'vectors present');
end $$;
`;
