// What the market pays for a line on an open ticket (tools/casino/sportslive/cashlogic.mjs, cash.mjs). Run: node --test tools/casino/cashout.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladder, between, worth } from './sportslive/cashlogic.mjs';
import { cash, price, near, held_ } from './sportslive/cash.mjs';

const T = 1e12, q = (bid, ask, at = T) => ({ bid, ask, at }), O = { wide: 0.05, err: 0.02 };
const S = (line, bid, ask, at) => ({ kind: 'spread', line, q: q(bid, ask, at) }), M = (bid, ask, at) => ({ kind: 'ml', line: null, q: q(bid, ask, at) }), U = (line, bid, ask, at) => ({ kind: 'total', line, q: q(bid, ask, at) });

test('both sides of a line are what a seller gets, never the asking price', () => {
  const rows = [S(-3.5, 0.50, 0.52)];
  assert.deepEqual(worth(rows, { market: 'spread', pick: 'home', line: -3.5 }, O), { win: 0.5, safe: 0.5 });
  assert.deepEqual(worth(rows, { market: 'spread', pick: 'away', line: 3.5 }, O), { win: 0.48, safe: 0.48 });
  assert.deepEqual(worth([U(45.5, 0.48, 0.50)], { market: 'total', pick: 'under', line: 45.5 }, O), { win: 0.5, safe: 0.5 });
});
test('a line leans on its neighbours: a harder line\'s buyer and an easier line\'s seller count', () => {
  const rows = [S(-4.5, 0.47, 0.49), S(-3.5, 0.10, null), S(-2.5, 0.50, 0.51)];
  assert.deepEqual(ladder(rows, 'spread', -3.5), { bid: 0.47, ask: 0.51 });
  assert.equal(worth(rows, { market: 'spread', pick: 'home', line: -3.5 }, O).win, 0.47);
  // totals run the other way: over 47.5 is harder than over 45.5
  assert.deepEqual(ladder([U(47.5, 0.44, 0.46), U(43.5, 0.55, 0.57)], 'total', 45.5), { bid: 0.44, ask: 0.57 });
});
test('the winner sits between -0.5 and +0.5', () => {
  const rows = [M(0.60, 0.61), S(-1.5, 0.57, 0.58), S(1.5, 0.63, 0.64)];
  assert.equal(worth(rows, { market: 'ml', pick: 'home' }, O).win, 0.6);
  assert.equal(worth(rows, { market: 'ml', pick: 'away' }, O).win, 0.39);
  assert.equal(worth([S(-1.5, 0.57, 0.58), S(1.5, 0.59, 0.6)], { market: 'ml', pick: 'home' }, O).win, 0.57);   // no winner book: from the spreads
});
test('whole numbers price the win and the push apart', () => {
  const rows = [S(-3.5, 0.44, 0.45), S(-2.5, 0.53, 0.54)];
  assert.deepEqual(worth(rows, { market: 'spread', pick: 'home', line: -3 }, O), { win: 0.44, safe: 0.53 });
  assert.deepEqual(worth(rows, { market: 'spread', pick: 'away', line: 3 }, O), { win: 0.46, safe: 0.55 });
  assert.deepEqual(worth([U(44.5, 0.55, 0.56), U(45.5, 0.50, 0.51)], { market: 'total', pick: 'over', line: 45 }, O), { win: 0.5, safe: 0.55 });
});
test('a thin line is read between two good ones, on the low side, inside its own book', () => {
  const rows = [S(-5.5, 0.40, 0.41), S(-3.5, 0.30, 0.90), S(-0.5, 0.58, 0.59)], leg = { market: 'spread', pick: 'home', line: -3.5 };
  const mid = between(rows, 'spread', -3.5), w = worth(rows, leg, O).win;
  assert.ok(mid > 0.46 && mid < 0.49);
  assert.ok(Math.abs(w - (mid - 0.03)) < 0.001);
  const away = worth(rows, { ...leg, pick: 'away', line: 3.5 }, O).win;
  assert.ok(w + away < 1 - 0.05, 'both sides together never fetch a whole chip');
  assert.equal(worth([S(-6.5, 0.40, 0.41), S(-3.5, 0.2, 0.9), S(-0.5, 0.58, 0.59)], leg, O), null, 'more than 5 points apart');
  assert.equal(worth(rows, leg, { ...O, err: null }), null, 'football in play: its own book or nothing');
  assert.equal(worth([S(-3.5, 0.2, 0.9), S(-0.5, 0.58, 0.59)], leg, O), null, 'only one neighbour');
});
test('no price: empty, crossed, or left over from before the play', () => {
  const leg = { market: 'spread', pick: 'home', line: -3.5 };
  assert.equal(worth([], leg, O), null);
  assert.equal(worth([S(-4.5, 0.60, 0.62), S(-3.5, 0.50, 0.51)], leg, O), null, 'crossed');
  assert.equal(worth([S(-3.5, 0.50, 0.51, T - 1000)], leg, { ...O, oldest: T }), null, 'old');
  assert.equal(worth([U(45.5, 0.5, 0.51)], leg, O), null, 'a total says nothing about a spread');
});
test('sure things and long shots', () => {
  assert.equal(worth([M(0.985, null)], { market: 'ml', pick: 'home' }, O).win, 0.985);
  assert.equal(worth([M(0.985, null)], { market: 'ml', pick: 'away' }, O).win, 0, 'nobody pays for it');
  assert.equal(worth([M(null, 0.02)], { market: 'ml', pick: 'away' }, O).win, 0.98);
  assert.equal(worth([M(0.91, null)], { market: 'ml', pick: 'home' }, O).win, 0.91, 'a tenth under a sure thing is close enough');
  assert.equal(worth([M(0.5, null)], { market: 'ml', pick: 'home' }, O), null);
});

