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

const sql = readFileSync(new URL('../../supabase/migrations/20261225010000_casino_race_prices.sql', import.meta.url), 'utf8');

// Shared with sql/racing.test.sql: [bet, num, den, total returned].
export const PAYOUT_VECTORS = [
  [100, 1, 1, 200], [100, 3, 2, 250], [100, 2, 1, 300], [100, 5, 2, 350], [100, 3, 1, 400],
  [100, 4, 1, 500], [100, 5, 1, 600], [100, 8, 1, 900], [100, 10, 1, 1100], [100, 15, 1, 1600],
  [100, 20, 1, 2100],
  [100, 6, 5, 220], [100, 7, 5, 240], [100, 8, 5, 260], [100, 9, 5, 280], [100, 7, 2, 450], [100, 9, 2, 550], [100, 6, 1, 700], [100, 12, 1, 1300], [100, 30, 1, 3100],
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

test('win probabilities normalize; a win bet returns 93 to 95% on every horse', () => {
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
      assert.ok(er >= 0.92 && er <= 0.951, `ER ${er}`);
      lo = Math.min(lo, er); hi = Math.max(hi, er);
    }
    // unfloored ER = 1/overround for every horse
    const s = overround(card);
    card.forEach((h, i) => assert.ok(Math.abs(p[i] * (h.num + h.den) / h.den - 1 / s) < 1e-12));
  }
  assert.ok(lo >= 0.93 - 1e-9 && hi <= 0.95 + 1e-9, `band ${lo}..${hi}`);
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
  assert.deepEqual([...favs].sort(), ['1-1', '2-1', '6-5', '7-5', '8-5', '9-5']);
  assert.deepEqual([...longs].sort(), ['10-1', '12-1', '15-1', '20-1', '30-1', '8-1']);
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
    const card = [1, 2, 3, 4, 5, 6].map(n => ({ n, name: `H${n}`, num: n, den: 1 }));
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
  // real dirt races (docs/race-realism.md): the lead changes hands about twice, and about four in ten are won from off it
  assert.ok(avg > 1.5 && avg < 2.7, `lead changes avg ${avg}`);
  assert.ok(changes.some(c => !c) && changes.some(c => c > 3), 'some wire to wire, some a dogfight');
  assert.ok(lateWins > 70 && lateWins < 170, `winner from off the lead in ${lateWins}/300`);
  assert.ok(photos > 20, `photo finishes ${photos}`);
  assert.throws(() => racePlan([1, 2, 3, 4, 5, 5]));
});

