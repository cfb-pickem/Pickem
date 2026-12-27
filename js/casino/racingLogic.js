// js/casino/racingLogic.js: pure horse-racing logic for Picky's Losers Casino.
// No DOM, no Supabase. Mirrors supabase/migrations/20261225010000_casino_race_prices.sql
// (name pool, silks, odds menu, card rules, prices). The SERVER draws the finishing
// order; racePlan() only builds an animation that lands exactly on that order.

// Fractional odds menu, shortest first. Index matters: the SQL uses the same order.
export const ODDS_MENU = [
  [1, 1], [6, 5], [7, 5], [8, 5], [9, 5], [2, 1], [5, 2], [3, 1], [7, 2], [4, 1], [9, 2], [5, 1], [6, 1],
  [8, 1], [10, 1], [12, 1], [15, 1], [20, 1], [30, 1],
];
export const FAV_MAX_IDX = 5;   // favorite is 2-1 or shorter
export const LONG_MIN_IDX = 13; // 8-1 and longer are long shots
// Overround band: a win bet's expected return = 1 / overround, so 0.93 .. 0.95.
export const OVERROUND_MIN = 1 / 0.95;
export const OVERROUND_MAX = 1 / 0.93;
export const BACK = 0.94;       // every other ticket is priced at this share of its true chance
export const MAX_X = 5000;      // no ticket pays more than 5,000x, and no card is dealt that would need to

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
// overround inside the band. The hardest trifecta (the three longest prices, longest
// first) has to be payable under the cap.
export function capFree(horses) {
  const w = horses.map(h => implied(h.num, h.den)), s = w.reduce((a, b) => a + b, 0);
  const [a, b, c] = w.map(x => x / s).sort((x, y) => x - y);
  return (a * b / (1 - a)) * c / (1 - a - b) > BACK / MAX_X;
}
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
  if (!capFree(horses)) return false;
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
    if (s < OVERROUND_MIN || s > OVERROUND_MAX || !capFree(idx.map(i => ({ num: ODDS_MENU[i][0], den: ODDS_MENU[i][1] })))) continue;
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

// ---------------- bet types (mirror 20261210170600_casino_fix_racing.sql) ----------------
// pick = horses needed (min..max). ordered = the tap order is the finish order.
export const BET_TYPES = [
  { key: 'win', label: 'Win', min: 1, max: 1, help: 'Your horse wins.' },
  { key: 'place', label: 'Place', min: 1, max: 1, help: 'Your horse finishes 1st or 2nd.' },
  { key: 'show', label: 'Show', min: 1, max: 1, help: 'Your horse finishes top 3.' },
  { key: 'exacta', label: 'Exacta', min: 2, max: 2, ordered: true, help: 'Pick 1st and 2nd in order.' },
  { key: 'exacta_box', label: 'Exacta box', min: 2, max: 6, box: true, help: 'Any order for the top 2. Every combo costs one unit.' },
  { key: 'trifecta', label: 'Trifecta', min: 3, max: 3, ordered: true, help: 'Pick 1st, 2nd and 3rd in order.' },
  { key: 'trifecta_box', label: 'Trifecta box', min: 3, max: 6, box: true, help: 'Any order for the top 3. Every combo costs one unit.' },
  { key: 'quinella', label: 'Quinella', min: 2, max: 2, help: 'Pick the top 2 in either order.' },
];
export const betType = key => BET_TYPES.find(b => b.key === key);

// Price of 0.94 / chance in hundredths: floor 105 (1.05x), cap 500000 (5,000x).
export const priceOf = p => Math.min(500000, Math.max(105, Math.floor(94 / p)));

