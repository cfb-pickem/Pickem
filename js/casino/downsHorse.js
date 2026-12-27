// js/casino/downsHorse.js: how a thoroughbred and a jockey move. Pure math, no DOM, no GL.
//
// The bodies are real meshes (img/downs/horse.bin and jockey.bin, credits in docs/race-realism.md), stored in the pose
// they were sculpted in: horse facing +x, y up, +z its right side, meters. A bone is a flat turn and slide in the x-y
// plane, because a gallop seen from the side IS flat. pose() writes each one as [cos, sin, tx, ty] for the code here,
// and packs the same thing as a half-angle pair for the vertex shader, where blending half-angles keeps a bent knee as
// thick as a straight one.
//
// The gait numbers are measured ones (stride timing, body rise, joint angles off Muybridge's plates): docs/race-realism.md.
import { mix, smooth } from './downsTrack.js';

const PI2 = Math.PI * 2, R = Math.PI / 180;
// ---- bones
const HIP = 0, MID = 1, CHEST = 2, NECK1 = 3, NECK2 = 4, HEAD = 5, T1 = 6, T2 = 7, T3 = 8;
export const LEG = { hl: 9, hr: 14, fl: 19, fr: 24 };          // each leg: 5 bones, top to hoof
export const J = 29, JCHEST = 30, JHEAD = 31, JTHIGH = 32, JSHIN = 33, JFOOT = 34, JUPL = 35, JLOL = 36, JUPR = 37, JLOR = 38, WHIP = 39;
export const BONES = 40;
export const NOSE = [1.527, 1.345];

// where the joints are in the stored mesh: top, stifle or elbow, hock or knee, fetlock, coffin joint, toe, heel
const REST = {
  hl: [[-0.6708, 1.245], [-0.6445, 0.8163], [-1.082, 0.4706], [-1.2964, 0.1906], [-1.4145, 0.0988], [-1.4802, -0.0019], [-1.4758, 0.1338]],
  hr: [[-0.6708, 1.245], [-0.4608, 0.8863], [-0.6095, 0.4094], [-0.3514, 0.1338], [-0.1895, 0.0725], [-0.0758, -0.0019], [-0.242, -0.0019]],
  fl: [[0.3792, 1.42], [0.6286, 0.965], [1.0661, 0.8031], [1.3024, 0.6106], [1.4117, 0.5188], [1.508, 0.4356], [1.403, 0.4356]],
  fr: [[0.3792, 1.42], [0.6286, 0.9737], [1.0241, 0.8294], [1.1624, 0.6194], [1.2105, 0.4969], [1.2586, 0.3744], [1.1667, 0.4313]],
};
const MIDJ = [-0.02, 1.3], PELJ = [-0.3, 1.3], CHJ = [0.25, 1.3], N1J = [0.598, 1.2975], N2J = [0.9042, 1.5162], HDJ = [1.193, 1.665];
const TJ = [[-0.872, 1.2975], [-1.1258, 1.245], [-1.3883, 1.1225]];
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
// the jockey as he is stored: the racing crouch
export const JR = { hip: [-0.10, 1.66], waist: [0.0373, 1.7393], sh: [0.4361, 1.7841], hd: [0.4355, 1.8256], knee: [0.2793, 1.6031], foot: [0.0384, 1.2812], el: [0.3546, 1.5841], hn: [0.5975, 1.6677] };
const L_JT = len(JR.hip, JR.knee), L_JS = len(JR.knee, JR.foot), L_JU = len(JR.sh, JR.el), L_JF = len(JR.el, JR.hn);

// what pose() needs to know about each leg, worked out once
const LG = {}; for (const k in REST) {
  const [top, a, b, c, d, toe, heel] = REST[k], flat = ang(heel, toe), C = Math.cos(-flat), S = Math.sin(-flat), x = d[0] - toe[0], y = d[1] - toe[1];
  LG[k] = { top, a, b, c, d, toe, flat, l0: len(top, a), l1: len(a, b), l2: len(b, c), l3: len(c, d), hoof: [C * x - S * y, S * x + C * y] };
}
// where the middle joint goes, bending toward side s
function ik(a, b, l1, l2, s) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.max(Math.abs(l1 - l2) + 1e-3, 0.02, Math.min(l1 + l2 - 1e-3, Math.hypot(dx, dy)));
  const c = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))), f = Math.atan2(dy, dx) + s * Math.acos(c);
  return [a[0] + Math.cos(f) * l1, a[1] + Math.sin(f) * l1];
}
// Sh, Sf: how long a hind or a fore foot stays down (part of a stride); at: when each lands, on the right lead
export const GAIT = {
  gallop: { Sh: 0.21, Sf: 0.175, at: { hl: 0, hr: 0.15, fl: 0.34, fr: 0.545 }, left: { hl: 0.15, hr: 0, fl: 0.545, fr: 0.34 }, stride: 7.6 },
  walk: { Sh: 0.62, Sf: 0.60, at: { hl: 0, hr: 0.5, fl: 0.25, fr: 0.75 }, stride: 1.75 },
  stand: { Sh: 1, Sf: 1, at: { hl: 0, hr: 0, fl: 0, fr: 0 }, stride: 1 },
};
// Strides since the gate at s meters: the legs turn over fast at once while the stride is still short, then it opens up.
export const strides = (s, L = GAIT.gallop.stride) => s / L + 3.6 * (1 - Math.exp(-Math.max(0, s) / 12));
export const strideAt = (s, L = GAIT.gallop.stride) => 1 / (1 / L + 0.3 * Math.exp(-Math.max(0, s) / 12));