const NOW = T, game = o => ({ league: 'cfb', home: 14, away: 7, espnAt: NOW - 1000, status: 'STATUS_IN_PROGRESS', q: {}, ...o });
const mk = [{ kind: 'ml', line: null, token: 'm', flip: false }, { kind: 'spread', line: -3.5, token: 's', flip: false }, { kind: 'total', line: 45.5, token: 't', flip: false }];
const books = new Map([['m', q(0.6, 0.61, NOW - 5000)], ['s', q(0.5, 0.52, NOW - 5000)], ['t', q(0.48, 0.5, NOW - 5000)]]);
const want = o => ({ g: '1', m: 'ml', p: 'home', l: null, league: 'cfb', home_id: 'H', away_id: 'A', ...o });
const x = o => ({ g: game(), markets: mk, home_id: 'H', state: 'in', started: true, pm: null, ...o });

test('a row for the database', () => {
  assert.deepEqual(price(want(), x(), books, NOW), { g: '1', m: 'ml', p: 'home', l: null, home_id: 'H', home: 14, away: 7, win: 0.6, safe: 0.6 });
  // our home team is the feed's away team: sides, line and score all turn round
  const r = price(want({ m: 'spread', p: 'away', l: -3.5, home_id: 'A', away_id: 'H' }), x(), books, NOW);
  assert.deepEqual([r.win, r.home, r.away, r.home_id], [0.5, 7, 14, 'A']);
  assert.equal(price(want({ m: 'total', p: 'under', l: 45.5, home_id: 'A' }), x(), books, NOW).win, 0.5, 'totals don\'t turn');
});
test('why there is no price', () => {
  assert.equal(price(want(), x({ state: 'post', g: null }), books, NOW).why, 'final');
  assert.equal(price(want(), x({ markets: null }), books, NOW).why, 'no price for this game');
  assert.equal(price(want(), x({ g: game({ scoreAt: NOW - 5000 }) }), books, NOW).why, 'just scored');
  assert.equal(price(want(), x({ g: game({ scoreAt: NOW - 25000 }) }), books, NOW).win, 0.6);
  assert.equal(price(want(), x({ g: game({ scoreAt: NOW - 25000 }) }), new Map([['m', q(0.6, 0.61, NOW - 26000)]]), NOW).why, 'no price', 'a book from before the touchdown');
  assert.equal(price(want(), x({ pm: { h: 14, a: 14 } }), books, NOW).why, 'checking the score');
  assert.equal(price(want(), x({ g: game({ espnAt: NOW - 40000 }) }), books, NOW).why, 'score feed is behind');
  assert.equal(held_(game({ q: { ml: q(0.6, 0.61) }, refP: 0.3, refAt: NOW }), null, NOW), 'two feeds disagree');
  assert.equal(held_(game({ board: [0, 99] }), null, NOW), 'checking the score');   // ESPN's own two feeds
  assert.equal(held_(game({ doubt: true }), null, NOW), 'checking the score');
  assert.equal(price(want(), x({ g: game({ period: 4, clock: '0:30' }) }), books, NOW).win, 0.6, 'open in the last minutes');
});
test('orders may rest at halftime and before a game, not while it is played', () => {
  const old = new Map([['m', q(0.6, 0.61, NOW - 300000)]]);
  assert.equal(price(want(), x(), old, NOW).why, 'no price');
  assert.equal(price(want(), x({ g: game({ status: 'STATUS_HALFTIME' }) }), old, NOW).win, 0.6);
  assert.equal(price(want(), x({ g: null, state: 'pre', started: false }), old, NOW).win, 0.6);
  assert.equal(price(want(), x({ g: null, state: 'pre', started: true }), old, NOW).why, 'no price', 'late to start: live rules');
});
test('only the lines that matter are read', () => {
  const lad = [-20.5, -7.5, -3.5, 3.5, 20.5].map(line => ({ kind: 'spread', line })).concat([{ kind: 'ml', line: null }, { kind: 'total', line: 45.5 }]);
  assert.deepEqual(near(lad, want({ m: 'spread', p: 'home', l: -7.5 }), false).map(m => m.line), [-7.5, -3.5, null]);
  assert.deepEqual(near(lad, want({ m: 'spread', p: 'away', l: 7.5 }), false).map(m => m.line), [-7.5, -3.5, null]);
  assert.deepEqual(near(lad, want({ m: 'spread', p: 'away', l: -7.5 }), true).map(m => m.line), [-7.5, -3.5, null]);
  assert.deepEqual(near(lad, want({ m: 'total', p: 'over', l: 44 }), false).map(m => m.kind), ['total']);
});
test('the loop prices an open ticket, round after round, somebody on the tab or not', async t => {
  t.mock.method(globalThis, 'setTimeout', f => setImmediate(f));
  for (const here of [true, false]) {
    const pushes = [], logs = [], line = want({ start: new Date(Date.now() + 3600000).toISOString() });
    await cash({
      get: async (u, { body }) => body.map(b => ({ asset_id: b.token_id, timestamp: String(Date.now()), bids: [{ price: '0.60', size: '5000' }], asks: [{ price: '0.61', size: '5000' }] })),
      quiet: (k, p) => p, log: (...a) => logs.push(a), games: new Map(), states: new Map(), found: new Map([['1', { home_id: 'H', markets: mk }]]), held: { games: [] }, pmScores: new Map(),
      push: async p => { pushes.push(p.rows); return { want: [line], asks: 0, near: here }; }, rounds: 3,
    });
    assert.deepEqual(logs, []);
    assert.deepEqual(pushes.map(r => r.map(x => x.win)), [[], [0.6], [0.6]]);
  }
});
