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
const WHITE = [236, 238, 234], CONC = [150, 150, 146], STEEL = [92, 98, 106], GREEN = [26, 74, 46];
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
  const rail = (w, step, s0 = 0, s1 = LAP) => {
    for (let k = 0; k < st.length - 1; k++) {
      const a = Math.max(st[k], s0), b = Math.min(st[k + 1], s1); if (b <= a) continue; const e = b >= LAP ? b - 1e-6 : b;
      const t = 0.075, y = 1.08;
      g.quad(P(a, w - t, y + 0.06), P(e, w - t, y + 0.06), P(e, w + t, y + 0.06), P(a, w + t, y + 0.06), WHITE, 0, null, [0, 1, 0]);
      g.quad(P(a, w + t, y - 0.08), P(e, w + t, y - 0.08), P(e, w + t, y + 0.06), P(a, w + t, y + 0.06), WHITE); g.quad(P(e, w - t, y - 0.08), P(a, w - t, y - 0.08), P(a, w - t, y + 0.06), P(e, w - t, y + 0.06), WHITE);
    }
    for (let s = s0; s < s1 - 1; s += step) { const [x, z, dx, dz] = at(s, w); g.box([x, 0.5, z], [0.045, 0.52, 0.045], WHITE, 0, [dx, dz]); }
  };
  rail(-0.4, 5); rail(WIDTH + 0.4, 6); rail(-24, 12);
  // furlong poles: red quarters, green eighths, black sixteenths
  for (let k = 1; k <= 12; k++) {
    const p = P(FINISH_S - k * 100, -1.1), col = k % 4 === 0 ? [196, 40, 36] : k % 2 === 0 ? [36, 120, 62] : [24, 24, 26];
    for (let j = 0; j < 6; j++) g.tube([p[0], j * 0.6, p[2]], [p[0], j * 0.6 + 0.6, p[2]], 0.12, 0.12, j % 2 ? WHITE : col, 0, 8);
    g.ball([p[0], 3.75, p[2]], [0.2, 0.2, 0.2], [214, 168, 70], 0, 8);
  }
  // the wire: a checkered line on the dirt, two posts, the cable over the track
  for (let k = 0; k < 22; k++) for (let j = 0; j < 2; j++) { const s0 = FINISH_S - 0.05 + j * 0.5; g.quad(P(s0, k, 0.035), P(s0 + 0.5, k, 0.035), P(s0 + 0.5, k + 1, 0.035), P(s0, k + 1, 0.035), (k + j) % 2 ? [240, 240, 236] : [26, 24, 24], MAT.paint, null, [0, 1, 0]); }
  for (const w of [-13, WIDTH + 1.6]) {
    const p = P(FINISH_S, w);
    for (let j = 0; j < 8; j++) g.tube([p[0], j, p[2]], [p[0], j + 1, p[2]], 0.17, 0.17, j % 2 ? [204, 36, 36] : WHITE, 0, 10);
    g.ball([p[0], 8.4, p[2]], [0.45, 0.45, 0.45], [214, 168, 70], 0, 12);
    if (xmas) { for (let j = 0; j < 14; j++) { const f = j / 14 * 6.2832; g.ball([p[0] + Math.cos(f) * 0.85, 5.2 + Math.sin(f) * 0.85, p[2] + (w < 0 ? -0.2 : -0.25)], [0.3, 0.3, 0.2], j % 4 === 1 ? [186, 28, 36] : [28, 92, 48], MAT.leaf, 6); } }
  }
  { const a = P(FINISH_S, -13, 7.9), b = P(FINISH_S, WIDTH + 1.6, 7.9); g.tube(a, b, 0.035, 0.035, [40, 40, 44]); for (let k = 1; k < 16; k++) { const u = k / 16, c = [mix(a[0], b[0], u), 7.6, mix(a[2], b[2], u)]; g.quad([c[0], 7.2, c[2] - 0.5], [c[0], 7.2, c[2] + 0.5], [c[0], 7.9, c[2] + 0.5], [c[0], 7.9, c[2] - 0.5], k % 2 ? [204, 36, 36] : WHITE, MAT.plain); g.quad([c[0], 7.2, c[2] + 0.5], [c[0], 7.2, c[2] - 0.5], [c[0], 7.9, c[2] - 0.5], [c[0], 7.9, c[2] + 0.5], k % 2 ? [204, 36, 36] : WHITE, MAT.plain); } }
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
  g.quad([S.x0 - 3, yr - 0.02, zr - 1], [S.x1 + 3, yr - 0.02, zr - 1], [S.x1 + 3, yr - 0.02, zb + 10], [S.x0 - 3, yr - 0.02, zb + 10], [70, 74, 80], MAT.plain, null, [0, -1, 0]);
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
  // trees: a belt outside the backstretch and the turns, a few in the infield; pines among them
  const tree = (x, z, h, pine) => {
    g.tube([x, 0, z], [x, h * 0.4, z], h * 0.03 + 0.1, h * 0.022 + 0.06, [82, 62, 46], 0, 5);
    if (pine) { for (let k = 0; k < 4; k++) g.tube([x, h * (0.16 + k * 0.2), z], [x, h * (0.46 + k * 0.2), z], h * (0.23 - k * 0.045), 0.03, [30 + r() * 10, 66 + r() * 14, 44], MAT.leaf, 7); return; }
    const c = [44 + r() * 34, 82 + r() * 34, 34 + r() * 14]; for (let k = 0; k < 3; k++) g.ball([x + (r() - 0.5) * h * 0.3, h * (0.58 + k * 0.15), z + (r() - 0.5) * h * 0.3], [h * (0.27 - k * 0.045), h * (0.2 - k * 0.02), h * (0.27 - k * 0.045)], c, MAT.leaf, 8, 0.22, r);
  };
  for (let s = -40; s < STRAIGHT + TURN - 20; s += 7.5) { const w = WIDTH + 26 + r() * 46; const p = P(s, w); tree(p[0] + r() * 4, p[2], 8 + r() * 8, r() < 0.4); if (r() < 0.6) { const q = P(s + 3, w + 26); tree(q[0], q[2], 12 + r() * 9, r() < 0.5); } }
  for (let s = 2 * STRAIGHT + TURN + 30; s < LAP - 20; s += 10) { const p = P(s, WIDTH + 30 + r() * 40); tree(p[0], p[2], 8 + r() * 9, r() < 0.4); }
  for (const [x, z] of [[-300, -95], [-285, -160], [-60, -170], [-40, -88], [30, -140], [70, -95], [100, -165], [110, -110], [-110, -80], [-95, -178]]) tree(x, z, 7 + r() * 5, r() < 0.5);
  // the barns past the backstretch
  for (let k = 0; k < 7; k++) { const x = -300 + k * 62, z = -2 * R - WIDTH - 13; g.box([x, 2, z - 5], [22, 2, 5], [122, 48, 40]); g.quad([x - 23, 4, z + 0.6], [x + 23, 4, z + 0.6], [x + 23, 7, z - 5], [x - 23, 7, z - 5], [86, 90, 96]); g.quad([x + 23, 4, z - 10.6], [x - 23, 4, z - 10.6], [x - 23, 7, z - 5], [x + 23, 7, z - 5], [86, 90, 96]); for (let j = -5; j <= 5; j++) g.quad([x + j * 3.8 - 0.9, 0.1, z + 0.05], [x + j * 3.8 + 0.9, 0.1, z + 0.05], [x + j * 3.8 + 0.9, 2.6, z + 0.05], [x + j * 3.8 - 0.9, 2.6, z + 0.05], [38, 30, 28], 0, null, [0, 0, 1]); }
  return g.done();
}