// Each horse in a race has its own stride length (m), and has taken this many strides by s: the picture and the sound share it.
export const lenOf = (seed, i) => 7.6 * (1 + 0.05 * Math.sin(seed * 0.7 + i * 2.4));
export const stepsOf = (seed, i, s) => strides(s, lenOf(seed, i)) + 0.95 + 0.065 * i;

// Nine keys over a stance or a swing, joined by a smooth curve. pas, sp: the pastern (from straight down, + forward);
// can, sc: the hind cannon; hoof: heel up is minus; sx: along the way from lift-off to landing (past 1 = reaches, then
// comes back to meet the ground); sy: how high the fetlock is.
const key = (a, u) => { const x = Math.max(0, Math.min(1, u)) * 8, i = Math.min(7, x | 0), t = x - i, b = a[i], c = a[i + 1], p = i ? a[i - 1] : 2 * b - c, n = i < 7 ? a[i + 2] : 2 * c - b;
  return 0.5 * (2 * b + (c - p) * t + (2 * p - 5 * b + 4 * c - n) * t * t + (3 * b - p - 3 * c + n) * t * t * t); };
const K = {
  gallop: {
    f: { mid: 0.43, hoof: [4, 0, 0, 0, 0, 0, -6, -26, -60], pas: [40, 54, 64, 71, 71, 64, 48, 24, 0], sx: [0, -.02, .14, .41, .70, .905, 1.125, 1.195, 1], sy: [0, .43, .50, .43, .40, .40, .37, .26, 0], sp: [0, -100, -128, -120, -67, -12, 26, 50, 40] },
    h: { mid: -0.78, hoof: [4, 0, 0, 0, 0, 0, -8, -30, -66], pas: [38, 52, 62, 68, 68, 58, 42, 20, -4], can: [42, 35, 27, 18, 7, -6, -19, -31, -38], sx: [0, -.04, 0, .24, .53, .75, 1.0, 1.10, 1], sy: [0, .43, .53, .50, .49, .50, .47, .36, 0], sp: [-4, -88, -78, -58, -19, 18, 34, 42, 38], sc: [-38, -51, -42, 0, 38, 58, 68, 62, 42] } },
  walk: {
    f: { mid: 0.43, hoof: [5, 0, 0, 0, 0, 0, 0, -12, -42], pas: [38, 44, 48, 48, 47, 45, 38, 24, 4], sx: [0, .02, .15, .36, .58, .78, .93, 1.01, 1], sy: [0, .27, .33, .33, .30, .26, .22, .18, 0], sp: [4, -45, -66, -56, -32, -4, 20, 36, 38] },
    h: { mid: -0.78, hoof: [5, 0, 0, 0, 0, 0, 0, -14, -44], pas: [36, 42, 46, 46, 45, 42, 36, 20, 2], can: [28, 22, 15, 8, 0, -8, -16, -23, -28], sx: [0, .02, .16, .38, .60, .80, .94, 1.01, 1], sy: [0, .25, .30, .29, .27, .24, .21, .18, 0], sp: [2, -40, -52, -42, -22, 0, 18, 32, 36], sc: [-28, -34, -30, -15, 0, 14, 24, 30, 28] } },
};
K.stand = { f: { mid: 0.43, hoof: [0, 0, 0, 0, 0, 0, 0, 0, 0], pas: [40, 40, 40, 40, 40, 40, 40, 40, 40] }, h: { mid: -0.80, hoof: [0, 0, 0, 0, 0, 0, 0, 0, 0], pas: [38, 38, 38, 38, 38, 38, 38, 38, 38], can: [4, 4, 4, 4, 4, 4, 4, 4, 4] } };
const C1 = (p, at = 0) => Math.cos(PI2 * (p - at));       // peaks (+1) at phase `at`
const A = new Float32Array(BONES);                          // each bone's turn, unwrapped against its parent's

