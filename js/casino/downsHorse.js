// js/casino/downsHorse.js: a thoroughbred and a jockey, as a mesh and as motion. Pure math, no DOM, no GL.
//
// Everything is original and made here. The mesh is a set of lofts (rings swept along a limb) in meters, the horse
// facing +x, y up, +z its right side. A bone is a flat turn and slide in the x-y plane, stored as [cos, sin, tx, ty]:
// a gallop seen from the side IS flat, so 35 bones are 35 vec4s and the vertex shader stays tiny.
import { mix, smooth } from './downsTrack.js';

const PI2 = Math.PI * 2;
// ---- bones
const HIP = 0, MID = 1, CHEST = 2, NECK1 = 3, NECK2 = 4, HEAD = 5, T1 = 6, T2 = 7, T3 = 8;
const HL = 9, HR = 13, FL = 17, FR = 21;               // each leg: 4 bones, top to hoof
const J = 25, JHEAD = 26, JTHIGH = 27, JSHIN = 28, JUPL = 29, JLOL = 30, JUPR = 31, JLOR = 32, WHIP = 33;
export const BONES = 34;
// ---- colors: an index into the horse's palette (downs3d.js fills it from looksOf)
export const PAL = { coat: 0, points: 1, leg0: 2, hoof: 6, blaze: 7, muzzle: 8, eye: 9, white: 10, boot: 11, skin: 12, cap: 13, sleeve: 14, silk: 15, towel: 16, tack: 17, goggle: 18, hood: 19, whip: 20, garland: 21, belly: 22 };

// rest joints, from the side
const HIPJ = [-0.70, 1.24], STIFLE = [-0.50, 0.92], HOCK = [-0.93, 0.55], HFET = [-0.87, 0.19], HTOE = [-0.79, 0.03];
const WITH = [0.44, 1.40], ELBOW = [0.40, 0.95], KNEE = [0.45, 0.53], FFET = [0.43, 0.19], FTOE = [0.52, 0.03];
const MIDJ = [-0.02, 1.3], PELJ = [-0.3, 1.3], CHJ = [0.25, 1.3], N1J = [0.66, 1.34], N2J = [0.98, 1.70], HDJ = [1.17, 1.93];
const TJ = [[-1.02, 1.42], [-1.14, 1.2], [-1.17, 0.95]];
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
// the jockey's rest pose (also how the mesh is built): crouched over the withers
const JR = { hip: [0.02, 1.90], sh: [0.52, 2.02], hd: [0.66, 2.10], knee: [0.40, 1.70], foot: [0.16, 1.36], el: [0.62, 1.78], hn: [0.86, 1.70] };

