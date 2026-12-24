// js/casino/downsWorld.js: the plant at Picky Downs as one static mesh, plus the shaders that light it.
//
// Every shape is built here in code: the dirt oval and its rails, the poles, the infield lake and tote board, the
// grandstand with a few thousand people in it, the barns, the trees, the gate. Nothing is loaded.
import { at, R, STRAIGHT, TURN, LAP, WIDTH, FINISH_S, postW, mix } from './downsTrack.js';
import { mulberry32 } from './racingLogic.js';
import { TOWEL } from './downs2d.js';

export const MAT = { plain: 0, dirt: 1, turf: 2, water: 3, glow: 4, sign: 5, tote: 6, leaf: 7, glass: 8, ink: 9, paint: 10 };
const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

// pos 3f, normal 3i8 + material u8, color 3u8 + 1, uv 2f = 28 bytes a vertex
export class Geo {
  constructor() { this.v = []; this.i = []; this.n = 0; }
  vert(p, n, c, m, u = 0, w = 0) { this.v.push([p[0], p[1], p[2], n[0], n[1], n[2], m, c[0], c[1], c[2], u, w]); return this.n++; }
  quad(a, b, c, d, col, m = 0, uv = null, nor = null) {   // a b c d counter-clockwise from the front
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n = nor || [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; n = n.map(x => x / l);
    const k = [a, b, c, d].map((p, j) => this.vert(p, n, col, m, uv ? uv[j][0] : 0, uv ? uv[j][1] : 0));
    this.i.push(k[0], k[1], k[2], k[0], k[2], k[3]);
  }
  // a box between two ground points along the track, or anywhere: center, half sizes, yaw as (dx, dz)
  box(c, h, col, m = 0, d = [1, 0]) {
    const f = [d[0] * h[0], 0, d[1] * h[0]], r = [-d[1] * h[2], 0, d[0] * h[2]], P = (a, b, e) => [c[0] + a * f[0] + e * r[0], c[1] + b * h[1], c[2] + a * f[2] + e * r[2]];
    const q = (a, b, e, g) => this.quad(a, b, e, g, col, m);
    q(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)); q(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1));
    q(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)); q(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1));
    q(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1));
  }
  tube(a, b, r0, r1, col, m = 0, seg = 6) {   // a cylinder or a cone between two points
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1; d.forEach((x, k) => { d[k] = x / l; });
    const s = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], X = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let e = X(d, s); const el = Math.hypot(...e); e = e.map(x => x / el); const f = X(d, e), base = this.n;
    for (let j = 0; j <= seg; j++) { const t = j / seg * 6.2832, n = [0, 1, 2].map(k => e[k] * Math.cos(t) + f[k] * Math.sin(t)); this.vert([0, 1, 2].map(k => a[k] + n[k] * r0), n, col, m); this.vert([0, 1, 2].map(k => b[k] + n[k] * r1), n, col, m); }
    for (let j = 0; j < seg; j++) { const k = base + j * 2; this.i.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  ball(c, r, col, m = 0, seg = 8, bump = 0, rng = null, uvs = false) {
    const base = this.n, V = Math.max(4, Math.round(seg * 0.65)), rr = [];
    for (let a = 0; a <= V; a++) for (let b = 0; b <= seg; b++) {
      const t = a / V * Math.PI, f = b / seg * 6.2832, n = [Math.sin(t) * Math.cos(f), Math.cos(t), Math.sin(t) * Math.sin(f)];
      let k = 1; if (bump) { k = b === seg ? rr[a * (seg + 1)] : 1 + (rng() - 0.5) * bump; rr.push(k); }
      this.vert([c[0] + n[0] * r[0] * k, c[1] + n[1] * r[1] * k, c[2] + n[2] * r[2] * k], n, col, m, uvs ? b / seg : 0, uvs ? a / V : 0);
    }
    for (let a = 0; a < V; a++) for (let b = 0; b < seg; b++) { const k = base + a * (seg + 1) + b; this.i.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1); }
  }
  done() {
    const buf = new ArrayBuffer(this.n * 28), f = new Float32Array(buf), b = new Int8Array(buf), u = new Uint8Array(buf);
    this.v.forEach((v, k) => { const o = k * 7, q = k * 28; f[o] = v[0]; f[o + 1] = v[1]; f[o + 2] = v[2]; b[q + 12] = v[3] * 127; b[q + 13] = v[4] * 127; b[q + 14] = v[5] * 127; u[q + 15] = v[6]; u[q + 16] = v[7]; u[q + 17] = v[8]; u[q + 18] = v[9]; u[q + 19] = 255; f[o + 5] = v[10]; f[o + 6] = v[11]; });
    const idx = new Uint32Array(this.i); this.v = null; this.i = null; return { buf, idx, count: idx.length };
  }
}

const P = (s, w, y = 0) => { const a = at(s, w); return [a[0], y, a[1]]; };
const WHITE = [208, 210, 206], CONC = [150, 150, 146], STEEL = [92, 98, 106], GREEN = [26, 74, 46];
export const STAND = { x0: -235, x1: 95, z0: 37, rows: 17, dz: 1.55, dy: 0.72, y0: 1.5 };
export const TOTE = { x: -30, z: -46, w: 34, h: 11, y: 3.2 };
// signs share one 1024 x 512 picture: [x, y, w, h] in it (downs3d.js paints them)
export const SIGN = { roof: [0, 0, 1024, 128], gate: [0, 128, 512, 64], bed: [0, 192, 1024, 128], rail: [512, 128, 512, 64], ad: [0, 320, 1024, 96] };
const uvOf = ([x, y, w, h]) => [[x / 1024, (y + h) / 512], [(x + w) / 1024, (y + h) / 512], [(x + w) / 1024, y / 512], [x / 1024, y / 512]];

