// node --test tools/casino/racing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ODDS_MENU, NAMES, SILKS, OVERROUND_MIN, OVERROUND_MAX, payout, winProbs, expectedReturns,
  overround, makeCard, validCard, drawOrder, favoriteOf, racePlan, pos, standings, mulberry32,
  oddsText, raceCalls, validOrder, raceTime, leadChanges, PLAN_SECS, RACE_SECS, TRACK_M,
  BET_TYPES, oddsTable, hitChance, validPick, normPicks, combos, betCost, comboList, betPayout, payoutRange, priceOf, paidOf, overMax,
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

test('animation plan: a minute long, lands exactly on the given order, with lead changes', () => {
  const rng = mulberry32(2026);
  let lateWins = 0, photos = 0;
  const changes = [];
  for (let k = 0; k < 300; k++) {
    const order = drawOrder(makeCard(rng), rng);
    const plan = racePlan(order, { rng });
    assert.equal(plan.duration, PLAN_SECS);
    // finish times strictly increase along the order; the winner lands near 55-57 s
    for (let i = 1; i < 6; i++) assert.ok(plan.T[order[i] - 1] > plan.T[order[i - 1] - 1]);
    const t0 = plan.T[order[0] - 1];
    assert.ok(t0 > 54 && t0 < 57, `winner at ${t0}`);
    // the whole show (incl. a photo-finish freeze) fits inside the server's racing phase
    assert.ok(plan.total <= RACE_SECS - 2 && plan.end > plan.T[order[5] - 1], `total ${plan.total}`);
    // each horse leaves the gate standing, never runs backwards, is exactly at the line at its time
    for (let i = 0; i < 6; i++) {
      assert.ok(Math.abs(pos(plan, i, plan.T[i]) - 1) < 1e-9);
      assert.ok(pos(plan, i, 0.05) < 0.0005, 'gate break: slow first step');
      let prev = -1;
      for (let s = 0; s <= 400; s++) {
        const t = (plan.T[i] * s) / 400, p = pos(plan, i, t);
        assert.ok(p > prev || s === 0, 'monotone');
        if (s < 400) assert.ok(p < 1, 'not over the line early');
        prev = p;
      }
    }
    for (let n = 1; n <= 6; n++) if (n !== order[0]) assert.ok(pos(plan, n - 1, t0) < 1);
    assert.deepEqual(standings(plan, plan.end), order, 'final standings = order');
    assert.equal(standings(plan, t0 + 1e-9)[0], order[0]);
    // the field stays a race: mid-race spread under ~40 lengths
    const mid = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, t0 / 2) * TRACK_M);
    assert.ok(Math.max(...mid) - Math.min(...mid) < 100, 'spread');
    // a photo finish freezes the clock on the line, then runs on
    if (plan.photo) {
      photos++;
      assert.equal(raceTime(plan, t0 + plan.hold / 2), t0);
      assert.equal(raceTime(plan, t0 + plan.hold + 1), t0 + 1);
    } else assert.equal(raceTime(plan, t0 + 1), t0 + 1);
    // calls: start with the break, end on the right winner, spread across the minute
    const card = [1, 2, 3, 4, 5, 6].map(n => ({ n, name: `H${n}` }));
    const calls = raceCalls(plan, card, rng);
    assert.match(calls[0].text, /off/);
    assert.match(calls.at(-1).text, new RegExp(`#${order[0]} H${order[0]}`));
    assert.ok(calls.length >= 9, `calls ${calls.length}`);
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].t >= calls[i - 1].t);
    assert.ok(calls.every(c => !/[—]/.test(c.text)), 'no em dashes');
    changes.push(leadChanges(plan));
    if (standings(plan, t0 * 0.8)[0] !== order[0]) lateWins++;
  }
  const avg = changes.reduce((a, b) => a + b, 0) / changes.length;
  assert.ok(avg >= 3, `lead changes avg ${avg}`);
  assert.ok(changes.filter(c => c >= 2).length > 270, 'nearly every race has lead changes');
  assert.ok(lateWins > 120 && lateWins < 280, `winner from off the lead in ${lateWins}/300`);
  assert.ok(photos > 20, `photo finishes ${photos}`);
  assert.throws(() => racePlan([1, 2, 3, 4, 5, 5]));
});

