// js/casino/downsWorld.js: the plant at Picky Downs as one static mesh, plus the shaders that light it.
//
// Every shape is built here in code: the dirt oval and its rails, the poles, the infield lake and tote board, the
// grandstand with a few thousand people in it (their pictures are img/downs/crowd.webp), the barns, the trees, the gate. Nothing is loaded.
import { at, R, STRAIGHT, TURN, LAP, WIDTH, FINISH_S, postW, mix } from './downsTrack.js';
import { mulberry32 } from './racingLogic.js';
import { TOWEL } from './downs2d.js';

export const MAT = { plain: 0, dirt: 1, turf: 2, water: 3, glow: 4, sign: 5, tote: 6, leaf: 7, glass: 8, ink: 9, paint: 10, lamp: 11, wheel: 12 };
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
  // furlong poles: red quarters, green eighths, black sixteenths. Outside the outer rail, so that none of them ever stands between a camera and the field
  for (let k = 1; k <= 12; k++) {
    const p = P(FINISH_S - k * 100, WIDTH + 2.2), col = k % 4 === 0 ? [196, 40, 36] : k % 2 === 0 ? [36, 120, 62] : [24, 24, 26];
    for (let j = 0; j < 6; j++) g.tube([p[0], j * 0.6, p[2]], [p[0], j * 0.6 + 0.6, p[2]], 0.12, 0.12, j % 2 ? WHITE : col, 0, 8);
    g.ball([p[0], 3.75, p[2]], [0.2, 0.2, 0.2], [214, 168, 70], 0, 8);
  }
  // the wire. A real track paints nothing on the dirt: there is a pole, and a tall mirror beside it. The thin chalk line is ours, so you can see who got there
  g.quad(P(FINISH_S, 0, 0.032), P(FINISH_S + 0.16, 0, 0.032), P(FINISH_S + 0.16, WIDTH, 0.032), P(FINISH_S, WIDTH, 0.032), [226, 224, 216], MAT.paint, null, [0, 1, 0]);
  { const p = P(FINISH_S, WIDTH + 1.5); finishPole(g, p); if (xmas) wreath(g, [p[0], 4.0, p[2] - 0.12]); }
  const cast1 = g.i.length;
  // the light masts: 32 to a row, outside the fence and in the infield (the shader's reach() has the same spacing); the stand's are on its roof
  const lamps = []; for (const [w, o] of [[30, 0], [-28, .5]]) for (let k = 0; k < 32; k++) {
    const S0 = 234 + (k + o) * LAP / 32, [x, z, dx, dz] = at(S0, w); if ((w > 0 && z > 0 && x > -238 && x < 98) || (w < 0 && ((S0 > 490 && S0 < 700) || (z > -60 && Math.abs(x - TOTE.x) < 36)))) continue;   // none in the drone's way or before the tote board
    const n = w > 0 ? 1 : -1, q = [dz * n, -dx * n];   // q: toward the track
    g.tube([x, 0, z], [x, 24, z], .22, .13, STEEL, 0, 6); g.box([x, 24.6, z], [2.5, 1, .14], [58, 62, 68], 0, [dx, dz]);
    for (let a = -2; a <= 2; a++) for (const y of [24.1, 25.1]) { const c = [x + dx * a * .98 + q[0] * .17, y, z + dz * a * .98 + q[1] * .17], h = .36, R_ = [-q[1] * h, q[0] * h]; g.quad([c[0] - R_[0], y - h, c[2] - R_[1]], [c[0] + R_[0], y - h, c[2] + R_[1]], [c[0] + R_[0], y + h, c[2] + R_[1]], [c[0] - R_[0], y + h, c[2] - R_[1]], [250, 248, 240], MAT.lamp, null, [q[0], 0, q[1]]); }
    lamps.push(x, 24.6, z);
  }
  for (let x = STAND.x0; x <= STAND.x1; x += 41) lamps.push(x, STAND.y0 + STAND.rows * STAND.dy + 23.8, STAND.z0 + .6);
  // ---- the grandstand side
  g.quad([-300, 0.03, 36.6], [150, 0.03, 36.6], [150, 0.03, WIDTH + 3], [-300, 0.03, WIDTH + 3], [132, 130, 126], MAT.plain, null, [0, 1, 0]);   // the apron
  { const z = WIDTH + 3.1; for (let x = -300, k = 0; x < 150; x += 9, k++) { g.quad([x + 9, 0.02, z], [x, 0.02, z], [x, 1.02, z], [x + 9, 1.02, z], [24, 46, 36], 0, null, [0, 0, -1]); if (k % 3 === 1) g.quad([x + 7.6, 0.12, z - 0.03], [x + 1.4, 0.12, z - 0.03], [x + 1.4, 0.94, z - 0.03], [x + 7.6, 0.94, z - 0.03], WHITE, MAT.sign, uvOf(SIGN.rail), [0, 0, -1]); } g.tube([-300, 1.05, z], [150, 1.05, z], 0.035, 0.035, STEEL); }   // the fence the crowd leans on
  const S = STAND, SW = S.x1 - S.x0, xc = (S.x0 + S.x1) / 2;
  for (let k = 0; k < S.rows; k++) {
    const z = S.z0 + k * S.dz, y = S.y0 + k * S.dy, c = k % 2 ? [112, 118, 128] : [98, 104, 116];
    g.quad([S.x0, y - S.dy, z], [S.x0, y, z], [S.x1, y, z], [S.x1, y - S.dy, z], [84, 90, 100], 0, null, [0, 0, -1]);
    for (let x = S.x0; x < S.x1 - 2; x += 27.5) g.quad([x + 27.5, y + .06, z + .98], [x + 1.6, y + .06, z + .98], [x + 1.6, y + .50, z + 1.06], [x + 27.5, y + .50, z + 1.06], k % 2 ? [44, 62, 88] : [40, 56, 80], 0, null, [0, .2, -1]);   // the seat backs, with the aisles left open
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
  for (let x = S.x0; x <= S.x1; x += 41) { g.tube([x, yr + 1, zr + 2], [x, yr + 11, zr + 2], 0.25, 0.2, STEEL); g.box([x, yr + 12.4, zr + 2], [3.2, 1.6, 0.4], [250, 246, 228], MAT.lamp); }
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
    for (let j = -5; j <= 5; j++) { const c = x + j * 3.8, shut = r() < .35; q(c - 1.05, c + 1.05, 0, 2.62, 0.04, TR); q(c - 0.9, c + 0.9, 0.05, 2.5, 0.06, shut ? [84, 44, 38] : [22, 18, 17]); if (!shut) { q(c - 0.9, c + 0.9, 0.05, 1.25, 0.08, [84, 44, 38]); if (r() < .4) q(c - 0.34, c + 0.34, 1.0, 1.95, 0.09, [[74, 40, 24], [30, 22, 20], [96, 56, 32]][(r() * 3) | 0], MAT.plain); } if (r() < .5) q(c + 1.2, c + 1.75, 2.3, 2.42, 0.2, [60, 50, 44]); }
  }
  // what stands about back there: a lamp over the shed row, trucks, a trailer, hay; and lights on the road round the far turn (porch() lights what's near them)
  { const zb = -2 * R - WIDTH - 13, z = zb + 6.2; for (let k = 0; k < 7; k++) for (const e of [-7.6, 7.6]) { const x = -300 + k * 62 + e; g.box([x, 3.42, zb + .62], [.16, .09, .14], [250, 226, 170], MAT.lamp); if (r() < .8) for (let j = 0; j < 3; j++) g.box([x + 2.4 + j * .52, .24 + (j === 1 ? .46 : 0), zb + .5], [.25, .22, .42], [150, 126, 74]); }
    [[-338, [150, 154, 158]], [-271, [34, 44, 62]], [-207, [188, 186, 178]], [-166, [96, 24, 26]], [-92, [44, 46, 48]], [-31, [176, 178, 176]], [22, [60, 72, 58]]].forEach(([x, c], j) => pickup(g, [x + r() * 8, 0, z + r()], [j % 3 ? 1 : -1, 0], c));
    g.box([-128, 1.55, z + .4], [3.4, 1.15, 1.15], [206, 206, 200]); g.box([-128, 1.3, z + 1.56], [3.4, .1, .01], [120, 34, 34]); for (const x of [-127.2, -126.1]) wheel(g, [x, .4, z + 1.45], .4, .24, 'z'); g.box([-132.3, .62, z + .4], [1, .06, .08], STEEL);
    for (let k = 0; k < 7; k++) { const f = (k + .5) * .43, p = P(STRAIGHT + f * R, 29.5), i = P(STRAIGHT + f * R, 28.3); g.tube([p[0], 0, p[2]], [p[0], 6.6, p[2]], .08, .05, STEEL, 0, 6); g.tube([p[0], 6.6, p[2]], [i[0], 6.75, i[2]], .04, .04, STEEL, 0, 5); g.box([i[0], 6.68, i[2]], [.26, .06, .26], [255, 214, 150], MAT.lamp); } }
  const cells = [...split(g, 0, cast0, 0), ...split(g, cast0, cast1, 1), ...split(g, cast1, g.i.length, 0)]; return { ...g.done(), cells, lamps: new Float32Array(lamps) };
}

