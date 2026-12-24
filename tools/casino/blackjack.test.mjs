// node --test tools/casino/blackjack.test.mjs
// Runs the SAME vectors as tools/casino/sql/blackjack.test.sql (parsed out of
// that file) against js/casino/blackjackLogic.js, plus a few JS-only checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  handTotal, isSoft, isNatural, canSplitCards, dealerPlay, settleHand,
  dealTable, actSeat, allowedFor, standSeat, seatOf, dealerView, handView, cardLabel, isRed,
} from '../../js/casino/blackjackLogic.js';
import { insuranceAsk, resultLine } from '../../js/casino/blackjack.js';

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
  const rules = ui.match(/const RULES = ([\s\S]*?);\n/)[1];
  assert.match(rules, /stands on soft 17/);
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
