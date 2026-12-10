// js/casino/slotsLogic.js: the slot machine's math, pure (no DOM, no Supabase).
//
// Mirrors supabase/migrations/20261210150200_casino_slots.sql exactly. The
// server draws the stops and pays; this file lets the page draw the reels and
// the paytable, and lets the tests prove the house edge without simulating.
//
// Three reels, one center payline. Each reel is a fixed strip; a spin picks one
// stop per reel uniformly at random. The payline shows strip[stop]; the row
// above is strip[stop - 1] and the row below strip[stop + 1], wrapping.

export const SYMBOLS = {
  picky:    { name: 'Picky',      plural: 'Pickys' },
  trophy:   { name: 'Trophy',     plural: 'Trophies' },
  helmet:   { name: 'Helmet',     plural: 'Helmets' },
  football: { name: 'Football',   plural: 'Footballs' },
  goalpost: { name: 'Goalpost',   plural: 'Goalposts' },
  finger:   { name: 'Foam Finger', plural: 'Foam Fingers' },
  hotdog:   { name: 'Hot Dog',    plural: 'Hot Dogs' },
};
export const SYMBOL_IDS = Object.keys(SYMBOLS);

// 23 stops per reel. Per reel: picky 1, trophy 2, helmet 3, football 4,
// goalpost 5, finger 6, hotdog 2. Same strips, same order, in the SQL.
export const STRIPS = [
  ['hotdog', 'helmet', 'goalpost', 'trophy', 'football', 'hotdog', 'finger', 'trophy', 'football', 'finger', 'helmet', 'picky', 'goalpost', 'finger', 'goalpost', 'helmet', 'finger', 'goalpost', 'football', 'finger', 'goalpost', 'football', 'finger'],
  ['goalpost', 'hotdog', 'finger', 'picky', 'finger', 'football', 'goalpost', 'helmet', 'trophy', 'helmet', 'hotdog', 'football', 'finger', 'football', 'goalpost', 'football', 'helmet', 'finger', 'goalpost', 'finger', 'goalpost', 'trophy', 'finger'],
  ['trophy', 'football', 'finger', 'trophy', 'hotdog', 'helmet', 'finger', 'football', 'helmet', 'goalpost', 'helmet', 'finger', 'hotdog', 'picky', 'goalpost', 'finger', 'goalpost', 'football', 'goalpost', 'finger', 'goalpost', 'football', 'finger'],
];

// Total returned, as a multiple of the bet, listed biggest first. Only one row
// pays per spin: three of a kind, else two Pickys, else two Hot Dogs, else one
// Hot Dog (so Picky Picky Hot Dog is Two Pickys, not a Hot Dog).
export const PAYTABLE = [
  { key: 'picky3',    name: 'Picky Jackpot',      multiplier: 250, show: ['picky', 'picky', 'picky'] },
  { key: 'trophy3',   name: 'Three Trophies',     multiplier: 50,  show: ['trophy', 'trophy', 'trophy'] },
  { key: 'helmet3',   name: 'Three Helmets',      multiplier: 25,  show: ['helmet', 'helmet', 'helmet'] },
  { key: 'football3', name: 'Three Footballs',    multiplier: 15,  show: ['football', 'football', 'football'] },
  { key: 'hotdog3',   name: 'Three Hot Dogs',     multiplier: 10,  show: ['hotdog', 'hotdog', 'hotdog'] },
  { key: 'picky2',    name: 'Two Pickys',         multiplier: 10,  show: ['picky', 'picky', null], any: true },
  { key: 'goalpost3', name: 'Three Goalposts',    multiplier: 8,   show: ['goalpost', 'goalpost', 'goalpost'] },
  { key: 'finger3',   name: 'Three Foam Fingers', multiplier: 5,   show: ['finger', 'finger', 'finger'] },
  { key: 'hotdog2',   name: 'Two Hot Dogs',       multiplier: 5,   show: ['hotdog', 'hotdog', null], any: true },
  { key: 'hotdog1',   name: 'Hot Dog',            multiplier: 2,   show: ['hotdog', null, null], any: true },
];
const BY_KEY = Object.fromEntries(PAYTABLE.map(p => [p.key, p]));

const wrap = (i, n) => ((i % n) + n) % n;

/** The paying line for three payline symbols, or null. */
export function evaluate(line) {
  const [a, b, c] = line;
  if (a === b && b === c) {
    const row = BY_KEY[a + '3'];
    return row ? { name: row.name, multiplier: row.multiplier } : null;
  }
  const count = s => line.filter(x => x === s).length;
  let row = null;
  if (count('picky') === 2) row = BY_KEY.picky2;
  else if (count('hotdog') === 2) row = BY_KEY.hotdog2;
  else if (count('hotdog') === 1) row = BY_KEY.hotdog1;
  return row ? { name: row.name, multiplier: row.multiplier } : null;
}

/** Total returned for a bet at a multiplier. Floored, same as the SQL. */
export function payout(bet, multiplier) {
  return Math.floor(bet * multiplier);
}

export function lineFor(stops) {
  return stops.map((s, r) => STRIPS[r][wrap(s, STRIPS[r].length)]);
}

/** [[top, mid, bot] per reel]. */
export function gridFor(stops) {
  return stops.map((s, r) => {
    const st = STRIPS[r], n = st.length;
    return [st[wrap(s - 1, n)], st[wrap(s, n)], st[wrap(s + 1, n)]];
  });
}

/** The whole spin outcome for given stops, shaped like the RPC (minus balance). */
export function spin(bet, stops) {
  const line = lineFor(stops);
  const win = evaluate(line);
  return { stops: [...stops], grid: gridFor(stops), line, win, payout: win ? payout(bet, win.multiplier) : 0 };
}

/**
 * Exact return, enumerating every stop combination. `paid` is the sum of the
 * multipliers over all combos (an integer), so rtp = paid / combos exactly.
 */
export function rtp() {
  const [A, B, C] = STRIPS;
  let combos = 0, paid = 0, hits = 0;
  const byLine = {};
  for (const a of A) for (const b of B) for (const c of C) {
    combos++;
    const w = evaluate([a, b, c]);
    if (w) { hits++; paid += w.multiplier; byLine[w.name] = (byLine[w.name] || 0) + 1; }
  }
  return { combos, paid, hits, rtp: paid / combos, hitRate: hits / combos, byLine };
}

/** "Three Trophies! +2,500" / "No win". The +amount is the total returned. */
export function resultText(res) {
  if (!res.win) return 'No win';
  return `${res.win.name}! +${Number(res.payout).toLocaleString('en-US')}`;
}
