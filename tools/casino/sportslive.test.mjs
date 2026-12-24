// The in-game feed's decisions (tools/casino/sportslive/logic.mjs). Names and shapes are from real events of 2026-12-23.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sameTeam, matchEvent, marketsOf, top, seen, mainLine, alive, closing, agree, pause, fair, chanceAt } from './sportslive/logic.mjs';
import { reading } from './sportslive/pregame.mjs';

const team = (displayName, name, location, abbreviation) => ({ displayName, name, location, shortDisplayName: location, abbreviation });
const UNLV = team('UNLV Rebels', 'Rebels', 'UNLV', 'UNLV'), SDSU = team('San Diego State Aztecs', 'Aztecs', 'San Diego State', 'SDSU');
const AUB = team('Auburn Tigers', 'Tigers', 'Auburn', 'AUB'), LSU = team('LSU Tigers', 'Tigers', 'LSU', 'LSU');
const NYJ = team('New York Jets', 'Jets', 'New York', 'NYJ');

test('teams match by nickname and school, never by nickname alone in college', () => {
  assert.ok(sameTeam({ name: "Runnin' Rebels", alias: 'UNLV' }, UNLV, true));
  assert.ok(sameTeam({ name: 'Idaho Vandals', alias: null }, team('Idaho Vandals', 'Vandals', 'Idaho', 'IDHO'), true));
  assert.ok(!sameTeam({ name: 'Tigers', alias: 'LSU' }, AUB, true));
  assert.ok(!sameTeam({ name: 'Tigers', alias: null }, AUB, true));
  assert.ok(!sameTeam({ name: 'Auburn Lions', alias: null }, AUB, true));
  assert.ok(sameTeam({ name: 'New York Jets', alias: 'Jets' }, NYJ, false));
  assert.ok(!sameTeam({ name: 'New York Giants', alias: 'Giants' }, NYJ, false));
  assert.ok(!sameTeam(undefined, NYJ, false) && !sameTeam({ name: '' }, NYJ, false));
});

const ml = { sportsMarketType: 'moneyline', acceptingOrders: true, outcomes: '["Aztecs", "Runnin\' Rebels"]', clobTokenIds: '["t1", "t2"]' };
const ev = x => ({ slug: 'cfb-sdst-unlv-2026-12-24', gameId: 9, startTime: '2026-12-25T00:00:00Z',
  teams: [{ name: 'Aztecs', alias: 'San Diego State', abbreviation: 'sdst' }, { name: "Runnin' Rebels", alias: 'UNLV', abbreviation: 'unlv' }], markets: [ml], ...x });
const game = { league: 'cfb', start: '2026-12-25T00:00Z', home: UNLV, away: SDSU };

test('an event is a game only with both teams, the league, the start time and one candidate', () => {
  assert.equal(matchEvent(game, [ev()], true)?.gameId, 9);
  assert.equal(matchEvent({ ...game, home: SDSU, away: UNLV }, [ev()], true)?.gameId, 9);   // sides swapped at a neutral site
  assert.equal(matchEvent(game, [ev({ startTime: '2026-12-26T00:00:00Z' })], true), null);  // the same teams, another day
  assert.equal(matchEvent(game, [ev(), ev({ gameId: 10 })], true), null);
  assert.equal(matchEvent(game, [ev({ slug: 'cwbb-sdst-unlv-2026-12-24' })], true), null);
  assert.equal(matchEvent({ ...game, away: AUB }, [ev()], true), null);
  assert.equal(matchEvent(game, [ev({ markets: [{ ...ml, sportsMarketType: 'props' }] })], true), null);
});

test('markets are turned to the ESPN home side; anything unclear is left out', () => {
  const sp = (names, line, x) => ({ sportsMarketType: 'spreads', acceptingOrders: true, outcomes: JSON.stringify(names), clobTokenIds: '["s1", "s2"]', line, ...x });
  const tot = line => ({ sportsMarketType: 'totals', acceptingOrders: true, outcomes: '["Over", "Under"]', clobTokenIds: '["o", "u"]', line });
  const got = marketsOf(ev({ markets: [ml, sp(['Aztecs', "Runnin' Rebels"], -3.5), sp(["Runnin' Rebels", 'Aztecs'], 7.5), sp(['Aztecs', 'Tigers'], -1.5),
    sp(['Aztecs', "Runnin' Rebels"], -3), sp(['Aztecs', "Runnin' Rebels"], -5.5, { acceptingOrders: false }), tot(51.5), tot(50)] }), game, true);
  assert.deepEqual(got, [
    { kind: 'ml', line: null, token: 't1', flip: true },
    { kind: 'spread', line: 3.5, token: 's1', flip: true },      // Aztecs -3.5 away is UNLV +3.5 at home
    { kind: 'spread', line: 7.5, token: 's1', flip: false },
    { kind: 'total', line: 51.5, token: 'o', flip: false }]);
});

test('the book: best prices with real size, seen from our side', () => {
  const b = { timestamp: '1000', bids: [{ price: '0.40', size: '900' }, { price: '0.44', size: '60' }, { price: '0.45', size: '5' }], asks: [{ price: '0.60', size: '10' }, { price: '0.47', size: '30' }, { price: '0.48', size: '30' }] };
  assert.deepEqual(top(b), { bid: 0.44, ask: 0.48, at: 1000 });
  assert.deepEqual(top({ bids: [], asks: null }), { bid: null, ask: null, at: 0 });
  const f = seen({ bid: 0.25, ask: 0.5, at: 1 }, true);
  assert.deepEqual(f, { bid: 0.5, ask: 0.75, at: 1 });
  assert.equal(seen({ bid: null, ask: 0.3, at: 1 }, false), null);
});

