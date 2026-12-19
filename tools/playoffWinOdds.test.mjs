// node tools/playoffWinOdds.test.mjs
import assert from 'node:assert/strict';
import { buildTitleInput, simulateTitleOdds, titleOddsRows, pHomeCover, fmtTitle, CFP_GAMES } from '../js/playoffWinOdds.js';
import { ctToEpochMs } from '../js/kickoff.js';

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const NOW = ctToEpochMs('2026-12-19 12:00:00');
const seeds = [
  { team_id: 1, team_name: 'A', seed: 1 },
  { team_id: 2, team_name: 'B', seed: 2 },
  { team_id: 3, team_name: 'C', seed: 3 },
  { team_id: 4, team_name: 'D', seed: 4 },
];
let gid = 100;
const game = (o) => ({
  GameId: ++gid, Away: `Away${gid}`, Home: `Home${gid}`, line: -3.5, picked: true, tiebreaker: false,
  week: 16, Status: 'scheduled', winner: null, 'Start (CT)': '2026-12-19 11:00:00', ...o,
});
const pick = (team_id, g, side, extra = {}) => ({ team_id, game_id: g.GameId, pick: side === 'home' ? g.Home : g.Away, ...extra });
// A full bracket on the board, all final, so nothing is left to simulate unless a test says so.
const finals = (n, winnerSide = 'home') => Array.from({ length: n }, () => {
  const g = game({ Status: 'final', 'Start (CT)': '2026-12-18 19:00:00', HomePts: 30, AwayPts: 10 });
  g.winner = winnerSide === 'home' ? g.Home : g.Away;
  return g;
});

t('reveal filter: picks on a game that has not kicked off are ignored', () => {
  const later = game({ 'Start (CT)': '2026-12-19 18:30:00', line_live: -7.5, line_live_kind: 'market' });
  const rest = finals(CFP_GAMES - 1);
  // Everyone split evenly on the finals; only team 1 "picked" the unrevealed game.
  const picks = rest.flatMap(g => [pick(1, g, 'home'), pick(2, g, 'home'), pick(3, g, 'home'), pick(4, g, 'home')]);
  const hiddenPick = pick(1, later, 'home');
  const input = buildTitleInput({ games: [...rest, later], picks: [...picks, hiddenPick], seeds, now: NOW });
  assert.equal(input.hidden, 1);
  assert.equal(input.games.length, 0, 'the unrevealed game is not played out with picks');
  // The hidden pick changes nothing: same odds with and without it.
  const a = simulateTitleOdds(input, 4000);
  const b = simulateTitleOdds(buildTitleInput({ games: [...rest, later], picks, seeds, now: NOW }), 4000);
  assert.deepEqual([...a], [...b]);
  // And once it kicks off, it counts.
  const after = buildTitleInput({ games: [...rest, later], picks: [...picks, hiddenPick], seeds, now: ctToEpochMs('2026-12-19 18:31:00') });
  assert.equal(after.hidden, 0);
  assert.equal(after.games.length, 1);
  assert.equal(after.games[0].picks.get(1), 'home');
  assert.equal(after.games[0].picks.has(2), false);
});

t('reveal filter: a hidden pick on a GRADED game also never scores (no kickoff on file = hidden)', () => {
  const odd = game({ 'Start (CT)': null, winner: null });
  const rest = finals(CFP_GAMES - 1);
  odd.winner = odd.Home;
  const picks = [pick(1, odd, 'home')];
  const input = buildTitleInput({ games: [...rest, odd], picks, seeds, now: NOW });
  assert.equal(input.points.get(1), 0);
});

t('settled final: graded games are points, the leader with nothing left is Champ', () => {
  const gs = finals(CFP_GAMES);
  const picks = [];
  gs.forEach((g, k) => {
    picks.push(pick(1, g, 'home'));                       // 11 right
    picks.push(pick(2, g, k < 9 ? 'home' : 'away'));      // 9
    picks.push(pick(3, g, k < 5 ? 'home' : 'away'));      // 5
    if (k === 0) picks.push(pick(4, g, 'away', { jackpot: true }));   // popped football: 1
  });
  const res = titleOddsRows({ games: gs, picks, seeds, now: NOW }, 2000);
  const by = new Map(res.rows.map(r => [r.id, r]));
  assert.equal(res.left, 0);
  assert.deepEqual([1, 2, 3, 4].map(id => by.get(id).points), [11, 9, 5, 1]);
  assert.equal(by.get(1).p, 1);
  assert.equal(fmtTitle(by.get(1), res.left), 'Champ');
  assert.equal(fmtTitle(by.get(2), res.left), 'Out');
  // pHomeCover of a final is the result, not a model.
  assert.equal(pHomeCover(gs[0]), 1);
});

