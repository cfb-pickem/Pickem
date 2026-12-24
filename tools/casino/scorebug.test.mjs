// node --test tools/casino/scorebug.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { gameState, kickoffText, cleanPlay, scoreRow, scoreSlim, isStale } from '../../js/casino/scorebug.js';

const live = o => ({ game_id: 1, away: 'Liberty', home: 'New Mexico', away_pts: 0, home_pts: 3, status: 'in_progress', period: 2, clock: '1:54', age: 4, ...o });

test('where the game is', () => {
  assert.equal(gameState(live()), 'Q2 1:54');
  assert.equal(gameState(live({ status_name: 'STATUS_HALFTIME', clock: '0:00' })), 'Halftime');
  assert.equal(gameState(live({ clock: '0:00', period: 3 })), 'End of Q3');
  assert.equal(gameState(live({ period: 5, clock: '0:00' })), 'OT');
  assert.equal(gameState(live({ period: 6 })), '2OT');
  assert.equal(gameState(live({ status_name: 'STATUS_RAIN_DELAY' })), 'Delayed');
  assert.equal(gameState(live({ status: 'final', period: 4 })), 'Final');
  assert.equal(gameState(live({ status: 'final', period: 5 })), 'Final/OT');
});
test('kickoffs', () => {
  assert.equal(kickoffText('2026-12-24T13:30', '2026-12-24'), '1:30 PM CT');
  assert.equal(kickoffText('2026-12-24T13:30', '2026-12-23'), 'Tomorrow 1:30 PM CT');
  assert.equal(kickoffText('2026-12-26T11:00', '2026-12-24'), 'Sat 11:00 AM CT');
  assert.equal(kickoffText(null, '2026-12-24'), 'Coming up');
});
test('plays in plain words', () => {
  const t = (a, b) => assert.equal(cleanPlay(a), b);
  t("(01:00) Shotgun #20 M.Ford rush middle for 1 yard gain to the OSU20 (#59 T.Pome'e)", 'M. Ford rush middle for 1 yard gain to the OSU 20');
  t('(09:16) Shotgun #5 D.Purdie pass complete short left to #2 M.Jackson caught at LIB36, for 6 yards to the LIB36, out of bounds at LIB36',
    'D. Purdie pass complete short left to M. Jackson for 6 yards to the LIB 36');
  t('(06:12) #49 S.Crossan punt 43 yards to the UNM00, Touchback', 'S. Crossan punt 43 yards to the goal line, Touchback');
  t('Timeout Stanford, clock 00:11', 'Timeout Stanford');
  t('PENALTY LIB Delay Of Game  5 yards from UNM38 to UNM43. NO PLAY', 'Penalty on LIB: Delay Of Game 5 yards from UNM 38 to UNM 43.');
  t('David Sipe pass complete to Bo Ray for 8 yds for a TD', 'David Sipe pass complete to Bo Ray for 8 yds for a TD');
  // a name with a dot or a suffix goes whole (12-24: "thrown to TUL 36.Smith IV")
  t('(11:53) Shotgun #14 L.Sims pass incomplete short left to #80 T.Siddons thrown to TUL36 QB hurried by #45 E.Smith IV', 'L. Sims pass incomplete short left to T. Siddons thrown to TUL 36');
  t('(02:40) No Huddle-Shotgun #14 L.Sims pass incomplete short middle to #83 K.Frendt thrown to TUL01 broken up by #5 E.Shine QB hurried by #10 G.Henderson', 'L. Sims pass incomplete short middle to K. Frendt thrown to TUL 1 broken up by E. Shine');
  t('#1 A.Bo pass incomplete QB hurried by #45 E.Smith, Jr. PENALTY TUL Holding 10 yards from TUL30 to TUL20', 'A. Bo pass incomplete. Penalty on TUL: Holding 10 yards from TUL 30 to TUL 20');
  t(null, '');
});
test('a score that goes up is marked once, a correction is not', () => {
  const g = o => live({ game_id: 2, ...o });
  assert.doesNotMatch(scoreRow(g(), { now: 1000 }), /is-new/);
  assert.match(scoreRow(g({ away_pts: 7 }), { now: 2000 }), /is-new[\s\S]*Liberty[\s\S]*\+7/);
  assert.doesNotMatch(scoreRow(g({ away_pts: 7 }), { now: 20000 }), /is-new/);
  assert.doesNotMatch(scoreRow(g({ away_pts: 0 }), { now: 21000 }), /is-new/);
});
test('an old score says so and drops the ball, the down and the play', () => {
  const g = live({ game_id: 3, possession: 'home', down: '2nd & 5', last_play: 'rush', age: 300 });
  assert.ok(isStale(g));
  const h = scoreRow(g);
  assert.match(h, /Updated 5 min ago/);
  assert.doesNotMatch(h, /csb-ball|2nd|rush/);
  assert.ok(!isStale(live({ status_name: 'STATUS_HALFTIME', age: 600 })));
  assert.match(scoreRow({ ...g, age: 5 }), /csb-ball[\s\S]*2nd &amp; 5/);
});
test('a game that is not on right now takes one short row', () => {
  const t = h => h.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  assert.equal(t(scoreSlim({ away: 'San Diego State', home: 'UNLV', status: 'scheduled', kickoff: null }, { title: "Hawai'i Bowl" })), '|Hawai&#39;i Bowl|San Diego State at UNLV|Coming up|');
  assert.match(scoreSlim({ away: 'Louisiana', home: 'Tulane', away_pts: 24, home_pts: 27, period: 5, status: 'final' }), /<i>Louisiana 24<\/i>, Tulane 27[\s\S]*Final\/OT/);
});
