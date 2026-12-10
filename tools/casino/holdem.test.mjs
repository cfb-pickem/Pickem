// node --test tools/casino/holdem.test.mjs
// Hold'em logic: best 5 of 7, side pots, split pots, legal actions. The evaluator
// vectors and showdowns are read straight out of tools/casino/sql/holdem.test.sql,
// so the JS and SQL evaluators are held to the exact same cards and scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  rank7, handName, category, compareHands, describe, parseCard, parseCards, cardText, isRed,
  buildPots, returnUncalled, splitPot, awardPots, fromButton, legalActions, clampRaise, quickSizes,
} from '../../js/casino/holdemLogic.js';

const sql = readFileSync(new URL('./sql/holdem.test.sql', import.meta.url), 'utf8');
const vecBlock = sql.slice(sql.indexOf('insert into vectors values'), sql.indexOf('create temp table showdowns'));
const SQL_VECTORS = [...vecBlock.matchAll(/\('([^']+)', '([^']+)', (\d+), (\d+)\)/g)]
  .map(m => ({ name: m[1], cards: m[2], cat: Number(m[3]), score: Number(m[4]) }));
const sdBlock = sql.slice(sql.indexOf('insert into showdowns values'), sql.indexOf('do $$ declare v record'));
const SQL_SHOWDOWNS = [...sdBlock.matchAll(/\('([^']+)', '([^']+)', '([^']+)', '([^']+)', (-?\d+)\)/g)]
  .map(m => ({ name: m[1], a: m[2], b: m[3], board: m[4], want: Number(m[5]) }));

test('vectors parsed from the SQL test', () => {
  assert.ok(SQL_VECTORS.length >= 19, `got ${SQL_VECTORS.length}`);
  assert.ok(SQL_SHOWDOWNS.length >= 12, `got ${SQL_SHOWDOWNS.length}`);
});

test('rank7 equals the SQL scores on every shared vector', () => {
  for (const v of SQL_VECTORS) {
    const s = rank7(parseCards(v.cards));
    assert.equal(s, v.score, v.name);
    assert.equal(category(s), v.cat, v.name);
  }
});

test('shared showdowns: same winner as SQL', () => {
  for (const v of SQL_SHOWDOWNS) {
    const got = compareHands(parseCards(`${v.a} ${v.board}`), parseCards(`${v.b} ${v.board}`));
    assert.equal(got, v.want, v.name);
  }
});

const name7 = s => handName(rank7(parseCards(s)));
test('every category by name', () => {
  assert.equal(name7('AH KH QH JH TH 2C 3D'), 'Royal Flush');
  assert.equal(name7('9C TC JC QC KC 2D 2H'), 'Straight Flush');
  assert.equal(name7('AD 2D 3D 4D 5D 9S 9H'), 'Straight Flush');       // steel wheel
  assert.equal(name7('7S 7H 7D 7C AS KD QH'), 'Four of a Kind');
  assert.equal(name7('5S 5H 5D KC KS 2D 3H'), 'Full House');
  assert.equal(name7('2C 4C 6C 8C TC KH KD'), 'Flush');
  assert.equal(name7('TS JH QD KC AS 2D 2H'), 'Straight');              // broadway
  assert.equal(name7('AS 2H 3D 4C 5S KD KH'), 'Straight');              // wheel over a pair
  assert.equal(name7('7S 7H 7D KC 2S 9D 4H'), 'Three of a Kind');
  assert.equal(name7('JS JH 4D 4C 9S 2D 3H'), 'Two Pair');
  assert.equal(name7('TS TH AD 8C 4S 3D 2H'), 'Pair');
  assert.equal(name7('AS JH 9D 7C 5S 3D 2H'), 'High Card');
});

test('straights: wheel is 5 high, broadway is ace high, no wraparound', () => {
  const wheel = rank7(parseCards('AS 2H 3D 4C 5S 9D JH'));
  const six = rank7(parseCards('2H 3D 4C 5S 6S 9D JH'));
  const broadway = rank7(parseCards('TS JH QD KC AS 2D 4H'));
  assert.ok(six > wheel && broadway > six);
  assert.equal(category(rank7(parseCards('QS KH AD 2C 3S 8D 9H'))), 0, 'Q-K-A-2-3 is not a straight');
  assert.equal(rank7(parseCards('AS 2H 3D 4C 5S')), wheel, 'wheel score does not depend on the extra cards');
});

