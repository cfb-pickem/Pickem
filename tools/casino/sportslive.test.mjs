// The in-game feed's decisions (tools/casino/sportslive/logic.mjs). Names and shapes are from real events of 2026-12-23.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sameTeam, homeOf, matchEvent, marketsOf, top, seen, mainLine, alive, closing, agree, pause, fair, chanceAt, take } from './sportslive/logic.mjs';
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

test('the two pages spell a school differently: one full match, the same nickname and the same start are enough', () => {
  const MIA = team('Miami Hurricanes', 'Hurricanes', 'Miami', 'MIA'), NCSU = team('NC State Wolfpack', 'Wolfpack', 'NC State', 'NCSU');
  const g = { league: 'cbb', start: '2026-12-30T01:00Z', home: MIA, away: NCSU };
  const e = (a, b, x) => ({ slug: 'cbb-ncst-mia-2026-12-29', gameId: 7, startTime: '2026-12-30T01:00:00Z', teams: [{ name: a, alias: null, abbreviation: 'x' }, { name: b, alias: null, abbreviation: 'y' }],
    markets: [{ sportsMarketType: 'moneyline', acceptingOrders: true, outcomes: JSON.stringify([a, b]), clobTokenIds: '["t1", "t2"]' }], ...x });
  const ok = e('North Carolina State Wolfpack', 'Miami Hurricanes');
  assert.equal(matchEvent(g, [ok], true)?.gameId, 7);
  assert.deepEqual(marketsOf(ok, g, true), [{ kind: 'ml', line: null, token: 't1', flip: true }]);          // the first price is the away team's
  assert.deepEqual(marketsOf(ok, { ...g, home: NCSU, away: MIA }, true), [{ kind: 'ml', line: null, token: 't1', flip: false }]);
  assert.equal(homeOf(e('Miami Hurricanes', 'North Carolina State Wolfpack'), g, true), 0);
  assert.equal(matchEvent(g, [e('Nevada Wolf Pack', 'Boise State Broncos')], true), null, 'nobody matches in full');
  assert.equal(matchEvent(g, [e('North Carolina State Wolfpack', 'Tulsa Golden Hurricane')], true), null, 'two near misses are not a match');
  assert.equal(matchEvent(g, [e('Clemson Tigers', 'Miami Hurricanes')], true), null, 'another opponent');
  assert.equal(matchEvent(g, [{ ...ok, startTime: '2026-12-31T01:00:00Z' }], true), null, 'another day');
  assert.equal(matchEvent(g, [ok, { ...ok, gameId: 8 }], true), null, 'two candidates');
  const T = team('Auburn Tigers', 'Tigers', 'Auburn', 'AUB'), U = team('Missouri Tigers', 'Tigers', 'Missouri', 'MIZ');
  assert.equal(homeOf(e('Mizzou Tigers', 'Auburn Tigers'), { home: T, away: U }, true), 1, 'the same nickname on both sides');
  assert.equal(homeOf(e('New York Football Giants', 'New York Jets'), { home: NYJ, away: team('New York Giants', 'Giants', 'New York', 'NYG') }, false), -1, 'the pros are spelled the same everywhere');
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

test('the main line follows the game: it stays put only while no other line is clearly closer to even', () => {
  const r = (line, bid) => ({ line, q: { bid, ask: bid + 0.01, at: 1 } });
  assert.equal(mainLine([r(-2.5, 0.53), r(-3.5, 0.5)], -2.5).line, -2.5);              // no flapping between two that are as good
  assert.equal(mainLine([r(-2.5, 0.63), r(-3.5, 0.5)], -2.5).line, -3.5);
  // 2026-12-24, Wyoming and Tulane: 59.5 stayed up at +122 / -157 for three minutes with 55.5 and 57.5 right there
  assert.equal(mainLine([r(55.5, 0.54), r(57.5, 0.475), r(59.5, 0.41)], 59.5).line, 57.5);
  assert.equal(mainLine([{ line: -3.5, q: { bid: 0.4, ask: 0.6, at: 1 } }, { line: 1.5, q: null }], -3.5), null);
});

const T0 = 1e9, read = (home, away, clock, x = {}) => ({ home, away, period: 2, clock, status: 'STATUS_IN_PROGRESS', detail: `${clock} - 2nd`, ...x });
const run = steps => steps.map(([sec, r]) => ({ sec, r })).reduce((g, { sec, r }) => { take(g, r, T0 + sec * 1000); return g; }, { league: 'cfb' });
test('a score goes up at once, and down only when it stays down', () => {
  let g = run([[0, read(10, 17, '6:41')]]);
  take(g, read(10, 24, '6:00'), T0 + 41000);
  assert.equal(g.away, 24); assert.equal(g.scoreAt, T0 + 41000); assert.ok(!g.doubt);
  take(g, read(10, 17, '6:00'), T0 + 44000);                                             // an old page, or a touchdown taken back
  assert.equal(g.away, 24, 'no jump back'); assert.ok(g.doubt);
  assert.equal(pause({ ...g, prices: 3, pmScore: null }, T0 + 80000 - 36000 + 21000), 'checking the score');
  take(g, read(10, 24, '5:58'), T0 + 47000); assert.ok(!g.doubt, 'it was an old page');
  take(g, read(10, 17, '5:58'), T0 + 70000); take(g, read(10, 17, '5:58'), T0 + 79000);
  assert.equal(g.away, 17, 'it stays down: taken back'); assert.equal(g.scoreAt, T0 + 79000); assert.ok(!g.doubt);
});
test('the clock shown never runs backwards or faster than time, and the real reading still closes betting', () => {
  // as ESPN sent it on 2026-12-24: 6:41, 2:40 for two minutes, 6:39, 6:41, 6:39
  const g = run([[0, read(10, 17, '6:41')], [105, read(10, 17, '2:40')]]);
  assert.equal(g.detail, '6:41 - 2nd'); assert.equal(g.clock, '2:40');
  take(g, read(10, 17, '6:39'), T0 + 125000); assert.equal(g.detail, '6:39 - 2nd');
  take(g, read(10, 17, '6:41'), T0 + 128000); assert.equal(g.detail, '6:39 - 2nd', 'two seconds back: wait for it');
  take(g, read(10, 17, '6:35'), T0 + 140000); assert.equal(g.detail, '6:35 - 2nd');
  take(g, read(10, 17, '6:50'), T0 + 143000); take(g, read(10, 17, '6:50'), T0 + 175000); assert.equal(g.detail, '6:50 - 2nd', 'the officials put time back');
  take(g, read(10, 17, '3:30'), T0 + 175000 + 200000); assert.equal(g.detail, '3:30 - 2nd', 'the feed was stuck: catch up at once');
  take(g, read(10, 17, '0:00', { status: 'STATUS_HALFTIME', detail: 'Halftime' }), T0 + 380000); assert.equal(g.detail, 'Halftime');
  take(g, read(10, 17, '15:00', { period: 3, detail: '15:00 - 3rd' }), T0 + 900000); assert.equal(g.detail, '15:00 - 3rd');
  assert.equal(pause({ ...run([[0, read(1, 0, '6:00', { period: 4 })], [5, read(1, 0, '1:50', { period: 4 })]]), prices: 3 }, T0 + 6000), 'almost over');
});
test('ESPN\'s two feeds have to say the same score before anyone can bet', () => {
  const g = { ...run([[0, read(10, 24, '6:00')]]), prices: 3, pmScore: null };
  assert.equal(pause({ ...g, board: [10, 24] }, T0 + 1000), null);
  assert.equal(pause({ ...g, board: [10, 17] }, T0 + 1000), 'checking the score');
  assert.equal(pause({ ...g, league: 'nba', home: 60, away: 58, board: [58, 58] }, T0 + 1000), null);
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

test('toMark: every loop wakes on the same marks, never at once and never late', async () => {
  const { toMark } = await import('./sportslive/logic.mjs');
  for (const step of [10000, 20000, 30000, 60000]) for (const now of [0, 1999, 2000, 2001, 61234, 1798212028721]) {
    const w = toMark(step, now);
    assert.ok(w > 0 && w <= step, `${step} ${now} ${w}`);
    assert.equal((now + w - 2000) % step, 0);
  }
});

test('nextRound: on the shared mark, and a round that ran long goes again at once', async () => {
  const { nextRound } = await import('./sportslive/logic.mjs');
  assert.equal((5700 + nextRound(3000, 5000, 5700) - 2000) % 3000, 0);
  assert.equal(nextRound(3000, 5000, 7900), 200);
  assert.equal(nextRound(3000, 5000, 11000), 200);
  for (let now = 5000; now < 8000; now += 37) assert.ok(nextRound(3000, 5000, now) >= 200 && nextRound(3000, 5000, now) <= 3000);
});