// Sorts a stretch of triangles by where they stand (90 m squares), so a frame draws only the squares it can see. cast: throws a shadow
function split(g, i0, i1, cast) {
  const by = new Map(), out = []; for (let k = i0; k < i1; k += 3) { const p = [0, 1, 2].map(j => g.v[g.i[k + j]]), xs = p.map(v => v[0]), zs = p.map(v => v[2]), big = Math.max(...xs) - Math.min(...xs) > 180 || Math.max(...zs) - Math.min(...zs) > 180, key = big ? 'big' : `${Math.floor((xs[0] + xs[1] + xs[2]) / 270)},${Math.floor((zs[0] + zs[1] + zs[2]) / 270)}`; if (!by.has(key)) by.set(key, []); by.get(key).push(g.i[k], g.i[k + 1], g.i[k + 2]); }
  let at = i0; for (const t of by.values()) { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; t.forEach((v, k) => { g.i[at + k] = v; for (let j = 0; j < 3; j++) { const x = g.v[v][j]; lo[j] = Math.min(lo[j], x); hi[j] = Math.max(hi[j], x); } }); out.push({ at, n: t.length, lo, hi, cast }); at += t.length; } return out;
}
// a wheel with sides to it (a tube has none). ax: the way the axle points
function wheel(g, c, r, w, ax, rim = [150, 152, 152], tire = [40, 38, 36]) {
  const o = ax === 'x' ? [w / 2, 0, 0] : [0, 0, w / 2], a = c.map((v, k) => v - o[k]), b = c.map((v, k) => v + o[k]);
  const M = MAT.wheel; g.tube(a, b, r, r, tire, M, 16); for (const [p, s] of [[a, -1], [b, 1]]) { const q = k => p.map((v, j) => v + (o[j] ? s * k : 0)); g.tube(p, q(.03), r, r * .82, tire, M, 16); g.tube(q(.03), q(.01), r * .82, r * .56, tire, M, 16); g.tube(q(.01), q(-.05), r * .56, r * .2, rim, M, 12); g.tube(q(-.05), q(.02), r * .2, 0, rim, M, 8); }
}
// anything on wheels is built along +u (forward) from a ground point; d: its heading
const cart = (g, o, d) => ({ P: (u, y, v) => [o[0] + d[0] * u - d[1] * v, y, o[2] + d[1] * u + d[0] * v], ax: Math.abs(d[0]) > .5 ? 'z' : 'x', box(u, y, v, hu, hy, hv, c, m = 0) { g.box(this.P(u, y, v), [hu, hy, hv], c, m, d); } });
// a car body: its side drawn as a convex outline [u, y], pulled in by `tuck` toward the top (the greenhouse), hw wide
function hull(g, P, pts, hw, col, m = 0, top = hw) {
  const ys = pts.map(p => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), W = y => hw + (top - hw) * (y - y0) / (y1 - y0), cu = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = (y0 + y1) / 2, O = P(0, 0, 0), dir = (u, y, v) => P(u, y, v).map((x, k) => x - O[k]);
  for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; for (const s of [-1, 1]) g.quad(P(cu, cy, s * W(cy)), P(a[0], a[1], s * W(a[1])), P(b[0], b[1], s * W(b[1])), P(b[0], b[1], s * W(b[1])), col, m, null, dir(0, (hw - top) / (y1 - y0), s));
    let n = [b[1] - a[1], a[0] - b[0]]; if (n[0] * ((a[0] + b[0]) / 2 - cu) + n[1] * ((a[1] + b[1]) / 2 - cy) < 0) n = [-n[0], -n[1]]; g.quad(P(a[0], a[1], -W(a[1])), P(b[0], b[1], -W(b[1])), P(b[0], b[1], W(b[1])), P(a[0], a[1], W(a[1])), col, m, null, dir(n[0], n[1], 0)); }
}
// four wheels set into dark arches in the sides
function axles(g, P, us, r, hw) { for (const u of us) for (const s of [-1, 1]) { const c = P(u, r, s * (hw - .10)), e = P(u, r + .03, s * (hw + .006)), f = P(u, r + .03, s * (hw - .2)); g.tube(f, e, r * 1.22, r * 1.22, [16, 16, 17], 0, 16); g.tube(e, P(u, r + .03, s * (hw + .005)), r * 1.22, 0, [12, 12, 13], 0, 16); wheel(g, c, r, .24, 'z'); } }
const SHADE = [30, 25, 18], DARK = [24, 30, 36], TRIM = [30, 31, 33];
// a pickup, 5.6 m long, and the ambulance that follows every field (Type I, 7.7 m); both face +u
function pickup(g, o, d, c) {
  const P = (u, y, v) => [o[0] + d[0] * u, y, o[2] + d[0] * v], roof = c.map(x => x * .96);
  g.quad(P(-.05, .045, 1), P(5.65, .045, 1), P(5.65, .045, -1), P(-.05, .045, -1), SHADE, MAT.leaf, null, [0, 1, 0]);
  hull(g, P, [[.05, .52], [5.45, .50], [5.56, .72], [5.5, 1.0], [4.1, 1.12], [.02, 1.12]], .97, c, 0, .93); hull(g, P, [[.2, .38], [5.3, .38], [5.3, .54], [.2, .54]], .84, TRIM);
  hull(g, P, [[1.92, 1.10], [4.22, 1.10], [3.42, 1.70], [2.10, 1.70]], .90, DARK, MAT.glass, .72); hull(g, P, [[2.06, 1.69], [3.46, 1.69], [3.36, 1.77], [2.14, 1.77]], .75, roof, 0, .68);
  for (const s of [-1, 1]) { g.tube(P(4.24, 1.1, s * .90), P(3.44, 1.7, s * .73), .035, .035, c, 0, 5); g.tube(P(1.9, 1.1, s * .90), P(2.08, 1.7, s * .73), .06, .05, c, 0, 5); g.tube(P(3.0, 1.1, s * .90), P(2.96, 1.7, s * .73), .035, .035, c, 0, 5); g.box(P(4.0, 1.2, s * 1.05), [.06, .08, .09], TRIM); g.box(P(5.5, .86, s * .72), [.05, .08, .17], [206, 208, 204]); g.box(P(.02, .92, s * .84), [.03, .12, .06], [130, 24, 22]); }
  g.box(P(.98, 1.125, 0), [.86, .006, .78], [22, 22, 23]); g.box(P(5.56, .58, 0), [.07, .09, .9], [120, 122, 122]); g.box(P(-.02, .56, 0), [.07, .08, .9], [120, 122, 122]); axles(g, P, [1.05, 4.62], .39, .97);
}
export function buildAmbulance() {
  const g = new Geo(), W = [222, 222, 216], O = [196, 62, 30], P = (u, y, v) => [u - 7.8, y, v], b = (u, y, v, hu, hy, hv, c, m = 0) => g.box(P(u, y, v), [hu, hy, hv], c, m);
  g.quad(P(-.1, .045, 1.25), P(7.8, .045, 1.25), P(7.8, .045, -1.25), P(-.1, .045, -1.25), SHADE, MAT.leaf, null, [0, 1, 0]);
  hull(g, P, [[.05, .56], [4.3, .56], [4.3, 2.78], [4.2, 2.86], [.1, 2.86], [0, 2.8]], 1.2, W, 0, 1.17); hull(g, P, [[4.3, .54], [7.55, .54], [7.68, .8], [7.6, 1.16], [6.2, 1.36], [4.3, 1.36]], .99, W, 0, .95); hull(g, P, [[.2, .38], [7.4, .38], [7.4, .56], [.2, .56]], .86, TRIM);
  hull(g, P, [[4.32, 1.34], [6.28, 1.34], [5.62, 2.0], [4.32, 2.0]], .93, DARK, MAT.glass, .80); hull(g, P, [[4.3, 1.99], [5.66, 1.99], [5.4, 2.1], [4.3, 2.1]], .84, W, 0, .76);
  for (const s of [-1, 1]) { g.tube(P(6.3, 1.34, s * .93), P(5.64, 2, s * .81), .04, .04, W, 0, 5); g.tube(P(5.16, 1.34, s * .93), P(5.1, 2, s * .81), .05, .05, W, 0, 5); g.quad(P(.1, 1.28, s * 1.206), P(4.22, 1.28, s * 1.206), P(4.22, 1.52, s * 1.204), P(.1, 1.52, s * 1.204), O, 0, null, [0, 0, s]); g.quad(P(4.34, .98, s * .985), P(7.4, .92, s * .985), P(7.4, 1.06, s * .985), P(4.34, 1.16, s * .985), O, 0, null, [0, 0, s]);
    g.quad(P(2.5, 1.68, s * 1.206), P(3.7, 1.68, s * 1.206), P(3.7, 2.3, s * 1.196), P(2.5, 2.3, s * 1.196), DARK, MAT.glass, null, [0, 0, s]); b(5.95, 1.45, s * 1.05, .06, .15, .08, TRIM); b(7.64, .96, s * .74, .04, .1, .16, [250, 246, 228], MAT.glow); }
  b(7.68, .94, 0, .03, .16, .5, TRIM); b(7.72, .6, 0, .08, .12, 1.0, [150, 152, 152]); b(4.36, 2.66, 0, .05, .08, .95, [200, 30, 30], MAT.glow); axles(g, P, [1.35, 6.62], .42, 1.0); for (const s of [-1, 1]) wheel(g, P(1.35, .42, s * 1.08), .42, .26, 'z'); return g.done();
}
// a slack rope along x from 0 to 1; whoever draws it stretches it between two hands
export function buildRope() { const g = new Geo(), q = k => [k / 10, -.10 * Math.sin(k / 10 * Math.PI), 0]; for (let k = 0; k < 10; k++) g.tube(q(k), q(k + 1), .009, .009, [120, 98, 66], 0, 5); return g.done(); }
// a farm tractor at its real size (4.9 x 2.6 x 2.9 m); u = 0 is the hitch
function tractor(g, o, d) {
  const f = cart(g, o, d), G = [150, 58, 34], Y = [188, 186, 178], K = [34, 34, 34];
  for (const s of [-1, 1]) { wheel(g, f.P(1.1, .83, s * .98), .83, .48, f.ax, Y); wheel(g, f.P(3.86, .62, s * .95), .62, .42, f.ax, Y); f.box(1.05, 1.74, s * .98, .62, .05, .27, G); f.box(.5, 1.45, s * .98, .05, .3, .27, G); }
  f.box(2.4, .85, 0, 1.9, .22, .3, K); f.box(3.45, 1.5, 0, 1.1, .36, .4, G); f.box(3.35, 1.9, 0, 1, .06, .33, G); f.box(4.57, 1.45, 0, .03, .34, .36, K); f.box(3.45, 1.32, 0, 1.12, .04, .41, Y);
  f.box(4.72, .8, 0, .16, .2, .45, K); f.box(1.45, 1.4, 0, .72, .25, .62, K); f.box(1.45, 2.12, 0, .7, .55, .68, [24, 30, 36], MAT.glass); f.box(1.4, 2.8, 0, .86, .12, .78, G);
  for (const u of [.76, 2.14]) for (const s of [-.68, .68]) f.box(u, 2.15, s, .04, .58, .04, K);
  g.tube(f.P(2.6, 1.9, .46), f.P(2.6, 2.95, .46), .05, .05, K, 0, 6);
}
// a 60 inch pine wreath facing the track: 340 sprigs, because the ragged outline is what says pine
function wreath(g, c) {
  const H = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }, at_ = (a, b, z) => [c[0] - a, c[1] + b, c[2] - z], M = .5, RED = [172, 24, 30];
  for (let j = 0; j < 20; j++) { const p = k => at_(Math.cos(k / 20 * 6.2832) * M, Math.sin(k / 20 * 6.2832) * M, 0); g.tube(p(j), p(j + 1), .15, .15, [16, 34, 20], MAT.leaf, 6); }
  for (let k = 0; k < 340; k++) {
    const f = k * 2.39996, t = H(k) * 6.2832, l = .17 + .10 * H(k + 7), cr = Math.cos(t), z0 = Math.abs(Math.sin(t)) * .10, w = .022 + .012 * H(k + 3), R0 = M + cr * .10, R1 = M + cr * (.10 + l), f1 = f + (H(k + 11) - .5) * .9 * l / M, p0 = q => at_(Math.cos(f + q / R0) * R0, Math.sin(f + q / R0) * R0, z0), p1 = at_(Math.cos(f1) * R1, Math.sin(f1) * R1, z0 * (1 + l * 5) + .02), s = .7 + .6 * H(k + 5);
    g.quad(p0(-w), p0(w), p1, p1, [34 * s, 70 * s, 38 * s], MAT.leaf, null, [-Math.cos(f) * .5, .35 + Math.sin(f) * .5, -.6]);
  }
  for (let k = 0; k < 16; k++) { const f = k * 2.39996 + .4, R1 = M + (H(k + 40) - .5) * .26; g.ball(at_(Math.cos(f) * R1, Math.sin(f) * R1, .2), [.045, .045, .045], RED, 0, 6); }
  for (let k = 0; k < 30; k++) { const f = k * 2.39996 + 1.1, R1 = M + (H(k + 60) - .5) * .36; g.ball(at_(Math.cos(f) * R1, Math.sin(f) * R1, .21), [.018, .018, .018], [255, 214, 140], MAT.glow, 4); }
  const y = -M - .02, F = [0, .25, -1], DK = [128, 14, 20];   // the bow
  for (const s of [-1, 1]) { g.quad(at_(s * .03, y - .05, .29), at_(s * .30, y - .13, .26), at_(s * .30, y + .15, .26), at_(s * .03, y + .05, .29), RED, 0, null, F); g.quad(at_(s * .09, y - .02, .295), at_(s * .25, y - .06, .27), at_(s * .25, y + .08, .27), at_(s * .09, y + .03, .295), DK, 0, null, F); g.quad(at_(s * .01, y - .03, .26), at_(s * .20, y - .52, .24), at_(s * .08, y - .58, .24), at_(s * -.04, y - .04, .26), RED, 0, null, F); }
  g.ball(at_(0, y, .30), [.05, .05, .05], DK, 0, 6);
}
function finishPole(g, p) {   // seven meters in one meter bands, a gold ball, and the tall mirror the riders look for
  for (let j = 0; j < 7; j++) g.box([p[0], j + .5, p[2]], [.11, .5, .11], [WHITE, [150, 30, 36], [40, 80, 138]][j % 3]); g.ball([p[0], 7.2, p[2]], [.24, .24, .24], [190, 146, 58], 0, 12);
  g.box([p[0] + .62, 1.3, p[2] + .03], [.22, 1.2, .05], [30, 58, 44]); g.quad([p[0] + .80, .2, p[2] - .06], [p[0] + .44, .2, p[2] - .06], [p[0] + .44, 2.42, p[2] - .02], [p[0] + .80, 2.42, p[2] - .02], [120, 130, 140], MAT.glass, [[0, 0], [.9, 0], [.9, 1], [0, 1]], [0, .1, -1]);
}

// the starting gate, in its own frame: x forward (the stalls end at 0), z = w. Dark steel: only the numbers and the doors are bright
export function buildGate() {
  const g = new Geo(), w0 = postW(0) - 0.66, D = 1.32, z1 = w0 + 6 * D, xc = -1.6, S = [56, 68, 80], PAD = [30, 78, 56], ALU = [140, 142, 142];
  for (const x of [-.1, -3.1]) { for (const y of [3.2, 4.0]) g.box([x, y, (w0 + z1) / 2], [.07, .06, (z1 - w0) / 2 + .1], S); for (let k = 0; k < 12; k++) { const a = w0 + k * D / 2; g.tube([x, k % 2 ? 4 : 3.2, a], [x, k % 2 ? 3.2 : 4, a + D / 2], .035, .035, S, 0, 5); } }
  for (let k = 0; k <= 6; k++) { const z = w0 + k * D;
    for (const x of [-.1, -3.1]) g.box([x, 1.72, z], [.07, 1.48, .07], S); for (const y of [3.24, 4]) g.box([xc, y, z], [1.5, .05, .05], S);
    g.box([-1.7, 1.18, z], [1.25, .36, .12], PAD); g.box([-1.7, .72, z], [1.3, .04, .17], [60, 62, 64]); g.box([-1.7, .30, z], [1.45, .14, .10], ALU);   // the pad, the ledge a man stands on, the steel it rides on
    for (let j = 0; j < 9; j++) g.box([-2.6 + j * .22, 1.95, z], [.012, .4, .012], S); g.box([-1.72, 2.36, z], [1, .025, .025], S); }
  for (const [z, s] of [[w0 - .42, -1], [z1 + .72, 1]]) { for (const x of [-.5, -2.7]) wheel(g, [x, .52, z], .52, .3, 'z', S, [52, 48, 44]); g.box([xc, 1.12, z], [1.55, .05, s < 0 ? .3 : .5], S); g.box([xc, .8, z], [1.2, .12, .12], S); g.box([-2.4, 1.42, z], [.4, .25, .26], S); for (const x of [-.4, -2.8]) g.tube([x, 1.15, z + s * (s < 0 ? .25 : .4)], [x, 3.25, z - s * (s < 0 ? .32 : .62)], .045, .045, S, 0, 6); }
  for (let k = 0; k < 6; k++) { const z = w0 + (k + .5) * D, c = hex(TOWEL[k]); for (const [x, s] of [[.02, 1], [-3.22, -1]]) { g.box([x, 3.6, z], [.05, .3, .27], c); g.quad([x + s * .06, 3.33, z + s * .25], [x + s * .06, 3.33, z - s * .25], [x + s * .06, 3.87, z - s * .25], [x + s * .06, 3.87, z + s * .25], [255, 255, 255], MAT.ink, [[k / 6, 1], [(k + 1) / 6, 1], [(k + 1) / 6, 0], [k / 6, 0]], [s, 0, 0]); } }
  const y0 = 3.26, z = w0 - .1; g.quad([-.2, y0, z], [-3, y0, z], [-3, y0 + .68, z], [-.2, y0 + .68, z], WHITE, MAT.sign, uvOf(SIGN.gate), [0, 0, -1]);
  tractor(g, [xc, 0, z1 + 1.35], [0, 1]); g.box([xc, .62, z1 + 1.1], [.08, .06, .5], S);   // hitched to the outside end, ready to pull it clear
  return g.done();
}
export function buildDoor() {   // half a front door: white padding below, bars above
  const g = new Geo(), S = [56, 68, 80]; g.box([0, .95, .3], [.035, .40, .285], [112, 113, 110]); for (const y of [.53, 1.38, 2.62]) g.box([0, y, .3], [.025, .025, .3], S); for (let j = 0; j < 6; j++) g.box([0, 2, .03 + j * .108], [.012, .62, .012], S); return g.done();
}

