// Rule-by-rule unit tests for the real-casino games (pure JS; the SQL replays
// the same logic through the *_vectors suites).
//   node --test tools/casino/rules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../js/casino/rouletteLogic.js';
import * as C from '../../js/casino/crapsLogic.js';
import * as BJ from '../../js/casino/blackjackLogic.js';
import { playRound, basicStrategy, shuffledShoe, SIDE_NAMES } from '../../js/casino/bjRules.js';
import * as VP from '../../js/casino/vpVariants.js';
import { MACHINES, MACHINE_IDS, windowFor, lineWin, evalSpin, playSpin, FS_CAP } from '../../js/casino/machines.js';
import { bonus, rng } from './rtp/modifier.mjs';

// cards: rank 0 A .. 12 K, suit * 13 (0 spades, 1 hearts, 2 diamonds, 3 clubs)
const c = (rank, suit = 0) => suit * 13 + rank;
const S = 0, H = 1, D = 2, CL = 3;

// ------------------------------------------------------------------ roulette
test('roulette: every bet kind pays its odds on a hit and loses otherwise, both wheels', () => {
  const cases = [
    ['straight', { nums: [17] }, 35, 17, 18], ['split', { nums: [14, 17] }, 17, 14, 15], ['street', { nums: [31, 32, 33] }, 11, 32, 34],
    ['corner', { nums: [8, 9, 11, 12] }, 8, 12, 10], ['sixline', { nums: [13, 14, 15, 16, 17, 18] }, 5, 18, 19],
    ['dozen', { n: 3 }, 2, 30, 12], ['column', { n: 2 }, 2, 35, 36], ['red', {}, 1, 1, 2], ['black', {}, 1, 2, 1],
    ['odd', {}, 1, 35, 36], ['even', {}, 1, 36, 35], ['low', {}, 1, 18, 19], ['high', {}, 1, 19, 18],
  ];
  for (const wheel of ['european', 'american']) {
    for (const [kind, extra, pays, hit, miss] of cases) {
      const b = { kind, amount: 10, ...extra };
      assert.equal(R.PAYS[kind], pays, kind);
      assert.equal(R.settle(wheel, [b], hit).payout, 10 * (pays + 1), `${wheel} ${kind} hit ${hit}`);
      assert.equal(R.settle(wheel, [b], miss).payout, 0, `${wheel} ${kind} miss ${miss}`);
      assert.equal(R.settle(wheel, [b], 0).payout, kind === 'straight' || kind === 'split' ? 0 : 0, 'zero loses outside bets');
    }
  }
  // zero bets
  assert.equal(R.settle('european', [{ kind: 'trio', nums: [0, 1, 2], amount: 10 }], 0).payout, 120);
  assert.throws(() => R.settle('american', [{ kind: 'first_four', amount: 10 }], 0), /European/, 'first four is European only');
  assert.equal(R.settle('european', [{ kind: 'first_four', amount: 10 }], 3).payout, 90);
  assert.equal(R.settle('american', [{ kind: 'straight', nums: [R.DZ], amount: 10 }], R.DZ).payout, 360, '00 straight');
  assert.equal(R.settle('american', [{ kind: 'red', amount: 10 }], R.DZ).payout, 0, '00 loses red');
});

test('roulette: house edge is exactly 2.70% (single zero) and 5.26% (double zero), top line 7.89%', () => {
  const kinds = [{ kind: 'straight', nums: [5] }, { kind: 'split', nums: [5, 8] }, { kind: 'street', nums: [4, 5, 6] },
    { kind: 'corner', nums: [1, 2, 4, 5] }, { kind: 'sixline', nums: [1, 2, 3, 4, 5, 6] }, { kind: 'dozen', n: 1 },
    { kind: 'column', n: 1 }, { kind: 'red' }, { kind: 'black' }, { kind: 'odd' }, { kind: 'even' }, { kind: 'low' }, { kind: 'high' }];
  for (const k of kinds) {
    assert.ok(Math.abs(R.betRtp('european', k) - 36 / 37) < 1e-12, `eu ${k.kind}`);
    assert.ok(Math.abs(R.betRtp('american', k) - 36 / 38) < 1e-12, `us ${k.kind}`);
  }
  assert.ok(Math.abs(R.betRtp('american', { kind: 'basket' }) - 35 / 38) < 1e-12, 'top line 6:1 on 5 numbers');
});