test('kickers and split boards', () => {
  const board = 'AS 9C 7S 4D 2H';
  assert.equal(compareHands(parseCards(`AH KD ${board}`), parseCards(`AC QH ${board}`)), 1, 'king kicker');
  assert.equal(compareHands(parseCards('3H 2D AS JH 9D 7C 5S'), parseCards('4H 2C AS JH 9D 7C 5S')), 0, 'board plays');
  assert.equal(compareHands(parseCards('2H 2D KS KH 7D 7C QS'), parseCards('3H 4D KS KH 7D 7C QS')), 0, 'counterfeit');
  assert.equal(compareHands(parseCards('AH 3C KS KH 7D 7C 2S'), parseCards('QH 3D KS KH 7D 7C 2S')), 1, 'two pair kicker');
  assert.equal(compareHands(parseCards('KD 2C KS KH 4D 4C 9S'), parseCards('4H 9D KS KH 4D 4C 9S')), 1, 'kings full beats fours full');
  assert.equal(compareHands(parseCards('AH 4H 2H 7H 9H JD 3C'), parseCards('KH QH 2H 7H 9H JD 3C')), 1, 'flush high card');
  assert.equal(describe(parseCards('AS AH')), 'Pair');
  assert.equal(describe(parseCards('AS KH')), 'High Card');
  assert.equal(describe([]), '');
});

test('card helpers', () => {
  assert.deepEqual(parseCards('AS 10H TD KC'), [0, 22, 35, 51]);
  assert.equal(cardText(parseCard('10H')), '10♥');
  assert.equal(cardText(0), 'A♠');
  assert.ok(isRed(parseCard('QD')) && !isRed(parseCard('QC')));
  assert.throws(() => parseCard('ZZ'));
  assert.throws(() => rank7([52]));
});

// The six-max hand from holdem.test.sql: three all-ins of different sizes.
const SIX = [
  { seat: 2, total: 10, folded: true, cards: parseCards('5D 6D') },
  { seat: 3, total: 1500, folded: false, cards: parseCards('AS AD') },
  { seat: 4, total: 400, folded: false, cards: parseCards('JH JC') },
  { seat: 5, total: 900, folded: false, cards: parseCards('9S 9D') },
  { seat: 6, total: 1500, folded: false, cards: parseCards('KS KD') },
  { seat: 1, total: 0, folded: true, cards: parseCards('3S 3H') },
];
const SIX_BOARD = parseCards('2C 7D 9H JS 4C');

test('side pots: three all-ins of different sizes', () => {
  assert.deepEqual(buildPots(SIX), [
    { amount: 1610, eligible: [3, 4, 5, 6] },
    { amount: 1500, eligible: [3, 5, 6] },
    { amount: 1200, eligible: [3, 6] },
  ]);
  const { won, pots } = awardPots(SIX, SIX_BOARD, 1);
  assert.deepEqual(pots.map(p => p.winners), [[4], [5], [3]]);
  assert.deepEqual(won, { 1: 0, 2: 0, 3: 1200, 4: 1610, 5: 1500, 6: 0 });
  const totalIn = SIX.reduce((s, p) => s + p.total, 0);
  assert.equal(Object.values(won).reduce((a, b) => a + b, 0), totalIn, 'every chip awarded');
});

test('side pots: short all-in wins only the main pot', () => {
  const ps = [
    { seat: 1, total: 100, folded: false, cards: parseCards('AS AH') },   // best, short
    { seat: 2, total: 500, folded: false, cards: parseCards('KS KH') },
    { seat: 3, total: 500, folded: false, cards: parseCards('QS QH') },
  ];
  const { won, pots } = awardPots(ps, parseCards('2C 7D 9H JS 4C'), 3);
  assert.deepEqual(pots, [
    { amount: 300, eligible: [1, 2, 3], winners: [1] },
    { amount: 800, eligible: [2, 3], winners: [2] },
  ]);
  assert.deepEqual(won, { 1: 300, 2: 800, 3: 0 });
});