// Fill B (BONES * 4 floats) and, for the shader, Q. o: { gait, p (stride phase), t (seconds, for the small stuff),
// stride (this stride's length, m), lead 0 right .. 1 left, launch 0..1 (the first jumps), crouch, push, whip, punch 0..1, seed, headUp, act (how high it steps) }
export function pose(B, o, Q = null) {
  const g = GAIT[o.gait] || GAIT.stand, k = K[o.gait] || K.stand, p = o.p, gal = o.gait === 'gallop' ? 1 : 0, wk = o.gait === 'walk' ? 1 : 0, still = 1 - gal - wk;
  const t = o.t || 0, sd = o.seed || 0, act = o.act || 1, go = (o.launch || 0) * gal, stride = o.stride || g.stride;
  const set = (b, r, c, a, up = -1) => { if (up >= 0) a -= PI2 * Math.round((a - A[up]) / PI2); A[b] = a; const C = Math.cos(a), S = Math.sin(a); B[b * 4] = C; B[b * 4 + 1] = S; B[b * 4 + 2] = c[0] - (C * r[0] - S * r[1]); B[b * 4 + 3] = c[1] - (S * r[0] + C * r[1]); };
  const ap = (b, q) => { const C = B[b * 4], S = B[b * 4 + 1]; return [C * q[0] - S * q[1] + B[b * 4 + 2], S * q[0] + C * q[1] + B[b * 4 + 3]]; };
  // the trunk: highest in the air, nose down there; the croup travels three times as far as the withers
  const br = still * 0.004 * Math.sin(t * 1.7 + sd), step = wk * Math.sin(PI2 * 2 * p);
  const bob = gal * (-0.115 + 0.045 * C1(p, 0.86)) - go * 0.05 + 0.010 * step + br - (1 - gal) * 0.02, surge = gal * 0.045 * C1(p, 0.60);
  const pit = gal * -0.075 * C1(p, 0.83) + go * 0.15 + wk * 0.010 * Math.sin(PI2 * 2 * p + 1), flex = gal * 0.085 * C1(p, 0.97);
  set(MID, MIDJ, [MIDJ[0] + surge, MIDJ[1] + bob], pit);
  set(HIP, PELJ, ap(MID, PELJ), pit + flex * 0.8, MID); set(CHEST, CHJ, ap(MID, CHJ), pit - flex * 0.2, MID);
  // the neck is the counterweight: up in the air, down as the forefeet take the load
  const nod = gal * 0.13 * (1 + .12 * Math.sin(t * 1.3 + sd)) * C1(p, 0.84) + wk * 0.045 * Math.sin(PI2 * 2 * p) + still * 0.03 * Math.sin(t * 0.7 + sd * 2), up = o.headUp || 0;
  const n1 = mix(0.10, -0.185, gal) + nod + up * 0.18 + go * 0.20, n2 = mix(0.20, -0.09, gal) + nod * 1.3 + up * 0.10 + go * 0.12, h1 = mix(-0.14, -0.05, gal) + nod * 0.8 - up * 0.06 + go * 0.12 + still * 0.05 * Math.sin(t * 0.53 + sd * 3);
  set(NECK1, N1J, ap(CHEST, N1J), n1, CHEST); set(NECK2, N2J, ap(NECK1, N2J), n2, NECK1); set(HEAD, HDJ, ap(NECK2, HDJ), h1, NECK2);
  // the tail streams at a gallop with a wave running down it, and hangs and swishes at rest
  if (gal) { const w = lag => 0.09 * C1(p, 0.81 + lag) + 0.03 * Math.sin(t * 7.3 + sd - lag * 9); set(T1, TJ[0], ap(HIP, TJ[0]), -0.14 + w(0) + go * 0.2, HIP); set(T2, TJ[1], ap(T1, TJ[1]), -0.02 + 1.6 * w(0.12), T1); set(T3, TJ[2], ap(T2, TJ[2]), 0.16 + 2.4 * w(0.25), T2); }
  else { const sw = 0.10 * Math.sin(t * 2.1 + sd * 5) * Math.max(0, Math.sin(t * 0.6 + sd)); set(T1, TJ[0], ap(HIP, TJ[0]), 0.80 + sw * 0.5, HIP); set(T2, TJ[1], ap(T1, TJ[1]), 1.02 + sw, T1); set(T3, TJ[2], ap(T2, TJ[2]), 1.08 + sw * 1.6, T2); }

  // ---- legs. A planted toe is nailed to the dirt: it moves back exactly as fast as the horse goes forward.
  const foot = (G, kk, off, S) => {   // where the coffin joint and the fetlock are, and the angles of pastern and hoof
    let q = still ? 0.5 : p - off; q -= Math.floor(q); const at = (u, x) => { const h = key(kk.hoof, u) * R, a = key(kk.pas, u) * R, C = Math.cos(h), s = Math.sin(h), d = [x + C * G.hoof[0] - s * G.hoof[1], -0.008 + s * G.hoof[0] + C * G.hoof[1]]; return { h, a, d, f: [d[0] - Math.sin(a) * G.l3, d[1] + Math.cos(a) * G.l3] }; };
    const w = still ? 0 : S * stride, X0 = kk.mid + w / 2;
    if (still || q < S) { const u = still ? 0.5 : q / S; return { st: 1, u, ...at(u, X0 - w * u) }; }
    const u = (q - S) / (1 - S), a0 = at(1, X0 - w), a1 = at(0, X0), sy = kk._ || (kk._ = kk.sy.slice()); sy[0] = a0.f[1]; sy[8] = a1.f[1];
    for (let j = 1; j < 8; j++) sy[j] = kk.sy[j] * act;
    const a = key(kk.sp, u) * R, f = [mix(a0.f[0], a1.f[0], key(kk.sx, u)), key(sy, u)]; const h = a - mix(60, 36, smooth(u)) * R, dy = f[1] - Math.cos(a) * G.l3, dip = 0.03 * Math.sin(Math.PI * u) - (dy - Math.sin(h) * G.hoof[0] - Math.cos(h) * G.hoof[1]); if (dip > 0) f[1] += dip;   // a swinging toe clears the ground
    return { st: 0, u, a, h, f, d: [f[0] + Math.sin(a) * G.l3, f[1] - Math.cos(a) * G.l3] };
  };
  const lead = o.lead || 0, off = n => (g.left ? mix(g.at[n], g.left[n], lead) : g.at[n]);
  const low = (b, G, N, f) => { set(b + 2, G.b, N, ang(N, f.f) - ang(G.b, G.c), b + 1); set(b + 3, G.c, f.f, ang(f.f, f.d) - ang(G.c, G.d), b + 2); set(b + 4, G.d, f.d, f.h - G.flat, b + 3); };
  for (const n of ['hl', 'hr']) {
    const b = LEG[n], G = LG[n], f = foot(G, k.h, off(n), g.Sh), H = ap(HIP, G.top), c = key(f.st ? k.h.can : k.h.sc, f.u) * R, max = (G.l0 + G.l1) * 0.992, min = 0.42;
    let N = [f.f[0] - Math.sin(c) * G.l2, f.f[1] + Math.cos(c) * G.l2]; const d = Math.hypot(N[0] - H[0], N[1] - H[1]);
    if (d > max || d < min) { const q = [ik(f.f, H, G.l2, d > max ? max : min, 1), ik(f.f, H, G.l2, d > max ? max : min, -1)]; N = len(q[0], N) < len(q[1], N) ? q[0] : q[1]; }   // out of reach: the hock gives, never the foot
    const E = ik(H, N, G.l0, G.l1, 1); set(b, G.top, H, ang(H, E) - ang(G.top, G.a), HIP); set(b + 1, G.a, E, ang(E, N) - ang(G.a, G.b), b); low(b, G, N, f);
  }
  for (const n of ['fl', 'fr']) {
    const b = LEG[n], G = LG[n], f = foot(G, k.f, off(n), g.Sf), W = ap(CHEST, G.top), max = (G.l1 + G.l2) * 0.9995;
    const th = Math.max(-0.42, Math.min(0.5, Math.atan2(f.f[0] - W[0], W[1] - f.f[1]) * 0.86 + (f.st ? 0 : gal * 0.18 * Math.sin(Math.PI * f.u)))) - 0.089, E = [W[0] + Math.sin(th) * G.l0, W[1] - Math.cos(th) * G.l0], dx = f.f[0] - E[0];
    // the shoulder blade glides on the ribs, so a loaded foreleg is a straight strut on the ground
    const lock = f.st ? 1 : Math.max(1 - smooth(f.u / 0.15), smooth((f.u - 0.9) / 0.1)); let sl = Math.abs(dx) < max ? lock * (f.f[1] + Math.sqrt(max * max - dx * dx) - E[1]) : 0; sl = Math.max(-0.14, Math.min(0.07, sl)); W[1] += sl; E[1] += sl;
    const d = len(E, f.f); if (d > max) { const z = (d - max) / d, x = (f.f[0] - E[0]) * z, y = (f.f[1] - E[1]) * z; W[0] += x; W[1] += y; E[0] += x; E[1] += y; }
    set(b, G.top, W, ang(W, E) - ang(G.top, G.a), CHEST); const N = ik(E, f.f, G.l1, G.l2, 1); set(b + 1, G.a, E, ang(E, N) - ang(G.a, G.b), b); low(b, G, N, f);
  }

  // ---- the jockey: feet and hands belong to the horse, hips and head to the world. crouch 1 = the racing seat, 0 = sitting tall.
  const cr = o.crouch == null ? 1 : o.crouch, push = o.push || 0, pu = gal * (0.25 + 0.75 * push) * C1(p, 0.30), pn = o.punch || 0, tall = o.tall || 0;   // tall: up in the irons, legs nearly straight, the way they all are once it's won
  const sad = ap(MID, [0.05, 1.45]), sx = sad[0] - 0.05, sy = sad[1] - 1.45, ride = mix(1, 0.4, cr * gal), hy = gal * cr * -0.115 * (1 - 0.4) + sy * ride;
  const hip = [mix(-0.04, JR.hip[0] - 0.03 * pu, cr) + sx * 0.3 + 0.08 * tall, mix(1.545, JR.hip[1] - 0.03 * push, cr) + hy + 0.20 * tall];
  const lean = mix(0.95, -0.04 * push + 0.05 * pu, cr) - 0.12 * tall, bend = mix(0.12, 0.03 * pu, cr);
  set(J, JR.hip, hip, lean); set(JCHEST, JR.waist, ap(J, JR.waist), lean + bend, J);
  set(JHEAD, JR.hd, ap(JCHEST, JR.hd), mix(0.10, 0.02 * pu, cr), JCHEST);
  const ft = ap(MID, [mix(0.20, JR.foot[0], cr), mix(1.10, JR.foot[1], cr)]), kn = ik(hip, ft, L_JT, L_JS, 1);
  set(JTHIGH, JR.hip, hip, ang(hip, kn) - ang(JR.hip, JR.knee), J); set(JSHIN, JR.knee, kn, ang(kn, ft) - ang(JR.knee, JR.foot), JTHIGH); const an = [kn[0] + Math.cos(ang(kn, ft)) * L_JS, kn[1] + Math.sin(ang(kn, ft)) * L_JS]; set(JFOOT, JR.foot, an, 0.5 * pit - 0.05 * (1 - cr), JSHIN);
  const shd = ap(JCHEST, JR.sh), n0 = ap(NECK1, [mix(0.52, JR.hn[0], cr), mix(1.66, JR.hn[1], cr)]), rein = [n0[0] + 0.06 * pu + 0.04 * push, n0[1] - 0.03 * push];
  const arm = (u1, l1, hand) => { const e = ik(shd, hand, L_JU, L_JF, -1); set(u1, JR.sh, shd, ang(shd, e) - ang(JR.sh, JR.el), JCHEST); set(l1, JR.el, e, ang(e, hand) - ang(JR.el, JR.hn), u1); return [e[0] + Math.cos(ang(e, hand)) * L_JF, e[1] + Math.sin(ang(e, hand)) * L_JF]; };
  arm(JUPL, JLOL, rein);
  // the right hand: on the rein, up with the stick in a drive, or punching the air past the wire
  const wh = o.whip || 0, hi = [shd[0] - 0.20, shd[1] + 0.16], pt = [shd[0] + 0.12, shd[1] + 0.44];
  let hr = [mix(rein[0], hi[0], wh), mix(rein[1], hi[1], wh)]; hr = [mix(hr[0], pt[0], pn) + .26 * Math.sin(Math.PI * pn), mix(hr[1], pt[1], pn)];   // round the front of his face, not through it
  const got = arm(JUPR, JLOR, hr); set(WHIP, JR.hn, got, mix(mix(-2.6, 0.7, wh), 0.2, pn));
  if (Q) half(B, Q, 0);
  return B;
}
const half = (B, Q, b) => { for (; b < BONES; b++) { const c = Math.cos(A[b] / 2), s = Math.sin(A[b] / 2), x = B[b * 4 + 2], y = B[b * 4 + 3]; Q[b * 4] = c; Q[b * 4 + 1] = s; Q[b * 4 + 2] = (x * c + y * s) / 2; Q[b * 4 + 3] = (y * c - x * s) / 2; } };
// where a foot's toe is on the horse right now (for dirt, prints and contact shade), and whether it is on the ground
export const toeOf = (B, n) => { const b = LEG[n] + 4, q = LG[n].toe; return [B[b * 4] * q[0] - B[b * 4 + 1] * q[1] + B[b * 4 + 2], B[b * 4 + 1] * q[0] + B[b * 4] * q[1] + B[b * 4 + 3]]; };