test('roulette: illegal layouts refused', () => {
  const bad = [['european', { kind: 'split', nums: [3, 4] }], ['european', { kind: 'corner', nums: [3, 4, 6, 7] }],
    ['european', { kind: 'street', nums: [2, 3, 4] }], ['european', { kind: 'straight', nums: [R.DZ] }],
    ['american', { kind: 'dozen', n: 0 }], ['european', { kind: 'nope' }], ['european', { kind: 'red', pocket: 7 }]];
  for (const [w, b] of bad) assert.throws(() => R.settle(w, [{ ...b, amount: 5 }], 1), undefined, JSON.stringify(b));
  assert.throws(() => R.settle('european', [], 1));
  assert.throws(() => R.settle('european', Array.from({ length: 41 }, () => ({ kind: 'red', amount: 1 })), 1));
  assert.throws(() => R.settle('european', [{ kind: 'red', amount: 1.5 }], 1));
});

// ------------------------------------------------------------------ craps
const rollAll = (bets, dice) => { let t = C.newTable(); for (const w of bets) t = C.addBet(t, w); let last; for (const [a, b] of dice) { last = C.roll(t, a, b); t = last.table; } return { t, last }; };

test('craps: pass line on the come-out and with a point', () => {
  assert.equal(rollAll([{ kind: 'pass', amount: 10 }], [[3, 4]]).last.ret, 20, '7 wins');
  assert.equal(rollAll([{ kind: 'pass', amount: 10 }], [[5, 6]]).last.ret, 20, '11 wins');
  for (const d of [[1, 1], [1, 2], [6, 6]]) assert.equal(rollAll([{ kind: 'pass', amount: 10 }], [d]).last.ret, 0, `${d} craps`);
  const p = rollAll([{ kind: 'pass', amount: 10 }], [[2, 2]]);
  assert.equal(p.t.point, 4);
  let t = C.addBet(p.t, { kind: 'odds', target: 'pass', amount: 30 });           // 3x on the 4
  assert.throws(() => C.addBet(t, { kind: 'odds', target: 'pass', amount: 10 }), /odds/i, 'over 3x refused');
  const made = C.roll(t, 3, 1);
  assert.equal(made.ret, 20 + 30 + 60, 'flat 1:1 + odds 2:1');
  assert.equal(made.table.point, null);
  const out = C.roll(t, 4, 3);
  assert.equal(out.ret, 0, 'seven out loses flat and odds');
});

test('craps: true odds on every point, multiples required', () => {
  for (const [pt, d, odds, back] of [[5, [2, 3], 20, 20 + 30], [6, [3, 3], 25, 25 + 30], [8, [4, 4], 25, 25 + 30], [9, [4, 5], 20, 20 + 30], [10, [5, 5], 30, 30 + 60]]) {
    let t = rollAll([{ kind: 'pass', amount: 10 }], [d]).t;
    assert.equal(t.point, pt);
    t = C.addBet(t, { kind: 'odds', target: 'pass', amount: odds });
    assert.equal(C.roll(t, ...d).ret, 20 + back, `point ${pt}`);
  }
  let t = rollAll([{ kind: 'pass', amount: 10 }], [[3, 3]]).t;
  assert.throws(() => C.addBet(t, { kind: 'odds', target: 'pass', amount: 7 }), undefined, '6 odds come in fives');
  t = rollAll([{ kind: 'pass', amount: 10 }], [[2, 3]]).t;
  assert.throws(() => C.addBet(t, { kind: 'odds', target: 'pass', amount: 5 }), undefined, '5 odds come in twos');
});

test("craps: don't pass bars 12, lays pay true odds", () => {
  const bar = rollAll([{ kind: 'dont', amount: 10 }], [[6, 6]]);
  assert.equal(bar.last.ret, 0); assert.equal(bar.last.stake, 0, '12 is a push'); assert.equal(C.riding(bar.t), 10);
  assert.equal(rollAll([{ kind: 'dont', amount: 10 }], [[1, 2]]).last.ret, 20, '3 wins');
  assert.equal(rollAll([{ kind: 'dont', amount: 10 }], [[5, 6]]).last.ret, 0, '11 loses');
  let t = rollAll([{ kind: 'dont', amount: 10 }], [[2, 2]]).t;              // point 4
  t = C.addBet(t, { kind: 'odds', target: 'dont', amount: 60 });           // lay 60 to win 30
  assert.equal(C.roll(t, 3, 4).ret, 20 + 60 + 30);
  assert.equal(C.roll(t, 2, 2).ret, 0);
});