export function buildWorld({ xmas = false } = {}) {
  const g = new Geo(), r = mulberry32(90210);
  // stations around the oval: fine on the turns, coarse on the straights
  const st = []; for (let s = 0; s < LAP; ) { st.push(s); const turn = (s >= STRAIGHT && s < STRAIGHT + TURN) || s >= 2 * STRAIGHT + TURN; s += turn ? R * Math.PI / 40 : STRAIGHT / 24; }
  st.push(LAP);
  const strip = (w0, w1, y0, y1, col, m, s0 = 0, s1 = LAP) => {
    for (let k = 0; k < st.length - 1; k++) {
      const a = Math.max(st[k], s0), b = Math.min(st[k + 1], s1); if (b <= a) continue;
      const e = b >= LAP ? b - 1e-6 : b;
      g.quad(P(a, w0, y0), P(e, w0, y0), P(e, w1, y1), P(a, w1, y1), col, m, [[a, w0], [e, w0], [e, w1], [a, w1]], y0 === y1 ? [0, 1, 0] : null);
    }
  };
  // ground
  g.quad([-1600, -0.12, 1300], [1500, -0.12, 1300], [1500, -0.12, -1500], [-1600, -0.12, -1500], [66, 92, 48], MAT.turf, [[-1600, 1300], [1500, 1300], [1500, -1500], [-1600, -1500]], [0, 1, 0]);
  for (let k = 0; k < st.length - 1; k++) {   // the infield, in to the long axis
    const a = P(st[k], -0.4), b = P(Math.min(st[k + 1], LAP - 1e-6), -0.4), cx = p => [Math.max(-330, Math.min(138, p[0])), 0, -R], c = cx(b), d = cx(a);
    g.quad(a, b, c, d, [70, 100, 54], MAT.turf, [[a[0], a[2]], [b[0], b[2]], [c[0], c[2]], [d[0], d[2]]], [0, 1, 0]);
  }
  strip(-24, -7, 0.015, 0.015, [88, 124, 62], MAT.turf);          // the turf course inside the main track
  strip(-0.4, WIDTH + 0.4, 0.02, 0.02, [146, 110, 78], MAT.dirt);
  strip(WIDTH + 0.4, WIDTH + 3, 0.02, 0.02, [72, 100, 54], MAT.turf);
  // rails
  const rail = (w, step, lean = 0) => {   // a rounded cover, on posts that lean away from the horses so nobody hits one
    const C = [[-0.13, 1.04, -1, -.2], [-0.115, 1.12, -.8, .6], [0, 1.165, 0, 1], [0.115, 1.12, .8, .6], [0.13, 1.04, 1, -.2]];
    for (let k = 0; k < st.length - 1; k++) {
      const e = st[k + 1] >= LAP ? st[k + 1] - 1e-6 : st[k + 1], A = at(st[k], w), B = at(e, w);
      for (let j = 0; j < 4; j++) { const [p, q] = [C[j], C[j + 1]], N = (o, c) => [-o[3] * c[2], c[3], o[2] * c[2]], v = [[st[k], A, p], [e, B, p], [e, B, q], [st[k], A, q]].map(([S, o, c]) => g.vert(P(S, w + c[0], c[1]), N(o, c), WHITE, 0)); g.i.push(v[0], v[1], v[2], v[0], v[2], v[3]); }
    }
    for (let S = 0; S < LAP - 1; S += step) g.tube(P(S, w + lean, 0), P(S, w, 1.08), 0.05, 0.04, WHITE, 0, 5);
  };
  const cast0 = g.i.length;   // from here to the wire: what stands close enough to the horses to throw a shadow on them
  rail(-0.4, 2.8, -0.42); rail(WIDTH + 0.4, 3.6, 0.42); rail(-24, 8, -0.3);
  // furlong poles: red quarters, green eighths, black sixteenths
  for (let k = 1; k <= 12; k++) {
    const p = P(FINISH_S - k * 100, -1.1), col = k % 4 === 0 ? [196, 40, 36] : k % 2 === 0 ? [36, 120, 62] : [24, 24, 26];
    for (let j = 0; j < 6; j++) g.tube([p[0], j * 0.6, p[2]], [p[0], j * 0.6 + 0.6, p[2]], 0.12, 0.12, j % 2 ? WHITE : col, 0, 8);
    g.ball([p[0], 3.75, p[2]], [0.2, 0.2, 0.2], [214, 168, 70], 0, 8);
  }
  // the wire: a checkered line on the dirt, two posts, the cable over the track
  g.quad(P(FINISH_S, 0, 0.032), P(FINISH_S + 0.5, 0, 0.032), P(FINISH_S + 0.5, WIDTH, 0.032), P(FINISH_S, WIDTH, 0.032), [236, 236, 232], MAT.paint, null, [0, 1, 0]);
  for (const w of [-26, WIDTH + 1.6]) {
    const p = P(FINISH_S, w);
    for (let j = 0; j < 8; j++) g.tube([p[0], j, p[2]], [p[0], j + 1, p[2]], 0.17, 0.17, j % 2 ? [204, 36, 36] : WHITE, 0, 10);
    g.ball([p[0], 8.4, p[2]], [0.45, 0.45, 0.45], [214, 168, 70], 0, 12);
    if (xmas) { for (let j = 0; j < 14; j++) { const f = j / 14 * 6.2832; g.ball([p[0] + Math.cos(f) * 0.85, 5.2 + Math.sin(f) * 0.85, p[2] + (w < 0 ? -0.2 : -0.25)], [0.3, 0.3, 0.2], j % 4 === 1 ? [186, 28, 36] : [28, 92, 48], MAT.leaf, 6); } }
  }
  { const a = P(FINISH_S, -26, 7.9), b = P(FINISH_S, WIDTH + 1.6, 7.9); g.tube(a, b, 0.035, 0.035, [40, 40, 44]); for (let k = 1; k < 24; k++) { const u = k / 24, c = [mix(a[0], b[0], u), 7.6, mix(a[2], b[2], u)]; g.quad([c[0], 7.2, c[2] - 0.5], [c[0], 7.2, c[2] + 0.5], [c[0], 7.9, c[2] + 0.5], [c[0], 7.9, c[2] - 0.5], k % 2 ? [204, 36, 36] : WHITE, MAT.plain); g.quad([c[0], 7.2, c[2] + 0.5], [c[0], 7.2, c[2] - 0.5], [c[0], 7.9, c[2] - 0.5], [c[0], 7.9, c[2] + 0.5], k % 2 ? [204, 36, 36] : WHITE, MAT.plain); } }
  const cast1 = g.i.length;
  // ---- the grandstand side
  g.quad([-300, 0.03, 36.6], [150, 0.03, 36.6], [150, 0.03, WIDTH + 3], [-300, 0.03, WIDTH + 3], [132, 130, 126], MAT.plain, null, [0, 1, 0]);   // the apron
  const S = STAND, SW = S.x1 - S.x0, xc = (S.x0 + S.x1) / 2;
  for (let k = 0; k < S.rows; k++) {
    const z = S.z0 + k * S.dz, y = S.y0 + k * S.dy, c = k % 2 ? [112, 118, 128] : [98, 104, 116];
    g.quad([S.x0, y - S.dy, z], [S.x0, y, z], [S.x1, y, z], [S.x1, y - S.dy, z], [84, 90, 100], 0, null, [0, 0, -1]);
    g.quad([S.x0, y, z + S.dz], [S.x1, y, z + S.dz], [S.x1, y, z], [S.x0, y, z], c, 0, null, [0, 1, 0]);
  }
  const zb = S.z0 + S.rows * S.dz, yb = S.y0 + S.rows * S.dy;
  g.quad([S.x0, 0, S.z0], [S.x0, S.y0, S.z0], [S.x1, S.y0, S.z0], [S.x1, 0, S.z0], [120, 34, 34], 0, null, [0, 0, -1]);
  g.quad([S.x1 - 4, 0.25, S.z0 - 0.05], [S.x0 + 4, 0.25, S.z0 - 0.05], [S.x0 + 4, 1.35, S.z0 - 0.05], [S.x1 - 4, 1.35, S.z0 - 0.05], WHITE, MAT.sign, uvOf(SIGN.ad), [0, 0, -1]);
  g.box([xc, yb + 5.4, zb + 5], [SW / 2, 5.4, 5], [206, 200, 186], MAT.plain);                       // the clubhouse
  for (let k = 0; k < 2; k++) { const y0 = yb + 1.2 + k * 4.6; g.quad([S.x1 - 1, y0, zb - 0.05], [S.x0 + 1, y0, zb - 0.05], [S.x0 + 1, y0 + 3.2, zb - 0.05], [S.x1 - 1, y0 + 3.2, zb - 0.05], [90, 120, 140], MAT.glass, [[SW / 4, 0], [0, 0], [0, 1], [SW / 4, 1]], [0, 0, -1]); }
  const yr = yb + 11.4, zr = S.z0 - 1;
  g.box([xc, yr + 0.5, (zr + zb + 10) / 2], [SW / 2 + 3, 0.5, (zb + 10 - zr) / 2 + 1], [222, 222, 218], MAT.plain);       // the roof
  g.quad([S.x0 - 3, yr - 0.02, zr - 1], [S.x1 + 3, yr - 0.02, zr - 1], [S.x1 + 3, yr - 0.02, zb + 10], [S.x0 - 3, yr - 0.02, zb + 10], [176, 178, 178], MAT.plain, null, [0, -1, 0]);
  for (let x = S.x0 + 4; x < S.x1; x += 8) { g.box([x, yr - 0.45, (zr + zb) / 2 + 4], [0.16, 0.42, (zb - zr) / 2 + 4], [150, 154, 156]); if (((x - S.x0) / 8 | 0) % 2) for (const z of [zr + 5, zr + 14, zr + 23]) g.quad([x + 3, yr - 0.5, z], [x + 5, yr - 0.5, z], [x + 5, yr - 0.5, z + 0.3], [x + 3, yr - 0.5, z + 0.3], [250, 246, 228], MAT.glow, null, [0, -1, 0]); }
  for (let x = S.x0 + 10; x < S.x1; x += 32) { g.tube([x, 0, S.z0 + 8], [x, yr, S.z0 + 8], 0.32, 0.32, [200, 200, 196], 0, 8); }
  g.quad([xc + 46, yr + 1.2, zr], [xc - 46, yr + 1.2, zr], [xc - 46, yr + 10, zr], [xc + 46, yr + 10, zr], WHITE, MAT.sign, uvOf(SIGN.roof), [0, 0, -1]);
  g.box([xc, yr + 5.6, zr + 0.6], [46.6, 5, 0.5], [18, 20, 24]);
  g.ball([xc, yr + 17.5, zr + 5], [11, 6.8, 6.8], [128, 66, 34], MAT.plain, 26, 0, null, true);                 // the football on the roof
  for (let k = -3; k <= 3; k++) g.box([xc + k * 1.3, yr + 17.5 + 6.6 * Math.sqrt(1 - (k * 1.3 / 11) ** 2) * 0.72, zr + 5 - 6.7 * Math.sqrt(1 - (k * 1.3 / 11) ** 2) * 0.72], [0.18, 0.8, 0.8], WHITE);
  g.box([xc, yr + 17.5 + 4.75, zr + 5 - 4.75], [5, 0.2, 0.2], WHITE);
  for (let x = S.x0; x <= S.x1; x += 41) { g.tube([x, yr + 1, zr + 2], [x, yr + 11, zr + 2], 0.25, 0.2, STEEL); g.box([x, yr + 12.4, zr + 2], [3.2, 1.6, 0.4], [250, 246, 228], MAT.glow); }
  const bulbs = xmas ? [[230, 40, 40], [40, 190, 80], [250, 200, 60], [60, 130, 240]] : null;
  if (bulbs) for (let x = S.x0 - 2, k = 0; x <= S.x1 + 2; x += 1.9, k++) g.ball([x, yr - 0.55 - 0.45 * Math.abs(Math.sin(k * 0.52)), zr - 1.1], [0.27, 0.33, 0.27], bulbs[k % 4], MAT.glow, 5);
  for (let x = S.x0; x < S.x1; x += 16) { const c = hex(TOWEL[Math.abs(Math.round(x / 16)) % 5]); g.tube([x, yr + 1, zb + 9], [x, yr + 6, zb + 9], 0.09, 0.07, STEEL); g.quad([x, yr + 4.2, zb + 9], [x + 3.4, yr + 4.0, zb + 9.4], [x + 3.4, yr + 5.6, zb + 9.4], [x, yr + 5.9, zb + 9], c, MAT.plain); g.quad([x + 3.4, yr + 4.0, zb + 9.4], [x, yr + 4.2, zb + 9], [x, yr + 5.9, zb + 9], [x + 3.4, yr + 5.6, zb + 9.4], c, MAT.plain); }
  // ---- infield: the lake, the tote board, the flower bed, hedges
  const lx = -190, lz = -R - 4; for (let k = 0; k < 40; k++) { const a = k / 40 * 6.2832, b = (k + 1) / 40 * 6.2832, q = f => [lx + Math.cos(f) * 78 * (1 + 0.1 * Math.sin(3 * f)), 0.05, lz + Math.sin(f) * 30 * (1 + 0.14 * Math.cos(2 * f))]; g.quad([lx, 0.05, lz], q(b), q(a), [lx, 0.05, lz], [40, 74, 98], MAT.water, [[lx, lz], [q(b)[0], q(b)[2]], [q(a)[0], q(a)[2]], [lx, lz]], [0, 1, 0]); }
  const T = TOTE; g.box([T.x, T.y + T.h / 2, T.z - 0.8], [T.w / 2 + 0.7, T.h / 2 + 0.7, 0.75], [24, 26, 30]);
  g.quad([T.x - T.w / 2, T.y, T.z], [T.x + T.w / 2, T.y, T.z], [T.x + T.w / 2, T.y + T.h, T.z], [T.x - T.w / 2, T.y + T.h, T.z], WHITE, MAT.tote, [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]);
  for (const s of [-0.7, 0, 0.7]) g.box([T.x + s * T.w / 2, 1.5, T.z - 0.9], [0.4, 1.8, 0.4], STEEL);
  g.box([T.x, 0.5, T.z + 3], [T.w / 2 + 3, 0.6, 0.9], [30, 82, 40], MAT.leaf);
  for (let k = 0; k < 90; k++) g.ball([T.x - T.w / 2 - 2 + r() * (T.w + 4), 0.45 + r() * 0.2, T.z + 5 + r() * 2.2], [0.35, 0.3, 0.35], [[204, 44, 60], [240, 190, 60], [236, 236, 236], [170, 70, 170]][k % 4], MAT.leaf, 5);
  g.quad([-150, 0.5, -34], [-82, 0.5, -34], [-82, 3.6, -40.5], [-150, 3.6, -40.5], WHITE, MAT.sign, uvOf(SIGN.bed));
  // the barns past the backstretch
  for (let k = 0; k < 7; k++) { const x = -300 + k * 62, z = -2 * R - WIDTH - 13; g.box([x, 2, z - 5], [22, 2, 5], [84, 56, 49]); g.quad([x - 23, 4, z + 0.6], [x + 23, 4, z + 0.6], [x + 23, 7, z - 5], [x - 23, 7, z - 5], [86, 90, 96]); g.quad([x + 23, 4, z - 10.6], [x - 23, 4, z - 10.6], [x - 23, 7, z - 5], [x + 23, 7, z - 5], [86, 90, 96]); 
    const q = (x0, x1, y0, y1, d, c, m = 0) => g.quad([x0, y0, z + d], [x1, y0, z + d], [x1, y1, z + d], [x0, y1, z + d], c, m, null, [0, 0, 1]), TR = [214, 210, 200];
    q(x - 23, x + 23, 3.72, 4.02, 0.62, TR); for (const e of [-21.9, 21.7]) q(x + e, x + e + 0.25, 0, 3.8, 0.04, TR);   // the white trim
    for (let j = -5; j <= 5; j++) { const c = x + j * 3.8, shut = r() < .35; q(c - 1.05, c + 1.05, 0, 2.62, 0.04, TR); q(c - 0.9, c + 0.9, 0.05, 2.5, 0.06, shut ? [84, 44, 38] : [22, 18, 17]); if (!shut) { q(c - 0.9, c + 0.9, 0.05, 1.25, 0.08, [84, 44, 38]); if (r() < .4) q(c - 0.34, c + 0.34, 1.0, 1.95, 0.09, [[74, 40, 24], [30, 22, 20], [96, 56, 32]][(r() * 3) | 0], MAT.plain); } q(c + 1.25, c + 1.62, 0.7, 1.2, 0.09, [[176, 172, 164], [36, 74, 120], [140, 30, 34]][(r() * 3) | 0]); }
  }
  return { ...g.done(), at: cast0, near: cast1 - cast0 };
}

