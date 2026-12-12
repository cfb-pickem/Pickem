// js/casino/crapsLogic.js: craps rules and payouts, pure.
//
// Mirrors casino_craps_* in supabase/migrations/20261212160400_casino_craps.sql
// (shared vectors in tools/casino/sql/craps.test.sql run through both). The
// server rolls the dice and pays; this file validates bets for the page and
// lets the tests replay any sequence of rolls.
//
// Table state: {point: null | 4..10, bets: [{k, n, a, o}]}
//   k: pass | dont | come | dcome | place | field | hard | any7 | anycraps | yo | aces | boxcars | acedeuce
//   n: the come point (come / dcome once they travel), the number (place / hard)
//   a: the flat amount, o: odds behind it (pass / dont / come / dcome with a point)
// House rules (standard): odds 3-4-5x behind pass / come, lay up to 6x behind
// don't; place bets, hardways and come odds are OFF on the come-out roll;
// place and hardway wins stay up; everything that pays is exact (amounts must
// be multiples that pay whole Picky Bucks: see MULTIPLE).

export const POINTS = [4, 5, 6, 8, 9, 10];
export const ODDS_MAX = { 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3 };   // x the flat bet (pass / come)
export const LAY_MAX = 6;                                             // x the flat bet (dont / dcome)
// pays as [win, per] : a win of amount * win / per
export const TRUE_ODDS = { 4: [2, 1], 5: [3, 2], 6: [6, 5], 8: [6, 5], 9: [3, 2], 10: [2, 1] };
export const LAY_ODDS = { 4: [1, 2], 5: [2, 3], 6: [5, 6], 8: [5, 6], 9: [2, 3], 10: [1, 2] };
export const PLACE = { 4: [9, 5], 5: [7, 5], 6: [7, 6], 8: [7, 6], 9: [7, 5], 10: [9, 5] };
export const HARD = { 4: [7, 1], 6: [9, 1], 8: [9, 1], 10: [7, 1] };
export const PROPS = {
  any7: { name: 'Any Seven', pays: 4, hits: s => s === 7 },
  anycraps: { name: 'Any Craps', pays: 7, hits: s => s === 2 || s === 3 || s === 12 },
  yo: { name: 'Yo (11)', pays: 15, hits: s => s === 11 },
  aces: { name: 'Aces (2)', pays: 30, hits: s => s === 2 },
  boxcars: { name: 'Boxcars (12)', pays: 30, hits: s => s === 12 },
  acedeuce: { name: 'Ace-Deuce (3)', pays: 15, hits: s => s === 3 },
};
export const NAMES = {
  pass: 'Pass Line', dont: "Don't Pass", come: 'Come', dcome: "Don't Come", place: 'Place', field: 'Field',
  hard: 'Hard', ...Object.fromEntries(Object.entries(PROPS).map(([k, v]) => [k, v.name])),
};
export const MAX_BETS = 30;

// The amount must divide evenly so the win is whole.
export const multipleFor = (table, n) => (table[n] ? table[n][1] : 1);

const win = (amt, [w, per]) => (amt * w) / per;

function err(m) { throw new Error(m); }

export function newTable() { return { point: null, bets: [] }; }

const sameSpot = (b, k, n) => b.k === k && (b.n ?? null) === (n ?? null);

/**
 * Add one wager to the table (validated). w: {kind, num?, amount}. kind 'odds'
 * adds odds behind {target: 'pass'|'dont'|'come'|'dcome', num?}. Returns the
 * new table (does not touch money: the server debits the total).
 */
