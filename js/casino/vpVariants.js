// js/casino/vpVariants.js: video poker games and paytables, pure.
//
// Mirrors casino_vpx_* in supabase/migrations/20261212160200_casino_vp_variants.sql
// (shared vectors in tools/casino/sql/vp_variants.test.sql run through both).
// Cards are 0..51: rank = card % 13 (0 = A, 1 = 2 ... 12 = K), suit = card / 13.
//
// Bets are COINS x coin value, 1 to 5 coins, like the real machines. Pays are
// per coin; the royal pays 250 a coin on 1 to 4 coins and 800 a coin on max
// coins (5). A Royal Flush on max coins at the progressive's minimum also wins
// the casino's Grand Progressive on top (the server decides that, not this file).
//
// Every RTP below is exact with perfect play at max coins, computed by
// tools/casino/rtp/vp-exact.mjs over all 2,598,960 deals.

export const GAMES = {
  job: {
    id: 'job', name: 'Jacks or Better', short: '9/6 Jacks',
    rtp: 0.99544,
    table: [
      ['royal', 'Royal Flush', 250, 800],
      ['sf', 'Straight Flush', 50],
      ['quads', 'Four of a Kind', 25],
      ['fh', 'Full House', 9],
      ['flush', 'Flush', 6],
      ['straight', 'Straight', 4],
      ['trips', 'Three of a Kind', 3],
      ['twopair', 'Two Pair', 2],
      ['jacks', 'Jacks or Better', 1],
    ],
  },
  deuces: {
    id: 'deuces', name: 'Deuces Wild', short: 'Deuces Wild',
    rtp: 0.98913,
    table: [
      ['royal', 'Natural Royal Flush', 250, 800],
      ['four_deuces', 'Four Deuces', 200],
      ['wild_royal', 'Wild Royal Flush', 25],
      ['five_kind', 'Five of a Kind', 15],
      ['sf', 'Straight Flush', 9],
      ['quads', 'Four of a Kind', 4],
      ['fh', 'Full House', 4],
      ['flush', 'Flush', 3],
      ['straight', 'Straight', 2],
      ['trips', 'Three of a Kind', 1],
    ],
  },
  ddb: {
    id: 'ddb', name: 'Double Double Bonus', short: 'Double Double',
    rtp: 0.98981,
    table: [
      ['royal', 'Royal Flush', 250, 800],
      ['aces_kick', 'Four Aces + 2, 3 or 4', 400],
      ['low_kick', 'Four 2s, 3s or 4s + A to 4', 160],
      ['aces', 'Four Aces', 160],
      ['low_quads', 'Four 2s, 3s or 4s', 80],
      ['quads', 'Four 5s thru Ks', 50],
      ['sf', 'Straight Flush', 50],
      ['fh', 'Full House', 9],
      ['flush', 'Flush', 6],
      ['straight', 'Straight', 4],
      ['trips', 'Three of a Kind', 3],
      ['twopair', 'Two Pair', 1],
      ['jacks', 'Jacks or Better', 1],
    ],
  },
};
export const GAME_IDS = Object.keys(GAMES);
export const MAX_COINS = 5;

const ORDER = {};
for (const g of Object.values(GAMES)) ORDER[g.id] = g.table.map(r => r[0]);

function check(cards) {
  if (!Array.isArray(cards) || cards.length !== 5) throw new Error('a poker hand is 5 cards');
  for (const c of cards) if (!Number.isInteger(c) || c < 0 || c > 51) throw new Error(`bad card ${c}`);
  if (new Set(cards).size !== 5) throw new Error('duplicate card');
}

// ranks as 0..12 with ace = 0; straight check on a set of distinct ranks that
// may be missing up to `gaps` cards (filled by wilds).
function straightWith(ranks, wilds) {
  // ranks: distinct natural ranks (no duplicates), 5 - wilds of them
  if (ranks.length + wilds !== 5) return false;
  if (new Set(ranks).size !== ranks.length) return false;
  // windows: A-5 (0..4) ... 9-K (8..12) and 10-A (9,10,11,12,0)
  for (let lo = 0; lo <= 9; lo++) {
    const win = lo === 9 ? [9, 10, 11, 12, 0] : [lo, lo + 1, lo + 2, lo + 3, lo + 4];
    if (ranks.every(r => win.includes(r))) return true;
  }
  return false;
}