// the crowd: [x, y, z, r, g, b, seed, size] each
// Real crowds are mostly dark and washed-out: jackets, denim, white shirts, and here and there one loud color.
const WEAR = [[34, 36, 42], [34, 36, 42], [48, 50, 56], [26, 34, 56], [26, 34, 56], [58, 72, 96], [72, 88, 112], [92, 94, 96], [128, 128, 126], [176, 176, 172], [198, 196, 190], [198, 196, 190], [120, 104, 84], [86, 70, 56], [70, 78, 58], [66, 34, 38], [206, 150, 158], [222, 206, 198], [160, 188, 206], [226, 220, 206], [204, 184, 132]];
const LOUD = [[164, 34, 36], [30, 74, 150], [206, 160, 46], [36, 104, 66], [98, 54, 120], [196, 96, 40]];
export function buildCrowd(n = 1) {
  const r = mulberry32(77), out = [], S = STAND, G = () => (r() + r() + r() + r() - 2) * .87;
  // tone and sit belong to the party, with a few who don't go along; one in twenty is a kid
  const put = (x, y, z, sit, tone) => { const t = r() < .42 ? tone : r(), c = t < .12 ? LOUD[(r() * LOUD.length) | 0] : WEAR[Math.min(WEAR.length - 1, ((t - .12) / .88 * WEAR.length + r() * 3) | 0)], k = .58 + r() * .62, kid = r() < .05; out.push(x, y, z, c[0] * k / 255, c[1] * k / 255, c[2] * k / 255, r(), (kid ? .62 + r() * .18 : 1 + G() * .055) * (sit ? -1 : 1)); };
  // the seats: parties of one to seven, and bald patches where nobody bought
  const holes = Array.from({ length: 5 }, () => [S.x0 + r() * (S.x1 - S.x0), r() * S.rows, 1.2 + r() * 3.2]);
  for (let k = 0; k < S.rows; k++) for (let x = S.x0 + 1 + r() * 2; x < S.x1 - 1;) {
    const m = [1, 2, 2, 2, 3, 3, 4, 4, 5, 7][(r() * 10) | 0], tone = r(), sit = r() < .74;
    if (r() < .985 - k / S.rows * .10) for (let j = 0; j < m; j++) { const X = x + j * .5 / n * (.92 + r() * .2); if (X < S.x1 - 1 && ((X - S.x0) % 27.5) >= 1.5 && !holes.some(h => ((X - h[0]) / h[2]) ** 2 + ((k - h[1]) / h[2] * 1.4) ** 2 < 1)) put(X, S.y0 + k * S.dy, S.z0 + k * S.dz + .58 + r() * .28, r() < .88 ? sit : !sit, tone); }
    x += m * .5 / n + (r() < .12 ? .5 : .06);
  }
  // the rail: knots two and three deep, touching, then bare fence; thickest at the wire
  for (let x = -285; x < 145;) { const m = 2 + ((r() * r() * 9) | 0), tone = r(), w = m * .3; if (r() < .42 + .55 * Math.exp(-((x / 85) ** 2))) for (let j = 0; j < m; j++) { const deep = r() < .55 ? 0 : r() < .7 ? 1 : 2; put(x + w * (j + .5) / m * 1.6 + (r() - .5) * .22, .03, WIDTH + 3.45 + deep * .62 + r() * .28, false, tone); } x += w * 1.6 + .25 + r() * r() * 5; }
  for (let k = 0; k < 170; k++) { const x = -280 + r() * 420, tone = r(), z = WIDTH + 6 + r() * 7; put(x, .03, z, false, tone); if (r() < .6) put(x + .5 + r() * .2, .03, z + r() * .3, false, tone); }   // and the ones walking about behind
  for (let k = 0; k < 34; k++) { const x = -330 + r() * 410, tone = r(); put(x, .03, -2 * 128 - WIDTH - 5 - r() * 7, false, tone); if (r() < .5) put(x + .6 + r() * .3, .03, -2 * 128 - WIDTH - 6 - r() * 5, false, tone); }   // stable hands
  return new Float32Array(out);
}

// the woods: photographed treelines (img/downs/woods-*.webp, one for each sky, docs/race-realism.md), stood up as two winding
// walls behind the track, with single crowns cut out of the same picture in front of them so they slide past each other.
// A vertex: [x, y, z, how far to the side of it in meters (crowns turn to the camera)], [meters along the picture, meters up it, brightness,
// kind: 0 a wall, 1 + which corner of a crown]. The end of the list is the shade they lay on the grass. WOOD_H: how tall the picture is.
const WOOD_H = 26;
export function buildWoods() {
  const r = mulberry32(4711), out = [], T = 2 * STRAIGHT + TURN, runs = [[-70, STRAIGHT + 14, 44], [STRAIGHT + 14, STRAIGHT + TURN + 86, 31], [T + 22, LAP - 71, 34]];
  const wall = (s0, s1, w, k, u0, dir, lum, wind) => { const at_ = s => { const q = P(s, w + wind * Math.sin(s * .21 + u0) + wind * .7 * Math.sin(s * .083 + u0 * 2)); return [...q, 0]; }; for (let s = s0, u = u0; s < s1; s += 4) { const e = Math.min(s1, s + 4), A = at_(s), B = at_(e), du = dir * Math.hypot(B[0] - A[0], B[2] - A[2]) / k, v = (p, uu, y) => out.push(p[0], y * k - .15, p[2], 0, uu, y, lum, 0); v(A, u, 0); v(B, u + du, 0); v(B, u + du, WOOD_H); v(A, u, 0); v(B, u + du, WOOD_H); v(A, u, WOOD_H); u += du; } };
  runs.forEach(([a, b, w], j) => { wall(a - 14, b + 6, WIDTH + w + 34, 1.32, 61 + j * 40, -1, .80, 3); wall(a, b, WIDTH + w, 1, 12 + j * 53, 1, 1, 2.2); });
  // the crowns: anywhere from a bush to a young tree, thickest where the long lenses look
  const crown = (s, w, h) => { const p = P(s, w), wd = h * (.62 + r() * .5), u = r() * 190, k = .8 + r() * .35, y0 = r() * 1.5, lum = .86 + r() * .3, c = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]; c.forEach(([x, y]) => out.push(p[0], y * h - .12, p[2], x * wd, u + x * wd / k, y0 + y * h / k, lum, 1 + (x > 0 ? 1 : 0) + y * 2)); };
  runs.forEach(([a, b, w], j) => { for (let s = a; s < b; s += 7 + r() * 13) crown(s, WIDTH + w - 4 - r() * 6, 3 + r() * r() * 5); });
  for (const [x, z] of [[-300, -95], [-292, -88], [-40, -92], [70, -99], [-110, -84]]) { const n0 = out.length; crown(0, 0, 4 + r() * 2); for (let k = n0; k < out.length; k += 8) { out[k] = x; out[k + 2] = z; } }
  const trees = out.length / 8;
  for (const [a, b, w] of runs) for (let s = a; s < b; s += 8) { const e = Math.min(b, s + 8), q = [[s, 1], [e, 1], [e, 0], [s, 1], [e, 0], [s, 0]]; for (const [S, k] of q) { const p = P(S, WIDTH + w + (k ? 3 : -13)); out.push(p[0], .05, p[2], 0, S, k, 1, 0); } }   // the shade at their feet
  return { v: new Float32Array(out), trees, shade: out.length / 8 - trees };
}