// the starting gate, in its own frame: x forward (the stalls end at 0), z = w
export function buildGate() {
  const g = new Geo(), w0 = postW(0) - 0.66, D = 1.32;
  const PAINT = [186, 189, 186], PAD = [30, 58, 44], z1_ = w0 + 6 * D;
  for (let k = 0; k <= 6; k++) {
    const z = w0 + k * D; g.box([-1.6, 1.12, z], [1.5, 0.30, 0.09], PAD); g.box([-1.6, 0.55, z], [1.55, 0.035, 0.035], PAINT); g.box([-1.6, 1.72, z], [1.55, 0.04, 0.04], PAINT);
    for (const x of [-3.15, -1.6, -0.05]) g.box([x, 1.35, z], [0.05, 1.35, 0.05], PAINT);
    g.box([-1.6, 2.72, z], [1.6, 0.05, 0.05], PAINT);
  }
  for (const x of [-0.05, -3.1]) { for (const y of [2.68, 3.02]) g.box([x, y, w0 + 3 * D], [0.05, 0.045, 3 * D + 0.1], PAINT); for (let k = 0; k < 12; k++) { const a = w0 + k * D / 2; g.tube([x, k % 2 ? 3.02 : 2.68, a], [x, k % 2 ? 2.68 : 3.02, a + D / 2], 0.025, 0.025, PAINT, 0, 4); } }
  for (const x of [-0.2, -3.0]) for (const z of [w0 - 0.3, z1_ + 0.3]) g.tube([x, 0.34, z - 0.12], [x, 0.34, z + 0.12], 0.34, 0.34, [24, 24, 26], 0, 12);
  for (let k = 0; k < 6; k++) { const z = w0 + (k + 0.5) * D, c = hex(TOWEL[k]); g.box([0.0, 3.2, z], [0.1, 0.26, 0.3], c); g.quad([0.11, 2.98, z + 0.22], [0.11, 2.98, z - 0.22], [0.11, 3.42, z - 0.22], [0.11, 3.42, z + 0.22], [255, 255, 255], MAT.ink, [[k / 6, 1], [(k + 1) / 6, 1], [(k + 1) / 6, 0], [k / 6, 0]], [1, 0, 0]); }
  const a = -0.2, b = -2.9, z1 = w0 - 0.12; g.quad([a, 2.95, z1], [b, 2.95, z1], [b, 3.55, z1], [a, 3.55, z1], WHITE, MAT.sign, uvOf(SIGN.gate), [0, 0, -1]);
  // the tractor on the outside
  const zt = w0 + 6 * D + 1.2; g.box([-1.4, 0.95, zt], [1.3, 0.45, 0.5], [40, 120, 62]); g.box([-2.1, 1.75, zt], [0.55, 0.5, 0.45], [30, 34, 38], MAT.glass);
  for (const [x, rr] of [[-2.2, 0.7], [-0.5, 0.42]]) for (const s of [-1, 1]) g.tube([x, rr, zt + s * 0.5], [x, rr, zt + s * 0.72], rr, rr, [22, 22, 24], 0, 14);
  return g.done();
}
export function buildDoor() { const g = new Geo(); for (const y of [0.55, 0.85, 1.6]) g.box([0, y, 0.3], [0.022, 0.03, 0.3], [214, 216, 212]); g.box([0, 1.2, 0.3], [0.035, 0.26, 0.28], [34, 62, 48]); for (const z of [0.03, 0.57]) g.box([0, 1.05, z], [0.025, 0.62, 0.025], [214, 216, 212]); return g.done(); }