// Every price on a card, same loops and float math as casino_race_odds().
export function oddsTable(horses) {
  const w = [0, 0, 0, 0, 0, 0], p = [0, 0, 0, 0, 0, 0], pl = [0, 0, 0, 0, 0, 0], sh = [0, 0, 0, 0, 0, 0];
  const win = {}, place = {}, show = {}, exacta = {}, quinella = {}, trifecta = {};
  for (const h of horses) {
    w[h.n - 1] = h.den / (h.num + h.den);
    win[h.n] = 100 + Math.trunc((100 * h.num) / h.den);
  }
  let s = 0;
  for (let i = 0; i < 6; i++) s += w[i];
  for (let i = 0; i < 6; i++) p[i] = w[i] / s;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    if (j === i) continue;
    const pij = p[i] * p[j] / (1 - p[i]);
    exacta[`${i + 1}-${j + 1}`] = priceOf(pij);
    pl[i] += pij; pl[j] += pij;
    for (let k = 0; k < 6; k++) {
      if (k === i || k === j) continue;
      const pijk = pij * p[k] / (1 - p[i] - p[j]);
      trifecta[`${i + 1}-${j + 1}-${k + 1}`] = priceOf(pijk);
      sh[i] += pijk; sh[j] += pijk; sh[k] += pijk;
    }
  }
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 6; j++) {
    quinella[`${i + 1}-${j + 1}`] = priceOf(p[i] * p[j] / (1 - p[i]) + p[j] * p[i] / (1 - p[j]));
  }
  for (let i = 0; i < 6; i++) { place[i + 1] = priceOf(pl[i]); show[i + 1] = priceOf(sh[i]); }
  return { win, place, show, exacta, quinella, trifecta };
}

// True chance a ticket hits (Plackett-Luce, the model the server draws with).
export function hitChance(horses, type, picks) {
  const s = overround(horses);
  const p = n => implied(horses[n - 1].num, horses[n - 1].den) / s;
  const P2 = (a, b) => p(a) * p(b) / (1 - p(a));
  const P3 = (a, b, c) => P2(a, b) * p(c) / (1 - p(a) - p(b));
  return comboList(type, picks).reduce((sum, c) => {
    if (type === 'win') return sum + p(c[0]);
    const others = [1, 2, 3, 4, 5, 6].filter(n => n !== c[0]);
    if (type === 'place') return sum + p(c[0]) + others.reduce((a, j) => a + P2(j, c[0]), 0);
    if (type === 'show') {
      let t = p(c[0]) + others.reduce((a, j) => a + P2(j, c[0]), 0);
      for (const a of others) for (const b of others) if (a !== b) t += P3(a, b, c[0]);
      return sum + t;
    }
    if (type === 'quinella') return sum + P2(c[0], c[1]) + P2(c[1], c[0]);
    if (c.length === 2) return sum + P2(c[0], c[1]);
    return sum + P3(c[0], c[1], c[2]);
  }, 0);
}

// Normalized picks the way the server stores them (boxes and quinella sorted).
export function normPicks(type, horses) {
  const t = betType(type);
  return t && (t.ordered || t.max === 1) ? horses.slice() : horses.slice().sort((a, b) => a - b);
}

export function validPick(type, horses) {
  const t = betType(type);
  return !!t && Array.isArray(horses) && horses.length >= t.min && horses.length <= t.max
    && new Set(horses).size === horses.length && horses.every(h => Number.isInteger(h) && h >= 1 && h <= 6);
}

export function combos(type, n) {
  if (type === 'exacta_box') return n * (n - 1);
  if (type === 'trifecta_box') return n * (n - 1) * (n - 2);
  return 1;
}

export const betCost = (type, horses, unit) => combos(type, horses.length) * unit;

// Every single ticket a bet covers, as finish-order arrays (or the one horse).
export function comboList(type, horses) {
  if (type === 'exacta_box') {
    const out = [];
    for (const a of horses) for (const b of horses) if (a !== b) out.push([a, b]);
    return out;
  }
  if (type === 'trifecta_box') {
    const out = [];
    for (const a of horses) for (const b of horses) for (const c of horses) if (a !== b && b !== c && a !== c) out.push([a, b, c]);
    return out;
  }
  return [horses.slice()];
}

function priceKey(type, c) {
  if (type === 'win' || type === 'place' || type === 'show') return [type, String(c[0])];
  if (type === 'quinella') return ['quinella', `${Math.min(c[0], c[1])}-${Math.max(c[0], c[1])}`];
  if (c.length === 2) return ['exacta', c.join('-')];
  return ['trifecta', c.join('-')];
}
export const priceFor = (odds, type, c) => { const [t, k] = priceKey(type, c); return odds[t][k]; };
export const ret = (unit, mult) => Math.floor((unit * mult) / 100);
/** What a result really puts in the wallet: the tickets plus the tier / room bonus (Evil's is a cut). */
export const paidOf = r => (r ? Number(r.payout || 0) + Number(r.bonus || 0) : 0);
/** The slip's warning when a ticket costs more than the room takes ('' = fine). */
export function overMax(cost, n, cap) {
  if (!(cost > cap)) return '';
  const f = x => x.toLocaleString('en-US');
  return `Over the ${f(cap)} max${n > 1 ? `: ${f(Math.floor(cap / n))} a combo at most` : ''}.`;
}