// ------------------------------------------------------------------ the mesh
class Mesh {
  constructor() { this.p = []; this.n = []; this.b = []; this.uv = []; this.i = []; }
  get count() { return this.p.length / 3; }
  // rings: {x,y,a (heading of the limb there, radians), h (half height), w (half width), z, q (place on the bone chain), c (color), e (squareness)}
  loft(rings, chain, { seg = 12, sub = 3, z = 0, cap = true, uv = null, top = 0 } = {}) {
    const R = [];
    const keys = ['x', 'y', 'a', 'h', 'w', 'z', 'q', 'e', 't'];
    rings = rings.map(r => ({ z: 0, e: 1, t: 0, ...r }));
    for (let k = 0; k < rings.length - 1; k++) {
      const [p0, p1, p2, p3] = [rings[Math.max(0, k - 1)], rings[k], rings[k + 1], rings[Math.min(rings.length - 1, k + 2)]];
      for (let s = 0; s < sub; s++) {
        const u = s / sub, o = { c: u < 0.5 ? p1.c : p2.c };
        for (const K of keys) o[K] = 0.5 * ((2 * p1[K]) + (p2[K] - p0[K]) * u + (2 * p0[K] - 5 * p1[K] + 4 * p2[K] - p3[K]) * u * u + (3 * p1[K] - p0[K] - 3 * p2[K] + p3[K]) * u * u * u);
        o.q = mix(p1.q, p2.q, u); o.h = Math.max(0.002, o.h); o.w = Math.max(0.002, o.w);
        R.push(o);
      }
    }
    R.push({ ...rings[rings.length - 1] });
    const base = this.count, C = seg + 1;
    R.forEach((r, k) => {
      const nx = -Math.sin(r.a), ny = Math.cos(r.a);
      for (let j = 0; j < C; j++) {
        const f = j / seg * PI2, c = Math.cos(f), s = Math.sin(f);
        // t > 0 makes the top narrower than the bottom (withers, croup), e < 1 squares the section off
        const sx = Math.sign(s) * Math.pow(Math.abs(s), r.e) * r.w * (1 - r.t * Math.max(0, c)), cy = Math.sign(c) * Math.pow(Math.abs(c), r.e) * r.h;
        this.p.push(r.x + nx * cy, r.y + ny * cy, z + r.z + sx); this.n.push(0, 0, 0);
        this.bone(chain, r.q, typeof r.c === 'function' ? r.c(c, s) : r.c);
        if (uv) this.uv.push(uv[0] + (uv[2] - uv[0]) * k / (R.length - 1), uv[1] + (uv[3] - uv[1]) * j / seg); else this.uv.push(0, 0);
      }
    });
    for (let k = 0; k < R.length - 1; k++) for (let j = 0; j < seg; j++) {
      const a = base + k * C + j, b = a + 1, c = a + C, d = c + 1;
      this.i.push(a, b, c, b, d, c);
    }
    if (cap) for (const [k, flip] of [[0, true], [R.length - 1, false]]) {
      const r = R[k], ci = this.count;
      this.p.push(r.x + (flip ? -1 : 1) * Math.cos(r.a) * Math.min(r.h, r.w) * 0.5, r.y + (flip ? -1 : 1) * Math.sin(r.a) * Math.min(r.h, r.w) * 0.5, z + r.z); this.n.push(0, 0, 0);
      this.bone(chain, r.q, typeof r.c === 'function' ? r.c(0, 0) : r.c); this.uv.push(uv ? uv[flip ? 0 : 2] : 0, uv ? (uv[1] + uv[3]) / 2 : 0);
      for (let j = 0; j < seg; j++) { const a = base + k * C + j; if (flip) this.i.push(ci, a + 1, a); else this.i.push(ci, a, a + 1); }
    }
    this.smoothN(base);
  }
  bone(chain, q, c) {
    q = Math.max(0, Math.min(chain.length - 1, q));
    const a = Math.min(chain.length - 1, Math.floor(q)), b = Math.min(chain.length - 1, a + 1);
    this.b.push(chain[a], chain[b], Math.round(smooth((q - a - 0.15) / 0.7) * 255), c);
  }
  smoothN(from) {
    // sum the faces at each vertex; the seam (first and last column) shares one position, so match by place
    const { p, n } = this, at = new Map(), key = v => `${p[v * 3].toFixed(4)},${p[v * 3 + 1].toFixed(4)},${p[v * 3 + 2].toFixed(4)}`;
    const i0 = this.i.findIndex(v => v >= from);
    for (let t = i0; t < this.i.length; t += 3) {
      const [a, b, c] = [this.i[t], this.i[t + 1], this.i[t + 2]];
      const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
      const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
      const N = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      for (const v of [a, b, c]) { const k = key(v), o = at.get(k) || [0, 0, 0]; o[0] += N[0]; o[1] += N[1]; o[2] += N[2]; at.set(k, o); }
    }
    for (let v = from; v < this.count; v++) { const o = at.get(key(v)) || [0, 1, 0], l = Math.hypot(...o) || 1; n[v * 3] = o[0] / l; n[v * 3 + 1] = o[1] / l; n[v * 3 + 2] = o[2] / l; }
  }
}

