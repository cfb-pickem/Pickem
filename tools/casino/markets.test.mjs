// tools/casino/markets.test.mjs: the big board's reader (tools/casino/markets/logic.mjs) and words (js/casino/marketsLogic.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, unfit, rankAll, top, result, settling, shelf } from './markets/logic.mjs';
import { whenText, pickName, pctText, missText, ticketNote } from '../../js/casino/marketsLogic.js';

const NOW = +new Date('2026-12-24T12:00:00Z');
const row = (x = {}, e = {}) => ({ id: '1', conditionId: '0xc', question: 'Will the Lions win the title?', outcomes: '["Yes", "No"]', clobTokenIds: '["11", "22"]', description: 'Pays if they do.',
  endDate: '2027-02-10T00:00:00Z', active: true, closed: false, archived: false, acceptingOrders: true, enableOrderBook: true, volumeNum: 5000, volume24hr: 900, groupItemTitle: 'Lions', groupItemThreshold: '3', negRisk: true,
  tags: [{ slug: 'nfl' }], events: [{ id: '7', title: 'Pro football champion', slug: 'champion', negRisk: true }], ...x, ...(x.events ? {} : { events: [{ id: '7', title: 'Pro football champion', slug: 'champion', negRisk: true, ...e }] }) });
const said = (question, tags = ['politics'], description = 'Pays if so.') => read(row({ question, description, groupItemTitle: '', tags: tags.map(slug => ({ slug })) }, { title: question }), NOW);

