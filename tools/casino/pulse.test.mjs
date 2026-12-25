// js/casino/pulse.js: a page's background reads share one request, and each caller still gets its own answer or error.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toMark, mark, together } from '../../js/casino/pulse.js';

function fake(answers) {
  const calls = [];
  return { calls, send: async (fn, args) => { calls.push([fn, args]); return answers[fn]; } };
}

test('reads of the same moment go out as one request', async () => {
  const f = fake({ casino_pulse: { data: { casino_status: { data: { balance: 5 } }, casino_here: { data: 'here' }, casino_feed: { error: { message: 'no', hint: 'human_check', details: 'key' } } }, error: null } });
  const call = together(f.send);
  const [st, here, feed] = await Promise.all([call('casino_status'), call('casino_here', { p_game: 'slots' }), call('casino_feed', {})]);
  assert.deepEqual(f.calls, [['casino_pulse', { p: { casino_status: {}, casino_here: { p_game: 'slots' }, casino_feed: {} } }]]);
  assert.deepEqual(st, { data: { balance: 5 }, error: null });
  assert.equal(here.data, 'here');
  assert.equal(feed.error.hint, 'human_check');
});

test('a read on its own, and every move, goes straight out', async () => {
  const f = fake({ casino_status: { data: 1, error: null }, casino_slot_spin: { data: 2, error: null } });
  const call = together(f.send);
  assert.equal((await call('casino_status')).data, 1);
  const spin = call('casino_slot_spin', { p_bet: 1 });
  assert.equal(f.calls.length, 2, 'a bet never waits for the batch');
  assert.equal((await spin).data, 2);
});

test('when the shared request fails, everybody hears it', async () => {
  const f = fake({ casino_pulse: { data: null, error: { message: 'down' } } });
  const call = together(f.send);
  for (const r of await Promise.all([call('casino_status'), call('casino_bowls')])) assert.equal(r.error.message, 'down');
  const g = together(async () => { throw new Error('Failed to fetch'); });
  const all = await Promise.allSettled([g('casino_status'), g('casino_bowls')]);
  assert.ok(all.every(x => x.status === 'rejected'));
});

test('every phone beats on the same second, whenever it opened the page', () => {
  for (const step of [5000, 10000, 20000]) for (const now of [1798212028721, 1798212031999, 1798212033000, 1798212033001]) {
    assert.equal((now + toMark(step, now) - 3000) % step, 0);
    assert.ok(toMark(step, now) > 0 && toMark(step, now) <= step);
    assert.equal(mark(step, now + toMark(step, now)), mark(step, now) + 1);
  }
});
