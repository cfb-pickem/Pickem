// The long RTP check: exact math where it exists, Monte Carlo (millions of
// rounds) where it doesn't, for every game and every odds modifier
// (0, +2, +5, +7, +10, +12, -2, +3, +8). Writes tools/casino/rtp/REPORT.md and
// exits 1 if a documented RTP is off by more than its tolerance. Anything over
// 110% is FLAGGED in the report (for Charlie), not changed.
//   node tools/casino/rtp/run.mjs            # full run (about 15 minutes)
//   node tools/casino/rtp/run.mjs --quick    # 1/20 of the rounds, no VP re-solve per modifier
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MODIFIERS, MOD_NAMES, bonus, rng } from './modifier.mjs';
import { exact as slotExact } from './slots-exact.mjs';
import { analyze } from './vp-exact.mjs';
import { MACHINES, MACHINE_IDS, playSpin, evalSpin, FS_CAP } from '../../../js/casino/machines.js';
import * as Classic from '../../../js/casino/slotsLogic.js';
import { GAMES as VPG, perCoin } from '../../../js/casino/vpVariants.js';
import { playRound, basicStrategy, shuffledShoe, RULES } from '../../../js/casino/bjRules.js';
import { perfectPairs, twentyOnePlus3, sidePay, PP_PAYS, T3_PAYS } from '../../../js/casino/blackjackLogic.js';
import * as RL from '../../../js/casino/rouletteLogic.js';
import * as C from '../../../js/casino/crapsLogic.js';
import * as RC from '../../../js/casino/racingLogic.js';

const QUICK = process.argv.includes('--quick');
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const want = sec => !ONLY || ONLY.includes(sec);
const SCALE = QUICK ? 0.05 : 1;
const N = x => Math.max(1000, Math.round(x * SCALE));
const FLAG = 1.10;
const rows = [];          // {game, variant, bet, base, se, mods: {pct: rtp}, doc, tol}
const fails = [];
const pct = x => (100 * x).toFixed(2) + '%';
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// Tally of stake / return with the modifier applied to each round's net.
class Tally {
  constructor() { this.staked = 0; this.ret = MODIFIERS.map(() => 0); this.n = 0; this.s1 = 0; this.s2 = 0; }
  add(stake, payout, netStake = stake) {
    this.n++; this.staked += stake;
    for (let i = 0; i < MODIFIERS.length; i++) this.ret[i] += payout + bonus(netStake, payout, MODIFIERS[i]);
    const r = payout / (stake || 1); this.s1 += r; this.s2 += r * r;
  }
  rtp(i = 0) { return this.ret[i] / this.staked; }
  se() { const m = this.s1 / this.n; return Math.sqrt(Math.max(0, this.s2 / this.n - m * m) / this.n); }
  mods() { return Object.fromEntries(MODIFIERS.map((m, i) => [m, this.rtp(i)])); }
}
function record(game, variant, bet, t, doc = null, tol = null, extra = {}) {
  const row = { game, variant, bet, base: t.rtp(0), se: t.se(), n: t.n, mods: t.mods(), doc, tol, ...extra };
  rows.push(row);
  const tl = tol == null ? null : Math.max(tol, 4 * row.se);
  if (doc != null && Math.abs(row.base - doc) > tl) fails.push(`${game} ${variant}: ${pct(row.base)} vs documented ${pct(doc)} (+/- ${pct(tl)})`);
  log(game, variant, 'bet', bet, 'rtp', pct(row.base), '+/-', pct(2 * row.se), 'n', t.n);
}
function exactRow(game, variant, bet, base, mods, doc = null, tol = 1e-9, extra = {}) {
  rows.push({ game, variant, bet, base, se: 0, n: 'exact', mods, doc, tol, ...extra });
  if (doc != null && Math.abs(base - doc) > tol) fails.push(`${game} ${variant}: ${pct(base)} vs documented ${pct(doc)}`);
  log(game, variant, 'exact', pct(base));
}