// horse.bin / jockey.bin: [verts, indices] twice (near, far), then each one's 24-byte vertices and 16-bit triangles
export function readMesh(buf) {
  const h = new Uint32Array(buf, 0, 4), out = []; let at = 16;
  for (let k = 0; k < 2; k++) { const vb = h[k * 2] * 24, ib = h[k * 2 + 1] * 2; out.push({ v: new Uint8Array(buf, at, vb), i: new Uint16Array(buf, at + vb, h[k * 2 + 1]) }); at += vb + ib + ((4 - (vb + ib) % 4) % 4); }
  return out;
}
// The fleece noseband some horses race in: a fat soft ring round the nose, over the leather one. Adds it to a jockey mesh.
export function fleece(m) {
  const nv = m.v.length / 24, d = new DataView(m.v.buffer, m.v.byteOffset), ax = [.6977, -.7164], up = [.7164, .6977], R0 = []; let tie = 0;
  for (let i = 0; i < nv; i++) if (m.v[i * 24 + 23] === 17) { const p = [0, 2, 4].map(o => d.getInt16(i * 24 + o, true) / 32767 * 2.4), t = (p[0] - 1.193) * ax[0] + (p[1] - 1.665) * ax[1]; if (t > .245 && t < .305) { R0.push([t, (p[0] - 1.193) * up[0] + (p[1] - 1.665) * up[1], p[2]]); tie = i; } }
  if (R0.length < 12) return m; const n = R0.length, c = [0, 1, 2].map(j => R0.reduce((a, p) => a + p[j], 0) / n), A = 22, B = 7, out = [], idx = [];
  for (let a = 0; a < A; a++) { const g = a / A * 6.2832, e = [Math.cos(g), Math.sin(g)]; let r = 0; for (const p of R0) { const q = [p[1] - c[1], p[2]], l = Math.hypot(...q) || 1, k = (q[0] * e[0] + q[1] * e[1]) / l; if (k > .93) r = Math.max(r, l * k); }
    r = r || .055; for (let b = 0; b < B; b++) { const h = b / B * 6.2832, w = .021 * (1 + .10 * Math.sin(a * 5.1 + b * 2.3)), rr = r + .008 + w * Math.cos(h), t = c[0] + w * 1.25 * Math.sin(h), y = c[1] + e[0] * rr; out.push([1.193 + ax[0] * t + up[0] * y, 1.665 + ax[1] * t + up[1] * y, e[1] * rr]); const i = nv + a * B + b, j = nv + ((a + 1) % A) * B + b, i2 = nv + a * B + (b + 1) % B, j2 = nv + ((a + 1) % A) * B + (b + 1) % B; idx.push(i, j, j2, i, j2, i2); } }
  const v = new Uint8Array((nv + out.length) * 24), D = new DataView(v.buffer); v.set(m.v); out.forEach((p, k) => { const o = (nv + k) * 24; v.set(m.v.subarray(tie * 24, tie * 24 + 24), o); p.forEach((x, j) => D.setInt16(o + j * 2, Math.round(x / 2.4 * 32767), true)); v[o + 23] = 18; });
  const i = new Uint16Array(m.i.length + idx.length); i.set(m.i); i.set(idx, m.i.length); return { v, i };
}
// The spare pair of goggles every rider wears on his cap (three or four on a wet day): the pair on his eyes, lifted
export function spare(m) {
  const nv = m.v.length / 24, d = new DataView(m.v.buffer, m.v.byteOffset), map = new Map(), add = [], idx = [];
  for (let t = 0; t < m.i.length; t += 3) { if (m.v[m.i[t] * 24 + 23] !== 6) continue; for (let k = 0; k < 3; k++) { const i = m.i[t + k]; if (!map.has(i)) { map.set(i, nv + add.length); add.push(i); } idx.push(map.get(i)); } }
  const v = new Uint8Array((nv + add.length) * 24), D = new DataView(v.buffer); v.set(m.v); add.forEach((i, k) => { const o = (nv + k) * 24; v.set(m.v.subarray(i * 24, i * 24 + 24), o); const p = [0, 2, 4].map(j => d.getInt16(i * 24 + j, true) / 32767 * 2.4), q = [.512 + (p[0] - .512) * 1.08 - (p[1] - 1.888) * .30 - .006, 1.958 + (p[1] - 1.888) * .55, p[2] * 1.05]; q.forEach((x, j) => D.setInt16(o + j * 2, Math.round(x / 2.4 * 32767), true)); });
  const i = new Uint16Array(m.i.length + idx.length); i.set(m.i); i.set(idx, m.i.length); return { v, i };
}
// Which triangles are the rider, the tack and the winner's roses, so each can be drawn (or left out) on its own: sorts m.i in
// place and says where each group starts and how long it is. The material is the last byte of a vertex.
export function groups(m) {
  const kind = [[], [], [], []], at = {}; let n = 0;
  for (let t = 0; t < m.i.length; t += 3) { const k = m.v[m.i[t] * 24 + 23]; kind[k === 18 ? 3 : k === 16 ? 2 : k === 8 || (k > 9 && k < 15) || k === 17 ? 1 : 0].push(m.i[t], m.i[t + 1], m.i[t + 2]); }
  ['man', 'tack', 'roses', 'roll'].forEach((g, k) => { m.i.set(kind[k], n); at[g] = [n, kind[k].length]; n += kind[k].length; });
  return at;
}
// Blinker cups: a stiff half bowl behind each eye, open to the front. Part 3 of the horse mesh, drawn only when he wears a hood; byte 7
// says inside or out.
export function cups(m) {
  const nv = m.v.length / 24, d = new DataView(m.v.buffer, m.v.byteOffset), eye = [[], []], out = [], idx = [], f = [.6977, -.7164], u = [.7164, .6977]; let tie = 0;
  for (let i = 0; i < nv; i++) if (m.v[i * 24 + 23] === 2) { const p = [0, 2, 4].map(o => d.getInt16(i * 24 + o, true) / 32767 * 2); eye[p[2] > 0 ? 0 : 1].push(p); tie = i; }
  eye.forEach((e, k) => {
    if (!e.length) return; const c = [0, 1, 2].map(j => e.reduce((a, p) => a + p[j], 0) / e.length), s = k ? -1 : 1;
    for (const side of [0, 1]) { const b = nv + out.length, A = 8, B = 5, r = side ? .046 : .050; for (let a = 0; a <= A; a++) for (let q = 0; q <= B; q++) { const g = Math.PI * a / A, t = q / B * 1.75, x = -Math.cos(t) * r, y = Math.sin(t) * Math.cos(g) * r * 1.05, z = Math.sin(t) * Math.sin(g) * r * .95 - .010; out.push([[c[0] + f[0] * x + u[0] * y, c[1] + f[1] * x + u[1] * y, c[2] + s * z], side * 255]); }
      for (let a = 0; a < A; a++) for (let q = 0; q < B; q++) { const i = b + a * (B + 1) + q; idx.push(i, i + 1, i + B + 1, i + 1, i + B + 2, i + B + 1); } }
  });
  const v = new Uint8Array((nv + out.length) * 24), D = new DataView(v.buffer); v.set(m.v); out.forEach(([p, h], k) => { const o = (nv + k) * 24; v.set(m.v.subarray(tie * 24, tie * 24 + 24), o); p.forEach((x, j) => D.setInt16(o + j * 2, Math.round(x / 2 * 32767), true)); v[o + 7] = h; v[o + 23] = 3; });
  const i = new Uint16Array(m.i.length + idx.length); i.set(m.i); i.set(idx, m.i.length); return { v, i };
}
// The mane and tail, the way games build hair: a few dozen thin strips laid over each other, which the shader cuts into strands.
// They take the place of the solid locks the horse was sculpted with, and move with whatever those were tied to. Adds them to the end
// of a horse mesh (readMesh) and says where they start. share: how many strips; fewer ones are wider.
// A hair vertex: byte 7 is how far down the hair it is, aU = [where across the hair in meters / 4, where across its strip].
const CREST = [[.28, 1.566], [.5, 1.612], [.65, 1.655], [.85, 1.722], [1, 1.749], [1.2, 1.777]], DOCK = [[-.84, 1.315], [-1, 1.275], [-1.1, 1.245], [-1.2, 1.20], [-1.3, 1.15], [-1.4, 1.09], [-1.5, 1.02], [-1.6, .95], [-1.72, .86]];
const lerpY = (T, x) => { let k = 0; while (k < T.length - 2 && (T[k + 1][0] - x) * (T[1][0] - T[0][0]) < 0) k++; const [a, b] = [T[k], T[k + 1]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); };
export function hair(m, share = 1) {
  const d = new DataView(m.v.buffer, m.v.byteOffset), nv = m.v.length / 24, at = i => [0, 2, 4].map(o => d.getInt16(i * 24 + o, true) / 32767 * 2), old = [], skin = [], out = [], idx = [], body = [];
  for (let i = 0; i < nv; i++) { const p = at(i); if (m.v[i * 24 + 23] === 1) old.push([i, ...p]); else if (m.v[i * 24 + 23] === 0 && p[0] > .2 && p[1] > 1.3 && p[2] > 0) skin.push(p); }
  for (let t = 0; t < m.i.length; t += 3) if (m.v[m.i[t] * 24 + 23] !== 1) body.push(m.i[t], m.i[t + 1], m.i[t + 2]);
  const near = p => { let b = 0, e = 9; for (const q of old) { const k = (q[1] - p[0]) ** 2 + (q[2] - p[1]) ** 2 + (q[3] - p[2]) ** 2; if (k < e) { e = k; b = q[0]; } } return b; };
  const thick = (x, y) => { let z = 0; for (const p of skin) if (Math.abs(p[0] - x) < .05 && Math.abs(p[1] - y) < .03) z = Math.max(z, p[2]); return z; };   // how far out the neck is there
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, wide = .8 + .2 / share;
  const strip = (pts, side, w, tie) => {   // pts: root to tip; side(k): which way its width runs
    const base = nv + out.length, c0 = r() * 3.6, n = pts.length;
    pts.forEach((p, k) => { const q = pts[Math.min(n - 1, k + 1)], o = pts[Math.max(0, k - 1)], t = p.map((_, j) => q[j] - o[j]), l = Math.hypot(...t) || 1, u = side(k), bone = tie == null ? near(p) : tie, W = w * (k ? 1 - .35 * (k / (n - 1)) ** 2 : .9);
      for (const e of [-1, 1]) out.push([p.map((x, j) => x + u[j] * e * W / 2), Math.round(255 * k / (n - 1)), bone, [(c0 + (e + 1) / 2 * w) / 4, (e + 1) / 2], t.map(x => x / l)]);
      if (k) { const a = base + k * 2; idx.push(a - 2, a - 1, a, a, a - 1, a + 1); } });
  };
  // the mane: combed over to the right, thrown back a little, no two locks the same length
  const N = Math.round(84 * share); for (let k = 0; k < N; k++) {
    const x0 = .30 + .80 * (k + r()) / N, y0 = lerpY(CREST, x0), L = (.12 + .07 * r()) * (.62 + .6 * Math.sin(Math.PI * (k + .5) / N) ** .7), back = .15 + .45 * r() - .5 * smooth((k / N - .85) / .15) * r(), lift = .006 + .022 * r(), side = r() < .97 ? 1 : -1, z0 = r(), pts = [];
    for (let j = 0; j < 5; j++) { const u = j / 4, y = y0 + lift * Math.sin(Math.min(1, u * 2.2) * Math.PI * .7) - L * u ** 1.5 * .93 - .006, x = x0 - L * back * u; pts.push([x, y, side * (j ? Math.max(.012 + .02 * u, thick(x, Math.min(y, y0 - .012)) + .008 + .014 * r() * u) : .004 - .018 * z0)]); }
    strip(pts, () => [.93, .36, 0], (.026 + .024 * r()) * wide, near([x0, y0, 0]));
  }
  // the forelock, between the ears and down the forehead
  for (let k = 0; k < Math.round(12 * share) + 2; k++) { const z = (r() - .5) * .05, L = .09 + .07 * r(), tie = near([1.25, 1.77, z]), f = [.70, -.714], pts = []; for (let j = 0; j < 4; j++) { const u = j / 3; pts.push([1.215 + f[0] * L * u + .012 * Math.sin(u * 2.6), 1.783 + f[1] * L * u + .020 * Math.sin(u * 2.6), z * (1 + u * .8)]); } strip(pts, () => [0, 0, 1], .032 * wide, tie); }
  // the tail: strips leave the dock all the way round and run down it together
  const T = Math.round(60 * share); for (let k = 0; k < T; k++) {
    const a = 6.283 * (k * .618 + r() * .2), x0 = -.845 - .22 * r() * r(), x1 = -1.42 - .30 * r(), fat = .5 + .5 * r(), wv = r() * 6.3, pts = [];
    for (let j = 0; j < 7; j++) { const u = j / 6, x = x0 + (x1 - x0) * u, R = .012 + fat * .105 * Math.sin(Math.PI * Math.min(1, u * .74 + .08)) + .008 * Math.sin(u * 7 + wv); pts.push([x + .3 * R * Math.cos(a), lerpY(DOCK, x) + R * Math.cos(a) * .95, R * Math.sin(a) * .85]); }
    strip(pts, () => [-.25 * Math.sin(a), -.95 * Math.sin(a), Math.cos(a)], (.036 + .026 * r()) * wide);
  }
  const v = new Uint8Array((nv + out.length) * 24), D = new DataView(v.buffer); v.set(m.v);
  out.forEach(([p, h, bone, uv, t], k) => { const o = (nv + k) * 24; v.set(m.v.subarray(bone * 24, bone * 24 + 24), o); p.forEach((x, j) => D.setInt16(o + j * 2, Math.round(x / 2 * 32767), true)); v[o + 7] = h; uv.forEach((x, j) => D.setUint16(o + 16 + j * 2, Math.round(x * 65535), true)); t.forEach((x, j) => D.setInt8(o + 20 + j, Math.round(x * 126))); });
  return { v, i: new Uint16Array(body.concat(idx)), body: body.length };
}
