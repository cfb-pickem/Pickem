// tools/casino/roulette-wheel.test.mjs: the roulette ball always ends in the server's pocket.
// planBall() works backwards from the pocket casino_roulette_spin drew; these checks run every
// pocket of both wheels through many random spins and rotor states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WHEELS } from '../../js/casino/rouletteLogic.js';
import { planBall, rotorAt, pushRotor, pocketUnder, DIAMOND0, GEO } from '../../js/casino/rouletteWheel.js';

function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const mod = (a, m) => ((a % m) + m) % m;

for (const W of Object.values(WHEELS)) {
  test(`${W.id}: every pocket, the ball comes to rest in it and stays there`, () => {
    const r = rng(W.pockets * 7919);
    for (let idx = 0; idx < W.pockets; idx++) {
      for (let k = 0; k < 40; k++) {
        const t = 100 + r() * 50;
        const rotor = pushRotor({ t0: t - 20 * r(), a0: 360 * r() - 180, w0: 14 + 200 * r() }, t, r);
        const plan = planBall({ rotor, t0: t + 0.2, idx, pockets: W.pockets, rng: r });
        for (const dt of [0, 0.01, 0.5, 3, 20]) {
          const tt = plan.tEnd + dt, b = plan.at(tt);
          assert.equal(pocketUnder(b.th, rotorAt(rotor, tt).a, W.pockets), idx, `${W.id} pocket ${W.order[idx]} at end+${dt}`);
          assert.equal(b.z, 0);
        }
        // the settle wobble never leaves the pocket
        for (let tt = plan.tSettle; tt <= plan.tEnd; tt += 0.01) {
          assert.equal(pocketUnder(plan.at(tt).th, rotorAt(rotor, tt).a, W.pockets), idx);
        }
      }
    }
  });
}

test('the ball comes off the rim onto a diamond, against the rotor, with no jumps', () => {
  const r = rng(42);
  for (let k = 0; k < 300; k++) {
    const pockets = k % 2 ? 37 : 38;
    const rotor = pushRotor({ t0: 0, a0: 360 * r(), w0: 14 }, 5 * r(), r);
    const plan = planBall({ rotor, t0: 6, idx: Math.floor(r() * pockets), pockets, rng: r });
    // the hit is exactly on a deflector
    assert.ok(Math.abs(mod(plan.at(plan.tHit).th - DIAMOND0 + 22.5, 45) - 22.5) < 1e-6, 'hit on a diamond');
    // the ball runs counter-clockwise (negative), the rotor clockwise
    assert.ok(plan.at(plan.t0 + 0.5).th < plan.at(plan.t0 + 0.4).th);
    assert.ok(rotorAt(rotor, plan.t0 + 0.5).a > rotorAt(rotor, plan.t0 + 0.4).a);
    // it starts on the rim and slows
    assert.equal(plan.at(plan.t0 + 0.2).r, GEO.ballRim);
    assert.ok(plan.speedAt(plan.t0) > 2 * plan.speedAt(plan.tRim - 0.01));
    // continuous: at 240 fps the ball never moves more than the rim speed allows, and never teleports radially
    let prev = plan.at(plan.t0);
    for (let t = plan.t0 + 1 / 240; t < plan.tEnd + 0.5; t += 1 / 240) {
      const b = plan.at(t);
      assert.ok(Math.abs(b.th - prev.th) < 6, `angle jump ${b.th - prev.th} at ${(t - plan.t0).toFixed(3)}`);
      assert.ok(Math.abs(b.r - prev.r) < 0.02, `radius jump at ${(t - plan.t0).toFixed(3)}`);
      assert.ok(b.z >= 0 && b.z < 0.1);
      prev = b;
    }
    // sound cues in time order, one diamond, ends settled
    const ev = plan.events.map(e => e.kind);
    assert.equal(ev[0], 'diamond'); assert.equal(ev.at(-1), 'settle');
    assert.ok(plan.events.every((e, i, a) => !i || e.t >= a[i - 1].t));
    assert.ok(plan.tEnd - plan.t0 < 6 && plan.tEnd - plan.t0 > 3.5);
  }
});
