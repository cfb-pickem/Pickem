// node --test tools/casino/blackjack.test.mjs
// Runs the SAME vectors as tools/casino/sql/blackjack.test.sql (parsed out of
// that file) against js/casino/blackjackLogic.js, plus a few JS-only checks.
import { LADDER, tableLevel } from '../../js/casino/ladder.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  handTotal, isSoft, isNatural, canSplitCards, dealerPlay, settleHand,
  dealTable, actSeat, allowedFor, standSeat, seatOf, dealerView, handView, cardLabel, isRed,
  PP_PAYS, T3_PAYS, perfectPairs, twentyOnePlus3,
} from '../../js/casino/blackjackLogic.js';
import { DEALERS, line } from '../../js/casino/dealer.js';
import { insuranceAsk, resultLine, shoeFor, countHand, shoeLine, netText, isBig, freshLine, QUIPS } from '../../js/casino/blackjack.js';

const sql = readFileSync(fileURLToPath(new URL('./sql/blackjack.test.sql', import.meta.url)), 'utf8');
const V = JSON.parse(sql.match(/select \$vectors\$([\s\S]*?)\$vectors\$::jsonb/)[1]);

test('shared vectors are present', () => {
  for (const k of ['totals', 'naturals', 'split', 'dealer', 'settle', 'rounds']) assert.ok(V[k].length > 0, k);
});

test('totals and soft aces (shared)', () => {
  for (const [cards, total, soft] of V.totals) {
    assert.equal(handTotal(cards), total, `total ${cards}`);
    assert.equal(isSoft(cards), soft, `soft ${cards}`);
  }
});

test('naturals (shared)', () => {
  for (const [cards, want] of V.naturals) assert.equal(isNatural(cards), want, `natural ${cards}`);
});

test('split eligibility by blackjack value (shared)', () => {
  for (const [cards, want] of V.split) assert.equal(canSplitCards(cards), want, `split ${cards}`);
});

test('dealer stands on all 17s (shared)', () => {
  for (const [dealer, next, final] of V.dealer) assert.deepEqual(dealerPlay(dealer, next), final, `dealer ${dealer}`);
});

test('payouts for every outcome (shared)', () => {
  for (const [cards, bet, split, dealer, result, payout] of V.settle) {
    assert.deepEqual(settleHand({ cards, bet, split }, dealer), { result, payout }, `settle ${JSON.stringify([cards, bet, split, dealer])}`);
  }
});

test('payout spot checks', () => {
  const s = (cards, bet, dealer, split = false) => settleHand({ cards, bet, split }, dealer);
  assert.deepEqual(s([0, 12], 100, [9, 6]), { result: 'blackjack', payout: 250 });   // 3:2
  assert.deepEqual(s([0, 12], 25, [9, 6]), { result: 'blackjack', payout: 62 });     // 25 + floor(37.5)
  assert.deepEqual(s([0, 12], 1, [9, 6]), { result: 'blackjack', payout: 2 });       // 1 + floor(1.5)
  assert.deepEqual(s([9, 8], 100, [9, 6]), { result: 'win', payout: 200 });
  assert.deepEqual(s([9, 6], 100, [9, 6]), { result: 'push', payout: 100 });
  assert.deepEqual(s([9, 5], 100, [9, 7]), { result: 'lose', payout: 0 });
  assert.deepEqual(s([9, 5, 9], 100, [9, 5, 9]), { result: 'bust', payout: 0 });     // bust loses even vs dealer bust
  assert.deepEqual(s([5, 4, 9], 200, [9, 7]), { result: 'win', payout: 400 });       // doubled win
  assert.deepEqual(s([5, 4, 1], 200, [9, 7]), { result: 'lose', payout: 0 });        // doubled loss
  assert.deepEqual(s([0, 9], 100, [9, 7], true), { result: 'win', payout: 200 });    // split 21 is not blackjack
  assert.deepEqual(s([0, 9], 100, [26, 22]), { result: 'push', payout: 100 });       // bj vs dealer bj
  assert.deepEqual(s([9, 10], 100, [26, 22]), { result: 'lose', payout: 0 });        // 20 vs dealer bj
});

