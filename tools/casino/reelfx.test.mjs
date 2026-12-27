// tools/casino/reelfx.test.mjs: the slot cabinet's display rules (js/casino/reelfx.js, videoslots.js).
// The anticipation must read only reels that have already landed, so it can never
// depend on (or hint at) the reel it is waiting on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MACHINES, windowFor, randomStops } from '../../js/casino/machines.js';
import { closeAt, scatterSteps } from '../../js/casino/videoslots.js';
import { ladder } from '../../js/casino/reelfx.js';
import { quipFor } from '../../js/casino/slots.js';
import { byNote } from '../../js/casino/jackpot.js';
import { msgClass } from '../../js/casino/roulette.js';

const seeded = seed => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

test('ladder: the bet or less is never dressed up as a win, whatever the numbers', () => {
  const rng = seeded(11);
  for (let i = 0; i < 20000; i++) {
    const bet = 1 + Math.floor(rng() ** 4 * 5e6);
    const paid = i % 5 === 0 ? bet : i % 5 === 1 ? 0 : Math.floor(bet * rng() * (i % 5 === 2 ? 1 : 200));
    const r = ladder(paid, bet), at = `${paid} back on ${bet}`;
    if (paid <= bet) {
      assert.deepEqual([r.win, r.coins, r.ticks, r.takeover, r.notes.length, r.ms], [false, 0, false, false, 0, 0], at);
      assert.doesNotMatch(r.text, /^win|total win|!/i, at);
    } else {
      assert.ok(r.win && r.coins > 0 && r.ticks && r.notes.length >= 2 && r.ms > 0, at);
      assert.equal(r.takeover, paid >= bet * 10, at);
    }
  }
  assert.equal(ladder(40, 100).text, 'Paid 40 of 100');
  assert.equal(ladder(100, 100).text, 'Bet back');
  assert.equal(ladder(0, 100).text, 'No win');
});

test('ladder: more back never plays smaller, and each rung is clearly bigger than the last', () => {
  const end = r => Math.max(...r.notes.map(n => n[1]));
  const keys = [101, 300, 1000, 2500, 7500].map(p => ladder(p, 100));
  assert.deepEqual(keys.map(r => r.key), ['small', 'nice', 'big', 'mega', 'epic']);
  assert.deepEqual([299, 999, 2499, 7499].map(p => ladder(p, 100).key), ['small', 'nice', 'big', 'mega']);
  assert.equal(keys[0].notes.length, 2, 'a small win is two notes');
  for (let i = 1; i < keys.length; i++) {
    assert.ok(keys[i].ms > keys[i - 1].ms * 1.25 && end(keys[i]) > end(keys[i - 1]) * 1.25 && keys[i].notes.length > keys[i - 1].notes.length, keys[i].key);
    assert.ok(keys[i].coins >= keys[i - 1].coins, keys[i].key);
  }
  for (const r of keys) {
    assert.ok(end(r) <= r.ms / 1000, `${r.key}: the last note lands before the card goes`);
    const at = {};
    for (const [, t, level] of r.notes) at[t] = (at[t] || 0) + level;
    assert.ok(Math.max(...Object.values(at)) <= 1.65, `${r.key}: well under the jackpot fanfare's loudest chord (2.75)`);
  }
});

test('scatter notes climb one step per scatter and count landed reels only', () => {
  const rng = seeded(5);
  for (const m of Object.values(MACHINES)) {
    for (let i = 0; i < 400; i++) {
      const w = windowFor(m, randomStops(m, rng)), other = windowFor(m, randomStops(m, rng));
      const all = m.reels.flatMap((_, r) => scatterSteps(m, w, r));
      assert.deepEqual(all, all.map((_, k) => k), m.id);
      assert.equal(all.length, m.scatter ? w.flat().filter(x => x === m.scatter.sym).length : 0);
      for (let r = 0; r < m.reels.length; r++) assert.deepEqual(scatterSteps(m, w.map((c, k) => (k <= r ? c : other[k])), r), scatterSteps(m, w, r), `${m.id} reel ${r}`);
    }
  }
});

test('Picky needles a losing spin at one flat rate, however long the run', () => {
  const real = Math.random;
  try {
    for (let run = 1; run <= 50; run++) {
      Math.random = () => 0.2; assert.equal(quipFor(null, run), null, `loss ${run}`);
      Math.random = () => 0.1; assert.ok(quipFor(null, run), `loss ${run}`);
    }
  } finally { Math.random = real; }
});

test('roulette: green only when more came back than was staked', () => {
  assert.equal(msgClass(101, 100), 'crl-msg won');
  assert.equal(msgClass(100, 100), 'crl-msg');
  assert.equal(msgClass(40, 100), 'crl-msg lost');
  assert.equal(msgClass(0, 100), 'crl-msg lost');
});

test('anticipation: two scatters landed, or crowns one short of the Major', () => {
  const t = MACHINES.tailgate;
  const blank = () => t.reels.map(() => ['soda', 'corn', 'soda']);
  const w = blank();
  w[0][0] = 'cooler'; w[1][2] = 'cooler';
  assert.equal(closeAt(t, w, 1), false, 'one scatter is not close');
  assert.equal(closeAt(t, w, 2), true, 'two scatters landed: the next reel waits');
  assert.equal(closeAt(t, w, 4), true, 'and every reel after it');
  const c = blank();
  c[0][1] = c[1][1] = c[2][1] = 'crown';
  assert.equal(closeAt(t, c, 3), true, 'three crowns on the middle line: the Major is one away');
  assert.equal(closeAt(t, c, 2), false);
  const n = MACHINES.neon;
  const nw = n.reels.map(() => ['blank', 'blank', 'blank']);
  nw[0][1] = nw[1][1] = 'crown';
  assert.equal(closeAt(n, nw, 2), true, 'Neon 7s: two crowns on a line');
});

test('anticipation never reads the reel it is waiting on (or any later one)', () => {
  let seed = 7;
  const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const m of Object.values(MACHINES)) {
    for (let i = 0; i < 400; i++) {
      const w = windowFor(m, randomStops(m, rng));
      for (let r = 0; r < m.reels.length; r++) {
        const other = windowFor(m, randomStops(m, rng));
        const mixed = w.map((col, k) => (k < r ? col : other[k]));
        assert.equal(closeAt(m, mixed, r), closeAt(m, w, r), `${m.id} reel ${r}`);
      }
    }
  }
});

test("a machine's strip says what a must-hit jackpot drops by, never rounded", () => {
  assert.deepEqual([2500, 25000, 25050, 900].map(byNote), [' by 2.5K', ' by 25K', ' by 25,050', ' by 900']);
});