function shape(ranks) {
  const c = new Map();
  for (const r of ranks) c.set(r, (c.get(r) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
}

/** Natural-hand category for Jacks or Better and Double Double Bonus. */
function natural(cards) {
  const ranks = cards.map(c => c % 13);
  const suits = cards.map(c => Math.floor(c / 13));
  const flush = new Set(suits).size === 1;
  const sh = shape(ranks);
  const distinct = sh.length === 5;
  const straight = distinct && straightWith(ranks, 0);
  const royal = straight && flush && [0, 9, 10, 11, 12].every(r => ranks.includes(r));
  if (royal) return { k: 'royal' };
  if (straight && flush) return { k: 'sf' };
  if (sh[0][1] === 4) return { k: 'quads', quad: sh[0][0], kicker: sh[1][0] };
  if (sh[0][1] === 3 && sh[1][1] === 2) return { k: 'fh' };
  if (flush) return { k: 'flush' };
  if (straight) return { k: 'straight' };
  if (sh[0][1] === 3) return { k: 'trips' };
  if (sh[0][1] === 2 && sh[1][1] === 2) return { k: 'twopair' };
  if (sh[0][1] === 2 && (sh[0][0] === 0 || sh[0][0] >= 10)) return { k: 'jacks' };
  return { k: null };
}

function deuces(cards) {
  const w = cards.filter(c => c % 13 === 1).length;
  const nat = cards.filter(c => c % 13 !== 1);
  const ranks = nat.map(c => c % 13);
  const suits = nat.map(c => Math.floor(c / 13));
  const flush = new Set(suits).size <= 1;
  const sh = shape(ranks);
  const top = sh.length ? sh[0][1] : 0;
  const distinct = sh.length === ranks.length;
  if (w === 0) {
    const n = natural(cards);
    if (n.k === 'royal') return 'royal';
  }
  if (w === 4) return 'four_deuces';
  const royalRanks = ranks.every(r => r === 0 || r >= 9);
  if (w > 0 && flush && distinct && royalRanks) return 'wild_royal';
  if (top + w >= 5) return 'five_kind';
  const straight = distinct && straightWith(ranks, w);
  if (flush && straight) return 'sf';
  if (top + w >= 4) return 'quads';
  if (w === 0 && sh[0][1] === 3 && sh[1][1] === 2) return 'fh';
  if (w === 1 && sh.length === 2 && sh[0][1] === 2 && sh[1][1] === 2) return 'fh';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (top + w >= 3) return 'trips';
  return null;
}

function ddb(cards) {
  const n = natural(cards);
  if (n.k !== 'quads') return n.k === 'twopair' ? 'twopair' : n.k;
  const q = n.quad; const kick = n.kicker;
  if (q === 0) return [1, 2, 3].includes(kick) ? 'aces_kick' : 'aces';
  if ([1, 2, 3].includes(q)) return [0, 1, 2, 3].includes(kick) ? 'low_kick' : 'low_quads';
  return 'quads';
}

/** Category key of a final hand (null = no win). */
export function handKey(game, cards) {
  check(cards);
  if (game === 'job') return natural(cards).k;
  if (game === 'deuces') return deuces(cards);
  if (game === 'ddb') return ddb(cards);
  throw new Error('unknown game');
}

/** Pay per coin for a category at this many coins. */
export function perCoin(game, key, coins = MAX_COINS) {
  if (!key) return 0;
  const row = GAMES[game].table.find(r => r[0] === key);
  if (!row) return 0;
  return coins >= MAX_COINS && row[3] ? row[3] : row[2];
}

export function handName(game, key) {
  if (!key) return null;
  const row = GAMES[game].table.find(r => r[0] === key);
  return row ? row[1] : null;
}

/** What a final hand pays: {key, name, perCoin, payout}. */
export function evaluate(game, cards, coins, coin) {
  const key = handKey(game, cards);
  const pc = perCoin(game, key, coins);
  return { key, name: handName(game, key), perCoin: pc, payout: pc * coins * coin };
}

// ---- Double up (after a win): dealer shows one card, you pick one of four.
// Ace is high, suits don't matter. Higher wins double, equal is a push (keep
// the amount and you may go again), lower loses it all. Zero house edge.
export const DOUBLE_MAX = 5;
export const duRank = c => (c % 13 === 0 ? 14 : (c % 13) + 1);
export function doubleResult(dealer, pick) {
  const a = duRank(pick); const b = duRank(dealer);
  return a > b ? 'win' : a === b ? 'push' : 'lose';
}

// ---- Hold advice for the page ("Picky says hold these"). Simple and honest: picks
// the hold with the best exact expected return by brute force over the draws,
// only on request (it costs a few hundred ms in the browser for 5 discards).
export function holdEV(game, cards, mask, coins = MAX_COINS) {
  const keep = cards.filter((_, i) => mask & (1 << i));
  const deck = [];
  for (let c = 0; c < 52; c++) if (!cards.includes(c)) deck.push(c);
  const need = 5 - keep.length;
  let sum = 0; let n = 0;
  const pick = (start, acc) => {
    if (acc.length === need) { sum += perCoin(game, handKey(game, keep.concat(acc)), coins); n++; return; }
    for (let i = start; i < deck.length; i++) { acc.push(deck[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return sum / n;
}
