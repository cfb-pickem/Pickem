// Pure helpers behind the new casino screens (jackpot meters, history, video
// slots, roulette felt, craps felt, video poker), plus a copy audit.
//   node --test tools/casino/ui.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { meterNote, recentLine, metersFor, byNote, fmt as meterFmt } from '../../js/casino/jackpot.js';
import { describe, foldSession, lostRounds } from '../../js/casino/history.js';
import { winCells, chipsFor, paytableRows, freeCounts } from '../../js/casino/videoslots.js';
import { againBets, betForTap, betName, findSpin, sameBet } from '../../js/casino/roulette.js';
import { fitAmount, mergeWager, oddsRoom, rebetWagers, resultLine } from '../../js/casino/craps.js';
import { rowPay, splitBet } from '../../js/casino/poker.js';
import { MACHINES, MACHINE_IDS, FS_CAP, playSpin, randomStops, evalSpin, validBet } from '../../js/casino/machines.js';
import { paidOut } from '../../js/casino/reelfx.js';
import { exact } from './rtp/slots-exact.mjs';
import { coverage, DZ } from '../../js/casino/rouletteLogic.js';
import { addBet, POINTS, ODDS_MAX, LAY_MAX } from '../../js/casino/crapsLogic.js';
import { GAMES } from '../../js/casino/vpVariants.js';
import { fitBet, CHIP_SETS, roomChips, chipLabel, chipStep } from '../../js/casino/ui.js';

test('jackpot meter notes and the last-hit line', () => {
  assert.equal(meterNote({ tier: 'mini', must_hit_by: 2500 }), 'Must hit by 2,500');
  assert.equal(meterNote({ tier: 'major', must_hit_by: null }), '4 crowns on a line');
  assert.equal(meterNote({ tier: 'grand', must_hit_by: null }), '5 crowns or a max-coin royal');
  assert.equal(recentLine([]), '');
  assert.equal(recentLine(null), '');
  assert.equal(recentLine([{ name: 'Kev', tier: 'minor', amount: 12345 }]), 'Last hit: Kev took the Minor for 12,345');
});

test('jackpot meters: a bet over 1,000 shows the Mini and Minor of its own size', () => {
  const tiers = [{ tier: 'mini', name: 'Mini', amount: 1200, must_hit_by: 2500 }, { tier: 'minor', name: 'Minor', amount: 12000, must_hit_by: 25000 },
    { tier: 'major', name: 'Major', amount: 146000 }, { tier: 'grand', name: 'Grand', amount: 558000 }];
  const sizes = [10, 100, 1000].map(s => ({ max_bet: s * 1000, tiers: [{ tier: 'mini', amount: 1100 * s, must_hit_by: 2500 * s }, { tier: 'minor', amount: 11000 * s, must_hit_by: 25000 * s }] }));
  const minis = bet => metersFor({ tiers, sizes }, bet).map(t => t.amount);
  assert.deepEqual([0, 1000, 1001, 10000, 10001, 600000, 5e9].map(b => minis(b)[0]), [1200, 1200, 11000, 11000, 110000, 1100000, 1100000]);
  assert.deepEqual(minis(600000), [1100000, 11000000, 146000, 558000], 'one Major and one Grand for everybody');
  assert.deepEqual(metersFor({ tiers, sizes: [] }, 600000).map(t => t.amount), minis(1), 'sizes off, or a server without them: the small pair');
  assert.deepEqual(metersFor(null, 5), []);
  assert.deepEqual([25e3, 25e4, 25e5, 25e8].map(c => meterNote({ tier: 'mini', must_hit_by: c })), ['Must hit by 25,000', 'Must hit by 250K', 'Must hit by 2.5M', 'Must hit by 2.5B']);
  assert.deepEqual([250000, 2500000, 25e9].map(byNote), [' by 250K', ' by 2.5M', ' by 25B']);
  assert.deepEqual([9999999, 17519999, 1754999999].map(meterFmt), ['9,999,999', '17.51M', '1.75B'], 'never shown higher than it is');
});

test('history: session tally counts each settled row once, in order, and keeps the best net', () => {
  const rows = [{ id: 5, bet: 100, payout: 0 }, { id: 4, bet: 100, payout: 300 }, { id: 3, bet: 50, payout: 50 }];
  const t0 = { rounds: 0, wagered: 0, paid: 0, best: 0, lastId: 3 };
  const t1 = foldSession(t0, rows);
  assert.deepEqual(t1, { rounds: 2, wagered: 200, paid: 300, best: 200, lastId: 5 });
  assert.deepEqual(foldSession(t1, rows), t1, 'folding the same rows again changes nothing');
  const t2 = foldSession(t1, [{ id: 6, bet: 10, payout: 0 }, ...rows]);
  assert.equal(t2.rounds, 3);
  assert.equal(t2.wagered, 210);
  assert.equal(foldSession(null, []).rounds, 0);
});

