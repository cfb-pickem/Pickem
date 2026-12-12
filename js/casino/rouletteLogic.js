// js/casino/rouletteLogic.js: roulette rules and payouts, pure.
//
// Mirrors casino_roulette_* in supabase/migrations/20261212160300_casino_roulette.sql
// (shared vectors in tools/casino/sql/roulette.test.sql). The server draws the
// pocket and pays; this file builds the layout, validates bets for the page and
// prices them for the tests.
//
// Pockets: 0..36, and 37 means 00 (American wheel only).
// A bet is {kind, nums?, n?, amount}: inside bets name their numbers, outside
// bets name a dozen / column (n = 1..3) or nothing (red, black, odd, even, low, high).
// Pays are "to 1": a win returns amount * (pays + 1).

export const WHEELS = {
  european: { id: 'european', name: 'European', pockets: 37, edge: 1 / 37,
    order: [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26] },
  american: { id: 'american', name: 'American', pockets: 38, edge: 2 / 38,
    order: [0, 28, 9, 26, 30, 11, 7, 20, 32, 17, 5, 22, 34, 15, 3, 24, 36, 13, 1, 37, 27, 10, 25, 29, 12, 8, 19, 31, 18, 6, 21, 33, 16, 4, 23, 35, 14, 2] },
};
export const DZ = 37; // 00
export const REDS = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
export const isRed = n => REDS.includes(n);
export const color = n => (n === 0 || n === DZ ? 'green' : isRed(n) ? 'red' : 'black');
export const label = n => (n === DZ ? '00' : String(n));
export const MAX_BETS = 40;

export const PAYS = {
  straight: 35, split: 17, street: 11, trio: 11, corner: 8, first_four: 8, basket: 6, sixline: 5,
  dozen: 2, column: 2, red: 1, black: 1, odd: 1, even: 1, low: 1, high: 1,
};
export const KIND_NAMES = {
  straight: 'Straight up', split: 'Split', street: 'Street', trio: 'Trio', corner: 'Corner',
  first_four: 'First four', basket: 'Top line', sixline: 'Six line', dozen: 'Dozen', column: 'Column',
  red: 'Red', black: 'Black', odd: 'Odd', even: 'Even', low: '1 to 18', high: '19 to 36',
};

const key = a => [...a].sort((x, y) => x - y).join(',');
const ZERO_SPLITS = {
  european: [[0, 1], [0, 2], [0, 3]],
  american: [[0, 1], [0, 2], [DZ, 2], [DZ, 3], [0, DZ]],
};
const TRIOS = { european: [[0, 1, 2], [0, 2, 3]], american: [[0, 1, 2], [0, DZ, 2], [DZ, 2, 3]] };

/** Numbers a bet covers (validated), sorted. Throws on an illegal bet. */
export function coverage(wheel, bet) {
  const W = WHEELS[wheel];
  if (!W) throw new Error('pick a wheel');
  if (!bet || typeof bet !== 'object' || Array.isArray(bet)
      || Object.keys(bet).some(x => !['kind', 'nums', 'n', 'amount'].includes(x))) throw new Error('unknown bet');
  const k = bet.kind;
  if (!(k in PAYS)) throw new Error('unknown bet');
  const nums = Array.isArray(bet.nums) ? [...bet.nums].map(Number).sort((a, b) => a - b) : [];
  const valid = n => Number.isInteger(n) && n >= 0 && (n <= 36 || (wheel === 'american' && n === DZ));
  if (nums.some(n => !valid(n)) || new Set(nums).size !== nums.length) throw new Error('bad numbers');
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const need = n => { if (nums.length !== n) throw new Error('bad numbers'); };
  switch (k) {
    case 'straight': need(1); return nums;
    case 'split': {
      need(2);
      const [a, b] = nums;
      if ((ZERO_SPLITS[wheel] || []).some(z => key(z) === key(nums))) return nums;
      if (a >= 1 && b <= 36 && ((b - a === 3) || (b - a === 1 && a % 3 !== 0))) return nums;
      throw new Error('a split is two numbers side by side');
    }
    case 'street': {
      need(3);
      const [a] = nums;
      if (a >= 1 && a % 3 === 1 && key(nums) === key(range(a, a + 2))) return nums;
      throw new Error('a street is one row of three');
    }
    case 'trio': {
      need(3);
      if (TRIOS[wheel].some(t => key(t) === key(nums))) return nums;
      throw new Error('a trio is a zero with two numbers next to it');
    }
    case 'corner': {
      need(4);
      const [a] = nums;
      if (a >= 1 && a <= 32 && a % 3 !== 0 && key(nums) === key([a, a + 1, a + 3, a + 4])) return nums;
      throw new Error('a corner is four numbers in a square');
    }
    case 'first_four':
      if (wheel !== 'european') throw new Error('first four is a European bet');
      return [0, 1, 2, 3];
    case 'basket':
      if (wheel !== 'american') throw new Error('the top line is an American bet');
      return [0, 1, 2, 3, DZ];
    case 'sixline': {
      need(6);
      const [a] = nums;
      if (a >= 1 && a <= 31 && a % 3 === 1 && key(nums) === key(range(a, a + 5))) return nums;
      throw new Error('a six line is two rows side by side');
    }
    case 'dozen': {
      const n = Number(bet.n);
      if (![1, 2, 3].includes(n)) throw new Error('pick a dozen');
      return range(12 * (n - 1) + 1, 12 * n);
    }
    case 'column': {
      const n = Number(bet.n);
      if (![1, 2, 3].includes(n)) throw new Error('pick a column');
      return range(1, 36).filter(x => (x - 1) % 3 === n - 1);
    }
    case 'red': return REDS.slice();
    case 'black': return range(1, 36).filter(x => !isRed(x));
    case 'odd': return range(1, 36).filter(x => x % 2 === 1);
    case 'even': return range(1, 36).filter(x => x % 2 === 0);
    case 'low': return range(1, 18);
    case 'high': return range(19, 36);
    default: throw new Error('unknown bet');
  }
}

/** Settle bets against a pocket. Returns {total, payout, wins: [{i, kind, amount, ret}]}. */
export function settle(wheel, bets, pocket) {
  if (!Array.isArray(bets) || bets.length < 1 || bets.length > MAX_BETS) throw new Error('1 to 40 bets');
  let total = 0; let payout = 0; const wins = [];
  bets.forEach((b, i) => {
    const amt = b.amount;
    if (!Number.isInteger(amt) || amt < 1) throw new Error('bet amounts are whole Picky Bucks');
    const cov = coverage(wheel, b);
    total += amt;
    if (cov.includes(pocket)) {
      const ret = amt * (PAYS[b.kind] + 1);
      payout += ret;
      wins.push({ i, kind: b.kind, amount: amt, ret });
    }
  });
  return { total, payout, wins };
}

/** Expected return per unit of one bet kind (the house edge check). */
export function betRtp(wheel, bet) {
  const cov = coverage(wheel, { ...bet, amount: 1 });
  return (cov.length * (PAYS[bet.kind] + 1)) / WHEELS[wheel].pockets;
}

/** Table layout rows for the page: 12 rows of [1,2,3] ... [34,35,36]. */
export function layoutRows() {
  return Array.from({ length: 12 }, (_, r) => [3 * r + 1, 3 * r + 2, 3 * r + 3]);
}