test('craps: come / dont come travel to their number; come odds are off on the come-out', () => {
  let t = rollAll([{ kind: 'pass', amount: 10 }], [[3, 3]]).t;              // point 6
  t = C.addBet(t, { kind: 'come', amount: 10 });
  t = C.roll(t, 4, 4).table;                                                  // come travels to 8
  const come = t.bets.find(b => b.k === 'come');
  assert.equal(come.n, 8);
  t = C.addBet(t, { kind: 'odds', target: 'come', num: 8, amount: 10 });
  const r = C.roll(t, 6, 2);
  assert.equal(r.results.find(x => x.k === 'come').ret, 20 + 10 + 12, 'come 8 + odds 6:5');
});

test('craps: place, field, hardways and one-roll props', () => {
  let t = rollAll([{ kind: 'pass', amount: 10 }], [[2, 2]]).t;
  t = C.addBet(t, { kind: 'place', num: 6, amount: 12 });
  t = C.addBet(t, { kind: 'place', num: 9, amount: 10 });
  t = C.addBet(t, { kind: 'hard', num: 8, amount: 10 });
  let r = C.roll(t, 2, 4);
  assert.equal(r.results.find(x => x.k === 'place').ret, 14, 'place 6 pays 7:6 and stays up');
  assert.equal(r.results.find(x => x.k === 'place').stake, 0);
  r = C.roll(t, 4, 4);
  assert.equal(r.results.find(x => x.k === 'hard').ret, 90, 'hard 8 pays 9:1');
  r = C.roll(t, 5, 3);
  assert.equal(r.results.find(x => x.k === 'hard').ret, 0, 'easy 8 loses the hardway');
  r = C.roll(t, 4, 5);
  assert.equal(r.results.find(x => x.k === 'place').ret, 14, 'place 9 pays 7:5');
  assert.throws(() => C.addBet(C.newTable(), { kind: 'place', num: 6, amount: 5 }), undefined, 'place 6 in sixes');
  for (const [d, ret] of [[[1, 1], 30], [[6, 6], 30], [[1, 2], 20], [[2, 2], 20], [[4, 5], 20], [[5, 5], 20], [[5, 6], 20], [[3, 2], 0], [[3, 3], 0], [[3, 4], 0], [[4, 4], 0]]) {
    assert.equal(rollAll([{ kind: 'field', amount: 10 }], [d]).last.ret, ret, `field ${d}`);
  }
  for (const [k, d, ret] of [['any7', [3, 4], 50], ['anycraps', [6, 6], 80], ['yo', [5, 6], 160], ['aces', [1, 1], 310], ['boxcars', [6, 6], 310], ['acedeuce', [1, 2], 160], ['any7', [3, 3], 0]]) {
    assert.equal(rollAll([{ kind: k, amount: 10 }], [d]).last.ret, ret, `${k} ${d}`);
  }
});

test('craps: chips only go down where legal', () => {
  assert.throws(() => C.addBet(C.newTable(), { kind: 'come', amount: 5 }));
  assert.throws(() => C.addBet(C.newTable(), { kind: 'odds', target: 'pass', amount: 5 }));
  assert.throws(() => C.addBet(C.newTable(), { kind: 'hard', num: 5, amount: 5 }));
  assert.throws(() => C.addBet(C.newTable(), { kind: 'field', amount: 0 }));
  assert.throws(() => C.addBet(C.newTable(), { kind: 'field', amount: 5, dice: [6, 6] }));
  const t = rollAll([{ kind: 'pass', amount: 10 }], [[2, 2]]).t;
  assert.throws(() => C.addBet(t, { kind: 'pass', amount: 10 }), undefined, 'no new pass bet with a point on');
  assert.throws(() => C.takeDown(t, 'pass'), undefined, 'a contract bet stays up');
});