// ---------------------------------------------------------------- slots
if (want('slots')) {
const SLOT_DOC = Object.fromEntries(Object.values(MACHINES).map(m => [m.id, m.rtp]));
for (const id of MACHINE_IDS) {
  const m = MACHINES[id];
  const ex = slotExact(m);
  if (Math.abs(ex.rtp - SLOT_DOC[id]) > 5e-5) fails.push(`${id} exact RTP ${ex.rtp} vs documented ${SLOT_DOC[id]}`);
  const R = rng(1000 + id.length);
  for (const bet of [100, m.lineCount]) {
    const t = new Tally(); const spins = N(bet === 100 ? 2e6 : 3e5);
    for (let i = 0; i < spins; i++) {
      const list = [m.reels.map(s => Math.floor(R() * s.length))];
      if (evalSpin(m, list[0]).spins) for (let k = 0; k < FS_CAP; k++) list.push(m.reels.map(s => Math.floor(R() * s.length)));
      t.add(bet, playSpin(m, bet, list).payout);
    }
    record('slots', m.name, bet, t, bet === 100 ? SLOT_DOC[id] : null, bet === 100 ? 0.012 : null,
      { exact: ex.rtp, note: '+ about 1% more through the progressive (the 1.0% slice comes back as jackpots)' });
  }
}
{
  const ex = Classic.rtp();
  const t = new Tally(); const R = rng(77); const spins = N(2e6);
  for (let i = 0; i < spins; i++) {
    const stops = Classic.STRIPS.map(s => Math.floor(R() * s.length));
    t.add(100, Classic.spin(100, stops).payout);
  }
  record('slots', 'Classic 3-reel', 100, t, ex.rtp, 0.01, { exact: ex.rtp });
}
}

// ---------------------------------------------------------------- video poker
if (want('vp')) {
// Exact optimal play. Each modifier re-solves the strategy against the boosted
// paytable (a boost on a hand = ceil(net * pct / 100) on 5 coins of 100).
const VP_DOC = { job: 0.99544, deuces: 0.98913, ddb: 0.98981 };
for (const g of Object.keys(VPG)) {
  const coinBet = 500;
  const mods = {};
  for (const p of MODIFIERS) {
    if (QUICK && p !== 0 && p !== 12) continue;
    const pay = k => { const per = perCoin(g, k, 5); return per + bonus(coinBet, per * coinBet, p) / coinBet; };
    mods[p] = analyze(g, k => (k ? pay(k) : 0)).rtp;
    log('vp', g, 'mod', p, pct(mods[p]));
  }
  exactRow('video poker', VPG[g].name || g, coinBet, mods[0], mods, VP_DOC[g], 2e-5,
    { note: 'optimal strategy re-solved for each modifier; double up does not change the bonus (it counts the hand before doubling)' });
}
}

// ---------------------------------------------------------------- blackjack
if (want('blackjack')) {
for (const [label, rules] of [['6 decks, S17, DAS, late surrender, re-split to 4', RULES], ['same, dealer hits soft 17', { ...RULES, s17: false }]]) {
  for (const bet of [100, 1]) {
    const t = new Tally(); const R = rng(rules.s17 ? 5 : 6); const rounds = N(bet === 100 ? 1e6 : 2e5);
    let shoe = shuffledShoe(R); let pos = 0; const cut = 312 - 70;
    for (let i = 0; i < rounds; i++) {
      if (pos > cut) { shoe = shuffledShoe(R); pos = 1; }
      const r = playRound(shoe.slice(pos, pos + 40), bet, {}, v => basicStrategy(v, rules), rules);
      pos += r.cardsUsed;
      t.add(r.staked, r.payout);
    }
    record('blackjack', label, bet, t, bet === 100 ? (rules.s17 ? 0.9955 : 0.9935) : null, bet === 100 ? 0.006 : null,
      { note: 'basic strategy; published edge for these rules about 0.4 to 0.6%' });
  }
}
{
  // side bets, exact: every (card 1, card 2, up card) from a full 6-deck shoe, no replacement
  const mods = { pp: MODIFIERS.map(() => 0), t3: MODIFIERS.map(() => 0) };
  const D = 6, N312 = 312;
  for (let a = 0; a < 52; a++) for (let b = 0; b < 52; b++) for (let u = 0; u < 52; u++) {
    const p = (D / N312) * ((D - (b === a ? 1 : 0)) / (N312 - 1)) * ((D - (u === a ? 1 : 0) - (u === b ? 1 : 0)) / (N312 - 2));
    if (p <= 0) continue;
    const pp = sidePay(100, perfectPairs(a, b), PP_PAYS); const t3 = sidePay(100, twentyOnePlus3(a, b, u), T3_PAYS);
    MODIFIERS.forEach((m, i) => { mods.pp[i] += p * (pp + bonus(100, pp, m)) / 100; mods.t3[i] += p * (t3 + bonus(100, t3, m)) / 100; });
  }
  const asObj = arr => Object.fromEntries(MODIFIERS.map((m, i) => [m, arr[i]]));
  exactRow('blackjack side bet', 'Perfect Pairs 25/12/6 (6 decks)', 100, mods.pp[0], asObj(mods.pp), 292 / 311, 1e-9,
    { note: 'on its own; at the table it settles with the hand, so the modifier sees the hand and side bets together' });
  exactRow('blackjack side bet', '21+3 100/40/30/10/5 (6 decks)', 100, mods.t3[0], asObj(mods.t3));
}
}

