// node tools/cfpBracket.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCfpEvents, buildCfpBracket, bowlName, poolLineText, picksBySide, viewerData, captionHtml } from '../js/cfpBracket.js';

const fx = y => JSON.parse(readFileSync(new URL(`./fixtures/espn-cfp-${y}.json`, import.meta.url)));
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const names = s => [s.top?.abbr ?? null, s.bottom?.abbr ?? null];

t('bowl names come out of ESPN headlines', () => {
  assert.equal(bowlName('College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl'), 'Fiesta Bowl');
  assert.equal(bowlName('College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic'), 'Cotton Bowl');
  assert.equal(bowlName('College Football Playoff Semifinal at the Capital One Orange Bowl'), 'Orange Bowl');
  assert.equal(bowlName('College Football Playoff First Round Game'), 'First Round');
  assert.equal(bowlName('College Football Playoff National Championship Presented by AT&T'), 'National Championship');
});

t('2026: eleven CFP games, first round + byes placed by seed', () => {
  const ev = parseCfpEvents(fx(2026));
  assert.equal(ev.length, 11);
  const b = buildCfpBracket(ev);
  assert.ok(b);
  assert.deepEqual(b.slots[1].map(names), [
    ['UGA', null], ['BYU', 'IU'], ['TEX', 'BOIS'], ['WAKE', null],
    ['ND', null], ['TENN', 'IOWA'], ['MIA', 'TTU'], ['UTAH', null],
  ]);
  assert.ok(b.slots[1][0].bye && !b.slots[1][1].bye);
  // Quarterfinal hosts in their CFP spots: 1 top of Q1, 4 bottom of Q2, 3 top of Q3, 2 bottom of Q4.
  assert.deepEqual(b.slots[2].map(names), [['UGA', null], [null, 'WAKE'], ['ND', null], [null, 'UTAH']]);
  assert.deepEqual(b.slots[2].map(s => s.game?.bowl), ['Peach Bowl', 'Rose Bowl', 'Cotton Bowl', 'Fiesta Bowl']);
  // Semifinals are both TBD v TBD: they can't be pinned to a bowl yet, so they aren't.
  assert.deepEqual(b.slots[3].map(s => s.game), [null, null]);
  assert.equal(b.slots[4][0].game?.bowl, 'National Championship');
});

t('2025 (finished): every game lands in the right slot, winners flow through', () => {
  const b = buildCfpBracket(parseCfpEvents(fx(2025)));
  assert.ok(b);
  assert.deepEqual(b.slots[1].filter(s => !s.bye).map(names), [['OU', 'ALA'], ['ORE', 'JMU'], ['MISS', 'TULN'], ['TA&M', 'MIA']]);
  assert.deepEqual(b.slots[2].map(names), [['IU', 'ALA'], ['ORE', 'TTU'], ['UGA', 'MISS'], ['MIA', 'OSU']]);
  assert.deepEqual(b.slots[3].map(names), [['IU', 'ORE'], ['MISS', 'MIA']]);
  assert.deepEqual(b.slots[4].map(names), [['IU', 'MIA']]);
  assert.deepEqual(b.slots[3].map(s => s.game?.bowl), ['Peach Bowl', 'Fiesta Bowl']);
});

t('one known semifinal pins the other by elimination', () => {
  const ev = parseCfpEvents(fx(2025)).map(g => g.round === 3 && g.bowl === 'Fiesta Bowl' ? { ...g, home: null, away: null } : g);
  const b = buildCfpBracket(ev);
  assert.equal(b.slots[3][1].game?.bowl, 'Fiesta Bowl');
  assert.deepEqual(names(b.slots[3][1]), [null, null]);
});

t('seeds that do not look like a 12-team CFP: no bracket at all', () => {
  const ev = parseCfpEvents(fx(2026)).map(g => g.round === 1 ? { ...g, home: { ...g.home, seed: null } } : g);
  assert.equal(buildCfpBracket(ev), null);
  assert.equal(buildCfpBracket([]), null);
  assert.equal(buildCfpBracket(parseCfpEvents(fx(2026)).filter(g => g.round !== 1)), null);
});

