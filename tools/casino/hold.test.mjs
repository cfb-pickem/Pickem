// The till (js/casino/hold.js): the header never runs ahead of the round, and always
// ends on the server's number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTill } from '../../js/casino/hold.js';

function rig(start = 10000, o = {}) {
  const seen = [];
  let cleared = 0;
  const t = makeTill({ show: n => seen.push(n), onClear: () => cleared++, ...o });
  t.set(start);
  return { t, seen, now: () => seen[seen.length - 1], cleared: () => cleared };
}

test('the stake leaves at once, the win waits for release', () => {
  const { t, now } = rig();
  const h = t.hold(100);
  assert.equal(now(), 9900);
  h.land(10477);
  assert.equal(now(), 9900);
  t.set(10477);                        // a poll, a tab focus
  assert.equal(now(), 9900);
  assert.equal(t.balance(), 9900);
  h.release();
  assert.equal(now(), 10477);
  h.release();                         // twice is fine
  assert.equal(now(), 10477);
});

test('a refused bet gives the stake back', () => {
  const { t, now } = rig();
  const h = t.hold(100);
  h.release();
  assert.equal(now(), 10000);
});

test('a loss shows nothing more than the stake', () => {
  const { t, seen } = rig();
  const h = t.hold(100);
  h.land(9900);
  h.release();
  assert.deepEqual([...new Set(seen)], [10000, 9900]);
});

test('two rounds at once: each shows its own result', () => {
  const { t, now } = rig();
  const a = t.hold(100);
  a.land(10400);                       // won 500
  const b = t.hold(200);
  b.land(11200);                       // won 1,000
  assert.equal(now(), 9700);
  a.release();
  assert.equal(now(), 10200);
  b.release();
  assert.equal(now(), 11200);
});

test('a gain that is not the round (a chest) shows now and is kept', () => {
  const { t, now } = rig();
  const h = t.hold(100);
  h.land(10400);
  t.set(10900, { gain: 500 });
  assert.equal(now(), 10400);
  h.release();
  assert.equal(now(), 10900);
});

test('bets are never checked against more than the server has', () => {
  const { t } = rig();
  const h = t.hold(0);
  h.land(40);
  assert.equal(t.balance(), 40);
  h.release();
  assert.equal(t.balance(), 40);
});

test('a bad answer never reaches the header', () => {
  const { t, now } = rig();
  const h = t.hold(100);
  h.land(undefined); h.land(null); h.land('x');
  h.release();
  assert.equal(now(), 10000);
});

test('afterReveal waits for the last hard hold and keeps the latest', () => {
  const { t } = rig();
  const out = [];
  t.afterReveal('feed', () => out.push('now'));
  const a = t.hold(1), b = t.hold(1);
  t.afterReveal('feed', () => out.push('old'));
  t.afterReveal('feed', () => out.push('new'));
  a.release();
  assert.deepEqual(out, ['now']);
  b.release();
  assert.deepEqual(out, ['now', 'new']);
});

test('a soft hold (a hand in play) leaves the header and afterReveal alone', () => {
  const { t, now, cleared } = rig();
  const s = t.hold(0, { soft: true });
  assert.equal(t.busy(), true);
  assert.equal(t.revealing(), false);
  t.set(9500);
  assert.equal(now(), 9500);
  let ran = false;
  t.afterReveal('x', () => { ran = true; });
  assert.equal(ran, true);
  let pop = false;
  t.afterReveal('bowls', () => { pop = true; }, { hand: true });   // this one would say how the hand ended
  t.hold(0).release();
  assert.equal(pop, false);
  assert.equal(cleared(), 0);
  s.release();
  assert.equal(pop, true);
  assert.equal(cleared(), 1);
  assert.equal(now(), 9500);
});

test('a reveal that died lets go by itself', async () => {
  const { t, now } = rig(10000, { maxMs: 20 });
  const h = t.hold(100);
  h.land(10400);
  await new Promise(r => setTimeout(r, 60));
  assert.equal(now(), 10400);
  assert.equal(t.busy(), false);
});