// Total returned by one bet (stake included) for a finishing order. 0 = lost.
export function betPayout(bet, order, odds) {
  const h = bet.horses, [o1, o2, o3] = order;
  let c = null;
  switch (bet.type) {
    case 'win': if (h[0] === o1) c = [h[0]]; break;
    case 'place': if (h[0] === o1 || h[0] === o2) c = [h[0]]; break;
    case 'show': if ([o1, o2, o3].includes(h[0])) c = [h[0]]; break;
    case 'exacta': if (h[0] === o1 && h[1] === o2) c = [o1, o2]; break;
    case 'exacta_box': if (h.includes(o1) && h.includes(o2)) c = [o1, o2]; break;
    case 'trifecta': if (h[0] === o1 && h[1] === o2 && h[2] === o3) c = [o1, o2, o3]; break;
    case 'trifecta_box': if (h.includes(o1) && h.includes(o2) && h.includes(o3)) c = [o1, o2, o3]; break;
    case 'quinella': if (new Set([o1, o2, ...h]).size === 2) c = [o1, o2]; break;
  }
  return c ? ret(bet.unit, priceFor(odds, bet.type, c)) : 0;
}

// A ticket while the race is on: what it would pay if they finished in the order they're in right now, and where
// each of its horses is running. Only ever fed the order on the screen.
export function ticketNow(bet, running, odds) {
  return { pays: betPayout(bet, running, odds), at: bet.horses.map(n => [n, running.indexOf(n) + 1]) };
}

// What a winning ticket pays, lowest and highest (a box pays whichever combo hits).
export function payoutRange(type, horses, unit, odds) {
  const pays = comboList(type, horses).map(c => ret(unit, priceFor(odds, type, c)));
  return { min: Math.min(...pays), max: Math.max(...pays) };
}

export function betLabel(bet) {
  const t = betType(bet.type);
  const sep = t && t.ordered ? '-' : ',';
  return `${t ? t.label : bet.type} ${bet.horses.map(n => '#' + n).join(sep)}`;
}

// ---------------- animation plan ----------------
// Each lane i (horse n = i + 1) has a finish time T[i] (seconds). Its track
// position is f(e(u)), u = t / T[i]:
//   e(u): the gate break, speed ramps from 0 over the first ACCEL of the race,
//   f(x) = x + sum a_k sin(k*pi*x)/(k*pi), strictly increasing while sum |a_k| < 1,
//   with f(0) = 0 and f(1) = 1.
// So every horse leaves the gate standing, never runs backwards, crosses the line
// exactly at T[i] and never before. T is sorted by the server's order, so the
// finish matches it. A minute long (Charlie, 2026-12-10), with lead changes.
export const TRACK_M = 1200;
export const RACE_SECS = 64;    // the server's 'racing' phase
export const PLAN_SECS = 60;    // the animation inside it
const LENGTH_M = 2.5;
const ACCEL = 0.07;
const TIRE = 0.075;   // real races are run fast early and slow late: the whole field alike, so nobody's place or finish time moves
const AMP = [0.012, 0.022, 0.020, 0.018, 0.013, 0.010]; // the noise in a trip; with a style on top the sum stays well under 1
// How a horse likes to run, as the first shape coefficient: ahead of even pace in the middle of the race (speed),
// or behind it with a run at the end (a closer). About 4 lengths up to 6 lengths back at the half.
export const STYLES = { speed: 0.020, stalker: 0.004, mid: -0.010, closer: -0.022 };
const TRIPS = ['speed', 'speed', 'stalker', 'stalker', 'mid', 'closer'];
// How far the winner wins by, in lengths, about as often as on a real dirt track: [this share of races, up to]. Drawn once, before
// the trips, from the race's own seed: it can't know the bets, and nothing below makes a race closer than it was drawn.
export const MARGINS = [[0.08, 0.05, 0.28], [0.09, 0.3, 0.58], [0.19, 0.6, 1], [0.24, 1, 2], [0.17, 2, 3], [0.15, 3, 5], [0.08, 5, 7.5]];
// ... who he is, and how often the lead changes hands. The early leader wins about one in three.
const WINS = [[0.36, 'speed'], [0.34, 'stalker'], [0.14, 'mid'], [0.16, 'closer']], CHANGES = [[0.15, 0], [0.3, 1], [0.3, 2], [0.15, 3], [0.07, 4], [0.03, 5]];
const drawn = (rng, table) => { let r = rng(); for (const row of table) if ((r -= row[0]) < 0) return row; return table[table.length - 1]; };