// the starting gate, in its own frame: x forward (the stalls end at 0), z = w
export function buildGate() {
  const g = new Geo(), w0 = postW(0) - 0.66, D = 1.32;
  for (let k = 0; k <= 6; k++) {
    const z = w0 + k * D; g.box([-1.6, 1.0, z], [1.6, 0.62, 0.07], k % 6 ? [40, 112, 70] : GREEN); g.box([-1.6, 1.66, z], [1.6, 0.05, 0.1], [226, 228, 224]);
    for (const x of [-3.15, -0.05]) g.box([x, 1.35, z], [0.06, 1.35, 0.06], GREEN);
  }
  g.box([-0.1, 2.75, w0 + 3 * D], [0.18, 0.2, 3 * D + 0.1], GREEN); g.box([-3.1, 2.75, w0 + 3 * D], [0.12, 0.14, 3 * D + 0.1], GREEN);
  for (let k = 0; k <= 6; k += 3) g.box([-1.6, 2.75, w0 + k * D], [1.6, 0.08, 0.08], GREEN);
  for (let k = 0; k < 6; k++) { const z = w0 + (k + 0.5) * D, c = hex(TOWEL[k]); g.box([0.0, 3.2, z], [0.1, 0.26, 0.3], c); g.quad([0.11, 2.98, z + 0.22], [0.11, 2.98, z - 0.22], [0.11, 3.42, z - 0.22], [0.11, 3.42, z + 0.22], [255, 255, 255], MAT.ink, [[k / 6, 1], [(k + 1) / 6, 1], [(k + 1) / 6, 0], [k / 6, 0]], [1, 0, 0]); }
  const a = -0.2, b = -2.9, z1 = w0 - 0.12; g.quad([a, 2.95, z1], [b, 2.95, z1], [b, 3.55, z1], [a, 3.55, z1], WHITE, MAT.sign, uvOf(SIGN.gate), [0, 0, -1]);
  // the tractor on the outside
  const zt = w0 + 6 * D + 1.2; g.box([-1.4, 0.95, zt], [1.3, 0.45, 0.5], [40, 120, 62]); g.box([-2.1, 1.75, zt], [0.55, 0.5, 0.45], [30, 34, 38], MAT.glass);
  for (const [x, rr] of [[-2.2, 0.7], [-0.5, 0.42]]) for (const s of [-1, 1]) g.tube([x, rr, zt + s * 0.5], [x, rr, zt + s * 0.72], rr, rr, [22, 22, 24], 0, 14);
  return g.done();
}
export function buildDoor() { const g = new Geo(); g.box([0, 1.05, 0.3], [0.03, 0.62, 0.3], [46, 124, 78]); g.box([0.035, 1.05, 0.3], [0.012, 0.09, 0.27], [232, 234, 230]); return g.done(); }

