// js/casino/dropLogic.js: The Drop's numbers and the way a ball falls. Pure: no DOM (tools/casino/lounge.test.mjs).
//
// Postgres decides (casino_plinko_bet): twelve left-or-rights per ball, its slot and its pay. Everything here only draws the path
// it was sent, peg by peg. PAYS mirrors casino_plinko_pays().
export const ROWS = 12, SLOTS = 13, MAX_BALLS = 10;
export const RISKS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
/** What a slot pays, in hundredths, from the middle out: slot 6 first, slots 0 and 12 last. */
export const PAYS = { low: [55, 90, 110, 130, 180, 350, 800], medium: [30, 65, 110, 180, 350, 900, 3300], high: [20, 20, 60, 220, 900, 2000, 10000] };
export const pays = (risk, slot) => PAYS[risk][Math.abs(slot - 6)];
const WAYS = [1, 12, 66, 220, 495, 792, 924, 792, 495, 220, 66, 12, 1];   // of 4,096
export const chance = slot => WAYS[slot] / 4096;
/** The share of every bet that comes back in the long run. */
export const rtp = risk => WAYS.reduce((a, w, k) => a + w * pays(risk, k), 0) / 4096 / 100;
/** 55 -> "0.55x", 110 -> "1.1x", 10000 -> "100x" */
export const xText = h => `${(h / 100).toFixed(2).replace(/\.?0+$/, '')}x`;
export const oneIn = p => (p >= 0.1 ? `${(p * 100).toFixed(1)}%` : `1 in ${Math.round(1 / p).toLocaleString('en-US')}`);
/** Rights in the first n rows of a path (bit 0 is the first row). */
export function rights(path, n = ROWS) { let c = 0; for (let i = 0; i < n; i++) c += (path >> i) & 1; return c; }
/** How far from the middle a ball is as it meets row n, in half-peg steps. After the last row this is its slot. */
export const offset = (path, n) => 2 * rights(path, n) - n;

export const ROW_MS = 150, FALL_MS = 260, SINK_MS = 190, GAP_MS = 170;   // one row, the chute to the first peg, into the slot, between balls
export const BALL_MS = FALL_MS + ROW_MS * ROWS + SINK_MS;
/**
 * Where a ball is, ms after it left the chute: {row: rows met so far (0 on the way down the chute), x: half-pegs from the middle,
 * y: rows down from the first one, done}. Every hop is a real bounce: up off the peg, then down to the next.
 */
export function ballAt(path, ms) {
  if (ms <= 0) return { row: 0, x: 0, y: -2, done: false };
  if (ms < FALL_MS) { const u = ms / FALL_MS; return { row: 0, x: 0, y: -2 + 2 * u * u, done: false }; }
  const k = (ms - FALL_MS) / ROW_MS, r = Math.min(ROWS, Math.floor(k));
  if (r >= ROWS) { const u = Math.min(1, (ms - FALL_MS - ROW_MS * ROWS) / SINK_MS); return { row: ROWS, x: offset(path, ROWS), y: ROWS + 0.75 * u * u, done: u >= 1 }; }
  const u = k - r, a = offset(path, r), b = offset(path, r + 1);
  return { row: r + 1, x: a + (b - a) * (1 - (1 - u) * (1 - u) * 0.35 - (1 - u) * 0.65), y: r - 0.62 * u + 1.62 * u * u, done: false };
}
