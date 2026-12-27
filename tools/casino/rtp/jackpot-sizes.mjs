// The Mini and Minor in the long run at one bet size: how often, how much, and what they give back (slice + seeds).
// Old = one pair for every bet; new = the pair of the bet's own size (casino_jackpots_big). Same rules as casino_jp_contribute.
//   node tools/casino/rtp/jackpot-sizes.mjs [pulls]
import { rng } from './modifier.mjs';
const R = rng(20261227), N = Number(process.argv[2] || 2e7);
const TIERS = { mini: [1000, 2500, 0.003], minor: [10000, 25000, 0.0025] };
const scaleFor = bet => { let s = 1; while (bet > 1000 * s && s < 1e6) s *= 10; return s; };
function play(bet, scale) {
  return Object.fromEntries(Object.entries(TIERS).map(([tier, [s, c, rate]]) => {
    const seed = s * scale, cap = c * scale, draw = m => (m >= cap ? cap : Math.floor(m) + 1 + Math.floor(R() * (cap - Math.floor(m))));
    let m = seed, hit = draw(seed), hits = 0, paid = 0;
    for (let i = 0; i < N; i++) {
      m += bet * rate;
      if (m >= hit) { const amt = Math.min(Math.floor(m), cap); hits++; paid += amt; m += seed - amt; hit = draw(m); }
    }
    return [tier, { every: N / hits, pays: paid / hits, back: (paid + m - seed) / (N * bet) }];
  }));
}
const n = x => Math.round(x).toLocaleString('en-US'), show = o => `1 in ${o.every < 10 ? o.every.toFixed(1) : n(o.every)}, pays ${n(o.pays)}`;
console.log('| Bet | Mini before | Minor before | Mini now | Minor now | Both give back, before -> now |\n|---|---|---|---|---|---|');
for (const bet of [20, 100, 1000, 5000, 25000, 50000, 100000, 300000, 600000, 1e6, 3e6, 1e7, 5e7]) {
  const a = play(bet, 1), b = play(bet, scaleFor(bet)), back = o => `${(100 * (o.mini.back + o.minor.back)).toFixed(2)}%`;
  console.log(`| ${n(bet)} | ${show(a.mini)} | ${show(a.minor)} | ${show(b.mini)} | ${show(b.minor)} | ${back(a)} -> ${back(b)} |`);
}