test('uncalled bet goes back before pots are built', () => {
  const out = returnUncalled([{ seat: 1, total: 1000, folded: false }, { seat: 2, total: 300, folded: false }, { seat: 3, total: 20, folded: true }]);
  assert.deepEqual(out.map(p => p.total), [300, 300, 20]);
  assert.deepEqual(buildPots(out), [{ amount: 620, eligible: [1, 2] }]);
  // tie at the top: nothing to return
  assert.deepEqual(returnUncalled([{ seat: 1, total: 50 }, { seat: 2, total: 50 }]).map(p => p.total), [50, 50]);
});

test('everyone folds: the last player takes it all, uncalled part back', () => {
  const { won } = awardPots([
    { seat: 3, total: 10, folded: true }, { seat: 4, total: 20, folded: false }, { seat: 5, total: 0, folded: true },
  ], [], 5);
  assert.deepEqual(won, { 3: 0, 4: 20, 5: 0 });
});

test('split pots: odd chips to the first winner left of the button', () => {
  assert.deepEqual(splitPot(217, [4, 5]), [{ seat: 4, amount: 109 }, { seat: 5, amount: 108 }]);
  assert.deepEqual(splitPot(100, [6, 1, 2]), [{ seat: 6, amount: 34 }, { seat: 1, amount: 33 }, { seat: 2, amount: 33 }]);
  assert.deepEqual(fromButton([1, 2, 4, 5, 6], 4), [5, 6, 1, 2, 4]);
  // the split hand from holdem.test.sql: button 3, broadway on the board
  const ps = [
    { seat: 4, total: 76, folded: false, cards: parseCards('2S 3D') },
    { seat: 5, total: 76, folded: false, cards: parseCards('4S 5D') },
    { seat: 1, total: 45, folded: true, cards: parseCards('6S 7D') },
    { seat: 3, total: 20, folded: true, cards: parseCards('8S 9D') },
  ];
  const { won, pots } = awardPots(ps, parseCards('TC JD QH KS AC'), 3);
  assert.deepEqual(pots, [{ amount: 217, eligible: [4, 5], winners: [4, 5] }]);
  assert.deepEqual(won, { 4: 109, 5: 108, 1: 0, 3: 0 });
  // button 4: seat 5 is first left of it and gets the odd chip
  assert.deepEqual(awardPots(ps, parseCards('TC JD QH KS AC'), 4).won, { 4: 108, 5: 109, 1: 0, 3: 0 });
});

test('legal actions and min raise', () => {
  // small blind preflop (same object the SQL test expects from casino_holdem_can)
  assert.deepEqual(legalActions({ stack: 1990, bet: 10, curBet: 20, minRaise: 20 }),
    { fold: true, check: false, call: true, call_amount: 10, bet: false, raise: true, min: 40, max: 2000 });
  // big blind option: check or raise
  const bb = legalActions({ stack: 1980, bet: 20, curBet: 20, minRaise: 20 });
  assert.equal(bb.check, true); assert.equal(bb.call, false); assert.equal(bb.raise, true); assert.equal(bb.min, 40);
  // facing a raise to 100 (last raise 80): min re-raise is to 180
  assert.equal(legalActions({ stack: 2000, bet: 20, curBet: 100, minRaise: 80 }).min, 180);
  // new street, no bet: bet at least the big blind
  const open = legalActions({ stack: 500, bet: 0, curBet: 0, minRaise: 20 });
  assert.equal(open.bet, true); assert.equal(open.raise, false); assert.equal(open.check, true); assert.equal(open.min, 20); assert.equal(open.max, 500);
  // short stack facing a bet bigger than it: call is all in, no raise
  const short = legalActions({ stack: 15, bet: 0, curBet: 20, minRaise: 20 });
  assert.equal(short.call, true); assert.equal(short.call_amount, 15); assert.equal(short.raise, false);
  // can raise but not a full raise: min is all in
  const thin = legalActions({ stack: 120, bet: 0, curBet: 100, minRaise: 100 });
  assert.equal(thin.raise, true); assert.equal(thin.min, 120); assert.equal(thin.max, 120);
  assert.equal(clampRaise(5, thin), 120);
  assert.equal(clampRaise(99999, bb), 2000);
});