// the crowd: [x, y, z, r, g, b, seed, size] each
// Real crowds are mostly dark and washed-out: jackets, denim, white shirts, and here and there one loud color.
const WEAR = [[34, 36, 42], [34, 36, 42], [48, 50, 56], [26, 34, 56], [26, 34, 56], [58, 72, 96], [72, 88, 112], [92, 94, 96], [128, 128, 126], [176, 176, 172], [198, 196, 190], [198, 196, 190], [120, 104, 84], [86, 70, 56], [70, 78, 58], [66, 34, 38]];
const LOUD = [[164, 34, 36], [30, 74, 150], [206, 160, 46], [36, 104, 66], [98, 54, 120], [196, 96, 40]];
export function buildCrowd(n = 1) {
  const r = mulberry32(77), out = [], S = STAND;
  const put = (x, y, z, sit) => { const c = r() < .13 ? LOUD[(r() * LOUD.length) | 0] : WEAR[(r() * WEAR.length) | 0], k = 0.8 + r() * 0.35; out.push(x, y, z, c[0] * k / 255, c[1] * k / 255, c[2] * k / 255, r(), (0.88 + r() * 0.16) * (sit ? -1 : 1)); };
  // people come in twos and threes with a gap; the top rows fill last
  for (let k = 0; k < S.rows; k++) { let gap = 0, run = 0; for (let x = S.x0 + 1; x < S.x1 - 1; x += 0.56 / n) { if (((x - S.x0) % 27.5) < 1.5) continue; if (run <= 0) { gap = r() < .13 + k * .011 ? 1 + ((r() * 3) | 0) : 0; run = 2 + ((r() * 6) | 0); } if (gap > 0) { gap--; if (!gap) run = 3 + ((r() * 6) | 0); continue; } run--; put(x + (r() - 0.5) * 0.2, S.y0 + k * S.dy, S.z0 + k * S.dz + 0.62 + r() * .2, r() < .72); } }
  for (const [s, w] of [[-3.6, -1.7], [-1.2, -1.5], [-3.4, 9.6], [-0.9, 9.9], [-5.2, 3.4], [-5.6, 6.2]]) { const p = P(s, w); put(p[0], 0, p[2], false); }   // the gate crew
  for (let j = 0; j < 4; j++) for (let x = -290; x < 145; x += 0.72 / n) if (r() < (0.72 - j * 0.12) * (.55 + .45 * Math.sin(x * .23 + j) * Math.sin(x * .071)) + (Math.abs(x + 0) < 0 ? 0 : .12)) put(x + r() * 0.4, 0.03, WIDTH + 3.6 + j * 1.1 + r() * 0.5, false);
  return new Float32Array(out);
}

// the trees: photographed-looking cards rendered from real tree models (img/downs/trees.webp, 4 x 2), always turned to the
// camera. [x, y, z, height, kind, flip, shade, 0] each. Thick woods where the cameras look past the track, so nothing is bare.
export const TREES = [[.52, 13], [1.25, 12], [.94, 9], [.35, 19], [.56, 11], [.37, 18], [.77, 2.6], [1.23, 7]];   // width / height, usual height
export function buildTrees() {
  const r = mulberry32(4711), out = [], put = (x, z, k, m = 1) => { out.push(x, 0, z, TREES[k][1] * m * (.78 + r() * .5), k, r() < .5 ? 1 : 0, .72 + r() * .5, 0); };
  const leaf = () => [0, 0, 2, 0, 7, 1][(r() * 6) | 0], pine = () => [3, 4, 5, 3][(r() * 4) | 0], any = m => (r() < m ? pine() : leaf());
  const row = (s0, s1, step, w, spread, mix_, size = 1) => { for (let s = s0; s < s1; s += step * (.6 + r() * .8)) { const p = P(s, w + r() * spread); put(p[0] + (r() - .5) * 3, p[2], any(mix_), size); } };
  // behind the barns, round the far turn (where the long lens looks) and round the clubhouse turn
  row(-70, STRAIGHT + 20, 5.5, WIDTH + 44, 14, .35); row(-70, STRAIGHT + 20, 5, WIDTH + 64, 26, .5, 1.15);
  row(STRAIGHT + 10, STRAIGHT + TURN - 30, 4.2, WIDTH + 24, 10, .25); row(STRAIGHT, STRAIGHT + TURN - 20, 4, WIDTH + 38, 22, .4, 1.1); row(STRAIGHT, STRAIGHT + TURN, 5, WIDTH + 70, 60, .5, 1.25);
  row(STRAIGHT + 10, STRAIGHT + TURN - 30, 2.2, WIDTH + 19, 5, 0, .5); for (let s = -70; s < LAP - 20; s += 2.1) { if (s > 2 * STRAIGHT + TURN - 480 && s < 2 * STRAIGHT + TURN + 24) continue; const p = P(s, WIDTH + (s < STRAIGHT ? 42 : 21) + r() * 4); put(p[0], p[2], 6, 1.5 + r() * .8); }   // the scrub that fills in under the trees
  row(STRAIGHT + TURN - 45, STRAIGHT + TURN + 84, 3.6, WIDTH + 27, 8, .3); row(STRAIGHT + TURN - 45, STRAIGHT + TURN + 84, 3.6, WIDTH + 42, 26, .45, 1.15); row(STRAIGHT + TURN - 40, STRAIGHT + TURN + 88, 2.2, WIDTH + 23, 4, 0, .5);   // up to the end of the stand
  row(2 * STRAIGHT + TURN + 24, LAP - 20, 5.5, WIDTH + 28, 16, .35); row(2 * STRAIGHT + TURN + 24, LAP - 10, 5, WIDTH + 52, 40, .5, 1.2);
  for (let s = 10; s < LAP; s += 3.1) if ((s < STRAIGHT + TURN - 60 || s > 2 * STRAIGHT + TURN + 60) && r() < .55) { const p = P(s, WIDTH + 9 + r() * 5); put(p[0], p[2], 6, .5 + r() * .5); }   // brush along the outside fence
  for (const [x, z] of [[-300, -95], [-292, -88], [-285, -160], [-60, -172], [-52, -165], [-40, -92], [30, -140], [38, -146], [70, -99], [100, -165], [110, -110], [-110, -84], [-95, -178], [-250, -190], [-150, -196], [-20, -196], [66, -190], [120, -140]]) { put(x, z, z < -130 ? 6 : leaf(), .8); put(x + 3, z + 2, 6, .8); }   // low ones where the roof camera looks across
  return new Float32Array(out);
}

// ------------------------------------------------------------------ shaders
// Light in real proportions (sun about 4 times the sky at noon), shade that takes the sky's blue, warm light coming back
// up off the dirt, the sun's shadow map for everything near the pack and closed-form shade for what never moves (the
// roof, both rails), air that ends in the sky's own color, and the curve a TV camera draws. Alpha = how far away
// (downsLens.js), 0 on a horse. The why and the numbers: docs/race-realism.md.
const LIGHT = `
uniform vec3 uSun,uSunC,uAmbT,uAmbH,uAmbB,uFog,uGlowC,uEye; uniform float uFogD,uSnow,uNight,uTime,uExp,uSoft; uniform highp sampler2DShadow uShMap; uniform mat4 uLVP;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float lane(vec2 p){ return length(vec2(max(abs(p.x+96.)-234.,0.),p.y+128.))-128.; }
float packVis(vec3 p,vec3 n){ vec3 s=(uLVP*vec4(p+n*.035,1.)).xyz*.5+.5; vec2 e=abs(s.xy-.5); if(max(e.x,e.y)>.495||s.z>1.) return 1.;
 float a=6.2832*ign(gl_FragCoord.xy),v=0.; for(int i=0;i<4;i++){ float f=float(i); v+=texture(uShMap,vec3(s.xy+sqrt((f+.5)/4.)*vec2(cos(a+f*2.4),sin(a+f*2.4))*uSoft,s.z-.0007)); } return mix(v*.25,1.,smoothstep(.44,.495,max(e.x,e.y))); }
float bar(float x,float h,float s){ return 1.-smoothstep(h-s,h+s,abs(x)); }
float fixedVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); vec2 r=p.xz+d*(25.6-p.y); float v=1.; if(p.y<25.) v=1.-smoothstep(-.3,.3,r.y-35.)*(1.-smoothstep(73.6,74.4,r.y))*step(abs(r.x+70.),168.); return v; }
float railVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); float w=lane(p.xz+d*(1.07-p.y)),a=max(fwidth(w),.02); return (1.-bar(w+.4,.13,a)*.9)*(1.-bar(w-22.4,.13,a)*.9)*(1.-bar(w+24.,.13,a)*.9); }
vec3 amb(vec3 n){ return n.y>0.?mix(uAmbH,uAmbT,n.y):mix(uAmbH,uAmbB,-n.y); }
vec3 air(vec3 c,vec3 p){ vec3 v=p-uEye; float d=length(v); v/=d; vec3 e=exp(-d*uFogD*vec3(.85,1.,1.25)); return c*e+(uFog+uGlowC*pow(max(dot(v,uSun),0.),8.))*(1.-e); }
vec3 tv(vec3 c){ c*=uExp; vec3 v=pow(max(c,0.),vec3(.545)),k=vec3(.80); return mix(v,k+.23*(1.-exp(-(v-k)/.23)),step(k,v)); }
vec3 finish(vec3 c,vec3 p){ return tv(air(c,p)); }
float far(){ return 1./(1.+20.*gl_FragCoord.w); }`;
const VLIGHT = `uniform vec3 uSun,uEye; uniform float uTime; float fixedVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); vec2 r=p.xz+d*(25.6-p.y); float v=1.; if(p.y<25.) v=1.-smoothstep(-.3,.3,r.y-35.)*(1.-smoothstep(73.6,74.4,r.y))*step(abs(r.x+70.),168.); return v; }`;
// a bone is half an angle and half a slide (downsHorse.js): summed by weight they bend a joint without pinching it
const BONE = `uniform vec4 uB[40]; vec2 turn(vec2 r,vec2 p){ return vec2(r.x*p.x-r.y*p.y,r.y*p.x+r.x*p.y); }
vec4 bend(uvec4 b,vec4 w){ vec4 s=uB[b.x]*w.x+uB[b.y]*w.y+uB[b.z]*w.z+uB[b.w]*w.w; float k=1./dot(s.xy,s.xy); return vec4(s.x*s.x-s.y*s.y,2.*s.x*s.y,2.*turn(s.xy,s.zw))*k; }`;
// a horse's coat: two soft highlights stretched across the lie of the hair (Scheuermann), the sky on the topline
const COAT = `vec2 turn(vec2 r,vec2 p){ return vec2(r.x*p.x-r.y*p.y,r.y*p.x+r.x*p.y); }
float lobe(vec3 n,vec3 T,vec3 H,float al,float ac){ vec3 B=normalize(cross(n,T)); T=cross(B,n); float nh=max(dot(n,H),.05),a=dot(T,H)/al,b=dot(B,H)/ac; return exp(-(a*a+b*b)/(nh*nh)); }
vec3 coat(vec3 b,vec3 n,vec3 V,vec3 T,float vis,float ao,float hair,float wet,float dry,float k){ T=normalize(T-n*dot(T,n)); vec3 H=normalize(uSun+V); float nl=dot(n,uSun),dif=max(nl*.86+.14,0.)*mix(vis,1.,.04);
 float r1=lobe(n,normalize(T+n*(.10+.25*hair)),H,mix(.30,.18,wet),mix(.62,.42,wet)),r2=lobe(n,normalize(T-n*(.12-.30*hair)),H,.46,.90);
 vec3 c=b*(amb(n)*ao+uSunC*dif*mix(1.,ao,.35)); c+=uSunC*vis*max(nl,0.)*dry*ao*k*(vec3(mix(.040,.13,wet))*r1+b*.50*r2);
 float g=pow(1.-max(dot(n,V),0.),4.); return c+amb(reflect(-V,n))*ao*dry*(.022+.24*g*smoothstep(-.55,.15,n.y))*(1.+1.2*wet); }`;
