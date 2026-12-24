// js/casino/downs3d.js: Picky Downs in 3D, with a TV director.
//
// Raw WebGL2, no libraries: the plant is downsWorld.js, the horses are downsHorse.js, the lens is downsLens.js, the shape
// of the track and each horse's trip are downsTrack.js. This file lights it, points the cameras and cuts between
// them. The flat Broadcast (downs2d.js) is the base class: its graphics are drawn on the 2D canvas on top, and it
// is the whole picture on a phone without WebGL2.
//
// Nothing here decides anything. The finishing order arrives from the server after betting closes; racePlan()
// lands on it, and a horse is always drawn with its NOSE at its place on the track, so the wire can't lie.
import { oddsText, raceTime, pos, standings, TRACK_M, lengthsText } from './racingLogic.js';
import { at, LAP, WIDTH, FINISH_S, onTurn, postW, racePaths, smooth, mix } from './downsTrack.js';
import { pose, GAIT, BONES, NOSE, LEG, toeOf, lenOf, stepsOf, strideAt, readMesh } from './downsHorse.js';
import { buildWorld, buildGate, buildDoor, buildCrowd, buildTrees, TREES, SH, SIGN, TOTE } from './downsWorld.js';
import { Lens, SunMap } from './downsLens.js';
import { Broadcast, looksOf, hashStr, TOWEL, TOWEL_INK, COAT, raceTimeText } from './downs2d.js';

const GEARS = [[2, 1], [1, 1], [1, 0.83], [0, 0.83], [0, 0.66], [0, 0.5]];   // [lens level, share of the pixels]
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const rgb = h => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const nrm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const picture = n => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = new URL(`../../img/downs/${n}.webp`, import.meta.url).href; });
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const P = (s, w, h) => { const a = at(s, w); return [a[0], h, a[1]]; };

// The light. Picked from the table and the race number, so a table sees the same sky, and never from the result.
// sun: where it is (on the TV cameras' side of the homestretch, as a broadcaster would have it). sunC, ambT: sun and sky in
// the proportions a light meter reads. E: exposure. img: a photographed sky (img/downs/, CC0), g: its brightness, el/az: where
// its sun stands, so clouds and shadows agree. The rest of the light (horizon, bounce off the dirt) is worked out below.
const SKIES = {
  day: { img: 'day', g: 3.2, az: 214.2, sun: [.60, .70, -.42], sunC: [3.05, 2.80, 2.35], ambT: [.34, .45, .68], ambH: [.42, .47, .55], fog: [.50, .58, .68], glow: [.30, .27, .22], E: .98, fogD: .00036, soft: .011, night: 0, grade: { sat: 1.0, gain: [1.01, 1, .99], lift: [0, .002, .006], glow: .35, vig: .10, grain: .018, sharp: .5 }, dof: .55 },
  gold: { img: 'gold', g: 1.9, az: 220.3, sun: [-.80, .30, -.50], sunC: [4.30, 2.75, 1.55], ambT: [.32, .40, .60], ambH: [.58, .48, .42], fog: [.60, .50, .43], glow: [.95, .56, .26], E: 1.12, fogD: .00030, soft: .018, night: 0, grade: { sat: 1.02, gain: [1.02, 1, .97], lift: [.004, .001, .006], glow: .5, vig: .12, grain: .018, sharp: .45 }, dof: .55 },
  gray: { img: 'gray', g: 2.3, az: 168, sun: [.35, .85, -.30], sunC: [.20, .20, .20], ambT: [1.10, 1.14, 1.20], ambH: [.72, .74, .77], fog: [.80, .82, .84], glow: [0, 0, 0], E: .86, fogD: .0010, soft: .06, night: 0, grade: { sat: .94, gain: [1, 1, 1.01], lift: [0, .001, .003], glow: .25, vig: .10, grain: .018, sharp: .5 }, dof: .5 },
  night: { img: 'gray', g: .016, az: 168, sun: [.34, .62, -.62], sunC: [2.45, 2.42, 2.30], ambT: [.12, .13, .165], ambH: [.17, .17, .18], fog: [.030, .034, .046], glow: [0, 0, 0], E: .96, fogD: .0010, soft: .026, night: 1, grade: { sat: .98, gain: [1, 1, 1.01], lift: [0, .001, .004], glow: .9, vig: .14, grain: .03, sharp: .4 }, dof: .5 },
  snow: { img: 'snow', g: 2.6, az: 209.5, sun: [.35, .80, -.40], sunC: [.22, .21, .20], ambT: [.94, .99, 1.08], ambH: [.80, .83, .88], fog: [.80, .83, .87], glow: [0, 0, 0], E: .86, fogD: .0017, soft: .06, night: 0, snow: 1, grade: { sat: .92, gain: [.99, 1, 1.02], lift: [.002, .004, .008], glow: .25, vig: .08, grain: .018, sharp: .45 }, dof: .5 },
  snownight: { img: 'gray', g: .030, az: 168, sun: [.34, .62, -.62], sunC: [2.10, 2.08, 2.0], ambT: [.17, .18, .22], ambH: [.22, .22, .24], fog: [.085, .09, .112], glow: [0, 0, 0], E: .92, fogD: .0022, soft: .03, night: 1, snow: 1, grade: { sat: .92, gain: [.99, 1, 1.02], lift: [.002, .003, .007], glow: .9, vig: .12, grain: .03, sharp: .4 }, dof: .5 },
};
for (const s of Object.values(SKIES)) {   // what the ground sends back up: the dirt (or the snow) lit by that sun and sky, less the horse's own shade
  const G = s.snow ? [.44, .43, .43] : [.27, .185, .115], y = s.sun[1] / Math.hypot(...s.sun); s.ambB = G.map((g, i) => g * (s.sunC[i] * y * .6 + s.ambT[i]));
}
export function skyFor(table, race, date = new Date()) {
  const k = hashStr(`sky${table}:${race}`) % 100, mo = date.getMonth(), winter = mo === 11 || mo < 2;
  if (winter) return k < 24 ? 'snow' : k < 42 ? 'snownight' : k < 62 ? 'gold' : k < 80 ? 'day' : 'night';
  return k < 36 ? 'day' : k < 62 ? 'gold' : k < 84 ? 'night' : 'gray';
}
export const isXmas = (d = new Date()) => (d.getMonth() === 11 && d.getDate() >= 1) || (d.getMonth() === 0 && d.getDate() <= 1);
export const CAMS = ['tv', 'horse', 'jockey', 'blimp'];
export const CAM_NAMES = { tv: 'TV', horse: 'My horse', jockey: 'Jockey cam', blimp: 'Blimp' };

