// js/casino/machines.js: the video slot machines' math, pure (no DOM, no Supabase).
//
// Mirrors the casino_slot_* functions in
// supabase/migrations/20261212160100_casino_slot_machines.sql. The server draws
// the stops and pays; this file lets the page draw the reels and the paytable
// screen, and lets the tests prove each machine's RTP. The SQL carries the
// machine configs as one JSON literal written by tools/casino/gen-machines.mjs;
// tools/casino/machines.test.mjs fails if the two ever differ, and the shared
// vectors in tools/casino/sql/machines.test.sql run through both evaluators.
//
// Honest reels: every reel is a fixed strip and a spin picks one stop per reel
// uniformly at random. Nothing is weighted after the fact, there is no
// near-miss logic, and a free-spin round uses the same strips.
//
// Window: reel r at stop s shows strip[s], strip[s+1], strip[s+2] (rows 0..2,
// wrapping). A payline is one row index per reel.
//
// Pays are in LINE CREDITS: a spin of total bet B on a machine with L lines pays
// floor(B * credits / L). Scatter pays are listed per total bet and converted
// (x L). Free-spin wins are multiplied by the round's multiplier. The progressive
// crowns (Major / Grand) are handled by the server's jackpot pool, not here,
// except for telling it which tier a line earned.

export const FS_CAP = 50; // most free spins one trigger can run, retriggers included

// Deterministic strip builder: spreads symbol counts evenly over a strip so the
// same counts always give the same strip (no clumps, no hand tuning of order).
export function spread(counts, salt = 0) {
  const syms = Object.keys(counts).sort();
  const n = syms.reduce((a, s) => a + counts[s], 0);
  const slots = [];
  syms.forEach((s, k) => {
    for (let i = 0; i < counts[s]; i++) slots.push({ s, key: (i + 0.5 + ((k * 7 + salt * 3) % 11) / 23) / counts[s] });
  });
  slots.sort((a, b) => a.key - b.key || (a.s < b.s ? -1 : 1));
  const out = slots.map(x => x.s);
  if (out.length !== n) throw new Error('spread');
  return out;
}

const LINES_20 = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
  [2, 1, 1, 1, 2], [1, 0, 1, 2, 1], [1, 2, 1, 0, 1], [0, 1, 0, 1, 0], [2, 1, 2, 1, 2],
  [1, 1, 0, 1, 1], [1, 1, 2, 1, 1], [0, 2, 0, 2, 0], [2, 0, 2, 0, 2], [0, 2, 2, 2, 0],
];
const LINES_25 = [...LINES_20,
  [2, 0, 0, 0, 2], [1, 0, 2, 0, 1], [1, 2, 0, 2, 1], [0, 0, 2, 0, 0], [2, 2, 0, 2, 2],
];
const LINES_3x3 = [[1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0]];