test('quick sizes: half pot, pot, all in', () => {
  const can = legalActions({ stack: 1700, bet: 0, curBet: 0, minRaise: 20 });
  assert.deepEqual(quickSizes({ potTotal: 200, curBet: 0, bet: 0, can }), { half: 100, pot: 200, allin: 1700 });
  // facing 50 into 150 (pot includes the bet): pot raise = 50 + (150 + 50) = 250
  const can2 = legalActions({ stack: 1000, bet: 0, curBet: 50, minRaise: 50 });
  assert.deepEqual(quickSizes({ potTotal: 150, curBet: 50, bet: 0, can: can2 }), { half: 150, pot: 250, allin: 1000 });
});

// ---- 20261210170700_casino_holdem_nl.sql: hand names, the short all-in rule, SQL fuzz
import { handDesc, describeFull } from '../../js/casino/holdemLogic.js';
import { execFileSync } from 'node:child_process';

const nlSql = readFileSync(new URL('./sql/holdem_nl.test.sql', import.meta.url), 'utf8');
const DESC = [...nlSql.slice(nlSql.indexOf('-- Hand names.'), nlSql.indexOf("'client hand_desc'"))
  .matchAll(/\('([2-9TJQKA][SHDC](?: [0-9TJQKA]+[SHDC])+)', '([^']+)'\)/g)].map(m => ({ cards: m[1], want: m[2] }));

test('handDesc names every hand like casino_holdem_hand_desc', () => {
  assert.ok(DESC.length >= 10, `got ${DESC.length}`);
  for (const d of DESC) assert.equal(handDesc(rank7(parseCards(d.cards))), d.want, d.cards);
  assert.equal(describeFull(parseCards('AS AH')), 'Pair of Aces');
  assert.equal(describeFull(parseCards('KD 2C KS KH 4D 4C 9S')), 'Full House, Kings full of Fours');
});

test('short all-in: a player who already acted may only call or fold', () => {
  const locked = legalActions({ stack: 1700, bet: 300, curBet: 400, minRaise: 280, locked: true });
  assert.equal(locked.raise, false); assert.equal(locked.call, true); assert.equal(locked.call_amount, 100);
  // what they face adds up to a full raise: reopened
  assert.equal(legalActions({ stack: 1700, bet: 300, curBet: 700, minRaise: 280, locked: true }).raise, true);
  // not locked (had not acted yet): may raise
  assert.equal(legalActions({ stack: 1700, bet: 0, curBet: 400, minRaise: 280 }).raise, true);
});

// Random 7-card hands through Postgres (the shared local Supabase stack, or
// CASINO_PG_URL). Skipped when no database answers.
test('fuzz: SQL rank7 / hand_desc == JS on random hands', (t) => {
  const url = process.env.CASINO_PG_URL || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
  const hands = [];
  for (let i = 0; i < 400; i++) {
    const deck = [...Array(52).keys()];
    for (let j = 0; j < 7; j++) { const r = j + Math.floor(Math.random() * (52 - j)); [deck[j], deck[r]] = [deck[r], deck[j]]; }
    hands.push(deck.slice(0, 5 + (i % 3)));
  }
  const q = `select coalesce(string_agg(public.casino_holdem_rank7(h::int[])::text || '|' ||
      coalesce(public.casino_holdem_hand_desc(public.casino_holdem_rank7(h::int[])), ''), E'\\n' order by i), '')
    from unnest(array[${hands.map(h => `'{${h.join(',')}}'`).join(',')}]) with ordinality u(h, i)`;
  let out;
  try {
    out = execFileSync('psql', [url, '-tAc', q], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    t.skip(`no database: ${String(e.message).split('\n')[0]}`);
    return;
  }
  const rows = out.trim().split('\n');
  assert.equal(rows.length, hands.length);
  rows.forEach((row, i) => {
    const [score, desc] = row.split('|');
    const js = rank7(hands[i]);
    assert.equal(Number(score), js, `rank7 ${hands[i]}`);
    if (desc) assert.equal(desc, handDesc(js), `desc ${hands[i]}`);
  });
});
