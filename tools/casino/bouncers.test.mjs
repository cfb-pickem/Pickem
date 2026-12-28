// What Picky's bouncers show, and when (js/casino/bouncers.js). node --test tools/casino/bouncers.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stateAt, clockOf, TURN_S } from '../../js/casino/bouncers.js';
const looks = [[100, 112], [130, 145]];
test('away, turning around, looking', () => {
  const at = t => stateAt(looks, t).state;
  assert.deepEqual([50, 96.9, 97, 99.9, 100, 111.9, 112, 126, 127, 130, 144.9, 145, 900].map(at), ['away', 'away', 'turn', 'turn', 'look', 'look', 'away', 'away', 'turn', 'look', 'look', 'away', 'away']);
  assert.ok(TURN_S >= 3, 'time to react');
});
test('it wakes up at every change', () => {
  let t = 50; const seen = [];
  while (Number.isFinite(t)) { const s = stateAt(looks, t); seen.push(s.state); t = s.next; }
  assert.deepEqual(seen, ['away', 'turn', 'look', 'away', 'turn', 'look', 'away']);
});
test('further than the server has told: better careful', () => {
  assert.equal(stateAt(looks, 120, 120).state, 'look'); assert.equal(stateAt(looks, 119, 120).next, 120); assert.equal(stateAt([], 5, 10).state, 'away');
});
test('the server\'s clock, with a phone that is an hour off and a slow line', () => {
  const c = clockOf(1000, 3600_000 + 999_000, 3600_000 + 1001_000);
  assert.equal(c.off, -3600); assert.equal(c.rtt, 2);
});
test('no thresholds, no em dashes, nothing that decides anything', () => {
  const s = readFileSync(new URL('../../js/casino/bouncers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(s, /—|grace|p_bet/); assert.equal((s.match(/\.rpc\('/g) || []).length, 1, 'it tells the server one thing: they are on the screen');
});
