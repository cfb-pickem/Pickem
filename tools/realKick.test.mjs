// The boards' half of "Texas-Wake Forest locks at the real kickoff" (js/kickoff.js waitingForRealKick).
//   node --test tools/realKick.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { waitingForRealKick, kickoffMs } from '../js/kickoff.js';
import { picksRevealed } from '../js/playoffWinOdds.js';

const wf = { GameId: 401874321, 'Start (CT)': '2027-01-02T15:00:00', Status: 'scheduled' };
const ko = kickoffMs(wf), min = 60_000;

test('the scheduled start is 3:00 PM Central, Saturday Jan 2', () => assert.equal(new Date(ko).toISOString(), '2027-01-02T21:00:00.000Z'));
test('picks stay hidden past the scheduled start until the game is under way', () => {
  assert.equal(picksRevealed(wf, ko - 1), false);
  assert.equal(waitingForRealKick(wf, ko + 9 * min), true);
  assert.equal(picksRevealed(wf, ko + 9 * min), false);
  assert.equal(picksRevealed({ ...wf, Status: 'in_progress' }, ko + 9 * min), true);
  assert.equal(picksRevealed({ ...wf, Status: 'final', winner: 'Texas' }, ko + 9 * min), true);
  assert.equal(picksRevealed(wf, ko + 60 * min), true);
});
test('every other game still shows at its scheduled start', () => {
  const byu = { ...wf, GameId: 401874342 };
  assert.equal(picksRevealed(byu, ko), true);
  assert.equal(picksRevealed(byu, ko - 1), false);
});