// ------------------------------------------------------------------ shaders
// Light in real proportions (sun about 4 times the sky at noon), shade that takes the sky's blue, warm light coming back
// up off the dirt, the sun's shadow map for everything near the pack and closed-form shade for what never moves (the
// roof, both rails), air that ends in the sky's own color, and the curve a TV camera draws. Alpha = how far away
// (downsLens.js), 0 on a horse. The why and the numbers: docs/race-realism.md.
const LIGHT = `
uniform vec3 uSun,uSunC,uAmbT,uAmbH,uAmbB,uFog,uGlowC,uEye; uniform float uFogD,uSnow,uNight,uTime,uExp,uSoft,uToe,uKnee,uCloud,uCloudO; uniform highp sampler2DShadow uShMap; uniform mat4 uLVP,uLM[4]; uniform vec3 uLd[4],uLc[4]; uniform sampler2D uNoise,uEnv; uniform float uEnvY; uniform vec3 uEnvG; float gVis=1.;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float lane(vec2 p){ return length(vec2(max(abs(p.x+96.)-234.,0.),p.y+128.))-128.; }
float packVis(vec3 p,vec3 n,float push,float bias){ vec3 s=(uLVP*vec4(p+n*push,1.)).xyz*.5+.5; vec2 e=abs(s.xy-.5); if(max(e.x,e.y)>.495||s.z>1.) return 1.;
 float a=6.2832*ign(gl_FragCoord.xy),v=0.; for(int i=0;i<4;i++){ float f=float(i); v+=texture(uShMap,vec3(s.xy+sqrt((f+.5)/4.)*vec2(cos(a+f*2.4),sin(a+f*2.4))*uSoft,s.z-bias)); } return mix(v*.25,1.,smoothstep(.44,.495,max(e.x,e.y))); }
float bar(float x,float h,float s){ return 1.-smoothstep(h-s,h+s,abs(x)); }
float fixedVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); vec2 r=p.xz+d*(25.6-p.y); float v=1.; if(p.y<25.) v=1.-smoothstep(-.3,.3,r.y-35.)*(1.-smoothstep(73.6,74.4,r.y))*step(abs(r.x+70.),168.); return v; }
float railVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); float w=lane(p.xz+d*(1.07-p.y)),a=max(fwidth(w),.02); return (1.-bar(w+.4,.13,a)*.9)*(1.-bar(w-22.4,.13,a)*.9)*(1.-bar(w+24.,.13,a)*.9); }
vec3 amb(vec3 n){ return n.y>0.?mix(uAmbH,uAmbT,n.y):mix(uAmbH,uAmbB,-n.y); }
// what shines back from direction d: the photographed sky, blurred by lod, and the lit ground under the horizon
vec3 env(vec3 d,float lod){ float el=asin(clamp(d.y,-1.,1.)); vec3 c=pow(textureLod(uEnv,vec2(atan(d.x,-d.z)*.1591549+uEnvY,1.-clamp(el,.002,1.045)/1.0472),lod).rgb,vec3(2.2))*uEnvG; return mix(uAmbB*1.2,c,smoothstep(-.10,.06,d.y)); }
vec3 air(vec3 c,vec3 p){ vec3 v=p-uEye; float d=length(v); v/=d; vec3 e=exp(-d*uFogD*vec3(.85,1.,1.25)); return c*e+(uFog+uGlowC*pow(max(dot(v,uSun),0.),8.))*(1.-e); }
// the shade of drifting clouds, day and evening
float cloud(vec3 p){ if(uCloud<=0.) return 1.; vec2 q=(p.xz+uSun.xz/max(uSun.y,.25)*(500.-p.y))*.0011+uTime*vec2(.0094,.0034)+uCloudO; return mix(1.,.45,uCloud*smoothstep(.62,.72,textureLod(uNoise,q,1.).r)); }
// night: 32 masts a row; how much of their light gets here (bright pools that zigzag from rail to rail, nothing past the outside fence)
float along(vec2 p){ vec2 q=abs(p+vec2(96.,128.)); return min(q.x,234.)+atan(max(q.x-234.,0.),q.y+.001)*128.; }
float reach(vec3 p){ float w=lane(p.xz),c=cos(along(p.xz)*.115536); return (.035+.965*exp(-pow(max(0.,abs(w-8.)-14.)/9.,2.)))*(1.+.24*c*(2.*smoothstep(0.,22.,w)-1.)); }
// at night: the lamps over the shed row, and the road lights round the far turn
vec3 porch(vec3 p){ float k=0.; if(p.z<-281.&&p.x>-326.&&p.x<96.){ vec3 d=vec3(mod(mod(p.x+331.,62.)-31.,15.2)-7.6,p.y-3.2,p.z+290.2); k=1.5/(1.+dot(d,d)*.30); }
 else if(p.x<-338.){ vec2 q=-(p.xz+vec2(330.,128.)); float r=length(q),f=atan(q.x,q.y); f-=(floor(f/.43)+.5)*.43; vec3 d=vec3(f*r,(p.y-6.)*.6,r-156.5); k=1.1/(1.+dot(d,d)*.035); } return vec3(1.,.62,.30)*k*step(.5,uNight); }
vec3 lamps(vec3 p,vec3 n,float wrap,float push,float bias,bool map){ vec3 s=vec3(0.); float a=6.2832*ign(gl_FragCoord.xy); gVis=0.;
 for(int i=0;i<4;i++){ float nl=dot(n,uLd[i])*(1.-wrap)+wrap,v=1.; vec3 q=(uLM[i]*vec4(p+n*push,1.)).xyz*.5+.5; vec2 e=abs(q.xy-.5);
  if(map&&nl>0.&&max(e.x,e.y)<.48&&q.z<1.){ vec2 r=vec2(cos(a),sin(a))*uSoft,o=vec2(float(i&1),float(i>>1)); v=.25*(texture(uShMap,vec3((q.xy+r+o)*.5,q.z-bias))+texture(uShMap,vec3((q.xy-r+o)*.5,q.z-bias))+texture(uShMap,vec3((q.xy+vec2(-r.y,r.x)*.6+o)*.5,q.z-bias))+texture(uShMap,vec3((q.xy+vec2(r.y,-r.x)*.6+o)*.5,q.z-bias))); a+=.8; }
  s+=uLc[i]*max(nl,0.)*v; if(i==0) gVis=v; } float h=reach(p); gVis*=h; return s*h; }
// everything that comes straight from the sun or the lamps. gVis: how much of it gets through, for the highlights
vec3 beam(vec3 p,vec3 n,float wrap,float push,float bias,float own){ if(uNight>.5) return lamps(p,n,wrap,push,bias,true);
 float nl=dot(n,uSun)*(1.-wrap)+wrap; gVis=fixedVis(p)*cloud(p)*own; if(gVis>.01) gVis*=packVis(p,n,push,bias); return uSunC*max(nl,0.)*gVis; }
// a camera's curve: a toe for real blacks, a long shoulder for whites. In the dark the eye goes blue.
vec3 tv(vec3 c){ if(uNight>.5){ float y=dot(c,vec3(.10,.45,.45)); c=mix(y*vec3(.60,.85,1.30),c,smoothstep(0.,.05,y)); } vec3 v=pow(max(c*uExp,0.),vec3(.545)); v=v*v*(1.+uToe)/(v+uToe); float w=1.02-uKnee; return mix(v,uKnee+w*(1.-exp(-(v-uKnee)/w)),step(uKnee,v)); }
vec3 finish(vec3 c,vec3 p){ return tv(air(c,p)); }
float far(){ return 1./(1.+20.*gl_FragCoord.w); }`;
const LIGHTV = `uniform vec3 uSun; uniform float uHard;`;
const VLIGHT = `uniform vec3 uSun,uEye; uniform float uTime; float fixedVis(vec3 p){ vec2 d=uSun.xz/max(uSun.y,.08); vec2 r=p.xz+d*(25.6-p.y); float v=1.; if(p.y<25.) v=1.-smoothstep(-.3,.3,r.y-35.)*(1.-smoothstep(73.6,74.4,r.y))*step(abs(r.x+70.),168.); return v; }`;
// a bone is half an angle and half a slide (downsHorse.js): summed by weight they bend a joint without pinching it
const BONE = `uniform vec4 uB[40]; vec2 turn(vec2 r,vec2 p){ return vec2(r.x*p.x-r.y*p.y,r.y*p.x+r.x*p.y); }
vec4 bend(uvec4 b,vec4 w){ vec4 s=uB[b.x]*w.x+uB[b.y]*w.y+uB[b.z]*w.z+uB[b.w]*w.w; float k=1./dot(s.xy,s.xy); return vec4(s.x*s.x-s.y*s.y,2.*s.x*s.y,2.*turn(s.xy,s.zw))*k; }
// no two horses are built alike: barrel width, tuck of the belly, crest and size of the head. leg: 4 and up is the trunk; h: how high up the leg
uniform vec4 uBody; vec3 build(vec3 q,float leg,float h){ float t=leg<3.5?smoothstep(.60,.95,h):1.,tr=t*smoothstep(1.05,.75,q.x)*smoothstep(-1.15,-.95,q.x); q.z*=1.+(uBody.x-1.)*tr;
 q.y-=uBody.y*tr*smoothstep(1.25,.85,q.y)*smoothstep(-.55,-.2,q.x)*smoothstep(.6,.2,q.x); q.y+=uBody.z*smoothstep(.6,.85,q.x)*smoothstep(1.15,.95,q.x)*smoothstep(1.45,1.7,q.y);
 float k=1.+(uBody.w-1.)*smoothstep(1.08,1.22,q.x)*step(1.2,q.y)*t; q.xy=vec2(1.193,1.665)+(q.xy-vec2(1.193,1.665))*k; q.z*=k; return q; }`;
// a horse's coat: the sun runs along the hair in one hard pale streak and one wide brown one (Scheuermann), broken up hair by
// hair, and the sky lies on whatever is turned up to it. Diffuse first: a coat is dark, and it is the light on it that isn't
const COAT = `vec2 turn(vec2 r,vec2 p){ return vec2(r.x*p.x-r.y*p.y,r.y*p.x+r.x*p.y); }
float lobe(vec3 n,vec3 T,vec3 H,float al,float ac){ vec3 B=normalize(cross(n,T)); T=cross(B,n); float nh=max(dot(n,H),.05),a=dot(T,H)/al,b=dot(B,H)/ac; return exp(-(a*a+b*b)/(nh*nh)); }
vec3 coat(vec3 b,vec3 n,vec3 V,vec3 T,vec3 L,float vis,float ao,float hair,float wet,float dry,float k,float gl){ T=normalize(T-n*dot(T,n)); vec3 Bt=cross(n,T),m=normalize(n+Bt*hair*.55+T*hair*.18),H=normalize(uSun+V); float nl=max(dot(n,uSun),0.),nv=max(dot(n,V),0.);
 float r1=lobe(m,normalize(T+n*(.06+.30*hair)),H,mix(.17,.10,wet),mix(.46,.26,wet)),r2=lobe(m,normalize(T-n*(.14-.30*hair)),H,.42,.80);
 vec3 c=b*(amb(n)*ao+L*mix(1.,ao,.45)); c+=uSunC*vis*sqrt(nl)*dry*ao*k*gl*(vec3(1.,.95,.88)*mix(.040,.095,wet)*r1*(1.+1.8*hair)+b*.42*r2);
 float g=pow(1.-nv,5.),F=(.018+.28*g)*dry*ao*mix(1.,1.35,wet)*mix(.55,1.,gl)*(.18+.82*smoothstep(-.45,.35,n.y)); c+=env(reflect(-V,m),mix(5.2,3.2,wet))*F; return c+b*amb(n)*pow(1.-nv,3.)*.7*(1.-wet)*dry; }`;   // short hair glows at the rim, plastic doesn't