export const SH = {
  world: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aM; layout(location=3) in vec3 aC; layout(location=4) in vec2 aU;
uniform mat4 uVP,uModel; out vec3 vP,vN,vC; out vec2 vU; flat out int vM;
void main(){ vec4 p=uModel*vec4(aP,1.); vP=p.xyz; vN=mat3(uModel)*aN; vC=pow(aC,vec3(2.2)); vU=aU; vM=int(aM+.5); gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vN,vC; in vec2 vU; flat in int vM; out vec4 o; uniform sampler2D uNoise,uSign,uTote,uInk,uDirt,uGrass; ${LIGHT}
void main(){ vec3 n=normalize(vN), b=vC; vec3 V=normalize(uEye-vP); float ao=1.,vis=1.,spec=0.; vec4 out4;
 if(vM==1){ float w=vU.y,s=vU.x,dist=length(vP-uEye); vec2 q=vec2(s,w); vec4 g=texture(uNoise,q*vec2(.011,.05)), g2=texture(uNoise,q*vec2(.07,.19));
   vec4 t=texture(uDirt,q*.46), t2=texture(uDirt,vec2(q.y,-q.x)*.137+.3);
   float path=smoothstep(.3,2.,w)*(1.-smoothstep(8.5,13.,w)), hw=fwidth(w), H=w*84.+g2.g*5., fs=1.-smoothstep(.03,.11,fwidth(s)), harrow=(sin(H)*.6+sin(H*.5+1.)*.4)*(1.-smoothstep(.006,.024,hw))*fs*(1.-.65*path);   // tine marks, broken up where they run
   float lum=(t.r-.5)*1.05+(t2.r-.5)*.6; float damp=smoothstep(.42,.72,g.r*.55+g2.r*.45); vec3 dry=vec3(.270,.196,.128),wet=vec3(.120,.080,.049);
   b=mix(dry,wet,clamp(damp*.62+path*.26,0.,1.)); b*=1.+lum*1.15+harrow*.10; b*=1.+.07*sin(w*1.85+g.r*2.)+(.075*sin(w*13.1+g2.g*3.)+.05*sin(w*29.+g2.b*4.)*(1.-smoothstep(.02,.07,hw)))*(1.-smoothstep(.05,.16,hw))*(1.-.6*path); float edge=smoothstep(.55,.95,w+(g2.b-.5)*.9); b=mix(vec3(.34,.265,.185)*(.8+lum*.5),b,edge); b*=.90+.2*g.g;
   vec3 pr=vec3(0.); float pf=1.-smoothstep(.02,.07,length(fwidth(q))); if(pf>0.) for(int k=0;k<2;k++){ float z=k==0?1.45:2.15; vec2 c=(k==0?mat2(.86,.51,-.51,.86):mat2(.57,-.82,.82,.57))*q*z+float(k)*7.3+(g2.xy-.5)*1.1,i=floor(c),f=fract(c); float h1=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5),h2=fract(h1*57.3),h3=fract(h1*191.7); float sz=.75+.5*fract(h1*331.); vec2 d=(f-vec2(.25+.5*h1,.25+.5*h2))/z; d=(k==0?mat2(.86,-.51,.51,.86):mat2(.57,.82,-.82,.57))*d/vec2(.078,.060)/sz; d.x+=(h2-.5)*d.y*.8; float e=dot(d,d)+(t.r-.5)*.9,on=step(h3,.16+.50*path)*pf*smoothstep(.6,1.4,w)*(.45+.55*h2); float dent=(1.-smoothstep(.25,1.,e))*on,lip=smoothstep(.7,1.05,e)*(1.-smoothstep(1.05,2.1,e))*on; pr+=vec3(-d*dent*.55+d*lip*.18,dent); b*=1.-.38*dent*(1.-.35*step(.2,d.x))+.07*lip; }
   n=normalize(vec3((t.g-.5)*1.5+(t2.b-.5)*.8,1.,(t.b-.5)*1.5+(t2.g-.5)*.8+cos(H)*.30*fs*(1.-smoothstep(.006,.022,hw))*(1.-.65*path))+vec3(pr.x,0.,pr.y));
   // the normal above is in track space (s,w): turn it to the world
   vec2 e=normalize(vec2(max(abs(vP.x+96.)-234.,0.)*sign(vP.x+96.),vP.z+128.)); vec2 f=vec2(e.y,-e.x); n=vec3(f.x*n.x+e.x*n.z,n.y,f.y*n.x+e.y*n.z);
   ao=mix(1.,.55+.9*t.a,.6); b=mix(b,vec3(.72,.75,.80),uSnow*.55*smoothstep(.50,.78,g2.g*.6+t2.r*.4)*(1.-path*.7)); vis=railVis(vP); }
 else if(vM==2){ vec2 q=vP.xz; vec4 t=texture(uGrass,q*.55), t2=texture(uGrass,q.yx*.13+.2), g=texture(uNoise,q*.006), g2=texture(uNoise,q*.06); float ln=lane(q), crs=step(-24.2,ln)*step(ln,-6.8), mow=mix(.5,smoothstep(.44,.56,abs(fract(ln/4.8+.012*g2.r)-.5)*2.),crs);
   float l=(t.r-.5)*.9+(t2.r-.5)*.8; vec3 lo=vec3(.030,.052,.014),hi=vec3(.115,.150,.046); b=mix(lo,hi,clamp(.42+l+.20*(g.r-.5)*2.+.20*(mow-.5),0.,1.2)); b=mix(b,vec3(.17,.14,.07),smoothstep(.50,.80,g.g*.55+g2.g*.45)*.38); b*=mix(vec3(.72,.80,.86),vec3(1.28,1.18,.98),smoothstep(.3,.7,texture(uNoise,q*.0017+.3).r));   // tired patches, and the slow drift a big lawn has
   n=normalize(vec3((t.g-.5)*1.1,1.,(t.b-.5)*1.1)); ao=.62+.55*t.a; vis=railVis(vP);
   b=mix(b,vec3(.72,.77,.85)*(.88+.24*t2.r),uSnow*smoothstep(.16,.36,g.r*.4+g2.g*.4+t.r*.12)); }
 else if(vM==3){ vec2 q=vP.xz*.08; vec3 r=vec3(texture(uNoise,q+uTime*.01).r-.5,0.,texture(uNoise,q.yx-uTime*.012).g-.5); n=normalize(vec3(0.,1.,0.)+r*.22); float f=.03+.97*pow(1.-max(dot(n,V),0.),4.); vec3 R=reflect(-V,n); b=mix(vec3(.02,.03,.03)*(uAmbT+uSunC*.2),mix(uFog,uAmbT,smoothstep(0.,.5,R.y)),f); float sp=pow(max(dot(R,uSun),0.),220.); o=vec4(finish(b+uSunC*sp*6.,vP),far()); return; }
 else if(vM==4){ o=vec4(finish(b*(1.1+uNight*7.),vP),far()); return; }
 else if(vM==5) b=pow(texture(uSign,vU).rgb,vec3(2.2))*.8;
 else if(vM==6){ vec3 t=pow(texture(uTote,vU).rgb,vec3(2.2)); vec2 L=fract(vU*vec2(192.,62.))-.5; t*=mix(1.,smoothstep(.62,.25,length(L))*1.7,1.-smoothstep(.2,.7,fwidth(vU.x*192.))); o=vec4(finish(t*mix(1.5,1.1,uNight)+vec3(.004),vP),far()); return; }
 else if(vM==10){ float w=texture(uNoise,vP.xz*.9).r*.55+texture(uNoise,vP.xz*.21).g*.45,k=texture(uDirt,vP.xz*.46).r; b=mix(vec3(.17,.12,.078)*(.6+.9*k),vec3(.70,.68,.63)*(.7+.5*k),smoothstep(.36,.50,w)); }
 else if(vM==9){ vec4 t=texture(uInk,vU); b=pow(t.rgb,vec3(2.2)); }
 else if(vM==7){ float a=texture(uNoise,vP.xz*.21+vP.y*.17).r,c=texture(uNoise,vP.xy*.9+vP.z*.6).g; b*=.45+.75*a+.45*c; }
 else if(vM==8){ vec2 id=floor(vU*vec2(1.,1.)); float f=step(.05,fract(vU.x))*step(.05,vU.y); vec3 R=reflect(-V,normalize(n+vec3((fract(sin(id.x*91.7)*437.)-.5)*.03,0.,0.))); float F=.06+.9*pow(1.-abs(dot(n,V)),4.); vec3 g=mix(vec3(.012,.016,.018),mix(uFog,uAmbT,clamp(R.y*2.,0.,1.)),F); g+=vec3(1.,.66,.34)*uNight*.55*step(.4,texture(uNoise,vec2(id.x*.137,.3)).r)*(.5+.5*vU.y); b=vec3(.5); vec3 fr=b*(amb(n)+uSunC*max(dot(n,uSun),0.)); o=vec4(finish(mix(fr,g,f),vP),far()); return; }
 else if(vM==0){ float a=texture(uNoise,vP.xy*.23+vP.z*.19).r,c=texture(uNoise,vec2(vP.x+vP.z,vP.y*.35)*.9).g; b*=.80+.24*a+.14*c; ao=mix(.62,1.,smoothstep(0.,.5,vP.y+max(0.,n.y))); }   // weather on everything man made
 if(uSnow>0.&&vM!=1&&vM!=2&&vM!=10) b=mix(b,vec3(.74,.78,.86),uSnow*smoothstep(.35,.75,n.y+(vM==7?.12:0.)));
 if(vP.z>35.) ao*=mix(1.,.42,smoothstep(37.,60.,vP.z)*(1.-smoothstep(24.,27.,vP.y)));
 vis*=fixedVis(vP)*mix(packVis(vP,normalize(vN)),1.,uNight*.38); float lamp=mix(1.,.035+.965*exp(-pow(max(0.,abs(lane(vP.xz)-8.)-10.)/17.,2.)),uNight);
 o=vec4(finish(b*(amb(n)*ao+uSunC*max(dot(n,uSun),0.)*vis)*lamp,vP),far()); }`],
  horse: [`#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 aP; layout(location=1) in vec2 aK; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; layout(location=4) in vec2 aU; layout(location=5) in vec4 aT;
uniform mat4 uVP,uModel; uniform vec4 uSock; out vec3 vP,vL,vT; out vec2 vU,vR; out vec4 vK; ${BONE}
void main(){ vec4 x=bend(aB,aW); vL=aP*2.; vec4 p=uModel*vec4(turn(x.xy,vL.xy)+x.zw,vL.z,1.); vP=p.xyz; vR=x.xy; vU=aU; vT=aT.xyz*1.008; int leg=int(aK.x+.5); vK=vec4(leg<4?uSock[leg]:0.,aK.y*1.2/255.,leg<4?0.:1.,aT.w*127.); gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vL,vT; in vec2 vU,vR; in vec4 vK; out vec4 o; uniform mat4 uModel; uniform sampler2D uHN,uHM,uNoise; uniform vec3 uCoat[6]; uniform vec4 uMark; uniform float uHoodOn; ${LIGHT} ${COAT}
void main(){ vec3 V=normalize(uEye-vP); vec2 r=normalize(vR); vec4 m=texture(uHM,vU); vec3 bn=normalize(texture(uHN,vU).xyz*2.-1.), n=normalize(mat3(uModel)*vec3(turn(r,bn.xy),bn.z)); float px=length(fwidth(vP)), near=1.-smoothstep(.006,.022,px);
 vec3 T=mat3(uModel)*vec3(turn(r,vT.xy),vT.z); float part=vK.w, h=vK.y, trunk=vK.z; vec3 L=vL; float ao=m.g*m.g;
 vec4 nz=texture(uNoise,L.xy*vec2(.9,1.3)+L.z*.7), fz=texture(uNoise,L.xy*6.+L.z*4.); float hair=texture(uNoise,vec2(dot(L.xy,vT.xy)*3.,dot(L.xy,vec2(-vT.y,vT.x))*30.)+L.z).r-.5;
 if(part>1.5){ vec3 H=normalize(uSun+V); vec3 c=vec3(.010,.006,.004)*(amb(n)+uSunC*max(dot(n,uSun),0.)); c+=amb(reflect(-V,n))*(.03+.4*pow(1.-max(dot(n,V),0.),4.))+uSunC*.9*pow(max(dot(n,H),0.),180.); o=vec4(finish(c,vP),0.); return; }
 float mane=step(.5,part); if(mane>.5&&near>.3){ vec2 e=normalize(vT.xy+1e-4); float k=texture(uNoise,vec2(dot(L.xy,e)*.9+L.z,dot(L.xy,vec2(-e.y,e.x))*15.+L.z*9.)).r; if(k<.36) discard; }
 float head=trunk*(1.-mane)*smoothstep(0.,.06,L.x-1.08-(L.y-1.47)*.15);
 vec3 b=mix(uCoat[0],uCoat[1],trunk*(1.-head)*clamp(smoothstep(1.02,.76,L.y)+.55*smoothstep(.16,.0,length((L.xy-vec2(-.42,.93))*vec2(1.,.6))),0.,1.));
 b*=mix(.86,1.14,nz.r)*pow(m.r*2.,1.5)*(1.+.30*hair*near);
 b*=1.+uMark.w*(1.2*smoothstep(.50,.66,texture(uNoise,L.xy*2.4+L.z).g)*smoothstep(.72,.98,L.y)*(1.-smoothstep(.45,.75,L.x)));   // dapples
 float pts=(1.-trunk)*smoothstep(.70,.40,h+(nz.g-.5)*.22); b=mix(b,uCoat[2]*(.7+.6*m.r),pts); b=mix(b,uCoat[2]*1.6,head*smoothstep(.25,.75,m.b)*.85);
 float rag=(fz.r-.5)*.05+(hair)*.03, sock=(1.-trunk)*step(.01,vK.x)*(1.-smoothstep(vK.x-.012,vK.x+.012,h+rag)); b=mix(b,vec3(.66,.54,.44)*(.55+.9*m.r),sock);
 vec2 fd=vec2(.6977,-.7164); float fu=dot(L.xy-vec2(1.193,1.665),fd)/.464; b=mix(b,vec3(.68,.57,.48),uMark.x*head*smoothstep(.45,.62,dot(bn.xy,vec2(.7164,.6977)))*(1.-smoothstep(.016,.024,abs(L.z)*(1.2-.35*fu)+rag*.35))*smoothstep(.14,.24,fu));   // a blaze
 float hoof=(1.-trunk)*smoothstep(.35,.6,m.b)*(1.-smoothstep(.135,.175,h)); b=mix(b,vec3(.125,.10,.08)*(.6+.8*m.r),hoof);
 float cloth=0.; if(uHoodOn>.5){ cloth=head*smoothstep(.50,.485,fu)*smoothstep(.034,.039,length(L.xy-vec2(1.318,1.613)))*(1.-smoothstep(1.765,1.785,L.y)); b=mix(b,uCoat[4]*(.85+.3*fz.g),cloth); }
 b=mix(b,uCoat[3]*(.55+.9*m.r),mane);
 float wet=uMark.y*smoothstep(.35,.75,nz.g+.35*smoothstep(.3,.7,L.x)); b*=1.-.42*wet*(1.-cloth);
 float fwd=max(dot(vec3(turn(r,bn.xy),bn.z),vec3(1.,.12,0.)),0.), low=(1.-trunk)*smoothstep(.62,.12,h); float d=uMark.z*(.75*fwd+1.05*low+.22*trunk*smoothstep(1.0,.75,L.y)), sp=fz.b*.6+texture(uNoise,L.xy*19.+L.z*7.).r*.4; d=smoothstep(.62,.38,sp+.38-d*.75)*(1.-mane*.6); b=mix(b,uCoat[5]*(.8+.4*fz.r),d*.85);
 float vis=fixedVis(vP)*mix(packVis(vP,n),1.,uNight*.38); ao*=mix(.62,1.,smoothstep(.0,.9,vP.y));
 vec3 c=coat(b,n,V,T,vis,ao,hair*near,wet,(1.-d)*(1.-.75*cloth)*(1.-.5*hoof),mix(1.,1.5,mane)); o=vec4(finish(c,vP),0.); }`],
  // the jockey and the tack: one mesh, a number on every triangle saying what it is made of
  kit: [`#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 aP; layout(location=1) in vec2 aK; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; layout(location=4) in vec2 aU; layout(location=5) in vec4 aT;
uniform mat4 uVP,uModel; uniform float uGar,uSelf,uWind,uTime; out vec3 vP,vL; out vec2 vU,vR,vK; flat out int vM; ${BONE}
void main(){ vec4 x=bend(aB,aW); vM=int(aT.w*127.+.5); vL=aP*2.4; vec3 q=vL; float f=vM==1?.0045:vM==2?.003:vM==8?.006*aK.y/255.:0.; q.yz+=f*uWind*vec2(sin(q.x*38.+uTime*37.+q.z*9.),sin(q.x*31.+uTime*29.+q.y*14.));
 if(vM==14&&uWind<.5) q.z+=sign(q.z)*.10*4.*aW.x*(1.-aW.x)*step(.02,aW.y); vec4 p=uModel*vec4(turn(x.xy,q.xy)+x.zw,q.z,1.); int b=int(aB.x); if((vM==16&&uGar<.5)||(uSelf>.5&&(b>=29&&b<=31))) p=vec4(0.,-90.,0.,1.); vP=p.xyz; vR=x.xy; vU=aU; vK=aK/255.; gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; precision highp int; in vec3 vP,vL; in vec2 vU,vR,vK; flat in int vM; out vec4 o; uniform mat4 uModel; uniform sampler2D uJN,uTex,uNoise; uniform vec3 uPal[5]; uniform vec4 uMark; uniform float uRow,uWind; ${LIGHT} ${COAT}
void main(){ vec3 V=normalize(uEye-vP); vec2 r=normalize(vR); vec3 t=texture(uJN,vU,vM==1||vM==2?2.2:vM==3?1.2:0.).xyz*2.-1.; float len=length(t), ao=clamp((len-.42)/.58,.12,1.); t/=max(len,.01); float px=length(fwidth(vP));
 if(vM==1||vM==8){ float w=texture(uNoise,vL.xy*1.9).r*6., a=(1.-smoothstep(.01,.05,px))*uWind; t=normalize(t+vec3(.30*cos(vL.x*70.+w+uTime*31.),.16*cos(vL.x*44.+vL.y*31.+w-uTime*24.),0.)*a*(vM==1?1.:.45)); }
 vec3 n=normalize(mat3(uModel)*vec3(turn(r,t.xy),t.z)); vec4 fz=texture(uNoise,vL.xy*6.+vL.z*4.); vec3 b=vec3(.02); float gl=.03,pw=20.,fuzz=0.;
 if(vM==0){ b=uPal[2]; gl=.04; pw=12.; }
 else if(vM==1){ b=pow(texture(uTex,vec2(clamp(vK.x,.004,.996)*.5,(uRow+clamp(vK.y,.01,.99))/8.)).rgb,vec3(2.2))*.86; gl=.10; pw=14.; fuzz=.10; }
 else if(vM==2){ b=uPal[0]*.86; gl=.10; pw=14.; fuzz=.10; }
 else if(vM==3){ b=vec3(.68,.67,.69); gl=.02; pw=8.; fuzz=.08; }
 else if(vM==4){ b=vec3(.016,.015,.016); gl=.16; pw=34.; }
 else if(vM==5){ b=uPal[1]*.86; gl=.10; pw=16.; fuzz=.06; }
 else if(vM==6){ b=vec3(.050,.022,.006); gl=1.2; pw=120.; }
 else if(vM==7){ b=vec3(.022); }
 else if(vM==8){ b=pow(texture(uTex,vec2(.5+clamp(vK.x,.006,.994)*.5,(uRow+clamp(vK.y,.01,.99))/8.)).rgb,vec3(2.2))*.84; gl=.03; pw=9.; fuzz=.05; }
 else if(vM==10){ b=vec3(.030,.018,.011); gl=.12; pw=30.; } else if(vM==11){ b=vec3(.60,.58,.53); } else if(vM==12){ b=uPal[3]; } else if(vM==13){ b=vec3(.30,.30,.31); gl=1.6; pw=70.; }
 else if(vM==14){ b=vec3(.036,.020,.012); gl=.05; } else if(vM==16){ float k=texture(uNoise,vL.xy*3.1+vL.z*2.3).r,q=texture(uNoise,vL.yz*7.+vL.x*5.).g; b=k>.60?vec3(.020,.075,.018):mix(vec3(.20,.004,.010),vec3(.55,.020,.045),q); ao*=.45+.75*q; } else if(vM==17){ b=uPal[4]; gl=.10; pw=26.; }
 float d=uMark.z*(vM==4?1.2:vM==8?.25+1.2*vK.y:vM==3?.55:vM==1||vM==2||vM==5||vM==0?.30:vM==17||vM==14||vM==12?.7:.0), sp=fz.b*.6+texture(uNoise,vL.xy*19.+vL.z*7.).r*.4; d=smoothstep(.64,.40,sp+.40-d*.62*(.55+.45*max(t.x,0.))); b=mix(b,vec3(.21,.15,.10)*(.8+.4*fz.r),d*.80);
 float vis=fixedVis(vP)*mix(packVis(vP,n),1.,uNight*.38); vec3 H=normalize(uSun+V); float nl=dot(n,uSun),dif=max(nl*.90+.10,0.)*mix(vis,1.,.03); vec3 c=b*(amb(n)*ao+uSunC*dif*mix(1.,ao,.5));
 c+=uSunC*vis*max(nl,0.)*ao*(1.-d)*gl*(b*.5+.5*(vM==1||vM==2||vM==5?b+.12:vM==8?b:vec3(1.)))*pow(max(dot(n,H),0.),pw); float g=pow(1.-max(dot(n,V),0.),4.); c+=amb(reflect(-V,n))*ao*(1.-d)*(vM==6||vM==13?.24+g*.22:vM==4||vM==10?.02+g*.2:.008+g*.05)+b*amb(n)*fuzz*g*4.; o=vec4(finish(c,vP),0.); }`],
  // the sun's view: depth only
  horseSun: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; layout(location=5) in vec4 aT; uniform mat4 uVP,uModel; uniform float uGar,uK; ${BONE}
void main(){ vec4 x=bend(aB,aW); gl_Position=uVP*uModel*vec4(turn(x.xy,aP.xy*uK)+x.zw,int(aT.w*127.+.5)==16&&uGar<.5?-9.:aP.z*uK,1.); }`,
  `#version 300 es
precision mediump float; void main(){}`],
  worldSun: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; uniform mat4 uVP,uModel; void main(){ gl_Position=uVP*uModel*vec4(aP,1.); }`,
  `#version 300 es
precision mediump float; void main(){}`],
  // contact: the sky light a belly and four hooves take away from the ground under them
  touch: [`#version 300 es
precision highp float; uniform mat4 uVP,uModel; uniform vec4 uC[7]; out vec3 vP; void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.; vec4 p=uModel*vec4(-.15+q.x*2.3,0.,q.y*1.25,1.); p.y=.042; vP=p.xyz; gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP; out vec4 o; uniform vec4 uC[7]; ${LIGHT}
float occ(vec3 p,vec3 c,float r){ vec3 v=c-p; float d=max(dot(v,v),r*r); return max(v.y,0.)/sqrt(d)*r*r/d; }
void main(){ float a=1.; for(int i=0;i<7;i++) a*=1.-min(occ(vP,uC[i].xyz,uC[i].w)*(i<3?1.35:2.2),.92); float S=uSunC.g*uSun.y*fixedVis(vP)*packVis(vP,vec3(0.,1.,0.)); o=vec4(pow((uAmbT*a+S)/(uAmbT+S),vec3(.545)),1.); }`],
  tree: [`#version 300 es
precision highp float; layout(location=0) in vec4 aI; layout(location=1) in vec4 aK; uniform mat4 uVP; uniform vec3 uEye; uniform float uAsp[8]; out vec2 vU; out vec3 vP,vN; flat out float vS;
void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)); int k=int(aK.x+.5); vec3 d=uEye-aI.xyz; d.y=0.; d=normalize(d); vec3 r=vec3(d.z,0.,-d.x); float a=uAsp[k],m=max(a,1.); vec3 p=aI.xyz+r*(q.x-.5)*aI.w*m*1.02; p.y+=aI.w*m*1.02*q.y-(k==6?.10*aI.w:.12);
 vec2 c=vec2(aK.y>.5?1.-q.x:q.x,1.-q.y); vU=(vec2(float(k&3),float(k>>2))+c)/vec2(4.,2.); vN=r*(q.x-.5)*1.5+vec3(0.,(q.y-.35)*1.3,0.)+d*.55; vP=p; vS=aK.z; gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec2 vU; in vec3 vP,vN; flat in float vS; out vec4 o; uniform sampler2D uTree; ${LIGHT}
