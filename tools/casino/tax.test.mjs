// node --test tools/casino/tax.test.mjs: what the tax paper, the note and the ladder say (docs/casino.md, "Tax the Rich", "The ladder").
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { words, billLine, billDetail, cutLine, cutDetail, dayName, level } from '../../js/casino/tax.js';
import { when, opening, fitStake } from '../../js/casino/bonus.js';
import { costs } from '../../js/casino/tower.js';
import { tableLevel, feltLine, LADDER } from '../../js/casino/ladder.js';

const v = { ladder: true, prizes: true, tax: { tenm: 500000, club100: 1000000, keep: 100000, at: { tenm: 10000000, club100: 100000000 } } };
test('the pop-up: the amount, every day, until when, from when', () => {
  const w = words({ kind: 'join', tier: 'tenm', rate: 500000, first: '2026-12-29T11:00:00Z' }, v), all = JSON.stringify(w);
  assert.match(w.body, /As long as you're worth 10,000,000 or more, I'm taking 500,000 Picky Bucks out of your balance every day/); assert.match(w.body, /income equality/);
  assert.match(all, /Tuesday, Dec 29, 5 AM Central/); assert.match(all, /soft 17/); assert.match(all, /100,000/); assert.doesNotMatch(all, /\u2014/);
  const top = words({ kind: 'join', tier: 'club100', rate: 1000000, first: '2026-12-29T11:00:00Z' }, v);
  assert.match(top.body, /100,000,000 or more, I'm taking 1,000,000 .* It replaces the 500,000/);
});
test('somebody under the line is told nothing is being taken', () => {
  const all = JSON.stringify(words({ kind: 'under', tier: 'tenm', rate: 500000 }, v));
  assert.match(all, /Nothing is being taken/); assert.doesNotMatch(all, /I'm taking|First bill/);
});
test('billed before the paper was up: it says so, and when the next one is', () => {
  const b = { amount: 500000, days: 1, today: true }, w = words({ kind: 'join', tier: 'tenm', rate: 500000, first: '2026-12-28T11:00:00Z' }, v, b), all = JSON.stringify(w);
  assert.match(w.body, /I already took 500,000 today\./); assert.match(all, /Next bill","Monday, Dec 28, 5 AM Central/); assert.doesNotMatch(all, /First bill/);
  const u = JSON.stringify(words({ kind: 'under', tier: 'tenm', rate: 500000 }, v, b));
  assert.match(u, /I took 500,000 today\. Under 10,000,000 now, so that's it/); assert.doesNotMatch(u, /Nothing is being taken/);
  assert.match(words({ kind: 'join', tier: 'tenm', rate: 500000, first: '2026-12-30T11:00:00Z' }, v, { amount: 1000000, days: 2, today: true }).body, /I already took 1,000,000\./);
});
test('the note adds the days up', () => {
  assert.equal(billLine({ amount: 500000, days: 1, today: true }), 'Picky collected 500,000 this morning');
  assert.equal(billLine({ amount: 500000, days: 1 }), 'Picky collected 500,000'); assert.equal(billLine({ amount: 1500000, days: 3 }), 'Picky collected 1,500,000: 3 days of tax');
});
test('who gets it: half Picky, half everybody under ten million in bonus bets, in both clubs, and the truth while it is off', () => {
  const on = { ...v, tax: { ...v.tax, share: 50 } }, row = w => w.rows.find(r => r[0] === 'Who gets it')[1];
  const join = tier => ({ kind: 'join', tier, rate: v.tax[tier], first: '2026-12-29T11:00:00Z' });
  for (const t of ['tenm', 'club100']) { assert.equal(row(words(join(t), on)), '50% me. 50% everybody under 10,000,000, in bonus bets'); assert.match(row(words(join(t), v)), /^Nobody/); }
  assert.equal(row(words({ kind: 'under', tier: 'tenm', rate: 500000 }, on)), '50% me. 50% everybody under 10,000,000, in bonus bets. You too');
  assert.match(costs('club100', on)[0], /takes 1,000,000 a day off your balance, keeps 50% and splits the rest between everybody under 10,000,000, in bonus bets$/); assert.match(costs('tenm', v)[0], /for income equality$/);
});
test('the notes: the payer hears where it went, everybody else what they got and why', () => {
  // 250,000 between 11: 22,727 each, 3 left over, and that's Picky's
  assert.match(billDetail({ amount: 500000, days: 1, players: 11, each: 22727 }), /^I kept 250,003\. The other 249,997 went out as bonus bets to the 11 players under ten million, 22,727 each\. That's how government works\.$/);
  assert.match(billDetail({ amount: 500000, days: 1, players: 1, each: 250000 }), /kept 250,000\. The other 250,000 went out as bonus bets to the one player under ten million\./); assert.equal(billDetail({ amount: 500000, days: 1 }), undefined);
  const day = cutDetail({ amount: 22727, days: 1, today: true, took: 500000, kept: 250003 }, 10000000, '2026-12-30T11:00:00Z');
  assert.match(day, /took 500,000 off the rich this morning, kept 250,003 and split the rest evenly between everybody under 10,000,000, in bonus bets\. That's how government works\./);
  assert.match(day, /Slots or one roulette spot a spin by Wed 5 AM Central, or I take it back\. Win and you keep the bonus and the winnings, in real chips/);
  assert.match(cutDetail({ amount: 45454, days: 2, took: 1000000, kept: 500006 }, 10000000, '2026-12-30T11:00:00Z'), /1,000,000 off the rich over 2 days, kept 500,006/);
  for (const x of [cutLine, day, billDetail({ amount: 9, players: 1, each: 4 })]) assert.doesNotMatch(x, /\u2014/);
});
test('bonus bets: when they go, summer and winter, and what the box opens on', () => {
  assert.equal(when('2026-12-30T11:00:00Z'), 'Wed 5 AM Central'); assert.equal(when('2027-07-01T10:00:00Z'), 'Thu 5 AM Central');
  assert.equal(opening(22727), 4545); assert.equal(opening(3), 1); assert.equal(opening(1e6), 50000);
  assert.equal(fitStake(99999, 22727), 22727); assert.equal(fitStake(1e9, 1e9), 50000); assert.equal(fitStake('', 500), 1); assert.equal(fitStake(-4, 500), 1); assert.equal(fitStake(12.7, 500), 12);
});
test('days are Chicago days', () => assert.equal(dayName('2026-12-29T05:30:00Z'), 'Monday, Dec 28'));
test('the ladder: off says nothing about the dealer, the felt says what the server sent', () => {
  assert.equal(level('tenm').harder.length, 1); assert.equal(level('tenm', { ladder: true }).harder.length, 2);
  assert.equal(tableLevel(undefined), 'main'); assert.equal(tableLevel({ s17: true, surrender: true }), 'main'); assert.equal(feltLine({ s17: true }), '');
  assert.equal(tableLevel({ s17: false, surrender: true }), 'tenm'); assert.equal(tableLevel({ s17: false, surrender: false }), 'club100');
  assert.match(feltLine({ s17: false, surrender: false }), /no surrender\. House edge 0\.63% \(main floor 0\.34%\)/);
});
test('the posted edges are the calculated ones, and a step is under half a point', () => {
  assert.match(execFileSync('python3', ['-I', new URL('./ladder_odds.py', import.meta.url).pathname, '--check'], { encoding: 'utf8' }), /the page is right/);
  assert.ok(LADDER.tenm.edge - LADDER.main.edge < 0.5 && LADDER.club100.edge - LADDER.tenm.edge < 0.5);
});