for (const r of V.rounds) {
  test(`round (shared): ${r.name}`, () => {
    const t = dealTable(r.deck, r.bets.map((bet, i) => ({ seat: i + 1, bet })));
    const cost = r.bets.slice();
    for (const [seat, action] of r.actions) {
      assert.ok(['playing', 'insurance'].includes(t.phase), `playing before ${seat} ${action}`);
      assert.equal(dealerView(t).cards[1], null, 'hole hidden while playing');
      assert.ok(allowedFor(t, seat, 1e9)[action], `can ${action}`);
      cost[seat - 1] += actSeat(t, seat, action, 1e9).cost;
    }
    assert.equal(t.phase, 'done');
    assert.deepEqual(t.dealer, r.dealer, 'dealer');
    r.bets.forEach((bet, i) => {
      const s = seatOf(t, i + 1);
      assert.deepEqual(s.hands.map(h => h.result), r.results[i], `seat ${i + 1} results`);
      assert.deepEqual(s.hands.map(h => h.payout), r.payouts[i], `seat ${i + 1} payouts`);
      assert.equal(s.payout, r.payout[i], `seat ${i + 1} payout`);
      assert.equal(cost[i], r.cost[i], `seat ${i + 1} cost`);
      if (r.cards) assert.deepEqual(s.hands.map(h => h.cards), r.cards[i], 'cards');
    });
  });
}

test('views hide the hole card until the dealer plays', () => {
  const t = dealTable([9, 9, 8, 7, 4], [{ seat: 1, bet: 100 }]);
  assert.deepEqual(dealerView(t), { cards: [9, null], total: 10 });
  assert.deepEqual(handView(t.seats[0].hands[0]),
    { cards: [9, 8], bet: 100, total: 19, soft: false, done: false, doubled: false, split: false,
      surrendered: false, even_money: false, result: null, payout: null });
  actSeat(t, 1, 'stand', 1e9);
  assert.deepEqual(dealerView(t), { cards: [9, 7], total: 18 });
  assert.deepEqual(dealerView(null), { cards: [], total: 0 });
});

test('double/split refused when the wallet cannot cover, nothing changes', () => {
  const t = dealTable([4, 9, 17, 7, 9, 9], [{ seat: 1, bet: 100 }]);   // 5+5 vs T8
  assert.deepEqual(allowedFor(t, 1, 50), { hit: true, stand: true, double: false, split: false, surrender: true,
    insurance: false, no_insurance: false, even_money: false });
  const before = JSON.stringify(t);
  assert.throws(() => actSeat(t, 1, 'double', 50), /not enough Picky Bucks/);
  assert.throws(() => actSeat(t, 1, 'split', 50), /not enough Picky Bucks/);
  assert.equal(JSON.stringify(t), before);
});