void main(){ vec4 t=texture(uTree,vU); vec2 w=fwidth(vU)*vec2(1536.,768.); float lod=max(0.,log2(max(w.x,w.y))); if(t.a*(1.+lod*.28)<.45) discard; vec3 n=normalize(vN),b=pow(t.rgb,vec3(2.2))*1.55*vS; b=mix(vec3(dot(b,vec3(.3,.55,.15))),b,.72)*vec3(.94,1.,.95); b=mix(b,vec3(.70,.75,.84),uSnow*smoothstep(.34,.80,n.y*.5+t.g*.55+.25*(texture(uTree,vU*3.1).g-.3))*.8);
 vec3 V=normalize(vP-uEye); float nl=max(dot(n,uSun)*.75+.25,0.), back=pow(max(dot(V,uSun),0.),3.)*.6; o=vec4(finish(b*(amb(n)*mix(.55,1.,clamp(n.y+.6,0.,1.))+uSunC*(nl*.75+back)*mix(1.,.035,uNight)),vP),far()); }`],
  // a person is a card cut from a rendered figure (img/downs/people.webp: 8 x 2 figures; the top half says what is jacket,
  // skin and trousers, the bottom half which way each spot faces and how open it is), dressed and lit here
  crowd: [`#version 300 es
precision highp float; layout(location=0) in vec3 aI; layout(location=1) in vec3 aC; layout(location=2) in vec2 aS; uniform mat4 uVP; uniform float uRoar; ${VLIGHT} out vec2 vU; out vec3 vC,vP,vR; flat out float vS,vV,vF;
void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)); vec3 d=uEye-aI; d.y=0.; d=normalize(d); vec3 r=vec3(d.z,0.,-d.x); float s=aS.x,f=s*6.28,z=abs(aS.y),hot=step(1.-uRoar*.62,fract(s*7.3)),sit=(aS.y<0.?1.:0.)*step(uRoar*1.1,fract(s*5.7)+.15)*(1.-hot);
 int k=int(fract(s*13.7)*3.),t=sit>.5?6+(k&1):hot>.5?(fract(uTime*(.35+.3*s)+s*9.)<.30+.25*fract(s*3.)?2+k%2:4):(k==2?5:k); t+=8*int(fract(s*37.)*2.); float j=hot*uRoar*max(0.,sin(uTime*(5.+s*4.)+f))*.07;
 vec3 p=aI+r*((q.x-.5)*1.28*z+.03*sin(uTime*(.7+s)+f)*q.y); p.y+=q.y*2.24*z+j; vF=fract(s*51.)>.5?1.:-1.; vU=(vec2(float(t&7),float(t>>3))+vec2(vF>0.?q.x:1.-q.x,1.-q.y))/vec2(8.,4.); vC=pow(aC,vec3(2.2)); vS=s; vP=p; vR=r; vV=fixedVis(aI+vec3(0.,1.3,0.)); gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec2 vU; in vec3 vC,vP,vR; flat in float vS,vV,vF; out vec4 o; uniform sampler2D uPpl; ${LIGHT}