const NEAR = `layout(location=0) in vec3 aA; layout(location=1) in float aI; layout(location=2) in vec3 aB; layout(location=3) in vec3 aC; uniform mat4 uVP,uM[6]; uniform vec4 uW[6],uS[2]; uniform float uTime;
#define I (gl_InstanceID+int(aI))
vec3 folk(vec3 n){ vec4 w=uW[I],s=uS[int(aI)]; vec3 q=aA*2.4+aB*s.x*w.x+aC*s.y*w.y; q.x+=w.z*q.y; return q+n*.005*(.5+.5*sin(uTime*1.7+w.w*40.))*smoothstep(.95,1.2,q.y)*(1.-smoothstep(1.4,1.5,q.y)); }`;
export const SH = {
  world: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in float aM; layout(location=3) in vec3 aC; layout(location=4) in vec2 aU;
uniform mat4 uVP,uModel; out vec3 vP,vN,vC; out vec2 vU; flat out int vM;
void main(){ vec4 p=uModel*vec4(aP,1.); vP=p.xyz; vN=mat3(uModel)*aN; vC=pow(aC,vec3(2.2)); vU=aU; vM=int(aM+.5); gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vN,vC; in vec2 vU; flat in int vM; out vec4 o; uniform float uSlit,uFine; uniform sampler2D uSign,uTote,uInk,uGrass,uRun,uHar; ${LIGHT}
void main(){ vec3 n=normalize(vN), b=vC; vec3 V=normalize(uEye-vP); float ao=1.,vis=1.,spec=0.; vec4 out4;
 if(vM==1){ float w=vU.y,s=vU.x; vec2 q=vec2(s,w); vec4 g=texture(uNoise,q*vec2(.0035,.11)), g2=texture(uNoise,q*vec2(.07,.19)); vec2 e=normalize(vec2(max(abs(vP.x+96.)-234.,0.)*sign(vP.x+96.),vP.z+128.)),f=vec2(e.y,-e.x);
   // where they run is trodden to pieces, the rest still shows the harrow (downsGround.js); each is laid twice, unevenly, so the square never shows
   float path=smoothstep(-.35,.45,smoothstep(.2,1.6,w)*(1.-smoothstep(8.,13.5,w))*1.3-.45+(g2.r-.5)*1.5+(g.b-.5)*.8), z=smoothstep(.35,.65,g2.g+(g.r-.5)*.6); vec2 u=q/5.,gx=dFdx(u),gy=dFdy(u); u+=step(.5,z+(texture(uNoise,q*.9).a-.5)*.25)*vec2(.37,.61); vec4 t=vec4(0.); float px=length(fwidth(q)),low=0.; if(path>.02){ t+=textureGrad(uRun,u,gx,gy)*path; low+=textureLod(uRun,u,5.).a*path; } if(path<.98){ t+=textureGrad(uHar,u,gx,gy)*(1.-path); low+=textureLod(uHar,u,5.).a*(1.-path); } float pit=t.a-low;
   float damp=smoothstep(.40,.70,g.r*.55+g2.r*.45); vec3 dry=vec3(.118,.082,.052),wet=vec3(.058,.039,.024); b=mix(dry,wet,clamp(damp*.42+path*.16+(g.b-.5)*.5-.02,0.,1.)); b*=.50+1.00*t.r; b*=1.+(.09*sin(w*13.1+g2.g*3.)+.06*sin(w*29.+g2.b*4.))*(1.-smoothstep(.05,.16,fwidth(w)))*(1.-.7*path)+.10*(g2.a-.5);   // the harrow's wide passes
   float edge=smoothstep(.45,.95,w+(g2.b-.5)*.9); b=mix(vec3(.165,.125,.085)*(.45+1.1*t.r),b,edge); b*=.88+.24*g.g;
   vec2 sl=(t.gb-.5)*3.*(1.-.55*smoothstep(.01,.06,px)); vec3 S=uNight>.5?uLd[0]:uSun; vec2 d=vec2(dot(S.xz,f),dot(S.xz,e)); float dl=max(length(d),.05),ds=S.y/dl; d/=dl; float shd=1.;   // each clod's own shadow
   if(uFine>.5&&px<.04) for(int i=1;i<4;i++){ float m=.018*float(i*i)*.5+.010; vec2 o_=u+d*m/5.; float h=path>.5?textureLod(uRun,o_,0.).a:textureLod(uHar,o_,0.).a; shd*=1.-.55*smoothstep(0.,.012,(h-t.a)*.12-m*ds)*(1.-smoothstep(.02,.04,px)); }
   n=normalize(vec3(-sl.x,1.,-sl.y)); n=vec3(f.x*n.x+e.x*n.z,n.y,f.y*n.x+e.y*n.z);
   ao=clamp(1.+pit*3.2,.35,1.12); if(uSlit>.5){ float k=texture(uNoise,vec2(.31,w*.21)).g*.45+texture(uNoise,vec2(.77,w*1.3)).b*.35+texture(uNoise,vec2(.13,w*4.1)).a*.2; n=vec3(0.,1.,0.); ao=1.; vis=1.; b=mix(vec3(.17,.125,.090),vec3(.36,.29,.22),smoothstep(.30,.70,k+.03*(texture(uNoise,q*vec2(.02,3.)).r-.5))); } b=mix(b,vec3(.72,.75,.80)*(.8+.4*t.r),uSnow*.62*smoothstep(.42,.66,g2.g*.5+g.r*.3+(t.a-.5)*.9)*(1.-path*.75)); vis=(uNight>.5?1.:railVis(vP))*shd; }
 else if(vM==2){ vec2 q=vP.xz; vec4 t=texture(uGrass,q*.55), t2=texture(uGrass,q.yx*.13+.2), g=texture(uNoise,q*.006), g2=texture(uNoise,q*.06); float ln=lane(q), crs=step(-24.2,ln)*step(ln,-6.8), mow=mix(.5,smoothstep(.44,.56,abs(fract(ln/4.8+.012*g2.r)-.5)*2.),crs);
   float l=(t.r-.5)*.9+(t2.r-.5)*.8; vec3 lo=vec3(.036,.055,.020),hi=vec3(.098,.132,.054); b=mix(lo,hi,clamp(.42+l+.20*(g.r-.5)*2.+.20*(mow-.5),0.,1.2)); b=mix(b,vec3(.105,.085,.045),smoothstep(.50,.80,g.g*.55+g2.g*.45)*.38); b*=mix(vec3(.72,.80,.86),vec3(1.28,1.18,.98),smoothstep(.3,.7,texture(uNoise,q*.0017+.3).r));   // tired patches, and the slow drift a big lawn has
   if(q.y<20.) b=mix(b,vec3(.105,.078,.046)*(.6+.8*t.r),.85*smoothstep(14.,24.,ln-22.+(g2.r-.5)*8.));   // leaf litter under the wood
   b=mix(b,vec3(.155,.108,.070),.55*smoothstep(1.1,0.,abs(ln-11.)-11.4+(g2.g-.5)*1.4));   // dirt thrown over the rail
   n=normalize(vec3((t.g-.5)*1.1,1.,(t.b-.5)*1.1)); ao=.62+.55*t.a; vis=uNight>.5?1.:railVis(vP);
   b=mix(b,vec3(.72,.77,.85)*(.88+.24*t2.r),uSnow*smoothstep(.10,.28,g.r*.4+g2.g*.4+t.r*.12)); }
 else if(vM==3){ vec2 q=vP.xz*.08; vec3 r=vec3(texture(uNoise,q+uTime*.01).r-.5,0.,texture(uNoise,q.yx-uTime*.012).g-.5); n=normalize(vec3(0.,1.,0.)+r*.22); float f=.03+.97*pow(1.-max(dot(n,V),0.),4.); vec3 R=reflect(-V,n); b=mix(vec3(.02,.03,.03)*(uAmbT+uSunC*.2),mix(uFog,uAmbT,smoothstep(0.,.5,R.y)),f); float sp=pow(max(dot(R,uSun),0.),220.); o=vec4(finish(b+uSunC*sp*6.,vP),far()); return; }
 else if(vM==4){ o=vec4(finish(b*(1.1+uNight*7.),vP),far()); return; }
 else if(vM==11){ o=vec4(uNight>.5?min(vec3(1.),vC*1.1):finish(vec3(.30,.31,.32)*(amb(n)+uSunC*max(dot(n,uSun),0.)),vP),far()); return; }
 else if(vM==5) b=pow(texture(uSign,vU).rgb,vec3(2.2))*.8;
 else if(vM==6){ vec3 t=pow(texture(uTote,vU).rgb,vec3(2.2)); vec2 L=fract(vU*vec2(192.,62.))-.5; t*=mix(1.,smoothstep(.62,.25,length(L))*1.7,1.-smoothstep(.2,.7,fwidth(vU.x*192.))); o=vec4(finish(t*mix(1.5,1.1,uNight)+vec3(.004),vP),far()); return; }
 else if(vM==10){ float w=texture(uNoise,vP.xz*.9).r*.55+texture(uNoise,vP.xz*.21).g*.45,k=texture(uHar,vP.xz*.2).r; b=mix(vec3(.17,.12,.078)*(.6+.9*k),vec3(.62,.60,.55)*(.7+.5*k),.35+.6*smoothstep(.20,.42,w)); }
 else if(vM==9){ vec4 t=texture(uInk,vU); b=pow(t.rgb,vec3(2.2)); }
 else if(vM==7){ float a=texture(uNoise,vP.xz*.21+vP.y*.17).r,c=texture(uNoise,vP.xy*.9+vP.z*.6).g; b*=.45+.75*a+.45*c; if(vU.y>0.){ vec2 q=vec2(vU.x,vP.y); float k=texture(uNoise,q*vec2(.055,.075)).r*.6+texture(uNoise,q*.21).g*.4,m=texture(uNoise,q*.55).b; if(vU.y>.30+.95*k+.35*(m-.5)) discard; b*=mix(.30,1.15,smoothstep(.0,.85,vU.y))*(.35+1.5*smoothstep(.36,.66,k*.55+m*.45)); } }   // the hedge: ragged on top, dark at its foot, lit in clumps
 else if(vM==8){ vec2 id=floor(vU*vec2(1.,1.)); float f=max(step(.05,fract(vU.x))*step(.05,vU.y),step(dot(vU,vU),0.)); vec3 R=reflect(-V,normalize(n+vec3((fract(sin(id.x*91.7)*437.)-.5)*.03,0.,0.))); float F=.06+.9*pow(1.-abs(dot(n,V)),4.); vec3 g=mix(vec3(.012,.016,.018),mix(uFog,uAmbT,clamp(R.y*2.,0.,1.)),F); g+=vec3(1.,.66,.34)*uNight*.55*step(.4,texture(uNoise,vec2(id.x*.137,.3)).r)*(.5+.5*vU.y); b=vec3(.5); vec3 fr=b*(amb(n)+uSunC*max(dot(n,uSun),0.)); o=vec4(finish(mix(fr,g,f),vP),far()); return; }
 else if(vM==0||vM==12){ float a=texture(uNoise,vP.xy*.23+vP.z*.19).r,c=texture(uNoise,vec2(vP.x+vP.z,vP.y*.35)*.9).g; b*=.80+.24*a+.14*c; if(vC.r>.6&&vP.y<1.3&&abs(lane(vP.xz)-11.)<13.){ float u=along(vP.xz)/3.,j=abs(fract(u)-.5); b*=1.-.55*smoothstep(.004+fwidth(u)*.5,.0,.5-j)*step(fwidth(u),.05); b*=1.-.22*smoothstep(.55,.75,texture(uNoise,vec2(u*.9,vP.y*2.3)).b); b=mix(b,vec3(.21,.16,.12),.75*smoothstep(.60,.72,texture(uNoise,vec2(u*1.7,vP.y*4.1+.3)).a*.6+texture(uNoise,vec2(u*.31,.2)).g*.45)); } b=mix(b,vec3(.150,.104,.068),.55*smoothstep(.75,.0,vP.y+(c-.5)*.5)*step(abs(lane(vP.xz)-11.),14.)); ao=mix(.62,1.,smoothstep(0.,.5,vP.y+max(0.,n.y))); }   // weather on everything man made
 if(uSnow>0.&&vM!=1&&vM!=2&&vM!=10&&vM!=12) b=mix(b,vec3(.74,.78,.86),uSnow*smoothstep(.35,.75,n.y+(vM==7?.12:0.)));
 if(vP.z>35.) ao*=mix(1.,.42,smoothstep(37.,60.,vP.z)*(1.-smoothstep(24.,27.,vP.y)));
 // the ground isn't in the shadow map, so a hoof's shadow can start right at the hoof
 bool gr=vM==1||vM==2||vM==10; vec3 G=normalize(vN),L; if(gr) L=beam(vP,vec3(0.,1.,0.),0.,.004,.00004,vis)*max(dot(n,uSun),0.)/max(uSun.y,.05); else L=beam(vP,G,0.,.035,.0007,vis)*(uNight>.5?1.:max(dot(n,uSun),0.)/max(dot(G,uSun),.05));
 o=vec4(finish(b*(amb(n)*ao*mix(1.,mix(.9,1.,gVis),uCloud)+L+porch(vP)*(.35+.65*clamp(gr?1.:n.z+abs(n.x)*.5,0.,1.))),vP),far()); }`],
  horse: [`#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 aP; layout(location=1) in vec2 aK; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; layout(location=4) in vec2 aU; layout(location=5) in vec4 aT;
uniform mat4 uVP,uModel; uniform vec4 uSock,uWrap,uSway,uHit; uniform vec3 uFlesh; uniform vec2 uEar; uniform float uHoodOn; out vec3 vP,vL,vT; out vec2 vD; out float vW; out vec2 vU,vR; out vec4 vK; ${BONE}
// flesh: each foot that lands sends a shudder through the muscle over it, and it dies out in a fifth of a second. uHit: seconds since each foot came down (near fore, off fore, near hind, off hind)
float rip(float t,float d){ t-=d*.11; return t<0.?0.:exp(-8.*t)*sin(46.*t); }
float blob(vec2 p,vec2 c,vec2 r){ p=(p-c)/r; return exp(-dot(p,p)); }
float flesh(vec2 p,float s){ vec2 a=s<0.?uHit.xz:uHit.yw,b=s<0.?uHit.yw:uHit.xz; float S=blob(p,vec2(.66,1.14),vec2(.20,.24)),Q=blob(p,vec2(-.74,1.10),vec2(.24,.26)),W=blob(p,vec2(-.02,1.02),vec2(.40,.15)),N=blob(p,vec2(.86,1.42),vec2(.18,.12));
 float ds=length(p-vec2(.62,.98)),dq=length(p-vec2(-.62,.94)); return uFlesh.x*(S*(.021*rip(a.x,ds)+.008*rip(b.x,ds)+.010*exp(-pow((a.x-.05)*22.,2.)))+Q*(.023*rip(a.y,dq)+.009*rip(b.y,dq)+.012*exp(-pow((a.y-.05)*20.,2.)))+W*.013*(rip(a.y,.3+p.x*.5)+rip(b.x,.3-p.x*.5))+N*.009*rip(min(a.x,b.x),ds)); }
void main(){ vec4 x=bend(aB,aW); vL=aP*2.; vec3 q=build(vL,aK.x,aK.y*1.2/255.); vD=vec2(0.); vW=aK.x<3.5?uWrap[int(aK.x+.5)]:0.; if(vL.y>.70&&vL.x<1.08&&aT.w<.5/127.){ float s=vL.z,k=smoothstep(.70,.86,vL.y),f=flesh(vL.xy,s)*k; vD=vec2(flesh(vL.xy+vec2(.02,0.),s)*k-f,flesh(vL.xy+vec2(0.,.02),s)*k-f)/.02; float rd=smoothstep(.02,.12,abs(s)); q.z+=sign(s)*f*rd; q.y-=f*.35*smoothstep(1.2,.95,vL.y);
  q.z*=1.+uFlesh.y*.022*blob(vL.xy,vec2(-.12,1.12),vec2(.42,.30)); q.y-=uFlesh.y*.010*blob(vL.xy,vec2(-.25,.95),vec2(.35,.14)); } if(aT.w>.5/127.&&aT.w<1.5/127.){ float k=aK.y/255.; if(vL.x<0.) q.z+=uSway.x*k*k+.02*k*sin(uSway.y*19.-k*6.); else { if(uEar.y>.5){ q.z=-q.z; vL.z=-vL.z; } q.y+=k*k*uSway.z*(.035+.055*sin(6.283*(uSway.w-.12)-k*2.2)); q.x-=.03*k*k*uSway.z; q.z+=.012*k*sin(uSway.y*23.+vL.x*17.)*uSway.z; } }
 else if(vL.y>1.79&&vL.x>1.17) q.x-=uEar.x*(vL.y-1.79);
 vec4 p=uModel*vec4(turn(x.xy,q.xy)+x.zw,q.z,1.); vP=p.xyz; vR=x.xy; vU=aU; vT=aT.xyz*1.008; int leg=int(aK.x+.5); vK=vec4(leg<4?uSock[leg]:0.,aK.y*1.2/255.,leg<4?0.:1.,aT.w*127.); gl_Position=aT.w>2.5/127.&&uHoodOn<.5?vec4(2.,2.,2.,1.):uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vL,vT; in vec2 vD,vU,vR; in vec4 vK; in float vW; out vec4 o; uniform mat4 uModel; uniform sampler2D uHN,uHM; uniform vec3 uCoat[8]; uniform vec4 uMark; uniform float uHoodOn,uGloss; ${LIGHT} ${COAT}
void main(){ vec3 V=normalize(uEye-vP); vec2 r=normalize(vR); vec4 m=texture(uHM,vU); vec3 bn=texture(uHN,vU).xyz*2.-1.; bn.xy-=vD; float hz=vK.y,wrap=vW*(1.-vK.z)*smoothstep(.232,.240,hz)*(1.-smoothstep(vW>1.5?.500:.545,vW>1.5?.508:.553,hz)); if(wrap>.01){ vec3 w=texture(uHN,vU,3.).xyz*2.-1.; float a=atan(w.z,w.x),t=fract((hz+a*.0055)/.046); bn=normalize(mix(bn,normalize(w)+vec3(vT.xy*(smoothstep(0.,.16,t)*(1.-smoothstep(.16,.9,t))-.35)*.30,0.),wrap)); } bn=normalize(bn); vec3 n=normalize(mat3(uModel)*vec3(turn(r,bn.xy),bn.z)); float px=length(fwidth(vP)), near=1.-smoothstep(.006,.022,px);
 vec3 T=mat3(uModel)*vec3(turn(r,vT.xy),vT.z); float part=vK.w, h=vK.y, trunk=vK.z; vec3 L=vL; float cav=m.g/.784,ao=clamp(cav,0.,1.); ao*=ao;
 vec4 nz=texture(uNoise,L.xy*vec2(.9,1.3)+L.z*.7), fz=texture(uNoise,L.xy*6.+L.z*4.); float hair=texture(uNoise,vec2(dot(L.xy,vT.xy)*3.,dot(L.xy,vec2(-vT.y,vT.x))*30.)+L.z).r-.5;
 if(part>2.5){ vec3 g=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(g,V)<0.) g=-g; float in_=vK.y/1.2; vec3 c=mix(vec3(.018),uCoat[4]*.8,step(in_,.5)); vec3 l=beam(vP,g,.1,.035,.0007,1.); o=vec4(finish(c*(amb(g)*.75+l)+env(reflect(-V,g),4.)*.03,vP),0.); return; }
 if(part>1.5&&part<2.5){ vec3 H=normalize(uSun+V); vec3 c=vec3(.010,.006,.004)*(amb(n)+uSunC*max(dot(n,uSun),0.)); c+=amb(reflect(-V,n))*(.03+.4*pow(1.-max(dot(n,V),0.),4.))+uSunC*.9*pow(max(dot(n,H),0.),180.); o=vec4(finish(c,vP),0.); return; }
 // mane and tail: strips (downsHorse.js hair) cut into strands about three pixels wide at any distance, dark at the root, thin at the edges and tips
 float mane=step(.5,part),cov=1.,al=1.; if(mane>.5){ float root=h/1.2,c=vU.x*4.,u=root*.18; c+=.004*sin(root*7.+c*50.); float l=log2(.30/max(px,.0004)),f0=exp2(floor(l));
  float s0=textureLod(uNoise,vec2(u*.10+f0*.013,c*f0/64.),0.).b,s1=textureLod(uNoise,vec2(u*.10+f0*.026,c*f0/32.),0.).b,st=clamp((mix(s0,s1,fract(l))-.5)*1.7+.5,0.,1.),cl=textureLod(uNoise,vec2(u*.10+.36,c*1.7),0.).b; cov=st*.55+cl*.45;
  float ed=abs(vU.y*2.-1.); al=smoothstep(-.09,.09,cov-(.24+.34*ed*ed*ed+.24*smoothstep(.45,1.,root)+.30*smoothstep(.10,.0,root)*step(0.,L.x))); if(al<.02||uHoodOn>.5&&L.x>1.17) discard;
  vec3 sm=normalize(vec3(turn(r,L.x<0.?vec2(-.25,(L.y-1.02-(L.x+1.6)*.42)*4.):vec2(-.25,.7)),L.z*(L.x<0.?18.:9.))),acr=normalize(cross(sm,vec3(turn(r,vT.xy),vT.z))); n=normalize(mat3(uModel)*(sm+acr*((st-.5)*1.1+(cl-.5)*.9))); hair=(st-.5)*1.6; ao=(.30+1.0*cov)*mix(.5,1.,smoothstep(0.,.4,root)); cov=st; h=root; }
 float head=trunk*(1.-mane)*smoothstep(0.,.06,L.x-1.08-(L.y-1.47)*.15);
 vec3 b=mix(uCoat[0],uCoat[1],trunk*(1.-head)*clamp(smoothstep(1.02,.76,L.y)+.55*smoothstep(.16,.0,length((L.xy-vec2(-.42,.93))*vec2(1.,.6))),0.,1.));
 b*=mix(.86,1.14,nz.r)*pow(m.r*2.,1.5)*(1.+.30*hair*near);
 b*=1.+uMark.w*(1.2*smoothstep(.50,.66,texture(uNoise,L.xy*2.4+L.z).g)*smoothstep(.72,.98,L.y)*(1.-smoothstep(.45,.75,L.x)));   // dapples
 float pts=(1.-trunk)*smoothstep(.92,.50,h+(nz.g-.5)*.22); b=mix(b,uCoat[2]*(.7+.6*m.r),pts); b=mix(b,uCoat[2]*1.6,head*smoothstep(.25,.75,m.b)*.85);
 float rag=(fz.r-.5)*.05+(hair)*.03, sock=(1.-trunk)*step(.01,vK.x)*(1.-smoothstep(vK.x-.012,vK.x+.012,h+rag)); b=mix(b,vec3(.66,.54,.44)*(.55+.9*m.r),sock);
 vec2 fd=vec2(.6977,-.7164); float fu=dot(L.xy-vec2(1.193,1.665),fd)/.464; b=mix(b,vec3(.68,.57,.48),uMark.x*head*smoothstep(.45,.62,dot(bn.xy,vec2(.7164,.6977)))*(1.-smoothstep(.016,.024,abs(L.z)*(1.2-.35*fu)+rag*.35))*smoothstep(.14,.24,fu));   // a blaze
 float hoof=(1.-trunk)*smoothstep(.35,.6,m.b)*(1.-smoothstep(.135,.175,h)); b=mix(b,vec3(.125,.10,.08)*(.6+.8*m.r),hoof);
 float cloth=0.; if(uHoodOn>.5){ float er=length(L.xy-vec2(1.318,1.613)),ac=dot(L.xy-vec2(1.193,1.665),vec2(.7164,.6977)); cloth=head*smoothstep(.50,.485,fu)*smoothstep(.034,.039,length(L.xy-vec2(1.318,1.613)))*(1.-smoothstep(1.765,1.785,L.y)); vec3 k=uCoat[4]*.52+.012; vec2 dq=vec2(fu*.464,atan(L.z,ac+.10)*.13)/.062; if(uHoodOn>2.5) k=mix(uCoat[7],k,step(.18,abs(L.z)*2.2+.10*step(.55,fu))); else if(uHoodOn>1.5){ vec2 d=fract(vec2(dq.x+dq.y,dq.x-dq.y)*.5)-.5; float e=d.x*d.y,w=max(fwidth(dq.x),fwidth(dq.y))*.35; k=mix(uCoat[7],k,smoothstep(-w,w,e)); }
  float seam=min(abs(abs(L.z)-.036),min(abs(er-.043),abs(fu-.478)*.464)); k*=.70+.28*fz.g; k=mix(k,k*.30,(1.-smoothstep(.001,.0045,seam))*.8); k=mix(k,uCoat[7],1.-smoothstep(.0095,.0125,abs(fu-.468)*.464)); b=mix(b,k,cloth);
  vec3 wn=vec3(texture(uNoise,L.xy*5.+L.z*3.).rg-.5,0.); n=normalize(n+mat3(uModel)*vec3(turn(r,wn.xy),0.)*.75*cloth*near); ao=mix(ao,.55+.45*ao,cloth); }
 b=mix(b,uCoat[3]*(.35+1.0*cov)*mix(.75,1.25,h),mane);
 b=mix(b,b*vec3(1.18,.98,.80),.5*smoothstep(.3,.8,nz.g)*(1.-mane));   // sun-faded patches
 if(wrap>.01){ float tp=step(abs(hz-(vW>1.5?.475:.520)),.010); vec3 w=mix(uCoat[6],vec3(.62,.60,.56),tp)*(.62+.35*fz.g)*mix(1.,.62,smoothstep(.10,.0,fract((hz+atan(bn.z,bn.x)*.0055)/.046))); b=mix(b,w,wrap); cloth=max(cloth,wrap); }
 float wet=uMark.y*smoothstep(.35,.75,nz.g+.35*smoothstep(.3,.7,L.x)); b*=1.-.42*wet*(1.-cloth);
 float fwd=max(dot(vec3(turn(r,bn.xy),bn.z),vec3(1.,.12,0.)),0.), low=(1.-trunk)*smoothstep(.62,.12,h); float d=uMark.z*(.75*fwd+1.05*low+.22*trunk*smoothstep(1.0,.75,L.y)), sp=fz.b*.6+texture(uNoise,L.xy*19.+L.z*7.).r*.4; d=smoothstep(.62,.38,sp+.38-d*.75)*(1.-mane*.6); b=mix(b,uCoat[5]*(.8+.4*fz.r),d*.85);
 vec3 bm=beam(vP,n,.14,.035,.0007,1.); float vis=gVis; ao*=mix(.62,1.,smoothstep(.0,.9,vP.y));
 vec3 c=coat(b,n,V,T,bm,vis,ao,hair*near,wet,(1.-d)*(1.-.75*cloth)*(1.-.5*hoof),mix(1.,1.5,mane),mix(uGloss*(.45+2.4*nz.r*fz.g)*mix(1.,.45,smoothstep(1.,.8,L.y)*trunk),1.,mane)); o=vec4(finish(c,vP),mane*al); }`],
  // the jockey and the tack: one mesh, a number on every triangle saying what it is made of
  kit: [`#version 300 es
precision highp float; precision highp int; layout(location=0) in vec3 aP; layout(location=1) in vec2 aK; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; layout(location=4) in vec2 aU; layout(location=5) in vec4 aT;
uniform mat4 uVP,uModel; uniform float uSelf,uWind,uTime; out vec3 vP,vL; out vec2 vU,vR,vK; out float vCut; flat out int vM; ${BONE}
void main(){ vec4 x=bend(aB,aW); vM=int(aT.w*127.+.5); vL=aP*2.4; vec3 q=aB.x<29u?build(vL,4.,1.):vL; float f=vM==1?.0045:vM==2?.003:vM==8?.006*aK.y/255.:0.; q.yz+=f*uWind*vec2(sin(q.x*38.+uTime*37.+q.z*9.),sin(q.x*31.+uTime*29.+q.y*14.));
 if(vM==14&&uWind<.5) q.z+=sign(q.z)*.10*4.*aW.x*(1.-aW.x)*step(.02,aW.y); if(vM==8){ q.z+=sign(q.z)*.012*smoothstep(.02,.10,abs(q.z)); q.y+=.010*(1.-smoothstep(.05,.25,abs(q.z))); } vec4 p=uModel*vec4(turn(x.xy,q.xy)+x.zw,q.z,1.); vCut=0.; if(uSelf>.5&&vM<10&&vM!=8){ for(int i=0;i<4;i++) if(aB[i]!=36u&&aB[i]!=38u) vCut+=aW[i]; } if(uSelf>.5&&vM==17) vCut=1.;   // on his helmet: no head, and none of the bridle that only he could see edge on

 vP=p.xyz; vR=x.xy; vU=aU; vK=aK/255.; gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; precision highp int; in vec3 vP,vL; in vec2 vU,vR,vK; in float vCut; flat in int vM; out vec4 o; uniform mat4 uModel; uniform sampler2D uJN,uTex; uniform vec3 uPal[5],uFleece; uniform vec4 uMark; uniform float uRow,uWind; ${LIGHT} ${COAT}
void main(){ if(vCut>.5) discard; vec3 V=normalize(uEye-vP); vec2 r=normalize(vR); vec3 t=texture(uJN,vU,vM==1||vM==2?2.2:vM==3?1.2:0.).xyz*2.-1.; float len=length(t), ao=clamp((len-.42)/.58,.12,1.); t/=max(len,.01); float px=length(fwidth(vP));
 if(vM==1||vM==8){ float w=texture(uNoise,vL.xy*1.9).r*6., a=(1.-smoothstep(.01,.05,px))*uWind; t=normalize(t+vec3(.30*cos(vL.x*70.+w+uTime*31.),.16*cos(vL.x*44.+vL.y*31.+w-uTime*24.),0.)*a*(vM==1?1.:.45)); }

 vec3 n=normalize(mat3(uModel)*vec3(turn(r,t.xy),t.z));
 if(uWind<.5&&vM>0&&vM<4){ vec3 f=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(f,V)<0.) f=-f; n=normalize(mix(f,n,max(.55,smoothstep(.45,.95,ao))*step(-.15,dot(n,V)))); ao=mix(ao,1.,.75); }   // baked in the racing crouch: sitting or standing, what was a deep crease is open cloth
 float tz=t.z*sign(vL.z);
 // folds: a sharp crease wherever the cloth is pulled, running out from the armpit and the elbow, across the thigh and behind the knee; they crawl in the wind
 if(vM==1||vM==2||vM==3||vM==4||vM==7){ vec3 A,B; float am; if(vM==1){ A=vec3(.9,1.5,2.0)*1.35; B=vec3(.95,-.55,.35)*2.3; am=.85; } else if(vM==2){ A=vec3(-1.2,.5,1.7)*1.2; B=vec3(.35,1.,.2)*5.2; am=.95; } else if(vM==3){ A=vec3(-.5,.9,1.5)*1.6; B=vec3(1.,.42,.12)*5.4; am=.80; } else if(vM==4){ A=vec3(.3,.2,3.); B=vec3(.25,1.,.0)*7.; am=.45; } else { A=vec3(6.,0.,0.); B=vec3(.4,1.,.0)*22.; am=.45; }
  am*=1.-smoothstep(.006,.030,px); if(am>.01){ vec2 q=vec2(dot(vL,A),dot(vL,B)); q+=(texture(uNoise,q*.31).rg-.5)*.55; q.y+=uWind*uTime*(vM==1?.55:vM==2?.35:0.); float e=.11,l=2.6,h0=textureLod(uNoise,q*.115,l).g,hu=textureLod(uNoise,(q+vec2(e,0.))*.115,l).g,hv=textureLod(uNoise,(q+vec2(0.,e))*.115,l).g; vec3 r3=1.-abs(vec3(h0,hu,hv)*2.-1.)*2.6; r3=max(r3,0.); r3*=r3;
   vec3 gd=normalize(A)*(r3.y-r3.x)+normalize(B)*(r3.z-r3.x); t=normalize(t-(gd-dot(gd,t)*t)*am*1.25); ao*=1.-.42*am*(1.-r3.x)*step(.001,r3.x)-.10*am; } n=normalize(mat3(uModel)*vec3(turn(r,t.xy),t.z)); }
 vec4 fz=texture(uNoise,vL.xy*6.+vL.z*4.); vec3 b=vec3(.02); float gl=.03,pw=20.,fuzz=0.;
 if(vM==0){ vec3 q=vec3(vL.x-.609,vL.y-1.888,abs(vL.z)); float red=.55*exp(-dot((q-vec3(-.022,-.045,.040))/vec3(.05,.022,.020),(q-vec3(-.022,-.045,.040))/vec3(.05,.022,.020)))+.6*exp(-dot((q-vec3(0.,-.040,0.))/vec3(.03,.014,.014),(q-vec3(0.,-.040,0.))/vec3(.03,.014,.014))),lip=exp(-pow((q.y+.0765)/.0075,2.)-pow(q.z/.026,2.))*step(-.05,q.x),mth=exp(-pow((q.y+.0765)/.0022,2.)-pow(q.z/.024,2.))*step(-.05,q.x),brd=smoothstep(-.052,-.066,q.y)*smoothstep(-.14,-.06,q.x)*(.35+.65*fract(uPal[2].r*37.)),eye=exp(-pow((q.y+.002)/.013,2.)-pow((q.z-.032)/.018,2.))*step(-.06,q.x);
  b=uPal[2]*(.80+.35*fz.g); b=mix(b,b*vec3(1.16,.70,.62),red); b=mix(b,b*vec3(.55,.50,.50),brd*.62); b=mix(b,b*vec3(.95,.46,.44),lip); b*=1.-.75*mth; b=mix(b,vec3(.015),eye*.85); b=mix(b,vec3(.03,.02,.014),smoothstep(-.105,-.125,q.x)*step(-.055,q.y)); gl=.16*(.5+fz.b); pw=16.; }
 else if(vM==1){ b=uRow>6.5?uPal[4]:pow(texture(uTex,vec2(clamp(vK.x,.004,.996)*.5,(uRow+clamp(vK.y,.01,.99))/8.)).rgb,vec3(2.2))*.86; gl=.10; pw=14.; fuzz=.10; }
 else if(vM==2){ b=uPal[0]*.86; gl=.10; pw=14.; fuzz=.10; if(uRow<5.5){ vec2 a=vL.xy-vec2(.400,1.690),e=vec2(a.x*.927-a.y*.375,a.x*.375+a.y*.927); if(abs(e.x)<.034&&abs(e.y)<.034&&abs(vL.z)>.17&&tz>.15){ vec2 k=vec2(e.x*(vL.z>0.?1.:-1.),-e.y); b=max(abs(k.x),abs(k.y))>.0305?vec3(.03):pow(textureLod(uTex,vec2(.6797+k.x*2.7,(uRow+.44+k.y*13.)/8.),1.).rgb,vec3(2.2))*.84; fuzz=0.; } } }
 else if(vM==3){ b=uRow>6.5?uPal[3]*(.8+.4*fz.g):vec3(.62,.61,.60)*(.90+.16*fz.g); gl=.02; pw=8.; fuzz=.08; }
 else if(vM==4){ b=vec3(.016,.015,.016); gl=.16; pw=34.; if(uRow>6.5){ float s=smoothstep(1.315,1.305,vL.y); b=mix(uPal[3]*(.8+.4*fz.g),vec3(.045,.028,.018),s); gl=.03+.05*s; } }
 else if(vM==5){ b=uPal[1]*.86; float a=atan(vL.z,vL.x-.515),sm=abs(fract(a*.9549+.5)-.5)*1.047*.09; b*=1.-.45*smoothstep(.0035,.0010,sm)*step(1.93,vL.y); gl=.30; pw=40.; fuzz=.04; }
 else if(vM==6){ bool up=vL.y>1.925; float cy=up?1.958:1.888,ey=abs(vL.y-cy)/(up?.0135:.0245)*(1.+.35*smoothstep(.05,.09,abs(vL.z)))+.25*smoothstep(.012,.0,abs(vL.z))*step(vL.y,cy); if(ey>.80){ b=vec3(.022); gl=.2; pw=30.; } else if(up){ b=vec3(.10,.075,.05); gl=1.4; pw=140.; } else { float z=abs(vL.z)-.032,y=vL.y-1.888; b=uPal[2]*.50*mix(1.,.28,exp(-pow(y/.0075,2.)-pow(z/.014,2.)))*mix(1.,.45,exp(-pow((y-.0165)/.0045,2.)-pow(z/.021,2.))); gl=1.4; pw=140.; } }
 else if(vM==7){ b=vec3(.022); }
 else if(vM==8){ b=pow(texture(uTex,vec2(.5+clamp(vK.x,.006,.994)*.5,(uRow+clamp(vK.y,.01,.99))/8.)).rgb,vec3(2.2))*.84; gl=.03; pw=9.; fuzz=.05; }
 else if(vM==10){ b=vec3(.030,.018,.011); gl=.12; pw=30.; } else if(vM==11){ b=vec3(.60,.58,.53); } else if(vM==12){ b=uPal[3]; } else if(vM==13){ b=vec3(.30,.30,.31); gl=1.6; pw=70.; }
 else if(vM==14){ b=vec3(.036,.020,.012); gl=.05; } else if(vM==16){ vec3 g=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(g,V)<0.) g=-g; vec3 a=vL*15.,i=floor(a),f=fract(a),bd=vec3(9.,9.,9.); float m1=9.,id=0.;
   for(int z=-1;z<2;z++) for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec3 c=vec3(float(x),float(y),float(z)),h=fract(sin(vec3(dot(i+c,vec3(127.1,311.7,74.7)),dot(i+c,vec3(269.5,183.3,246.1)),dot(i+c,vec3(113.5,271.9,124.6))))*43758.5); vec3 d=c+.2+.6*h-f; float e=dot(d,d); if(e<m1){ m1=e; id=h.x; bd=d; } }
   float r=sqrt(m1),petal=.5+.5*sin(r*26.+atan(bd.y,bd.x+bd.z)*2.); vec3 dome=normalize(g*.75-bd*.9); n=normalize(mix(g,dome,.75)); b=id>.80?vec3(.022,.085,.020):mix(vec3(.24,.004,.012),vec3(.62,.020,.050),petal*(1.-r*.7)); ao=mix(1.,.18,smoothstep(.30,.72,r)); gl=.05; pw=10.; fuzz=.12; } else if(vM==17){ b=uPal[4]; gl=.10; pw=26.; }
 else if(vM==18){ vec3 g=normalize(cross(dFdx(vP),dFdy(vP))); if(dot(g,V)<0.) g=-g; vec4 w=texture(uNoise,vL.xy*13.+vL.z*11.); n=normalize(g+(w.rgb-.5)*1.3); b=uFleece*(.62+.7*w.g); ao=.55+.6*w.b; gl=0.; fuzz=.5; }
 float d=uMark.z*(vM==4?1.2:vM==8?.25+1.2*vK.y:vM==3?.55:vM==1||vM==2||vM==5||vM==0?.30:vM==17||vM==14||vM==12?.7:.0), sp=fz.b*.6+texture(uNoise,vL.xy*19.+vL.z*7.).r*.4; d=smoothstep(.64,.40,sp+.40-d*.62*(.55+.45*max(t.x,0.))); b=mix(b,vec3(.21,.15,.10)*(.8+.4*fz.r),d*.80);
 vec3 bm=beam(vP,n,.10,.035,.0007,1.); float vis=gVis,nl=dot(n,uSun); vec3 H=normalize(uSun+V),c=b*(amb(n)*ao+bm*mix(1.,ao,.5));
 c+=uSunC*vis*max(nl,0.)*ao*(1.-d)*gl*(b*.5+.5*(vM==1||vM==2||vM==5?b+.12:vM==8?b:vec3(1.)))*pow(max(dot(n,H),0.),pw); float g=pow(1.-max(dot(n,V),0.),4.); c+=(vM==4||vM==5||vM==6||vM==13?env(reflect(-V,n),vM==6?1.5:4.):amb(reflect(-V,n)))*ao*(1.-d)*(vM==6||vM==13?.16+g*.4:vM==4||vM==5||vM==10?.035+g*.25:.008+g*.05)+b*amb(n)*fuzz*g*4.; o=vec4(finish(c,vP),0.); }`],
  // the sun's view: depth only
  horseSun: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; layout(location=1) in vec2 aK; layout(location=2) in uvec4 aB; layout(location=3) in vec4 aW; uniform mat4 uVP,uModel; uniform float uK; ${BONE}
void main(){ vec4 x=bend(aB,aW); vec3 q=aP*uK; q=aB.x>28u?q:uK>2.1?build(q,4.,1.):build(q,aK.x,aK.y*1.2/255.); gl_Position=uVP*uModel*vec4(turn(x.xy,q.xy)+x.zw,q.z,1.); }`,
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
void main(){ float a=1.,sh=1.; for(int i=0;i<7;i++) a*=1.-min(occ(vP,uC[i].xyz,uC[i].w)*(i<3?1.25:1.6),.78); vec3 S=beam(vP,vec3(0.,1.,0.),0.,.004,.00004,1.);
 if(uNight<.5&&uCloud>0.) for(int i=3;i<7;i++){ vec3 v=uC[i].xyz-vP; float t=max(dot(v,uSun),0.); sh*=1.-.60*smoothstep(.085,.03,length(v-uSun*t))*smoothstep(.45,.1,t); }   // the hoof itself in the sun's way
 o=vec4(pow((uAmbT*a+S*sh)/(uAmbT+S),vec3(.6)),1.); }`],
  tree: [`#version 300 es
