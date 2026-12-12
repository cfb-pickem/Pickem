// Exact video poker RTP with perfect play, over all 2,598,960 deals.
//
// For every deal and each of its 32 holds, the expected pay is the sum of pays
// over final hands F that contain the held cards and none of the discards,
// divided by C(47, 5 - held). With T(X) = sum of pays over all 5-card hands
// containing the card set X, inclusion-exclusion over the discards gives
//   sum_{S subset of D} (-1)^|S| T(H u S).
// T is built once for every card subset of size 0..5 (2.9M sums), then each
// deal costs 3^5 = 243 lookups. `payOf(key)` lets a test price the hands with
// an odds modifier folded in (the server boosts the NET win).
//
//   node tools/casino/rtp/vp-exact.mjs            # all games, no modifier
import { GAMES, handKey, perCoin } from '../../../js/casino/vpVariants.js';

const B = Array.from({ length: 53 }, () => new Float64Array(6));
for (let n = 0; n <= 52; n++) { B[n][0] = 1; for (let k = 1; k <= 5; k++) B[n][k] = n === 0 ? 0 : B[n - 1][k - 1] + B[n - 1][k]; }
const SIZES = [0, 1, 2, 3, 4, 5].map(k => B[52][k]);

// colex rank of a sorted card list
function rank(cards) { let r = 0; for (let i = 0; i < cards.length; i++) r += B[cards[i]][i + 1]; return r; }

let KEYS = null; // Uint8Array over all 5-card hands (colex): index into key list
let KEYLIST = null;
function classify(game) {
  KEYLIST = [null, ...GAMES[game].table.map(r => r[0])];
  const keys = new Uint8Array(SIZES[5]);
  const h = [0, 0, 0, 0, 0];
  for (h[4] = 4; h[4] < 52; h[4]++) for (h[3] = 3; h[3] < h[4]; h[3]++) for (h[2] = 2; h[2] < h[3]; h[2]++)
    for (h[1] = 1; h[1] < h[2]; h[1]++) for (h[0] = 0; h[0] < h[1]; h[0]++) {
      keys[rank(h)] = KEYLIST.indexOf(handKey(game, h));
    }
  return keys;
}

export function analyze(game, payOf = k => perCoin(game, k, 5)) {
  KEYS = classify(game);
  const pay = KEYLIST.map(k => (k ? payOf(k) : payOf(null)));
  const T = SIZES.map(n => new Float64Array(n));
  const h = [0, 0, 0, 0, 0];
  const sub = new Array(32);
  const ranks32 = new Float64Array(32);
  // masks -> card subsets of the sorted hand
  const MASKS = Array.from({ length: 32 }, (_, m) => [0, 1, 2, 3, 4].filter(i => m & (1 << i)));
  const POP = MASKS.map(x => x.length);
  const forHand = (fn) => {
    for (h[4] = 4; h[4] < 52; h[4]++) for (h[3] = 3; h[3] < h[4]; h[3]++) for (h[2] = 2; h[2] < h[3]; h[2]++)
      for (h[1] = 1; h[1] < h[2]; h[1]++) for (h[0] = 0; h[0] < h[1]; h[0]++) {
        for (let m = 0; m < 32; m++) { const ix = MASKS[m]; let r = 0; for (let i = 0; i < ix.length; i++) r += B[h[ix[i]]][i + 1]; ranks32[m] = r; }
        fn();
      }
  };
  forHand(() => { const v = pay[KEYS[ranks32[31]]]; for (let m = 0; m < 32; m++) T[POP[m]][ranks32[m]] += v; });
  let total = 0; const holdsUsed = new Float64Array(6);
  const tm = new Float64Array(32);
  forHand(() => {
    for (let m = 0; m < 32; m++) tm[m] = T[POP[m]][ranks32[m]];
    let best = -1; let bestM = 0;
    for (let H = 0; H < 32; H++) {
      const D = 31 & ~H; let s = 0;
      // subsets S of D
      for (let S = D; ; S = (S - 1) & D) { s += (POP[S] & 1 ? -1 : 1) * tm[H | S]; if (S === 0) break; }
      const ev = s / B[47][5 - POP[H]];
      if (ev > best + 1e-12) { best = ev; bestM = H; }
    }
    total += best; holdsUsed[POP[bestM]]++;
  });
  const maxCoin = Math.max(...GAMES[game].table.map(r => r[3] || r[2]));
  return { game, rtp: total / SIZES[5] / 1, holdsUsed: [...holdsUsed], paysPerCoin: maxCoin };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const which = process.argv.slice(2);
  for (const g of (which.length ? which : Object.keys(GAMES))) {
    const t = Date.now();
    const r = analyze(g);
    console.log(g.padEnd(7), 'optimal RTP', (r.rtp * 100).toFixed(4) + '%', `(${((Date.now() - t) / 1000).toFixed(1)}s)`);
  }
}
