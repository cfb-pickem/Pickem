// tools/casino/reelfx.test.mjs: the slot cabinet's display rules (js/casino/reelfx.js, videoslots.js).
// The anticipation must read only reels that have already landed, so it can never
// depend on (or hint at) the reel it is waiting on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MACHINES, windowFor, randomStops } from '../../js/casino/machines.js';
import { closeAt } from '../../js/casino/videoslots.js';
import { winTier } from '../../js/casino/reelfx.js';

test('win tiers: a small win counts up; 10x and up takes over the cabinet, longer as it grows', () => {
  assert.equal(winTier(2).takeover, false);
  assert.equal(winTier(5).key, 'nice');
  assert.equal(winTier(10).key, 'big');
  assert.equal(winTier(25).key, 'mega');
  assert.equal(winTier(250).key, 'epic');
  assert.ok(winTier(250).ms > winTier(25).ms && winTier(25).ms > winTier(10).ms, 'bigger wins play longer');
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