// ---------------------------------------------------------------- roulette (exact)
if (want('roulette')) {
for (const wheel of ['european', 'american']) {
  const pockets = RL.WHEELS[wheel].pockets;
  const kinds = [{ kind: 'straight', nums: [17] }, { kind: 'split', nums: [17, 20] }, { kind: 'street', nums: [16, 17, 18] },
    { kind: 'corner', nums: [16, 17, 19, 20] }, { kind: 'sixline', nums: [13, 14, 15, 16, 17, 18] }, { kind: 'dozen', n: 2 },
    { kind: 'red' }, ...(wheel === 'american' ? [{ kind: 'basket' }] : [{ kind: 'trio', nums: [0, 1, 2] }])];
  for (const bet of [100, 1]) {
    for (const k of kinds) {
      const cov = RL.coverage(wheel, { ...k, amount: bet }).length;
      const ret = bet * (RL.PAYS[k.kind] + 1);
      const mods = Object.fromEntries(MODIFIERS.map(p => [p, (cov / pockets) * (ret + bonus(bet, ret, p)) / bet]));
      if (bet === 1 && k.kind !== 'red' && k.kind !== 'straight') continue;
      exactRow('roulette', `${wheel} ${k.kind}`, bet, mods[0], mods, wheel === 'european' ? 36 / 37 : (k.kind === 'basket' ? 35 / 38 : 36 / 38), 1e-9);
    }
  }
}
}

// ---------------------------------------------------------------- craps (Monte Carlo per strategy)
if (want('craps')) {
const CRAPS = {
  'pass + 3-4-5x odds': t => {
    const w = [];
    if (t.point == null && !t.bets.some(b => b.k === 'pass')) w.push({ kind: 'pass', amount: 60 });
    const p = t.bets.find(b => b.k === 'pass');
    if (t.point != null && p && !p.o) w.push({ kind: 'odds', target: 'pass', amount: 60 * C.ODDS_MAX[t.point] });
    return w;
  },
  "don't pass + 6x lay": t => {
    const w = [];
    if (t.point == null && !t.bets.some(b => b.k === 'dont')) w.push({ kind: 'dont', amount: 60 });
    const p = t.bets.find(b => b.k === 'dont');
    if (t.point != null && p && !p.o) w.push({ kind: 'odds', target: 'dont', amount: 360 });
    return w;
  },
  'pass line only': t => (t.point == null && !t.bets.some(b => b.k === 'pass') ? [{ kind: 'pass', amount: 60 }] : []),
  'place 6 and 8': t => (t.point != null ? [6, 8].filter(n => !t.bets.some(b => b.k === 'place' && b.n === n)).map(n => ({ kind: 'place', num: n, amount: 60 })) : []),
  field: () => [{ kind: 'field', amount: 60 }],
  'hard 8': t => (t.point != null && !t.bets.some(b => b.k === 'hard') ? [{ kind: 'hard', num: 8, amount: 60 }] : []),
  'any seven': () => [{ kind: 'any7', amount: 60 }],
};
const CRAPS_DOC = { 'pass line only': 1 - 0.01414, 'pass + 3-4-5x odds': 1 - 0.00374, "don't pass + 6x lay": 1 - 0.00194, field: 1 - 0.05556,
  'place 6 and 8': 1 - 0.01515, 'hard 8': 1 - 0.09091, 'any seven': 1 - 0.16667 };
for (const [name, strat] of Object.entries(CRAPS)) {
  for (const unit of [6, 60]) {
    const R = rng(name.length * 31 + unit); const rolls = N(2e6);
    let t = C.newTable(); let placed = 0; const ret = MODIFIERS.map(() => 0);
    for (let i = 0; i < rolls; i++) {
      for (const w0 of strat(t)) { const w = { ...w0, amount: w0.amount * unit / 60 }; try { t = C.addBet(t, w); placed += w.amount; } catch { /* skip */ } }
      const before = t;
      const r = C.roll(t, 1 + Math.floor(R() * 6), 1 + Math.floor(R() * 6));
      t = r.table;
      // A place / hardway win stays up; house edges are quoted per decision, so
      // count the stake again for every win (as if taken down and re-placed).
      let again = 0;
      for (const x of r.results) {
        if ((x.k === 'place' || x.k === 'hard') && x.result === 'win') {
          const b = before.bets.find(y => y.k === x.k && y.n === x.n);
          if (b) again += b.a;
        }
      }
      placed += again;
      for (let k = 0; k < MODIFIERS.length; k++) ret[k] += again + r.ret + bonus(r.stake, r.ret, MODIFIERS[k]);
    }
    const left = C.riding(t);
    const mods = Object.fromEntries(MODIFIERS.map((p, k) => [p, (ret[k] + left) / placed]));
    rows.push({ game: 'craps', variant: name, bet: unit, base: mods[0], se: 0, n: rolls + ' rolls', mods, doc: CRAPS_DOC[name], tol: 0.006 });
    const ctol = (QUICK ? 5 : 1) * (['hard 8', 'any seven'].includes(name) ? 0.015 : 0.006);
    if (unit === 60 && Math.abs(mods[0] - CRAPS_DOC[name]) > ctol) fails.push(`craps ${name}: ${pct(mods[0])} vs ${pct(CRAPS_DOC[name])}`);
    log('craps', name, unit, pct(mods[0]));
  }
}
}

