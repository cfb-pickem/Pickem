// tools/casino/sports.test.mjs: the Sportsbook slip's arithmetic and words (js/casino/sportsLogic.js).
// The payout numbers are the same hand-worked ones as sql/sportsbook.test.sql: page and server must agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mostStake, payout, quote, pickText, toggle, requote, take, pauseText, byDay, gameText, spreadText, priceText, standing, agoText, moved } from '../../js/casino/sportsLogic.js';

test('payouts match the server, rounded down', () => {
  for (const [stake, prices, want] of [[100, [-110], 190], [110, [-110], 210], [100, [150], 250], [100, [-358], 127], [100, [100], 200],
    [1, [-200], 1], [100, [-110, 150], 477], [1000, [-110, -110, -110], 6957], [1331, [-110, -110, -110], 9261],
    [100, [-110, -110, -110, -110, -110, -110], 4841]]) assert.equal(payout(stake, prices), want, `${stake} ${prices}`);
});

const g = { id: 1, home: 'Bears', away: 'Packers', spread: { line: -3.5, home: -105, away: -115 }, total: { line: 48.5, over: -110, under: -112 }, ml: { home: -180, away: 150 } };
test('each side sees the line from its own point of view', () => {
  assert.deepEqual(quote(g, 'spread', 'home'), { line: -3.5, price: -105 });
  assert.deepEqual(quote(g, 'spread', 'away'), { line: 3.5, price: -115 });
  assert.deepEqual(quote(g, 'total', 'under'), { line: 48.5, price: -112 });
  assert.deepEqual(quote(g, 'ml', 'away'), { line: null, price: 150 });
  assert.equal(quote({ ...g, ml: null }, 'ml', 'away'), null);
  assert.equal(Object.is(quote({ ...g, spread: { line: 0, home: 100, away: -120 } }, 'spread', 'away').line, 0), true, 'no minus zero');
  assert.equal(pickText({ market: 'spread', pick: 'away', line: 3.5 }, g), 'Packers +3.5');
  assert.equal(pickText({ market: 'ml', pick: 'home' }, g), 'Bears to win');
  assert.equal(pickText({ market: 'total', pick: 'over', line: 48.5 }, g), 'Over 48.5');
  assert.equal(spreadText(0), 'PK'); assert.equal(priceText(150), '+150'); assert.equal(priceText(-110), '-110');
});

test('the slip: one pick per game, six at most', () => {
  const a = { game: 1, market: 'spread', pick: 'home', line: -3.5, price: -105 };
  let s = toggle([], a);
  assert.equal(s.length, 1);
  s = toggle(s, { ...a, pick: 'away', line: 3.5, price: -115 });
  assert.deepEqual([s.length, s[0].pick], [1, 'away'], 'the other side replaces it');
  assert.deepEqual(toggle(s, s[0]), [], 'the same tap takes it off');
  for (let i = 2; i <= 6; i++) s = toggle(s, { ...a, game: i });
  assert.equal(s.length, 6);
  assert.equal(toggle(s, { ...a, game: 7 }), null);
});

test('a moved line shows what it was; a closed game is marked', () => {
  const s = [{ game: 1, market: 'spread', pick: 'home', line: -3.5, price: -105 }, { game: 2, market: 'ml', pick: 'home', line: null, price: -150 }];
  const r = requote(s, l => (l.game === 1 ? { line: -4, price: -110 } : null));
  assert.deepEqual(r[0], { ...s[0], line: -4, price: -110, closed: false, was: { line: -3.5, price: -105 } });
  assert.equal(r[1].closed, true);
  assert.equal(requote(s, l => ({ line: l.line, price: l.price }))[0], s[0], 'nothing moved: untouched');
});

test('days and scores', () => {
  const now = new Date(2026, 11, 24, 10).getTime();
  assert.deepEqual(byDay([{ start_at: new Date(2026, 11, 24, 19) }, { start_at: new Date(2026, 11, 25, 12) }, { start_at: new Date(2026, 11, 26, 12) }], now).map(d => d.label),
    ['Today', 'Tomorrow', 'Saturday, Dec 26']);
  const l = { away: 'Packers', home: 'Bears', away_abbr: 'GB', home_abbr: 'CHI', start_at: new Date(2026, 11, 25, 12), status: 'pre', home_score: null, away_score: null };
  assert.equal(gameText(l), 'GB at CHI, Fri, Dec 25, 12:00 PM');
  assert.equal(gameText({ ...l, status: 'in', away_score: 7, home_score: 3, detail: '4:12 - 2nd' }), 'GB 7, CHI 3 (4:12 - 2nd)');
  assert.equal(gameText({ ...l, status: 'final', away_score: 7, home_score: 3 }), 'GB 7, CHI 3 (final)');
  assert.equal(gameText({ ...l, status: 'off' }), 'GB at CHI: called off');
});