test('history: one short label per game', () => {
  assert.equal(describe('roulette', { summary: { pocket: DZ, wheel: 'american' } }), '00 (US)');
  assert.equal(describe('roulette', { summary: { pocket: 17, wheel: 'european' } }), '17 (EU)');
  assert.equal(describe('craps', { summary: { dice: [3, 4], sum: 7 } }), '3+4 = 7');
  assert.equal(describe('slots', { summary: { machine: 'tailgate', free_spins: 10, jackpot: 1000 } }), 'tailgate, 10 free spins, JACKPOT');
  assert.equal(describe('poker', { summary: { hand: 'four_deuces', doubles: 2 } }), 'four deuces, doubled 2x');
  assert.equal(describe('blackjack', { summary: { hands: [{ result: 'win' }, { result: 'bust' }] } }), 'win, bust');
});

test('video slots: lit cells follow the payline for the win count; chips match the server formula', () => {
  for (const id of MACHINE_IDS) {
    const m = MACHINES[id];
    m.lines.forEach((rows, li) => {
      const cells = winCells(m, { line: li, count: 3 });
      assert.equal(cells.length, Math.min(3, m.reels.length));
      cells.forEach(([r, row]) => { assert.equal(row, rows[r]); assert.ok(row >= 0 && row < m.rows); });
    });
    for (const bet of [m.lineCount, 100, 2500, 50000]) {
      if (!validBet(m, bet)) continue;
      for (const c of [1, 2, 7, 50, 1000]) assert.equal(chipsFor(m, bet, c), Math.floor((bet * c) / m.lineCount));
    }
    const rows = paytableRows(m);
    assert.equal(rows.length, Object.keys(m.pays).length);
    rows.forEach(r => { assert.ok(r.name && r.name.length); assert.ok(Object.values(r.pays).every(x => /x$/.test(x))); });
    assert.ok(m.rtp > 0.92 && m.rtp < 0.96, `${id} documented RTP ${m.rtp} in the 92 to 96% band`);
  }
  assert.ok(paytableRows(MACHINES.neon).some(r => r.name === 'Any Bar'));
});

test('video slots: the free-spin count never gives a retrigger away', () => {
  const free = Array.from({ length: 20 }, (_, i) => ({ spins: i === 4 ? 10 : 0 }));
  const c = freeCounts(10, free);
  assert.deepEqual(c.map(x => x.of), [...Array(5).fill(10), ...Array(15).fill(20)]);
  assert.deepEqual(c.filter(x => x.added), [{ of: 10, added: 10 }]);
  // real rounds from the evaluator: the last spin's count is the number of spins played, cap included
  const m = MACHINES.tailgate;
  let s = 7; const rng = () => (s = (s * 48271) % 2147483647) / 2147483647;
  let trig; do trig = randomStops(m, rng); while (!evalSpin(m, trig).spins);
  let retriggers = 0;
  for (let i = 0; i < 300; i++) {
    // every third round is all triggers, so the 50 cap is reached
    const p = playSpin(m, 100, [trig, ...Array.from({ length: FS_CAP }, () => (i % 3 ? randomStops(m, rng) : trig))]);
    const k = freeCounts(p.base.spins, p.free);
    assert.equal(k[k.length - 1].of, p.free.length);
    k.forEach((x, n) => assert.ok(n < x.of));
    if (p.free.length > p.base.spins) retriggers++;
  }
  assert.ok(retriggers > 100);
});

test('slots: the WIN on screen is what the reels paid in this room', () => {
  assert.equal(paidOut({ payout: 17200, paid: 17056 }), 17056, "Evil Picky's 2%");
  assert.equal(paidOut({ payout: 17200, paid: 19556, jackpots: [{ amount: 2500 }] }), 17056, 'a jackpot is not the reels');
  assert.equal(paidOut({ payout: 100, paid: 102 }), 100, 'a room bonus is counted on its own');
  assert.equal(paidOut({ payout: 0, paid: 2500, jackpots: [{ amount: 2500 }] }), 0);
  assert.equal(paidOut({ payout: 300 }), 300, 'an answer without paid');
});