export function buildHorse() {
  const M = new Mesh(), P = PAL;
  // ring by top and bottom of the outline
  const tb = (x, top, bot, w, q, t = 0.25, c = P.coat, e = 0.92) => ({ x, y: (top + bot) / 2, a: 0, h: (top - bot) / 2, w, q, t, c, e });
  const under = (c) => (cs) => (cs < -0.8 ? P.belly : c);
  M.loft([
    tb(-1.07, 1.44, 1.24, 0.045, 0), tb(-1.045, 1.50, 1.12, 0.13, 0), tb(-0.96, 1.555, 1.02, 0.215, 0), tb(-0.82, 1.60, 0.96, 0.275, 0, 0.3), tb(-0.66, 1.625, 0.93, 0.295, 0, 0.35),
    tb(-0.48, 1.60, 1.00, 0.262, 0.2, 0.35), tb(-0.28, 1.55, 0.985, 0.25, 0.6, 0.3), tb(-0.05, 1.525, 0.915, 0.268, 1, 0.3, under(P.coat)), tb(0.18, 1.55, 0.86, 0.27, 1.5, 0.4, under(P.coat)),
    tb(0.36, 1.615, 0.85, 0.262, 2, 0.62), tb(0.50, 1.605, 0.865, 0.245, 2, 0.6), tb(0.64, 1.52, 0.90, 0.225, 2, 0.4), tb(0.76, 1.40, 0.95, 0.185, 2, 0.2), tb(0.84, 1.28, 1.02, 0.11, 2, 0.1), tb(0.865, 1.20, 1.09, 0.04, 2),
  ], [HIP, MID, CHEST], { seg: 20, sub: 2 });
  const nk = (x, y, h, w, q, a = 0.84, t = 0.45, c = P.coat) => ({ x, y, a, h, w, q, t, c, e: 0.95 });
  M.loft([nk(0.46, 1.27, 0.32, 0.17, 0, 0.62), nk(0.64, 1.40, 0.275, 0.15, 0.5, 0.75), nk(0.80, 1.55, 0.225, 0.118, 1, 0.82), nk(0.93, 1.69, 0.185, 0.092, 1.5, 0.84), nk(1.05, 1.81, 0.155, 0.078, 2, 0.8), nk(1.14, 1.90, 0.128, 0.07, 2.6, 0.7), nk(1.2, 1.955, 0.09, 0.055, 3, 0.6)],
    [CHEST, NECK1, NECK2, HEAD], { seg: 14, sub: 2 });
  // the head hangs off the poll, nose down and forward
  const A = -0.92, hdp = (u, v, h, w, c, t = 0.1) => ({ x: HDJ[0] + 0.03 + Math.cos(A) * u - Math.sin(A) * v, y: HDJ[1] + 0.03 + Math.sin(A) * u + Math.cos(A) * v, a: A, h, w, q: 0, c, t, e: 0.9 });
  M.loft([hdp(-0.09, -0.03, 0.05, 0.045, P.hood), hdp(-0.04, -0.035, 0.105, 0.07, P.hood), hdp(0.06, -0.05, 0.135, 0.086, P.hood, 0.15), hdp(0.17, -0.045, 0.122, 0.08, P.hood, 0.15), hdp(0.28, -0.03, 0.092, 0.058, P.coat), hdp(0.39, -0.018, 0.07, 0.047, P.coat), hdp(0.48, -0.012, 0.066, 0.05, P.muzzle), hdp(0.55, -0.02, 0.058, 0.046, P.muzzle), hdp(0.59, -0.03, 0.03, 0.03, P.muzzle)],
    [HEAD], { seg: 12, sub: 2 });
  M.loft([hdp(0.13, 0.082, 0.012, 0.018, P.blaze), hdp(0.28, 0.066, 0.01, 0.022, P.blaze), hdp(0.46, 0.056, 0.009, 0.017, P.blaze), hdp(0.53, 0.04, 0.008, 0.012, P.blaze)], [HEAD], { seg: 8, sub: 2 });
  for (const s of [-1, 1]) {
    M.loft([{ ...hdp(0.115, 0.035, 0.024, 0.01, P.eye), z: s * 0.074 }, { ...hdp(0.16, 0.03, 0.024, 0.012, P.eye), z: s * 0.072 }], [HEAD], { seg: 8, sub: 2 });
    const ear = (u, v, r, z) => ({ x: HDJ[0] + 0.03 + Math.cos(A) * u - Math.sin(A) * v, y: HDJ[1] + 0.03 + Math.sin(A) * u + Math.cos(A) * v, a: 1.25, h: r * 0.6, w: r, z, q: 0, c: P.coat });
    M.loft([ear(-0.03, 0.05, 0.028, s * 0.045), ear(-0.055, 0.10, 0.034, s * 0.05), ear(-0.085, 0.165, 0.021, s * 0.048), ear(-0.10, 0.20, 0.004, s * 0.043)], [HEAD], { seg: 8, sub: 2, z: 0 });
  }
  // mane: a thin sheet off the crest, falling to the right; forelock and tail
  const mn = (x, y, q, h = 0.11, a = 0.84) => ({ x, y, a, h, w: 0.022, z: 0.055, q, c: P.points, t: -0.4 });
  M.loft([mn(0.52, 1.60, 0.2, 0.05, 0.6), mn(0.66, 1.665, 0.6, 0.10, 0.75), mn(0.79, 1.755, 1.1, 0.12), mn(0.92, 1.865, 1.6, 0.12), mn(1.04, 1.965, 2.2, 0.10), mn(1.13, 2.03, 2.8, 0.06, 0.7)], [CHEST, NECK1, NECK2, HEAD], { seg: 8, sub: 2 });
  M.loft([{ x: -1.0, y: 1.46, a: Math.PI - 0.3, h: 0.035, w: 0.035, q: 0, c: P.points }, { x: -1.08, y: 1.40, a: -2.2, h: 0.05, w: 0.05, q: 1, c: P.points }, { x: -1.15, y: 1.22, a: -1.8, h: 0.075, w: 0.07, q: 1.6, c: P.points }, { x: -1.18, y: 0.98, a: -1.65, h: 0.085, w: 0.075, q: 2.4, c: P.points }, { x: -1.19, y: 0.74, a: -1.57, h: 0.065, w: 0.055, q: 3, c: P.points }, { x: -1.19, y: 0.56, a: -1.57, h: 0.015, w: 0.012, q: 3, c: P.points }],
    [HIP, T1, T2, T3], { seg: 10, sub: 2 });
  // legs
  const lg = (x, y, h, w, q, a, c, z = 0) => ({ x, y, a, h, w, q, c, z, e: 0.95 });
  [[HL, -1], [HR, 1]].forEach(([b, s], k) => {
    const L = P.leg0 + k;
    M.loft([lg(-0.66, 1.36, 0.17, 0.09, 0.9, -1.5, P.coat, -s * 0.03), lg(-0.68, 1.20, 0.24, 0.115, 1, -1.35, P.coat, s * 0.0), lg(-0.64, 1.03, 0.205, 0.105, 1, -1.35, P.coat, s * 0.01), lg(-0.62, 0.90, 0.15, 0.082, 1.5, -1.9, P.coat, s * 0.005), lg(-0.71, 0.76, 0.098, 0.06, 2, -2.2, P.coat), lg(-0.83, 0.64, 0.062, 0.043, 2.1, -2.2, P.coat), lg(-0.915, 0.55, 0.062, 0.042, 2.5, -1.75, P.coat), lg(-0.912, 0.47, 0.043, 0.032, 2.95, -1.45, L), lg(-0.893, 0.35, 0.032, 0.025, 3, -1.4, L), lg(-0.872, 0.21, 0.042, 0.032, 3.5, -1.3, L), lg(-0.842, 0.13, 0.032, 0.027, 4, -1.0, L), lg(-0.818, 0.085, 0.042, 0.037, 4, -1.1, P.hoof), lg(-0.795, 0.005, 0.066, 0.052, 4, -1.35, P.hoof)],
      [HIP, b, b + 1, b + 2, b + 3], { seg: 10, sub: 2, z: s * 0.145 });
  });
  [[FL, -1], [FR, 1]].forEach(([b, s], k) => {
    const L = P.leg0 + 2 + k;
    M.loft([lg(0.46, 1.42, 0.15, 0.06, 0.8, -1.5, P.coat, -s * 0.05), lg(0.47, 1.22, 0.20, 0.088, 1, -1.5, P.coat, -s * 0.01), lg(0.45, 1.06, 0.165, 0.088, 1, -1.62, P.coat), lg(0.415, 0.94, 0.115, 0.068, 1.5, -1.6, P.coat), lg(0.425, 0.80, 0.075, 0.053, 2, -1.52, P.coat), lg(0.44, 0.64, 0.053, 0.04, 2, -1.5, P.coat), lg(0.452, 0.53, 0.052, 0.041, 2.5, -1.57, P.coat), lg(0.445, 0.45, 0.037, 0.031, 2.95, -1.6, L), lg(0.438, 0.33, 0.030, 0.024, 3, -1.62, L), lg(0.432, 0.20, 0.040, 0.031, 3.5, -1.5, L), lg(0.462, 0.13, 0.031, 0.027, 4, -1.0, L), lg(0.488, 0.085, 0.041, 0.037, 4, -1.1, P.hoof), lg(0.512, 0.005, 0.065, 0.053, 4, -1.35, P.hoof)],
      [CHEST, b, b + 1, b + 2, b + 3], { seg: 10, sub: 2, z: s * 0.135 });
  });
  // the saddle towel and the saddle: a drape a hair outside the barrel, one picture on each side
  drape(M, -0.36, 0.22, 0.022, 1.95, P.towel, true);
  drape(M, -0.05, 0.20, 0.05, 0.62, P.tack, false);
  drape(M, 0.06, 0.14, 0.03, 3.14, P.tack, false, 1.9);   // the girth
  drape(M, 0.24, 0.52, 0.07, 2.3, P.garland, false);       // roses, for the winner only
  // ---- the jockey, built crouched
  const seg2 = (a, b, r0, r1, c, bone, z, o = {}) => { const t = ang(a, b), L = len(a, b); M.loft([0, 0.12, 0.5, 0.88, 1].map(u => ({ x: mix(a[0], b[0], u), y: mix(a[1], b[1], u), a: t, h: mix(r0, r1, u) * (u === 0 || u === 1 ? 0.75 : 1), w: mix(r0, r1, u) * (u === 0 || u === 1 ? 0.75 : 1) * (o.flat || 1), q: 0, c, z })), [bone], { seg: 10, sub: 2, ...o }); return L; };
  const T = ang(JR.hip, JR.sh), tp = (u, v) => [JR.hip[0] + Math.cos(T) * u - Math.sin(T) * v, JR.hip[1] + Math.sin(T) * u + Math.cos(T) * v];
  const tr = (u, v, h, w, c) => { const [x, y] = tp(u, v); return { x, y, a: T, h, w, q: 0, c, e: 0.9 }; };
  M.loft([tr(-0.14, -0.02, 0.05, 0.07, P.white), tr(-0.09, -0.01, 0.125, 0.15, P.white), tr(0.0, 0, 0.14, 0.165, P.white), tr(0.08, 0.01, 0.125, 0.145, P.white)], [J], { seg: 14, sub: 2 });
  M.loft([tr(0.06, 0.01, 0.13, 0.15, P.silk), tr(0.18, 0.035, 0.125, 0.15, P.silk), tr(0.34, 0.04, 0.13, 0.175, P.silk), tr(0.47, 0.02, 0.115, 0.18, P.silk), tr(0.55, 0.0, 0.08, 0.12, P.silk), tr(0.585, 0, 0.05, 0.06, P.silk)], [J], { seg: 16, sub: 2, uv: [0, 0, 1, 1] });
  const hd = (dx, dy, h, w, a, c) => ({ x: JR.hd[0] + dx, y: JR.hd[1] + dy, a, h, w, q: 0, c });
  M.loft([hd(-0.06, -0.075, 0.05, 0.05, 0.6, P.skin), hd(0.0, -0.03, 0.062, 0.058, 0.6, P.skin), hd(0.06, 0.0, 0.082, 0.07, 0.3, P.skin), hd(0.105, 0.0, 0.07, 0.06, 0.2, P.skin), hd(0.13, -0.01, 0.035, 0.035, 0.2, P.skin)], [JHEAD], { seg: 12, sub: 2 });
  M.loft([hd(-0.115, 0.03, 0.03, 0.03, 0.1, P.cap), hd(-0.095, 0.035, 0.085, 0.075, 0.1, P.cap), hd(-0.03, 0.05, 0.115, 0.1, 0.1, P.cap), hd(0.05, 0.058, 0.105, 0.098, 0.1, P.cap), hd(0.105, 0.055, 0.07, 0.075, 0.1, P.cap), hd(0.13, 0.045, 0.02, 0.06, 0.0, P.cap), hd(0.18, 0.03, 0.006, 0.04, -0.2, P.cap)], [JHEAD], { seg: 14, sub: 2 });
  M.loft([hd(0.085, 0.012, 0.028, 0.076, 0.05, P.goggle), hd(0.128, 0.008, 0.026, 0.05, 0, P.goggle)], [JHEAD], { seg: 10, sub: 2 });
  for (const s of [-1, 1]) {
    seg2(JR.hip, JR.knee, 0.088, 0.062, P.white, JTHIGH, s * 0.15);
    seg2(JR.knee, [mix(JR.knee[0], JR.foot[0], 0.95), mix(JR.knee[1], JR.foot[1], 0.95)], 0.058, 0.042, P.boot, JSHIN, s * 0.245);
    M.loft([{ x: JR.foot[0] - 0.07, y: JR.foot[1] - 0.005, a: -0.1, h: 0.03, w: 0.032, q: 0, c: P.boot, z: s * 0.25 }, { x: JR.foot[0] + 0.03, y: JR.foot[1] - 0.005, a: -0.1, h: 0.04, w: 0.038, q: 0, c: P.boot, z: s * 0.25 }, { x: JR.foot[0] + 0.15, y: JR.foot[1] - 0.025, a: -0.1, h: 0.022, w: 0.03, q: 0, c: P.boot, z: s * 0.25 }], [JSHIN], { seg: 8, sub: 2 });
    seg2(JR.sh, JR.el, 0.058, 0.046, P.sleeve, s < 0 ? JUPL : JUPR, s * 0.185);
    seg2(JR.el, JR.hn, 0.044, 0.034, P.sleeve, s < 0 ? JLOL : JLOR, s * 0.13);
    M.loft([-0.03, 0.01, 0.05].map((u, k) => ({ x: JR.hn[0] + u, y: JR.hn[1] - u * 0.3, a: -0.3, h: [0.03, 0.04, 0.025][k], w: [0.024, 0.03, 0.02][k], q: 0, c: P.white, z: s * 0.12 })), [s < 0 ? JLOL : JLOR], { seg: 8, sub: 2 });
  }
  M.loft([0, 0.3, 0.62].map((u, k) => ({ x: JR.hn[0] - u * 0.35, y: JR.hn[1] + u * 0.94, a: 1.92, h: [0.012, 0.009, 0.012][k], w: [0.012, 0.009, 0.004][k], q: 0, c: P.whip, z: 0.13 })), [WHIP], { seg: 6, sub: 1 });
  // reins: hand to the bit
  const bit = hdp(0.47, -0.06, 0, 0);
  for (const s of [-1, 1]) M.loft([{ x: JR.hn[0], y: JR.hn[1], a: 0, h: 0.008, w: 0.006, q: 0, c: P.tack, z: s * 0.1 }, { x: bit.x, y: bit.y, a: 0, h: 0.008, w: 0.006, q: 1, c: P.tack, z: s * 0.055 }], [JLOL, HEAD], { seg: 5, sub: 6 });
  return { pos: new Float32Array(M.p), nor: new Float32Array(M.n), bone: new Uint8Array(M.b), uv: new Float32Array(M.uv), idx: new Uint16Array(M.i) };
}
// a patch wrapped over the barrel from x0 to x1, reaching `reach` radians down each side
function drape(M, x0, x1, off, reach, c, art, from = 0) {
  const base = M.count, NX = 6, NA = 20;
  const prof = x => { const u = Math.max(0, (x + 0.16) / 0.52); return { top: mix(1.535, 1.61, smooth(u)), bot: mix(0.945, 0.852, smooth(u)), w: mix(0.266, 0.262, u), t: mix(0.3, 0.6, smooth(u)) }; };
  for (let i = 0; i <= NX; i++) for (let j = 0; j <= NA; j++) {
    const x = mix(x0, x1, i / NX), f = (j / NA * 2 - 1) * reach, p = prof(x), cs = Math.cos(f), sn = Math.sin(f);
    const h = (p.top - p.bot) / 2 + off, w = p.w + off, lift = 1 - 0.0 * Math.abs(cs);
    M.p.push(x, (p.top + p.bot) / 2 + Math.sign(cs) * Math.pow(Math.abs(cs), 0.92) * h * lift, Math.sign(sn) * Math.pow(Math.abs(sn), 0.92) * w * (1 - p.t * Math.max(0, cs)));
    M.n.push(0, 0, 0); M.b.push(MID, CHEST, Math.round(255 * smooth((x + 0.05) / 0.4)), c);
    // the picture sits on the flat of each side, reading left to right from that side
    const d = Math.abs(f) / reach, u = i / NX;
    M.uv.push(art ? Math.max(0.03, Math.min(0.97, 0.5 + (f > 0 ? 1 : -1) * (u - 0.37) * 1.05)) : 0, art ? Math.max(0, (d - 0.36) / 0.64) : 0);
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NA; j++) { if (Math.abs((j + 0.5) / NA * 2 - 1) * reach < from) continue; const a = base + i * (NA + 1) + j, b = a + 1, d = a + NA + 1, e = d + 1; M.i.push(a, b, d, b, e, d); }
  M.smoothN(base);
}