test('the main line sticks until it is lopsided, then moves to the closest to even', () => {
  const r = (line, bid) => ({ line, q: { bid, ask: bid + 0.01, at: 1 } });
  assert.equal(mainLine([r(-2.5, 0.58), r(-3.5, 0.5)], -2.5).line, -2.5);
  assert.equal(mainLine([r(-2.5, 0.63), r(-3.5, 0.5)], -2.5).line, -3.5);
  assert.equal(mainLine([{ line: -3.5, q: { bid: 0.4, ask: 0.6, at: 1 } }, { line: 1.5, q: null }], -3.5), null);
});

test('no betting at the very end', () => {
  assert.equal(closing('nfl', 4, '2:01'), null);
  assert.equal(closing('nfl', 4, '2:00'), 'almost over');
  assert.equal(closing('cfb', 5, '0:00'), 'overtime');
  assert.equal(closing('nba', 4, '1:01'), null);
  assert.equal(closing('nba', 4, '58.3'), 'almost over');
  assert.equal(closing('nba', 3, '0.0'), null);
  assert.equal(closing('cbb', 2, '0:45'), 'almost over');
  assert.equal(closing('cbb', 3, '4:00'), 'overtime');
  assert.equal(closing('nfl', 0, '0:00'), 'waiting for the clock');
  assert.equal(closing('nfl', 4, ''), 'waiting for the clock');
});

test('what pauses a game', () => {
  const now = 1e9, g = { league: 'cfb', period: 2, clock: '8:00', espnAt: now - 1000, home: 14, away: 7, pmScore: [14, 7], ml: { bid: 0.6, ask: 0.61, at: now - 500 }, prices: 3, ref: 0.6 };
  assert.equal(pause(g, now), null);
  assert.equal(pause({ ...g, pmScore: null, ref: null }, now), null);
  assert.equal(pause({ ...g, espnAt: now - 40000 }, now), 'score feed is behind');
  assert.equal(pause({ ...g, scoreAt: now - 5000 }, now), 'just scored');
  assert.equal(pause({ ...g, scoreAt: now - 25000 }, now), null);
  assert.equal(pause({ ...g, pmScore: [21, 7] }, now), 'checking the score');               // the market has the touchdown, ESPN not yet
  assert.equal(pause({ ...g, league: 'nba', home: 60, away: 58, pmScore: [62, 58] }, now), null);
  assert.equal(pause({ ...g, league: 'nba', home: 60, away: 58, pmScore: [66, 58] }, now), 'checking the score');
  assert.equal(pause({ ...g, prices: 0 }, now), 'no price');
  assert.equal(pause({ ...g, ref: 0.4 }, now), 'two feeds disagree');
  assert.equal(agree({ ...g, pmScore: [14, 8] }), false);
});

test('a price has to be newer than the last score', () => {
  const q = at => ({ bid: 0.4, ask: 0.41, at }), now = 1e9;
  assert.ok(alive(q(now - 80000), null, now));
  assert.equal(alive(q(now - 95000), null, now), null);
  assert.equal(alive(q(now - 5000), now - 3000, now), null);
  assert.equal(alive({ bid: 0.4, ask: null, at: now }, null, now), null);
});

test('two prices to one chance', () => {
  assert.equal(fair('-110', '-110'), 0.5);
  assert.ok(Math.abs(fair('+150', '-180') - 0.3836) < 1e-3);
  assert.equal(fair('OFF', '-110'), null);
});

test('the market\'s chance for exactly our line: on it, between two, whole numbers, and nothing when it can\'t say', () => {
  const r = (line, bid, ask) => ({ line, q: { bid, ask } });
  assert.equal(chanceAt([r(null, 0.60, 0.62)], 'ml', null), 0.61);
  assert.equal(chanceAt([r(-3.5, 0.48, 0.50), r(-2.5, 0.54, 0.56)], 'spread', -3.5), 0.49);
  assert.equal(chanceAt([r(44.5, 0.54, 0.56), r(46.5, 0.48, 0.50)], 'total', 45.5), 0.52);        // a ladder two points apart
  // -3: wins 49%, pushes 6%, so 52.1% when it doesn't push
  assert.equal(chanceAt([r(-3.5, 0.48, 0.50), r(-2.5, 0.54, 0.56)], 'spread', -3), 0.5213);
  assert.equal(chanceAt([r(44.5, 0.50, 0.52), r(45.5, 0.47, 0.49)], 'total', 45), 0.4948);
  assert.equal(chanceAt([r(-3.5, 0.40, 0.55)], 'spread', -3.5), null, 'too wide');
  assert.equal(chanceAt([r(-3.5, 0.48, 0.50)], 'spread', -7.5), null, 'nothing around it');
  assert.equal(chanceAt([r(-9.5, 0.3, 0.32), r(-3.5, 0.48, 0.50)], 'spread', -6.5), null, 'too far apart');
  assert.equal(chanceAt([], 'ml', null), null);
  const g = { id: '7', home_id: '1', spread: '-3.5', total: null, markets: [{ kind: 'ml', line: null, token: 'm', flip: true }, { kind: 'spread', line: -3.5, token: 's', flip: false }] };
  assert.deepEqual(reading(g, new Map([['m', { bid: 0.3, ask: 0.32, at: 1 }], ['s', { bid: 0.48, ask: 0.5, at: 1 }]]), 40), { id: '7', home_id: '1', age: 40, ml: 0.69, spread: [-3.5, 0.49], total: null });
  assert.ok(sameTeam({ name: 'Hurricanes', alias: 'Miami (FL)' }, team('Miami Hurricanes', 'Hurricanes', 'Miami', 'MIA'), true));
  assert.ok(!sameTeam({ name: 'RedHawks', alias: 'Miami (OH)' }, team('Miami Hurricanes', 'Hurricanes', 'Miami', 'MIA'), true));
});
