// js/casino/bjRules.js: blackjack with real casino rules, one seat, pure.
//
// The server (supabase/migrations/20261212160500_casino_bj_rules.sql) runs the
// real multi-seat tables; js/casino/blackjackLogic.js mirrors that table engine.
// This file plays ONE seat through that engine, used to:
//   - write stacked-shoe rounds the SQL must replay exactly (tools/casino/vectors/bj.mjs
//     -> tools/casino/sql/bj_vectors.test.sql),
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

import {
  RULES, PP_PAYS, T3_PAYS, perfectPairs, twentyOnePlus3, sidePay, canSplitHand, dealerShouldHit,
  dealTable, actSeat, allowedFor, seatActive, handTotal, isSoft, cardValue,
} from './blackjackLogic.js';

export { RULES, PP_PAYS, T3_PAYS, perfectPairs, twentyOnePlus3, sidePay, dealerShouldHit };
export const canSplit = canSplitHand;

export const SIDE_NAMES = {
  mixed: 'Mixed Pair', colored: 'Colored Pair', perfect: 'Perfect Pair',
  flush: 'Flush', straight: 'Straight', trips: 'Three of a Kind', straight_flush: 'Straight Flush', suited_trips: 'Suited Trips',
};

const rankOf = c => c % 13;

/**
 * One round at a one-seat table, through the same table engine the vectors check.
 *   shoe: card values (v % 52 is the card), dealt in order from index 0.
 *   bet, side {pp, t3}: amounts.
 *   decide(view) -> action string, called for insurance ('insurance' | 'no_insurance' | 'even_money')
 *   and for each hand decision ('hit' | 'stand' | 'double' | 'split' | 'surrender').
 * Returns {hands, dealer, insurance, sides, staked, payout, actions, cardsUsed}.
 */
export function playRound(shoe, bet, side = {}, decide, rules = RULES) {
  const t = dealTable(shoe, [{ seat: 1, bet, pp: side.pp || 0, t3: side.t3 || 0 }], rules);
  const s = t.seats[0];
  let staked = bet + (side.pp || 0) + (side.t3 || 0);
  const actions = [];
  let guard = 0;
  while (t.phase !== 'done') {
    if (++guard > 200) throw new Error('round did not finish');
    const can = allowedFor(t, 1, Infinity);
    let view;
    if (t.phase === 'insurance') {
      const h = s.hands[0];
      view = { phase: 'insurance', hand: h, up: t.dealer[0], playerBJ: h.cards.length === 2 && handTotal(h.cards) === 21, bet, can };
    } else {
      const i = seatActive(s);
      view = { phase: 'play', hand: s.hands[i], index: i, hands: s.hands, up: t.dealer[0], can };
    }
    const a = decide(view);
    if (!can[a]) throw new Error(`can't ${a} now`);
    actions.push(a);
    staked += actSeat(t, 1, a, Infinity).cost;
  }
  return {
    hands: s.hands, dealer: t.dealer, insurance: { amount: s.ins || 0, payout: s.insPayout || 0 },
    evenMoney: s.hands[0].evenMoney, sides: s.sideRes, staked, payout: s.payout, actions, cardsUsed: t.pos,
  };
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