// ------------------------------------------------------------------ the motion
const L_TH = len(HIPJ, STIFLE), L_GA = len(STIFLE, HOCK), L_HC = len(HOCK, HFET), L_FA = len(ELBOW, KNEE), L_FC = len(KNEE, FFET);
const L_JT = len(JR.hip, JR.knee), L_JS = len(JR.knee, JR.foot), L_JU = len(JR.sh, JR.el), L_JF = len(JR.el, JR.hn);
// where the middle joint goes, bending toward side s
function ik(a, b, l1, l2, s) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.max(0.02, Math.min(l1 + l2 - 1e-3, Math.hypot(dx, dy)));
  const c = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))), f = Math.atan2(dy, dx) + s * Math.acos(c);
  return [a[0] + Math.cos(f) * l1, a[1] + Math.sin(f) * l1];
}
export const GAIT = {   // when each foot lands (part of a stride) and how long it stays down
  gallop: { S: 0.2, at: { hl: 0, hr: 0.13, fl: 0.31, fr: 0.46 }, stride: 8.2 },
  canter: { S: 0.34, at: { hl: 0, hr: 0.28, fl: 0.32, fr: 0.62 }, stride: 3.6 },
  walk: { S: 0.62, at: { hl: 0, hr: 0.5, fl: 0.25, fr: 0.75 }, stride: 1.75 },
  stand: { S: 1, at: { hl: 0, hr: 0, fl: 0, fr: 0 }, stride: 1 },
};
const S1 = (p, o = 0) => Math.sin(PI2 * (p + o));