// ---------------- bet types ----------------
// A fixed card and the prices casino_race_odds() deals for it (copied from the
// server; sql/racing.test.sql checks the same JSON).
const GOLD_CARD = [[3, 2], [5, 2], [4, 1], [8, 1], [10, 1], [15, 1]].map(([num, den], i) => ({ n: i + 1, num, den, name: `H${i + 1}`, color: '#000' }));
export const GOLD_ODDS = {"win": {"1": 250, "2": 350, "3": 500, "4": 900, "5": 1100, "6": 1600}, "show": {"1": 105, "2": 119, "3": 146, "4": 233, "5": 278, "6": 393}, "place": {"1": 136, "2": 171, "3": 231, "4": 396, "5": 480, "6": 690}, "exacta": {"1-2": 641, "1-3": 916, "1-4": 1650, "1-5": 2017, "1-6": 2934, "2-1": 739, "2-3": 1479, "2-4": 2662, "2-5": 3254, "2-6": 4733, "3-1": 1161, "3-2": 1625, "3-4": 4180, "3-5": 5109, "3-6": 7432, "4-1": 2285, "4-2": 3200, "4-3": 4571, "4-5": 10057, "4-6": 14629, "5-1": 2848, "5-2": 3987, "5-3": 5696, "5-4": 10253, "5-6": 18228, "6-1": 4253, "6-2": 5955, "6-3": 8507, "6-4": 15314, "6-5": 18717}, "quinella": {"1-2": 343, "1-3": 512, "1-4": 958, "1-5": 1180, "1-6": 1736, "2-3": 774, "2-4": 1453, "2-5": 1791, "2-6": 2637, "3-4": 2183, "3-5": 2693, "3-6": 3966, "4-5": 5077, "4-6": 7482, "5-6": 9234}, "trifecta": {"1-2-3": 1490, "1-2-4": 2683, "1-2-5": 3279, "1-2-6": 4770, "1-3-2": 1765, "1-3-4": 4540, "1-3-5": 5549, "1-3-6": 8071, "1-4-2": 3691, "1-4-3": 5273, "1-4-5": 11602, "1-4-6": 16876, "1-5-2": 4654, "1-5-3": 6649, "1-5-4": 11969, "1-5-6": 21279, "1-6-2": 7062, "1-6-3": 10089, "1-6-4": 18160, "1-6-5": 22196, "2-1-3": 1717, "2-1-4": 3091, "2-1-5": 3779, "2-1-6": 5496, "2-3-1": 2457, "2-3-4": 8846, "2-3-5": 10812, "2-3-6": 15727, "2-4-1": 5014, "2-4-3": 10029, "2-4-5": 22065, "2-4-6": 32095, "2-5-1": 6293, "2-5-3": 12587, "2-5-4": 22657, "2-5-6": 40279, "2-6-1": 9490, "2-6-3": 18981, "2-6-4": 34166, "2-6-5": 41758, "3-1-2": 2236, "3-1-4": 5750, "3-1-5": 7028, "3-1-6": 10223, "3-2-1": 2700, "3-2-4": 9723, "3-2-5": 11884, "3-2-6": 17286, "3-4-1": 8770, "3-4-2": 12278, "3-4-5": 38589, "3-4-6": 56129, "3-5-1": 10977, "3-5-2": 15368, "3-5-4": 39518, "3-5-6": 70254, "3-6-1": 16494, "3-6-2": 23092, "3-6-4": 59381, "3-6-5": 72577, "4-1-2": 5113, "4-1-3": 7304, "4-1-5": 16070, "4-1-6": 23375, "4-2-1": 6027, "4-2-3": 12055, "4-2-5": 26522, "4-2-6": 38577, "4-3-1": 9590, "4-3-2": 13426, "4-3-5": 42199, "4-3-6": 61380, "4-5-1": 23842, "4-5-2": 33379, "4-5-3": 47685, "4-5-6": 152592, "4-6-1": 35719, "4-6-2": 50006, "4-6-3": 71438, "4-6-5": 157164, "5-1-2": 6572, "5-1-3": 9389, "5-1-4": 16900, "5-1-6": 30046, "5-2-1": 7711, "5-2-3": 15423, "5-2-4": 27762, "5-2-6": 49355, "5-3-1": 12237, "5-3-2": 17132, "5-3-4": 44055, "5-3-6": 78320, "5-4-1": 24306, "5-4-2": 34028, "5-4-3": 48612, "5-4-6": 155559, "5-6-1": 45426, "5-6-2": 63596, "5-6-3": 90852, "5-6-4": 163534, "6-1-2": 10239, "6-1-3": 14627, "6-1-4": 26330, "6-1-5": 32181, "6-2-1": 11941, "6-2-3": 23882, "6-2-4": 42987, "6-2-5": 52540, "6-3-1": 18881, "6-3-2": 26434, "6-3-4": 67974, "6-3-5": 83079, "6-4-1": 37390, "6-4-2": 52346, "6-4-3": 74780, "6-4-5": 164516, "6-5-1": 46644, "6-5-2": 65302, "6-5-3": 93288, "6-5-4": 167920}};