precision highp float; layout(location=0) in vec4 aI; layout(location=1) in vec4 aK; uniform mat4 uVP; uniform vec3 uEye; uniform float uAsp; out vec3 vP; out vec4 vU; out vec2 vQ;
void main(){ vec3 d=uEye-aI.xyz; d.y=0.; d=normalize(d); vec3 p=aI.xyz+vec3(d.z,0.,-d.x)*aI.w; vP=p; float k=aK.w-1.; vQ=k<-.5?vec2(0.):vec2(mod(k,2.)*2.-1.,floor(k*.5+.1)); vU=vec4(aK.x/(26.*uAsp),1.-aK.y/26.,aK.z,k<-.5?0.:1.); gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec3 vP; in vec4 vU; in vec2 vQ; out vec4 o; uniform sampler2D uTree; uniform float uGain,uPx; ${LIGHT}
void main(){ vec4 t=texture(uTree,vU.xy); vec2 w=fwidth(vU.xy)*vec2(3000.,512.); float lg=log2(max(max(w.x,w.y),1e-4)),lod=max(0.,lg),a=t.a*(1.+lod*.22),zoom=smoothstep(.5,-1.8,lg);   // zoom: a lens so long that the picture runs out of leaves, so it goes soft instead, and the bushes, whose edges would show, shrink away
 if(vU.w>.5){ vec2 q=vec2(vQ.x,max(0.,vQ.y-.42)*1.72); float r=length(q)+(texture(uNoise,vU.xy*vec2(5.,2.)).g-.5)*.9+(texture(uNoise,vU.xy*vec2(31.,9.)).b-.5)*.30+zoom*1.6; a*=smoothstep(.90,.80,r); } if(a<.48) discard;
 float n=texture(uNoise,vP.xz*.011).g; vec3 m=textureLod(uTree,vU.xy,6.).rgb,b=pow(mix(m,mix(t.rgb,textureLod(uTree,vU.xy,2.6).rgb,.8*zoom),mix(.70,.86,smoothstep(.0,.16,1.-vU.y))),vec3(2.2))*vU.z*(.86+.28*n);   // the air between the trunks: nothing out there is black

 if(uNight>.5){ vec3 d=normalize(vec3(uEye.x-vP.x,8.,uEye.z-vP.z)); b*=amb(vec3(0.,1.,0.))*2.+lamps(vP,d,.35,0.,0.,false)*1.3+porch(vP)*3.; } else b*=uGain*mix(1.,cloud(vP),.55);
 o=vec4(finish(b,vP),uPx>6000.?.998:far()); }`],
  // the shade the wood lays on the grass in front of it: deep at its foot, broken up toward the light
  treeSun: [`#version 300 es
precision highp float; layout(location=0) in vec4 aI; layout(location=1) in vec4 aK; uniform mat4 uVP; out vec3 vP; out vec2 vU; void main(){ vP=aI.xyz; vU=aK.xy; gl_Position=uVP*vec4(aI.xyz,1.); }`,
  `#version 300 es
precision highp float; in vec3 vP; in vec2 vU; out vec4 o; uniform float uHard; ${LIGHT}
void main(){ float n=texture(uNoise,vP.xz*.035).g*.6+texture(uNoise,vP.xz*.12).b*.4,e=mix(.30,.08,uHard),k=mix(1.,.50,smoothstep(.62-e,.62+e,vU.y+(n-.5)*1.5)); k*=mix(1.,.72,smoothstep(.55,1.,vU.y)); k=mix(1.,k,smoothstep(0.,.12,vU.y)*exp(-length(vP-uEye)*uFogD*2.)); o=vec4(k*.96,k,mix(1.,k,.92),1.); }`],
  // a person is a card cut from a render of one of 21 real-looking people in 9 poses (img/downs/crowd.webp, a column a person: standing,
  // on the phone, cheering x3, clapping x2, sitting x2); crowd-n.webp says which way each spot faces and what is jacket. Lit here, and
  // about half of them change their jacket for one in aC, so two thousand people are not twenty-one.
  crowd: [`#version 300 es
precision highp float; layout(location=0) in vec3 aI; layout(location=1) in vec3 aC; layout(location=2) in vec2 aS; uniform mat4 uVP; uniform float uRoar; ${VLIGHT} out vec2 vU; out vec3 vC,vP,vR; out float vH; flat out vec4 vS; flat out float vF;
void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)); vec3 d=uEye-aI; d.y=0.; d=normalize(d); vec3 r=vec3(d.z,0.,-d.x); float s=aS.x,f=s*6.28,z=abs(aS.y),hot=step(1.-uRoar*.62,fract(s*7.3)),sit=(aS.y<0.?1.:0.)*step(uRoar*1.1,fract(s*5.7)+.15)*(1.-hot);
 int k=int(fract(s*13.7)*21.),t=sit>.5?7+int(step(.55,fract(uTime*.05*(.6+s)+s*9.))):hot>.5?(fract(s*3.1)<.62?2+int(1.5-abs(fract(uTime*(.7+.9*s)+s*9.)*3.-1.5)+.5):5+int(step(.5,fract(uTime*(2.4+1.6*s)+s*9.)))):int(step(.62,fract(uTime*.07*(.6+s)+s*17.))); float j=hot*uRoar*max(0.,sin(uTime*(5.+s*4.)+f))*.07;
 vec3 p=aI+r*((q.x-.5)*1.26*z+.03*sin(uTime*(.7+s)+f)*q.y); p.y+=(q.y*2.24-.06)*z+j; vF=fract(s*51.)>.5?1.:-1.; vU=(vec2(float(k),float(t))+vec2(vF>0.?q.x:1.-q.x,1.-q.y))/vec2(21.333333,9.); vC=pow(aC,vec3(2.2)); vS=vec4(step(.46,fract(s*29.3)),.72+.62*fract(s*83.),fixedVis(aI+vec3(0.,1.3,0.)),s); vP=p; vR=r; vH=q.y*2.24; gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec2 vU; in vec3 vC,vP,vR; in float vH; flat in vec4 vS; flat in float vF; out vec4 o; uniform sampler2D uPpl,uPpn; ${LIGHT}