t('pool line text follows our home-spread sign', () => {
  assert.equal(poolLineText({ Home: 'Ohio State', Away: 'Miami', line: -9.5 }), 'Ohio State -9.5');
  assert.equal(poolLineText({ Home: 'Oklahoma', Away: 'Alabama', line: 1.5 }), 'Alabama -1.5');
  assert.equal(poolLineText({ Home: 'A', Away: 'B', line: 0 }), 'Pick’em');
  assert.equal(poolLineText({ Home: 'A', Away: 'B', line: null }), null);
  assert.equal(poolLineText(null), null);
});

t('picks never show before kickoff, and group by side after', () => {
  const row = { GameId: 1, Home: 'Texas', Away: 'Boise State' };
  const game = { date: '2026-12-19T20:30Z' };
  const pickMap = { 10: { 1: 'Texas' }, 11: { 1: 'Boise State' }, 12: { 1: 'Texas' } };
  const members = [{ team_id: 10, team_name: 'Chuck' }, { team_id: 11, team_name: 'TG' }, { team_id: 12, team_name: 'Ackbar' }, { team_id: 13, team_name: 'NoPick' }];
  const before = Date.parse('2026-12-19T20:29:59Z');
  const after = Date.parse('2026-12-19T20:30:00Z');
  assert.equal(picksBySide(row, game, pickMap, members, before), null);
  assert.deepEqual(picksBySide(row, game, pickMap, members, after), { Texas: ['Chuck', 'Ackbar'], 'Boise State': ['TG'] });
  assert.equal(picksBySide(row, { date: 'garbage' }, pickMap, members, after), null);
  assert.equal(picksBySide(null, game, pickMap, members, after), null);
});

t('caption: pool line + cover + picks once final; ESPN line before the pool has it', () => {
  const b = buildCfpBracket(parseCfpEvents(fx(2025)));
  const slot = b.slots[4][0];
  const poolGames = [{ GameId: 401769076, Home: 'Indiana', Away: 'Miami', line: -7.5, winner: 'Miami' }];
  const html = captionHtml(slot, { poolGames, pickMap: { 1: { 401769076: 'Miami' }, 2: { 401769076: 'Indiana' } }, members: [{ team_id: 1, team_name: 'A' }, { team_id: 2, team_name: 'B' }], now: Date.now() });
  assert.match(html, /National Championship/);
  assert.match(html, /Pool line Indiana -7\.5/);
  assert.match(html, /Covered: Miami/);
  assert.match(html, /cfpb-hit">Miami: A/);
  assert.match(html, /cfpb-miss">Indiana: B/);
  const b26 = buildCfpBracket(parseCfpEvents(fx(2026)));
  const h26 = captionHtml(b26.slots[1][2], { poolGames: [], now: Date.parse('2026-12-10T00:00Z') });
  assert.match(h26, /Line TEX -20\.5/);
  assert.doesNotMatch(h26, /Covered|cfpb-pick/);
  assert.match(captionHtml(b26.slots[3][0], {}), /TBD/);
});

t('viewer data: 15 slots, byes have no second opponent, finals marked completed', () => {
  const { data, meta } = viewerData(buildCfpBracket(parseCfpEvents(fx(2025))));
  assert.equal(data.matches.length, 15);
  assert.equal(data.participants.length, 12);
  assert.equal(data.participants[0].name, 'Indiana'); // seed 1 first
  const byes = data.matches.filter(m => m.round_id === 0 && m.opponent2 === null);
  assert.equal(byes.length, 4);
  const final = data.matches.at(-1);
  assert.equal(final.status, 4);
  assert.deepEqual([final.opponent1.result, final.opponent2.result], ['win', 'loss']);
  assert.equal(meta.size, 15);
  const d26 = viewerData(buildCfpBracket(parseCfpEvents(fx(2026)))).data;
  assert.equal(d26.matches.at(-1).status, 0);
  assert.equal(d26.matches[1].status, 2); // BYU v IU ready
  assert.equal(d26.matches[1].opponent1.score, undefined); // no 0-0 before kickoff
});

console.log(`\n${passed} passed`);