test('rule errors', () => {
  const t = dealTable([1, 9, 2, 7, 1, 9], [{ seat: 1, bet: 100 }]);    // 2+3 vs T8
  assert.throws(() => actSeat(t, 1, 'split', 1e9), /can't split now/);
  actSeat(t, 1, 'hit', 1e9);
  assert.throws(() => actSeat(t, 1, 'double', 1e9), /can't double now/);
  assert.throws(() => actSeat(t, 1, 'surrender', 1e9), /can't surrender now/);
  assert.throws(() => actSeat(t, 2, 'hit', 1e9), /no hand in play/);
  actSeat(t, 1, 'stand', 1e9);
  assert.throws(() => actSeat(t, 1, 'hit', 1e9), /no hand in play/);
  assert.throws(() => dealTable([0, 1, 2, 3], []), /no bets/);
});

test('timeout stands a seat; the rest of the table settles independently', () => {
  // seat 1: T9 = 19, seat 2: T8 = 18, dealer T7 = 17
  const t = dealTable([9, 9, 9, 8, 7, 6], [{ seat: 1, bet: 100 }, { seat: 2, bet: 50 }]);
  actSeat(t, 1, 'stand', 1e9);
  assert.equal(t.phase, 'playing');
  standSeat(t, 2);
  assert.equal(t.phase, 'done');
  assert.deepEqual(t.seats.map(s => s.payout), [200, 100]);
});

test('card labels', () => {
  assert.equal(cardLabel(0), 'A♠');
  assert.equal(cardLabel(22), '10♥');
  assert.equal(cardLabel(51), 'K♣');
  assert.equal(isRed(13) && isRed(38) && !isRed(0) && !isRed(51), true);
});

// Adversarial pass 2026-12-10: the rules printed under the felt and the lines
// on screen must match what the engine does.
test('felt rule text matches the engine; no dead UI copy', () => {
  const ui = readFileSync(fileURLToPath(new URL('../../js/casino/blackjack.js', import.meta.url)), 'utf8');
  const rulesText = new Function('LADDER', 'tableLevel', `return ${ui.match(/const rulesText = ([\s\S]*?);\n/)[1]}`)(LADDER, tableLevel), rules = rulesText({ s17: true, surrender: true });
  assert.match(rules, /stands on soft 17/); assert.match(rules, /house edge is 0\.34% if you play it right\./);
  const club = rulesText({ s17: false, surrender: false });   // the $100 Million Club's own table (ladder.js)
  assert.match(club, /Dealer hits soft 17/); assert.match(club, /No surrender/); assert.match(club, /0\.63% if you play it right, 0\.34% on the main floor/);
  assert.deepEqual(dealerPlay([0, 5], [9]), [0, 5], 'dealer stands on soft 17, as the felt says');
  assert.match(rules, /Blackjack pays 3:2/);
  assert.equal(settleHand({ cards: [0, 12], bet: 100 }, [9, 7]).payout, 250);
  assert.match(rules, /up to three times for four hands/);
  assert.match(rules, /Insurance pays 2:1/);
  assert.match(rules, /Late surrender/);
  assert.doesNotMatch(ui, /broke button/i, 'there is no broke button; the refill prompt opens by itself');
  assert.doesNotMatch(ui, /—/, 'no em dashes in user-facing text');
});

// 2026-12-23 bug hunt (BJ-6, BJ-7): the words match what the hand paid.
test('result line: insurance and side bets are named when they decide it', () => {
  const seat = (result, bet, payout, more = {}) => ({ hands: [{ result, bet }], payout, ...more });
  assert.equal(resultLine(seat('win', 100, 200)).text, 'You win +100');
  assert.equal(resultLine(seat('push', 100, 100)).text, 'Push');
  assert.equal(resultLine(seat('lose', 100, 0)).text, 'Dealer wins -100');
  assert.equal(resultLine(seat('lose', 100, 150, { insurance: 50, ins_payout: 150 })).text, 'Dealer blackjack, insured, even');
  assert.equal(resultLine(seat('lose', 101, 150, { insurance: 50, ins_payout: 150 })).text, 'Dealer blackjack, insured -1');
  const side_res = { pp: { amount: 20, payout: 520 }, t3: { amount: 30, payout: 0 } };
  assert.deepEqual(resultLine(seat('bust', 50, 520, { side_res })), { text: 'Bust, side bets pay +420', net: 420 });
  assert.equal(resultLine(seat('win', 50, 100, { side_res: { pp: { amount: 50, payout: 0 } } })).text, 'You win, even');
});
test('the insurance question gives a price only when it can be bought', () => {
  assert.match(insuranceAsk(100, { insurance: true }), /costs 50 and pays 2:1/);
  assert.match(insuranceAsk(100, { insurance: false }), /costs 50, more than you have left/);
  assert.match(insuranceAsk(1, { insurance: false }), /too small to insure/);
  assert.match(insuranceAsk(100, { even_money: true }), /even money/);
});

// 2026-12-26: hand 200 feels different from hand 199. The shoe is a chapter.
const deal = (t, nets) => nets.reduce((a, net) => countHand(a, a.hand + 1, net), t);

test('the shoe adds up my hands: won, lost, pushed, the net and the longest run', () => {
  const t = deal(shoeFor(null, 12, 3), [100, 150, 100, 0, -200, 200, 400, -100]);
  assert.deepEqual([t.n, t.won, t.lost, t.push, t.net, t.run, t.best], [8, 5, 2, 1, 650, 0, 3]);
  assert.equal(shoeLine(t), 'Shoe done: 8 hands, +650. Best run 3.');
  assert.equal(shoeLine(deal(shoeFor(null, 1, 1), [-100])), 'Shoe done: 1 hand, -100.');
  assert.equal(netText(0), 'even');
  assert.ok(!Object.keys(t).some(k => /los(s|ing)/i.test(k)), 'no losing run is kept');
});

test('a hand counts once; a loss ends the run, a push keeps it', () => {
  const t = deal(shoeFor(null, 12, 3), [100, 100]);
  assert.equal(countHand(t, t.hand, 100), t, 'the same hand again (a reload)');
  assert.equal(countHand(t, t.hand - 1, 100), t, 'an older one');
  assert.equal(countHand(t, 40, 100).run, 3, 'hands sat out in between do not matter');
  assert.equal(countHand(t, 40, 0).run, 2, 'a push neither adds nor ends it');
  assert.equal(countHand(countHand(t, 40, 0), 41, 100).run, 3);
  assert.equal(countHand(t, 40, -5).run, 0);
});

test('a new shoe starts over, the run carries on, another table is a clean slate', () => {
  const t = deal(shoeFor(null, 12, 3), [100, 100, 100, 100]);
  assert.equal(shoeFor(t, 12, 3), t);
  const next = shoeFor(t, 12, 4);
  assert.deepEqual([next.n, next.net, next.run, next.best, next.hand], [0, 0, 4, 0, 4]);
  assert.deepEqual((({ run, best }) => [run, best])(deal(next, [100, 100])), [6, 2], 'the best run is this shoe\'s own');
  assert.equal(deal(next, [0, 100]).best, 1, 'a push does not add to it');
  assert.deepEqual([shoeFor(t, 13, 3).run, shoeFor(t, 13, 3).hand], [0, 0]);
});

test('a big win is measured against my own usual bet', () => {
  assert.equal(isBig(300, [100, 100, 5000]), true);
  assert.equal(isBig(200, [100]), false, 'a plain double is not');
  assert.equal(isBig(1500, [1000, 1000, 100]), false, 'over 1,000, but a usual blackjack for them');
  assert.equal(isBig(30, [10, 10, 10]), true);
  assert.equal(isBig(-500, [10]), false);
});

test('Picky: ten lines each for win, lose, push, blackjack and bust, none twice in a shoe', () => {
  const none = { status: null, rival: null };
  for (const k of ['win', 'lose', 'push', 'blackjack', 'bust']) {
    const n = (QUIPS[k].any || QUIPS[k]).length, used = [];
    assert.ok(n >= 10, `${k}: ${n}`);
    const said = Array.from({ length: n }, () => freshLine(QUIPS[k], used, none));
    assert.equal(new Set(said).size, n, k);
    assert.ok(said.every(Boolean));
    assert.equal(freshLine(QUIPS[k], used, none), '', `${k}: out of lines, not a repeat`);
  }
});

test('dealers call the bust they have, and a run of 5, 7 or 10 without promising anything', () => {
  DEALERS.forEach((d, i) => {
    assert.ok(!Object.values(d.lines).flat().some(l => /twenty-(two|three|four|five|six)/i.test(l)), `${d.name} has a fixed bust total`);
    assert.ok(d.lines.run.length, d.name);
    for (const l of d.lines.run) assert.doesNotMatch(l, /\b(hot|due|lucky|streak|keep)\b/i, l);
    for (let h = 0; h < 20; h++) assert.doesNotMatch(line(i, 'bust', h, { N: 'Twenty-five' }) + line(i, 'run', h, { run: 'five', Run: 'Five' }), /[{}]/);
  });
});

test('the house edges in the rules are the exact ones, 6 decks', () => {
  const left = Array(52).fill(6);
  let pp = 0, t3 = 0;
  for (let a = 0; a < 52; a++) { const wa = left[a]--;
    for (let b = 0; b < 52; b++) { const wb = wa * left[b]--; const p = perfectPairs(a, b); pp += wb * (p ? PP_PAYS[p] : -1);
      for (let c = 0; c < 52; c++) { const k = twentyOnePlus3(a, b, c); t3 += wb * left[c] * (k ? T3_PAYS[k] : -1); }
      left[b]++; }
    left[a]++; }
  const edge = (sum, n) => (-100 * sum / n).toFixed(1);
  const ui = readFileSync(fileURLToPath(new URL('../../js/casino/blackjack.js', import.meta.url)), 'utf8');
  assert.match(ui, new RegExp(`Perfect Pairs \\([^)]*house edge ${edge(pp, 312 * 311)}%\\)`));
  assert.match(ui, new RegExp(`21\\+3 \\([^)]*house edge ${edge(t3, 312 * 311 * 310)}%\\)`));
});
