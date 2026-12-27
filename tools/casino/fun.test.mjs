// Picky's Ten and the House Records, the page's own sums and words (the rules are in sql/ten.test.sql and sql/records.test.sql).
import test from 'node:test';
import assert from 'node:assert/strict';
import { betChoices, sayHand } from '../../js/casino/ten.js';
import { couldBe, tenLine, lastLine, markText, ordinal } from '../../js/casino/wall.js';

test('the bets on offer never go over the points or the limit', () => {
  const r = { min: 50, max: 500 };
  assert.deepEqual(betChoices(1000, r), [50, 100, 200, 300, 500]);
  assert.deepEqual(betChoices(250, r), [50, 100, 200, 250]);
  assert.deepEqual(betChoices(30, r), [30]);   // under the minimum: all of it, like the server
});
test('a hand is said by what it really made', () => {
  const l = (net, hands, dealer = [1, 2], dealer_total = 20) => ({ net, hands, dealer, dealer_total });
  assert.equal(sayHand(l(150, [{ result: 'blackjack' }])), 'Blackjack. +150');
  assert.equal(sayHand(l(-100, [{ result: 'bust' }])), 'Bust. -100');
  assert.equal(sayHand(l(0, [{ result: 'push' }])), 'Push');
  assert.equal(sayHand(l(0, [{ result: 'win' }, { result: 'lose' }])), 'Even');
  assert.equal(sayHand(l(200, [{ result: 'win' }], [1, 2, 3], 24)), 'Dealer busts. +200');
  assert.equal(sayHand(l(-100, [{ result: 'win' }, { result: 'bust' }, { result: 'lose' }])), '-100');
});
test('only a round that really could have set a mark asks the server', () => {
  const r = (bet, payout, hands) => ({ bet, payout, summary: { hands } });
  assert.deepEqual(couldBe('slots', [r(50, 5000)]), {});              // under 100
  assert.deepEqual(couldBe('slots', [r(100, 1500)]), { big_win: 1400, slot_x: 15 });
  const w = r(100, 200, [{ result: 'win', cards: [1, 2, 3] }]), p = r(100, 100), x = r(100, 0);
  assert.equal(couldBe('blackjack', [w, p, w, x, w]).bj_streak, 2);   // a push keeps the run, a loss ends it
  assert.equal(couldBe('blackjack', [w, w]).bj_cards, 3);
  assert.deepEqual(couldBe('blackjack', [p, w, w]), {});
  assert.deepEqual(couldBe('blackjack', []), {});
});
test('the lobby row says where I am and never who beat me before I finish', () => {
  const t = { rules: { hands: 10 }, finished: 2 };
  assert.deepEqual(tenLine(t), ['Ten hands of blackjack, the same cards for everybody. Most points takes the day. 2 players have finished today.', 'Play']);
  assert.deepEqual(tenLine({ ...t, finished: 1, me: { stack: 1250, hand_no: 4, done: false, log: [1, 2, 3, 4] } }), ['1,250 points with 6 to play. One player has finished today.', 'Finish']);
  assert.deepEqual(tenLine({ ...t, me: { stack: 900, done: true, log: [] }, board: [{ me: false, place: 1 }, { me: true, place: 2 }] }), ["You're 2nd of 2 today with 900 points.", 'Board']);
  assert.equal(lastLine({ yesterday: true, winners: ['A', 'B', 'C'], score: 1500 }), "Yesterday's winners: A, B and C, 1,500.");
  assert.equal(lastLine(null), '');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 21, 22].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '21st', '22nd']);
});
test('a mark reads as what it is', () => {
  assert.deepEqual(markText({ key: 'slot_x', value: 58.7, detail: { machine: 'tailgate' } }), ['58.7x the bet', 'Tailgate Inferno']);
  assert.deepEqual(markText({ key: 'slot_x', value: 262.45, detail: { machine: 'classic' } }), ['262x the bet', "Picky's Classic"]);
  assert.deepEqual(markText({ key: 'big_win', value: 450000, detail: { game: 'roulette' } }), ['450,000', 'roulette']);
});