export function addBet(t, w) {
  if (!w || typeof w !== 'object' || Array.isArray(w)
      || Object.keys(w).some(x => !['kind', 'amount', 'num', 'target'].includes(x))) err('unknown bet');
  const amt = w.amount;
  if (!Number.isInteger(amt) || amt < 1) err('bet amounts are whole Picky Bucks');
  const bets = t.bets.map(b => ({ ...b }));
  const k = w.kind;
  const n = w.num == null ? null : Number(w.num);
  if (k === 'pass' || k === 'dont') {
    if (t.point != null) err('line bets go down on the come-out roll');
    const ex = bets.find(b => b.k === k);
    if (ex) ex.a += amt; else bets.push({ k, n: null, a: amt, o: 0 });
  } else if (k === 'come' || k === 'dcome') {
    if (t.point == null) err('come bets need a point');
    const ex = bets.find(b => b.k === k && b.n == null);
    if (ex) ex.a += amt; else bets.push({ k, n: null, a: amt, o: 0 });
  } else if (k === 'place') {
    if (!POINTS.includes(n)) err('place the 4, 5, 6, 8, 9 or 10');
    if (amt % multipleFor(PLACE, n)) err(`place the ${n} in multiples of ${multipleFor(PLACE, n)}`);
    const ex = bets.find(b => sameSpot(b, 'place', n));
    if (ex) ex.a += amt; else bets.push({ k, n, a: amt, o: 0 });
  } else if (k === 'hard') {
    if (!HARD[n]) err('hardways are 4, 6, 8 and 10');
    const ex = bets.find(b => sameSpot(b, 'hard', n));
    if (ex) ex.a += amt; else bets.push({ k, n, a: amt, o: 0 });
  } else if (k === 'field' || PROPS[k]) {
    const ex = bets.find(b => b.k === k);
    if (ex) ex.a += amt; else bets.push({ k, n: null, a: amt, o: 0 });
  } else if (k === 'odds') {
    const tg = w.target;
    let b;
    if (tg === 'pass' || tg === 'dont') {
      if (t.point == null) err('odds go behind the line once there is a point');
      b = bets.find(x => x.k === tg);
    } else if (tg === 'come' || tg === 'dcome') {
      b = bets.find(x => x.k === tg && x.n === n && n != null);
    } else err('odds behind what?');
    if (!b) err('no bet to put odds behind');
    const pt = tg === 'pass' || tg === 'dont' ? t.point : b.n;
    const lay = tg === 'dont' || tg === 'dcome';
    const max = lay ? LAY_MAX * b.a : ODDS_MAX[pt] * b.a;
    if (b.o + amt > max) err(`odds max is ${max}`);
    const m = multipleFor(lay ? LAY_ODDS : TRUE_ODDS, pt);
    if ((b.o + amt) % m) err(`odds on the ${pt} go in multiples of ${m}`);
    b.o += amt;
  } else err('unknown bet');
  if (bets.length > MAX_BETS) err('too many bets');
  return { point: t.point, bets };
}

/** Take a bet down (place, hardway, or odds). Returns {table, refund}. */
export function takeDown(t, kind, num) {
  const n = num == null ? null : Number(num);
  const bets = t.bets.map(b => ({ ...b }));
  if (kind === 'place' || kind === 'hard') {
    const i = bets.findIndex(b => sameSpot(b, kind, n));
    if (i < 0) err('nothing there');
    const [b] = bets.splice(i, 1);
    return { table: { point: t.point, bets }, refund: b.a };
  }
  if (kind === 'pass_odds' || kind === 'dont_odds') {
    const b = bets.find(x => x.k === (kind === 'pass_odds' ? 'pass' : 'dont'));
    if (!b || !b.o) err('no odds there');
    const r = b.o; b.o = 0;
    return { table: { point: t.point, bets }, refund: r };
  }
  if (kind === 'come_odds' || kind === 'dcome_odds') {
    const b = bets.find(x => x.k === (kind === 'come_odds' ? 'come' : 'dcome') && x.n === n);
    if (!b || !b.o) err('no odds there');
    const r = b.o; b.o = 0;
    return { table: { point: t.point, bets }, refund: r };
  }
  err('only place bets, hardways and odds come down');
}

/**
 * Roll the dice on a table. Returns {table, results, stake, ret}:
 *   results: [{k, n, result: 'win'|'lose'|'push', stake, ret}] for every bet
 *   that resolved (stake = chips that left the felt, ret = chips paid back).
 *   A place / hardway win keeps its stake on the felt: stake 0, ret = the win.
 */