test('video slots: the paytable returns are the exact ones, at both bet sizes', () => {
  for (const id of MACHINE_IDS) {
    const e = exact(MACHINES[id]);
    assert.ok(Math.abs(e.rtp - MACHINES[id].rtp) < 5e-6 && Math.abs(e.rtpEligibleBase - MACHINES[id].rtpJp) < 5e-6,
      `${id} ${e.rtp} ${e.rtpEligibleBase}`);
  }
});

test('bet chips: on a machine that bets in steps every chip adds whole steps, and at least one', () => {
  assert.deepEqual(CHIP_SETS.main.map(v => chipStep(v, 20)), [20, 40, 100, 500, 1000]);
  assert.deepEqual(CHIP_SETS.main.map(v => chipStep(v, 25)), [25, 50, 100, 500, 1000]);
  for (const id of MACHINE_IDS) for (const set of Object.values(CHIP_SETS)) for (const v of set) {
    assert.ok(validBet(MACHINES[id], chipStep(v, MACHINES[id].lineCount)));
  }
  assert.deepEqual(CHIP_SETS.main.map(v => chipStep(v)), CHIP_SETS.main);
});

test('history: a round whose answer was lost is found, rounds that did answer are not', () => {
  const rows = [{ id: 9, bet: 100, payout: 0 }, { id: 8, bet: 200, payout: 500 }, { id: 7, bet: 100, payout: 0 }];
  assert.deepEqual(lostRounds(rows, 8), { n: 1, bet: 100, paid: 0 });
  assert.deepEqual(lostRounds(rows, 7, 1), { n: 1, bet: 200, paid: 500 }, 'one more spin since then: the older one was lost');
  assert.equal(lostRounds(rows, 8, 1), null);
  assert.equal(lostRounds(rows, 9), null);
  assert.deepEqual(lostRounds(rows, 7), { n: 2, bet: 300, paid: 500 });
});

test('roulette felt: every tap in every mode makes a legal bet (or a partial pick)', () => {
  for (const wheel of ['european', 'american']) {
    for (let x = 1; x <= 36; x++) {
      for (const mode of ['straight', 'street', 'sixline']) {
        const b = betForTap(mode, x);
        assert.doesNotThrow(() => coverage(wheel, { ...b, amount: 1 }), `${wheel} ${mode} ${x}`);
        assert.ok(coverage(wheel, { ...b, amount: 1 }).includes(x) || mode === 'sixline');
      }
    }
    assert.deepEqual(betForTap('split', 1), { partial: [1] });
    assert.deepEqual(betForTap('split', 1, [1]), { partial: [] }, 'tapping a picked number un-picks it');
    assert.doesNotThrow(() => coverage(wheel, { ...betForTap('split', 2, [1]), amount: 1 }));
    assert.throws(() => coverage(wheel, { ...betForTap('split', 5, [1]), amount: 1 }));
    assert.doesNotThrow(() => coverage(wheel, { ...betForTap('corner', 5, [1, 2, 4]), amount: 1 }));
  }
  assert.equal(betForTap('street', 0), null);
  assert.ok(sameBet({ kind: 'split', nums: [2, 1] }, { kind: 'split', nums: [1, 2] }));
  assert.ok(!sameBet({ kind: 'dozen', n: 1 }, { kind: 'dozen', n: 2 }));
  assert.equal(betName({ kind: 'straight', nums: [DZ] }), 'Straight up 00');
  assert.equal(betName({ kind: 'column', n: 2 }), 'Column 2 (2 to 1)');
});

test('roulette: Rebet and Double bring back the last bets this wheel has', () => {
  const last = [{ kind: 'red', amount: 10 }, { kind: 'trio', nums: [0, DZ, 2], amount: 5 }];
  assert.deepEqual(againBets('american', last, 2).map(b => b.amount), [20, 10]);
  assert.deepEqual(againBets('european', last), [{ kind: 'red', amount: 10 }]);
  assert.deepEqual(againBets('european', last.slice(1)), []);
  assert.equal(last[0].amount, 10);
});

test('roulette: a spin whose answer got lost is found in the history, and only that one', () => {
  const rows = [{ id: 9, bet: 100, summary: { pocket: 1, wheel: 'european', pay: 200 } }, { id: 8, bet: 100, summary: { pocket: 2, wheel: 'european', pay: 0 } }];
  const spin = { wheel: 'european', total: 100, after: 8 };
  assert.equal(findSpin(rows, spin).id, 9);
  assert.equal(findSpin(rows, { ...spin, after: 9 }), null, 'it never went in');
  assert.equal(findSpin(rows, { ...spin, total: 50 }), null, 'another tab spun');
  assert.equal(findSpin(rows, { ...spin, wheel: 'american' }), null);
  assert.equal(findSpin(rows, { ...spin, after: null }), null);
  assert.equal(findSpin([], { ...spin, after: 0 }), null);
});

