// Exact RTP of each video slot, from the strips alone (no simulation).
// Every payline reads one row per reel and stops are uniform, so every line
// has the same symbol distribution: E[one line] times the line count, plus the
// exact scatter distribution, plus the free-spin round (geometric retriggers).
import { MACHINES, lineWin } from '../../../js/casino/machines.js';

export function exact(m) {
  const R = m.reels.length;
  const dist = m.reels.map(strip => {
    const c = {}; for (const s of strip) c[s] = (c[s] || 0) + 1;
    return Object.entries(c).map(([s, k]) => [s, k / strip.length]);
  });
  let eLine = 0; let pCrownMajor = 0; let pCrownGrand = 0; let eCrownFixedJP = 0;
  const rec = (r, syms, p) => {
    if (r === R) {
      const w = lineWin(m, syms);
      if (w) eLine += p * w.credits;
      if (m.crown) {
        let c = 0; while (c < R && syms[c] === m.crown.sym) c++;
        if (c >= m.crown.major) {
          pCrownMajor += p;
          if (w && w.sym === m.crown.sym) eCrownFixedJP += p * w.credits;
        }
        if (c >= m.crown.grand) pCrownGrand += p;
      }
      return;
    }
    for (const [s, q] of dist[r]) { syms.push(s); rec(r + 1, syms, p * q); syms.pop(); }
  };
  rec(0, [], 1);
  const L = m.lineCount;
  // scatter count distribution: per reel, P(k scatters in the 3-row window)
  let sc = [1];
  let eScat = 0; let pTrig = 0;
  if (m.scatter) {
    for (const strip of m.reels) {
      const n = strip.length; const pk = [0, 0, 0, 0];
      for (let s = 0; s < n; s++) {
        let k = 0; for (let row = 0; row < m.rows; row++) if (strip[(s + row) % n] === m.scatter.sym) k++;
        pk[k] += 1 / n;
      }
      const nx = new Array(sc.length + 3).fill(0);
      sc.forEach((a, i) => pk.forEach((b, j) => { nx[i + j] += a * b; }));
      sc = nx;
    }
    const top = Math.max(...Object.keys(m.scatter.pays).map(Number));
    sc.forEach((p, k) => {
      const kk = Math.min(k, top);
      if (m.scatter.pays[kk]) { eScat += p * m.scatter.pays[kk] * L; pTrig += p; }
    });
  }
  const eSpin = eLine * L + eScat;              // credits per paid spin
  const N = m.scatter ? m.scatter.spins[3] : 0;
  const T = m.scatter ? N / (1 - pTrig * N) : 0;  // expected free spins per trigger
  const eFree = m.scatter ? pTrig * T * m.scatter.mult * eSpin : 0;
  const rtp = (eSpin + eFree) / L;
  // eligible bets: crown lines with Major/Grand swap their fixed pay for the jackpot
  const rtpEligibleBase = rtp - (eCrownFixedJP * L) / L;
  // linesMajor uses grandLine for Neon (grand only on the center line)
  return {
    machine: m.id, lines: L, rtp, rtpEligibleBase,
    lineRtp: eLine, scatterRtp: eScat / L, freeRtp: eFree / L,
    pTrigger: pTrig, freeSpinsPerTrigger: T,
    hitMajorPerSpin: pCrownMajor * L, hitGrandPerSpin: pCrownGrand * (m.crown?.grandLine !== undefined ? 1 : L),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const m of Object.values(MACHINES)) {
    const e = exact(m);
    console.log(e.machine.padEnd(9), 'RTP', (e.rtp * 100).toFixed(3) + '%', 'eligible-base', (e.rtpEligibleBase * 100).toFixed(3) + '%',
      'lines', (e.lineRtp * 100).toFixed(2), 'scat', (e.scatterRtp * 100).toFixed(2), 'free', (e.freeRtp * 100).toFixed(2),
      'trig 1/' + Math.round(1 / (e.pTrigger || Infinity)), 'major 1/' + Math.round(1 / e.hitMajorPerSpin), 'grand 1/' + Math.round(1 / e.hitGrandPerSpin),
      'reels', m.reels.map(r => r.length).join('/'));
  }
}