void main(){ vec4 t=texture(uPpl,vU); vec2 e=fwidth(vU)*vec2(1536.,1152.); float lod=max(0.,log2(max(e.x,e.y))); if(t.a*(1.+lod*.25)<.45) discard; t.rgb=pow(t.rgb/max(t.a,.05),vec3(2.2)); vec3 l=texture(uPpn,vU).rgb;
 float jac=smoothstep(.05,.30,l.b)*vS.x; vec3 c=mix(t.rgb*mix(vS.y,1.,.4),vC*(.12+1.76*l.b),jac)*1.25; vec2 m=l.xy*2.-1.; m.x*=vF; vec3 F=vec3(-vR.z,0.,vR.x),n=normalize(vR*m.x+vec3(0.,m.y,0.)+F*sqrt(max(.05,1.-dot(m,m))));
 float back=smoothstep(37.,60.,vP.z),ao=mix(1.,.42,back)*mix(.45,1.,smoothstep(.15,.95,vH)),in_=smoothstep(36.,38.,vP.z); vec3 L=uNight>.5?(lamps(vP,n,.25,0.,0.,false)+porch(vP))*(1.-in_)+vec3(1.,.80,.55)*.16*in_:uSunC*max(dot(n,uSun)*.9+.1,0.)*vS.z;
 o=vec4(finish(c*(amb(n)*ao+L),vP),far()); }`],
  // the people with faces (downsFolk.js): three poses blended, a chest that breathes, one picture for all of them
  near: [`#version 300 es