function ease(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const raw = u < ACCEL ? (u * u) / (2 * ACCEL) : u - ACCEL / 2, x = raw / (1 - ACCEL / 2);
  return x + TIRE * x * (1 - x);
}

export function racePlan(order, { rng = Math.random, duration = PLAN_SECS } = {}) {
  if (!validOrder(order)) throw new Error('bad order');
  const T = new Array(6), t0 = duration * (0.915 + rng() * 0.02), pace = TRACK_M / t0 * (1 - TIRE) / (1 - ACCEL / 2);   // m/s at the wire
  const [, lo, hi] = drawn(rng, MARGINS), margin = lo + rng() * (hi - lo);
  T[order[0] - 1] = t0;
  const gaps = [margin * LENGTH_M / pace];
  for (let i = 2; i < 6; i++) gaps.push(rng() < 0.25 ? 0.03 + rng() * 0.05 : 0.07 + rng() * 0.3); // a neck .. a few lengths
  const span = gaps.slice(1).reduce((a, b) => a + b, 0), room = duration * 0.985 - t0 - gaps[0], sc = Math.min(1, room / span);
  let acc = t0;
  for (let i = 1; i < 6; i++) { acc += gaps[i - 1] * (i > 1 ? sc : 1); T[order[i] - 1] = acc; }
  const winStyle = drawn(rng, WINS)[1], goal = drawn(rng, CHANGES)[1];
  const photo = margin < 0.6, hold = photo ? 1.4 : 0;   // a nose or a head: they ask for the picture
  // Sixty ways they could have got there; the one that unfolds like a race is run. Only the trips differ, never the finish.
  let best = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    const style = shuffled(rng, TRIPS), w = order[0] - 1, j = style.indexOf(winStyle);
    [style[w], style[j]] = [style[j], style[w]];
    const shape = style.map(k => AMP.map((a, j) => (rng() * 2 - 1) * a + (j ? 0 : STYLES[k])));
    const plan = { order: order.slice(), T: T.slice(), shape, style, duration, margin, end: Math.max(...T) + 1.6, photo, hold };
    plan.total = plan.end + hold;
    const changes = leadChanges(plan);
    // a field, not a parade: nobody clear early, nobody lost by the half, the winner within reach of what he wins by
    const gap = (t, n) => { const p = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, t) * TRACK_M).sort((a, b) => b - a); return p[0] - p[n]; };
    const loose = Math.max(0, gap(t0 * 0.12, 5) - 9) + Math.max(0, gap(t0 * 0.5, 1) - 5) + Math.max(0, gap(t0 * 0.5, 5) - 26) + Math.max(0, gap(t0 * 0.86, 3) - 9 - margin);
    const score = -Math.abs(changes - goal) - loose * 0.8;
    if (!best || score > best.score) best = { plan, score };
    if (changes === goal && loose < 0.5) break;
  }
  return best.plan;
}

