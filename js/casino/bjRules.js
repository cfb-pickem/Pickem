// js/casino/bjRules.js: blackjack with real casino rules, one seat, pure.
//
// The server (supabase/migrations/20261212160500_casino_bj_rules.sql) runs the
// real multi-seat tables. This file is the same rules for ONE seat, used to:
//   - replay a stacked shoe and compare with the SQL (tools/casino/sql/bj_rules.test.sql
//     carries vectors this file wrote; tools/casino/bj_rules.test.mjs checks both),
//   - run the Monte Carlo RTP (tools/casino/rtp/blackjack.mjs) with basic strategy,
//   - show the page the side-bet and rule text.
//
// House rules (RULES below, the server reads the same numbers from casino_bj_rules()):
//   6 decks, cut card at roughly 75 to 80% (a fresh shoe when it shows), one burn card.
//   Dealer stands on soft 17 (s17: true; false = hits soft 17), peeks for blackjack
//   under an ace or a ten. Blackjack pays 3:2.
//   Double on any first two cards, double after split (das).
//   Split same RANK only, re-split up to 4 hands; split aces get one card each and
//   can't be re-split or doubled; 21 on a split hand is 21, not blackjack.
//   Late surrender on the first two cards (half back, rounded down).
//   Insurance up to half the bet when the dealer shows an ace (pays 2:1); a player
//   blackjack can take even money instead (paid 1:1 on the spot).
//   Side bets on the first two cards: Perfect Pairs (mixed 6:1, colored 12:1,
//   perfect 25:1) and 21+3 with the dealer's up card (flush 5:1, straight 10:1,
//   three of a kind 30:1, straight flush 40:1, suited trips 100:1). Each side bet
//   is at most the main bet.

import { handTotal, isSoft, isNatural, cardValue } from './blackjackLogic.js';

export const RULES = Object.freeze({
  decks: 6, s17: true, das: true, maxHands: 4, resplitAces: false,
  surrender: true, insurance: true, bjNum: 3, bjDen: 2, cutMin: 60, cutSpread: 20,
});

export const PP_PAYS = { mixed: 6, colored: 12, perfect: 25 };
export const T3_PAYS = { flush: 5, straight: 10, trips: 30, straight_flush: 40, suited_trips: 100 };
export const SIDE_NAMES = {
  mixed: 'Mixed Pair', colored: 'Colored Pair', perfect: 'Perfect Pair',
  flush: 'Flush', straight: 'Straight', trips: 'Three of a Kind', straight_flush: 'Straight Flush', suited_trips: 'Suited Trips',
};

const rankOf = c => c % 13;
const suitOf = c => Math.floor(c / 13) % 4;
const red = c => suitOf(c) === 1 || suitOf(c) === 2;

/** Perfect Pairs on the first two cards: null | 'mixed' | 'colored' | 'perfect'. */
export function perfectPairs(a, b) {
  if (rankOf(a) !== rankOf(b)) return null;
  if (suitOf(a) === suitOf(b)) return 'perfect';
  if (red(a) === red(b)) return 'colored';
  return 'mixed';
}

/** 21+3 on the player's two cards and the dealer's up card. */
export function twentyOnePlus3(a, b, up) {
  const cs = [a, b, up];
  const ranks = cs.map(rankOf).sort((x, y) => x - y);
  const flush = new Set(cs.map(suitOf)).size === 1;
  const trips = ranks[0] === ranks[2];
  const distinct = new Set(ranks).size === 3;
  // A-2-3 and Q-K-A both count
  const straight = distinct && ((ranks[2] - ranks[0] === 2) || (ranks[0] === 0 && ranks[1] === 11 && ranks[2] === 12));
  if (trips && flush) return 'suited_trips';
  if (straight && flush) return 'straight_flush';
  if (trips) return 'trips';
  if (straight) return 'straight';
  if (flush) return 'flush';
  return null;
}

export const sidePay = (amt, key, table) => (key ? amt * (table[key] + 1) : 0);

export function canSplit(hand, nHands, rules = RULES) {
  const c = hand.cards;
  if (c.length !== 2 || rankOf(c[0]) !== rankOf(c[1])) return false;
  if (nHands >= rules.maxHands) return false;
  if (hand.splitAces && !rules.resplitAces) return false;
  return true;
}

