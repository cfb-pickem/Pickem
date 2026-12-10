// node --test tools/casino/poker.test.mjs
// Picky's Video Poker logic: evaluator, paytable, draw order. The evaluator
// vectors are read straight out of tools/casino/sql/poker.test.sql so the JS
// and SQL evaluators are held to the exact same cases and rank ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HAND, PAYTABLE, rankHand, handName, handLabel, evaluate, multiplier, payout,
  drawReplace, parseCard, cardRank, cardSuit, rankText, suitText, isRed,
} from '../../js/casino/pokerLogic.js';

const hand = s => s.trim().split(/\s+/).map(parseCard);

const sql = readFileSync(new URL('./sql/poker.test.sql', import.meta.url), 'utf8');
const block = sql.slice(sql.indexOf('insert into vectors values'), sql.indexOf('do $$ declare v record'));
const SQL_VECTORS = [...block.matchAll(/\('([^']+)', '([^']+)', (\d+)\)/g)].map(m => [m[1], m[2], Number(m[3])]);

const VECTORS = [
  ['royal spades', '10S JS QS KS AS', 9],
  ['royal hearts unordered', 'AH 10H KH JH QH', 9],
  ['straight flush K high', '9D 10D JD QD KD', 8],
  ['steel wheel', 'AC 2C 3C 4C 5C', 8],
  ['straight flush 6 high', '2H 3H 4H 5H 6H', 8],
  ['quad aces', 'AS AH AD AC 7S', 7],
  ['quad twos', '2S 2H 2D 2C KS', 7],
  ['full house kings', 'KS KH KD 3C 3S', 6],
  ['full house twos over aces', '2S 2H 2D AC AS', 6],
  ['flush', '2D 7D 9D JD KD', 5],
  ['ace flush not straight', 'AH 2H 3H 4H 6H', 5],
  ['broadway mixed', '10S JH QD KC AS', 4],
  ['wheel mixed', 'AS 2H 3D 4C 5S', 4],
  ['straight middle', '5C 6D 7H 8S 9C', 4],
  ['straight K high not flush', '9H 10H JH QH KS', 4],
  ['no wraparound straight', 'QS KH AD 2C 3S', 0],
  ['trips sevens', '7S 7H 7D KC 2S', 3],
  ['trips aces', 'AS AH AD 9C 4S', 3],
  ['two pair kings fours', 'KS KH 4D 4C 9S', 2],
  ['two pair low', '2S 2H 3D 3C 9S', 2],
  ['pair of jacks', 'JS JH 4D 7C 9S', 1],
  ['pair of queens', 'QS QD 2H 5C 8S', 1],
  ['pair of kings', 'KS KH 2D 5C 8S', 1],
  ['pair of aces', 'AS AD 2H 5C 8S', 1],
  ['pair of tens pays nothing', '10S 10H 4D 7C 9S', 0],
  ['pair of twos pays nothing', '2S 2H 4D 7C 9S', 0],
  ['high card', '2S 4H 7D 9C JS', 0],
  ['four to a flush', '2H 5H 8H JH KS', 0],
  ['four to a straight', '5S 6H 7D 8C KS', 0],
  ['ace king junk', 'AS KH QD JC 9S', 0],
];

test('card encoding matches the site (rank = c % 13, suit = c / 13)', () => {
  assert.deepEqual(hand('AS 10H KD 2C'), [0, 22, 38, 40]);
  assert.equal(cardRank(38), 12); assert.equal(cardSuit(38), 2);
  assert.equal(rankText(22), '10'); assert.equal(suitText(22), '♥');
  assert.equal(isRed(22), true); assert.equal(isRed(0), false); assert.equal(isRed(40), false);
});

test('JS vectors are exactly the SQL test vectors', () => {
  assert.ok(SQL_VECTORS.length >= 30, `parsed ${SQL_VECTORS.length} SQL vectors`);
  assert.deepEqual(VECTORS, SQL_VECTORS);
});

for (const [name, cards, want] of VECTORS) {
  test(`rank: ${name} (${cards}) -> ${want}`, () => {
    assert.equal(rankHand(hand(cards)), want);
  });
}

