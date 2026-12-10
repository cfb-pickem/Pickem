// js/casino/racingLogic.js: pure horse-racing logic for Picky's Losers Casino.
// No DOM, no Supabase. Mirrors supabase/migrations/20261210150400_casino_racing.sql
// (name pool, silks, odds menu, card rules, payout). The SERVER draws the finishing
// order; racePlan() only builds an animation that lands exactly on that order.

// Fractional odds menu, shortest first. Index matters: the SQL uses the same order.
export const ODDS_MENU = [
  [1, 1], [3, 2], [2, 1], [5, 2], [3, 1], [4, 1], [5, 1], [8, 1], [10, 1], [15, 1], [20, 1],
];
export const FAV_MAX_IDX = 2;   // favorite is 1-1, 3-2 or 2-1
export const LONG_MIN_IDX = 7;  // 8-1 and longer are long shots
// Overround band: expected return per horse = 1 / overround, so 0.85 .. 0.90.
export const OVERROUND_MIN = 1 / 0.90;
export const OVERROUND_MAX = 1 / 0.85;

export const NAMES = [
  "Hook 'Em Hustle", 'Roll Tide Rocket', 'Pick Six Pete', 'Hail Mary Hooves',
  'Fourth and Long Shot', 'Flea Flicker', 'Targeting Review', 'Transfer Portal',
  'Red Zone Runner', 'Coffin Corner', 'Bowl Eligible', 'Muffed Punt',
  'Pylon Cam', 'Garbage Time Glory', 'Two Minute Drill', 'Sack Lunch',
  'Onside Surprise', 'Rivalry Week', 'Fake Punt Frank', 'Bye Week Blues',
];
export const SILKS = [
  '#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa',
  '#ff7a00', '#ffffff', '#ec407a', '#00bcd4', '#6d4c41',
];

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export const oddsText = (num, den) => `${num}-${den}`;
export const implied = (num, den) => den / (num + den);

// Total returned on a winning win bet (stake included). Losing = 0.
export function payout(bet, num, den) {
  return bet + Math.floor((bet * num) / den);
}

export function overround(horses) {
  return horses.reduce((s, h) => s + implied(h.num, h.den), 0);
}

// True win chance = implied chance normalized (the overround is the house edge).
export function winProbs(horses) {
  const s = overround(horses);
  return horses.map(h => implied(h.num, h.den) / s);
}

// Expected total returned per 1 staked on each horse, for a given bet size (floors count).
export function expectedReturns(horses, bet = 100) {
  const p = winProbs(horses);
  return horses.map((h, i) => (p[i] * payout(bet, h.num, h.den)) / bet);
}