export function dealerShouldHit(cards, rules = RULES) {
  const t = handTotal(cards);
  if (t < 17) return true;
  if (t === 17 && !rules.s17 && isSoft(cards)) return true;
  return false;
}

/**
 * One round at a one-seat table.
 *   shoe: card values (v % 52 is the card), dealt in order from index 0.
 *   bet, side {pp, t3}: amounts.
 *   decide(view) -> action string, called for insurance ('insurance' | 'no_insurance' | 'even_money')
 *   and for each hand ('hit' | 'stand' | 'double' | 'split' | 'surrender').
 * Returns the full record: hands, dealer, insurance, side results, staked, payout, actions.
 */
export function playRound(shoe, bet, side = {}, decide, rules = RULES) {
  let pos = 0;
  const draw = () => { if (pos >= shoe.length) throw new Error('casino: shoe ran out'); return shoe[pos++] % 52; };
  const actions = [];
  const p1 = draw(); const up = draw(); const p2 = draw(); const hole = draw();
  const dealer = [up, hole];
  const hands = [{ cards: [p1, p2], bet, done: false, doubled: false, split: false, splitAces: false, surrendered: false, result: null, payout: 0 }];
  let staked = bet;
  const pp = side.pp || 0; const t3 = side.t3 || 0;
  staked += pp + t3;
  const ppKey = pp ? perfectPairs(p1, p2) : null;
  const t3Key = t3 ? twentyOnePlus3(p1, p2, up) : null;
  const sides = { pp: { amount: pp, key: ppKey, payout: sidePay(pp, ppKey, PP_PAYS) }, t3: { amount: t3, key: t3Key, payout: sidePay(t3, t3Key, T3_PAYS) } };

  const playerBJ = isNatural([p1, p2]);
  const dealerBJ = isNatural(dealer);
  let ins = 0; let evenMoney = false;
  if (rules.insurance && rankOf(up) === 0) {
    const a = decide({ phase: 'insurance', hand: hands[0], up, playerBJ, bet });
    actions.push(a);
    if (a === 'even_money') {
      if (!playerBJ) throw new Error('even money is for a blackjack');
      evenMoney = true;
    } else if (a === 'insurance') {
      ins = Math.floor(bet / 2);
      if (ins < 1) throw new Error('bet too small to insure');
      staked += ins;
    } else if (a !== 'no_insurance') throw new Error('insurance first');
  }
  const insPay = ins && dealerBJ ? ins * 3 : 0;
  const finish = (payout, extra = {}) => {
    const sp = sides.pp.payout + sides.t3.payout;
    return { hands, dealer, insurance: { amount: ins, payout: insPay }, evenMoney, sides, staked, payout: payout + insPay + sp, actions, cardsUsed: pos, ...extra };
  };
  if (evenMoney) {
    hands[0].done = true; hands[0].result = 'even_money'; hands[0].payout = 2 * bet;
    return finish(2 * bet);
  }
  // peek (ace or ten up)
  if (dealerBJ) {
    hands[0].done = true;
    hands[0].result = playerBJ ? 'push' : 'lose';
    hands[0].payout = playerBJ ? bet : 0;
    return finish(hands[0].payout);
  }
  if (playerBJ) {
    hands[0].done = true; hands[0].result = 'blackjack';
    hands[0].payout = bet + Math.floor((bet * rules.bjNum) / rules.bjDen);
    return finish(hands[0].payout);
  }
  // play each hand in order (a split hand gets its second card when it is played)
  for (let i = 0; i < hands.length; i++) {
    const h = hands[i];
    if (h.cards.length === 1) {
      h.cards.push(draw());
      if (h.splitAces) { h.done = true; continue; }
    }
    if (handTotal(h.cards) >= 21) { h.done = true; continue; }
    while (!h.done) {
      const first = h.cards.length === 2;
      const can = {
        hit: true, stand: true,
        double: first && !h.splitAces && (!h.split || rules.das),
        split: canSplit(h, hands.length, rules),
        surrender: rules.surrender && first && hands.length === 1 && !h.split,
      };
      const a = decide({ phase: 'play', hand: h, index: i, hands, up, can });
      if (!can[a]) throw new Error(`can't ${a} now`);
      actions.push(a);
      if (a === 'hit') { h.cards.push(draw()); if (handTotal(h.cards) >= 21) h.done = true; }
      else if (a === 'stand') h.done = true;
      else if (a === 'double') { staked += h.bet; h.bet *= 2; h.doubled = true; h.cards.push(draw()); h.done = true; }
      else if (a === 'surrender') { h.surrendered = true; h.done = true; }
      else if (a === 'split') {
        staked += h.bet;
        const aces = rankOf(h.cards[0]) === 0;
        const n = { cards: [h.cards[1]], bet: h.bet, done: false, doubled: false, split: true, splitAces: aces, surrendered: false, result: null, payout: 0 };
        h.cards = [h.cards[0]]; h.split = true; h.splitAces = aces;
        hands.splice(i + 1, 0, n);
        h.cards.push(draw());
        if (aces) { h.done = true; break; }
        if (handTotal(h.cards) >= 21) h.done = true;
      }
    }
  }
  const live = hands.some(h => !h.surrendered && handTotal(h.cards) <= 21);
  if (live) while (dealerShouldHit(dealer, rules)) dealer.push(draw());
  const d = handTotal(dealer);
  let payout = 0;
  for (const h of hands) {
    const p = handTotal(h.cards);
    if (h.surrendered) { h.result = 'surrender'; h.payout = Math.floor(h.bet / 2); }
    else if (p > 21) { h.result = 'bust'; h.payout = 0; }
    else if (d > 21 || p > d) { h.result = 'win'; h.payout = 2 * h.bet; }
    else if (p === d) { h.result = 'push'; h.payout = h.bet; }
    else { h.result = 'lose'; h.payout = 0; }
    payout += h.payout;
  }
  return finish(payout);
}