test('where a leg stands while the game is on', () => {
  const l = { status: 'in', home_score: 10, away_score: 7, result: null }, say = x => { const s = standing({ ...l, ...x }); return s && `${s.kind}: ${s.text}`; };
  assert.equal(say({ market: 'spread', pick: 'home', line: -3.5 }), 'lose: Losing');
  assert.equal(say({ market: 'spread', pick: 'away', line: 3.5 }), 'win: Winning');
  assert.equal(say({ market: 'spread', pick: 'home', line: -3 }), 'even: Tied with the line');
  assert.equal(say({ market: 'ml', pick: 'home', line: null }), 'win: Winning');
  assert.equal(say({ market: 'total', pick: 'over', line: 48.5 }), 'even: Needs 32 more', '17 + 32 = 49');
  assert.equal(say({ market: 'total', pick: 'over', line: 48 }), 'even: Needs 32 more', '48 would push');
  assert.equal(say({ market: 'total', pick: 'over', line: 16.5 }), 'win: Winning');
  assert.equal(say({ market: 'total', pick: 'under', line: 48.5 }), 'win: Winning, 31 to spare', '17 + 31 = 48');
  assert.equal(say({ market: 'total', pick: 'under', line: 16.5 }), 'lose: Losing');
  assert.equal(say({ market: 'spread', pick: 'home', line: -3.5, status: 'final' }), 'lose: Lost');
  assert.equal(say({ market: 'ml', pick: 'home', status: 'final' }), 'win: Won, paying soon');
  assert.equal(say({ market: 'ml', pick: 'home', status: 'pre', home_score: null, away_score: null }), null);
  assert.equal(say({ market: 'ml', pick: 'home', result: 'win' }), null, 'settled: the result says it');
});

test('ages and moved lines', () => {
  const t0 = Date.now(), at = s => agoText(new Date(t0 - s * 1000).toISOString(), t0);
  assert.deepEqual([3, 42, 100, 1500, 7200, -5].map(at), ['just now', '40 sec ago', '2 min ago', '25 min ago', '2 hr ago', 'just now']);
  assert.deepEqual([...moved([g], [{ ...g, spread: { ...g.spread, line: -4 }, ml: { home: -180, away: 145 } }])], ['1 spread home', '1 spread away', '1 ml away']);
  assert.equal(moved([g], [g, { ...g, id: 2 }]).size, 0, 'a new game has not moved');
});

test('a live pick is a bet of its own, and its price just follows the market', () => {
  const pre = { game: 1, market: 'ml', pick: 'home', line: null, price: -110 }, live = { game: 5, market: 'spread', pick: 'away', line: 3.5, price: -118, live: true };
  assert.deepEqual(take([pre, { ...pre, game: 2 }], live), [live], 'replaces a parlay');
  assert.deepEqual(take([live], live), [], 'the same tap takes it off');
  assert.deepEqual(take([live], { ...live, pick: 'home' }), [{ ...live, pick: 'home' }]);
  assert.deepEqual(take([live], pre), [pre], 'and a pregame pick replaces it');
  assert.equal(take([pre], { ...pre, game: 2 }).length, 2, 'pregame picks still make a parlay');
  const [a] = requote([live], () => ({ line: 3.5, price: -125 }));
  assert.equal(a.price, -125); assert.equal(a.was, undefined);
  const [b] = requote([live], () => ({ line: 6.5, price: -110 }));
  assert.deepEqual(b.was, { line: 3.5, price: -118 }, 'another line is said out loud');
  const [c] = requote([live], () => null);
  assert.equal(c.closed, true);
  assert.equal(requote([c], () => ({ line: 3.5, price: -118 }))[0].closed, false, 'and it opens again by itself');
});

test('why a live game is paused', () => {
  assert.equal(pauseText('off'), ''); assert.equal(pauseText(null), ''); assert.equal(pauseText('no price for this game'), '');
  assert.match(pauseText('just scored'), /scored/); assert.match(pauseText('overtime'), /overtime/);
  assert.match(pauseText('two feeds disagree'), /fresh price/); assert.match(pauseText('no fresh price'), /fresh price/);
});

test('mostStake: the biggest stake a ticket can still pay, to the chip', () => {
  for (const prices of [[-110], [-170], [150], [150, -110, -110], [-10000], [2400, 2400, 2400, 2400]]) {
    const s = mostStake(1000000, prices);
    assert.ok(payout(s, prices) <= 1000000 && payout(s + 1, prices) > 1000000, `${prices}: ${s}`);
  }
});