function shuffled(rng, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Card rules: one strict favorite (1-1, 3-2 or 2-1), the other five strictly longer,
// at least two mid prices (under 8-1) and at least one long shot (8-1+), and the
// overround inside the band.
export function oddsIdx(num, den) {
  return ODDS_MENU.findIndex(([n, d]) => n === num && d === den);
}

export function validCard(horses) {
  if (!Array.isArray(horses) || horses.length !== 6) return false;
  const idx = horses.map(h => oddsIdx(h.num, h.den));
  if (idx.some(i => i < 0)) return false;
  const fav = Math.min(...idx);
  if (fav > FAV_MAX_IDX || idx.filter(i => i === fav).length !== 1) return false;
  const rest = idx.filter(i => i !== fav);
  if (rest.filter(i => i < LONG_MIN_IDX).length < 2) return false;
  if (rest.filter(i => i >= LONG_MIN_IDX).length < 1) return false;
  const s = overround(horses);
  if (s < OVERROUND_MIN - 1e-9 || s > OVERROUND_MAX + 1e-9) return false;
  if (new Set(horses.map(h => h.name)).size !== 6) return false;
  if (new Set(horses.map(h => h.color)).size !== 6) return false;
  return horses.every((h, i) => h.n === i + 1);
}

export function favoriteOf(horses) {
  return horses.reduce((b, h) => (implied(h.num, h.den) > implied(b.num, b.den) ? h : b)).n;
}

export function makeCard(rng = Math.random) {
  for (let tries = 0; tries < 5000; tries++) {
    const fav = Math.floor(rng() * (FAV_MAX_IDX + 1));
    const idx = [fav];
    for (let j = 0; j < 5; j++) idx.push(fav + 1 + Math.floor(rng() * (ODDS_MENU.length - 1 - fav)));
    const rest = idx.slice(1);
    if (rest.filter(i => i < LONG_MIN_IDX).length < 2 || !rest.some(i => i >= LONG_MIN_IDX)) continue;
    const s = idx.reduce((a, i) => a + implied(...ODDS_MENU[i]), 0);
    if (s < OVERROUND_MIN || s > OVERROUND_MAX) continue;
    const order = shuffled(rng, idx);
    const names = shuffled(rng, NAMES).slice(0, 6);
    const colors = shuffled(rng, SILKS).slice(0, 6);
    return order.map((i, k) => ({ n: k + 1, name: names[k], num: ODDS_MENU[i][0], den: ODDS_MENU[i][1], color: colors[k] }));
  }
  throw new Error('no valid card');
}

// Plackett-Luce: winner by weight, then the rest the same way without replacement.
export function drawOrder(horses, rng = Math.random) {
  const left = horses.map(h => ({ n: h.n, w: implied(h.num, h.den) }));
  const order = [];
  while (left.length) {
    const tot = left.reduce((s, h) => s + h.w, 0);
    let r = rng() * tot, k = 0;
    for (; k < left.length - 1; k++) { r -= left[k].w; if (r <= 0) break; }
    order.push(left.splice(k, 1)[0].n);
  }
  return order;
}

export function validOrder(order) {
  return Array.isArray(order) && order.length === 6
    && [...order].sort((a, b) => a - b).every((v, i) => v === i + 1);
}

// ---------------- animation plan ----------------
// Each lane i (horse n = i + 1) has a finish time T[i] (seconds) and a speed-curve
// shape: s(u) = u + sum a_k sin(k*pi*u)/(k*pi), u = t/T[i]. s is strictly increasing
// while sum |a_k| < 1 and hits exactly 1 at u = 1, so horse i crosses the line at
// T[i] and never before. T is sorted by the server's order, so the finish matches it.
export const TRACK_M = 1000;
const LENGTH_M = 2.5;
const AMP = [0.16, 0.12, 0.08, 0.05]; // sum 0.41 < 1

export function racePlan(order, { rng = Math.random, duration = 7.5 } = {}) {
  if (!validOrder(order)) throw new Error('bad order');
  let best = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    const T = new Array(6);
    const t0 = duration * (0.84 + rng() * 0.04);
    T[order[0] - 1] = t0;
    const gaps = [];
    for (let i = 1; i < 6; i++) gaps.push(rng() < 0.2 ? 0.0015 + rng() * 0.004 : 0.008 + rng() * 0.035);
    const span = gaps.reduce((a, b) => a + b, 0);
    const maxSpan = (duration * 0.985) / t0 - 1;
    const sc = span > maxSpan ? maxSpan / span : 1;
    let acc = t0;
    for (let i = 1; i < 6; i++) { acc += gaps[i - 1] * sc * t0; T[order[i] - 1] = acc; }
    const shape = [];
    for (let i = 0; i < 6; i++) shape.push(AMP.map(a => (rng() * 2 - 1) * a));
    const plan = { order: order.slice(), T, shape, duration, end: Math.max(...T) + 0.35, photo: gaps[0] * sc < 0.006 };
    const changes = leadChanges(plan);
    if (!best || changes > best.changes) best = { plan, changes };
    if (changes >= 2) break;
  }
  return best.plan;
}