precision highp float; ${NEAR} layout(location=4) in vec3 aN; layout(location=5) in vec2 aU; out vec3 vP,vN; out vec2 vU; flat out float vT;
void main(){ vec3 q=folk(aN); vN=mat3(uM[I])*aN; vU=aU; vT=uW[I].w; vec4 p=uM[I]*vec4(q,1.); vP=p.xyz; gl_Position=uVP*p; }`,
  `#version 300 es
precision highp float; in vec3 vP,vN; in vec2 vU; flat in float vT; out vec4 o; uniform sampler2D uSkin; ${LIGHT}
void main(){ vec3 b=pow(texture(uSkin,vU).rgb,vec3(2.2))*vT,n=normalize(vN),V=normalize(uEye-vP); float g=pow(1.-max(dot(n,V),0.),4.);
 vec3 c=b*(amb(n)+beam(vP,n,.12,.035,.0007,1.)+porch(vP)); c+=(b*.8+.012)*amb(n)*g; o=vec4(finish(c,vP),0.); }`],
  nearSun: [`#version 300 es
precision highp float; ${NEAR} void main(){ gl_Position=uVP*uM[I]*vec4(folk(vec3(0.)),1.); }`,
  `#version 300 es
precision mediump float; void main(){}`],
  sky: [`#version 300 es
precision highp float; out vec2 q; void main(){ q=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; gl_Position=vec4(q,.9999,1.); }`,
  `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform vec3 uF,uR,uU,uSkyG; uniform vec2 uTan; uniform float uYaw; uniform sampler2D uSky; ${LIGHT}
void main(){ vec3 d=normalize(uF+uR*q.x*uTan.x+uU*q.y*uTan.y); float az=atan(d.x,d.z),el=asin(clamp(d.y,-1.,1.)); vec2 u=vec2(atan(d.x,-d.z)*.1591549+uYaw,1.-clamp(el,.002,1.045)/1.0472);
 vec3 c=pow(textureLod(uSky,u,0.).rgb,vec3(2.2))*uSkyG;   // a real sky (docs/race-realism.md has the credits)
 if(uNight>.5){ c=mix(vec3(.0045,.0055,.010),c*.35,uSnow)+mix(vec3(.016,.012,.007),vec3(.030,.030,.036),uSnow)*exp(-max(d.y,0.)*7.);   // town glow and a few lights on the horizon
  vec2 g=vec2(az*160.,d.y*420.),id=floor(g); float h=fract(sin(dot(id,vec2(12.99,78.2)))*43758.5); if(d.y>0.&&d.y<.035&&h>.95) c+=mix(vec3(1.,.55,.20),vec3(.8,.9,1.),step(.985,h))*.4*smoothstep(.45,0.,length(fract(g)-.5)); }
 else { c=mix(c,uFog,exp(-max(d.y,0.)*mix(26.,11.,uSnow))*.85); c+=uGlowC*pow(max(dot(d,uSun),0.),24.)*.6; }
 // the land past the last fence: two low ridges of trees in the haze
 for(int i=0;i<2;i++){ float f=float(i),hl=mix(.030,.016,f)+.010*sin(az*(5.+f*3.)+f*2.)+.016*(texture(uNoise,vec2(az*(1.3+f),.2+f*.4)).r-.5)+.007*(texture(uNoise,vec2(az*(9.-f*2.),.6)).g-.5); vec3 hc=mix(vec3(.030,.046,.022),vec3(.42,.46,.50),uSnow*.55)*(amb(vec3(0.,.4,0.))+uSunC*.35)*mix(1.,.02,uNight); hc=mix(uFog,hc,mix(.42,.68,f)); c=mix(c,hc,smoothstep(hl,hl-.0025,d.y)); }
 o=vec4(tv(c),.998); }`],
  // dust that glows when you look into the sun and is thin from the side, clods with a lit top, scraps of paper. aQ: seed, age 0..1, kind
  dots: [`#version 300 es
precision highp float; layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; layout(location=2) in vec4 aQ; uniform mat4 uVP; uniform float uPx; out vec4 vC,vQ; out vec3 vW; out vec2 vR; void main(){ gl_Position=uVP*vec4(aP.xyz,1.); gl_PointSize=clamp(aP.w*uPx/gl_Position.w,1.,400.); vC=aC; vQ=aQ; vW=aP.xyz; vR=vec2(aP.w*.5,gl_Position.w); }`,
  `#version 300 es
precision highp float; in vec4 vC,vQ; in vec3 vW; in vec2 vR; out vec4 o; uniform vec3 uRt,uUp; ${LIGHT}
void main(){ vec2 q=gl_PointCoord*2.-1.; q.y=-q.y; float r=length(q); vec3 V=normalize(vW-uEye),L=uNight>.5?(uLc[0]+uLc[1]+uLc[2]+uLc[3])*.35*reach(vW):uSunC*fixedVis(vW)*cloud(vW);
 if(vQ.z>2.5){ vec2 g=q+vQ.x*9.,s_=vec2(1.+.3*vQ.y); float a=texture(uNoise,g*.55).a,b_=texture(uNoise,g*.24+.4).a,w=(1.-smoothstep(.35,1.,r))*(1.-vQ.y); float k=max(smoothstep(.0,.06,a-(1.02-.42*w)),smoothstep(.0,.05,b_-(1.0-.33*w))),h=.16*w*w*(1.-vQ.y); float A=max(k*step(.05,w),h); if(A<.01) discard; o=vec4(finish(vC.rgb*mix(1.2,.8,k)*(L*.5+mix(uAmbH,uAmbT,.4)),vW)*A,A); return; }
 if(vQ.z>1.5){ float f=vQ.y*6.2832,c=cos(f*2.),k=abs(c)*.85+.15; q=vec2(q.x*cos(f)-q.y*sin(f),q.x*sin(f)+q.y*cos(f)); if(abs(q.x)>.66||abs(q.y)>.62*k) discard; o=vec4(finish(vC.rgb*(uAmbT*.8+L*(.35+.25*c)),vW),1.); return; }
 if(r>1.) discard; vec3 N=normalize(uRt*q.x+uUp*q.y-V*sqrt(max(0.,1.-r*r)));
 if(vQ.z>.5){ float a=atan(q.y,q.x)+vQ.x*6.28; if(r>.74+.16*sin(a*2.)+.10*sin(a*5.)) discard; o=vec4(finish(vC.rgb*(L*mix(max(dot(N,uSun),0.),1.,uNight*.6)+amb(N)),vW),1.); return; }
 float n=texture(uNoise,q*.10+vQ.x*7.+vQ.y*.06).r-.5,m=texture(uNoise,q*.27-vQ.x*3.).g-.5,d=smoothstep(.12+.35*vQ.y,.85,(1.-r*r)*.7+n*.9+m*.45)*(1.-smoothstep(.85,1.,r)); d*=smoothstep(0.,.5,vW.y+q.y*vR.x)*smoothstep(1.,4.,vR.y);
 float hg=min(.64/pow(1.36-1.2*dot(V,uSun),1.5),4.); vec3 l=L*(.30+.35*max(dot(N,uSun),0.)+.30*hg*(1.-.5*d))+mix(uAmbH,uAmbT,.4); float a=vC.a*d; if(a<.004) discard; o=vec4(finish(vC.rgb*l,vW)*a,a); }`],
  // the glare round a lamp at night
  halo: [`#version 300 es
precision highp float; layout(location=0) in vec3 aP; uniform mat4 uVP; uniform float uPx; out float vD; void main(){ gl_Position=uVP*vec4(aP,1.); vD=exp(-gl_Position.w*.0016); gl_PointSize=clamp(17.*uPx/gl_Position.w,2.,300.); }`,
  `#version 300 es
precision highp float; in float vD; out vec4 o; void main(){ vec2 q=gl_PointCoord*2.-1.; float r=length(q); if(r>1.) discard; o=vec4(vec3(1.,.98,.95)*(.9*exp(-60.*r*r)+.13*(1.-r)*(1.-r)+.20*exp(-90.*abs(q.y)-4.*abs(q.x)))*vD,0.); }`],
  snow: [`#version 300 es
precision highp float; uniform mat4 uVP; uniform vec3 uEye,uDrift; uniform float uPx; out float vA; float h(float n){ return fract(sin(n)*43758.5453); }
void main(){ float i=float(gl_VertexID); vec3 B=vec3(34.,18.,34.); vec3 p=vec3(h(i*1.13),h(i*2.71+4.),h(i*3.37+9.))*B+uDrift*(.7+.6*h(i*5.1)); p.x+=sin(uDrift.y*.8+i)*.4; p=mod(p-uEye+B*.5,B)-B*.5+uEye; gl_Position=uVP*vec4(p,1.); gl_PointSize=clamp(.045*uPx/gl_Position.w,1.,9.); vA=p.y<.05?0.:.8; }`,
  `#version 300 es
precision highp float; in float vA; out vec4 o; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=vA*(1.-d*d)*step(d,1.); o=vec4(vec3(.96,.97,1.)*a,a); }`],
};
