// node --test tools/casino/racing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ODDS_MENU, NAMES, SILKS, OVERROUND_MIN, OVERROUND_MAX, payout, winProbs, expectedReturns,
  overround, makeCard, validCard, drawOrder, favoriteOf, racePlan, pos, standings, mulberry32,
  oddsText, raceCalls, validOrder,
} from '../../js/casino/racingLogic.js';

const sql = readFileSync(new URL('../../supabase/migrations/20261210150400_casino_racing.sql', import.meta.url), 'utf8');

// Shared with sql/racing.test.sql: [bet, num, den, total returned].
export const PAYOUT_VECTORS = [
  [100, 1, 1, 200], [100, 3, 2, 250], [100, 2, 1, 300], [100, 5, 2, 350], [100, 3, 1, 400],
  [100, 4, 1, 500], [100, 5, 1, 600], [100, 8, 1, 900], [100, 10, 1, 1100], [100, 15, 1, 1600],
  [100, 20, 1, 2100],
  [25, 3, 2, 62], [25, 5, 2, 87], [1, 3, 2, 2], [1, 5, 2, 3], [7, 3, 2, 17], [33, 5, 2, 115],
  [1, 1, 1, 2], [1000000, 20, 1, 21000000], [999999, 3, 2, 2499997],
];

test('race payouts, every odds in the menu, flooring', () => {
  for (const [bet, num, den, want] of PAYOUT_VECTORS) {
    assert.equal(payout(bet, num, den), want, `${bet} at ${num}-${den}`);
  }
  // every menu entry is covered by the vectors
  for (const [n, d] of ODDS_MENU) assert.ok(PAYOUT_VECTORS.some(v => v[1] === n && v[2] === d), `${n}-${d} covered`);
  assert.equal(oddsText(5, 2), '5-2');
});

test('odds menu, names and silks match the SQL migration', () => {
  const num = sql.match(/m_num int\[\] := array\[([^\]]+)\]/)[1].split(',').map(Number);
  const den = sql.match(/m_den int\[\] := array\[([^\]]+)\]/)[1].split(',').map(Number);
  assert.deepEqual(num.map((n, i) => [n, den[i]]), ODDS_MENU);
  const block = (marker) => {
    const s = sql.slice(sql.indexOf(marker));
    const body = s.slice(s.indexOf('array['), s.indexOf('];'));
    return [...body.matchAll(/'((?:[^']|'')*)'/g)].map(m => m[1].replace(/''/g, "'"));
  };
  assert.deepEqual(block('-- NAMES'), NAMES);
  assert.deepEqual(block('-- SILKS'), SILKS);
  assert.equal(new Set(NAMES).size, 20);
  assert.ok(NAMES.every(n => !/[—]/.test(n)));
});

test('win probabilities normalize; expected return 0.80..0.95 for every horse', () => {
  const rng = mulberry32(42);
  let lo = 1, hi = 0;
  for (let k = 0; k < 5000; k++) {
    const card = makeCard(rng);
    const p = winProbs(card);
    assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    // shorter odds = higher true chance
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      if (card[i].num / card[i].den < card[j].num / card[j].den) assert.ok(p[i] > p[j]);
    }
    for (const er of expectedReturns(card, 100)) {
      assert.ok(er >= 0.80 && er <= 0.95, `ER ${er}`);
      lo = Math.min(lo, er); hi = Math.max(hi, er);
    }
    // unfloored ER = 1/overround for every horse
    const s = overround(card);
    card.forEach((h, i) => assert.ok(Math.abs(p[i] * (h.num + h.den) / h.den - 1 / s) < 1e-12));
  }
  assert.ok(lo >= 0.85 - 1e-9 && hi <= 0.90 + 1e-9, `band ${lo}..${hi}`);
});

test('card generation constraints', () => {
  const rng = mulberry32(7);
  const favs = new Set(), longs = new Set();
  for (let k = 0; k < 5000; k++) {
    const card = makeCard(rng);
    assert.ok(validCard(card), JSON.stringify(card));
    assert.equal(card.length, 6);
    const s = overround(card);
    assert.ok(s >= OVERROUND_MIN - 1e-9 && s <= OVERROUND_MAX + 1e-9);
    const fav = card[favoriteOf(card) - 1];
    favs.add(oddsText(fav.num, fav.den));
    card.filter(h => h.num / h.den >= 8).forEach(h => longs.add(oddsText(h.num, h.den)));
    assert.ok(card.every(h => NAMES.includes(h.name) && SILKS.includes(h.color)));
  }
  assert.deepEqual([...favs].sort(), ['1-1', '2-1', '3-2']);
  assert.deepEqual([...longs].sort(), ['10-1', '15-1', '20-1', '8-1']);
  // validCard rejects broken cards
  const good = makeCard(mulberry32(1));
  const twoFavs = good.map(h => ({ ...h, num: 1, den: 1 }));
  assert.equal(validCard(twoFavs), false);
  assert.equal(validCard(good.slice(0, 5)), false);
});