// the crowd: [x, y, z, r, g, b, seed, size] each
export function buildCrowd(n = 1) {
  const r = mulberry32(77), out = [], S = STAND, C = [[200, 40, 44], [30, 70, 150], [236, 236, 232], [240, 190, 50], [40, 120, 70], [30, 30, 34], [120, 60, 140], [230, 120, 40], [140, 150, 160], [110, 80, 60]];
  const put = (x, y, z) => { const c = C[(r() * C.length) | 0], k = 0.75 + r() * 0.3; out.push(x, y, z, c[0] * k / 255, c[1] * k / 255, c[2] * k / 255, r(), 0.92 + r() * 0.16); };
  for (let k = 0; k < S.rows; k++) for (let x = S.x0 + 1; x < S.x1 - 1; x += 0.86 / n) { if (((x - S.x0) % 27.5) < 1.8 || r() < 0.2) continue; put(x + (r() - 0.5) * 0.3, S.y0 + k * S.dy, S.z0 + k * S.dz + 0.7); }
  for (let j = 0; j < 4; j++) for (let x = -290; x < 145; x += 0.95 / n) if (r() < 0.8 - j * 0.12) put(x + r() * 0.4, 0.03, WIDTH + 3.6 + j * 1.1 + r() * 0.5);
  return new Float32Array(out);
}