test('craps felt: amounts fitted to a bet are always accepted by the rules', () => {
  for (const n of POINTS) {
    for (const chip of [1, 5, 6, 7, 10, 25, 60, 99, 1000]) {
      const a = fitAmount('place', n, chip);
      if (a > 0) assert.doesNotThrow(() => addBet({ point: 6, bets: [] }, { kind: 'place', num: n, amount: a }), `place ${n} ${a}`);
      assert.ok(a <= chip && a >= 0);
    }
  }
  for (const pt of POINTS) {
    for (const flat of [1, 5, 10, 30, 60, 101]) {
      for (const k of ['pass', 'dont']) {
        const t = { point: pt, bets: [{ k, n: null, a: flat, o: 0 }] };
        const room = oddsRoom(t.bets[0], pt);
        const max = k === 'pass' ? ODDS_MAX[pt] * flat : LAY_MAX * flat;
        assert.ok(room >= 0 && room <= max);
        if (room > 0) {
          assert.doesNotThrow(() => addBet(t, { kind: 'odds', target: k, amount: room }), `${k} ${pt} flat ${flat} odds ${room}`);
          const full = addBet(t, { kind: 'odds', target: k, amount: room });
          assert.equal(oddsRoom(full.bets[0], pt), 0, 'no room left after max odds');
        }
      }
    }
  }
  assert.equal(resultLine({ k: 'place', n: 6, result: 'win', stake: 0, ret: 7 }), 'Place 6 wins 7');
  assert.equal(resultLine({ k: 'pass', n: null, result: 'win', stake: 10, ret: 20 }), 'Pass Line wins 10');
  assert.equal(resultLine({ k: 'dont', n: null, result: 'push', stake: 10, ret: 10 }), "Don't Pass pushes");
  assert.equal(resultLine({ k: 'come', n: 8, result: 'lose', stake: 10, ret: 0 }), 'Come 8 loses');
  assert.equal(resultLine({ k: 'come', n: 6, result: 'lose', stake: 400, ret: 300 }), 'Come 6 loses, 300 odds back');
});

test('craps felt: one table-minimum chip is never rounded down to a bet the room refuses', () => {
  for (const [min, n, want] of [[5000, 6, 5004], [5000, 8, 5004], [100000, 6, 100002], [5000, 4, 5000]]) {
    assert.equal(fitAmount('place', n, min, min), want);
    assert.doesNotThrow(() => addBet({ point: 6, bets: [] }, { kind: 'place', num: n, amount: want }));
  }
  assert.equal(fitAmount('odds', { lay: false, pt: 6 }, 5003, 5000), 5000);
  assert.equal(fitAmount('odds', { lay: true, pt: 6 }, 5000, 5000), 5004);
  assert.equal(fitAmount('place', 6, 25000, 5000), 24996, 'over the minimum it still rounds down');
  assert.equal(fitAmount('place', 6, 5, 1), 0, 'main floor: 5 on the 6 is still refused by name');
});

test('craps felt: Rebet repeats only what fits, and leaves standing bets alone', () => {
  const out = [{ kind: 'pass', amount: 30 }, { kind: 'field', amount: 10 }];
  assert.deepEqual(rebetWagers({ point: null, bets: [] }, out), out);
  const on = [{ kind: 'odds', target: 'pass', amount: 60 }, { kind: 'place', num: 8, amount: 12 }, { kind: 'come', amount: 10 }];
  const pass = o => ({ k: 'pass', n: null, a: 30, o });
  assert.deepEqual(rebetWagers({ point: 6, bets: [pass(0)] }, on).map(w => w.kind), ['odds', 'place', 'come']);
  assert.deepEqual(rebetWagers({ point: 6, bets: [pass(60), { k: 'place', n: 8, a: 12, o: 0 }] }, on).map(w => w.kind), ['come']);
  assert.deepEqual(rebetWagers({ point: 6, bets: [] }, on.slice(0, 1)), [], 'no line bet, no odds');
  assert.deepEqual(rebetWagers({ point: null, bets: [] }, []), []);
});

test('craps felt: chips on the same spot are one wager', () => {
  let l = [];
  for (let i = 0; i < 31; i++) l = mergeWager(l, { kind: 'field', amount: 10 });
  assert.deepEqual(l, [{ kind: 'field', amount: 310 }]);
  l = mergeWager(l, { kind: 'place', num: 6, amount: 12 });
  l = mergeWager(l, { kind: 'place', num: 8, amount: 12 });
  l = mergeWager(l, { kind: 'odds', target: 'come', num: 6, amount: 5 });
  l = mergeWager(l, { kind: 'odds', target: 'pass', amount: 5 });
  l = mergeWager(l, { kind: 'place', num: 6, amount: 6 });
  assert.deepEqual(l.map(w => w.amount), [310, 18, 12, 5, 5]);
});