export function roll(t, d1, d2) {
  if (![d1, d2].every(d => Number.isInteger(d) && d >= 1 && d <= 6)) err('bad dice');
  const s = d1 + d2;
  const hard = d1 === d2;
  const comeout = t.point == null;
  const keep = [];
  const results = [];
  const out = (b, result, stake, ret) => results.push({ k: b.k, n: b.n ?? null, result, stake, ret });

  for (const b0 of t.bets) {
    const b = { ...b0 };
    switch (b.k) {
      case 'pass':
        if (comeout) {
          if (s === 7 || s === 11) { out(b, 'win', b.a, 2 * b.a); continue; }
          if (s === 2 || s === 3 || s === 12) { out(b, 'lose', b.a, 0); continue; }
          keep.push(b); continue;
        }
        if (s === t.point) { out(b, 'win', b.a + b.o, 2 * b.a + b.o + win(b.o, TRUE_ODDS[t.point])); continue; }
        if (s === 7) { out(b, 'lose', b.a + b.o, 0); continue; }
        keep.push(b); continue;
      case 'dont':
        if (comeout) {
          if (s === 2 || s === 3) { out(b, 'win', b.a, 2 * b.a); continue; }
          if (s === 12) { keep.push(b); continue; }   // bar 12: a push, the bet stays
          if (s === 7 || s === 11) { out(b, 'lose', b.a, 0); continue; }
          keep.push(b); continue;
        }
        if (s === 7) { out(b, 'win', b.a + b.o, 2 * b.a + b.o + win(b.o, LAY_ODDS[t.point])); continue; }
        if (s === t.point) { out(b, 'lose', b.a + b.o, 0); continue; }
        keep.push(b); continue;
      case 'come':
        if (b.n == null) {
          if (s === 7 || s === 11) { out(b, 'win', b.a, 2 * b.a); continue; }
          if (s === 2 || s === 3 || s === 12) { out(b, 'lose', b.a, 0); continue; }
          keep.push({ ...b, n: s }); continue;
        }
        if (s === b.n) {
          // come odds are off on the come-out: flat wins, odds come back
          if (comeout) { out(b, 'win', b.a + b.o, 2 * b.a + b.o); continue; }
          out(b, 'win', b.a + b.o, 2 * b.a + b.o + win(b.o, TRUE_ODDS[b.n])); continue;
        }
        if (s === 7) {
          if (comeout) { out(b, 'lose', b.a + b.o, b.o); continue; }
          out(b, 'lose', b.a + b.o, 0); continue;
        }
        keep.push(b); continue;
      case 'dcome':
        if (b.n == null) {
          if (s === 2 || s === 3) { out(b, 'win', b.a, 2 * b.a); continue; }
          if (s === 12) { keep.push(b); continue; }
          if (s === 7 || s === 11) { out(b, 'lose', b.a, 0); continue; }
          keep.push({ ...b, n: s }); continue;
        }
        if (s === 7) { out(b, 'win', b.a + b.o, 2 * b.a + b.o + win(b.o, LAY_ODDS[b.n])); continue; }
        if (s === b.n) { out(b, 'lose', b.a + b.o, 0); continue; }
        keep.push(b); continue;
      case 'place':
        if (comeout) { keep.push(b); continue; }
        if (s === b.n) { out(b, 'win', 0, win(b.a, PLACE[b.n])); keep.push(b); continue; }
        if (s === 7) { out(b, 'lose', b.a, 0); continue; }
        keep.push(b); continue;
      case 'hard':
        if (comeout) { keep.push(b); continue; }
        if (s === b.n && hard) { out(b, 'win', 0, win(b.a, HARD[b.n])); keep.push(b); continue; }
        if (s === b.n || s === 7) { out(b, 'lose', b.a, 0); continue; }
        keep.push(b); continue;
      case 'field':
        if (s === 2) out(b, 'win', b.a, 3 * b.a);
        else if (s === 12) out(b, 'win', b.a, 4 * b.a);
        else if ([3, 4, 9, 10, 11].includes(s)) out(b, 'win', b.a, 2 * b.a);
        else out(b, 'lose', b.a, 0);
        continue;
      default: {
        const p = PROPS[b.k];
        if (!p) err('unknown bet on the table');
        if (p.hits(s)) out(b, 'win', b.a, b.a * (p.pays + 1)); else out(b, 'lose', b.a, 0);
        continue;
      }
    }
  }
  let point = t.point;
  if (comeout) { if (POINTS.includes(s)) point = s; } else if (s === 7 || s === t.point) point = null;
  const stake = results.reduce((a, r) => a + r.stake, 0);
  const ret = results.reduce((a, r) => a + r.ret, 0);
  return { table: { point, bets: keep }, results, stake, ret, sum: s, dice: [d1, d2] };
}

/** Chips on the felt. */
export const riding = t => t.bets.reduce((a, b) => a + b.a + b.o, 0);