// ------------------------------------------------------------------ shaders
const LIGHT = `
uniform vec3 uSun,uSunC,uAmbT,uAmbB,uFog,uEye; uniform float uFogD,uSnow,uNight,uTime;
vec3 shade(vec3 base,vec3 n){ float h=n.y*.5+.5; return base*(mix(uAmbB,uAmbT,h)+uSunC*max(dot(n,uSun),0.)); }
vec3 finish(vec3 c,vec3 p){ float d=length(p-uEye); float f=1.-exp(-pow(d*uFogD,1.6)); c=mix(c,uFog,clamp(f,0.,1.)); c=c*(1.+c*.12)/(1.+c*.72); return pow(max(c*1.32,0.),vec3(.4545)); }`;
export const SH = {
  world: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aM; layout(location=3) in vec3 aC; layout(location=4) in vec2 aU;
uniform mat4 uVP,uModel; out vec3 vP,vN,vC; out vec2 vU; flat out int vM;
void main(){ vec4 p=uModel*vec4(aP,1.); vP=p.xyz; vN=mat3(uModel)*aN; vC=pow(aC,vec3(2.2)); vU=aU; vM=int(aM+.5); gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vN,vC; in vec2 vU; flat in int vM; out vec4 o; uniform sampler2D uNoise,uSign,uTote,uInk; ${LIGHT}
void main(){ vec3 n=normalize(vN), b=vC; vec3 V=normalize(uEye-vP); float wet=0.;
 if(vM==1){ float w=vU.y,s=vU.x; vec2 q=vec2(s,w);
   float a=texture(uNoise,q*.013).r, c=texture(uNoise,q*vec2(.09,.21)).g, d=texture(uNoise,q*vec2(.6,.9)).b, e=texture(uNoise,q*vec2(2.1,2.7)).r;
   float fw=fwidth(w)*4.; float harrow=sin(w*22.+c*2.5)*exp(-fw*3.);
   b*=.72+.3*a+.2*c+.24*(d-.5)+.3*(e-.5)*exp(-fw*2.)+.075*harrow; b*=mix(.84,1.,smoothstep(.2,3.4,w));
   n=normalize(n+vec3(d-.5,0.,c-.5)*.35*exp(-fw)); b=mix(b,vec3(.80,.82,.86),uSnow*.16*smoothstep(.45,.8,c)); wet=.08; }
 else if(vM==2){ float a=texture(uNoise,vP.xz*.004).r,c=texture(uNoise,vP.xz*.05).g,d=texture(uNoise,vP.xz*.7).b; float st=step(.5,fract(vP.x/14.)); b*=.74+.34*a+.16*c+.22*(d-.5)+.10*st;
   b=mix(b,vec3(.80,.84,.90)*(.86+.18*c),uSnow*smoothstep(.12,.34,a*.4+c*.4+.1)); }
 else if(vM==3){ vec2 q=vP.xz*.08; vec3 r=vec3(texture(uNoise,q+uTime*.01).r-.5,0.,texture(uNoise,q.yx-uTime*.012).g-.5); n=normalize(vec3(0.,1.,0.)+r*.28); float f=pow(1.-max(dot(n,V),0.),3.); b=mix(b*.7,uFog*.9,clamp(f+.12,0.,1.)); float sp=pow(max(dot(reflect(-uSun,n),V),0.),90.); o=vec4(finish(b*(.4+.6*(1.-uNight))+uSunC*sp*.8,vP),1.); return; }
 else if(vM==4){ o=vec4(finish(b*(1.2+uNight*2.4),vP),1.); return; }
 else if(vM==5){ vec3 t=pow(texture(uSign,vU).rgb,vec3(2.2)); o=vec4(finish(shade(t,n)+t*(.1+uNight*.75),vP),1.); return; }
 else if(vM==6){ vec3 t=pow(texture(uTote,vU).rgb,vec3(2.2)); o=vec4(finish(t*1.6,vP),1.); return; }
 else if(vM==9){ vec4 t=texture(uInk,vU); b=pow(t.rgb,vec3(2.2)); }
 else if(vM==7){ float a=texture(uNoise,vP.xz*.21+vP.y*.17).r,c=texture(uNoise,vP.xy*.9+vP.z*.6).g; b*=.45+.75*a+.45*c; }
 else if(vM==8){ float f=step(.06,fract(vU.x))*step(.05,vU.y); vec3 g=mix(vec3(.03,.05,.07),uFog*.55,.35+.4*vU.y); g+=vec3(1.,.72,.38)*uNight*.9*step(.35,texture(uNoise,vec2(floor(vU.x)*.137,.3)).r); b=mix(vec3(.55),g,f); o=vec4(finish(b*(.55+.45*(1.-uNight)),vP),1.); return; }
 if(uSnow>0.&&vM!=1&&vM!=2&&vM!=10) b=mix(b,vec3(.86,.89,.94),uSnow*smoothstep(.35,.75,n.y+(vM==7?.12:0.)));
 float tw=length(vec2(max(abs(vP.x+96.)-234.,0.),vP.z+128.))-128.; float lamp=mix(1.,.16+.84*exp(-pow(abs(tw-12.)/52.,2.)),uNight); b*=lamp;
 vec3 c=shade(b,n); if(wet>0.) c+=uSunC*pow(max(dot(normalize(uSun+V),n),0.),18.)*wet; o=vec4(finish(c,vP),1.); }`],
  horse: [`#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in uvec4 aB; layout(location=3) in vec2 aU;
uniform mat4 uVP,uModel; uniform vec4 uB[34]; uniform vec3 uPal[24]; uniform vec3 uSunS; uniform float uShadow,uGar,uSelf; out vec3 vP,vN,vC,vL; out vec2 vU; flat out int vK;
vec2 xf(vec4 b,vec2 p){ return vec2(b.x*p.x-b.y*p.y,b.y*p.x+b.x*p.y)+b.zw; }
void main(){ float k=float(aB.z)/255.; vec4 a=uB[aB.x],b=uB[aB.y]; int c=int(aB.w); vec2 q=mix(xf(a,aP.xy),xf(b,aP.xy),k); vec2 t=mix(vec2(a.x*aN.x-a.y*aN.y,a.y*aN.x+a.x*aN.y),vec2(b.x*aN.x-b.y*aN.y,b.y*aN.x+b.x*aN.y),k);
 vec3 L=vec3(q,aP.z); if((c==21&&uGar<.5)||(uSelf>.5&&((int(aB.x)>=25&&int(aB.x)<=29)||int(aB.x)==31))) L=vec3(0.,-9.,0.);
 vec4 p=uModel*vec4(L,1.); if(uShadow>.5){ p.xyz-=uSunS*(p.y/uSunS.y); p.y=.045; }
 vP=p.xyz; vL=aP; vN=mat3(uModel)*vec3(t,aN.z); vC=pow(uPal[c],vec3(2.2)); vU=aU; vK=c; gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; precision highp int; in vec3 vP,vN,vC,vL; in vec2 vU; flat in int vK; out vec4 o; uniform sampler2D uTex,uNoise; uniform float uShadow,uRow,uSweat; ${LIGHT}
void main(){ if(uShadow>.5){ o=vec4(0.,0.,0.,.42*(1.-.35*uNight)); return; }
 vec3 n=normalize(vN), b=vC, V=normalize(uEye-vP); float gl=.05,pw=20.;
 if(vK==15) b=pow(texture(uTex,vec2(vU.y*.5,(uRow+vU.x)/8.)).rgb,vec3(2.2)); else if(vK==16){ b=pow(texture(uTex,vec2(.5+vU.x*.5,(uRow+vU.y)/8.)).rgb,vec3(2.2)); }
 else if(vK==0||vK==22||vK==19){ float m=texture(uNoise,vL.xy*vec2(.9,1.3)+vL.z*.7).r; b*=.86+.26*m; gl=.30; pw=26.; b*=mix(.62,1.,smoothstep(.75,1.25,vL.y)); }
 else if(vK==13||vK==18){ gl=.5; pw=46.; } else if(vK==21){ float m=texture(uNoise,vL.xz*5.+vL.y*3.).r; b=mix(vec3(.02,.12,.03),vec3(.62,.015,.03),smoothstep(.38,.5,m)); }
 vec3 c=shade(b,n); vec3 H=normalize(uSun+V); c+=uSunC*gl*pow(max(dot(n,H),0.),pw)*(.35+b); c+=uAmbT*pow(1.-max(dot(n,V),0.),3.)*.22*(.3+b); o=vec4(finish(c,vP),1.); }`],
  crowd: [`#version 300 es
precision highp float; layout(location=0) in vec3 aI; layout(location=1) in vec3 aC; layout(location=2) in vec2 aS; uniform mat4 uVP; uniform float uRoar; ${LIGHT} out vec2 vQ; out vec3 vC,vP; flat out float vS,vA;
void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)); vec3 d=uEye-aI; d.y=0.; d=normalize(d); vec3 r=vec3(d.z,0.,-d.x); float f=aS.x*6.28; float j=uRoar*max(0.,sin(uTime*(6.+aS.x*4.)+f))*.22; vA=step(1.-uRoar*.62,fract(aS.x*7.3))*(.6+.4*sin(uTime*9.+f));
 vec3 p=aI+r*(q.x-.5)*.95*aS.y; p.y+=q.y*2.15*aS.y+j; vQ=q; vC=pow(aC,vec3(2.2)); vS=aS.x; vP=p; gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec2 vQ; in vec3 vC,vP; flat in float vS,vA; out vec4 o; ${LIGHT}
void main(){ vec2 p=vec2((vQ.x-.5)*.95,vQ.y*2.15); float head=length((p-vec2(0.,1.52))*vec2(1.,.86))-.125; float body=max(abs(p.x)-mix(.17,.25,smoothstep(.2,1.25,p.y)),abs(p.y-.68)-.68); body=min(body,length(p-vec2(0.,1.2))-.235);
 vec2 a=vec2(abs(p.x),p.y); float up=vA>.25?1.:0.; vec2 e=up>.5?vec2(.34,1.72+.22*vA):vec2(.29,.86); vec2 s0=vec2(.2,1.28), ba=e-s0, pa=a-s0; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); float arm=length(pa-ba*h)-.062;
 float d=min(head,min(body,arm)); if(d>0.) discard; vec3 skin=mix(vec3(.62,.36,.22),vec3(.18,.08,.045),step(.72,fract(vS*13.))); vec3 c=vC; if(head<0.) c=p.y>1.545?mix(vec3(.05,.03,.02),vC*.8+.05,step(.6,fract(vS*31.))):skin; else if(arm<0.&&h>.78) c=skin; else if(p.y<.62) c=vec3(.03,.035,.06);
 c*=.72+.4*smoothstep(-.3,.3,p.x*uSun.x*2.); o=vec4(finish(c*(uAmbT*.8+uAmbB*.35+uSunC*.5),vP),1.); }`],
  sky: [`#version 300 es