test('video poker: paytable columns and bet splitting', () => {
  for (const g of Object.values(GAMES)) {
    const royal = g.table.find(r => r[0] === 'royal');
    assert.equal(rowPay(royal, 5), 4000, `${g.id} royal on max coins pays 800 a coin`);
    assert.equal(rowPay(royal, 4), 1000);
    for (const r of g.table) for (const n of [1, 2, 3, 4]) assert.equal(rowPay(r, n), r[2] * n);
  }
  assert.deepEqual(splitBet(100, 5), { coins: 5, coin: 20 });
  assert.deepEqual(splitBet(25, 1), { coins: 1, coin: 25 });
  assert.equal(splitBet(101, 5), null);
  assert.equal(splitBet(3, 5), null);
  assert.equal(splitBet(0, 1), null);
});

test('bet box: the remembered bet fits the wallet after every balance change', () => {
  // bet 50k, go broke, the reload brings 1,000: the box shows 1,000, not an error
  assert.equal(fitBet({ wanted: 50000, balance: 0, cap: 50000 }), 1, 'broke: the minimum');
  assert.equal(fitBet({ wanted: 50000, balance: 1000, cap: 50000 }), 1000);
  assert.equal(fitBet({ wanted: 50000, balance: 30000, cap: 50000 }), 30000, 'climbs back toward the chosen bet');
  assert.equal(fitBet({ wanted: 50000, balance: 900000, cap: 50000 }), 50000, 'never past the room max');
  assert.equal(fitBet({ wanted: 200000, balance: 150000, cap: Infinity, min: 5000 }), 150000, 'Vegas: no max');
  assert.equal(fitBet({ wanted: 200000, balance: 3000, cap: Infinity, min: 5000 }), 5000, 'under the table minimum: the minimum');
  assert.equal(fitBet({ wanted: 100, balance: 9000, cap: Infinity, min: 5000 }), 5000, 'a small bet comes up to the minimum');
  assert.equal(fitBet({ wanted: 5000, balance: 1234, cap: 50000, step: 5 }), 1230, 'video poker coins: a multiple of the step');
  assert.equal(fitBet({ wanted: 40, balance: 9999, cap: 50000 }), 40, 'an affordable bet is left alone');
});

test('copy audit: no em dashes in any casino page or screen', () => {
  const files = ['casino.html', ...['jackpot', 'history', 'videoslots', 'roulette', 'craps', 'poker', 'blackjack', 'slots', 'machines', 'shell', 'vpVariants', 'rouletteLogic', 'rouletteWheel', 'crapsLogic']
    .map(f => `js/casino/${f}.js`)];
  for (const f of files) {
    const s = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    assert.ok(!s.includes('—'), `${f} has an em dash`);
  }
});

test('bet chips: Vegas and Evil get high-roller chips; the common bets take 1 to 3 taps after Clear', () => {
  assert.deepEqual(roomChips('main'), [10, 50, 100, 500, 1000]);
  assert.deepEqual(roomChips('high'), roomChips('main'), 'the High Roller Room keeps the floor chips');
  assert.deepEqual(roomChips(undefined), roomChips('main'));
  assert.deepEqual(roomChips('vegas'), [1000, 5000, 10000, 25000, 100000]);
  assert.ok(Math.max(...roomChips('evil')) > Math.max(...roomChips('vegas')), 'Evil goes bigger still');
  assert.deepEqual(CHIP_SETS.vegas.map(chipLabel), ['+1K', '+5K', '+10K', '+25K', '+100K']);
  assert.equal(chipLabel(250000), '+250K');
  assert.equal(chipLabel(50), '+50');
  // Clear shows the 5,000 minimum (1 tap); after it, chips stack from zero
  const taps = (set, bet) => {
    if (bet === 5000) return 1;
    let best = Infinity;
    const go = (sum, n) => { if (sum === bet) best = Math.min(best, n); if (sum >= bet || n >= 4) return; for (const c of set) go(sum + c, n + 1); };
    go(0, 1);
    return best;
  };
  for (const room of ['vegas', 'evil']) {
    for (const bet of [5000, 10000, 25000, 50000, 100000]) assert.ok(taps(CHIP_SETS[room], bet) <= 3, `${room} ${bet}`);
  }
  assert.ok(taps(CHIP_SETS.evil, 250000) <= 2);
});
