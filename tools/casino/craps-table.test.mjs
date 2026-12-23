// tools/casino/craps-table.test.mjs: the craps table's show (js/casino/craps.js) never
// changes what the server rolled: the dice always come to rest on the server's faces,
// apart, inside the landing area, after hitting the back wall, and no faster than PACE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planThrow, throwPath, FACE_ROT, REST, callFor, shooterRolls } from '../../js/casino/craps.js';
import { PACE } from '../../js/casino/pace.js';

const norm = a => ((Math.round(a) % 360) + 360) % 360;

test('craps throw: every face pair lands face up, apart, in the landing area, after the wall', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const d = [1 + (seed % 6), 1 + ((seed * 7) % 6)];
    const p = planThrow(seed, d);
    const end = p.frames[p.frames.length - 1];
    end.forEach((f, i) => {
      assert.equal(norm(f.rx), norm(FACE_ROT[d[i]][0]), `seed ${seed} die ${i} rx`);
      assert.equal(norm(f.ry), norm(FACE_ROT[d[i]][1]), `seed ${seed} die ${i} ry`);
      assert.equal(f.z, 0);
      assert.ok(f.x >= REST.x0 && f.x <= REST.x1 && f.y >= REST.y0 && f.y <= REST.y1, `seed ${seed} die ${i} at ${f.x},${f.y}`);
    });
    assert.ok(Math.hypot(end[1].x - end[0].x, end[1].y - end[0].y) >= 30, `seed ${seed}: dice on top of each other`);
    assert.ok(p.ms >= PACE.DICE_MS, `seed ${seed}: ${p.ms} ms is faster than the pace`);
    assert.ok(p.wallMs > 0 && p.wallMs < p.ms, `seed ${seed}: wall at ${p.wallMs}`);
    assert.ok(throwPath(seed, 0).pts.some(([x]) => x >= 371), `seed ${seed}: never reached the back wall`);
  }
});

test('craps calls: the stickman says the right thing, with no em dashes', () => {
  assert.match(callFor([3, 4], 6).big, /Seven out/);
  assert.match(callFor([3, 4], null).big, /winner/i);
  assert.match(callFor([5, 6], null).big, /Yo/);
  assert.match(callFor([3, 3], null).big, /hard way/);
  assert.match(callFor([3, 3], null).sub, /point is six/);
  assert.match(callFor([2, 4], 6).big, /Winner/);
  assert.match(callFor([6, 6], null).sub, /Bar the don'ts/);
  assert.match(callFor([1, 1], 6).sub, /field pays double/);   // 2 to 1
  assert.match(callFor([6, 6], 6).sub, /field pays double/);   // same as aces
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (const pt of [null, 4, 5, 6, 8, 9, 10]) {
    const c = callFor([a, b], pt);
    assert.ok(c.big && c.sub !== undefined);
    assert.ok(!/—/.test(c.big + c.sub), 'em dash');
  }
});

test('craps marker board: a seven-out passes the dice', () => {
  assert.equal(shooterRolls([]), 0);
  assert.equal(shooterRolls([[3, 3], [2, 2], [3, 3]]), 3);        // point six, four, six made
  assert.equal(shooterRolls([[3, 3], [2, 2], [3, 4]]), 0);        // seven out
  assert.equal(shooterRolls([[3, 3], [3, 4], [5, 6], [1, 1]]), 2); // new shooter: yo, aces
  assert.equal(shooterRolls([[3, 4], [5, 6]]), 2);                // naturals coming out keep the dice
});