void main(){ vec4 t=texture(uPpl,vU); vec2 e=fwidth(vU)*vec2(1024.,896.); float lod=max(0.,log2(max(e.x,e.y))); if(t.a*(1.+lod*.25)<.45) discard; t.rgb/=max(t.a,.05); vec4 l=texture(uPpl,vU+vec2(0.,.5)); l.rgb/=max(l.a,.05);
 vec3 skin=mix(vec3(.46,.26,.17),vec3(.13,.062,.038),smoothstep(.55,.9,fract(vS*13.))),hair=mix(vec3(.016,.011,.008),vec3(.22,.14,.075),fract(vS*47.)*fract(vS*29.)),low=mix(vec3(.018,.022,.034),vec3(.075,.085,.11),fract(vS*61.)*fract(vS*61.)); if(fract(vS*83.)>.8) low=vec3(.16,.13,.095);
 vec3 c=(vC*t.r+skin*t.g+low*t.b+hair*max(0.,1.-t.r-t.g-t.b)); vec2 m=l.xy*2.-1.; m.x*=vF; vec3 F=normalize(vec3(-vR.z,0.,vR.x)),n=normalize(vR*m.x+vec3(0.,m.y,0.)+F*sqrt(max(.05,1.-dot(m,m))));
 float back=smoothstep(37.,60.,vP.z),ao=mix(1.,.42,back)*(.25+.75*l.b)*mix(.42,1.,smoothstep(1.1,.35,fract(vU.y*4.)*2.24-.0)),lamp=mix(1.,.22,uNight);
 o=vec4(finish(c*(amb(n)*ao+uSunC*max(dot(n,uSun)*.9+.1,0.)*vV*mix(.5,1.,l.b))*lamp,vP),far()); }`],
  sky: [`#version 300 es