// Symbol art is emoji (no image assets, no real slot IP). `name` shows on the paytable.
export const MACHINES = {
  tailgate: {
    id: 'tailgate',
    rtp: 0.94342,   // exact, tools/casino/rtp (every stop combination), bets under 100
    rtpJp: 0.94322, // the same at 100 or more, where crown lines pay the progressive instead (not counted here)
    name: 'Tailgate Inferno',
    blurb: 'Fire up the grill. Grill Master wilds on reels 2 to 4, three coolers start 10 free spins at double pay.',
    rows: 3,
    lines: LINES_20,
    symbols: {
      grill:   { name: 'Grill Master', art: '🔥', wild: true },
      cooler:  { name: 'Cooler', art: '🧊', scatter: true },
      crown:   { name: 'Picky Crown', art: '👑', crown: true },
      ribs:    { name: 'Ribs', art: '🍖' },
      burger:  { name: 'Burger', art: '🍔' },
      hotdog:  { name: 'Hot Dog', art: '🌭' },
      corn:    { name: 'Corn', art: '🌽' },
      pretzel: { name: 'Pretzel', art: '🥨' },
      soda:    { name: 'Soda', art: '🥤' },
    },
    pays: {
      grill:   { 3: 50, 4: 200, 5: 1000 },
      crown:   { 3: 40, 4: 150, 5: 600 },
      ribs:    { 3: 30, 4: 120, 5: 500 },
      burger:  { 3: 20, 4: 75, 5: 250 },
      hotdog:  { 3: 15, 4: 50, 5: 175 },
      corn:    { 3: 8, 4: 25, 5: 100 },
      pretzel: { 3: 7, 4: 20, 5: 80 },
      soda:    { 3: 7, 4: 20, 5: 70 },
    },
    wild: { sym: 'grill', mult: 1 },
    scatter: { sym: 'cooler', pays: { 3: 2, 4: 10, 5: 50 }, spins: { 3: 10, 4: 10, 5: 10 }, mult: 2 },
    crown: { sym: 'crown', major: 4, grand: 5 },
    counts: [
      { crown: 2, cooler: 1, ribs: 3, burger: 4, hotdog: 5, corn: 8, pretzel: 9, soda: 10 },
      { crown: 2, cooler: 2, grill: 2, ribs: 3, burger: 4, hotdog: 5, corn: 8, pretzel: 8, soda: 9 },
      { crown: 1, cooler: 2, grill: 2, ribs: 3, burger: 4, hotdog: 5, corn: 8, pretzel: 8, soda: 9 },
      { crown: 1, cooler: 2, grill: 2, ribs: 3, burger: 4, hotdog: 5, corn: 8, pretzel: 8, soda: 9 },
      { crown: 1, cooler: 1, ribs: 3, burger: 4, hotdog: 5, corn: 8, pretzel: 9, soda: 10 },
    ],
  },
  goldrush: {
    id: 'goldrush',
    rtp: 0.95027,   // exact, tools/casino/rtp (every stop combination), bets under 100
    rtpJp: 0.95007, // at 100 or more
    name: "Prospector's Gold",
    blurb: 'Dynamite wilds double every win they touch. Three money bags start 8 free spins at triple pay.',
    rows: 3,
    lines: LINES_25,
    symbols: {
      dynamite: { name: 'Dynamite', art: '🧨', wild: true },
      bag:      { name: 'Money Bag', art: '💰', scatter: true },
      crown:    { name: 'Picky Crown', art: '👑', crown: true },
      nugget:   { name: 'Gold Nugget', art: '🪙' },
      pickaxe:  { name: 'Pickaxe', art: '⛏️' },
      lantern:  { name: 'Lantern', art: '🏮' },
      boot:     { name: 'Boot', art: '🥾' },
      cactus:   { name: 'Cactus', art: '🌵' },
      horseshoe: { name: 'Horseshoe', art: '🐴' },
    },
    pays: {
      dynamite:  { 3: 40, 4: 150, 5: 750 },
      crown:     { 3: 40, 4: 150, 5: 600 },
      nugget:    { 3: 25, 4: 100, 5: 400 },
      pickaxe:   { 3: 15, 4: 60, 5: 200 },
      lantern:   { 3: 10, 4: 40, 5: 150 },
      boot:      { 3: 4, 4: 12, 5: 50 },
      cactus:    { 3: 3, 4: 10, 5: 40 },
      horseshoe: { 3: 3, 4: 8, 5: 25 },
    },
    wild: { sym: 'dynamite', mult: 2 },
    scatter: { sym: 'bag', pays: { 3: 3, 4: 15, 5: 75 }, spins: { 3: 8, 4: 8, 5: 8 }, mult: 3 },
    crown: { sym: 'crown', major: 4, grand: 5 },
    counts: [
      { crown: 2, bag: 1, dynamite: 1, nugget: 3, pickaxe: 4, lantern: 5, boot: 8, cactus: 9, horseshoe: 10 },
      { crown: 2, bag: 2, dynamite: 2, nugget: 3, pickaxe: 4, lantern: 5, boot: 8, cactus: 8, horseshoe: 9 },
      { crown: 1, bag: 2, dynamite: 2, nugget: 3, pickaxe: 4, lantern: 5, boot: 8, cactus: 8, horseshoe: 9 },
      { crown: 1, bag: 2, dynamite: 2, nugget: 3, pickaxe: 4, lantern: 5, boot: 8, cactus: 8, horseshoe: 9 },
      { crown: 1, bag: 1, dynamite: 1, nugget: 3, pickaxe: 4, lantern: 5, boot: 8, cactus: 9, horseshoe: 10 },
    ],
  },
  neon: {
    id: 'neon',
    rtp: 0.94236,   // exact, tools/casino/rtp (every stop combination), bets under 100
    rtpJp: 0.93855, // at 100 or more
    name: 'Neon 7s',
    blurb: 'Three reels, five lines. 2X and 3X wilds multiply together, any three bars pay, cherries pay from the left reel.',
    rows: 3,
    lines: LINES_3x3,
    symbols: {
      x3:     { name: '3X Wild', art: '✖️3', wild: true, mult: 3 },
      x2:     { name: '2X Wild', art: '✖️2', wild: true, mult: 2 },
      crown:  { name: 'Picky Crown', art: '👑', crown: true },
      seven:  { name: 'Red 7', art: '7️⃣' },
      bar3:   { name: 'Triple Bar', art: '≡' },
      bar2:   { name: 'Double Bar', art: '〓' },
      bar1:   { name: 'Bar', art: '▬' },
      cherry: { name: 'Cherry', art: '🍒' },
      blank:  { name: 'Blank', art: '' },
    },
    pays: {
      crown:  { 3: 1000 },
      seven:  { 3: 100 },
      bar3:   { 3: 50 },
      bar2:   { 3: 30 },
      bar1:   { 3: 15 },
      anybar: { 3: 5 },
      cherry: { 1: 2, 2: 5, 3: 20 },
    },
    groups: { anybar: ['bar1', 'bar2', 'bar3'] },
    wild: { sym: null, mult: 1 },  // x2 / x3 carry their own multipliers
    scatter: null,
    crown: { sym: 'crown', major: 3, grand: 3, grandLine: 0 },
    counts: [
      { x2: 2, crown: 1, seven: 3, bar3: 5, bar2: 6, bar1: 8, cherry: 5, blank: 34 },
      { x3: 1, x2: 1, crown: 1, seven: 3, bar3: 5, bar2: 6, bar1: 8, cherry: 4, blank: 35 },
      { x2: 2, crown: 1, seven: 3, bar3: 5, bar2: 6, bar1: 8, cherry: 5, blank: 34 },
    ],
  },
};

