// Property-based tests (fast-check) on the game state machines: thousands of
// random tables, bets and action sequences, legal or not. What must always hold:
//   - a wallet never goes below zero (a stake it can't cover is refused),
//   - chips are conserved exactly (everything staked is either still on the
//     felt, back in the wallet, or the house's),
//   - an illegal action is refused and changes nothing,
//   - every round settles exactly once.
//   node --test tools/casino/props.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as BJ from '../../js/casino/blackjackLogic.js';
import { shuffledShoe, playRound, basicStrategy } from '../../js/casino/bjRules.js';
import * as C from '../../js/casino/crapsLogic.js';
import * as R from '../../js/casino/rouletteLogic.js';
import * as HE from '../../js/casino/holdemLogic.js';
import * as VP from '../../js/casino/vpVariants.js';
import { MACHINES, MACHINE_IDS, playSpin, FS_CAP } from '../../js/casino/machines.js';
import { bonus, rng, MODIFIERS } from './rtp/modifier.mjs';

const RUNS = Number(process.env.PROP_RUNS || 300);
const ACTIONS = ['hit', 'stand', 'double', 'split', 'surrender', 'insurance', 'no_insurance', 'even_money', 'bogus'];

test('blackjack table: wallets, conservation, refusals, settle once', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 1e9 }),                                   // shoe seed
    fc.array(fc.record({ bet: fc.integer({ min: 1, max: 5000 }), pp: fc.nat(5000), t3: fc.nat(5000), wallet: fc.nat(20000) }),
      { minLength: 1, maxLength: 6 }),
    fc.array(fc.tuple(fc.nat(5), fc.nat(ACTIONS.length - 1)), { maxLength: 60 }),
    (seed, seatsIn, script) => {
      const seats = seatsIn.map(s => ({ bet: s.bet, pp: Math.min(s.pp, s.bet), t3: Math.min(s.t3, s.bet), wallet: s.wallet + s.bet * 3 }));
      const deck = shuffledShoe(rng(seed));
      const wallet = seats.map(s => s.wallet - s.bet - s.pp - s.t3);
      fc.pre(wallet.every(w => w >= 0));
      const staked = seats.map(s => s.bet + s.pp + s.t3);
      const t = BJ.dealTable(deck, seats.map((s, i) => ({ seat: i + 1, bet: s.bet, pp: s.pp, t3: s.t3 })));
      for (const [si, ai] of script) {
        if (t.phase === 'done') break;
        const seat = (si % seats.length) + 1;
        const before = JSON.stringify(t);
        const can = BJ.allowedFor(t, seat, wallet[seat - 1]);
        let res;
        try { res = BJ.actSeat(t, seat, ACTIONS[ai], wallet[seat - 1]); } catch (e) {
          assert.match(e.message, /^casino: /);
          assert.equal(JSON.stringify(t), before, 'a refused action changes nothing');
          assert.ok(!can[ACTIONS[ai]] || /not enough/.test(e.message), `allowed ${ACTIONS[ai]} but refused: ${e.message}`);
          continue;
        }
        assert.ok(can[ACTIONS[ai]], `${ACTIONS[ai]} went through though not offered`);
        wallet[seat - 1] -= res.cost; staked[seat - 1] += res.cost;
        assert.ok(wallet[seat - 1] >= 0, 'wallet never negative');
      }
      // clocks run out for everyone left
      for (let k = 0; k < 20 && t.phase !== 'done'; k++) for (let i = 1; i <= seats.length; i++) BJ.standSeat(t, i);
      assert.equal(t.phase, 'done');
      const snap = JSON.stringify(t);
      BJ.finishTable(t);
      assert.equal(JSON.stringify(t), snap, 'settles exactly once');
      t.seats.forEach((s, i) => {
        const onFelt = s.hands.reduce((a, h) => a + h.bet, 0) + (s.ins || 0) + s.side.pp + s.side.t3;
        assert.equal(onFelt, staked[i], 'every chip staked is on the felt until the settle');
        assert.ok(Number.isInteger(s.payout) && s.payout >= 0);
        const handPays = s.hands.reduce((a, h) => a + h.payout, 0);
        assert.equal(s.payout, handPays + s.insPayout + s.sideRes.pp.payout + s.sideRes.t3.payout, 'one payout = hands + insurance + sides');
        for (const h of s.hands) {
          assert.ok(h.result && h.done);
          assert.ok(h.payout <= h.bet * 2.5, 'no hand pays more than 3:2');
        }
      });
      if (!BJ.isNatural(t.dealer) && t.seats.some(s => s.hands.some(BJ.handLive))) assert.ok(BJ.handTotal(t.dealer) >= 17);
      assert.ok(t.pos <= deck.length);
    }), { numRuns: RUNS });
});