// Fraction of the track covered by lane i at t seconds. Past the line it eases on.
export function pos(plan, i, t) {
  if (t <= 0) return 0;
  const Ti = plan.T[i];
  if (t >= Ti) return 1 + ((t - Ti) / Ti) * 0.75;
  const u = t / Ti, a = plan.shape[i];
  let s = u;
  for (let k = 0; k < 4; k++) s += (a[k] * Math.sin((k + 1) * Math.PI * u)) / ((k + 1) * Math.PI);
  return s;
}

// Horse numbers, leader first. Finished horses rank by finish time.
export function standings(plan, t) {
  const arr = [0, 1, 2, 3, 4, 5].map(i => ({ i, p: pos(plan, i, t), done: t >= plan.T[i] }));
  arr.sort((x, y) => {
    if (x.done && y.done) return plan.T[x.i] - plan.T[y.i];
    return y.p - x.p;
  });
  return arr.map(x => x.i + 1);
}

function leadChanges(plan) {
  const t0 = plan.T[plan.order[0] - 1];
  let prev = 0, n = 0;
  for (let s = 0; s <= 60; s++) {
    const t = t0 * (0.12 + (0.86 * s) / 60);
    const lead = standings(plan, t)[0];
    if (prev && lead !== prev) n++;
    prev = lead;
  }
  return n;
}

export function lengthsText(dp) {
  const l = (dp * TRACK_M) / LENGTH_M;
  if (l < 0.3) return 'a nose';
  if (l < 0.6) return 'a head';
  if (l < 1) return 'a neck';
  return `${Math.round(l * 2) / 2} lengths`;
}

// Track-side calls (time-stamped), ported from the bachelor-party race.
export function raceCalls(plan, horses, rng = Math.random) {
  const name = n => `#${n} ${horses[n - 1].name}`;
  const pick = a => a[Math.floor(rng() * a.length)];
  const LEAD = ['{h} takes the lead!', '{h} grabs the front!', '{h} noses ahead!', '{h} goes to the front, and the cheap seats lose it!'];
  const MOVE = ['{h} making a move on the outside!', 'Here comes {h}!', '{h} finds a gap along the rail!'];
  const t0 = plan.T[plan.order[0] - 1];
  const gap = Math.max(0.8, t0 / 8);
  const ev = [{ t: 0, text: "And they're off!" }];
  let last = 0, prevLead = 0;
  const step = t0 / 40;
  let prevRank = null;
  for (let s = 1; s <= 40; s++) {
    const t = s * step, st = standings(plan, t);
    if (!prevLead && t >= t0 * 0.12) {
      ev.push({ t, text: `${name(st[0])} breaks sharp and takes the early lead.` }); last = t; prevLead = st[0]; continue;
    }
    if (!prevLead) continue;
    if (Math.abs(t - t0 * 0.75) < step / 2) { ev.push({ t, text: 'Down the stretch they come!' }); last = t; prevLead = st[0]; continue; }
    if (t - last >= gap && t < t0 * 0.96) {
      if (st[0] !== prevLead) { ev.push({ t, text: pick(LEAD).replace('{h}', name(st[0])) }); last = t; }
      else if (prevRank) {
        const mover = st.slice(1, 3).find(n => prevRank.indexOf(n) - st.indexOf(n) >= 2);
        if (mover) { ev.push({ t, text: pick(MOVE).replace('{h}', name(mover)) }); last = t; }
      }
    }
    prevLead = st[0];
    if (s % 6 === 0) prevRank = st;
  }
  const [w, sec] = plan.order;
  if (plan.photo) {
    ev.push({ t: t0, text: `PHOTO FINISH between #${w} and #${sec}!` });
    ev.push({ t: t0 + 0.9, text: `The camera says ${name(w)} by a nose!` });
  } else {
    ev.push({ t: t0, text: `${name(w)} wins it by ${lengthsText(1 - pos(plan, sec - 1, t0))}!` });
  }
  return ev.sort((a, b) => a.t - b.t);
}

export function ordinal(n) {
  return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
}