// Strips from counts (deterministic).
for (const m of Object.values(MACHINES)) {
  m.reels = m.counts.map((c, i) => spread(c, i));
  m.lineCount = m.lines.length;
}

export const MACHINE_IDS = Object.keys(MACHINES);
// Bets come in steps of the line count (so much a line on every line), as the
// server enforces: a win never rounds away.
export const betStep = m => m.lineCount;
export const validBet = (m, bet) => Number.isInteger(bet) && bet >= m.lineCount && bet % m.lineCount === 0;

// The config the SQL carries, one JSON per machine (strips, lines, pays, rules).
export function sqlConfig(m) {
  const wilds = {};
  for (const [k, s] of Object.entries(m.symbols)) if (s.wild) wilds[k] = s.mult || 1;
  return {
    id: m.id, rows: m.rows, reels: m.reels, lines: m.lines, pays: m.pays,
    groups: m.groups || {}, wilds, wild_any: m.wild.mult > 1 ? m.wild.mult : 1,
    wild_sym: m.wild.sym || null,
    wild_top: m.wild.sym ? null : Object.keys(m.pays).find(k => k !== m.crown?.sym && m.pays[k][m.reels.length]) || null,
    scatter_sym: m.scatter ? m.scatter.sym : null,
    scatter: m.scatter ? { sym: m.scatter.sym, pays: m.scatter.pays, spins: m.scatter.spins, mult: m.scatter.mult } : null,
    crown: m.crown, fs_cap: FS_CAP,
  };
}

const wrap = (i, n) => ((i % n) + n) % n;

/** The visible window: window[reel][row]. */
export function windowFor(m, stops) {
  if (!Array.isArray(stops) || stops.length !== m.reels.length) throw new Error('bad stops');
  return m.reels.map((strip, r) => {
    const s = stops[r];
    if (!Number.isInteger(s) || s < 0 || s >= strip.length) throw new Error('bad stops');
    return Array.from({ length: m.rows }, (_, row) => strip[wrap(s + row, strip.length)]);
  });
}

function wildMult(m, sym) {
  const s = m.symbols[sym];
  return s && s.wild ? (s.mult || 1) : 0;
}

/**
 * Best pay on one line of symbols. Returns {credits, sym, count, mult, crown}
 * or null. Left to right, three-or-more (or what the paytable lists: cherries
 * pay from one). Wilds stand in for anything but the scatter and the crown.
 * One win per line: the biggest.
 */