export class Downs extends Broadcast {
  // glcv: the 3D picture; cv: the graphics on top of it. Throws when the phone can't do WebGL2.
  constructor(cv, glcv, { onLost } = {}) {
    super(cv);
    const gl = this.gl = glcv.getContext('webgl2', { alpha: false, antialias: false, stencil: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('no webgl2');
    this.glcv = glcv; this.is3d = true; this.mode = 'tv'; this.q = 1; this.step = 0; this.slow = 0; this.eye = [0, 5, 0]; this.tgt = [0, 0, 0]; this.fov = 40; this.VP = new Float32Array(16);
    this.dots = []; this.B = new Float32Array(BONES * 4); this.hero = 0; this.shot = ''; this.xmas = isXmas();
    this.lost = false; this.onLost = onLost; this.level = 2; this.pics = {};
    glcv.addEventListener('webglcontextlost', this._lost = e => { e.preventDefault(); this.lost = true; if (this.onLost) this.onLost(); });
  }
  // true when there is no graphics chip behind it: every frame would be drawn by the CPU
  software() { const gl = this.gl, x = gl.getExtension('WEBGL_debug_renderer_info'); return /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER))); }
  // Built in small steps so the page never stalls: the flat picture is up while this runs.
  async build3d() {
    const gl = this.gl, rest = () => new Promise(r => setTimeout(r, 0)); this.prog = {};
    for (const k of Object.keys(SH)) { this.prog[k] = this.program(k, SH[k]); await rest(); }
    this.lens = new Lens(gl, (n, x) => this.program(n, x)); this.sunMap = new SunMap(gl); await rest();
    this.world_ = this.mesh(buildWorld({ xmas: this.xmas })); await rest(); this.gate = this.mesh(buildGate()); this.door = this.mesh(buildDoor());
    await this.bodies(); await rest(); this.crowdM(); this.treeM(); this.noise(); await rest(); this.textures(); await this.pictures(); if (this.lost) throw new Error('context lost');
    this.dotBuf = gl.createBuffer(); this.dotVao = gl.createVertexArray(); this.dotData = new Float32Array(900 * 8);
    gl.bindVertexArray(this.dotVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf); gl.bufferData(gl.ARRAY_BUFFER, this.dotData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    this.none = gl.createVertexArray(); gl.bindVertexArray(null); return this;
  }
  destroy() { this.glcv.removeEventListener('webglcontextlost', this._lost); const x = this.gl.getExtension('WEBGL_lose_context'); if (x && !this.lost) x.loseContext(); this.lost = true; }

  program(name, [vs, fs]) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getShaderInfoLog(h)}`); gl.attachShader(p, h); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let k = 0; k < n; k++) { const a = gl.getActiveUniform(p, k).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); }
    return { p, u };
  }
  mesh(m) {
    const gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.buf, gl.STATIC_DRAW);
    [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.BYTE, true, 12], [2, 1, gl.UNSIGNED_BYTE, false, 15], [3, 3, gl.UNSIGNED_BYTE, true, 16], [4, 2, gl.FLOAT, false, 20]].forEach(([l, n, t, z, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, t, z, 28, o); });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { v, n: m.count, at: m.at, near: m.near };
  }
  // the horse and the jockey: two sizes each, the light one for the shadow and for anything far off
  async bodies() {
    const gl = this.gl, get = async n => { const r = await fetch(new URL(`../../img/downs/${n}.bin`, import.meta.url)); if (!r.ok) throw new Error(n); return readMesh(await r.arrayBuffer()); };
    const vao = m => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
      [[0, 3, gl.SHORT, true, 0], [1, 2, gl.UNSIGNED_BYTE, false, 6], [2, 4, gl.UNSIGNED_BYTE, null, 8], [3, 4, gl.UNSIGNED_BYTE, true, 12], [4, 2, gl.UNSIGNED_SHORT, true, 16], [5, 4, gl.BYTE, true, 20]].forEach(([l, n, t, z, o]) => { gl.enableVertexAttribArray(l); if (z === null) gl.vertexAttribIPointer(l, n, t, 24, o); else gl.vertexAttribPointer(l, n, t, z, 24, o); });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW); gl.bindVertexArray(null); return { v, n: m.i.length }; };
    const [h, j, hn, hm, jn] = await Promise.all([get('horse'), get('jockey'), picture('horse-n'), picture('horse-m'), picture('jockey-n')]); if (this.lost) return;
    this.hm = h.map(vao); this.jm = j.map(vao); this.tex(15, jn, { mip: true }); this.tex(13, hn, { mip: true }); this.tex(14, hm, { mip: true });
  }
  crowdM() {
    const gl = this.gl, d = buildCrowd(), v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); });
    gl.bindVertexArray(null); this.cr = { v, n: d.length / 8 };
  }
  treeM() {
    const gl = this.gl, d = buildTrees(), v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    [[0, 0], [1, 16]].forEach(([l, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); }); gl.bindVertexArray(null); this.tr = { v, n: d.length / 8 };
  }
  tex(unit, src, { mip = false, wrap = false } = {}) {
    const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    if (src.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, src.w, src.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const a of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, a, wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    const x = gl.getExtension('EXT_texture_filter_anisotropic'); if (x && mip) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  // ---- the photographed parts (img/downs/): two grounds and tonight's sky. Until one arrives, or if it never does, a plain
  // stand-in holds its place, so a bad connection costs detail and nothing else.
  async pictures() {
    const gl = this.gl, flat = (unit, px) => this.tex(unit, { data: new Uint8Array(px), w: 1, h: 1 }); flat(5, [128, 128, 128, 160]); flat(6, [128, 128, 128, 160]); this.skyT = flat(11, [150, 160, 175, 255]);
    const ground = async (unit, name) => {   // the file is brightness on top of height; the slopes are worked out here
      const im = await picture(name), n = im.width, c = document.createElement('canvas'); c.width = n; c.height = n * 2; const k = c.getContext('2d', { willReadFrequently: true }); k.drawImage(im, 0, 0); const s = k.getImageData(0, 0, n, n * 2).data, d = new Uint8Array(n * n * 4), H = (x, y) => s[(((y + n) % n + n) * n + (x + n) % n) * 4];
      for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { d[i] = s[(y * n + x) * 4]; d[i + 1] = Math.max(0, Math.min(255, 128 + (H(x - 1, y) - H(x + 1, y)) * 1.1)); d[i + 2] = Math.max(0, Math.min(255, 128 + (H(x, y - 1) - H(x, y + 1)) * 1.1)); d[i + 3] = H(x, y); }
      if (!this.lost) this.tex(unit, { data: d, w: n, h: n }, { mip: true, wrap: true });
    };
    await Promise.race([Promise.allSettled([ground(5, 'dirt'), ground(6, 'grass'), picture('people').then(im => { if (!this.lost) { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); this.tex(16, im, { mip: true }); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); this.folk = true; } }), picture('trees').then(im => { if (!this.lost) { this.tex(12, im, { mip: true }); this.woods = true; } })]), new Promise(r => setTimeout(r, 6000))]);
  }
  async skyPic(name) {
    if (this.pics[name]) { this.skyT = this.pics[name]; return; } if (this.pics[name] === null) return; this.pics[name] = null;
    try { const im = await picture('sky-' + name); if (this.lost) return; const gl = this.gl, t = this.tex(11, im); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); this.pics[name] = t; this.skyT = t; } catch { delete this.pics[name]; }
  }
  // units: 5 dirt, 6 grass, 7 the sun's shadow map, 8 to 10 the lens, 11 the sky;
  // units: 0 noise, 1 signs, 2 tote, 3 gate numbers, 4 silks and towels
  noise() {
    const N = 256, d = new Uint8Array(N * N * 4), g = [];   // tileable value noise, four different grains
    let s = 12345; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let c = 0; c < 4; c++) { const G = [8, 16, 64, 256][c], a = Array.from({ length: G * G }, rnd); g.push([G, a]); }
    const lay = g.map(([G, a]) => { const o = new Float32Array(N * N), k = G / N; for (let y = 0, i = 0; y < N; y++) { const fy = y * k, iy = fy | 0, uy = smooth(fy - iy), r0 = iy * G, r1 = ((iy + 1) % G) * G; for (let x = 0; x < N; x++, i++) { const fx = x * k, ix = fx | 0, jx = (ix + 1) % G, ux = smooth(fx - ix), p = a[r0 + ix], q = a[r1 + ix]; o[i] = (p + (a[r0 + jx] - p) * ux) * (1 - uy) + (q + (a[r1 + jx] - q) * ux) * uy; } } return o; });
    for (let c = 0; c < 4; c++) { let tot = 0; for (let o = c, amp = 1; o < 4; o++, amp *= 0.5) tot += amp; for (let i = 0; i < N * N; i++) { let v = 0; for (let o = c, amp = 1; o < 4; o++, amp *= 0.5) v += amp * lay[o][i]; d[i * 4 + c] = 255 * v / tot; } }
    this.tex(0, { data: d, w: N, h: N }, { mip: true, wrap: true });
  }
  textures() {
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
    let [c, k] = mk(1024, 512); this.signC = c; this.signs(k); this.signT = this.tex(1, c, { mip: true });
    [c, k] = mk(768, 248); this.toteC = c; this.toteK = k; this.toteT = this.tex(2, c); this.toteKey = '';
    [c, k] = mk(384, 64); k.textAlign = 'center'; k.textBaseline = 'middle'; k.font = "700 50px 'Oswald',sans-serif";
    for (let i = 0; i < 6; i++) { k.fillStyle = TOWEL[i]; k.fillRect(i * 64, 0, 64, 64); k.fillStyle = TOWEL_INK[i]; k.fillText(String(i + 1), i * 64 + 32, 35); }
    this.tex(3, c, { mip: true });
    [c, k] = mk(512, 1024); this.silkC = c; this.silkK = k; this.silkT = this.tex(4, c, { mip: true });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (this.lost) return; this.signs(this.signC.getContext('2d')); this.up(1, this.signT, this.signC, true); this._fv = null; this.toteKey = ''; }).catch(() => {});
  }
  up(unit, t, c, mip) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); if (mip) gl.generateMipmap(gl.TEXTURE_2D); }
  signs(k) {
    const box = ([x, y, w, h], bg, fg, text, font, sp = 0) => { k.fillStyle = bg; k.fillRect(x, y, w, h); k.fillStyle = fg; k.font = font; k.textAlign = 'center'; k.textBaseline = 'middle'; if ('letterSpacing' in k) k.letterSpacing = sp + 'px'; k.fillText(text, x + w / 2, y + h / 2 + 4); };
    box(SIGN.roof, '#14181d', '#f0c75e', 'PICKY DOWNS', "700 104px 'Oswald',sans-serif", 16);
    box(SIGN.gate, '#123a24', '#f0c75e', 'PICKY DOWNS', "700 46px 'Oswald',sans-serif", 6);
    box(SIGN.bed, '#1d5a2c', '#fff8e6', this.xmas ? 'MERRY CHRISTMAS, LOSERS' : 'PICKY DOWNS', "700 84px 'Oswald',sans-serif", 6);
    box(SIGN.rail, '#123a24', '#f4f1e6', 'THE LOSERS', "700 40px 'Oswald',sans-serif", 4);
    box(SIGN.ad, '#7a1f22', '#f4efe2', 'NO REFUNDS   \u2022   NO MERCY   \u2022   PICKY DOWNS   \u2022   NO REFUNDS   \u2022   NO MERCY', "600 40px 'Oswald',sans-serif", 3);
  }
  // each horse's silks (back and front of the body) and its numbered towel, one row a horse
  silks(lk) {
    const k = this.silkK;
    lk.forEach((L, i) => {
      const y = i * 128, { c1, c2, pat } = L; k.save(); k.beginPath(); k.rect(0, y, 256, 128); k.clip(); k.fillStyle = c1; k.fillRect(0, y, 256, 128); k.fillStyle = c2; k.strokeStyle = c2;
      // around the body runs across (the spine is at both edges), hip to neck runs down
      for (const x of [0, 128, 256]) {
        const poly = pts => { k.beginPath(); pts.forEach(([a, b], j) => (j ? k.lineTo(x + a, y + b) : k.moveTo(x + a, y + b))); k.closePath(); k.fill(); };
        if (pat === 'sash') poly([[-64, 14], [-64, 48], [64, 112], [64, 78]]);
        else if (pat === 'hoops') { k.fillRect(0, y + 22, 256, 20); k.fillRect(0, y + 66, 256, 20); }
        else if (pat === 'stars' || pat === 'dots') for (const [a, b] of [[-34, 26], [6, 40], [34, 66], [-20, 78], [16, 100]]) { k.beginPath(); k.arc(x + a, y + b, pat === 'stars' ? 11 : 8, 0, 7); k.fill(); }
        else if (pat === 'diamond') poly([[0, 22], [34, 62], [0, 102], [-34, 62]]);
        else if (pat === 'chevron') poly([[-64, 34], [0, 74], [64, 34], [64, 62], [0, 102], [-64, 62]]);
        else if (pat === 'quartered') { k.fillRect(x, y, 64, 62); k.fillRect(x - 64, y + 62, 64, 66); }
        else if (pat === 'braces') { k.fillRect(x - 34, y, 15, 128); k.fillRect(x + 19, y, 15, 128); }
        else if (pat === 'cross') { k.lineWidth = 15; k.beginPath(); k.moveTo(x - 60, y + 8); k.lineTo(x + 60, y + 120); k.moveTo(x + 60, y + 8); k.lineTo(x - 60, y + 120); k.stroke(); }
        else if (pat === 'halves') k.fillRect(x, y, 64, 128);
      }
      k.restore();
      k.fillStyle = TOWEL[i]; k.fillRect(256, y, 256, 128); k.strokeStyle = 'rgba(0,0,0,.35)'; k.lineWidth = 5; k.strokeRect(259, y - 6, 250, 131);
      k.fillStyle = TOWEL_INK[i]; k.textAlign = 'center'; k.textBaseline = 'middle'; k.font = "700 104px 'Oswald',sans-serif"; k.fillText(String(i + 1), 384, y + 70);
    });
    k.fillStyle = '#f4f1e8'; k.fillRect(0, 768, 512, 128); this.up(4, this.silkT, this.silkC, true);
  }
  field(v) {
    if (this._fv === v.horses) return this._lk;
    this._fv = v.horses; const lk = this._lk = v.horses.map((h, i) => looksOf(h, i + 1)); this.silks(lk);
    this.coats = lk.concat([null]).map((L, i) => {   // the seventh is the outrider's grey pony
      const out = !L, K = COATS[out ? 3 : L.coat], c = new Float32Array(18), shade = L ? .74 + (hashStr(`${v.horses[i].name}coat`) % 100) / 100 * .62 : 1; [K.body.map(x => x * shade), K.belly.map(x => x * shade), K.points, K.mane, out ? [.1, .1, .1] : lin(L.c1), this.sky.snow ? [.20, .155, .115] : [.21, .15, .10]].forEach((x, j) => c.set(x, j * 3));
      const pal = new Float32Array(15); [out ? [.42, .02, .02] : lin(['hoops', 'stars', 'dots'].includes(L.pat) ? L.c2 : L.c1), out ? [.012, .012, .014] : lin(L.cap ? L.c2 : L.c1), i % 3 === 1 ? [.20, .10, .055] : [.46, .26, .18], [[.55, .54, .50], [.03, .04, .09], [.40, .38, .34]][i % 3], [[.045, .022, .012], [.020, .016, .014], [.50, .48, .44]][i % 3]].forEach((x, j) => pal.set(x, j * 3));
      return { c, pal, sock: [0, 1, 2, 3].map(j => (L && (L.socks >> j) & 1 ? [.34, .27, .42, .30][(i + j) % 4] : 0)), blaze: L && L.blaze ? 1 : 0, dapple: K.dapple || 0, hood: L && L.blinkers ? 1 : 0 };
    });
    return lk;
  }

  resize() {
    const cv = this.cv, W = cv.clientWidth || 360, phone = W <= 480, vh = globalThis.innerHeight || 700;
    const H = this.big ? Math.round(phone ? Math.min(W * 0.8, vh * 0.5) : Math.min(W * 0.62, vh * 0.6)) : Math.round(phone ? W * 0.6 : Math.min(W * 0.5, 340));
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2), gd = Math.max(0.75, dpr * this.q);
    if (W === this.W && H === this.H && dpr === this.dpr && gd === this.gd) return;
    if (W !== this.W || H !== this.H || dpr !== this.dpr) { cv.style.height = H + 'px'; this.glcv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    this.W = W; this.H = H; this.dpr = dpr; this.gd = gd;
    this.glcv.width = Math.round(W * gd); this.glcv.height = Math.round(H * gd);
  }
  // When a phone can't keep up: first the focus falloff and half the antialiasing, then pixels, then the glow. Never fewer
  // horses. A phone held to 30 (Low Power Mode) looks slow too: if one step down changes nothing, it's the cap, so undo it.
  pace(dt) {
    if (dt <= 0 || dt > 0.3) return; this.ema = this.ema ? this.ema * 0.95 + dt * 0.05 : dt; this.dev = (this.dev || 0) * 0.95 + Math.abs(dt - this.ema) * 0.05; const cap = Math.abs(this.ema - 1 / 30) < 0.0012 && this.dev < 0.004;
    this.slow = this.ema > (this.held ? 0.043 : 0.0235) ? this.slow + dt : 0; if (this.slow < 1.2) return;
    if (this.probe && cap) { this.held = true; this.probe = false; this.gear(this.step - 1); } else if (this.step < GEARS.length - 1) { this.probe = cap; this.gear(this.step + 1); }
  }
  gear(k) { this.step = k; [this.level, this.q] = GEARS[k]; this.slow = 0; this.ema = 0; this.dev = 0; }
  tick(now) { const raw = this.last ? (now - this.last) / 1000 : 0; this.pace(raw); return super.tick(now); }

  // ------------------------------------------------------------------ cameras
  // fov: vertical degrees. k = 0 cuts; otherwise the camera chases with that stiffness.
  look(eye, tgt, fov, k = 0) {
    const f = k ? 1 - Math.exp(-this.dt * k) : 1;
    for (let j = 0; j < 3; j++) { this.eye[j] += (eye[j] - this.eye[j]) * f; this.tgt[j] += (tgt[j] - this.tgt[j]) * f; }
    this.fov += (fov - this.fov) * f;
  }
  // the vertical angle that fits `span` meters across the picture from `dist` away
  fit(span, dist, lo = 4, hi = 62) { const h = 2 * Math.atan(span / 2 / dist), v = 2 * Math.atan(Math.tan(h / 2) * this.H / this.W); return Math.max(lo, Math.min(hi, v * 57.3)); }
  // aim at a spot on the track so the ground under it sits `low` of the way up the picture
  frame(eye, s, w, fov, k, low = 0.27) { const g = P(s, w, 0), D = Math.hypot(g[0] - eye[0], g[2] - eye[2]), drop = Math.atan2(eye[1], D), up = drop - Math.atan((1 - 2 * low) * Math.tan(fov / 114.6)); return this.look(eye, [g[0], eye[1] - Math.tan(up) * D, g[2]], fov, k); }
  setVP() {
    const { eye, tgt } = this, a = this.W / this.H, z = this.shake || 0, t = this.last / 1000;
    const f = nrm([tgt[0] - eye[0] + z * Math.sin(t * 31), tgt[1] - eye[1] + z * Math.sin(t * 43 + 1), tgt[2] - eye[2]]), r = nrm(cross(f, [0, 1, 0])), u = cross(r, f);
    const n = Math.max(0.12, Math.min(2, 0.015 * Math.hypot(tgt[0] - eye[0], tgt[2] - eye[2]))), F = 2600, s = 1 / Math.tan(this.fov / 114.6), A = (F + n) / (n - F), B = 2 * F * n / (n - F), d = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]);
    const sx = s / a, V = this.VP, dr = d(r), du = d(u), df = d(f);
    for (let j = 0; j < 3; j++) { V[j * 4] = r[j] * sx; V[j * 4 + 1] = u[j] * s; V[j * 4 + 2] = -f[j] * A; V[j * 4 + 3] = f[j]; }
    V[12] = dr * sx; V[13] = du * s; V[14] = -df * A + B; V[15] = df; this.bas = { f, r, u, tan: [a / s, 1 / s] };
  }
  scr(p) { const V = this.VP, w = V[3] * p[0] + V[7] * p[1] + V[11] * p[2] + V[15]; if (w < 0.1) return null; return [(V[0] * p[0] + V[4] * p[1] + V[8] * p[2] + V[12]) / w * this.W / 2 + this.W / 2, this.H / 2 - (V[1] * p[0] + V[5] * p[1] + V[9] * p[2] + V[13]) / w * this.H / 2, w]; }

  // ------------------------------------------------------------------ the frame
  // S: { horses: [{ i, n, s (the NOSE, m from the gate), w, gait, p, push, whip, punch, crouch, out, gar, mine, dust, self }], gate: -1 | open 0..1, tote, roar }
  draw(S) {
    if (this.lost) return;
    const gl = this.gl, sky = this.sky, t = (this.last / 1000) % 3600, cut = this._shot !== this.shot || Math.hypot(...this.eye.map((x, j) => x - (this._eye || [1e9, 0, 0])[j])) > 4; this._shot = this.shot; this._eye = this.eye.slice(); this.setVP(); this.skyPic(sky.img);
    if (S.tote) this.toteUp(S.tote);
    const sun = nrm(sky.sun), sm = this.sunMap, use = (k, VP = this.VP) => {
      const { p, u } = this.prog[k]; gl.useProgram(p); const v3 = (n, v) => u[n] && gl.uniform3fv(u[n], v), f1 = (n, v) => u[n] && gl.uniform1f(u[n], v);
      if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, VP); if (u.uLVP) gl.uniformMatrix4fv(u.uLVP, false, sm.VP); v3('uSun', sun); v3('uSunC', sky.sunC); v3('uAmbT', sky.ambT); v3('uAmbH', sky.ambH); v3('uAmbB', sky.ambB); v3('uFog', sky.fog); v3('uGlowC', sky.glow); v3('uEye', this.eye);
      f1('uFogD', sky.fogD); f1('uSnow', sky.snow || 0); f1('uNight', sky.night); f1('uTime', t); f1('uExp', sky.E); f1('uSoft', sky.soft * .5 / sm.r); f1('uPx', this.glcv.height / 2 / Math.tan(this.fov / 114.6));
      ['uNoise', 'uSign', 'uTote', 'uInk', 'uTex', 'uDirt', 'uGrass', 'uShMap'].forEach((n, j) => u[n] && gl.uniform1i(u[n], j)); return u;
    };
    for (const h of S.horses) {
      const L = h.B || (h.B = new Float32Array(BONES * 4)); h.Q = h.Q || new Float32Array(BONES * 4); pose(L, { gait: h.gait, p: h.p, t, stride: h.stride, lead: h.lead, launch: h.launch, crouch: h.crouch, push: h.push, whip: h.whip, punch: h.punch, seed: h.i * 1.7, headUp: h.up }, h.Q);
      const nose = L[20] * NOSE[0] - L[21] * NOSE[1] + L[22]; h.M = this.model(h.s - nose, h.w, h.yaw || 0); h.nose = nose;
    }
    const gate = (u, draw) => {
      gl.uniformMatrix4fv(u.uModel, false, this.model(0, 0, 0)); gl.bindVertexArray(this.gate.v); gl.drawElements(gl.TRIANGLES, this.gate.n, gl.UNSIGNED_INT, 0); gl.bindVertexArray(this.door.v); const a = Math.min(1, S.gate) * 1.75;
      for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { gl.uniformMatrix4fv(u.uModel, false, this.model(0.05, postW(i) + s * 0.6, 0, s * a, s > 0)); gl.drawElements(gl.TRIANGLES, this.door.n, gl.UNSIGNED_INT, 0); }
    };
    const body = (h, u, far, kit) => {
      const m = (kit ? this.jm : this.hm)[far ? 1 : 0], c = this.coats[h.out ? 6 : h.i]; gl.uniformMatrix4fv(u.uModel, false, h.M); gl.uniform4fv(u.uB, h.Q); if (u.uGar) gl.uniform1f(u.uGar, h.gar ? 1 : 0); if (u.uMark) gl.uniform4f(u.uMark, c.blaze, h.wet || 0, h.mud || 0, c.dapple);
      if (u.uCoat) { gl.uniform3fv(u.uCoat, c.c); gl.uniform4fv(u.uSock, c.sock); gl.uniform1f(u.uHoodOn, c.hood); } if (u.uPal) { gl.uniform3fv(u.uPal, c.pal); gl.uniform1f(u.uRow, h.out ? 6 : h.i); gl.uniform1f(u.uSelf, h.self ? 1 : 0); gl.uniform1f(u.uWind, h.gait === 'gallop' ? 1 : 0.06); }
      gl.bindVertexArray(m.v); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
    };
    // the horses that can be in the picture; the sun map is fitted to them
    const seen = S.horses.filter(h => { const p = this.scr([h.M[12], 1.2, h.M[14]]), d = Math.hypot(h.M[12] - this.eye[0], h.M[14] - this.eye[2]); return d < 7 || (p && p[0] > -this.W * .8 && p[0] < this.W * 1.8); }), near = seen.length ? seen : S.horses.slice(0, 1);
    const xs = near.map(h => h.M[12]), zs = near.map(h => h.M[14]), c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2], R = Math.max(5, Math.min(34, Math.hypot(Math.max(...xs) - c[0], Math.max(...zs) - c[1]) + 4.5));
    this._r = this._r && !cut && Math.abs(this._r - R) < 3 ? this._r + (R - this._r) * .1 : R;
    sm.aim(sun, c, this._r); sm.begin(); { let u = use('horseSun', sm.VP); for (const h of near) { gl.uniform1f(u.uK, 2); body(h, u, true); gl.uniform1f(u.uK, 2.4); body(h, u, true, true); } u = use('worldSun', sm.VP); gl.uniformMatrix4fv(u.uModel, false, IDENT); gl.bindVertexArray(this.world_.v); gl.drawElements(gl.TRIANGLES, this.world_.near, gl.UNSIGNED_INT, this.world_.at * 4); if (S.gate >= 0) gate(u); } sm.end();
    this.lens.size(this.glcv.width, this.glcv.height, this.level); this.lens.begin(); gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, sm.t); gl.activeTexture(gl.TEXTURE0 + 11); gl.bindTexture(gl.TEXTURE_2D, this.skyT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    let u = use('horse'); gl.uniform1i(u.uHN, 13); gl.uniform1i(u.uHM, 14); for (const h of seen) body(h, u, this.size(h) < 110); u = use('kit'); gl.uniform1i(u.uJN, 15); gl.uniform1i(u.uTex, 4); for (const h of seen) body(h, u, this.size(h) < 110, true);
    u = use('world'); gl.uniformMatrix4fv(u.uModel, false, IDENT); gl.bindVertexArray(this.world_.v); gl.drawElements(gl.TRIANGLES, this.world_.n, gl.UNSIGNED_INT, 0); if (S.gate >= 0) gate(u);
    if (this.folk) { u = use('crowd'); gl.uniform1i(u.uPpl, 16); gl.uniform1f(u.uRoar, S.roar || 0); gl.bindVertexArray(this.cr.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.cr.n); }
    if (this.woods) { u = use('tree'); gl.uniform1i(u.uTree, 12); gl.uniform1fv(u.uAsp, TREES.map(t => t[0])); gl.bindVertexArray(this.tr.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.tr.n); }
    // the sky behind everything drawn so far
    u = use('sky'); { const b = this.bas, f = Math.atan2(sun[0], -sun[2]) / 6.28319; gl.depthMask(false); gl.uniform3fv(u.uF, b.f); gl.uniform3fv(u.uR, b.r); gl.uniform3fv(u.uU, b.u); gl.uniform2fv(u.uTan, b.tan); gl.uniform1i(u.uSky, 11); gl.uniform1f(u.uYaw, sky.az / 360 - f); gl.uniform3f(u.uSkyG, sky.g, sky.g, sky.g * (sky.night ? 1.25 : 1)); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    // the darkening where a body and four hooves meet the ground
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); u = use('touch'); const C = this.touchC || (this.touchC = new Float32Array(28));
    for (const h of seen) { this.contact(h, C); gl.uniformMatrix4fv(u.uModel, false, h.M); gl.uniform4fv(u.uC, C); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const h of S.horses) if (h.dust) this.kick(h);
    this.puffs(use);
    if (sky.snow) { u = use('snow'); gl.uniform3fv(u.uDrift, [t * 1.1, -t * 1.9, t * 0.6]); gl.bindVertexArray(this.none); gl.drawArrays(gl.POINTS, 0, 700); }
    const foc = near.length ? Math.hypot(c[0] - this.eye[0], c[1] - this.eye[2]) : 15;
    this.lens.end({ VP: this.VP, bas: this.bas, eye: this.eye, dt: this.dt * (this.rate || 1), foc: foc + this._r, dof: sky.dof * Math.max(.25, Math.min(1, 1.5 - this.fov / 50)), cut, grade: sky.grade });
    this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); this.g.clearRect(0, 0, this.W, this.H);
  }
  // chest, barrel, rump and the four hooves, in the world: x y z and size
  // about how long a horse is on the screen, in canvas pixels
  size(h) { return this.glcv.height * 1.7 / Math.tan(this.fov / 114.6) / Math.max(1, Math.hypot(h.M[12] - this.eye[0], this.eye[1] - 1, h.M[14] - this.eye[2])); }
  contact(h, C) {
    const B = h.B, put = (k, b, x, y, z, r) => { const q = this.on(h, B[b * 4] * x - B[b * 4 + 1] * y + B[b * 4 + 2], B[b * 4 + 1] * x + B[b * 4] * y + B[b * 4 + 3], z); C.set([q[0], Math.max(.02, q[1]), q[2], r], k * 4); };
    put(0, 2, .45, 1.2, 0, .33); put(1, 1, 0, 1.2, 0, .34); put(2, 0, -.7, 1.25, 0, .33); ['hl', 'hr', 'fl', 'fr'].forEach((n, k) => { const f = toeOf(B, n), q = this.on(h, f[0] - .05, f[1], [-.10, .156, -.114, .067][k]); C.set([q[0], Math.max(.02, q[1] + .04), q[2], .085], (3 + k) * 4); });
  }
  model(s, w, yaw, turn = 0, flip = false) {   // where a thing at (s, w) stands and faces
    const [x, z, dx, dz] = at(s, w), a = yaw + turn, c = Math.cos(a), S = Math.sin(a), fx = dx * c - dz * S, fz = dz * c + dx * S, k = flip ? -1 : 1, roll = 0.075 * onTurn(s) * (turn ? 0 : 1);
    const M = new Float32Array(16); M[0] = fx; M[2] = fz; M[4] = fz * roll; M[5] = 1; M[6] = -fx * roll; M[8] = -fz * k; M[10] = fx * k; M[12] = x; M[14] = z; M[15] = 1; return M;
  }
  // a point on a horse's body (its own meters) in the world
  on(h, x, y, z) { const M = h.M; return [M[0] * x + M[4] * y + M[8] * z + M[12], y, M[2] * x + M[6] * y + M[10] * z + M[14]]; }

  toteUp(T) {
    const key = JSON.stringify(T) + (T.lamp === 'PHOTO' ? Math.floor(this.last / 280) % 2 : ''); if (key === this.toteKey || (this.toteAt && this.last - this.toteAt < 120)) return; this.toteKey = key; this.toteAt = this.last;
    const k = this.toteK, W = 768, H = 248; k.fillStyle = '#07080a'; k.fillRect(0, 0, W, H); k.textBaseline = 'middle'; k.font = "600 38px 'Oswald',sans-serif";
    k.fillStyle = '#f0c75e'; k.textAlign = 'left'; k.fillText(T.race, 18, 30); k.fillStyle = '#ffb02e'; k.textAlign = 'right'; k.fillText(T.right, W - 18, 30); k.textAlign = 'center';
    T.cols.forEach((c, i) => { const x = 18 + 122 * (i + 0.5); k.fillStyle = TOWEL[c.n - 1]; k.fillRect(x - 27, 66, 54, 52); if (c.n === 6) { k.strokeStyle = '#8a8a86'; k.lineWidth = 2; k.strokeRect(x - 26, 67, 52, 50); } k.fillStyle = TOWEL_INK[c.n - 1]; k.font = "700 42px 'Oswald',sans-serif"; k.fillText(String(c.n), x, 95); k.fillStyle = c.hot ? '#fff3c4' : '#ffb02e'; k.font = "600 40px 'Oswald',sans-serif"; k.fillText(c.bot, x, 150); });
    if (T.lamp) { const on = T.lamp === 'OFFICIAL' || Math.floor(this.last / 280) % 2; k.fillStyle = T.lamp === 'PHOTO' ? (on ? '#c62828' : '#3a1010') : '#15803d'; k.fillRect(W / 2 - 100, 6, 200, 46); k.fillStyle = '#fff'; k.font = "700 34px 'Oswald',sans-serif"; k.fillText(T.lamp, W / 2, 31); }
    if (T.foot) { k.fillStyle = '#ffcf6e'; k.font = "600 34px 'Oswald',sans-serif"; k.fillText(T.foot, W / 2, 212); }
    this.up(2, this.toteT, this.toteC);
  }

  // ---- dirt, dust, breath, confetti
  add(p, v, life, size, grow, c, a, grav) { if (this.dots.length < 880) this.dots.push({ p, v, t: 0, life, size, grow, c, a, grav }); }
  // Dirt leaves a hoof twice a stride: a puff when it lands, clods off the toe as it digs out. Hinds do most of it.
  kick(h) {
    const [, , dx, dz] = at(h.s, h.w), sp = h.sp || 18, snow = this.sky.snow ? 1 : 0, r = Math.random, K = this.kp || (this.kp = []), was = K[h.i] == null ? h.p : K[h.i], G = GAIT.gallop, thin = this.level > 0 ? 1 : 0.5; K[h.i] = h.p; let go = h.p - was; go -= Math.floor(go); if (go > 0.4) return;
    for (const n of ['hl', 'hr', 'fl', 'fr']) {
      const hind = n[0] === 'h', S = hind ? G.Sh : G.Sf, on = mix(G.at[n], G.left[n], h.lead || 0), hit = x => { let q = h.p - x; q -= Math.floor(q); return q < go; }, toe = () => { const f = toeOf(h.B, n); return this.on(h, f[0], Math.max(.03, f[1]), n[1] === 'l' ? -.11 : .11); };
      if (hit(on + S * .96)) for (let k = (hind ? 5 + r() * 5 : 2 + r() * 2) * h.dust * thin; k > r(); k--) { const back = -1 + r() * 6, side = (r() - .5) * 2.2, big = r() * r(); this.add(toe(), [dx * back - dz * side, 2.2 + r() * (hind ? 4.6 : 2.6), dz * back + dx * side], 1.5, .007 + big * .024, 0, r() < .5 ? [.36, .27, .19] : [.27, .195, .135], 1, 9.8); }
      if (hit(on) || hit(on + S)) this.add(toe(), [dx * sp * .16 + (r() - .5) * .8, .35 + r() * .5, dz * sp * .16 + (r() - .5) * .8], .9 + r() * .5, .16, 1.15, snow ? [.62, .60, .58] : [.50, .38, .27], (this.sky.night ? .16 : .26) * h.dust, -.05);
    }
  }
  confetti(c) { const r = Math.random, C = [[.94, .78, .35], [.85, .16, .18], [.95, .95, .92], [.16, .45, .28]]; for (let k = 0; k < 3; k++) this.add([c[0] + (r() - .5) * 9, 5.5 + r() * 2, c[2] + (r() - .5) * 7], [(r() - .5) * 1.4, -.6, (r() - .5) * 1.4], 3.6, 0.09, 0, C[(r() * 4) | 0], 1, 0.35); }
  puffs(use) {
    const gl = this.gl, dt = this.dt, D = this.dotData; let n = 0; const k0 = this.sky.night ? 0.8 : 1;
    this.dots = this.dots.filter(d => (d.t += dt) < d.life);
    for (const d of this.dots) {
      const drag = d.grow ? Math.exp(-dt * 1.6) : 1; for (let j = 0; j < 3; j++) { d.v[j] *= drag; d.p[j] += d.v[j] * dt; } d.v[1] -= d.grav * dt; if (d.p[1] < 0.04) { d.p[1] = 0.04; d.v[0] *= 0.6; d.v[2] *= 0.6; d.v[1] = 0; }
      const u = d.t / d.life, a = d.a >= 1 ? 1 : d.a * (1 - u) * Math.min(1, u * 8); D.set([d.p[0], d.p[1], d.p[2], (d.size + d.grow * d.t) * 2, d.c[0] * k0, d.c[1] * k0, d.c[2] * k0, a], n * 8); n++;
    }
    if (!n) return; use('dots'); gl.bindVertexArray(this.dotVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, D, 0, n * 8); gl.drawArrays(gl.POINTS, 0, n);
  }

  // ------------------------------------------------------------------ graphics over the picture
  chip(h, text, gold) {
    const p = this.scr(this.on(h, 0.3, 2.62, 0)); if (!p || p[0] < -20 || p[0] > this.W + 20) return;
    const g = this.g, x = p[0], y = Math.max(16, p[1] - 6), w = gold ? 30 : 16; g.fillStyle = gold ? '#F0C75E' : TOWEL[h.i]; g.strokeStyle = '#111'; g.lineWidth = 1;
    g.beginPath(); g.roundRect ? g.roundRect(x - w / 2, y - 13, w, 14, 3) : g.rect(x - w / 2, y - 13, w, 14); g.fill(); g.stroke(); g.beginPath(); g.moveTo(x - 3.5, y + 1); g.lineTo(x + 3.5, y + 1); g.lineTo(x, y + 5); g.fill();
    g.fillStyle = gold ? '#111' : TOWEL_INK[h.i]; g.font = "700 10px 'Oswald',sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y - 5.5);
  }
  tags(hs, all) { const o = hs.filter(h => !h.out).sort((a, b) => (this.scr(this.on(b, 0, 2, 0)) || [0, 0, 0])[2] - (this.scr(this.on(a, 0, 2, 0)) || [0, 0, 0])[2]); if (all) for (const h of o) if (!h.mine) this.chip(h, String(h.n)); for (const h of o) if (h.mine && !h.self) this.chip(h, 'YOU', true); }
  map(fr, mine) {   // the whole oval, the way it lies from the stands
    const g = this.g, W = this.W, mw = Math.min(104, W * 0.27), sc = mw / 770, mh = 330 * sc, ox = W - mw - 7, oy = 7, q = (s, w) => { const a = at(s, w); return [ox + (a[0] + 481) * sc, oy + (a[1] + 293) * sc]; };
    this.panel(ox - 3, oy - 3, mw + 6, mh + 6, 0.55); g.strokeStyle = '#b48a5c'; g.lineWidth = 4; g.beginPath(); for (let k = 0; k <= 60; k++) { const [x, y] = q(k / 60 * (LAP - 0.01), 11); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.stroke();
    const [fx, fy] = q(FINISH_S, 11); g.fillStyle = '#fff'; g.fillRect(fx - 0.75, fy - 4, 1.5, 8);
    for (let i = 5; i >= 0; i--) { const [x, y] = q(fr[i] * TRACK_M, 11 + (i - 2.5) * 4), me = mine.has(i + 1); g.fillStyle = TOWEL[i]; g.strokeStyle = me ? '#F0C75E' : 'rgba(0,0,0,.8)'; g.lineWidth = me ? 1.8 : 0.8; g.beginPath(); g.arc(x, y, me ? 3.4 : 2.7, 0, 6.283); g.fill(); g.stroke(); }
  }
  begin(v, now) { this.tick(now); const k = skyFor(v.table_id, v.race_no); if (k !== this.skyKey) { this.skyKey = k; this.sky = SKIES[this.forceSky || k]; } return this.field(v); }
  cut(name) { const f = this.shot !== name; this.shot = name; return f; }

  // ------------------------------------------------------------------ the scenes
  // Betting: the post parade past the stands. Tap a horse on the card and the camera goes to it.
  paradeScene(v, now, info) {
    this.begin(v, now); this.shake = 0; const ts = now / 1000, C = 1164, GAP = 7.2, L = 92, V = 1.55, hs = [];
    for (let k = 0; k < 7; k++) { const s = C - L / 2 + ((((ts * V - k * GAP) % L) + L) % L), out = k === 0; hs.push({ i: out ? 6 : k - 1, n: k, s, w: out ? 6.4 : 5.2 + (k % 2) * 0.5, gait: 'walk', p: (s / GAIT.walk.stride + k * 0.31) % 1, crouch: 0, out, mine: !out && info.mine.has(k), up: 0.25 + 0.25 * Math.sin(ts * 0.4 + k * 2) }); }
    // the horse on camera: the one you tapped, else each of them in turn
    const slot = Math.floor(ts / 7), u = ts / 7 - slot, pickN = info.pick || 0; let h = hs[pickN || 1 + (slot % 6)];
    const wide = !pickN && slot % 4 === 3, edge = Math.abs(h.s - C) > L / 2 - 5; if (edge && !pickN) h = hs.slice(1).reduce((a, b) => (Math.abs(b.s - C) < Math.abs(a.s - C) ? b : a));
    const key = wide ? 'wide' : `h${h.n}`, side = slot % 2 || pickN ? 1 : -1, k = this.cut(`${key}${wide ? '' : side}`) ? 0 : 5;
    if (wide) this.look(P(C + 14 - u * 4, -9, 4 + u * 1.2), P(C - 3, 8, 2.4), this.fit(24, 24, 24, 54), k);
    else if (edge) this.look(P(h.s + 5, h.w - 5.4, 2.2), P(h.s - 0.6, h.w, 1.35), this.fit(5.2, 7), 0);
    else this.look(P(h.s + (side > 0 ? 2.4 : 1.4) - u * 1.2, h.w + side * -5.6, 1.7), P(h.s - 0.85, h.w, 1.38), this.fit(4.6, 5.8), k);
    this.draw({ horses: hs, gate: -1, tote: info.tote, roar: 0.04 }); this.tags(hs, wide);
    const c = v.horses[h.n - 1], a = wide ? 0 : pickN ? 1 : Math.min(1, u / 0.08, (1 - u) / 0.06);
    if (wide) this.third(`RACE ${v.race_no} AT PICKY DOWNS`, `${info.bug[1]} \u00b7 post parade`, Math.min(1, u / 0.08, (1 - u) / 0.06)); else this.third(c.name.toUpperCase(), `Morning line ${oddsText(c.num, c.den)}${h.mine && !pickN ? ' \u00b7 YOUR TICKET' : ''}`, a, h.n);
    if (this.W > 480) this.bug(...info.bug);
  }

  // Loading, the flag, the doors shut.
  gateScene(v, now, tw, intro, info) {
    this.begin(v, now); this.shake = 0; this.dots.length && tw < 0.1 && (this.dots = []); const u = Math.min(1, tw / intro), hs = [];
    for (let i = 0; i < 6; i++) { const k = Math.max(0, Math.min(1, (tw - 0.05 - i * 0.24) / 1.7)), s = mix(-6.2, -0.12, smooth(k)), go = k > 0 && k < 1; hs.push({ i, n: i + 1, s, w: postW(i), gait: go ? 'walk' : 'stand', p: (s / 1.75 + i * 0.3 + 9) % 1, crouch: k >= 1 ? smooth((tw - 2.2) / 0.8) * 0.75 : 0, mine: info.mine.has(i + 1), up: 0.9 }); }
    if (tw < 2.1) this.look(P(-10.5 + tw * 0.8, -1.8 + tw * 0.5, 3.1 - tw * 0.2), P(0, 4.6, 1.5), this.fit(10.5, 10, 30, 62), this.cut('load') ? 0 : 6);
    else if (tw < intro - 1.15) { const n = [...info.mine][0] || 1 + (Number(v.race_no) % 6), h = hs[n - 1]; this.look(P(4.2, h.w - 0.62, 2.0), P(-0.7, h.w, 1.72), this.fit(1.9, 4.6), this.cut('stall') ? 0 : 6); }
    else this.look(P(12.5, 0.9, 1.35), P(-0.6, 4.6, 1.75), this.fit(9.4, 12.4, 20, 56) - (tw - intro + 1.15) * 1.5, this.cut('flag') ? 0 : 6);
    this.draw({ horses: hs, gate: 0, tote: info.tote, roar: 0.12 }); this.tags(hs, false);
    const flag = tw > intro - 1.1; this.bug(`RACE ${v.race_no} \u00b7 6 FURLONGS \u00b7 DIRT`, flag ? 'FLAG IS UP' : 'LOADING', '');
    if (tw < 2.1) this.third(`RACE ${v.race_no} AT PICKY DOWNS`, "Six furlongs on the dirt. They're loading.", Math.min(1, tw / 0.3, (2.1 - tw) / 0.3)); else if (flag) this.third('THE FLAG IS UP', 'All in line...', Math.min(1, (tw - intro + 1.1) / 0.2));
  }

  raceScene(v, now, rt, A, plan) {
    const lk = this.begin(v, now), dt = this.dt, t0 = plan.T[plan.order[0] - 1], t = raceTime(plan, Math.min(rt, plan.total)), hold = plan.hold || 0;
    if (!A.paths) A.paths = racePaths(plan, v.seed);
    this.rate = dt > 0 ? Math.max(0, Math.min(1, (t - raceTime(plan, Math.max(0, Math.min(rt, plan.total) - dt))) / dt)) : 1;   // slow motion
    const m = [], fr = [], sp = []; for (let i = 0; i < 6; i++) { fr[i] = pos(plan, i, t); m[i] = fr[i] * TRACK_M; const a = Math.max(0, t - 0.05); sp[i] = (pos(plan, i, t + 0.05) - pos(plan, i, a)) / (t + 0.05 - a) * TRACK_M; }
    const st = standings(plan, t), lead = m[st[0] - 1], photo = hold > 0 && t >= t0 && t < t0 + 1e-6, wire = t >= t0;
    const hs = m.map((s, i) => {
      const done = t >= plan.T[i], rank = st.indexOf(i + 1), drive = s > 905 && !done ? 1 : 0, w = A.paths.at(i, t), dw = (A.paths.at(i, t + 0.1) - A.paths.at(i, Math.max(0, t - 0.1))) / 0.2;
      const len = lenOf(v.seed, i), beat = stepsOf(v.seed, i, s) % 1, whip = drive && rank < 4 && Math.floor(s / 41 + i) % 3 === 0 ? Math.max(0, Math.sin(6.283 * beat + 1)) : 0;
      return { i, n: i + 1, s: rt > 0 ? s - 0.12 * (1 - smooth(t / 0.6)) : -0.12, w, gait: 'gallop', p: beat, stride: strideAt(s, len), lead: onTurn(s), launch: (1 - smooth(s / 22)) * smooth(s / 0.8), wet: 0.15 + 0.6 * smooth(s / 900), mud: rank ? Math.min(1, (0.25 + 0.15 * rank) * smooth(s / 500)) : 0.12, push: drive ? 1 : s > 780 ? 0.45 : 0, whip, crouch: 1, punch: i + 1 === st[0] && done ? smooth((t - plan.T[i] - 0.25) / 0.4) : 0, mine: A.horsesMine.has(i + 1), yaw: Math.atan2(dw, Math.max(8, sp[i])), sp: sp[i], dust: photo ? 0 : Math.min(1, sp[i] / 16) };
    });
    this.direct(hs, st, m, lead, t, rt, t0, A);
    const T = A.tote(t, rt, photo), roar = 0.12 + 0.88 * smooth((lead - 820) / 300);
    if (photo && rt > (A.wire || t0) + 0.2) return this.photoPrint(v, plan, hs, rt - (A.wire || t0), A);
    this.draw({ horses: hs, gate: lead < 420 || this.mode === 'blimp' ? Math.min(1, rt / 0.16) : -1, tote: T, roar });
    this.tags(hs, this.mode === 'blimp' || this.shot === 'heli' || this.shot === 'head');
    if (photo) this.flash(0.9 * (1 - (rt - (A.wire || t0)) / 0.2));
    // graphics
    const clock = Math.min(t, t0) * A.clock, f3 = A.fracs.filter(f => t >= f.t).map(f => raceTimeText(f.s)).join('  ');
    this.bug(`RACE ${v.race_no} \u00b7 ${Math.max(0, Math.round((TRACK_M - lead) / 10) * 10)} M TO GO`, raceTimeText(clock), f3 || ' '); this.map(fr, A.horsesMine);
    const cap = A.caps.find(e => lead >= e.m && lead < e.m + 38); if (cap) this.caption(cap.text, Math.min(1, (lead - cap.m) / 6, (cap.m + 38 - lead) / 6));
    if (rt < 1.8) this.third("AND THEY'RE OFF!", `Race ${v.race_no} \u00b7 six furlongs`, Math.min(1, rt / 0.15, (1.8 - rt) / 0.3));
    else if (wire && t > t0 + 0.05) { const w = plan.order[0], h = v.horses[w - 1]; this.third(`${h.name.toUpperCase()} WINS`, `Final time ${raceTimeText(t0 * A.clock)} \u00b7 ${oddsText(h.num, h.den)}`, Math.min(1, (t - t0) / 0.3), w); }
    if (hold && t > t0 && t < t0 + 0.2) this.flash(1 - (t - t0) / 0.2);
  }

  // Which camera has the shot. Every one of them stays on the infield side, so the field always runs right to left.
  direct(hs, st, m, lead, t, rt, t0, A) {
    const mineN = st.find(n => A.horsesMine.has(n)) || st[0], me = hs[mineN - 1], mode = this.mode; this.shake = 0;
    const front = st.slice(0, 3).map(n => m[n - 1]); for (const n of A.horsesMine) if (lead - m[n - 1] < 15) front.push(m[n - 1]);
    const lo = Math.max(lead - 11, Math.min(...front)), span = lead - lo + 5, c0 = (lead + lo) / 2 - 1.2; A.c = A.c == null || Math.abs(A.c - c0) > 12 ? c0 : A.c + this.lv * this.dt * this.rate + (c0 - A.c - this.lv * this.dt * this.rate) * (1 - Math.exp(-this.dt * 3)); this.lv = (hs[st[0] - 1].sp || 0);
    const c = A.c, wm = st.slice(0, 3).reduce((a, n) => a + hs[n - 1].w, 0) / 3; A.w = A.w == null ? wm : mix(A.w, wm, 1 - Math.exp(-this.dt * 2)); const w = A.w;
    if (mode === 'horse') { this.cut('horse'); this.shake = 0.03; const s = me.s; return this.look(P(s - 8.2, me.w + 0.9, 2.95), P(s + 5, me.w - 0.1, 0.55), 46); }
    if (mode === 'jockey') { this.cut('jockey'); me.self = true; this.shake = 0.035; const b = 0.05 * Math.sin(6.283 * (me.p + 0.1)); return this.look(P(me.s - 1.98, me.w, 2.4 + b), P(me.s + 9, me.w + 0.02, 0.35 + b), 60); }
    if (mode === 'blimp') { this.cut('blimp'); const z = P(c, w, 0); return this.look([z[0] * 0.72 - 40, 62, z[2] * 0.72 + 6 + (z[2] > -120 ? -62 : 62)], [z[0], 3, z[2]], this.fit(Math.max(13, Math.min(26, lead - Math.min(...m) + 4)), 88, 6, 50), 4); }
    if (t < 2.5) { const k = this.cut('break') ? 0 : 7; this.shake = 0.05 * smooth(t / 1.6); return this.look(P(12.5 + t * 1.2, 0.9 - 2.9 * smooth(t / 0.9), 1.35 + 0.3 * t), P(Math.max(-0.6, c0 + 0.6), 4.3, 1.35), this.fit(9.6, 11, 30, 56), k); }
    const L = lead, gd = e => { const g = P(c, w, 0); return Math.hypot(g[0] - e[0], g[2] - e[2]); };
    // the camera car on the turf course, well back on a long lens
    if (L < 205 || (L >= 640 && L < 885)) { const run = L < 205; this.cut(run ? 'car' : 'car2'); this.shake = 0.006; const e = P(c + (run ? 2.2 : 3.2), -17.5, 4.1); return this.frame(e, c - 0.2, run ? 4.5 : w, this.fit(span + (run ? 2.2 : 1.6), gd(e), 14, 40), 0, 0.24); }
    // from the roof of the stand, across the infield: the lens crushes the trees up behind them
    if (L < 300) { const k = this.cut('heli') ? 0 : 8, e = [18, 25, 31]; return this.frame(e, c, w, this.fit(span + 1.5, gd(e), 1.6, 12), k, 0.30); }
    if (L < 468) { this.cut('front'); this.shake = 0.008; return this.look(P(L + 11.5, 2.4 + w * 0.6, 3.3), P(L - 3.2, w + 0.4, 0.95), this.fit(6.8, 12.6, 20, 40)); }
    if (L < 640) { const k = this.cut('turn') ? 0 : 9, e = P(590, -40, 8.2); return this.frame(e, c, w, this.fit(span + 0.5, gd(e), 4, 40), k, 0.28); }
    if (L < 985) { const k = this.cut('head') ? 0 : 9, e = P(FINISH_S + 34, 15, 13), g = P(L - 4, w - 0.9, 1.5), d = Math.hypot(g[0] - e[0], g[2] - e[2]); return this.look(e, g, this.fit(8.5, d, 1.2, 20), k); }
    // the stretch: a planted camera that swings with them, so the stands streak past behind
    if (L < 1183) { const k = this.cut('drive') ? 0 : 10, e = P(mix(1085, c + 3, 0.72), -19, 3.7); return this.frame(e, c, w, this.fit(Math.max(9, span + 1.2), gd(e), 5, 34), k, 0.24); }
    // the wire: planted on the line, so what you see there is what the camera sees
    if (L > FINISH_S + 13 && t > t0 + 0.2) {   // he's won it: ride out with the winner
      this.cut('out'); const h = hs[st[0] - 1]; this.shake = 0.015; return this.look(P(h.s + 5.6, h.w - 6.4, 2.1), P(h.s - 1.9, h.w + 0.4, 1.75), 40);
    }
    const k = this.cut('wire') ? 0 : 5, past = Math.max(0, L - FINISH_S); return this.frame(P(FINISH_S + 0.02, -17, 4.0), FINISH_S - 3.6 + Math.min(6, past * 0.55), 5, this.fit(14, 22.2, 20, 50), k, 0.24);
  }

  // The finish-line camera: a still off the wire, straight across the track.
  photoPrint(v, plan, hs, u, A) {
    const { W, H } = this, g = this.g, [w, sec] = plan.order, keep = this.sky; this.cut('photo'); this.sky = { ...keep, snow: 0 }; const gap = Math.max(0.4, hs[w - 1].s - hs[sec - 1].s);
    this.look(P(FINISH_S + 0.001, -11.5, 2.9), P(FINISH_S, 4, 1.35), this.fit(Math.max(6.4, gap * 2 + 5), 15.5, 8, 50)); this.tgt[0] -= 1.1; this.dots = [];
    this.draw({ horses: hs.map(h => ({ ...h, dust: 0, mine: false })), gate: -1, tote: null, roar: 0 }); this.sky = keep;
    g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(120,88,48,.40)'; g.fillRect(0, 0, W, H); g.fillStyle = 'rgba(245,232,205,.14)'; g.fillRect(0, 0, W, H);
    const x = (this.scr(P(FINISH_S, 4, 1)) || [W / 2])[0]; g.strokeStyle = 'rgba(200,20,20,.95)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.strokeStyle = '#f5efe0'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6); const f = W < 420 ? 10 : 12; g.fillStyle = 'rgba(20,16,10,.88)'; g.fillRect(6, 6, W - 12, f + 8);
    g.fillStyle = '#f5efe0'; g.font = `600 ${f}px 'Oswald',sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(`PHOTO FINISH \u00b7 RACE ${v.race_no} \u00b7 PICKY DOWNS`, 12, 6 + (f + 8) / 2);
    const on = Math.floor(u / 0.28) % 2 === 0; g.fillStyle = on ? '#ff3b30' : '#5a1310'; g.fillRect(W - 66, 6, 60, f + 8); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText('PHOTO', W - 36, 6 + (f + 8) / 2);
    if (u > 1.05) { const margin = lengthsText(Math.max(0, pos(plan, w - 1, plan.T[w - 1]) - pos(plan, sec - 1, plan.T[w - 1]))); this.third(`#${w} BY ${margin.toUpperCase()}`, `over #${sec} ${v.horses[sec - 1].name}`, Math.min(1, (u - 1.05) / 0.2), w); }
  }

  // Past the wire they gallop out; then the winner's circle: roses, confetti, the jockey's fist in the air.
  finaleScene(v, now, F, plan, A) {
    this.begin(v, now); this.shake = 0; const u = (now - F.start) / 1000, w = plan.order[0], h = v.horses[w - 1], OUT = 2.4;
    if (u < OUT) {
      const wp = (A.paths || (A.paths = racePaths(plan, v.seed))), hs = [];
      for (let i = 0; i < 6; i++) { const sp = F.v0[i] * Math.exp(-u / 3.2), s = F.m0[i] + F.v0[i] * 3.2 * (1 - Math.exp(-u / 3.2)); hs.push({ i, n: i + 1, s, w: wp.at(i, plan.end), gait: 'gallop', p: stepsOf(v.seed, i, s) % 1, stride: strideAt(s, lenOf(v.seed, i)), lead: onTurn(s), wet: 0.75, mud: i === w - 1 ? 0.12 : 0.7, push: 0, crouch: 0.75 - 0.5 * smooth(u / 2), punch: i === w - 1 ? 1 : 0, mine: F.mine.has(i + 1), sp, dust: sp / 22 }); }
      const x = hs[w - 1]; this.look(P(x.s + 5.8, x.w - 4.4, 2.0), P(x.s - 1, x.w, 1.55), this.fit(5.4, 7.4), this.cut('out') ? 0 : 12);
      this.draw({ horses: hs, gate: -1, tote: F.tote, roar: 1 - u * 0.12 }); this.tags(hs, false);
      if (u > OUT - 0.2) this.flash((u - OUT + 0.2) / 0.2 * 0.8);
    } else {
      const q = u - OUT, s = 1214, x = { i: w - 1, n: w, s, w: 15.5, gait: 'stand', p: 0, crouch: 0, punch: Math.max(0, Math.sin(q * 2.2)) * Math.min(1, 6 / (q + 1)), gar: true, mine: F.mine.has(w), up: 0.35 }, a = 0.75 + q * 0.055, r = 5.6 + 0.7 * Math.sin(q * 0.18);
      this.look(P(s - 1 + Math.sin(a) * r * 0.9, 15.5 - Math.cos(a) * r, 1.95 + 0.25 * Math.sin(q * 0.2)), P(s - 0.85, 15.5, 1.55), this.fit(4.6, 5.6), this.cut('circle') ? 0 : 6);
      if (q < 9 && Math.random() < 0.65) this.confetti(P(s - 0.8, 15.5, 0)); this.draw({ horses: [x], gate: -1, tote: F.tote, roar: Math.max(0.15, 0.8 - q * 0.08) }); this.tags([x], false); if (q < 0.25) this.flash(0.8 * (1 - q / 0.25));
    }
    this.bug(`RACE ${v.race_no} \u00b7 OFFICIAL`, raceTimeText(F.time), F.fracs); this.third(h.name.toUpperCase(), `Winner \u00b7 ${raceTimeText(F.time)} \u00b7 ${oddsText(h.num, h.den)}`, Math.min(1, u / 0.4), w);
  }
}
// Coats, in linear light: read off race photos against white cloth (docs/race-realism.md). Same order as COAT in downs2d.js.
const COATS = [
  { body: [.108, .042, .019], belly: [.18, .088, .042], points: [.016, .013, .011], mane: [.018, .014, .012] },
  { body: [.060, .024, .013], belly: [.11, .045, .022], points: [.013, .011, .010], mane: [.014, .011, .010] },
  { body: [.150, .058, .027], belly: [.21, .092, .048], points: [.120, .040, .018], mane: [.150, .056, .026] },
  { body: [.240, .225, .222], belly: [.45, .40, .35], points: [.050, .045, .045], mane: [.100, .095, .095], dapple: .8 },
  { body: [.019, .0135, .0115], belly: [.035, .021, .014], points: [.010, .009, .009], mane: [.010, .009, .009] },
  { body: [.075, .035, .019], belly: [.10, .050, .028], points: [.020, .015, .012], mane: [.022, .016, .013] },
];
const lin = h => rgb(h).map(x => Math.pow(x, 2.2));
function mix3(a, b, k) { return a.map((x, j) => x + (b[j] - x) * k); }