test('oddsTable mirrors the server exactly (all 183 prices)', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(oddsTable(GOLD_CARD))), GOLD_ODDS);
  assert.equal(Object.keys(GOLD_ODDS.exacta).length, 30);
  assert.equal(Object.keys(GOLD_ODDS.quinella).length, 15);
  assert.equal(Object.keys(GOLD_ODDS.trifecta).length, 120);
  // win keeps the fractional odds exactly
  GOLD_CARD.forEach(h => assert.equal(payout(100, h.num, h.den), GOLD_ODDS.win[h.n]));
  assert.equal(priceOf(0.99), 105);
  assert.equal(priceOf(1e-9), 500000);
});

test('combos, box cost and pick rules', () => {
  assert.deepEqual(BET_TYPES.map(b => b.key), ['win', 'place', 'show', 'exacta', 'exacta_box', 'trifecta', 'trifecta_box', 'quinella']);
  assert.deepEqual([2, 3, 4, 5, 6].map(n => combos('exacta_box', n)), [2, 6, 12, 20, 30]);
  assert.deepEqual([3, 4, 5, 6].map(n => combos('trifecta_box', n)), [6, 24, 60, 120]);
  assert.equal(betCost('trifecta_box', [1, 2, 3, 4], 25), 600);
  assert.equal(betCost('exacta_box', [6, 1, 3], 7), 42);
  assert.equal(betCost('quinella', [2, 5], 9), 9);
  assert.equal(comboList('trifecta_box', [1, 2, 3, 4]).length, 24);
  assert.equal(new Set(comboList('trifecta_box', [1, 2, 3, 4, 5, 6]).map(c => c.join())).size, 120);
  assert.ok(validPick('win', [3]) && !validPick('win', [3, 4]) && !validPick('win', [7]));
  assert.ok(validPick('exacta', [4, 1]) && !validPick('exacta', [4, 4]) && !validPick('exacta', [4]));
  assert.ok(validPick('trifecta_box', [1, 2, 3, 4, 5, 6]) && !validPick('trifecta_box', [1, 2]));
  assert.ok(validPick('exacta_box', [1, 2]) && !validPick('exacta_box', [1]));
  assert.deepEqual(normPicks('exacta', [4, 1]), [4, 1]);
  assert.deepEqual(normPicks('exacta_box', [4, 1, 3]), [1, 3, 4]);
  assert.deepEqual(normPicks('quinella', [5, 2]), [2, 5]);
});

// Shared with sql/racing.test.sql (order 3-1-2-6-5-4 on GOLD_CARD): [type, horses, unit, returned].
export const BET_VECTORS = [
  ['win', [3], 100, 500], ['win', [1], 100, 0], ['win', [3], 7, 35],
  ['place', [3], 100, 231], ['place', [1], 100, 136], ['place', [2], 100, 0], ['place', [1], 3, 4],
  ['show', [2], 100, 119], ['show', [1], 50, 52], ['show', [6], 100, 0],
  ['exacta', [3, 1], 10, 0], ['exacta', [1, 3], 10, 0], ['exacta_box', [1, 3], 10, 0], ['exacta_box', [1, 2, 3], 10, 0],
  ['trifecta', [3, 1, 2], 10, 223], ['trifecta', [1, 3, 2], 10, 0],
  ['trifecta_box', [1, 2, 3], 10, 223], ['trifecta_box', [1, 2, 3, 4], 1, 22], ['trifecta_box', [1, 2, 4], 10, 0],
  ['quinella', [1, 3], 10, 0], ['quinella', [3, 1], 10, 0], ['quinella', [2, 3], 10, 0],
];

test('every bet type pays the shown price, boxes pay the combo that hit', () => {
  const order = [3, 1, 2, 6, 5, 4];
  const o = GOLD_ODDS;
  // vectors computed from the golden prices (fill the exacta/quinella ones from the table)
  const want = BET_VECTORS.map(v => v.slice());
  for (const v of want) {
    if (v[0] === 'exacta' && v[1][0] === 3 && v[1][1] === 1) v[3] = Math.floor(10 * o.exacta['3-1'] / 100);
    if (v[0] === 'exacta_box') v[3] = Math.floor(10 * o.exacta['3-1'] / 100);
    if (v[0] === 'quinella' && v[1].includes(1) && v[1].includes(3)) v[3] = Math.floor(10 * o.quinella['1-3'] / 100);
  }
  for (const [type, horses, unit, ret] of want) {
    assert.equal(betPayout({ type, horses: normPicks(type, horses), unit }, order, o), ret, `${type} ${horses} x${unit}`);
  }
  // the quote's range covers what the box actually pays
  const r = payoutRange('trifecta_box', [1, 2, 3], 10, o);
  assert.ok(r.min <= 223 && r.max >= 223 && r.min < r.max);
  const s = payoutRange('show', [1], 50, o);
  assert.deepEqual(s, { min: 52, max: 52 });
});