t('tiebreaker: level on playoff points goes to Army-Navy, then regular season points', () => {
  const gs = finals(CFP_GAMES);
  const picks = [];
  for (const g of gs) for (const id of [1, 2, 3, 4]) picks.push(pick(id, g, id <= 3 ? 'home' : 'away'));
  // Army-Navy, week 15 tiebreaker, final: Army won. 2 and 3 had Army, 1 had Navy.
  const an = { GameId: 900, Away: 'Navy', Home: 'Army', line: 2.5, tiebreaker: true, picked: false, week: 15,
    Status: 'final', winner: 'Army', 'Start (CT)': '2026-12-12 14:00:00' };
  picks.push({ team_id: 1, game_id: 900, pick: 'Navy' }, { team_id: 2, game_id: 900, pick: 'Army' }, { team_id: 3, game_id: 900, pick: 'Army' });
  // Regular season: one week-10 game, only 3 got it, so 3 has more regular-season points than 2.
  const reg = game({ week: 10, Status: 'final', 'Start (CT)': '2026-11-07 11:00:00' });
  reg.winner = reg.Home;
  picks.push(pick(3, reg, 'home'), pick(2, reg, 'away'), pick(1, reg, 'home'));

  const r1 = titleOddsRows({ games: [...gs, reg], tbGames: [an], picks, seeds, now: NOW }, 1000);
  const p = new Map(r1.rows.map(r => [r.id, r.p]));
  assert.equal(p.get(3), 1, 'Army-Navy keeps 2 and 3, regular season points pick 3');
  assert.equal(p.get(1), 0);
  assert.equal(p.get(2), 0);

  // Army-Navy already used to set the field: it is skipped and regular points decide (1 and 3 both have 1).
  const r2 = titleOddsRows({ games: [...gs, reg], tbGames: [an], picks, seeds, armyNavyUsed: true, now: NOW }, 1000);
  const q = new Map(r2.rows.map(r => [r.id, r.p]));
  assert.equal(q.get(1), 0.5);
  assert.equal(q.get(3), 0.5);
  assert.equal(q.get(2), 0);
});

t('tiebreaker: still level after Army-Navy and regular points goes to other bowl games', () => {
  const gs = finals(CFP_GAMES);
  const picks = [];
  for (const g of gs) for (const id of [1, 2, 3, 4]) picks.push(pick(id, g, id <= 2 ? 'home' : 'away'));
  const bowl = { GameId: 901, Away: 'Toledo', Home: 'Ohio', line: -3.5, tiebreaker: true, picked: false, week: 17,
    Status: 'final', winner: 'Toledo', 'Start (CT)': '2026-12-20 11:00:00' };
  picks.push({ team_id: 1, game_id: 901, pick: 'Ohio' }, { team_id: 2, game_id: 901, pick: 'Toledo' });
  const res = titleOddsRows({ games: gs, tbGames: [bowl], picks, seeds, now: ctToEpochMs('2026-12-21 12:00:00') }, 1000);
  const p = new Map(res.rows.map(r => [r.id, r.p]));
  assert.equal(p.get(2), 1);
  assert.equal(p.get(1), 0);
});

t('live game moves the odds with the score; odds always sum to 1', () => {
  const rest = finals(CFP_GAMES - 1);
  const picks = [];
  for (const g of rest) for (const id of [1, 2, 3, 4]) picks.push(pick(id, g, 'home'));
  const live = (home, away, period, clock) => game({ 'Start (CT)': '2026-12-19 11:00:00', Status: 'in_progress',
    HomePts: home, AwayPts: away, Period: period, Clock: clock, line: -3.5, line_live_kind: 'inplay', line_live: -3.5 });
  const run = g => {
    const ps = [...picks, pick(1, g, 'home'), pick(2, g, 'away')];
    const res = titleOddsRows({ games: [...rest, g], picks: ps, seeds, now: NOW }, 4000);
    const sum = res.rows.reduce((a, r) => a + r.p, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, String(sum));
    assert.equal(res.live, 1);
    return new Map(res.rows.map(r => [r.id, r.p]));
  };
  const homeUp = run(live(28, 3, 4, '2:00'));
  const awayUp = run(live(3, 28, 4, '2:00'));
  assert.ok(homeUp.get(1) > 0.95, String(homeUp.get(1)));
  assert.ok(awayUp.get(2) > 0.95, String(awayUp.get(2)));
});

t('not started: betting line weights the cover chance, equal lines are a coin flip', () => {
  const g = game({ line: -4.5, line_live: -4.0, line_live_kind: 'market' });
  const p = pHomeCover(g);
  assert.ok(p < 0.5 && p > 0.47, String(p));
  assert.ok(Math.abs(pHomeCover(game({ line: -7.5, line_live: -7.5, line_live_kind: 'market' })) - 0.5) < 1e-6);
  assert.equal(pHomeCover(game({ line: -7.5 })), 0.5);
});

t('future CFP games are counted from the 11-game bracket', () => {
  const input = buildTitleInput({ games: finals(4), picks: [], seeds, now: NOW });
  assert.equal(input.future, CFP_GAMES - 4);
});

t('a live score change in a game everyone picked the same way does not move the odds', () => {
  const g = (h, a) => game({ GameId: 777, Status: 'in_progress', HomePts: h, AwayPts: a, Period: 2, Clock: '9:00', 'Start (CT)': '2026-12-19 11:00:00' });
  const run = (h, a) => {
    const live = g(h, a);
    const picks = [1, 2, 3, 4].map(id => pick(id, live, 'away'));
    const reg = game({ week: 9, Status: 'final', 'Start (CT)': '2026-11-01 11:00:00' }); reg.winner = reg.Home;
    picks.push(pick(1, reg, 'home'));
    return titleOddsRows({ games: [reg, live], picks, seeds, now: NOW }, 4000).rows.map(r => [r.id, r.p]);
  };
  assert.deepEqual(run(7, 0), run(0, 14));
});

console.log(`${passed} passed`);
