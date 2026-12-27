// js/casino/downsTrack.js: the shape of Picky Downs and the path every horse takes around it. Pure math.
//
// A one-mile-and-change oval, in meters. s runs along the inner rail from the starting gate: the backstretch
// (0..468), the far turn (468..870), the homestretch (870..1338, the wire at 1200) and the clubhouse turn back to
// the gate. w is how far out from the inner rail. x is right, z is toward the grandstand, y is up.
import { pos, TRACK_M, mulberry32, standings } from './racingLogic.js';

export const R = 128, STRAIGHT = 468, TURN = Math.PI * R, LAP = 2 * (STRAIGHT + TURN), WIDTH = 22;
export const FINISH_S = TRACK_M;
export const smooth = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
export const mix = (a, b, k) => a + (b - a) * k;

// [x, z, dx, dz]: where (s, w) is and the way a horse there is pointing
export function at(s, w = 0) {
  s = ((s % LAP) + LAP) % LAP;
  if (s < STRAIGHT) return [138 - s, -2 * R - w, -1, 0];
  s -= STRAIGHT;
  if (s < TURN) { const f = s / R, S = Math.sin(f), C = Math.cos(f); return [138 - STRAIGHT - (R + w) * S, -R - (R + w) * C, -C, S]; }
  s -= TURN;
  if (s < STRAIGHT) return [138 - STRAIGHT + s, w, 1, 0];
  s -= STRAIGHT;
  const f = s / R, S = Math.sin(f), C = Math.cos(f);
  return [138 + (R + w) * S, -R + (R + w) * C, C, -S];
}
export const onTurn = s => { s = ((s % LAP) + LAP) % LAP; return smooth((s - STRAIGHT + 30) / 60) * (1 - smooth((s - STRAIGHT - TURN + 30) / 60)); };

export const postW = i => 1.5 + i * 1.32;          // the stalls of the gate
const BODY = 1.12, NEAR = 3.4, DT = 0.1;           // two horses never overlap: this far apart when within a length and a half

// Every horse's path for the whole race: w[i][k] at k * DT seconds of the race clock. Worked out up front from
// (plan, seed), so every phone and every reload shows the same trip: they leave the stalls, the speed gets over
// to the rail, a horse coming through goes around, and they fan out for the drive: not in an even row but in twos with holes between,
// and whoever is behind on the turn has to come widest. Where they run says nothing about who gets there first.
const FAN = [0, 1.25, 3.7, 4.95, 7.6, 8.8];
export function racePaths(plan, seed) {
  const rng = mulberry32((Number(seed) ^ 0x3a7d11) >>> 0), N = Math.ceil((plan.end + 1) / DT) + 1, H = [0, 1, 2, 3, 4, 5];
  const m = H.map(i => Array.from({ length: N }, (_, k) => pos(plan, i, k * DT) * TRACK_M));
  const pref = H.map(() => 0.9 + rng() * 2), t8 = m[0].findIndex((_, k) => Math.max(...H.map(i => m[i][k])) > 790);
  const turn = standings(plan, t8 * DT).map((n, r) => [n - 1, r + rng() * 3]).sort((a, b) => a[1] - b[1]), wide = H.map(i => { const k = turn.findIndex(x => x[0] === i); return FAN[k] + rng() * 0.5; });
  let w = H.map(i => [postW(i)]);
  const cur = H.map(postW), vel = H.map(() => 0);
  for (let k = 1; k < N; k++) {
    const t = k * DT, go = smooth((t - 1.4) / 6);
    // inside to outside; level horses: the one behind goes around
    const ord = H.slice().sort((a, b) => (cur[a] - cur[b]) + (m[b][k] - m[a][k]) * 0.02), tgt = [];
    ord.forEach((i, r) => {
      let v = mix(postW(i), mix(pref[i], 1 + wide[i], smooth((m[i][k] - 810) / 190)), go);
      for (const j of ord.slice(0, r)) {   // room for everyone inside me, looking a length ahead
        const d = Math.abs(m[i][k] - m[j][k]);
        const need = BODY * smooth((NEAR + 2.6 - d) / 2.6);
        if (need > 0.02) v = Math.max(v, tgt[j] + need);
      }
      tgt[i] = v;
    });
    for (const i of H) {
      vel[i] += (Math.max(-1.5, Math.min(1.9, (tgt[i] - cur[i]) * 1.6)) - vel[i]) * 0.3;
      cur[i] += vel[i] * DT;
    }
    ord.forEach((i, r) => { for (const j of ord.slice(0, r)) if (Math.abs(m[i][k] - m[j][k]) < NEAR && cur[i] < cur[j] + BODY * 0.8) cur[i] = Math.min(cur[j] + BODY * 0.8, cur[i] + 0.25); });
    H.forEach(i => { w[i][k] = cur[i]; });
  }
  w = w.map(a => a.map((_, k) => { const q = Math.min(4, k, N - 1 - k); let s = 0; for (let j = k - q; j <= k + q; j++) s += a[j]; return s / (2 * q + 1); }));
  // who is alongside horse i: [how many inside him, how many outside], within a length and a half
  const lane = (n, t) => { const k = Math.min(N - 1, Math.round(t / DT)), i = n - 1, near = H.filter(j => j !== i && Math.abs(m[j][k] - m[i][k]) < 4), ins = near.filter(j => w[j][k] < w[i][k]).length; return [ins, near.length - ins]; };
  return { m, w, N, lane, at(i, t) { const f = Math.max(0, Math.min(N - 1.001, t / DT)), k = Math.floor(f); return mix(w[i][k], w[i][k + 1], f - k); } };
}