test('every category is covered by a vector', () => {
  assert.deepEqual([...new Set(VECTORS.map(v => v[2]))].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('jacks or better boundary: every pair rank', () => {
  // Pair + three off-suit kickers that make nothing else.
  for (const [r, pays] of [['2', 0], ['3', 0], ['4', 0], ['5', 0], ['6', 0], ['7', 0], ['8', 0], ['9', 0],
    ['10', 0], ['J', 1], ['Q', 1], ['K', 1], ['A', 1]]) {
    const kick = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'].filter(x => x !== r);
    // pick kickers far enough apart to avoid straights
    const k = [kick[0], kick[3], kick[7]];
    const cards = hand(`${r}S ${r}H ${k[0]}D ${k[1]}C ${k[2]}S`);
    assert.equal(rankHand(cards), pays, `pair of ${r}`);
  }
});

test('paytable and payouts, every line (total returned = bet * multiplier)', () => {
  assert.deepEqual(PAYTABLE.map(p => [p.id, p.name, p.mult]), [
    [9, 'Royal Flush', 800], [8, 'Straight Flush', 50], [7, 'Four of a Kind', 25], [6, 'Full House', 9],
    [5, 'Flush', 6], [4, 'Straight', 4], [3, 'Three of a Kind', 3], [2, 'Two Pair', 2], [1, 'Jacks or Better', 1],
  ]);
  assert.deepEqual([...Array(10).keys()].map(multiplier), [0, 1, 2, 3, 4, 6, 9, 25, 50, 800]);
  for (const p of PAYTABLE) {
    assert.equal(multiplier(p.id), p.mult);
    assert.equal(payout(100, p.id), 100 * p.mult);
    assert.equal(handName(p.id), p.name);
  }
  assert.equal(payout(100, HAND.NOTHING), 0);
  assert.equal(payout(10, HAND.ROYAL_FLUSH), 8000);
  assert.equal(payout(250, HAND.JACKS_OR_BETTER), 250);
  assert.equal(payout(100, HAND.TWO_PAIR), 200);
});

test('labels for the deal screen', () => {
  assert.equal(handLabel(hand('KS KH 2D 5C 8S')), 'Pair of Kings');
  assert.equal(handLabel(hand('JS JH 4D 7C 9S')), 'Pair of Jacks');
  assert.equal(handLabel(hand('QS QD 2H 5C 8S')), 'Pair of Queens');
  assert.equal(handLabel(hand('AS AD 2H 5C 8S')), 'Pair of Aces');
  assert.equal(handLabel(hand('10S 10H 4D 7C 9S')), null);
  assert.equal(handLabel(hand('2S 4H 7D 9C JS')), null);
  assert.equal(handLabel(hand('KS KH 4D 4C 9S')), 'Two Pair');
  assert.equal(handLabel(hand('AS 2H 3D 4C 5S')), 'Straight');
  assert.equal(handLabel(hand('AC 2C 3C 4C 5C')), 'Straight Flush');
  assert.equal(handLabel(hand('10S JS QS KS AS')), 'Royal Flush');
  assert.deepEqual(evaluate(hand('KS KH KD 3C 3S')), { rank: 6, name: 'Full House', label: 'Full House', mult: 9 });
  assert.deepEqual(evaluate(hand('2S 4H 7D 9C JS')), { rank: 0, name: 'Nothing', label: null, mult: 0 });
});

test('bad hands are rejected', () => {
  assert.throws(() => rankHand([1, 1, 2, 3, 4]), /duplicate/);
  assert.throws(() => rankHand([1, 2, 3, 4]), /5 cards/);
  assert.throws(() => rankHand([1, 2, 3, 4, 52]), /bad card/);
});

const deckOf = s => { const top = hand(s); return [...top, ...[...Array(52).keys()].filter(c => !top.includes(c))]; };

test('draw: held cards stay, others replaced left to right by deck[5], deck[6], ...', () => {
  const deck = deckOf('JS JH 4D 7C 9S 2C 5D 8H');
  assert.deepEqual(drawReplace(deck, [0, 1]), hand('JS JH 2C 5D 8H'));
  const d2 = deckOf('AS 2H 3D 4C 6S 9H 10H JH QH');
  assert.deepEqual(drawReplace(d2, [4, 0, 0, 4]), hand('AS 9H 10H JH 6S'));
  const d3 = deckOf('KS KH 4D 4C 9S 7H 8H');
  assert.deepEqual(drawReplace(d3, [3, 2, 1, 0]), hand('KS KH 4D 4C 7H'));
  const d4 = deckOf('2S 4H 7D 9C JS 5C 6D 7H 8S 9D');
  assert.deepEqual(drawReplace(d4, []), hand('5C 6D 7H 8S 9D'));
  assert.deepEqual(drawReplace(d4, null), hand('5C 6D 7H 8S 9D'));
  assert.deepEqual(drawReplace(d4, [0, 1, 2, 3, 4]), hand('2S 4H 7D 9C JS'));
  assert.deepEqual(drawReplace(d4, [7, -1, 2]), hand('5C 6D 7D 7H 8S'));
});

test('evaluator agrees with a brute-force count over all 2,598,960 hands', () => {
  // Known Jacks or Better category counts for a 52-card deck.
  const want = { 9: 4, 8: 36, 7: 624, 6: 3744, 5: 5108, 4: 10200, 3: 54912, 2: 123552, 1: 337920, 0: 2062860 };
  const got = Object.fromEntries(Object.keys(want).map(k => [k, 0]));
  const h = [0, 0, 0, 0, 0];
  for (h[0] = 0; h[0] < 52; h[0]++) for (h[1] = h[0] + 1; h[1] < 52; h[1]++)
    for (h[2] = h[1] + 1; h[2] < 52; h[2]++) for (h[3] = h[2] + 1; h[3] < 52; h[3]++)
      for (h[4] = h[3] + 1; h[4] < 52; h[4]++) got[rankHand(h)]++;
  assert.deepEqual(got, want);
});
