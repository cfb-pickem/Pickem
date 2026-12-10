// js/casino/pokerLogic.js: Picky's Video Poker, Jacks or Better 9/6.
//
// Pure logic, no DOM, no Supabase. Mirrors supabase/migrations/
// 20261210150300_casino_poker.sql (casino_vp_rank / casino_vp_multiplier /
// casino_vp_label); the server is what actually deals and pays.
//
// Cards are 0..51: rank = card % 13 (0 = A, 1 = 2 ... 9 = 10, 10 = J, 11 = Q,
// 12 = K), suit = Math.floor(card / 13) (0 spades, 1 hearts, 2 diamonds, 3 clubs).

export const HAND = Object.freeze({
  NOTHING: 0,
  JACKS_OR_BETTER: 1,
  TWO_PAIR: 2,
  THREE_OF_A_KIND: 3,
  STRAIGHT: 4,
  FLUSH: 5,
  FULL_HOUSE: 6,
  FOUR_OF_A_KIND: 7,
  STRAIGHT_FLUSH: 8,
  ROYAL_FLUSH: 9,
});

// Total returned = bet * mult (Jacks or Better = 1 = your bet back).
// Ordered best first, the way the machine shows it.
export const PAYTABLE = Object.freeze([
  { id: 9, name: 'Royal Flush', mult: 800 },
  { id: 8, name: 'Straight Flush', mult: 50 },
  { id: 7, name: 'Four of a Kind', mult: 25 },
  { id: 6, name: 'Full House', mult: 9 },
  { id: 5, name: 'Flush', mult: 6 },
  { id: 4, name: 'Straight', mult: 4 },
  { id: 3, name: 'Three of a Kind', mult: 3 },
  { id: 2, name: 'Two Pair', mult: 2 },
  { id: 1, name: 'Jacks or Better', mult: 1 },
]);

const MULT = [0, 1, 2, 3, 4, 6, 9, 25, 50, 800];
const NAME = ['Nothing', 'Jacks or Better', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush',
  'Full House', 'Four of a Kind', 'Straight Flush', 'Royal Flush'];
const PLURAL = ['Aces', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines',
  'Tens', 'Jacks', 'Queens', 'Kings'];
const RANK_TXT = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_TXT = ['♠', '♥', '♦', '♣'];

export const cardRank = c => c % 13;
export const cardSuit = c => Math.floor(c / 13);
export const isRed = c => cardSuit(c) === 1 || cardSuit(c) === 2;
export const rankText = c => RANK_TXT[cardRank(c)];
export const suitText = c => SUIT_TXT[cardSuit(c)];

function check(cards) {
  if (!Array.isArray(cards) || cards.length !== 5) throw new Error('a poker hand is 5 cards');
  for (const c of cards) if (!Number.isInteger(c) || c < 0 || c > 51) throw new Error(`bad card ${c}`);
  if (new Set(cards).size !== 5) throw new Error('duplicate card');
}

// Hand rank id 0..9 (see HAND).
export function rankHand(cards) {
  check(cards);
  const ranks = cards.map(cardRank);
  const counts = new Map();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const shape = [...counts.values()].sort((a, b) => b - a);
  const flush = new Set(cards.map(cardSuit)).size === 1;
  const distinct = counts.size === 5;
  const lo = Math.min(...ranks), hi = Math.max(...ranks);
  // Ace is rank 0, so the wheel A-2-3-4-5 is just 0..4; broadway is A,10,J,Q,K.
  const broadway = distinct && [0, 9, 10, 11, 12].every(r => counts.has(r));
  const straight = distinct && (hi - lo === 4 || broadway);

  if (flush && broadway) return HAND.ROYAL_FLUSH;
  if (flush && straight) return HAND.STRAIGHT_FLUSH;
  if (shape[0] === 4) return HAND.FOUR_OF_A_KIND;
  if (shape[0] === 3 && shape[1] === 2) return HAND.FULL_HOUSE;
  if (flush) return HAND.FLUSH;
  if (straight) return HAND.STRAIGHT;
  if (shape[0] === 3) return HAND.THREE_OF_A_KIND;
  if (shape[0] === 2 && shape[1] === 2) return HAND.TWO_PAIR;
  if (shape[0] === 2) {
    const pair = [...counts].find(([, n]) => n === 2)[0];
    if (pair === 0 || pair >= 10) return HAND.JACKS_OR_BETTER;
  }
  return HAND.NOTHING;
}

export const handName = rank => NAME[rank];
export const multiplier = rank => MULT[rank] ?? 0;
export const payout = (bet, rank) => bet * multiplier(rank);

// What to light up on the screen: "Pair of Kings", "Two Pair", "Royal Flush".
// null when the hand pays nothing (low pairs included).
export function handLabel(cards) {
  const rank = rankHand(cards);
  if (rank === HAND.NOTHING) return null;
  if (rank === HAND.JACKS_OR_BETTER) {
    const r = cards.map(cardRank).find((x, i, a) => a.indexOf(x) !== i);
    return `Pair of ${PLURAL[r]}`;
  }
  return NAME[rank];
}

export function evaluate(cards) {
  const rank = rankHand(cards);
  return { rank, name: NAME[rank], label: handLabel(cards), mult: MULT[rank] };
}

// Draw: held positions stay, the rest are replaced left to right by the deck's
// next cards in order. deck[0..4] is the deal, so replacements start at deck[5].
export function drawReplace(deck, holds) {
  const keep = new Set((holds || []).filter(i => Number.isInteger(i) && i >= 0 && i <= 4));
  const out = deck.slice(0, 5);
  let next = 5;
  for (let i = 0; i < 5; i++) if (!keep.has(i)) out[i] = deck[next++];
  return out;
}

// Short card names for tests and logs: 'AS', '10H', 'KD', '2C'.
export function parseCard(s) {
  const m = /^(10|[2-9TJQKA])([SHDC])$/i.exec(String(s).trim());
  if (!m) throw new Error(`bad card ${s}`);
  const r = { A: 0, T: 9, '10': 9, J: 10, Q: 11, K: 12 }[m[1].toUpperCase()] ?? Number(m[1]) - 1;
  return r + 13 * 'SHDC'.indexOf(m[2].toUpperCase());
}