precision highp float; out vec2 q; void main(){ q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; gl_Position=vec4(q,.9999,1.); }`,
  `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform vec3 uF,uR,uU,uTop,uMid,uHor; uniform vec2 uTan; uniform sampler2D uNoise; uniform float uCloud; ${LIGHT}
void main(){ vec3 d=normalize(uF+uR*q.x*uTan.x+uU*q.y*uTan.y); float y=max(d.y,0.); vec3 c=mix(uHor,uMid,smoothstep(0.,.16,y)); c=mix(c,uTop,smoothstep(.1,.62,y)); float s=max(dot(d,uSun),0.);
 if(uNight<.5){ c+=uSunC*(pow(s,900.)*3.+pow(s,14.)*.10+pow(s,3.)*.04); }
 else { vec2 g=d.xz/(d.y+.25)*42.; vec2 id=floor(g); float h=fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453); float k=step(.985,h)*smoothstep(.34,.0,length(fract(g)-.5)); c+=vec3(.8,.85,1.)*k*smoothstep(.05,.3,d.y); vec3 md=normalize(vec3(-.35,.42,-.8)); float mo=dot(d,md); c+=vec3(.85,.88,.95)*(smoothstep(.99965,.99978,mo)*1.1+pow(max(mo,0.),380.)*.25); }
 if(d.y>.015){ vec2 u=d.xz/(d.y+.12)*.055; float a=texture(uNoise,u+uTime*.0006).r*.55+texture(uNoise,u*2.7+uTime*.0011).g*.3+texture(uNoise,u*6.9).b*.15; float k=smoothstep(.62-uCloud*.34,.86-uCloud*.22,a)*smoothstep(.015,.16,d.y); vec3 cl=mix(uHor*.8+uAmbT*.35,vec3(1.)*(uAmbT*.55+uSunC*.33),.6)*mix(1.,.16,uNight); c=mix(c,cl,k*.82); }
 float az=atan(d.x,d.z); float hl=.030+.018*sin(az*5.+1.)+.012*sin(az*13.)+.012*texture(uNoise,vec2(az*.8,.2)).r; if(d.y<hl){ vec3 hc=mix(uFog,vec3(.10,.15,.12)*(uAmbT+uSunC*.3),.42*smoothstep(-.002,.03,d.y)); hc=mix(hc,vec3(.75,.8,.86)*(uAmbT*.8+uSunC*.3),uSnow*.3*smoothstep(0.,.03,d.y)); c=mix(c,hc,smoothstep(hl,hl-.004,d.y)); }
 c=c*(1.+c*.12)/(1.+c*.72); o=vec4(pow(max(c*1.32,0.),vec3(.4545)),1.); }`],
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