precision highp float; out vec2 q; void main(){ q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; gl_Position=vec4(q,.9999,1.); }`,
  `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform vec3 uF,uR,uU,uSkyG; uniform vec2 uTan; uniform float uYaw; uniform sampler2D uNoise,uSky; ${LIGHT}
void main(){ vec3 d=normalize(uF+uR*q.x*uTan.x+uU*q.y*uTan.y); float el=asin(clamp(d.y,-1.,1.)); vec2 u=vec2(atan(d.x,-d.z)*.1591549+uYaw,1.-clamp(el,.002,1.045)/1.0472);
 vec3 c=pow(textureLod(uSky,u,0.).rgb,vec3(2.2))*uSkyG;   // a real sky (docs/race-realism.md has the credits)
 if(uNight>.5) c=mix(c,uFog*1.6,exp(-max(d.y,0.)*9.));
 else { c=mix(c,uFog,exp(-max(d.y,0.)*mix(26.,11.,uSnow))*.85); c+=uGlowC*pow(max(dot(d,uSun),0.),24.)*.6; }
 // the land past the last fence: two low ridges of trees in the haze
 float az=atan(d.x,d.z); for(int i=0;i<2;i++){ float f=float(i),hl=mix(.030,.016,f)+.010*sin(az*(5.+f*3.)+f*2.)+.016*(texture(uNoise,vec2(az*(1.3+f),.2+f*.4)).r-.5)+.007*(texture(uNoise,vec2(az*(9.-f*2.),.6)).g-.5); vec3 hc=mix(vec3(.030,.046,.022),vec3(.42,.46,.50),uSnow*.55)*(amb(vec3(0.,.4,0.))+uSunC*.35)*mix(1.,.05,uNight); hc=mix(uFog,hc,mix(.42,.68,f)); c=mix(c,hc,smoothstep(hl,hl-.0025,d.y)); }
 o=vec4(tv(c),.998); }`],
  dots: [`#version 300 es
precision highp float; layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; uniform mat4 uVP; uniform float uPx; out vec4 vC; void main(){ gl_Position=uVP*vec4(aP.xyz,1.); gl_PointSize=clamp(aP.w*uPx/gl_Position.w,1.,220.); vC=aC; }`,
  `#version 300 es
precision highp float; in vec4 vC; out vec4 o; void main(){ float d=length(gl_PointCoord-.5)*2.; float hard=step(.93,vC.a); float a=mix(vC.a*(1.-d*d)*step(d,1.),step(d,1.),hard); if(a<.01) discard; o=vec4(vC.rgb*a,a); }`],
  snow: [`#version 300 es
precision highp float; uniform mat4 uVP; uniform vec3 uEye,uDrift; uniform float uPx; out float vA; float h(float n){ return fract(sin(n)*43758.5453); }
void main(){ float i=float(gl_VertexID); vec3 B=vec3(34.,18.,34.); vec3 p=vec3(h(i*1.13),h(i*2.71+4.),h(i*3.37+9.))*B+uDrift*(.7+.6*h(i*5.1)); p.x+=sin(uDrift.y*.8+i)*.4; p=mod(p-uEye+B*.5,B)-B*.5+uEye; gl_Position=uVP*vec4(p,1.); gl_PointSize=clamp(.045*uPx/gl_Position.w,1.,9.); vA=p.y<.05?0.:.8; }`,
  `#version 300 es
precision highp float; in float vA; out vec4 o; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=vA*(1.-d*d)*step(d,1.); o=vec4(vec3(.96,.97,1.)*a,a); }`],
};