// The last strides in slow motion, for the picture only: the finish times and the order don't move.
export function slowFinish(plan) {
  const t0 = plan.T[plan.order[0] - 1], k = 0.42;
  plan.slow = { from: t0 - 1.1, to: t0 + (plan.hold ? 0 : 0.3), k };
  plan.total += (plan.slow.to - plan.slow.from) * (1 / k - 1);
  return plan;
}
// Race clock for a wall-clock t: slow motion into the wire, and a photo finish freezes on the line for plan.hold s.
export function raceTime(plan, t) {
  const t0 = plan.T[plan.order[0] - 1], S = plan.slow;
  if (S && t > S.from) { const d = (S.to - S.from) / S.k; t = t < S.from + d ? S.from + (t - S.from) * S.k : t - d + (S.to - S.from); }
  if (!plan.hold || t <= t0) return t;
  return t < t0 + plan.hold ? t0 : t - plan.hold;
}
// ... and back: when, on the wall clock, the race clock reads t.
export function wallTime(plan, t) {
  const t0 = plan.T[plan.order[0] - 1], S = plan.slow, w = plan.hold && t > t0 ? t + plan.hold : t;
  if (!S || t <= S.from) return w;
  return t < S.to ? S.from + (t - S.from) / S.k : w + (S.to - S.from) * (1 / S.k - 1);
}