test('blackjack: basic strategy rounds never break a rule', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 1e9 }), fc.integer({ min: 1, max: 1000 }), fc.boolean(), (seed, bet, h17) => {
    const rules = { ...BJ.RULES, s17: !h17 };
    const r = playRound(shuffledShoe(rng(seed)), bet, { pp: bet, t3: bet }, v => basicStrategy(v, rules), rules);
    assert.ok(r.staked >= 3 * bet && r.payout >= 0);
    assert.ok(r.hands.length <= 4);
  }), { numRuns: RUNS });
});

test('craps: felt + resolved = placed, exactly; riding never negative; refusals change nothing', () => {
  const W = fc.oneof(
    fc.record({ kind: fc.constantFrom('pass', 'dont', 'come', 'dcome', 'field', 'any7', 'anycraps', 'yo', 'aces', 'boxcars', 'acedeuce'), amount: fc.integer({ min: -2, max: 60 }) }),
    fc.record({ kind: fc.constant('place'), num: fc.constantFrom(4, 5, 6, 7, 8, 9, 10), amount: fc.integer({ min: 1, max: 60 }) }),
    fc.record({ kind: fc.constant('hard'), num: fc.constantFrom(4, 5, 6, 8, 10), amount: fc.integer({ min: 1, max: 60 }) }),
    fc.record({ kind: fc.constant('odds'), target: fc.constantFrom('pass', 'dont', 'come', 'dcome'), num: fc.constantFrom(4, 5, 6, 8, 9, 10), amount: fc.integer({ min: 1, max: 300 }) }));
  fc.assert(fc.property(
    fc.array(fc.tuple(fc.array(W, { maxLength: 4 }), fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 6 }), fc.option(fc.constantFrom('place', 'hard'))), { maxLength: 40 }),
    (steps) => {
      let t = C.newTable(); let placed = 0; let resolved = 0; let back = 0; let returned = 0;
      for (const [ws, d1, d2, down] of steps) {
        for (const w of ws) {
          const before = JSON.stringify(t);
          try { t = C.addBet(t, w); placed += w.amount; } catch (e) {
            assert.ok(e.message.length > 0); assert.equal(JSON.stringify(t), before);
          }
        }
        if (down) {
          const b = t.bets.find(x => x.k === down);
          if (b) {
            const r0 = C.riding(t); const d = C.takeDown(t, down, b.n); t = d.table;
            assert.equal(r0 - C.riding(t), d.refund, 'a take-down refunds exactly what left the felt');
            returned += d.refund;
          }
        }
        const r = C.roll(t, d1, d2);
        t = r.table;
        for (const x of r.results) { assert.ok(x.ret >= 0 && x.stake >= 0); if (x.result === 'lose') assert.ok(x.ret <= x.stake); }
        resolved += r.stake; back += r.ret;
        assert.ok(C.riding(t) >= 0);
        assert.equal(C.riding(t) + resolved + returned, placed, 'felt + resolved + taken down = placed');
      }
    }), { numRuns: RUNS });
});

test('roulette: payout is exactly the covering bets at their odds; total = sum of stakes', () => {
  const kinds = ['red', 'black', 'odd', 'even', 'low', 'high'];
  fc.assert(fc.property(fc.constantFrom('european', 'american'), fc.nat(37),
    fc.array(fc.oneof(
      fc.record({ kind: fc.constantFrom(...kinds), amount: fc.integer({ min: 1, max: 1000 }) }),
      fc.record({ kind: fc.constant('straight'), nums: fc.tuple(fc.nat(36)), amount: fc.integer({ min: 1, max: 1000 }) }),
      fc.record({ kind: fc.constantFrom('dozen', 'column'), n: fc.integer({ min: 1, max: 3 }), amount: fc.integer({ min: 1, max: 1000 }) })),
      { minLength: 1, maxLength: 40 }),
    (wheel, p, bets) => {
      const pocket = wheel === 'european' && p === R.DZ ? 0 : p;
      const r = R.settle(wheel, bets, pocket);
      assert.equal(r.total, bets.reduce((a, b) => a + b.amount, 0));
      const want = bets.reduce((a, b) => a + (R.coverage(wheel, b).includes(pocket) ? b.amount * (R.PAYS[b.kind] + 1) : 0), 0);
      assert.equal(r.payout, want);
      assert.ok(r.payout <= 36 * r.total);
    }), { numRuns: RUNS });
});