// ------------------------------------------------------------------ blackjack
test('blackjack: hard and soft totals', () => {
  const T = BJ.handTotal, Sf = BJ.isSoft;
  assert.equal(T([c(0), c(5)]), 17); assert.ok(Sf([c(0), c(5)]), 'A6 soft 17');
  assert.equal(T([c(0), c(5), c(9)]), 17); assert.ok(!Sf([c(0), c(5), c(9)]), 'A6T hard 17');
  assert.equal(T([c(0), c(0), c(0), c(0)]), 14);
  assert.equal(T([c(0), c(0), c(9)]), 12);
  assert.equal(T([c(9), c(10), c(1)]), 22);
  assert.ok(BJ.isNatural([c(0), c(12)]) && !BJ.isNatural([c(0), c(5), c(4)]));
});

test('blackjack: dealer stands on soft 17 by default, hits it under H17', () => {
  assert.ok(!BJ.dealerShouldHit([c(0), c(5)]));
  assert.ok(BJ.dealerShouldHit([c(0), c(5)], { ...BJ.RULES, s17: false }));
  assert.ok(!BJ.dealerShouldHit([c(9), c(6)], { ...BJ.RULES, s17: false }), 'hard 17 stands either way');
  assert.ok(BJ.dealerShouldHit([c(9), c(5)]));
});

const one = (deck, bet = 100, side = {}, script = []) => {
  const acts = [...script];
  return playRound(deck, bet, side, () => { const a = acts.shift(); if (!a) throw new Error('script ran out'); return a; });
};

test('blackjack: insurance pays 2:1 when the dealer has it (net even)', () => {
  // player T 9 = 19, dealer A up, K hole
  const r = one([c(9), c(0), c(8), c(12), c(1)], 100, {}, ['insurance']);
  assert.equal(r.insurance.amount, 50); assert.equal(r.insurance.payout, 150);
  assert.equal(r.hands[0].result, 'lose');
  assert.equal(r.staked, 150); assert.equal(r.payout, 150, 'insured: back to even');
  // insured, no dealer blackjack: insurance lost, hand plays on
  const r2 = one([c(9), c(0), c(8), c(5), c(1)], 100, {}, ['insurance', 'stand']);
  assert.equal(r2.insurance.payout, 0); assert.equal(r2.hands[0].result, 'win', '19 beats 17');
  assert.equal(r2.payout, 200); assert.equal(r2.staked, 150);
});

test('blackjack: even money pays 1:1 at once, even against a dealer blackjack', () => {
  const r = one([c(0), c(0, H), c(12), c(9)], 100, {}, ['even_money']);
  assert.equal(r.hands[0].result, 'even_money'); assert.equal(r.payout, 200);
  const r2 = one([c(0), c(0, H), c(12), c(5)], 100, {}, ['no_insurance']);
  assert.equal(r2.hands[0].result, 'blackjack'); assert.equal(r2.payout, 250, 'declined: 3:2 when the dealer misses');
  const r3 = one([c(0), c(0, H), c(12), c(9)], 100, {}, ['no_insurance']);
  assert.equal(r3.hands[0].result, 'push');
});

test('blackjack: dealer ten up peeks; a dealer blackjack ends the hand before any play', () => {
  const r = one([c(9), c(12), c(8), c(0)], 100, {}, []);
  assert.equal(r.hands[0].result, 'lose'); assert.deepEqual(r.actions, []);
});