// ---------------------------------------------------------------- horses
if (want('horses')) {
{
  const R = rng(99); const races = N(3e6); let horses, odds;   // 20 races a card: the card is the slow part
  const T = Object.fromEntries(['win', 'place', 'show', 'exacta', 'trifecta', 'quinella'].map(k => [k, new Tally()]));
  for (let i = 0; i < races; i++) {
    if (i % 20 === 0) { horses = RC.makeCard(R); odds = RC.oddsTable(horses); }
    const order = RC.drawOrder(horses, R);
    const h = 1 + Math.floor(R() * 6); const h2 = 1 + ((h + Math.floor(R() * 5)) % 6); let h3 = 1 + Math.floor(R() * 6);
    while (h3 === h || h3 === h2) h3 = 1 + Math.floor(R() * 6);
    const bets = { win: [h], place: [h], show: [h], exacta: [h, h2], trifecta: [h, h2, h3], quinella: [Math.min(h, h2), Math.max(h, h2)] };
    for (const [k, hs] of Object.entries(bets)) T[k].add(100, RC.betPayout({ type: k, horses: hs, unit: 100 }, order, odds));
  }
  for (const [k, t] of Object.entries(T)) record('horses', k, 100, t, k === 'win' ? null : 0.94, k === 'win' ? null : 0.02,
    { note: k === 'win' ? 'fractional odds; overround 1.05 to 1.08 = 93 to 95%' : 'priced at 94% of the true chance (floor 1.05x)' });
}
}

// ---------------------------------------------------------------- report
const header = ['game', 'variant', 'bet', 'RTP', ...MODIFIERS.map(m => `${m > 0 ? '+' : ''}${m}% ${MOD_NAMES[m]}`)];
const flagged = [];
const lines = rows.map(r => {
  const cells = MODIFIERS.map(m => {
    const v = r.mods[m];
    if (v == null) return 'n/a';
    if (v > FLAG) flagged.push(`${r.game} / ${r.variant} / bet ${r.bet} / ${MOD_NAMES[m]} (${m > 0 ? '+' : ''}${m}%): ${pct(v)}`);
    return (v > FLAG ? '**' : '') + pct(v) + (v > FLAG ? '**' : '');
  });
  return `| ${r.game} | ${r.variant} | ${r.bet} | ${pct(r.base)}${r.se ? ` ±${pct(2 * r.se)}` : ''} | ${cells.join(' | ')} |`;
});
const md = `# Losers Casino RTP check
Generated by \`node tools/casino/rtp/run.mjs${QUICK ? ' --quick' : ''}\` on ${new Date().toISOString().slice(0, 10)}.
RTP = everything paid back / everything bet, long run. "exact" rows are computed, the rest are Monte Carlo (± is 2 standard errors).
Each modifier column applies casino_diamond_bonus to the same rounds: a win's NET gets +ceil(net x pct / 100) (or loses floor(net x pct / 100)).
Progressive jackpots are not in these numbers: 1.0% of every slot and video poker bet feeds the meters and comes back as jackpots (plus the seeds).

| ${header.join(' | ')} |
| ${header.map(() => '---').join(' | ')} |
${lines.join('\n')}

## Over ${pct(FLAG)} (flagged for Charlie, nothing changed)
${flagged.length ? flagged.map(f => `- ${f}`).join('\n') : '- none'}

## Documented values off tolerance
${fails.length ? fails.map(f => `- ${f}`).join('\n') : '- none'}
`;
const out = ONLY ? '/tmp/casino-rtp-partial.md' : fileURLToPath(new URL('./REPORT.md', import.meta.url));
writeFileSync(out, md);
log(`wrote ${ONLY ? out : 'REPORT.md'}: ${rows.length} rows, ${flagged.length} flagged over 110%, ${fails.length} off documented`);
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