// ---------------- bet types ----------------
// A fixed card and the prices casino_race_odds() deals for it (copied from the
// server; sql/racing.test.sql checks the same JSON).
const GOLD_CARD = [[3, 2], [5, 2], [4, 1], [8, 1], [10, 1], [15, 1]].map(([num, den], i) => ({ n: i + 1, num, den, name: `H${i + 1}`, color: '#000' }));
export const GOLD_ODDS = {"win": {"1": 250, "2": 350, "3": 500, "4": 900, "5": 1100, "6": 1600}, "show": {"1": 114, "2": 131, "3": 161, "4": 258, "5": 308, "6": 434}, "place": {"1": 150, "2": 189, "3": 255, "4": 438, "5": 531, "6": 763}, "exacta": {"1-2": 709, "1-3": 1013, "1-4": 1825, "1-5": 2230, "1-6": 3244, "2-1": 817, "2-3": 1635, "2-4": 2944, "2-5": 3598, "2-6": 5234, "3-1": 1284, "3-2": 1797, "3-4": 4623, "3-5": 5650, "3-6": 8219, "4-1": 2527, "4-2": 3539, "4-3": 5055, "4-5": 11122, "4-6": 16178, "5-1": 3149, "5-2": 4409, "5-3": 6299, "5-4": 11339, "5-6": 20158, "6-1": 4704, "6-2": 6586, "6-3": 9408, "6-4": 16935, "6-5": 20699}, "quinella": {"1-2": 380, "1-3": 566, "1-4": 1059, "1-5": 1305, "1-6": 1920, "2-3": 856, "2-4": 1607, "2-5": 1981, "2-6": 2916, "3-4": 2414, "3-5": 2978, "3-6": 4386, "4-5": 5614, "4-6": 8274, "5-6": 10212}, "trifecta": {"1-2-3": 1648, "1-2-4": 2967, "1-2-5": 3626, "1-2-6": 5275, "1-3-2": 1952, "1-3-4": 5021, "1-3-5": 6137, "1-3-6": 8926, "1-4-2": 4082, "1-4-3": 5832, "1-4-5": 12831, "1-4-6": 18663, "1-5-2": 5147, "1-5-3": 7353, "1-5-4": 13236, "1-5-6": 23532, "1-6-2": 7810, "1-6-3": 11157, "1-6-4": 20083, "1-6-5": 24546, "2-1-3": 1899, "2-1-4": 3419, "2-1-5": 4179, "2-1-6": 6078, "2-3-1": 2717, "2-3-4": 9783, "2-3-5": 11957, "2-3-6": 17392, "2-4-1": 5545, "2-4-3": 11091, "2-4-5": 24401, "2-4-6": 35493, "2-5-1": 6960, "2-5-3": 13920, "2-5-4": 25056, "2-5-6": 44544, "2-6-1": 10495, "2-6-3": 20990, "2-6-4": 37783, "2-6-5": 46180, "3-1-2": 2473, "3-1-4": 6359, "3-1-5": 7773, "3-1-6": 11306, "3-2-1": 2986, "3-2-4": 10753, "3-2-5": 13142, "3-2-6": 19116, "3-4-1": 9698, "3-4-2": 13578, "3-4-5": 42675, "3-4-6": 62073, "3-5-1": 12139, "3-5-2": 16995, "3-5-4": 43702, "3-5-6": 77693, "3-6-1": 18241, "3-6-2": 25537, "3-6-4": 65669, "3-6-5": 80262, "4-1-2": 5654, "4-1-3": 8078, "4-1-5": 17772, "4-1-6": 25850, "4-2-1": 6665, "4-2-3": 13331, "4-2-5": 29330, "4-2-6": 42662, "4-3-1": 10606, "4-3-2": 14848, "4-3-5": 46667, "4-3-6": 67879, "4-5-1": 26367, "4-5-2": 36913, "4-5-3": 52734, "4-5-6": 168749, "4-6-1": 39501, "4-6-2": 55301, "4-6-3": 79002, "4-6-5": 173805, "5-1-2": 7268, "5-1-3": 10383, "5-1-4": 18690, "5-1-6": 33227, "5-2-1": 8528, "5-2-3": 17056, "5-2-4": 30702, "5-2-6": 54581, "5-3-1": 13533, "5-3-2": 18946, "5-3-4": 48719, "5-3-6": 86613, "5-4-1": 26879, "5-4-2": 37631, "5-4-3": 53759, "5-4-6": 172030, "5-6-1": 50236, "5-6-2": 70330, "5-6-3": 100472, "5-6-4": 180849, "6-1-2": 11323, "6-1-3": 16176, "6-1-4": 29117, "6-1-5": 35588, "6-2-1": 13205, "6-2-3": 26410, "6-2-4": 47539, "6-2-5": 58103, "6-3-1": 20880, "6-3-2": 29233, "6-3-4": 75171, "6-3-5": 91876, "6-4-1": 41349, "6-4-2": 57888, "6-4-3": 82698, "6-4-5": 181936, "6-5-1": 51583, "6-5-2": 72216, "6-5-3": 103166, "6-5-4": 185699}};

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
  ['place', [3], 100, 255], ['place', [1], 100, 150], ['place', [2], 100, 0], ['place', [1], 3, 4],
  ['show', [2], 100, 131], ['show', [1], 50, 57], ['show', [6], 100, 0],
  ['exacta', [3, 1], 10, 0], ['exacta', [1, 3], 10, 0], ['exacta_box', [1, 3], 10, 0], ['exacta_box', [1, 2, 3], 10, 0],
  ['trifecta', [3, 1, 2], 10, 247], ['trifecta', [1, 3, 2], 10, 0],
  ['trifecta_box', [1, 2, 3], 10, 247], ['trifecta_box', [1, 2, 3, 4], 1, 24], ['trifecta_box', [1, 2, 4], 10, 0],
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
  assert.ok(r.min <= 247 && r.max >= 247 && r.min < r.max);
  const s = payoutRange('show', [1], 50, o);
  assert.deepEqual(s, { min: 57, max: 57 });
});

test('house edge: every ticket on every card returns less than it costs on average', () => {
  const rng = mulberry32(31337);
  let worst = 0, best = 1, maxHit = 0;
  for (let k = 0; k < 400; k++) {
    const card = makeCard(rng), o = oddsTable(card);
    for (const t of ['win', 'place', 'show']) for (let n = 1; n <= 6; n++) {
      maxHit = Math.max(maxHit, hitChance(card, t, [n]));
      const ev = hitChance(card, t, [n]) * o[t][n] / 100;
      if (t === 'win' || o[t][n] > 105) assert.ok(ev <= 0.95 + 1e-9, `${t} ${n} EV ${ev}`);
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
  // Only the 1.05x minimum (a show bet on a heavy favorite) goes past 0.95, and a
  // ticket never hits 95% of the time, so even that one keeps a house edge.
  assert.ok(maxHit < 0.95, `max hit chance ${maxHit}`);
  assert.ok(worst < 0.99, `best ticket EV ${worst}`);
  assert.ok(best > 0.92, `worst ticket EV ${best}: no card needs the 5,000x cap`);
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
    assert.ok(rtp > 0.78 && rtp < 1.05, `${type} RTP ${rtp}`);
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