test('blackjack: late surrender returns half, rounded down', () => {
  const r = one([c(9), c(9, H), c(5), c(7)], 101, {}, ['surrender']);
  assert.equal(r.hands[0].result, 'surrender'); assert.equal(r.payout, 50);
  assert.throws(() => one([c(9), c(9, H), c(5), c(7), c(1)], 100, {}, ['hit', 'surrender']), /can't surrender/);
});

test('blackjack: re-split to 4 hands, double after split, split aces one card each', () => {
  // 8 8 vs T(6 hole) = 16, then 8 8 8 to re-split, then fill cards
  const d = [c(7), c(9), c(7, H), c(5), c(7, D), c(2), c(7, CL), c(3), c(7, S), c(1), c(2, H), c(3, H), c(9, H), c(9, D)];
  const r = one(d, 10, {}, ['split', 'split', 'split', 'stand', 'double', 'stand', 'stand']);
  assert.equal(r.hands.length, 4);
  assert.equal(r.staked, 50, '4 hands + one double');
  assert.ok(r.hands.every(h => h.split));
  // aces: one card each, no re-split even if an ace comes
  const a = one([c(0), c(9), c(0, H), c(7), c(0, D), c(12)], 10, {}, ['split']);
  assert.equal(a.hands.length, 2);
  assert.ok(a.hands.every(h => h.cards.length === 2 && h.splitAces));
  assert.equal(a.hands[1].result, 'win', 'A K after a split is 21, paid 1:1');
  assert.equal(a.hands[1].payout, 20);
});

test('blackjack: splits need the same rank (K K yes, K J no)', () => {
  assert.ok(BJ.canSplitCards([c(12), c(12, H)]));
  assert.ok(!BJ.canSplitCards([c(12), c(10)]));
  assert.ok(!BJ.canSplitHand({ cards: [c(12), c(12, H)] }, 4), 'not past 4 hands');
});

test('blackjack: Perfect Pairs and 21+3 every category', () => {
  assert.equal(BJ.perfectPairs(c(4), c(4)), 'perfect');
  assert.equal(BJ.perfectPairs(c(4, H), c(4, D)), 'colored');
  assert.equal(BJ.perfectPairs(c(4, H), c(4, CL)), 'mixed');
  assert.equal(BJ.perfectPairs(c(4), c(5)), null);
  assert.equal(BJ.twentyOnePlus3(c(4), c(4), c(4)), 'suited_trips');
  assert.equal(BJ.twentyOnePlus3(c(4), c(5), c(6)), 'straight_flush');
  assert.equal(BJ.twentyOnePlus3(c(4), c(4, H), c(4, D)), 'trips');
  assert.equal(BJ.twentyOnePlus3(c(0), c(12, H), c(11, D)), 'straight', 'Q K A');
  assert.equal(BJ.twentyOnePlus3(c(0), c(1, H), c(2, D)), 'straight', 'A 2 3');
  assert.equal(BJ.twentyOnePlus3(c(11), c(12, H), c(0, D)), 'straight');
  assert.equal(BJ.twentyOnePlus3(c(12), c(0, H), c(1, D)), null, 'K A 2 does not wrap');
  assert.equal(BJ.twentyOnePlus3(c(1), c(7), c(11)), 'flush');
  assert.equal(BJ.sidePay(10, 'perfect', BJ.PP_PAYS), 260);
  assert.equal(BJ.sidePay(10, 'suited_trips', BJ.T3_PAYS), 1010);
  assert.equal(BJ.sidePay(10, null, BJ.T3_PAYS), 0);
  for (const k of [...Object.keys(BJ.PP_PAYS), ...Object.keys(BJ.T3_PAYS)]) assert.ok(SIDE_NAMES[k], k);
  // side bets settle with the hand
  const r = one([c(4), c(9, H), c(4), c(7), c(9, D)], 100, { pp: 10, t3: 10 }, ['stand']);
  assert.equal(r.sides.pp.payout, 260); assert.equal(r.sides.t3.payout, 0);
  assert.equal(r.staked, 120); assert.equal(r.payout, 260, '5 5 = 10 loses to 18; the pair still pays');
});

test('blackjack: basic strategy plays every spot legally over a shoe', () => {
  const R = rng(4);
  for (let i = 0; i < 2000; i++) {
    const shoe = shuffledShoe(R).slice(0, 40);
    const r = playRound(shoe, 10, {}, v => basicStrategy(v));
    assert.ok(r.payout >= 0 && r.staked >= 10);
  }
});

// ------------------------------------------------------------------ video poker
test('video poker: Jacks or Better hands and kickers', () => {
  const k = cs => VP.handKey('job', cs);
  assert.equal(k([c(0), c(9), c(10), c(11), c(12)]), 'royal');
  assert.equal(k([c(4), c(5), c(6), c(7), c(8)]), 'sf');
  assert.equal(k([c(3), c(3, H), c(3, D), c(3, CL), c(8)]), 'quads');
  assert.equal(k([c(3), c(3, H), c(3, D), c(8, CL), c(8)]), 'fh');
  assert.equal(k([c(1), c(4), c(6), c(8), c(10)]), 'flush');
  assert.equal(k([c(0), c(1, H), c(2), c(3), c(4)]), 'straight', 'wheel');
  assert.equal(k([c(9), c(10, H), c(11), c(12), c(0)]), 'straight', 'broadway');
  assert.equal(k([c(10), c(11, H), c(12), c(0), c(1)]), null, 'no wrap');
  assert.equal(k([c(10), c(10, H), c(2), c(4), c(6, D)]), 'jacks');
  assert.equal(k([c(9), c(9, H), c(2), c(4), c(6, D)]), null, 'tens are not enough');
  assert.equal(VP.perCoin('job', 'royal', 5), 800); assert.equal(VP.perCoin('job', 'royal', 4), 250);
});

test('video poker: Deuces Wild and Double Double Bonus categories', () => {
  const d = cs => VP.handKey('deuces', cs);
  assert.equal(d([c(1), c(1, H), c(1, D), c(1, CL), c(8)]), 'four_deuces');
  assert.equal(d([c(1), c(9, H), c(10, H), c(11, H), c(12, H)]), 'wild_royal');
  assert.equal(d([c(1), c(1, H), c(5), c(5, H), c(5, D)]), 'five_kind');
  assert.equal(d([c(0), c(9), c(10), c(11), c(12)]), 'royal');
  const x = cs => VP.handKey('ddb', cs);
  assert.notEqual(x([c(0), c(0, H), c(0, D), c(0, CL), c(1)]), x([c(0), c(0, H), c(0, D), c(0, CL), c(8)]), 'aces with a 2-4 kicker pay more');
  assert.ok(VP.perCoin('ddb', x([c(0), c(0, H), c(0, D), c(0, CL), c(1)]), 5) === 400);
});

test('video poker: double up, ace high, ties push', () => {
  assert.equal(VP.doubleResult(c(4), c(0, H)), 'win');
  assert.equal(VP.doubleResult(c(0), c(12, H)), 'lose');
  assert.equal(VP.doubleResult(c(7), c(7, D)), 'push');
});

// ------------------------------------------------------------------ slots
test('slots: every machine has a paytable, wilds substitute, scatters pay anywhere', () => {
  for (const id of MACHINE_IDS) {
    const m = MACHINES[id];
    assert.ok(m.name && m.lines.length === m.lineCount && m.reels.length >= 3);
    for (const line of m.lines) assert.equal(line.length, m.reels.length);
    const s = playSpin(m, 100, [m.reels.map(() => 0)]);
    assert.ok(s.payout >= 0 && Number.isInteger(s.payout));
  }
  const t = MACHINES.tailgate;
  assert.equal(lineWin(t, ['grill', 'ribs', 'ribs', 'soda', 'soda']).credits, t.pays.ribs[3], 'wild then 2 ribs = 3 ribs');
  assert.equal(lineWin(t, ['crown', 'grill', 'crown', 'soda', 'soda']), null, 'wild never stands in for the crown');
  const n = MACHINES.neon;
  const w = lineWin(n, ['x2', 'seven', 'seven']);
  assert.equal(w.credits, n.pays.seven[3] * 2, 'x2 wild doubles the line');
  assert.equal(FS_CAP, 50);
});

test('slots: free spins retrigger and stop at the cap; no infinite loop', () => {
  const m = MACHINES.tailgate;
  // find stops showing 3+ coolers
  const R = rng(9); let trig = null;
  for (let i = 0; i < 200000 && !trig; i++) {
    const st = m.reels.map(s => Math.floor(R() * s.length));
    if (evalSpin(m, st).spins) trig = st;
  }
  assert.ok(trig, 'a trigger exists');
  const p = playSpin(m, 100, [trig, ...Array.from({ length: 60 }, () => trig)]);
  assert.equal(p.free.length, FS_CAP, 'retriggers forever are capped');
});

// ------------------------------------------------------------------ modifiers
test('odds modifier: boosts round up, penalties never take more than the win', () => {
  assert.equal(bonus(100, 200, 5), 5);
  assert.equal(bonus(100, 201, 5), 6, 'ceil');
  assert.equal(bonus(100, 100, 12), 0, 'push: no bonus');
  assert.equal(bonus(100, 0, 12), 0, 'loss: no bonus');
  assert.equal(bonus(100, 200, -2), -2);
  assert.equal(bonus(100, 101, -2), 0, 'floor on penalties');
  assert.equal(bonus(1, 2, 12), 1, 'a 1-chip even-money win rounds a 12% boost up to 100%');
});