// ---------- basic strategy (6 decks, S17 or H17, DAS, late surrender) ----------
// Used by the RTP simulation and by the page's "Picky's advice" hint.
const dv = up => { const v = cardValue(up); return v === 11 ? 11 : v; };

export function basicStrategy(view, rules = RULES) {
  if (view.phase === 'insurance') return 'no_insurance';
  const { hand, up, can } = view;
  const d = dv(up);
  const c = hand.cards;
  const total = handTotal(c);
  const soft = isSoft(c) && total <= 21;
  // surrender
  if (can.surrender) {
    if (!soft && total === 16 && d >= 9 && !(c.length === 2 && rankOf(c[0]) === 7 && rankOf(c[1]) === 7)) return 'surrender';
    if (!soft && total === 15 && d === 10) return 'surrender';
    if (!rules.s17 && !soft && total === 15 && d === 11) return 'surrender';
    if (!rules.s17 && c.length === 2 && rankOf(c[0]) === 7 && rankOf(c[1]) === 7 && d === 11) return 'surrender';
  }
  // pairs
  if (can.split) {
    const r = rankOf(c[0]); const v = cardValue(c[0]);
    if (r === 0 || r === 7) return 'split';                    // A, 8
    if (v === 9 && ![7, 10, 11].includes(d)) return 'split';
    if (v === 7 && d <= 7) return 'split';
    if (v === 6 && d <= 6) return 'split';
    if (v === 4 && (d === 5 || d === 6)) return 'split';
    if ((v === 2 || v === 3) && d <= 7) return 'split';
  }
  const dbl = a => (can.double ? 'double' : a);
  if (soft) {
    if (total >= 20) return 'stand';
    if (total === 19) return d === 6 && !rules.s17 ? dbl('stand') : 'stand';
    if (total === 18) { if (d >= 2 && d <= 6) return dbl('stand'); if (d <= 8) return 'stand'; return 'hit'; }
    if (total === 17) return d >= 3 && d <= 6 ? dbl('hit') : 'hit';
    if (total === 15 || total === 16) return d >= 4 && d <= 6 ? dbl('hit') : 'hit';
    return d >= 5 && d <= 6 ? dbl('hit') : 'hit';               // 13, 14
  }
  if (total >= 17) return 'stand';
  if (total >= 13) return d <= 6 ? 'stand' : 'hit';
  if (total === 12) return d >= 4 && d <= 6 ? 'stand' : 'hit';
  if (total === 11) return dbl('hit');
  if (total === 10) return d <= 9 ? dbl('hit') : 'hit';
  if (total === 9) return d >= 3 && d <= 6 ? dbl('hit') : 'hit';
  return 'hit';
}

/** A fresh shuffled shoe (Fisher-Yates) from rng() in [0, 1). */
export function shuffledShoe(rng = Math.random, decks = RULES.decks) {
  const n = 52 * decks; const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