test('a good question comes through whole', () => {
  const q = read(row(), NOW);
  assert.deepEqual([q.id, q.cond, q.tokens, q.event, q.label, q.sides, q.cat, q.one, q.rule, q.order], ['1', '0xc', ['11', '22'], '7', 'Lions', ['Yes', 'No'], 'football', true, 'Pays if they do.', 3]);
  assert.equal(q.ends, '2027-02-10T00:00:00.000Z');
});
test('not a question we can bet on', () => {
  for (const [x, e] of [[{ closed: true }], [{ acceptingOrders: false }], [{ active: false }], [{ archived: true }], [{ umaResolutionStatus: 'proposed' }], [{ umaResolutionStatuses: '["proposed"]' }], [{ resolutionStatus: 'proposed' }], [{ negRiskOther: true }],
    [{ outcomes: '["A","B","C"]' }], [{ clobTokenIds: '["1"]' }], [{ endDate: null }], [{ volume24hr: 499 }], [{ volume24hr: null }], [{ endDate: '2026-12-24T11:00:00Z' }], [{ description: '' }], [{ tags: [] }], [{ tags: [{ slug: 'brand-new-tag' }] }], [{ groupItemTitle: 'Person B' }], [{ groupItemTitle: 'Another team' }],
    [{ gameStartTime: '2026-12-24 11:59:00+00' }], [{ question: 'Bitcoin up or down?' }, { title: 'Bitcoin Up or Down' }]]) assert.ok(read(row(x, e), NOW).skip, JSON.stringify(x));
});
test('nothing on a game the Games board has, not even a prop; other games need a start time', () => {
  const m = (slug, tag, x = {}) => read(row({ question: 'A vs. B', gameStartTime: '2026-12-26 01:00:00+00', tags: [{ slug: tag }, { slug: 'sports' }], sportsMarketType: 'moneyline', ...x }, { slug, gameId: 5, title: 'A vs. B' }), NOW);
  for (const [s, t] of [['nfl-det-chi-2026-12-26', 'nfl'], ['cfb-osu-mich-2026-12-26', 'cfb'], ['nba-chi-bos-2026-12-26', 'nba'], ['cbb-duke-unc-2026-12-26', 'cbb']]) { assert.match(m(s, t).skip, /Games board/); assert.match(m(s, t, { sportsMarketType: 'first_half_totals' }).skip, /Games board/); }
  assert.equal(m('epl-che-cov-2026-12-26', 'soccer').starts, '2026-12-26T01:00:00.000Z');
  assert.match(m('epl-che-cov-2026-12-26', 'soccer', { gameStartTime: null }).skip, /start time/);
});
test('left out: deaths, war, terror, disasters, sex, crimes, private lives', () => {
  for (const q of ['Will X die in 2026?', 'Will the ayatollah be assassinated?', 'US x Iran ceasefire by March?', 'Will Israel strike Lebanon?', 'Russia captures Kupiansk?', 'Will there be a terrorist attack at the final?', 'Magnitude 7 earthquake by June?',
    'Will a hurricane make landfall?', 'New pandemic in 2027?', 'Will the couple divorce?', 'Is she pregnant?', 'Will he be arrested?', 'Will he be found guilty?', 'Epstein files released?', 'Will the CEO be sentenced?', 'Will X say the N-word?', 'Plane crash in January?',
    'Will he leave office before 2027?', 'Putin out by June?', 'CEO resigned or removed by June?', 'Jensen Huang resigned or removed & Nvidia above $4T end of 2026?', 'Another board member announced resignation by June?', 'De facto leader of X at the end of 2026?', 'France declares state of emergency by May?', 'Milei out as President before 2027?', '25th Amendment invoked?', 'Will she get cancer?', 'Will they get engaged?', 'Will Trump be impeached?', 'Will Maduro be captured?']) assert.ok(said(q).bad, q);
  for (const t of ['geopolitics', 'israel', 'ukraine', 'military-strikes', 'epstein', 'earthquakes', 'pandemics', 'celebrity-relationships']) assert.ok(said('A harmless headline?', ['politics', t]).bad, t);
  assert.ok(said('Who wins the primary?', ['politics'], 'If the candidate dies, this resolves to No.').bad, 'a rule that pays on a death');
  assert.ok(said('Who WÍLL be Ássassinated?').bad, 'accents and capitals');
});
test('and not what only sounds like it', () => {
  for (const [q, ...t] of [['Will the Carolina Hurricanes win the Stanley Cup?', 'nhl'], ['Will Ole Miss Rebels make the playoff?', 'cfb'], ['Fed decision in January?', 'economy'], ['Which movie wins Best Picture?', 'movies'], ['Who will be the next minister of foreign affairs?', 'politics'], ['How much snow in Chicago this week?', 'weather']]) assert.ok(!said(q, t).skip, `${q}: ${said(q, t).skip}`);
});
test('questions about a betting market itself are out', () => assert.match(said('Presidential odds leader on December 31?').skip, /market itself/));
test('no brand, no links in what we show', () => {
  const q = read(row({ description: 'See [the page](https://x.com/a) on Polymarket.com. **Pays** if so.\n\n\nOk' }), NOW);
  assert.equal(q.rule, 'See the page on the market. Pays if so.\nOk');
});
test('order: busy first, repeats pushed down', () => {
  const q = (event, title, day, tags = []) => ({ id: event, event, title, day, tags });
  const r = rankAll([q('a', 'Price of X on May 1?', 100), q('b', 'Price of X on May 2?', 98), q('c', 'Price of X on May 3?', 96), q('d', 'Best Picture', 60), q('e', 'Daily thing', 90, ['hide-from-new'])]).sort((a, b) => b.rank - a.rank).map(x => x.event);
  assert.deepEqual(r, ['a', 'd', 'b', 'c', 'e']);
});
test('a price needs money behind it', () => {
  const b = { bids: [{ price: '0.40', size: '10' }, { price: '0.39', size: '500' }, { price: '0.01', size: '9999' }], asks: [{ price: '0.99', size: '1000' }, { price: '0.42', size: '200' }, { price: '0.41', size: '1' }] };
  assert.deepEqual(top(b), { bid: 0.39, ask: 0.42 });
  assert.deepEqual(top({ bids: [], asks: [{ price: '0.5', size: '10' }] }), { bid: null, ask: null });
  assert.deepEqual(top(null), { bid: null, ask: null });
});
test('a result is final only when both services say so', () => {
  const g = (x = {}) => ({ conditionId: '0xc', clobTokenIds: '["11","22"]', active: true, closed: true, umaResolutionStatus: 'resolved', outcomePrices: '["1","0"]', ...x });
  const c = (a, b, x = {}) => ({ condition_id: '0xc', closed: true, tokens: [{ token_id: '11', winner: a }, { token_id: '22', winner: b }], ...x });
  const is = (gg, cc, want) => assert.deepEqual(result(gg, cc, '0xc', '11'), want);
  is(g(), c(true, false), { state: 'final', value: 1 }); is(g({ outcomePrices: '["0","1"]' }), c(false, true), { state: 'final', value: 0 });
  is(g({ outcomePrices: '["0.5","0.5"]' }), c(false, false), { state: 'final', value: 0.5 });
  is(g({ umaResolutionStatus: null, resolutionStatus: 'resolved' }), c(true, false), { state: 'final', value: 1 });
  for (const [gg, cc] of [[g(), c(false, true)], [g(), c(false, false)], [g(), null], [g(), c(true, false, { closed: false })], [g({ outcomePrices: '["0.9995","0.0005"]' }), c(true, false)], [g({ outcomePrices: '["0.7","0.7"]' }), c(false, false)], [g({ outcomePrices: '' }), c(true, false)],
    [g({ closed: true, umaResolutionStatus: 'proposed' }), c(true, false)], [g({ closed: false, umaResolutionStatus: 'proposed' }), c(true, false)], [g({ closed: true, umaResolutionStatus: null }), null]]) is(gg, cc, { state: 'proposed' });
  is(g({ closed: false, umaResolutionStatus: 'disputed' }), null, { state: 'disputed' });
  is(g({ closed: false, umaResolutionStatus: null, outcomePrices: '["0.9999","0.0001"]' }), null, { state: 'open' });
  is(null, null, { state: 'missing' }); is(g({ conditionId: '0xd' }), c(true, false), { state: 'missing' }); is(g({ clobTokenIds: '["22","11"]' }), c(true, false), { state: 'missing' }); is(g({ closed: false, umaResolutionStatus: null, archived: true }), null, { state: 'missing' });
});
test('the question again, right before a bet goes in', () => {
  const ok = { active: true, closed: false, acceptingOrders: true, umaResolutionStatuses: '[]' };
  assert.equal(settling(ok), null);
  for (const x of [null, { ...ok, closed: true }, { ...ok, acceptingOrders: false }, { ...ok, umaResolutionStatus: 'proposed' }, { ...ok, umaResolutionStatuses: '["proposed"]' }, { ...ok, resolutionStatus: 'proposed' }]) assert.ok(settling(x));
});
test('words', () => {
  const now = +new Date(2026, 11, 24, 12), at = (d, h = 20) => new Date(2026, 11, 24 + d, h).toISOString();
  assert.equal(whenText({ ends: at(0) }, now), 'Ends today'); assert.equal(whenText({ ends: at(1, 1) }, now), 'Ends tomorrow'); assert.equal(whenText({ ends: at(20) }, now), 'Ends Jan 13'); assert.equal(whenText({ ends: at(700) }, now), 'Ends Nov 2028');
  assert.equal(whenText({ starts: at(1), ends: at(9) }, now), 'Starts tomorrow, 8:00 PM');
  const o = { label: 'Lions', side0: 'Yes', side1: 'No' };
  assert.deepEqual([pickName(o, 0), pickName(o, 1), pickName({ ...o, label: '' }, 1), pickName({ label: 'x', side0: 'Over', side1: 'Under' }, 1)], ['Lions', 'No on Lions', 'No', 'Under']);
  assert.deepEqual([pctText(0), pctText(100), pctText(41)], ['under 1%', 'over 99%', '41%']);
  assert.match(missText({ kind: 'buy', outcome: 'moved' }), /back in your wallet/); assert.match(missText({ kind: 'sell', outcome: 'late' }), /still open/);
  assert.match(ticketNote({ state: 'disputed' }), /disputed/); assert.match(ticketNote({ ends: at(-1) }, now), /Waiting/);
});