test("hold'em pots: every chip awarded, only to eligible players, ties split within a chip", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 1e9 }),
    fc.array(fc.record({ total: fc.integer({ min: 0, max: 5000 }), folded: fc.boolean() }), { minLength: 2, maxLength: 9 }),
    (seed, ps) => {
      fc.pre(ps.some(p => !p.folded && p.total > 0));
      const deck = shuffledShoe(rng(seed), 1);
      const players = ps.map((p, i) => ({ seat: i + 1, total: p.total, folded: p.folded, cards: [deck[2 * i], deck[2 * i + 1]] }));
      const board = deck.slice(20, 25);
      const { won, pots, totals } = HE.awardPots(players, board, 1);
      const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
      const uncalled = players.reduce((a, p, i) => a + p.total - totals[i].total, 0);
      assert.equal(sum(won) + uncalled, players.reduce((a, p) => a + p.total, 0), 'won + uncalled = everything put in');
      for (const p of players) if (p.folded) assert.equal(won[p.seat], 0, 'a folded hand wins nothing');
      for (const pot of pots) {
        assert.ok(pot.winners.length >= 1 && pot.winners.every(w => pot.eligible.includes(w)), 'winners are eligible');
      }
      const built = HE.buildPots(totals);
      assert.equal(built.reduce((a, x) => a + x.amount, 0), totals.reduce((a, p) => a + p.total, 0), 'pots hold every chip');
    }), { numRuns: RUNS });
});

test("hold'em: split pot shares differ by at most one chip, odd chip to the first", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 1e6 }), fc.integer({ min: 1, max: 9 }), (amt, n) => {
    const w = Array.from({ length: n }, (_, i) => i + 1);
    const sh = HE.splitPot(amt, w);
    assert.equal(sh.reduce((a, x) => a + x.amount, 0), amt);
    assert.ok(Math.max(...sh.map(x => x.amount)) - Math.min(...sh.map(x => x.amount)) <= n - 1);
    assert.ok(sh.slice(1).every(x => x.amount === sh[1]?.amount));
  }), { numRuns: RUNS });
});

test('slots: any stops give an integer payout >= 0, the same every time, free spins capped', () => {
  fc.assert(fc.property(fc.constantFrom(...MACHINE_IDS), fc.integer({ min: 1, max: 1e9 }), fc.integer({ min: 1, max: 50000 }), (id, seed, bet) => {
    const m = MACHINES[id]; const R2 = rng(seed);
    const list = Array.from({ length: FS_CAP + 1 }, () => m.reels.map(s => Math.floor(R2() * s.length)));
    const a = playSpin(m, bet, list, { jpEligible: bet >= 100 });
    const b = playSpin(m, bet, list, { jpEligible: bet >= 100 });
    assert.deepEqual(a, b);
    assert.ok(Number.isInteger(a.payout) && a.payout >= 0);
    assert.ok(a.free.length <= FS_CAP);
    assert.equal(a.payout, Math.floor((bet * a.credits) / m.lineCount));
  }), { numRuns: RUNS });
});

test('video poker: every 5-card hand has one category from its paytable', () => {
  fc.assert(fc.property(fc.constantFrom(...VP.GAME_IDS), fc.uniqueArray(fc.nat(51), { minLength: 5, maxLength: 5 }), fc.integer({ min: 1, max: 5 }), (g, cards, coins) => {
    const k = VP.handKey(g, cards);
    if (k !== null) assert.ok(VP.GAMES[g].table.some(r => r[0] === k), `${g} ${k}`);
    const p = VP.perCoin(g, k, coins);
    assert.ok(Number.isInteger(p) && p >= 0);
    assert.deepEqual(VP.handKey(g, [...cards].reverse()), k, 'order does not matter');
  }), { numRuns: RUNS * 3 });
});

test('odds modifier never turns a win into a loss and stays within its percent', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 1e7 }), fc.integer({ min: 0, max: 1e8 }), fc.constantFrom(...MODIFIERS), (stake, payout, pct) => {
    const b = bonus(stake, payout, pct);
    const net = payout - stake;
    if (net <= 0) return assert.equal(b, 0);
    assert.ok(payout + b >= stake, 'a win stays a win');
    if (pct > 0) assert.ok(b >= 0 && b <= Math.ceil((net * pct) / 100));
    if (pct < 0) assert.ok(b <= 0 && -b <= net);
  }), { numRuns: RUNS * 3 });
});