test('house edge: every ticket on every card returns less than it costs on average', () => {
  const rng = mulberry32(31337);
  let worst = 0, best = 1, maxHit = 0;
  for (let k = 0; k < 400; k++) {
    const card = makeCard(rng), o = oddsTable(card);
    for (const t of ['win', 'place', 'show']) for (let n = 1; n <= 6; n++) {
      maxHit = Math.max(maxHit, hitChance(card, t, [n]));
      const ev = hitChance(card, t, [n]) * o[t][n] / 100;
      if (t === 'win' || o[t][n] > 105) assert.ok(ev <= 0.9 + 1e-9, `${t} ${n} EV ${ev}`);
      worst = Math.max(worst, ev); best = Math.min(best, ev);
    }
    for (const c of comboList('trifecta_box', [1, 2, 3, 4, 5, 6])) {
      const ev3 = hitChance(card, 'trifecta', c) * o.trifecta[c.join('-')] / 100;
      const ev2 = hitChance(card, 'exacta', c.slice(0, 2)) * o.exacta[c.slice(0, 2).join('-')] / 100;
      worst = Math.max(worst, ev3, ev2); best = Math.min(best, ev3, ev2);
    }
    for (let a = 1; a < 6; a++) for (let b = a + 1; b <= 6; b++) {
      const ev = hitChance(card, 'quinella', [a, b]) * o.quinella[`${a}-${b}`] / 100;
      worst = Math.max(worst, ev); best = Math.min(best, ev);
    }
  }
  // Only the 1.05x minimum (a show bet on a heavy favorite) goes past 0.90, and a
  // ticket never hits 95% of the time, so even that one keeps a house edge.
  assert.ok(maxHit < 0.95, `max hit chance ${maxHit}`);
  assert.ok(worst < 0.98, `best ticket EV ${worst}`);
  assert.ok(best > 0.25, `worst ticket EV ${best} (5,000x cap on wild trifectas)`);
  // hit chances are real probabilities
  const card = makeCard(mulberry32(3));
  const tot = comboList('trifecta_box', [1, 2, 3, 4, 5, 6]).reduce((a, c) => a + hitChance(card, 'trifecta', c), 0);
  assert.ok(Math.abs(tot - 1) < 1e-9);
  assert.ok(Math.abs([1, 2, 3, 4, 5, 6].reduce((a, n) => a + hitChance(card, 'show', [n]), 0) - 3) < 1e-9);
});

test('simulated races: hit rates match the model, payouts match betPayout', () => {
  const rng = mulberry32(8);
  const card = GOLD_CARD, o = GOLD_ODDS;
  const N = 60000;
  const tickets = [['place', [1]], ['show', [4]], ['exacta', [1, 2]], ['quinella', [2, 3]], ['trifecta_box', [1, 2, 3]]];
  const hits = tickets.map(() => 0), back = tickets.map(() => 0);
  for (let k = 0; k < N; k++) {
    const order = drawOrder(card, rng);
    tickets.forEach(([type, horses], i) => {
      const p = betPayout({ type, horses, unit: 100 }, order, o);
      if (p > 0) hits[i]++;
      back[i] += p;
    });
  }
  tickets.forEach(([type, horses], i) => {
    const p = hitChance(card, type, horses);
    const sd = Math.sqrt(p * (1 - p) / N);
    assert.ok(Math.abs(hits[i] / N - p) < 5 * sd, `${type} ${horses}: ${hits[i] / N} vs ${p}`);
    const rtp = back[i] / (N * 100 * combos(type, horses.length));
    assert.ok(rtp > 0.7 && rtp < 0.97, `${type} RTP ${rtp}`);
  });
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

test('a result is what was paid: tickets plus the tier / room bonus', () => {
  assert.equal(paidOf({ payout: 160000, bonus: 7500 }), 167500);
  assert.equal(paidOf({ payout: 1050000, bonus: -20000 }), 1030000);   // Evil Picky's takes a cut
  assert.equal(paidOf({ payout: 300 }), 300);                          // a race from before the bonus came along
  assert.equal(paidOf(null), 0);
});

test('the slip says when a box costs more than the table takes', () => {
  assert.equal(overMax(72000, 24, 50000), 'Over the 50,000 max: 2,083 a combo at most.');
  assert.equal(overMax(60000, 1, 50000), 'Over the 50,000 max.');
  assert.equal(overMax(50000, 24, 50000), '');
  assert.equal(overMax(5e6, 1, Infinity), '');
});