test('drawOrder: a permutation, favorite wins near its true chance', () => {
  const rng = mulberry32(99);
  const card = makeCard(rng);
  const p = winProbs(card);
  const wins = [0, 0, 0, 0, 0, 0], N = 40000;
  for (let k = 0; k < N; k++) {
    const o = drawOrder(card, rng);
    assert.ok(validOrder(o));
    wins[o[0] - 1]++;
  }
  card.forEach((h, i) => {
    const sd = Math.sqrt(p[i] * (1 - p[i]) / N);
    assert.ok(Math.abs(wins[i] / N - p[i]) < 5 * sd, `horse ${h.n}: ${wins[i] / N} vs ${p[i]}`);
  });
});

test('animation plan lands exactly on the given order', () => {
  const rng = mulberry32(2026);
  let withChanges = 0;
  for (let k = 0; k < 400; k++) {
    const order = drawOrder(makeCard(rng), rng);
    const duration = k % 2 ? 7.5 : 2.4;
    const plan = racePlan(order, { rng, duration });
    // finish times strictly increase along the order; all within the race
    for (let i = 1; i < 6; i++) assert.ok(plan.T[order[i] - 1] > plan.T[order[i - 1] - 1]);
    assert.ok(plan.end <= duration + 0.36 && plan.end > plan.T[order[5] - 1]);
    // each horse is exactly at the line at its finish time and short of it before
    for (let i = 0; i < 6; i++) {
      assert.ok(Math.abs(pos(plan, i, plan.T[i]) - 1) < 1e-9);
      let prev = -1;
      for (let s = 0; s <= 200; s++) {
        const t = (plan.T[i] * s) / 200, p = pos(plan, i, t);
        assert.ok(p > prev || s === 0, 'monotone');
        if (s < 200) assert.ok(p < 1, 'not over the line early');
        prev = p;
      }
    }
    // winner crosses first: at the winner's time nobody else has reached the line
    const t0 = plan.T[order[0] - 1];
    for (let n = 1; n <= 6; n++) if (n !== order[0]) assert.ok(pos(plan, n - 1, t0) < 1);
    assert.deepEqual(standings(plan, plan.end), order, 'final standings = order');
    assert.equal(standings(plan, t0 + 1e-9)[0], order[0]);
    // calls name the right winner
    const card = [1, 2, 3, 4, 5, 6].map(n => ({ n, name: `H${n}` }));
    const calls = raceCalls(plan, card, rng);
    assert.match(calls.at(-1).text, new RegExp(`#${order[0]} H${order[0]}`));
    // count lead changes in the run (jostling)
    let lead = 0, ch = 0;
    for (let s = 0; s <= 60; s++) {
      const L = standings(plan, t0 * (0.12 + 0.86 * s / 60))[0];
      if (lead && L !== lead) ch++;
      lead = L;
    }
    if (ch >= 2) withChanges++;
  }
  assert.ok(withChanges > 300, `lead changes in ${withChanges}/400`);
  assert.throws(() => racePlan([1, 2, 3, 4, 5, 5]));
});

test('same order + seed = identical race on every client', () => {
  const order = [4, 1, 6, 2, 5, 3], seed = 2131160516;
  const a = racePlan(order, { rng: mulberry32(seed) });
  const b = racePlan(order, { rng: mulberry32(seed) });
  assert.deepEqual(a, b);
  for (let t = 0; t <= a.end; t += 0.25) assert.deepEqual(standings(a, t), standings(b, t));
  const horses = [1, 2, 3, 4, 5, 6].map(n => ({ n, name: `H${n}` }));
  assert.deepEqual(raceCalls(a, horses, mulberry32(seed ^ 0x5bd1e995)), raceCalls(b, horses, mulberry32(seed ^ 0x5bd1e995)));
  const c = racePlan(order, { rng: mulberry32(seed + 1) });
  assert.notDeepEqual(a.shape, c.shape);
  assert.deepEqual(standings(c, c.end), order);
});