// Fill B (BONES * 4 floats). o: { gait, p (stride phase), t (seconds, for the small stuff), crouch 0..1, push 0..1, whip 0..1, punch 0..1, seed }
export function pose(B, o) {
  const g = GAIT[o.gait] || GAIT.stand, p = o.p, gal = o.gait === 'gallop' ? 1 : o.gait === 'canter' ? 0.55 : 0, wk = o.gait === 'walk' ? 1 : 0, still = o.gait === 'stand' ? 1 : 0;
  const t = o.t || 0, sd = o.seed || 0;
  const set = (b, r, c, a) => { const C = Math.cos(a), S = Math.sin(a); B[b * 4] = C; B[b * 4 + 1] = S; B[b * 4 + 2] = c[0] - (C * r[0] - S * r[1]); B[b * 4 + 3] = c[1] - (S * r[0] + C * r[1]); };
  const ap = (b, q) => { const C = B[b * 4], S = B[b * 4 + 1]; return [C * q[0] - S * q[1] + B[b * 4 + 2], S * q[0] + C * q[1] + B[b * 4 + 3]]; };
  // trunk: sinks on the forefeet, rises through the suspension; the back rounds as the hind legs come under
  const bob = gal * (-0.075 + 0.05 * S1(p, 0.12)) + wk * 0.012 * Math.sin(PI2 * 2 * p) + still * 0.004 * Math.sin(t * 1.7 + sd);
  const pit = gal * 0.062 * S1(p, 0.02) + wk * 0.01 * Math.sin(PI2 * 2 * p + 1), flex = gal * 0.11 * S1(p, 0.22);
  const C0 = [MIDJ[0], MIDJ[1] + bob];
  set(MID, MIDJ, C0, pit);
  set(HIP, PELJ, ap(MID, PELJ), pit + flex * 0.8); set(CHEST, CHJ, ap(MID, CHJ), pit - flex * 0.35);
  // neck and head: long and low at a gallop, pumping once a stride
  const nod = gal * 0.085 * S1(p, -0.2) + wk * 0.05 * Math.sin(PI2 * 2 * p) + still * 0.03 * Math.sin(t * 0.7 + sd * 2);
  const up = o.headUp || 0;
  const n1 = pit * 0.4 - gal * 0.42 - wk * 0.1 + nod + up * 0.2, n2 = n1 - gal * 0.10 + nod * 0.6 + up * 0.1;
  const h1 = gal * 0.24 - wk * 0.06 + nod * 0.4 - up * 0.1 + still * (0.05 * Math.sin(t * 0.53 + sd * 3));
  set(NECK1, N1J, ap(CHEST, N1J), n1); set(NECK2, N2J, ap(NECK1, N2J), n2); set(HEAD, HDJ, ap(NECK2, HDJ), h1);
  // tail streams out at speed, swishes at rest
  const sw = gal ? 0.10 * S1(p, 0.3) : 0.14 * Math.sin(t * 2.1 + sd * 5) * Math.max(0, Math.sin(t * 0.6 + sd));
  set(T1, TJ[0], ap(HIP, TJ[0]), pit - gal * 0.95 + sw); set(T2, TJ[1], ap(T1, TJ[1]), pit - gal * 1.2 + sw * 1.6); set(T3, TJ[2], ap(T2, TJ[2]), pit - gal * 1.32 + sw * 2.2);
  // legs
  const S = g.S, reach = gal ? 0.62 * (0.45 + 0.55 * gal) + 0.06 : wk ? g.stride * S / 2 : 0;
  const foot = (off, hind) => {   // [x from the neutral spot, height, how folded, phase in stance or -1]
    if (still) return [0, 0, 0, 0.5];
    let q = (p - off) % 1; if (q < 0) q++;
    const fwd = reach * (hind ? 0.95 : 1), back = reach * (hind ? 1.12 : 0.95);
    if (q < S) return [mix(fwd, -back, q / S), 0, 0, q / S];
    const u = (q - S) / (1 - S), e = u < 0.86 ? smooth(u / 0.86) * 1.06 : mix(1.06, 1, smooth((u - 0.86) / 0.14));
    const pk = hind ? 0.72 : 0.9, f = Math.pow(Math.sin(Math.PI * Math.pow(u, pk)), hind ? 1.1 : 0.9);
    return [mix(-back, fwd, e), f, f, -1 - u];
  };
  const drop = gal ? 0.075 : 0;
  for (const [b, k] of [[HL, 'hl'], [HR, 'hr']]) {
    const [dx, hy, f, q] = foot(g.at[k], true), H = ap(HIP, HIPJ), st = q >= 0;
    const F = [HFET[0] + 0.04 + dx, HFET[1] - drop * (st ? Math.sin(Math.PI * q) : 0) + hy * (gal ? 0.44 : 0.13)];
    const rest = Math.atan2(HOCK[0] - HFET[0], HOCK[1] - HFET[1]);
    const u = st ? q : -1 - q;
    const psi = still ? rest : st ? mix(-0.42, gal ? 0.62 : 0.22, q) : (gal ? mix(mix(0.62, 1.55, Math.sin(Math.min(1, u * 2.2) * Math.PI / 2)), -0.42, smooth((u - 0.3) / 0.7)) : mix(mix(0.22, 0.6, Math.sin(Math.min(1, u * 2) * Math.PI / 2)), -0.42, smooth((u - 0.25) / 0.75)));
    let K = [F[0] + Math.sin(psi) * L_HC, F[1] + Math.cos(psi) * L_HC];
    const far = Math.hypot(K[0] - H[0], K[1] - H[1]), max = (L_TH + L_GA) * 0.985;
    if (far > max) K = [H[0] + (K[0] - H[0]) * max / far, H[1] + (K[1] - H[1]) * max / far];
    const T = ik(H, K, L_TH, L_GA, 1), can = Math.atan2(F[1] - K[1], F[0] - K[0]);
    const Fe = [K[0] + Math.cos(can) * L_HC, K[1] + Math.sin(can) * L_HC];
    set(b, HIPJ, H, ang(H, T) - ang(HIPJ, STIFLE)); set(b + 1, STIFLE, T, ang(T, K) - ang(STIFLE, HOCK)); set(b + 2, HOCK, K, can - ang(HOCK, HFET));
    const toe = still ? 0 : st ? mix(0.12, gal ? -0.75 : -0.35, smooth((q - 0.55) / 0.45)) + (gal ? 0.35 * Math.sin(Math.PI * Math.min(1, q * 1.4)) : 0) : mix(-0.75 * (gal || 0.5), 0.12, smooth((u - 0.35) / 0.6)) - 0.95 * f * (gal || 0.35);
    set(b + 3, HFET, Fe, toe);
  }
  for (const [b, k] of [[FL, 'fl'], [FR, 'fr']]) {
    const [dx, hy, f, q] = foot(g.at[k], false), W = ap(CHEST, WITH), st = q >= 0, u = st ? q : -1 - q;
    let F = [FFET[0] + 0.02 + dx, FFET[1] - drop * (st ? Math.sin(Math.PI * q) : 0) + hy * (gal ? 0.52 : 0.16)];
    const sh = Math.max(-0.5, Math.min(0.62, Math.atan2(F[0] - W[0], W[1] - F[1]) * 0.86 + (gal ? 0.18 * f : 0.05 * f)));
    set(b, WITH, W, sh);
    const E = ap(b, ELBOW), max = (L_FA + L_FC) * 0.998, d = Math.hypot(F[0] - E[0], F[1] - E[1]);
    if (d > max) F = [E[0] + (F[0] - E[0]) * max / d, E[1] + (F[1] - E[1]) * max / d];
    const N = ik(E, F, L_FA, L_FC, 1);
    set(b + 1, ELBOW, E, ang(E, N) - ang(ELBOW, KNEE)); const can = ang(N, F); set(b + 2, KNEE, N, can - ang(KNEE, FFET));
    const toe = still ? 0 : st ? mix(0.15, gal ? -0.7 : -0.3, smooth((q - 0.55) / 0.45)) + (gal ? 0.4 * Math.sin(Math.PI * Math.min(1, q * 1.4)) : 0) : mix(-0.7 * (gal || 0.5), 0.15, smooth((u - 0.4) / 0.55)) - 1.25 * f * (gal || 0.35);
    set(b + 3, FFET, [N[0] + Math.cos(can) * L_FC, N[1] + Math.sin(can) * L_FC], toe);
  }
  // the jockey: quiet over a moving horse. crouch 1 = the racing seat, 0 = sitting tall
  const cr = o.crouch == null ? 1 : o.crouch, push = o.push || 0, pu = gal * (0.25 + 0.75 * push) * S1(p, -0.2), pn = o.punch || 0;
  const by = bob * 0.45, w = ap(MID, [0.1, 1.5]), wx = w[0] - 0.1, dy = (w[1] - 1.5) * 0.5 + by;
  const P = (c, s) => [mix(s[0], c[0], cr) + wx, mix(s[1], c[1], cr) + dy];
  const hip = P([JR.hip[0] - 0.03 * pu, JR.hip[1] + 0.012 * pu], [0.02, 1.72]);
  const tors = mix(1.42, ang(JR.hip, JR.sh) - 0.05 * push + 0.05 * pu, cr);
  set(J, JR.hip, hip, tors - ang(JR.hip, JR.sh));
  const neck = ap(J, [JR.hd[0] - 0.08, JR.hd[1] - 0.08]);
  set(JHEAD, [JR.hd[0] - 0.08, JR.hd[1] - 0.08], neck, mix(-0.05, 0.04 * pu, cr));
  const ft = P(JR.foot, [0.24, 1.13]), kn = ik(hip, ft, L_JT, L_JS, 1);
  set(JTHIGH, JR.hip, hip, ang(hip, kn) - ang(JR.hip, JR.knee)); set(JSHIN, JR.knee, kn, ang(kn, ft) - ang(JR.knee, JR.foot));
  const shd = ap(J, JR.sh), rein = P([JR.hn[0] + 0.07 * pu + 0.05 * push, JR.hn[1] - 0.05 * push], [0.46, 1.70]);
  const arm = (up1, lo1, hand) => { const e = ik(shd, hand, L_JU, L_JF, -1); set(up1, JR.sh, shd, ang(shd, e) - ang(JR.sh, JR.el)); set(lo1, JR.el, e, ang(e, hand) - ang(JR.el, JR.hn)); return [e[0] + Math.cos(ang(e, hand)) * L_JF, e[1] + Math.sin(ang(e, hand)) * L_JF]; };
  arm(JUPL, JLOL, rein);
  // the right hand: on the rein, up with the stick in a drive, or punching the air past the wire
  const wh = o.whip || 0, hi = [shd[0] - 0.22, shd[1] + 0.2], pt = [shd[0] + 0.12, shd[1] + 0.46];
  let hr = [mix(rein[0], hi[0], wh), mix(rein[1], hi[1], wh)]; hr = [mix(hr[0], pt[0], pn), mix(hr[1], pt[1], pn)];
  const got = arm(JUPR, JLOR, hr);
  set(WHIP, JR.hn, got, mix(mix(-2.6, 0.7, wh), 0.2, pn));
  return B;
}