// Fraction of the track covered by lane i at t seconds. Past the line it eases on.
export function pos(plan, i, t) {
  if (t <= 0) return 0;
  const Ti = plan.T[i];
  if (t >= Ti) return 1 + ((t - Ti) / Ti) * 0.6;
  const x = ease(t / Ti), a = plan.shape[i];
  let s = x;
  for (let k = 0; k < a.length; k++) s += (a[k] * Math.sin((k + 1) * Math.PI * x)) / ((k + 1) * Math.PI);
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

export function leadChanges(plan) {
  const t0 = plan.T[plan.order[0] - 1];
  let prev = 0, n = 0;
  for (let s = 0; s <= 120; s++) {
    const t = t0 * (0.1 + (0.89 * s) / 120);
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
  const v = Math.round(l * 2) / 2;
  return `${v} length${v === 1 ? '' : 's'}`;
}

// Track-side calls (time-stamped) for the minute-long race: the break, the early leader, the quarter, half and far turn,
// lead changes and movers, the stretch, the finish. Deterministic from (plan, rng). Everything he says is read off the race at that
// second; lane(n, t) = [horses inside him, horses outside him] among those near him (downsTrack.js), for who is on the rail.
export function raceCalls(plan, horses, rng = Math.random, lane = null) {
  const name = n => `#${n} ${horses[n - 1].name}`;
  const pick = a => a[Math.floor(rng() * a.length)];
  const LEAD = ['{h} takes the lead!', '{h} grabs the front!', '{h} goes to the front, and the cheap seats lose it!', '{h} sticks a head in front!'];
  const MOVE = ['{h} making a move!', 'Here comes {h}!', '{h} is rolling now!', '{h} wakes up and starts picking them off!'];
  const LATE = ['{h} is flying late!', 'And here comes {h} with a run!'];
  const FADE = ['{h} is backing up like a bad pick sheet.', '{h} has nothing left.', '{h} is cooked.'];
  const t0 = plan.T[plan.order[0] - 1], fav = favoriteOf(horses);
  const apart = (a, b, t) => Math.max(0, pos(plan, a - 1, t) - pos(plan, b - 1, t)) * TRACK_M / LENGTH_M;   // lengths
  const lens = (a, b, t) => lengthsText(apart(a, b, t) * LENGTH_M / TRACK_M);
  const moves = (n, t, late) => { const [i, o] = lane ? lane(n, t) : [1, 1]; return (late ? LATE : MOVE).concat(!lane ? [] : i >= 2 && !o ? [late ? '{h} swings wide and lets it go!' : '{h} making a move on the outside!'] : i && o ? ['{h} splits horses!'] : !i && o ? ['{h} finds a gap along the rail!'] : []); };
  const ev = [{ t: 0.2, text: "And they're off!", say: ['off'] }];
  const marks = [
    [0.08, t => { const s = standings(plan, t); return apart(s[0], s[1], t) < 0.3 ? `${name(s[0])} and ${name(s[1])} break together and go for the lead.` : `${name(s[0])} breaks sharp and takes the early lead.`; }],
    [0.25, t => { const s = standings(plan, t); return `At the quarter pole it's ${name(s[0])} by ${lens(s[0], s[1], t)}, ${name(s[1])} second.`; }],
    [0.36, t => { const s = standings(plan, t), last = s[5], d = apart(s[0], last, t); return `Into the far turn, ${name(s[0])} in front. ${d > 5 ? `${name(last)} is way back there, ${Math.round(d)} lengths off it.` : `They're all within ${Math.max(2, Math.ceil(d))} lengths.`}`; }],
    [0.5, t => { const s = standings(plan, t), f = s.indexOf(fav); return `Halfway: ${name(s[0])}, then ${name(s[1])}, then ${name(s[2])}. ${f > 2 ? `The favorite, ${name(fav)}, has work to do.` : `${name(s[5])} trails.`}`; }],
    [0.58, t => { const s = standings(plan, t), d = apart(s[0], s[1], t); return d < 1 ? `${name(s[1])} is right on the leader's flank.` : `${name(s[0])} has ${lens(s[0], s[1], t)} on them.`; }],
    [0.655, () => 'Around the turn, and the whips are coming out.'],
    [0.725, () => 'Down the stretch they come!'],
    [0.9, t => { const s = standings(plan, t), d = apart(s[0], s[1], t); return d < 0.35 && apart(s[0], s[2], t) < 1 ? `${name(s[0])}, ${name(s[1])}, ${name(s[2])}, heads apart!` : d < 1 ? `${name(s[0])} and ${name(s[1])} in a battle to the wire!` : d < 2.5 ? `${name(s[0])} in front by ${lens(s[0], s[1], t)}, and ${name(s[1])} has to hurry!` : `${name(s[0])} is all alone, ${lens(s[0], s[1], t)} clear!`; }],
  ];
  // out loud he works from the running order himself (raceSound.js, nextCall); only the break and the finish are timed here
  for (const [f, fn] of marks) ev.push({ t: t0 * f, text: fn(t0 * f), mark: true });
  // lead changes and big moves between the fixed calls, at least 2.5 s apart
  let prevLead = standings(plan, t0 * 0.08)[0], prevRank = standings(plan, t0 * 0.08), lastT = t0 * 0.08;
  const step = t0 / 120;
  for (let t = t0 * 0.1; t < t0 * 0.97; t += step) {
    const st = standings(plan, t);
    const near = ev.some(e => Math.abs(e.t - t) < 2.5);
    if (st[0] !== prevLead && t - lastT > 2.5 && !near) {
      ev.push({ t, text: pick(LEAD).replace('{h}', name(st[0])) }); lastT = t;
    } else if (t - lastT > 4 && !near) {
      const mover = st.slice(0, 4).find(n => prevRank.indexOf(n) - st.indexOf(n) >= 2);
      const fader = st.slice(3).find(n => st.indexOf(n) - prevRank.indexOf(n) >= 3);
      if (mover) { ev.push({ t, text: pick(moves(mover, t, t > t0 * 0.74)).replace('{h}', name(mover)) }); lastT = t; prevRank = st; }
      else if (fader) { ev.push({ t, text: pick(FADE).replace('{h}', name(fader)) }); lastT = t; prevRank = st; }
    }
    prevLead = st[0];
    if (t - lastT > 4) prevRank = st;
  }
  const [w, sec] = plan.order, by = lengthsText(1 - pos(plan, sec - 1, t0)), h = horses[w - 1];
  const kind = w === fav ? 'chalk' : h.num / h.den >= 8 ? 'upset' : '';
  if (plan.photo) {
    ev.push({ t: t0, text: `PHOTO FINISH between #${w} and #${sec}!`, say: ['camera'] });
    ev.push({ t: t0 + 1.1, text: `The camera says ${name(w)} by ${by}!`, say: ['photo', w], then: [marginCue(plan), kind] });
  } else {
    ev.push({ t: t0, text: `${name(w)} wins it by ${by}!`, say: ['win', w], then: [marginCue(plan), kind] });
  }
  return ev.sort((a, b) => a.t - b.t).map(({ t, text, say, then }) => (then ? { t, text, say, then: then.filter(Boolean) } : { t, text, say }));
}

// The caller's clip for the margin (raceVoice.js), '' when no clip says exactly that.
export function marginCue(plan) {
  const by = lengthsText(1 - pos(plan, plan.order[1] - 1, plan.T[plan.order[0] - 1]));
  return { 'a nose': 'm0', 'a head': 'm1', 'a neck': 'm2', '1 length': 'm3', '2 lengths': 'm4', '3 lengths': 'm5', '4 lengths': 'm6' }[by] || (parseFloat(by) >= 5 ? 'm7' : '');
}

export function ordinal(n) {
  return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
}