export function lineWin(m, syms) {
  const isWild = s => wildMult(m, s) > 0;
  let best = null;
  const consider = (credits, sym, count, mult) => {
    if (credits > 0 && (!best || credits > best.credits)) best = { credits, sym, count, mult };
  };
  // the lead symbol: first non-wild
  const lead = syms.find(s => !isWild(s));
  // crown: no substitution
  if (m.crown) {
    let c = 0;
    while (c < syms.length && syms[c] === m.crown.sym) c++;
    const p = m.pays[m.crown.sym] && m.pays[m.crown.sym][c];
    if (p) consider(p, m.crown.sym, c, 1);
  }
  const candidates = [];
  if (lead && !(m.symbols[lead].scatter || m.symbols[lead].crown) && m.pays[lead]) candidates.push([lead, s => s === lead]);
  if (lead) {
    for (const [g, members] of Object.entries(m.groups || {})) {
      if (members.includes(lead)) candidates.push([g, s => members.includes(s)]);
    }
  }
  for (const [key, match] of candidates) {
    let c = 0; let mult = 1; let wilds = 0;
    while (c < syms.length && (match(syms[c]) || isWild(syms[c]))) {
      if (isWild(syms[c])) { wilds++; mult *= wildMult(m, syms[c]); }
      c++;
    }
    // a run made only of wilds is scored as wilds below
    if (wilds === c) continue;
    const anyMult = m.wild.mult > 1 && wilds > 0 ? m.wild.mult : 1;
    for (let k = c; k >= 1; k--) {
      const p = m.pays[key] && m.pays[key][k];
      if (p) { consider(p * mult * anyMult, key, k, mult * anyMult); break; }
    }
  }
  // wilds on their own
  let w = 0; let wm = 1;
  while (w < syms.length && isWild(syms[w])) { wm *= wildMult(m, syms[w]); w++; }
  if (w > 0) {
    const wsym = m.wild.sym;
    if (wsym && m.pays[wsym]) {
      for (let k = w; k >= 1; k--) { const p = m.pays[wsym][k]; if (p) { consider(p, wsym, k, 1); break; } }
    } else if (w === syms.length) {
      // all multiplier wilds on a 3-reel line: pays as the top symbol times the multipliers
      const top = Object.keys(m.pays).find(k => k !== m.crown?.sym && m.pays[k][syms.length]);
      if (top) consider(m.pays[top][syms.length] * wm, top, w, wm);
    }
  }
  return best;
}

/** One spin of the reels (no free spins): line wins, scatters, crowns. */
export function evalSpin(m, stops, { free = false } = {}) {
  const win = windowFor(m, stops);
  const lines = [];
  let credits = 0;
  let jackpot = null;
  m.lines.forEach((rowIdx, li) => {
    const syms = rowIdx.map((row, r) => win[r][row]);
    if (m.crown && !free) {
      let c = 0;
      while (c < syms.length && syms[c] === m.crown.sym) c++;
      let tier = null;
      if (c >= m.crown.grand && (m.crown.grandLine === undefined || m.crown.grandLine === li)) tier = 'grand';
      else if (c >= m.crown.major) tier = 'major';
      if (tier && (!jackpot || tier === 'grand')) jackpot = { tier, line: li };
    }
    const lw = lineWin(m, syms);
    if (lw) { lines.push({ line: li, ...lw }); credits += lw.credits; }
  });
  let scat = 0; let spins = 0; let scatCredits = 0;
  if (m.scatter) {
    for (const col of win) for (const s of col) if (s === m.scatter.sym) scat++;
    const k = Math.min(scat, Math.max(...Object.keys(m.scatter.pays).map(Number)));
    if (m.scatter.pays[k]) { scatCredits = m.scatter.pays[k] * m.lineCount; spins = m.scatter.spins[k] || 0; }
  }
  return { window: win, lines, credits: credits + scatCredits, lineCredits: credits, scatters: scat, scatterCredits: scatCredits, spins, jackpot };
}

/**
 * A whole spin: the base spin plus any free-spin round. `stopList` is a flat
 * list of stop vectors in order (base first). Returns credits (already times
 * the free-spin multiplier) and the payout for `bet`. `jpEligible` decides if
 * a crown line can claim Major / Grand (the server passes bet >= the minimum);
 * when it does, that line's fixed crown pay is replaced by the jackpot.
 */
export function playSpin(m, bet, stopList, { jpEligible = false } = {}) {
  const base = evalSpin(m, stopList[0]);
  let credits = base.credits;
  let jackpot = null;
  if (base.jackpot && jpEligible) {
    jackpot = base.jackpot;
    const lw = base.lines.find(l => l.line === base.jackpot.line);
    if (lw && lw.sym === m.crown.sym) credits -= lw.credits;
  }
  const free = [];
  let left = base.spins;
  let used = 1;
  let total = 0;
  while (left > 0 && free.length < FS_CAP) {
    if (used >= stopList.length) throw new Error('need more stops');
    const fs = evalSpin(m, stopList[used], { free: true });
    used++;
    left--;
    const c = fs.credits * m.scatter.mult;
    free.push({ ...fs, credits: c });
    total += c;
    if (fs.spins) left += fs.spins;
  }
  credits += total;
  return {
    base, free, credits, used, jackpot,
    payout: Math.floor((bet * credits) / m.lineCount),
  };
}

/** How many stop vectors a spin consumed given an unlimited supply (for draws). */
export function stopsNeeded(m, stopList) {
  return playSpin(m, 1, stopList).used;
}

/** Uniform random stops for one spin, from rng() in [0,1). */
export function randomStops(m, rng = Math.random) {
  return m.reels.map(strip => Math.floor(rng() * strip.length));
}

export function payText(m, credits) {
  // credits on one line -> "x of total bet"
  const v = credits / m.lineCount;
  return Number.isInteger(v) ? `${v}x` : `${v.toFixed(2).replace(/0$/, '')}x`;
}
