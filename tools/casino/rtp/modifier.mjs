// The odds modifier exactly as casino_diamond_bonus applies it: on a payout
// that WINS (net = payout - stake > 0), add ceil(net * pct / 100) for a boost,
// or take away min(net, floor(net * |pct| / 100)) for a penalty.
// pct = tier (Diamond 5, Black Diamond 10) + room (Vegas +2, Evil -2).
export const MODIFIERS = [0, 2, 5, 7, 10, 12, -2, 3, 8];
export const MOD_NAMES = {
  0: 'base', 2: 'Vegas', 5: 'Diamond', 7: 'Diamond+Vegas', 10: 'Black Diamond', 12: 'Black Diamond+Vegas',
  '-2': 'Evil', 3: 'Diamond+Evil', 8: 'Black Diamond+Evil',
};
export function bonus(stake, payout, pct) {
  const net = payout - stake;
  if (pct === 0 || net <= 0) return 0;
  if (pct > 0) return Math.ceil((net * pct) / 100);
  return -Math.min(net, Math.floor((net * -pct) / 100)) || 0;
}
// Accumulates stake / return for every modifier from the same rounds.
export class ModTally {
  constructor(mods = MODIFIERS) { this.mods = mods; this.staked = 0; this.ret = mods.map(() => 0); this.n = 0; this.sq = 0; }
  add(stake, payout) {
    this.n++; this.staked += stake;
    for (let i = 0; i < this.mods.length; i++) this.ret[i] += payout + bonus(stake, payout, this.mods[i]);
    const r = payout / stake; this.sq += r * r; this.sum = (this.sum || 0) + r;
  }
  rtp(i = 0) { return this.ret[i] / this.staked; }
  // standard error of the base RTP (per round, equal stakes assumed)
  se() { const m = this.sum / this.n; return Math.sqrt((this.sq / this.n - m * m) / this.n); }
  table() { return Object.fromEntries(this.mods.map((m, i) => [m, this.ret[i] / this.staked])); }
}
// seeded PRNG for repeatable simulations (xoshiro128**)
export function rng(seed = 1) {
  let a = seed >>> 0 || 1, b = 0x9e3779b9, c = 0x243f6a88, d = 0xb7e15162;
  const next = () => {
    const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9; c ^= a; d ^= b; b ^= c; a ^= d; c ^= t; d = rotl(d, 11);
    return r / 4294967296;
  };
  function rotl(x, k) { return (x << k) | (x >>> (32 - k)); }
  for (let i = 0; i < 20; i++) next();
  return next;
}
