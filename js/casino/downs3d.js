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
import { pose, GAIT, BONES, NOSE, LEG, toeOf, lenOf, stepsOf, strideAt, readMesh, groups, hair, cups, fleece, spare } from './downsHorse.js';
import { buildWorld, buildGate, buildDoor, buildAmbulance, buildRope, buildCrowd, buildWoods, SH, SIGN, TOTE } from './downsWorld.js';
import { Lens, SunMap } from './downsLens.js';
import { OPS, wob, follow, cover } from './downsCam.js';
import { Folk } from './downsFolk.js';
import { sculpt, Prints, EARTH } from './downsGround.js';
import { Broadcast, looksOf, hashStr, TOWEL, TOWEL_INK, COAT, raceTimeText, clockOf } from './downs2d.js';

const GEARS = [[3, 1], [2, 1], [2, 0.83], [1, 0.75], [0, 0.66], [0, 0.5]];   // [lens level, share of the pixels]
const WOOD_G = { day: .95, gold: .95, gray: .95, snow: 1.05 };   // how bright each photographed treeline stands in our light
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
  day: { img: 'day', g: 3.2, az: 214.2, sun: [.60, .70, -.42], sunC: [3.35, 3.14, 2.78], ambT: [.40, .49, .68], ambH: [.48, .53, .61], fog: [.66, .73, .80], glow: [.30, .27, .22], E: 1.24, toe: .05, knee: .62, cloud: 1, fogD: .00020, soft: .011, night: 0, grade: { sat: .97, gain: [1, 1, 1], lift: [.008, .010, .014], glow: .21, vig: .05, grain: .020, sharp: .5 }, dof: .72 },
  gold: { img: 'gold', g: 1.9, az: 220.3, sun: [-.80, .30, -.50], sunC: [4.30, 3.20, 2.20], ambT: [.50, .56, .70], ambH: [.72, .67, .63], fog: [.78, .68, .58], glow: [.70, .45, .22], E: 1.62, toe: .04, knee: .60, cloud: .5, fogD: .00014, soft: .018, night: 0, grade: { sat: .90, gain: [1.01, 1, .975], lift: [.012, .010, .013], glow: .34, vig: .06, grain: .020, sharp: .45 }, dof: .72 },
  gray: { img: 'gray', g: 2.3, az: 168, sun: [.35, .85, -.30], sunC: [.20, .20, .20], ambT: [1.15, 1.14, 1.12], ambH: [.75, .74, .73], fog: [.80, .82, .84], glow: [0, 0, 0], E: 1.66, toe: .05, knee: .66, fogD: .00045, soft: .06, night: 0, grade: { sat: .96, gain: [.99, 1, 1.015], lift: [0, .001, .003], glow: .15, vig: .05, grain: .018, sharp: .5 }, dof: .68 },
  night: { img: 'gray', g: .016, az: 168, sun: [.34, .62, -.62], sunC: [1.5, 1.5, 1.54], ambT: [.034, .040, .064], ambH: [.028, .030, .042], fog: [.011, .011, .014], glow: [0, 0, 0], E: 1.48, toe: .05, knee: .58, lamp: 2.75, fogD: .0010, soft: .035, night: 1, grade: { sat: 1.04, gain: [.99, 1, 1.02], lift: [0, 0, .003], glow: .37, vig: .10, grain: .030, sharp: .4 }, dof: .68 },
  snow: { img: 'snow', g: 2.6, az: 209.5, sun: [.55, .52, -.40], sunC: [.50, .47, .43], ambT: [.80, .86, .97], ambH: [.74, .78, .84], fog: [.76, .79, .84], glow: [0, 0, 0], E: .98, toe: .05, knee: .68, fogD: .0017, soft: .06, night: 0, snow: 1, grade: { sat: .94, gain: [.985, 1, 1.02], lift: [0, .001, .005], glow: .15, vig: .05, grain: .018, sharp: .45 }, dof: .68 },
  snownight: { img: 'gray', g: .030, az: 168, sun: [.34, .62, -.62], sunC: [1.2, 1.2, 1.24], ambT: [.11, .12, .16], ambH: [.10, .105, .13], fog: [.020, .022, .030], glow: [0, 0, 0], E: .86, toe: .05, knee: .58, lamp: 2.4, fogD: .0022, soft: .035, night: 1, snow: 1, grade: { sat: .94, gain: [.98, 1, 1.03], lift: [0, .001, .004], glow: .37, vig: .09, grain: .028, sharp: .4 }, dof: .68 },
};
for (const s of Object.values(SKIES)) {   // what the ground sends back up: the dirt (or the snow) lit by that sun and sky, less the horse's own shade
  const G = s.snow ? [.44, .43, .43] : [.165, .112, .070], y = s.sun[1] / Math.hypot(...s.sun); s.ambB = G.map((g, i) => g * ((s.lamp || s.sunC[i] * y) * .6 + s.ambT[i]));
}
export function skyFor(table, race, date = new Date()) {
  const k = hashStr(`sky${table}:${race}`) % 100, mo = date.getMonth(), winter = mo === 11 || mo < 2;
  if (winter) return k < 10 ? 'snow' : k < 18 ? 'snownight' : k < 38 ? 'gold' : k < 60 ? 'gray' : k < 82 ? 'day' : 'night';
  return k < 36 ? 'day' : k < 62 ? 'gold' : k < 84 ? 'night' : 'gray';
}
// Night: the four lamps that light the pack, two from each row, fading from one mast to the next as it runs, so nothing pops.
// c: the middle of the pack [x, z], s: how far round it is. d: which way each lamp is, c: how bright.
const nightLamps = (c, s, Eh) => {
  const LP = LAP / 32, out = [], put = (k, w, g) => { const [x, z] = at(234 + k * LP, w), p = w > 0 && z > 0 && x > -238 && x < 98 ? [x, 37, 35] : [x, 24, z], d = nrm([p[0] - c[0], p[1] - 1, p[2] - c[1]]); out.push({ d, c: Eh * g / d[1] }); };
  for (const [w, o, g] of [[30, 0, .58], [-28, .5, .42]]) { let u = (s - 234) / LP - o; const k = Math.floor(u); u -= k; put(k + o, w, g * (1 - u)); put(k + o + 1, w, g * u); }
  return out.sort((a, b) => b.c - a.c);
};
export const isXmas = (d = new Date()) => (d.getMonth() === 11 && d.getDate() >= 1) || (d.getMonth() === 0 && d.getDate() <= 1);
export const CAMS = ['tv', 'horse', 'jockey', 'blimp'];
export const CAM_NAMES = { tv: 'TV', horse: 'My horse', jockey: 'Jockey cam', blimp: 'Blimp' };

const LOAD = 2.3;   // seconds of loading, of the gate's 4.6
export class Downs extends Broadcast {
  // glcv: the 3D picture; cv: the graphics on top of it. Throws when the phone can't do WebGL2.
  constructor(cv, glcv, { onLost, next } = {}) {
    super(cv);
    const gl = this.gl = glcv.getContext('webgl2', { alpha: false, antialias: false, stencil: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('no webgl2');
    this.glcv = glcv; this.is3d = true; this.mode = 'tv'; this.q = 1; this.step = 0; this.slow = 0; this.eye = [0, 5, 0]; this.tgt = [0, 0, 0]; this.fov = 40; this.VP = new Float32Array(16);
    this.dots = []; this.B = new Float32Array(BONES * 4); this.hero = 0; this.shot = ''; this.xmas = isXmas();
    this.lost = false; this.onLost = onLost; this.level = 3; this.next = next;
    glcv.addEventListener('webglcontextlost', this._lost = e => { e.preventDefault(); this.lost = true; if (this.onLost) this.onLost(); });
  }
  // true when there is no graphics chip behind it: every frame would be drawn by the CPU
  software() { const gl = this.gl, x = gl.getExtension('WEBGL_debug_renderer_info'); return /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER))); }
  // Built in small steps so the page never stalls: the flat picture is up while this runs.
  async build3d() {
    const gl = this.gl, rest = () => new Promise(r => setTimeout(r, 0)); this.prog = {}; const seen = this.pictures(); this.raw = this.flesh(); this.raw.catch(() => {});   // downloads run while the shaders compile
    // all the shaders at once: the browser compiles them side by side off the main thread, and we ask only when each is done
    const all = { ...SH, ...EARTH }, made = Object.keys(all).map(k => [k, this.compile(all[k])]), par = gl.getExtension('KHR_parallel_shader_compile');
    for (const [k, m] of made) { for (let n = 0; par && n < 400 && !gl.isContextLost() && !gl.getProgramParameter(m.p, par.COMPLETION_STATUS_KHR); n++) await new Promise(r => setTimeout(r, 10)); this.prog[k] = this.program(k, null, m); await rest(); }
    this.earth = sculpt(gl, this.prog); this.prints = new Prints(gl); await rest(); this.lens = new Lens(gl, (n, x) => this.program(n, x)); this.sunMap = new SunMap(gl); await rest();
    const W = buildWorld({ xmas: this.xmas }); this.world_ = this.mesh(W); this.haloN = W.lamps.length / 3; this.haloVao = gl.createVertexArray(); gl.bindVertexArray(this.haloVao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, W.lamps, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null); await rest(); this.gate = this.mesh(buildGate()); this.door = this.mesh(buildDoor()); this.amb = this.mesh(buildAmbulance()); this.rope = this.mesh(buildRope());
    await this.bodies(); await rest(); this.crowdM(); this.treeM(); this.noise(); await rest(); this.textures(); await seen; if (this.lost) throw new Error('context lost');
    this.dotBuf = gl.createBuffer(); this.dotVao = gl.createVertexArray(); this.dotData = new Float32Array(900 * 12);
    gl.bindVertexArray(this.dotVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf); gl.bufferData(gl.ARRAY_BUFFER, this.dotData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); [0, 1, 2].forEach(k => { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 48, k * 16); });
    this.none = gl.createVertexArray(); gl.bindVertexArray(null); this.resize(); await this.calibrate(); if (this.lost) throw new Error('context lost'); this.faces().catch(() => {}); return this;
  }
  destroy() { this.glcv.removeEventListener('webglcontextlost', this._lost); const x = this.gl.getExtension('WEBGL_lose_context'); if (x && !this.lost) x.loseContext(); this.lost = true; }

  compile(src) {
    const gl = this.gl, p = gl.createProgram(), sh = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].map((t, k) => { const h = gl.createShader(t); gl.shaderSource(h, src[k]); gl.compileShader(h); gl.attachShader(p, h); return h; });
    gl.linkProgram(p); return { p, sh };
  }
  program(name, src, { p, sh } = this.compile(src)) {
    const gl = this.gl; if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${sh.map(h => gl.getShaderInfoLog(h)).join(' ')} ${gl.getProgramInfoLog(p)}`);
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let k = 0; k < n; k++) { const a = gl.getActiveUniform(p, k).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); }
    return { p, u };
  }
  mesh(m) {
    const gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.buf, gl.STATIC_DRAW);
    [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.BYTE, true, 12], [2, 1, gl.UNSIGNED_BYTE, false, 15], [3, 3, gl.UNSIGNED_BYTE, true, 16], [4, 2, gl.FLOAT, false, 20]].forEach(([l, n, t, z, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, t, z, 28, o); });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { v, n: m.count, cells: m.cells };
  }
  flesh() {
    const get = async n => { const r = await fetch(new URL(`../../img/downs/${n}.bin`, import.meta.url)); if (!r.ok) throw new Error(n); return readMesh(await r.arrayBuffer()); };
    return Promise.all([get('horse'), get('jockey'), picture('horse-n'), picture('horse-m'), picture('jockey-n')]);
  }
  // the horse and the jockey: two sizes each, the light one for the shadow and for anything far off
  async bodies() {
    const gl = this.gl;
    const vao = m => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
      [[0, 3, gl.SHORT, true, 0], [1, 2, gl.UNSIGNED_BYTE, false, 6], [2, 4, gl.UNSIGNED_BYTE, null, 8], [3, 4, gl.UNSIGNED_BYTE, true, 12], [4, 2, gl.UNSIGNED_SHORT, true, 16], [5, 4, gl.BYTE, true, 20]].forEach(([l, n, t, z, o]) => { gl.enableVertexAttribArray(l); if (z === null) gl.vertexAttribIPointer(l, n, t, 24, o); else gl.vertexAttribPointer(l, n, t, z, 24, o); });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW); gl.bindVertexArray(null); return { v, n: m.i.length }; };
    const [h, j, hn, hm, jn] = await this.raw; this.raw = null; if (this.lost) return;
    this.hm = h.map((m, k) => { const f = hair(cups(m), k ? .5 : 1); return { ...vao(f), body: f.body }; }); this.jm = j.map(x => { const m = fleece(spare(x)), at = groups(m); return { ...vao(m), at }; }); this.tex(15, jn, { mip: true }); this.tex(13, hn, { mip: true }); this.tex(14, hm, { mip: true });
  }
  // the gate crew and the groom come last, after the first picture is up
  async faces() {
    const [b, im] = await Promise.all([fetch(new URL('../../img/downs/near.bin', import.meta.url)).then(r => { if (!r.ok) throw new Error('near'); return r.arrayBuffer(); }), picture('near')]); if (this.lost) return;
    this.tex(23, im, { mip: true }); this.near = new Folk(this.gl, b); this.fresh = 2;
  }
  crowdM() {
    const gl = this.gl, d = buildCrowd(), v = gl.createVertexArray(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); });
    gl.bindVertexArray(null); this.cr = { v, n: d.length / 8 };
  }
  treeM() {
    const gl = this.gl, d = buildWoods(), v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d.v, gl.STATIC_DRAW);
    [[0, 0], [1, 16]].forEach(([l, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); }); gl.bindVertexArray(null); this.tr = { v, n: d.trees, shade: d.shade };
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
    const gl = this.gl, flat = (unit, px) => this.tex(unit, { data: new Uint8Array(px), w: 1, h: 1 }); flat(6, [128, 128, 128, 160]); this.skyT = flat(11, [150, 160, 175, 255]);
    const ground = async (unit, name) => {   // the file is brightness on top of height; the slopes are worked out here
      const im = await picture(name), n = im.width, c = document.createElement('canvas'); c.width = n; c.height = n * 2; const k = c.getContext('2d', { willReadFrequently: true }); k.drawImage(im, 0, 0); const s = k.getImageData(0, 0, n, n * 2).data, d = new Uint8Array(n * n * 4), H = (x, y) => s[(((y + n) % n + n) * n + (x + n) % n) * 4];
      for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { d[i] = s[(y * n + x) * 4]; d[i + 1] = Math.max(0, Math.min(255, 128 + (H(x - 1, y) - H(x + 1, y)) * 1.1)); d[i + 2] = Math.max(0, Math.min(255, 128 + (H(x, y - 1) - H(x, y + 1)) * 1.1)); d[i + 3] = H(x, y); }
      if (!this.lost) this.tex(unit, { data: d, w: n, h: n }, { mip: true, wrap: true });
    };
    const v = this.next && this.next(); await Promise.race([Promise.allSettled([v && this.scenery(SKIES[skyFor(v.table_id, v.race_no)]), ground(6, 'grass'), Promise.all([picture('crowd'), picture('crowd-n')]).then(([im, n]) => { if (!this.lost) { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); this.tex(16, im, { mip: true }); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); this.tex(22, n, { mip: true }); this.folk = true; } })]), new Promise(r => setTimeout(r, 6000))]);
  }
  scenery(sky) { return Promise.all([this.skyPic(sky.img), this.woodPic(sky.snow ? 'snow' : sky.img)]); }
  // tonight's sky: one at a time, like the treeline
  skyPic(name) {
    if (this.skyN === name) return this.skyW; this.skyN = name;
    return this.skyW = picture('sky-' + name).then(im => { if (this.lost || this.skyN !== name) return; const gl = this.gl, old = this.skyT; this.skyT = this.tex(11, im, { mip: true }); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.deleteTexture(old); }).catch(() => { if (this.skyN === name) setTimeout(() => { this.skyN = ''; }, 8000); });
  }
  // tonight's treeline: one at a time, the last one stays up until the next is here
  woodPic(name) {
    if (this.woodN === name) return this.woodW; this.woodN = name;
    return this.woodW = picture('woods-' + name).then(im => { if (this.lost || this.woodN !== name) return; const gl = this.gl, old = this.woodT; this.woodT = this.tex(12, im, { mip: true }); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); if (old) gl.deleteTexture(old); this.woods = im.width / im.height; }).catch(() => { if (this.woodN === name) setTimeout(() => { this.woodN = ''; }, 8000); });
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
      k.fillStyle = TOWEL_INK[i]; k.textAlign = 'center'; k.textBaseline = 'middle'; k.font = "700 92px 'Oswald',sans-serif"; k.save(); k.translate(256 + 92, y + 56); k.scale(i ? 1.9 : 1.5, 1); k.fillText(String(i + 1), 0, 0); if (!i) k.fillRect(-22, 26, 44, 9); k.restore();   // the cloth is 256 x 128 here and nearly square on the horse
    });
    k.fillStyle = '#f4f1e8'; k.fillRect(0, 768, 512, 128); this.up(4, this.silkT, this.silkC, true);
  }
  field(v) {
    if (this._fv === v.horses) return this._lk;
    this._fv = v.horses; const lk = this._lk = v.horses.map((h, i) => looksOf(h, i + 1)); this.silks(lk);
    this.coats = lk.concat([null]).map((L, i) => {   // the seventh is the outrider's grey pony
      const out = !L, K = out ? COATS[3] : L.coat === 2 ? chestnut(hashStr(`${v.horses[i].name}red`) % 100 / 100) : COATS[L.coat], c = new Float32Array(24), shade = L ? .62 + (hashStr(`${v.horses[i].name}coat`) % 100) / 100 * .30 : 1; [K.body.map(x => x * shade), K.belly.map(x => x * shade), K.points, K.mane, out ? [.1, .1, .1] : lin(L.c1), this.sky.snow ? [.20, .155, .115] : [.21, .15, .10]].forEach((x, j) => c.set(x, j * 3));
      const pal = new Float32Array(15); [out ? [.42, .02, .02] : lin(['hoops', 'stars', 'dots'].includes(L.pat) ? L.c2 : L.c1), out ? [.012, .012, .014] : lin(L.cap ? L.c2 : L.c1), i % 3 === 1 ? [.20, .10, .055] : [.46, .26, .18], [[.55, .54, .50], [.03, .04, .09], [.40, .38, .34]][i % 3], [[.045, .022, .012], [.020, .016, .014], [.50, .48, .44]][i % 3]].forEach((x, j) => pal.set(x, j * 3));
      c.set(out ? [.5, .5, .5] : kitOf(v.horses[i].name, L).wrap, 18); c.set(out ? [0, 0, 0] : lin(L.c2), 21); const kit = out ? {} : kitOf(v.horses[i].name, L);
      return { c, pal, roll: kit.roll || null, legs: kit.legs || [0, 0, 0, 0], sock: [0, 1, 2, 3].map(j => (L && (L.socks >> j) & 1 ? [.34, .27, .42, .30][(i + j) % 4] : 0)), blaze: L && L.blaze ? 1 : 0, dapple: K.dapple || 0, body: bodyOf(out ? 'pony' : v.horses[i].name, out), hood: L && L.blinkers ? kit.hood : 0 };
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
  // When a phone can't keep up it is noticed within half a second: first half the antialiasing, then pixels, then the lens. Never
  // fewer horses. A phone held to 30 (Low Power Mode) looks slow too: if one step down changes nothing, it's the cap, so undo it. The
  // parade is drawn at 30 on purpose (racing.js), so it has its own mark. The gear a phone ends up in is remembered for its next visit.
  // Eight smooth seconds win a gear back; one that then fails isn't tried again.
  pace(dt) {
    if (!(dt > 0) || dt > 0.3) return; if (this.big !== this._pb) { this._pb = this.big; this.slow = this.ema = this.dev = 0; this.rest = 0.25; } if ((this.rest = (this.rest || 0) - dt) > 0) return;
    this.ema = this.ema ? this.ema * 0.9 + dt * 0.1 : dt; this.dev = (this.dev || 0) * 0.9 + Math.abs(dt - this.ema) * 0.1; const cap = this.big && Math.abs(this.ema - 1 / 30) < 0.0015 && this.dev < 0.005;
    this.slow = this.ema > (this.big && !this.held ? 0.0205 : 0.040) ? this.slow + dt : Math.max(0, this.slow - dt); this.well = this.big && this.ema < 0.0178 ? (this.well || 0) + dt : 0; this.upFor = (this.upFor || 0) + dt;
    if (this.slow < 0.45) { if (this.well > 8 && this.step > (this.floor || 0)) { this.gear(this.step - 1); this.well = this.upFor = 0; this.tried = this.step; } return; }   // it was only a hiccup: back up, a gear at a time
    if (this.step === this.tried && this.upFor < 20) this.floor = this.step + 1;   // that gear is too much for it after all: leave it be
    if (this.probe && cap) { this.held = true; this.probe = false; this.gear(this.step - this.probed); } else if (this.step < GEARS.length - 1) { this.probe = cap; this.probed = this.ema > 0.028 && !cap && this.step < GEARS.length - 2 ? 2 : 1; this.gear(this.step + this.probed); }
  }
  gear(k) { this.step = k; [this.level, this.q] = GEARS[k]; this.slow = 0; this.ema = 0; this.dev = 0; this.rest = 0.2; try { if (!this.probe) localStorage.setItem('casino:race-gear', `${k}:${new Date().toDateString()}`); } catch { /* private tab */ } }
  // Before anyone sees it: draw a full field a few times, which also makes the phone finish its shaders now and not at the first jump, and
  // start in the gear that leaves room to spare. Five frames and then a sync point, so the graphics chip's own time shows.
  async calibrate() {
    const gl = this.gl, px = new Uint8Array(4), sky = this.sky, hs = [0, 1, 2, 3, 4, 5].map(i => ({ i, n: i + 1, s: 300 - i * 1.7, w: 1.6 + i * 1.3, gait: 'gallop', p: i * .17, crouch: 1, sp: 17, dust: 0, mud: .4, wet: .4 })), was = [this.W, this.big];
    if (!this.coats) { this.sky = SKIES.day; this.field({ horses: hs.map(h => ({ n: h.n, name: `n${h.n}`, color: '#1e88e5' })) }); this._fv = null; } let first = 0; try { const [k, day] = (localStorage.getItem('casino:race-gear') || '0').split(':'); first = Math.max(0, Math.min(GEARS.length - 1, (k | 0) - (day === new Date().toDateString() ? 0 : 1))); } catch { /* private tab */ }
    [this.level, this.q] = GEARS[this.step = first]; this.big = true; this.last = 0; this.dt = 1 / 60; this.resize(); let ms = 0;
    const one = k => { this.sky = SKIES[k]; this.shot = 'warm'; this.last += 16; this.look(P(330, -1.15, 2.5), P(297, 5, 1.2), 30); this.draw({ horses: hs, gate: -1, tote: null, roar: 0 }); }, done = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (const k of ['snow', 'night', 'day', 'day']) { one(k); done(); await new Promise(r => setTimeout(r, 0)); if (this.lost) return; }
    for (let k = 0; k < 2; k++) { const a = performance.now(); for (let n = 0; n < 5; n++) one('day'); done(); const t = (performance.now() - a) / 5; ms = k ? Math.min(ms, t) : t; await new Promise(r => setTimeout(r, 0)); if (this.lost) return; }
    this.warmMs = ms; const need = ms < 8 ? 0 : ms < 11 ? 1 : ms < 15 ? 2 : 3; if (need > this.step) this.gear(need); this.sky = sky; this.skyKey = null; this._fv = null; this.shot = ''; this.last = 0; this.dots = []; [, this.big] = was; this.toteKey = '';
  }
  tick(now) { const raw = this.last ? (now - this.last) / 1000 : 0; this.pace(raw); if (raw > .25) this.shot = ''; return super.tick(now); }   // after a stall: a fresh cut, not a pan that has lost the leader

  // ------------------------------------------------------------------ cameras
  // fov: vertical degrees. k = 0 cuts; otherwise the camera chases with that stiffness.
  look(eye, tgt, fov, k = 0) {
    const f = k ? 1 - Math.exp(-this.dt * k) : 1, was = this.goal; this.goal = [eye.slice(), tgt.slice()]; this.roll = 0;
    // it goes where its subject goes and only the error is chased: a plain chase at 18 m/s trails by 2 m and cuts the leader off
    for (const [now, to, old] of [[this.eye, eye, was && was[0]], [this.tgt, tgt, was && was[1]]]) for (let j = 0; j < 3; j++) { if (k && old) now[j] += to[j] - old[j]; now[j] += (to[j] - now[j]) * f; }
    this.fov += (fov - this.fov) * f;
  }
  // the same, with somebody's hands on it (downsCam.js). cut: a new shot. In slow motion the hands slow down too.
  aim(eye, tgt, fov, who, cut) {
    const [w, z, lo, mid, hi, roll, sway] = OPS[who], dt = this.dt * (this.rate == null ? 1 : this.rate), d = tgt.map((v, j) => v - eye[j]), D = Math.hypot(d[0], d[2]), F = fov / 57.3; this.goal = null;
    if (cut || !this.op) { this.op = [{}, {}, {}]; this.sd = (this.sd || 3) * 1.7 % 97; this.oc = 0; }
    const t = this.oc += dt, k = this.sd, N = j => (lo * wob(t * .35, k + j) + mid * wob(t * 1.2, k + j + .3) + hi * wob(t * 4, k + j + .6)) / 100 * F;
    const yaw = follow(this.op[0], Math.atan2(d[0], d[2]), dt, w, z, (k % 2 < 1 ? 1 : -1) * .02 * F * this.W / this.H) + N(1), pit = follow(this.op[1], Math.atan2(d[1], D), dt, w * 1.2, .8) + N(2);
    this.fov = follow(this.op[2], F, dt, 2.6, 1, F * .03) * 57.3; this.roll = roll / 57.3 * wob(t * .3, k + 5);
    this.eye = eye.map((v, j) => v + sway * wob(t * (who === 'truck' ? 1.1 : .5), k + 7 + j)); this.tgt = [this.eye[0] + Math.sin(yaw) * D, this.eye[1] + Math.tan(pit) * D, this.eye[2] + Math.cos(yaw) * D];
  }
  // a shot from `eye` that holds every spot in pts ([s, w], the leader's nose first), no tighter than `span` meters at his distance,
  // with the ground under him `low` of the way up the picture
  hold(eye, pts, span, who, cut, low = 0.25, hi = 44) {
    const g = pts.map(([s, w]) => { const q = P(s, w, 0); return [q[0] - eye[0], q[2] - eye[2]]; }), D = Math.hypot(...g[0]), r = this.W / this.H, wide = v => 2 * Math.atan(Math.tan(v / 114.6) * r);
    const [yaw, h] = cover(g.map(q => Math.atan2(q[0], q[1])), 2 * Math.atan(span / 2 / D), wide(hi)), fov = 114.6 * Math.atan(Math.tan(h / 2) / r), up = Math.atan2(eye[1], D) - Math.atan((1 - 2 * low) * Math.tan(fov / 114.6));
    return this.aim(eye, [eye[0] + Math.sin(yaw) * D, eye[1] - Math.tan(up) * D, eye[2] + Math.cos(yaw) * D], fov, who, cut);
  }
  // the vertical angle that fits `span` meters across the picture from `dist` away
  fit(span, dist, lo = 4, hi = 62) { const h = 2 * Math.atan(span / 2 / dist), v = 2 * Math.atan(Math.tan(h / 2) * this.H / this.W); return Math.max(lo, Math.min(hi, v * 57.3)); }
  // aim at a spot on the track so the ground under it sits `low` of the way up the picture
  frame(eye, s, w, fov, k, low = 0.27) { const g = P(s, w, 0), D = Math.hypot(g[0] - eye[0], g[2] - eye[2]), drop = Math.atan2(eye[1], D), up = drop - Math.atan((1 - 2 * low) * Math.tan(fov / 114.6)); return this.look(eye, [g[0], eye[1] - Math.tan(up) * D, g[2]], fov, k); }
  setVP() {
    const { eye, tgt } = this, a = this.W / this.H, t = this.last / 1000, D = Math.hypot(tgt[0] - eye[0], tgt[2] - eye[2]), z = ((this.shake || 0) + (this.jolt || 0) ** 2 * .012 * this.fov / 57.3) * D, cr = Math.cos(this.roll || 0), sr = Math.sin(this.roll || 0);
    this.jolt = Math.max(0, (this.jolt || 0) - 1.8 * this.dt);   // hooves landing close by shake the ground it stands on (kick)
    const f = nrm([tgt[0] - eye[0] + z * wob(t * 10, 1), tgt[1] - eye[1] + z * wob(t * 10, 2), tgt[2] - eye[2]]), r0 = nrm(cross(f, [0, 1, 0])), u0 = cross(r0, f), r = r0.map((x, j) => x * cr + u0[j] * sr), u = u0.map((x, j) => x * cr - r0[j] * sr);
    const n = Math.max(0.12, Math.min(2, 0.015 * Math.hypot(tgt[0] - eye[0], tgt[2] - eye[2]))), F = 2600, s = 1 / Math.tan(this.fov / 114.6), A = (F + n) / (n - F), B = 2 * F * n / (n - F), d = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]);
    const sx = s / a, V = this.VP, dr = d(r), du = d(u), df = d(f);
    for (let j = 0; j < 3; j++) { V[j * 4] = r[j] * sx + f[j] * (this.side || 0); V[j * 4 + 1] = u[j] * s; V[j * 4 + 2] = -f[j] * A; V[j * 4 + 3] = f[j]; }
    V[12] = dr * sx + df * (this.side || 0); V[13] = du * s; V[14] = -df * A + B; V[15] = df; this.bas = { f, r, u, tan: [a / s, 1 / s] };
  }
  scr(p) { const V = this.VP, w = V[3] * p[0] + V[7] * p[1] + V[11] * p[2] + V[15]; if (w < 0.1) return null; return [(V[0] * p[0] + V[4] * p[1] + V[8] * p[2] + V[12]) / w * this.W / 2 + this.W / 2, this.H / 2 - (V[1] * p[0] + V[5] * p[1] + V[9] * p[2] + V[13]) / w * this.H / 2, w]; }

  // ------------------------------------------------------------------ the frame
  // S: { horses: [{ i, n, s (the NOSE, m from the gate), w, gait, p, push, whip, punch, crouch, out, gar, mine, dust, self }], gate: -1 | open 0..1, tote, roar }
  draw(S) {
    if (this.lost) return;
    const gl = this.gl, sky = this.sky, t = (this.last / 1000) % 3600, cut = this._shot !== this.shot || Math.hypot(...this.eye.map((x, j) => x - (this._eye || [1e9, 0, 0])[j])) > 4; this._shot = this.shot; this._eye = this.eye.slice(); this.setVP(); if (this.shot !== 'warm') this.scenery(sky);
    if (S.tote) this.toteUp(S.tote);
    const lit = this.nightAt(S, sky), sun = lit ? lit[0].d : nrm(sky.sun), sm = this.sunMap, use = (k, VP = this.VP) => {
      const { p, u } = this.prog[k]; gl.useProgram(p); const v3 = (n, v) => u[n] && gl.uniform3fv(u[n], v), f1 = (n, v) => u[n] && gl.uniform1f(u[n], v);
      if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, VP); if (u.uLVP) gl.uniformMatrix4fv(u.uLVP, false, sm.VP); v3('uSun', sun); v3('uSunC', sky.sunC); v3('uAmbT', sky.ambT); v3('uAmbH', sky.ambH); v3('uAmbB', sky.ambB); v3('uFog', sky.fog); v3('uGlowC', sky.glow); v3('uEye', this.eye);
      f1('uFogD', sky.fogD * Math.min(1, .3 + this.fov / 35)); f1('uSnow', sky.snow || 0); f1('uNight', sky.night); f1('uTime', t); f1('uExp', sky.E * (this.helm ? 1.1 : 1)); f1('uToe', sky.toe); f1('uKnee', sky.knee); f1('uCloud', sky.cloud || 0); f1('uCloudO', this.cloudO || 0); if (lit && u.uLc) { gl.uniform3fv(u.uLd || null, lit.flatMap(l => l.d)); gl.uniform3fv(u.uLc, lit.flatMap(l => [l.c, l.c, l.c * 1.03])); gl.uniformMatrix4fv(u.uLM || null, false, this.LM); } f1('uSoft', sky.soft * .5 / sm.r); f1('uPx', this.glcv.height / 2 / Math.tan(this.fov / 114.6));
      ['uNoise', 'uSign', 'uTote', 'uInk', 'uTex', 'uDirt', 'uGrass', 'uShMap'].forEach((n, j) => u[n] && gl.uniform1i(u[n], j)); if (u.uEnv) { gl.uniform1i(u.uEnv, 11); gl.uniform1f(u.uEnvY, sky.az / 360 - Math.atan2(sun[0], -sun[2]) / 6.28319); gl.uniform3f(u.uEnvG, sky.g, sky.g, sky.g * (sky.night ? 1.25 : 1)); } if (u.uSlit) gl.uniform1f(u.uSlit, this.slit || 0); if (u.uRun) { gl.uniform1i(u.uRun, 17); gl.uniform1i(u.uHar, 18); } return u;
    };
    for (const h of S.horses) {
      const b = this.coats[h.out ? 6 : h.i].body, L = h.B || (h.B = new Float32Array(BONES * 4)); h.Q = h.Q || new Float32Array(BONES * 4); pose(L, { gait: h.gait, p: h.p, t, stride: h.stride && h.stride / b.k, lead: h.lead, launch: h.launch, crouch: h.crouch, push: h.push, whip: h.whip, punch: h.punch, tall: h.tall, seed: h.i * 1.7, headUp: (h.up || 0) + b.up, act: b.act }, h.Q);
      const N = [1.193 + (NOSE[0] - 1.193) * b.v[3], 1.665 + (NOSE[1] - 1.665) * b.v[3]], nose = (L[20] * N[0] - L[21] * N[1] + L[22]) * b.k; h.M = this.model(h.s - nose, h.w, h.yaw || 0); for (const j of [0, 2, 4, 5, 6, 8, 10]) h.M[j] *= b.k;
    }
    const who = S.folk || (this.fresh > 0 && this.near && this.fresh-- && { s: 700, w: 3 });   // drawn twice far off as soon as they arrive, so the gate shot doesn't wait for their shader
    const folk = who && this.near; if (folk) folk.set(who, t, (s, w, yaw) => this.model(s, w, yaw));
    const gate = (u, draw) => {
      gl.uniformMatrix4fv(u.uModel, false, this.model(0, 0, 0)); gl.bindVertexArray(this.gate.v); gl.drawElements(gl.TRIANGLES, this.gate.n, gl.UNSIGNED_INT, 0); gl.bindVertexArray(this.door.v); const a = Math.min(1, S.gate) * 1.75;
      for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { gl.uniformMatrix4fv(u.uModel, false, this.model(0.05, postW(i) + s * 0.6, 0, s * a, s > 0)); gl.drawElements(gl.TRIANGLES, this.door.n, gl.UNSIGNED_INT, 0); }
    };
    const body = (h, u, far, kit) => {
      const m = (kit ? this.jm : this.hm)[far ? 1 : 0], c = this.coats[h.out ? 6 : h.i]; gl.uniformMatrix4fv(u.uModel, false, h.M); gl.uniform4fv(u.uB, h.Q); gl.uniform4fv(u.uBody, c.body.v); if (u.uMark) gl.uniform4f(u.uMark, c.blaze, h.wet || 0, h.mud || 0, c.dapple);
      if (u.uCoat) { gl.uniform3fv(u.uCoat, c.c); gl.uniform4fv(u.uSock, c.sock); gl.uniform4fv(u.uWrap, c.legs); gl.uniform1f(u.uHoodOn, c.hood); gl.uniform1f(u.uGloss, c.body.gloss); const gal = h.gait === 'gallop' ? 1 : 0; feel(h, u, gl, gal, t); gl.uniform4f(u.uSway, gal * .05 * Math.sin(t * 5.1 + h.i * 1.7), t, gal, h.p); gl.uniform2f(u.uEar, gal ? .5 + .3 * (h.whip || 0) : .5 * smooth(Math.sin(t * 1.3 + h.i * 2.1) * 4 - 3), c.body.left); } if (u.uPal) { gl.uniform3fv(u.uPal, c.pal); gl.uniform1f(u.uRow, h.out ? 6 : h.i); gl.uniform1f(u.uSelf, h.self ? 1 : 0); gl.uniform1f(u.uWind, h.gait === 'gallop' ? 1 : 0.06); }
      gl.bindVertexArray(m.v); if (!kit) {   // the hair goes last, its soft edges spread over the antialiasing samples
        gl.drawElements(gl.TRIANGLES, m.body, gl.UNSIGNED_SHORT, 0); if (u.uCoat) { gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, false); } gl.drawElements(gl.TRIANGLES, m.n - m.body, gl.UNSIGNED_SHORT, m.body * 2); if (u.uCoat) { gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, true); } return;
      }
      if (u.uFleece && c.roll) gl.uniform3fv(u.uFleece, c.roll); for (const g of ['man', 'tack', h.gar && 'roses', c.roll && !h.self && 'roll']) if (g) gl.drawElements(gl.TRIANGLES, m.at[g][1], gl.UNSIGNED_SHORT, m.at[g][0] * 2);
    };
    // the horses that can be in the picture; the sun map is fitted to them
    const seen = S.horses.filter(h => { const p = this.scr([h.M[12], 1.2, h.M[14]]), d = Math.hypot(h.M[12] - this.eye[0], h.M[14] - this.eye[2]); return d < 7 || (p && p[0] > -this.W * .8 && p[0] < this.W * 1.8); }), near = seen.length ? seen : S.horses.slice(0, 1);
    const xs = near.map(h => h.M[12]), zs = near.map(h => h.M[14]), c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2], R = Math.max(5, Math.min(34, Math.hypot(Math.max(...xs) - c[0], Math.max(...zs) - c[1]) + 4.5));
    this._r = this._r && !cut && Math.abs(this._r - R) < 3 ? this._r + (R - this._r) * .1 : R;
    const [cx, cz] = c, cast = VP => { let u = use('horseSun', VP); for (const h of near) { gl.uniform1f(u.uK, 2); body(h, u, true); gl.uniform1f(u.uK, 2.4); body(h, u, true, true); } if (folk) folk.draw(use('nearSun', VP)); u = use('worldSun', VP); gl.uniformMatrix4fv(u.uModel, false, IDENT); if (!lit) { this.cells(c => c.cast && c.lo[0] < cx + 60 && c.hi[0] > cx - 60 && c.lo[2] < cz + 60 && c.hi[2] > cz - 60); } if (S.gate >= 0) gate(u); };
    sm.begin(); if (lit) lit.forEach((l, k) => { const V = this.LM.subarray(k * 16, k * 16 + 16); sm.aim(l.d, c, this._r, V, sm.n / 2); sm.tile(k); if (l.c > .06) cast(V); }); else { sm.aim(sun, c, this._r); cast(sm.VP); } sm.end();
    this.lens.size(this.glcv.width, this.glcv.height, this.level); this.lens.begin(); gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, sm.t); gl.activeTexture(gl.TEXTURE0 + 11); gl.bindTexture(gl.TEXTURE_2D, this.skyT); this.earth.forEach((t, k) => { gl.activeTexture(gl.TEXTURE0 + 17 + k); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    let u = use('horse'); gl.uniform1i(u.uHN, 13); gl.uniform1i(u.uHM, 14); for (const h of seen) body(h, u, this.size(h) < 110); u = use('kit'); gl.uniform1i(u.uJN, 15); gl.uniform1i(u.uTex, 4); for (const h of seen) body(h, u, this.size(h) < 110, true); if (folk) { u = use('near'); gl.uniform1i(u.uSkin, 23); folk.draw(u); }
    u = use('world'); gl.uniformMatrix4fv(u.uModel, false, IDENT); if (u.uFine) gl.uniform1f(u.uFine, this.level > 1 ? 1 : 0); this.cells(c => this.inView(c.lo, c.hi)); if (S.gate >= 0 && this.inView([128, 0, -276], [142, 5, -250])) gate(u); if (S.amb != null) { gl.uniformMatrix4fv(u.uModel, false, this.model(S.amb, 17.2, 0)); gl.bindVertexArray(this.amb.v); gl.drawElements(gl.TRIANGLES, this.amb.n, gl.UNSIGNED_INT, 0); }
    if (S.rope && folk) {   // the lead shank, from the groom's hand to the ring of the bit
      const h = S.horses[0], L = h.B, a = this.on(folk, ...folk.hand), b = this.on(h, L[20] * 1.44 - L[21] * 1.40 + L[22], L[21] * 1.44 + L[20] * 1.40 + L[23], .06), d = b.map((x, j) => x - a[j]), l = Math.hypot(d[0], d[2]) || 1;
      gl.uniformMatrix4fv(u.uModel, false, [...d, 0, 0, 1, 0, 0, -d[2] / l, 0, d[0] / l, 0, ...a, 1]); gl.bindVertexArray(this.rope.v); gl.drawElements(gl.TRIANGLES, this.rope.n, gl.UNSIGNED_INT, 0);
    }
    if (this.folk) { u = use('crowd'); gl.uniform1i(u.uPpl, 16); gl.uniform1i(u.uPpn, 22); gl.uniform1f(u.uRoar, S.roar || 0); gl.bindVertexArray(this.cr.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.cr.n); }
    if (this.woods) {
      u = use('tree'); gl.uniform1i(u.uTree, 12); gl.uniform1f(u.uAsp, this.woods); gl.uniform1f(u.uGain, WOOD_G[this.woodN] || 1); gl.bindVertexArray(this.tr.v); gl.drawArrays(gl.TRIANGLES, 0, this.tr.n);
      if (!lit) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); u = use('treeSun'); gl.uniform1f(u.uHard, sky.cloud ? 1 : 0); gl.drawArrays(gl.TRIANGLES, this.tr.n, this.tr.shade); gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthMask(true); }
    }
    // the sky behind everything drawn so far
    u = use('sky'); { const b = this.bas, f = Math.atan2(sun[0], -sun[2]) / 6.28319; gl.depthMask(false); gl.uniform3fv(u.uF, b.f); gl.uniform3fv(u.uR, b.r); gl.uniform3fv(u.uU, b.u); gl.uniform2fv(u.uTan, b.tan); gl.uniform1i(u.uSky, 11); gl.uniform1f(u.uYaw, sky.az / 360 - f); gl.uniform3f(u.uSkyG, sky.g, sky.g, sky.g * (sky.night ? 1.25 : 1)); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    if (this.prints.n) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE); u = use('print'); gl.uniform3fv(u.uSunT, sun); gl.uniform1f(u.uFlat, sky.soft > .05 ? 1 : lit ? .5 : 0); this.prints.draw(u, 0); }
    // the darkening where a body and four hooves meet the ground
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); u = use('touch'); const C = this.touchC || (this.touchC = new Float32Array(28));
    for (const h of seen) { this.contact(h, C); gl.uniformMatrix4fv(u.uModel, false, h.M); gl.uniform4fv(u.uC, C); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const h of S.horses) if (h.dust) this.kick(h);
    if (sky.snow || sky.night) for (const h of seen) if (S.gate !== 0 || h.s < -4) this.breath(h, t);
    this.puffs(use);
    if (lit) { gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); use('halo'); gl.bindVertexArray(this.haloVao); gl.drawArrays(gl.POINTS, 0, this.haloN); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); }
    if (sky.snow) { u = use('snow'); gl.uniform3fv(u.uDrift, [t * 1.1, -t * 1.9, t * 0.6]); gl.bindVertexArray(this.none); gl.drawArrays(gl.POINTS, 0, 700); }
    const foc = Math.max(...near.map(h => Math.hypot(h.M[12] - this.eye[0], h.M[14] - this.eye[2]))) + 1.5;
    this.lens.end({ VP: this.VP, bas: this.bas, eye: this.eye, dt: this.dt * (this.rate || 1), foc, dof: sky.dof * (S.soft || 1) * Math.max(.25, Math.min(1, 1.5 - this.fov / 50)), cut, grade: sky.grade });
    this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); this.g.clearRect(0, 0, this.W, this.H);
  }
  // is any of this box in the picture? (the box against the edges of the view, behind counts as out)
  inView(lo, hi) {
    const V = this.VP; let l = 1, r = 1, b = 1, t = 1, n = 1;
    for (let k = 0; k < 8; k++) { const x = k & 1 ? hi[0] : lo[0], y = k & 2 ? hi[1] : lo[1], z = k & 4 ? hi[2] : lo[2], w = V[3] * x + V[7] * y + V[11] * z + V[15], X = V[0] * x + V[4] * y + V[8] * z + V[12], Y = V[1] * x + V[5] * y + V[9] * z + V[13]; if (X >= -w) l = 0; if (X <= w) r = 0; if (Y >= -w) b = 0; if (Y <= w) t = 0; if (w > 0) n = 0; }
    return !(l || r || b || t || n);
  }
  cells(want) {   // neighbors in memory go out as one draw
    const gl = this.gl, W = this.world_; gl.bindVertexArray(W.v); let a = 0, n = 0; for (const c of W.cells) { if (!want(c)) continue; if (n && a + n === c.at) n += c.n; else { if (n) gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, a * 4); a = c.at; n = c.n; } } if (n) gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, a * 4);
  }
  nightAt(S, sky) {
    if (!sky.lamp) return null; const n = S.horses.length, q = S.horses.map(k => at(k.s, k.w)), c = [q.reduce((a, b) => a + b[0], 0) / n, q.reduce((a, b) => a + b[1], 0) / n];
    this.LM = this.LM || new Float32Array(64); return nightLamps(c, S.horses.reduce((a, k) => a + k.s, 0) / n, sky.lamp);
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
  on(h, x, y, z) { const M = h.M; return [M[0] * x + M[4] * y + M[8] * z + M[12], M[5] * y, M[2] * x + M[6] * y + M[10] * z + M[14]]; }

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
  add(p, v, life, size, grow, c, a, grav) { if (this.dots.length < 880) this.dots.push({ p, v, t: 0, life, size, grow, c, a, grav, seed: Math.random() }); }
  // Dirt leaves a hoof twice a stride: a puff when it lands, clods off the toe as it digs out. Hinds do most of it.
  kick(h) {
    const [, , dx, dz] = at(h.s, h.w), sp = h.sp || 18, snow = this.sky.snow ? 1 : 0, r = Math.random, K = this.kp || (this.kp = []), was = K[h.i] == null ? h.p : K[h.i], G = GAIT.gallop, thin = this.level > 1 ? 1 : 0.5; K[h.i] = h.p; let go = h.p - was; go -= Math.floor(go); if (go > 0.4) return;
    for (const n of ['hl', 'hr', 'fl', 'fr']) {
      const hind = n[0] === 'h', S = hind ? G.Sh : G.Sf, on = mix(G.at[n], G.left[n], h.lead || 0), hit = x => { let q = h.p - x; q -= Math.floor(q); return q < go; }, toe = () => { const f = toeOf(h.B, n); return this.on(h, f[0], Math.max(.03, f[1]), n[1] === 'l' ? -.11 : .11); };
      if (hit(on + S * .96)) for (let k = (hind ? 5 + r() * 6 : 1 + r() * 2) * h.dust * thin; k > r(); k--) { const back = -1 + r() * 6, side = (r() - .5) * 2.2, big = r() ** 3; this.add(toe(), [dx * back - dz * side, 2.2 + r() * (hind ? 4.6 : 2.6), dz * back + dx * side], 1.2, .005 + big * .026, 0, r() < .5 ? [.050, .034, .021] : [.085, .059, .037], 1, 9.8); }
      if (hit(on + S * .9)) this.add(toe().map((x, j) => x + (j === 1 ? .10 : 0)), [dx * sp * .10, 1.1 + r() * .9, dz * sp * .10], .46 + r() * .2, hind ? .26 : .16, hind ? 2.7 : 1.7, snow ? [.50, .50, .52] : [.095, .067, .043], 3, 5.5);
      if (hit(on + S * .5)) { const q = toe(); this.prints.add(q[0] - dx * .06, q[2] - dz * .06, dx, dz, (hind ? .94 : 1) * (.94 + .12 * r()), .75 + .25 * r()); }
      if (hit(on) || hit(on + S)) this.add(toe(), [dx * sp * .16 + (r() - .5) * .8, .35 + r() * .5, dz * sp * .16 + (r() - .5) * .8], .9 + r() * .5, .16, 1.15, snow ? [.50, .50, .52] : [.200, .145, .098], (snow ? .34 : .40) * h.dust, -.05);
      // the haze that stays behind the field: one slow plume a stride, off a dry track only
      if (n === 'hl' && hit(on) && !snow && (thin === 1 || h.i % 2)) this.add(toe(), [dx * sp * .25 + .5, .5 + r() * .4, dz * sp * .25 + .25], 2.6 + r() * 1.2, .30, .42, [.200, .145, .098], (this.sky.night ? .12 : .22) * h.dust, -.02);
      if (hit(on)) { const q = this.on(h, .5, 0, 0), d = Math.hypot(q[0] - this.eye[0], this.eye[1], q[2] - this.eye[2]); this.jolt = Math.min(1, (this.jolt || 0) + .06 / (1 + (d / 3) ** 2)); }
    }
  }
  // breath in the cold: a long one now and then at a walk, one a stride at a gallop
  breath(h, t) {
    const gal = h.gait === 'gallop', u = gal ? (h.p + .85) % 1 : (t * .36 + h.i * .37) % 1; if (u > (gal ? .22 : .24) || Math.random() > this.dt * (gal ? 26 : 20)) return;
    const [, , dx, dz] = at(h.s, h.w), B = h.B, q = this.on(h, B[20] * 1.50 - B[21] * 1.36 + B[22], B[21] * 1.50 + B[20] * 1.36 + B[23], (Math.random() - .5) * .10), v = gal ? (h.sp || 18) * .72 : 1.9;
    this.add(q, [dx * v, -.25, dz * v], gal ? .5 : 1.3, .035, gal ? .55 : .34, [.55, .56, .60], gal ? .16 : .20, -.10);
  }
  confetti(c) {   // torn-up tickets and a little gold, thumbnail sized, never right in front of the lens
    const r = Math.random, C = [[.60, .58, .52], [.60, .58, .52], [.45, .42, .34], [.60, .30, .04], [.34, .012, .016]];
    for (let k = 0; k < 2; k++) { const p = [c[0] + (r() - .5) * 16, 4.6 + r() * 2.5, c[2] + (r() - .5) * 12]; if (Math.hypot(p[0] - this.eye[0], p[2] - this.eye[2]) > 4.5) this.add(p, [(r() - .5) * .8, -.9 - r() * .5, (r() - .5) * .8], 5.5, .022 + r() * .012, 0, C[(r() * 5) | 0], 2 + r(), 0); }
  }
  puffs(use) {
    const gl = this.gl, dt = this.dt, D = this.dotData; let n = 0;
    this.dots = this.dots.filter(d => (d.t += dt) < d.life);
    for (const d of this.dots) {
      const drag = d.grow ? Math.exp(-dt * 1.6) : 1; for (let j = 0; j < 3; j++) { d.v[j] *= drag; d.p[j] += d.v[j] * dt; } d.v[1] -= d.grav * dt; if (d.p[1] < 0.04) { d.p[1] = 0.04; d.v[0] *= 0.6; d.v[2] *= 0.6; d.v[1] = 0; }
      if (d.a >= 2 && !d.grow && d.p[1] > .05) { d.p[0] += Math.sin(d.t * 3 + d.a * 40) * .5 * dt; d.p[2] += Math.cos(d.t * 2.3 + d.a * 70) * .4 * dt; }
      const u = d.t / d.life, grit = d.a === 3 && d.grow > 0, paper = d.a >= 2 && !grit, a = paper || d.a >= 1 ? 1 : d.a * (1 - u) * Math.min(1, u * 8);
      D.set([d.p[0], d.p[1], d.p[2], (d.size + d.grow * d.t) * 2, d.c[0], d.c[1], d.c[2], a, d.seed, paper ? (d.a + (d.p[1] > .05 ? d.t : 0) * (.5 + (d.a * 7) % .6)) % 1 : u, grit ? 3 : paper ? 2 : d.a >= 1 ? 1 : 0, 0], n * 12); n++;
    }
    if (!n) return; const U = use('dots'); gl.uniform3fv(U.uRt, this.bas.r); gl.uniform3fv(U.uUp, this.bas.u); gl.bindVertexArray(this.dotVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, D, 0, n * 12); gl.drawArrays(gl.POINTS, 0, n);
  }

  // ------------------------------------------------------------------ graphics over the picture
  // used: where the tags already are ([x, y, width, draw it]): a new one climbs clear of them on a thin stem, and tags() draws the lot
  chip(h, text, gold, used) {
    const p = this.scr(this.on(h, 0.3, 2.62, 0)); if (!p || p[0] < -20 || p[0] > this.W + 20) return;
    const g = this.g, x = p[0], w = gold ? 30 : 16, y0 = Math.max(16, p[1] - 6); let y = y0;
    const put = () => {
      g.fillStyle = gold ? '#F0C75E' : TOWEL[h.i]; g.strokeStyle = '#111'; g.lineWidth = 1;
      g.beginPath(); g.roundRect ? g.roundRect(x - w / 2, y - 13, w, 14, 3) : g.rect(x - w / 2, y - 13, w, 14); g.fill(); g.stroke(); g.beginPath(); g.moveTo(x - 3.5, y + 1); g.lineTo(x + 3.5, y + 1); g.lineTo(x, y + 5); g.fill();
      g.fillStyle = gold ? '#111' : TOWEL_INK[h.i]; g.font = "700 10px 'Oswald',sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y - 5.5);
    };
    if (!used) return put();
    while (used.some(q => Math.abs(q[0] - x) < (q[2] + w) / 2 + 1 && Math.abs(q[1] - y) < 16) && y > 30) y -= 4;
    if (y0 - y > 5) { g.strokeStyle = 'rgba(17,17,17,.75)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x, y0 + 4); g.stroke(); }
    used.push([x, y, w, put]);
  }
  tags(hs, all) { const o = hs.filter(h => !h.out).sort((a, b) => (this.scr(this.on(b, 0, 2, 0)) || [0, 0, 0])[2] - (this.scr(this.on(a, 0, 2, 0)) || [0, 0, 0])[2]); const used = all ? [] : null; if (all) for (const h of o.slice().reverse()) if (!h.mine) this.chip(h, String(h.n), false, used); const at = []; for (const h of o.slice().reverse()) if (h.mine && !h.self) { const p = this.scr(this.on(h, .3, 2.62, 0)); if (p && at.some(q => Math.abs(q[0] - p[0]) < 32 && Math.abs(q[1] - p[1]) < 16)) continue; if (p) at.push(p); this.chip(h, 'YOU', true, used); } for (const q of used || []) q[3](); }   // two of yours side by side: one tag, not a pile
  map(fr, mine) {   // the whole oval, the way it lies from the stands
    const g = this.g, W = this.W, mw = Math.min(104, W * 0.27), sc = mw / 770, mh = 330 * sc, ox = W - mw - 7, oy = 7, q = (s, w) => { const a = at(s, w); return [ox + (a[0] + 481) * sc, oy + (a[1] + 293) * sc]; };
    this.panel(ox - 3, oy - 3, mw + 6, mh + 6, 0.55); g.strokeStyle = '#b48a5c'; g.lineWidth = 4; g.beginPath(); for (let k = 0; k <= 60; k++) { const [x, y] = q(k / 60 * (LAP - 0.01), 11); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.stroke();
    const [fx, fy] = q(FINISH_S, 11); g.fillStyle = '#fff'; g.fillRect(fx - 0.75, fy - 4, 1.5, 8);
    for (let i = 5; i >= 0; i--) { const [x, y] = q(fr[i] * TRACK_M, 11 + (i - 2.5) * 4), me = mine.has(i + 1); g.fillStyle = TOWEL[i]; g.strokeStyle = me ? '#F0C75E' : 'rgba(0,0,0,.8)'; g.lineWidth = me ? 1.8 : 0.8; g.beginPath(); g.arc(x, y, me ? 3.4 : 2.7, 0, 6.283); g.fill(); g.stroke(); }
  }
  begin(v, now) { this.tick(now); const k = skyFor(v.table_id, v.race_no); if (v.race_no !== this._pr) { this._pr = v.race_no; if (this.prints) this.prints.clear(); } if (k !== this.skyKey) { this.skyKey = k; this.sky = SKIES[this.forceSky || k]; this.cloudO = (hashStr(k + v.race_no) % 97) / 97; } return this.field(v); }
  cut(name) { const f = this.shot !== name; this.shot = name; return f; }

  // ------------------------------------------------------------------ the scenes
  // Betting: the post parade past the stands. Tap a horse on the card and the camera goes to it.
  paradeScene(v, now, info) {
    this.begin(v, now); this.shake = 0; const ts = now / 1000, C = 1164, GAP = 7.2, L = 92, V = 1.55, hs = [];
    for (let k = 0; k < 7; k++) { const s = C - L / 2 + ((((ts * V - k * GAP) % L) + L) % L), out = k === 0; hs.push({ i: out ? 6 : k - 1, n: k, s, w: out ? 6.4 : 5.2 + (k % 2) * 0.5, gait: 'walk', p: (s / GAIT.walk.stride + k * 0.31) % 1, crouch: 0, out, mine: !out && info.mine.has(k), up: 0.25 + 0.25 * Math.sin(ts * 0.4 + k * 2) }); }
    // the horse on camera: the one you tapped, else each of them in turn
    const slot = Math.floor(ts / 7), u = ts / 7 - slot, pickN = info.pick || 0, ok = [1, 2, 3, 4, 5, 6].filter(n => { const a = (((slot * 7 * V - n * GAP) % L) + L) % L; return a > 6 && a < L - 6 - 7 * V; }); let h = hs[pickN || ok[(slot * 2 + (slot >> 2)) % (ok.length || 1)] || 1];
    const wide = !pickN && slot % 4 === 3, edge = Math.abs(h.s - C) > L / 2 - 5; if (edge && !pickN) h = hs.slice(1).reduce((a, b) => (Math.abs(b.s - C) < Math.abs(a.s - C) ? b : a));
    const key = wide ? 'wide' : `h${h.n}`, side = slot % 2 || pickN ? 1 : -1, k = this.cut(`${key}${wide ? '' : side}`) ? 0 : 5;
    if (wide) this.look(P(C + 14 - u * 4, -9, 4 + u * 1.2), P(C - 3, 8, 2.4), this.fit(24, 24, 24, 54), k);
    else if (edge) this.look(P(h.s + 5, h.w - 5.4, 2.2), P(h.s - 0.6, h.w, 1.35), this.fit(5.2, 7), 0);
    else this.look(P(h.s + (side > 0 ? 2.4 : 1.4) - u * 1.2, h.w + side * -5.6, 1.7), P(h.s - 0.85, h.w, 1.38), this.fit(4.6, 5.8), k);
    this.draw({ horses: hs, gate: -1, tote: info.tote, roar: 0.04, soft: .55 }); this.tags(hs, wide);
    this.onHorse = wide || edge ? 0 : h.n; const c = v.horses[h.n - 1], a = wide ? 0 : pickN ? 1 : Math.min(1, u / 0.08, (1 - u) / 0.06);
    if (wide) this.third(`RACE ${v.race_no} AT PICKY DOWNS`, `${info.bug[1]} \u00b7 post parade`, Math.min(1, u / 0.08, (1 - u) / 0.06)); else this.third(c.name.toUpperCase(), `Morning line ${oddsText(c.num, c.den)}${h.mine && !pickN ? ' \u00b7 YOUR TICKET' : ''}`, a, h.n);
    if (this.W > 480) this.bug(...info.bug);
  }

  // The last seconds of the betting at a table with a clock: they walk round behind the gate. left = seconds to the bell for the
  // doors; at 0 every horse is exactly where gateScene picks him up.
  toGate(v, now, left, info) {
    this.begin(v, now); this.shake = 0; this.dots = []; const hs = [];
    for (let i = 0; i < 6; i++) { const s = -6.2 - 1.15 * Math.max(0, left) - 0.35 * i * Math.min(1, left / 3); hs.push({ i, n: i + 1, s, w: postW(i), gait: 'walk', p: (s / 1.75 + i * 0.3 + 90) % 1, crouch: 0, mine: info.mine.has(i + 1), up: 0.5 }); }
    this.look(P(-10.5 - left * 1.55, -1.8 - left * 0.12, 3.1 + left * 0.08), P(-left * 1.1, 4.6 + left * 0.3, 1.5), this.fit(10.5, 10, 30, 62), this.cut('load') ? 0 : 6);
    this.draw({ horses: hs, folk: { crew: 0 }, gate: 0, tote: info.tote, roar: 0.08 }); this.tags(hs, false);
    this.bug(info.bug[0], info.bug[1], ''); this.third("IT'S POST TIME", `Race ${v.race_no} \u00b7 ${Math.ceil(left)} seconds to bet`, 1);
  }

  // Loading, the flag, the doors shut.
  gateScene(v, now, tw, intro, info) {
    this.begin(v, now); this.shake = 0; this.dots.length && tw < 0.1 && (this.dots = []); const u = Math.min(1, tw / intro), hs = [];
    for (let i = 0; i < 6; i++) { const k = Math.max(0, Math.min(1, (tw - 0.05 - i * 0.24) / 1.7)), s = mix(-6.2, -0.12, smooth(k)), go = k > 0 && k < 1; hs.push({ i, n: i + 1, s, w: postW(i), gait: go ? 'walk' : 'stand', p: (s / 1.75 + i * 0.3 + 9) % 1, crouch: k >= 1 ? smooth((tw - 2.2) / 0.8) * 0.75 : 0, mine: info.mine.has(i + 1), up: 0.9 }); }
    if (tw < LOAD) this.look(P(-10.5 + tw * 0.8, -1.8 + tw * 0.5, 3.1 - tw * 0.2), P(0, 4.6, 1.5), this.fit(10.5, 10, 30, 62), this.cut('load') ? 0 : 6);
    else this.wideShot('break', [[0.4, 0.4], [-2, 9]]);   // nothing moves for two seconds. The same shot has the break: no cut between them
    this.draw({ horses: hs, folk: { crew: 0 }, gate: 0, tote: info.tote, roar: 0.12 }); this.tags(hs, false);
    const flag = tw > LOAD; this.bug(`RACE ${v.race_no} \u00b7 6 FURLONGS \u00b7 DIRT`, flag ? 'FLAG IS UP' : 'LOADING', '');
    if (tw < LOAD) this.third(`RACE ${v.race_no} AT PICKY DOWNS`, "Six furlongs on the dirt. They're loading.", Math.min(1, tw / 0.3, (LOAD - tw) / 0.3)); else if (tw > intro - 1.1) this.third('THE FLAG IS UP', 'All in line...', Math.min(1, (tw - intro + 1.1) / 0.2));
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
    this.draw({ horses: hs, folk: lead < 60 ? { crew: rt * 1.4 } : null, amb: Math.max(-24, Math.min(...m) - 75 - Math.max(0, lead - 560) * .4), gate: lead < 700 ? Math.min(1, rt / 0.16) : -1, tote: T, roar, soft: lead > 1150 ? .7 : 1 });
    if (A.replay) this.nameTag(hs[plan.order[0] - 1], v.horses[plan.order[0] - 1].name); else this.tags(hs, this.mode === 'blimp' || this.shot === 'drone');
    if (photo) this.flash(0.9 * (1 - (rt - (A.wire || t0)) / 0.2));
    // graphics
    const clock = Math.min(t, t0) * A.clock, f3 = A.fracs.filter(f => t >= f.t).map(f => raceTimeText(f.s)).join('  ');
    this.bug(`RACE ${v.race_no} \u00b7 ${Math.max(0, Math.round((TRACK_M - lead) / 10) * 10)} M TO GO`, raceTimeText(clock), f3 || ' '); if (lead < 840) this.map(fr, A.horsesMine);   // nothing over the stretch but the horses
    const cap = !A.replay && A.caps.find(e => lead >= e.m && lead < e.m + 38); if (cap) this.caption(cap.text, Math.min(1, (lead - cap.m) / 6, (cap.m + 38 - lead) / 6));
    if (A.replay) { this.caption('REPLAY', 1); if (!wire) return; }
    if (rt > 1.8 && !wire && !photo) this.running(v, st, A.horsesMine, Math.min(1, (rt - 1.8) / .3));
    if (rt < 1.8) this.third("AND THEY'RE OFF!", `Race ${v.race_no} \u00b7 six furlongs`, Math.min(1, rt / 0.15, (1.8 - rt) / 0.3));
    else if (wire && t > t0 + 0.05) { const w = plan.order[0], h = v.horses[w - 1]; this.third(`${h.name.toUpperCase()} WINS`, `Final time ${raceTimeText(t0 * A.clock)} \u00b7 ${oddsText(h.num, h.den)}`, Math.min(1, (t - t0) / 0.3), w); }
    if (hold && t > t0 && t < t0 + 0.2) this.flash(1 - (t - t0) / 0.2);
  }

  // Which camera has the shot. Every one of them stays on the infield side, so the field always runs right to left.
  direct(hs, st, m, lead, t, rt, t0, A) {
    const mineN = st.find(n => A.horsesMine.has(n)) || st[0], me = hs[mineN - 1], mode = A.replay ? (lead < 1110 ? 'blimp' : 'tv') : this.mode; this.shake = 0; this.helm = 0;
    // who must be in the picture: the leader's nose, the tails of the next two, and any horse of yours that's in touch
    const W = n => hs[n - 1].w, pts = [[lead + 0.8, W(st[0])]]; for (const n of [...st.slice(0, 3), ...st.filter(n => A.horsesMine.has(n) && lead - m[n - 1] < 15)]) if (lead - m[n - 1] < 11 || A.horsesMine.has(n)) pts.push([m[n - 1] - 2.7, W(n)], [m[n - 1], W(n)]);
    const c = lead - 5.2, wm = st.slice(0, 3).reduce((a, n) => a + W(n), 0) / 3; A.w = A.w == null ? wm : mix(A.w, wm, 1 - Math.exp(-this.dt * 2)); const w = A.w;
    // over his tail, high enough that nobody closing from behind can ride through the camera
    if (mode === 'horse') { const s = me.s; return this.aim(P(s - 10.6, me.w + 0.5, 3.85), P(s + 2.5, me.w, 0.95), 37, 'drone', this.cut('horse')); }
    if (mode === 'jockey') return this.helmet(me);
    if (mode === 'blimp') { const z = P(c, w, 0), all = [pts[0], ...m.filter(x => lead - x < 24).map(x => [x - 2.5, w])]; return this.hold([z[0] * 0.72 - 40, 62, z[2] * 0.72 + 6 + (z[2] > -120 ? -62 : 62)], all, 14, 'drone', this.cut('blimp'), 0.46); }
    // The way the big races are covered (docs/race-realism.md, "Watching the real thing"): four long shots from up high, not a dozen
    // quick ones, and the last of them runs from the turn to the wire without a cut.
    const L = lead, all = n => st.filter(x => L - m[x - 1] < n).flatMap(x => [[m[x - 1] - 2.6, W(x)], [m[x - 1] + (x === st[0] ? .8 : 0), W(x)]]);
    if (L < 1183) return this.wideShot(L < 212 ? 'break' : L < 505 ? 'back' : L < 828 ? 'turn' : 'drive', [pts[0], ...(L < 1040 ? all(L < 60 ? 40 : 15) : []), ...pts.slice(1)], L, c);
    if (L > FINISH_S + 6 && t > t0 + 0.2) {   // he's won it: ride out with the winner
      // from a stand in the infield, on a long lens: it swings with him, so the rail and the whole grandstand go by in streaks
      const h = hs[st[0] - 1]; return this.aim(P(FINISH_S + 34, -21, 3.6), P(h.s - 1.2, h.w, 1.75), this.fit(6.4, Math.hypot(h.s - 1.2 - FINISH_S - 34, h.w + 21), 5, 40), 'tower', this.cut('out'));
    }
    this.shot = 'wire'; const past = Math.max(0, L - FINISH_S); return this.frame(P(FINISH_S + 0.02, -17, 4.2), mix(L - 3.4, FINISH_S - 3.6, smooth((L - 1183) / 17)) * (past ? 0 : 1) + (past ? FINISH_S - 3.6 + Math.min(6, past * 0.55) : 0), 5, this.fit(12.6, 22.2, 16, 54), 7, 0.18);
  }
  // the replay: his name on a pin, from the air
  nameTag(h, name) {
    const p = this.scr(this.on(h, .3, 2.7, 0)); if (!p) return; const g = this.g, f = this.W < 420 ? 11 : 13; g.font = `700 ${f}px 'Oswald',sans-serif`; const w = g.measureText(name.toUpperCase()).width + 34, x = Math.max(4, Math.min(this.W - w - 4, p[0] - w / 2)), y = Math.max(44, p[1] - 58);
    g.strokeStyle = 'rgba(240,199,94,.9)'; g.lineWidth = 2; g.beginPath(); g.moveTo(p[0], y + f + 8); g.lineTo(p[0], p[1]); g.stroke(); this.panel(x, y, w, f + 10, .88); g.fillStyle = TOWEL[h.i]; g.fillRect(x + 4, y + 4, f + 2, f + 2); g.fillStyle = TOWEL_INK[h.i]; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(h.n), x + 5 + f / 2, y + 6 + f / 2);
    g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(name.toUpperCase(), x + f + 13, y + 6 + f / 2);
  }
  // The four race shots. break: far up the backstretch, nearly head on, and round to the side as they come by. back: alongside and a
  // little ahead, high enough that the rail runs across the picture. turn: from inside the far turn, toward you, past you and away.
  // drive: planted on the finish line and up a crane, three hundred meters of stretch in one swing, coming down as they get there.
  wideShot(name, pts, L = 0, c = 0) {
    const cut = this.cut(name);
    if (name === 'break') return this.hold(P(228, -12, 5.5), pts, 11, 'tower', cut, 0.27);
    if (name === 'back') return this.hold(P(c + 13, -15, 6.2), pts, 11, 'drone', cut, 0.22);
    if (name === 'turn') return this.hold(P(700, -13, 7), pts, 11, 'tower', cut, 0.33);
    return this.hold(P(FINISH_S + 0.02, -17, mix(7.5, 4.2, smooth((L - 960) / 223))), pts, 9, 'tower', cut, mix(0.27, 0.18, smooth((L - 1000) / 183)));
  }
  // the camera on his helmet: his hands, the reins and the ears ahead of him, a wide lens, and now and then he looks across
  helmet(me) {
    if (this.cut('jockey')) this.oc = 0; me.self = true; this.helm = 1; const t = this.oc = (this.oc || 0) + this.dt * this.rate, a = 6.283 * me.p;
    const yaw = (7 * smooth((Math.sin(t * 1.3) - .86) / .1) * (Math.sin(t * .37) > 0 ? 1 : -1) + 1.2 * wob(t * .9, 1)) / 57.3, pit = (.9 * Math.sin(a + .6) + .35 * Math.sin(2 * a) + .5 * wob(t * 4, 2)) / 57.3;
    this.look(P(me.s - 1.42, me.w, 2.08 + .03 * Math.sin(a)), P(me.s + 9, me.w + 10.4 * Math.tan(yaw), .05 + 10.4 * Math.tan(pit)), 66); this.roll = (1.3 * Math.sin(a + 1.9) + 1.2 * wob(t * .4, 3)) / 57.3;
  }

  // The finish-line camera: a still off the wire, straight across the track.
  photoPrint(v, plan, hs, u, A) {
    const { W, H } = this, g = this.g, [w, sec] = plan.order, keep = this.sky; this.cut('photo'); this.sky = { ...keep, snow: 0 }; const gap = Math.max(0.4, hs[w - 1].s - hs[sec - 1].s);
    this.look(P(FINISH_S + 0.001, -11.5, 6.6), P(FINISH_S, 4.0, 1.12), this.fit(Math.max(5.9, gap * 2 + 4.6), 17, 8, 50)); this.side = -.34; this.dots = [];   // up high, so the far horse's nose shows over the near one; the lens slides sideways, so the wire stays straight up and down
    this.sky = { ...this.sky, cloud: 0, dof: 0, fogD: 0, grade: { ...keep.grade, vig: 0, glow: .15, grain: .035, sharp: .7, sat: .92 }, E: keep.E * (keep.night ? 1.25 : 1.12) }; this.slit = 1; this.draw({ horses: hs.map(h => ({ ...h, dust: 0, mine: false })), gate: -1, tote: null, roar: 0 }); this.slit = 0; this.sky = keep;
    // a strip camera looks at one sliver of track, so the ground comes out in streaks and only what moves has a shape; along the bottom, its clock
    g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(12,12,14,.86)'; g.fillRect(6, H - 20, W - 12, 14); g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 1; g.beginPath(); for (let k = 0; k < 60; k++) { const X = 6.5 + k * (W - 13) / 60; g.moveTo(X, H - 20); g.lineTo(X, H - 20 + (k % 10 ? k % 5 ? 3 : 5 : 9)); } g.stroke();
    const x = (this.scr(P(FINISH_S, 4, 1)) || [W / 2])[0]; this.side = 0; g.strokeStyle = 'rgba(200,20,20,.95)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.strokeStyle = '#f5efe0'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6); const f = W < 420 ? 10 : 12; g.fillStyle = 'rgba(20,16,10,.88)'; g.fillRect(6, 6, W - 12, f + 8);
    g.fillStyle = '#f5efe0'; g.font = `600 ${f}px 'Oswald',sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(`PHOTO FINISH \u00b7 RACE ${v.race_no} \u00b7 PICKY DOWNS`, 12, 6 + (f + 8) / 2);
    const on = Math.floor(u / 0.28) % 2 === 0; g.fillStyle = on ? '#ff3b30' : '#5a1310'; g.fillRect(W - 66, 6, 60, f + 8); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText('PHOTO', W - 36, 6 + (f + 8) / 2);
    if (u > 1.05) { const margin = lengthsText(Math.max(0, pos(plan, w - 1, plan.T[w - 1]) - pos(plan, sec - 1, plan.T[w - 1]))); this.third(`#${w} BY ${margin.toUpperCase()}`, `over #${sec} ${v.horses[sec - 1].name}`, Math.min(1, (u - 1.05) / 0.2), w); }
  }

  // the board: who ran one, two, three, and how far apart
  results(v, plan, a) {
    const g = this.g, rows = plan.order.slice(0, 3), w = Math.min(this.W - 16, 252), x = 8, h = 21, y = this.H - 12 - h * 3 - 20, t0 = plan.T[plan.order[0] - 1]; g.save(); g.globalAlpha = a;
    this.panel(x, y, w, h * 3 + 20, .84); g.fillStyle = '#F0C75E'; g.fillRect(x, y, w, 2); g.font = "600 10px 'Oswald',sans-serif"; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(`RACE ${v.race_no} \u00b7 OFFICIAL`, x + 9, y + 12); g.textAlign = 'right'; g.fillText('ODDS', x + w - 9, y + 12);
    rows.forEach((n, r) => { const c = v.horses[n - 1], Y = y + 20 + h * r + h / 2 - 1; g.fillStyle = TOWEL[n - 1]; g.fillRect(x + 9, Y - 8, 16, 16); g.fillStyle = TOWEL_INK[n - 1]; g.textAlign = 'center'; g.font = "700 11px 'Oswald',sans-serif"; g.fillText(String(n), x + 17, Y + .5);
      g.textAlign = 'right'; g.fillStyle = '#e8d9a8'; g.fillText(oddsText(c.num, c.den), x + w - 9, Y + .5); const back = r ? lengthsText(pos(plan, rows[r - 1] - 1, t0) - pos(plan, n - 1, t0)) : raceTimeText(t0 * clockOf(plan, v.seed)); g.fillStyle = '#b9b4a6'; g.font = "500 10px 'Oswald',sans-serif"; g.fillText(back, x + w - 42, Y + .5);
      g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = "600 12px 'Oswald',sans-serif"; g.fillText(c.name.toUpperCase(), x + 32, Y + .5, w - 130); });
    g.restore();
  }

  // Past the wire they gallop out; then the winner's circle: roses, confetti, the jockey's fist in the air.
  finaleScene(v, now, F, plan, A) {
    this.begin(v, now); this.shake = 0; const u = (now - F.start) / 1000, w = plan.order[0], h = v.horses[w - 1], OUT = 5.4;
    if (u < OUT) {
      const wp = (A.paths || (A.paths = racePaths(plan, v.seed))), hs = [];
      for (let i = 0; i < 6; i++) { const sp = F.v0[i] * Math.exp(-u / 3.2), s = F.m0[i] + F.v0[i] * 3.2 * (1 - Math.exp(-u / 3.2)), len = lenOf(v.seed, i), d = s - F.m0[i], sh = .4 * (1 - Math.exp(-d / 14));   // pulling up: the stride shortens, the head comes up
        hs.push({ i, n: i + 1, s, w: wp.at(i, plan.end), gait: 'gallop', p: (stepsOf(v.seed, i, s) + (.4 * d - 14 * sh) / len) % 1, stride: 1 / (1 / strideAt(s, len) + sh / len), up: .9 * smooth(u / 1.6), lead: onTurn(s), wet: 0.75, mud: i === w - 1 ? 0.12 : 0.7, push: 0, crouch: 0.75 - 0.5 * smooth(u / 2), punch: i === w - 1 ? 1 - .85 * smooth((u - 2.4) / .8) + .85 * smooth((u - 4) / .4) : 0, tall: i === w - 1 ? smooth(u / .5) : .6 * smooth(u / 1.4), mine: F.mine.has(i + 1), sp, dust: sp / 22 }); }
      const x = hs[w - 1]; x.crouch *= 1 - x.tall;
      // the outrider canters up on his outside to walk him home
      hs.push({ i: 6, n: 0, s: x.s + 0.9 - 11 * (1 - smooth(u / 3.4)), w: x.w + 1.45, gait: 'gallop', p: (stepsOf(v.seed, 6, x.s) + .3) % 1, stride: strideAt(x.s, lenOf(v.seed, 6)), crouch: 0, tall: 0, out: true, mine: false, up: .5, sp: x.sp, dust: x.sp / 26 });
      this.look(P(x.s + 4.3, x.w - 6.2, 2.25), P(x.s - 1, x.w, mix(1.85, 2.0, smooth(u / 1.5))), this.fit(mix(4.4, 3.1, smooth(u / 1.6)), 8), this.cut('out') ? 0 : 12);
      this.draw({ horses: hs, gate: -1, tote: F.tote, roar: 1 - u * 0.12, soft: .6 }); this.tags(hs, false);
      if (u > OUT - 0.2) this.flash((u - OUT + 0.2) / 0.2 * 0.8);
    } else {
      const q = u - OUT, s = 1214, x = { i: w - 1, n: w, s, w: 15.5, gait: 'stand', p: 0, crouch: 0, punch: Math.max(0, Math.sin(q * 2.2)) * Math.min(1, 6 / (q + 1)), gar: true, mine: F.mine.has(w), up: 0.35 }, a = 0.95 - 0.24 * Math.cos(q * 0.16), r = 5.6 + 0.7 * Math.sin(q * 0.18);
      this.look(P(s - 1 + Math.sin(a) * r * 0.9, 15.5 - Math.cos(a) * r, 1.95 + 0.25 * Math.sin(q * 0.2)), P(s - 0.85, 15.5, 1.55), this.fit(4.6, 5.6), this.cut('circle') ? 0 : 6);
      if (q < 9 && Math.random() < 0.65) this.confetti(P(s - 0.8, 15.5, 0));
      this.draw({ horses: [x], folk: { s, w: 15.5 }, rope: true, gate: -1, tote: F.tote, roar: Math.max(0.15, 0.8 - q * 0.08) }); this.tags([x], false); if (q < 0.25) this.flash(0.8 * (1 - q / 0.25));
    }
    this.bug(`RACE ${v.race_no} \u00b7 OFFICIAL`, raceTimeText(F.time), F.fracs); if (u > OUT + .6) this.results(v, plan, Math.min(1, (u - OUT - .6) / .4)); else this.third(h.name.toUpperCase(), `Winner \u00b7 ${raceTimeText(F.time)} \u00b7 ${oddsText(h.num, h.den)}`, Math.min(1, u / 0.4), w);
  }
}
// How this horse is built, from its name: height, barrel, belly, crest, head, how it carries its neck, how high it steps, how it
// shines, which side its mane falls. Kept inside what real thoroughbreds measure (docs/race-realism.md); the outrider's pony is a stockier sort.
function bodyOf(name, pony) {
  const r = k => (hashStr(`${name}${k}`) % 1000) / 1000 * 2 - 1; if (pony) return { k: .95, v: [1.10, .05, .03, 1.03], up: .1, act: 1, gloss: .7, left: 0 };
  return { k: .998 + .032 * r('k'), v: [1.005 + .07 * r('w'), .045 * r('b'), .01 + .04 * r('c'), 1 + .045 * r('h')], up: .32 * r('u'), act: 1.01 + .09 * r('a'), gloss: 1.05 + .45 * r('g'), left: r('m') > -.2 ? 1 : 0 };
}
// what the ground does to him: how long ago each foot landed (the shader shakes the muscle over it), and the breath: at a gallop one a stride
const FEET = ['fl', 'fr', 'hl', 'hr'], HIT = new Float32Array(4);
function feel(h, u, gl, gal, t) {
  const G = GAIT[h.gait] || GAIT.stand, wk = h.gait === 'walk', dur = gal ? (h.stride || G.stride) / Math.max(6, h.sp || 18) : 1.1;
  FEET.forEach((n, k) => { let q = h.p - (gal ? mix(G.at[n], G.left[n], h.lead || 0) : G.at[n]); q -= Math.floor(q); HIT[k] = gal || wk ? q * dur : 9; });
  gl.uniform4fv(u.uHit, HIT); gl.uniform3f(u.uFlesh, gal ? 1 : wk ? .30 : 0, gal ? Math.cos(6.283 * (h.p - .62)) : .55 * Math.sin(t * (wk ? 2.2 : 1.5) + h.i), 0);
}
// what he wears besides the silks: bandages (fronts, or all four, long behind), a fleece noseband, the pattern of his hood
function kitOf(name, L) {
  const r = k => hashStr(`${name}${k}`) % 100, W = [[.60, .58, .54], lin(L.c1).map(x => .03 + x * .58), [.018, .040, .16], [.022, .022, .024], lin(L.c2).map(x => .02 + x * .75)], w = r('wrap');
  return { legs: w < 34 ? [1, 1, 2, 2] : w < 72 ? [0, 0, 2, 2] : [0, 0, 0, 0], wrap: W[r('dye') % 5], roll: r('roll') < 45 ? [[.62, .59, .52], lin(L.c1).map(x => x * .85)][r('fl') % 2] : null, hood: 1 };
}
// the men who load the gate: one on the ledge beside each horse's head, a hand on the bridle until the doors go
// Coats, in linear light: read off race photos against white cloth (docs/race-realism.md). Same order as COAT in downs2d.js.
const COATS = [
  { body: [.082, .037, .020], belly: [.150, .083, .047], points: [.012, .0105, .0095], mane: [.014, .012, .011] },
  { body: [.040, .0205, .0135], belly: [.082, .043, .026], points: [.011, .0095, .009], mane: [.012, .0105, .010] },
  { body: [.100, .037, .0175], belly: [.150, .068, .036], points: [.066, .024, .0125], mane: [.090, .037, .019] },
  { body: [.240, .228, .222], belly: [.45, .41, .36], points: [.050, .046, .045], mane: [.100, .096, .094], dapple: .8 },
  { body: [.0165, .0125, .0110], belly: [.032, .021, .015], points: [.010, .009, .0085], mane: [.010, .009, .009] },
  { body: [.058, .030, .019], belly: [.092, .050, .030], points: [.018, .014, .012], mane: [.019, .015, .013] },
];
// chestnuts run from liver to bright copper, some with a pale mane
const chestnut = k => { const a = COATS[2], f = k < .5 ? mix3([.050, .021, .0135], a.body, k * 2) : mix3(a.body, [.150, .060, .028], k * 2 - 1); return { ...a, body: f, belly: f.map((x, j) => x * [1.5, 1.8, 2.05][j]), points: f.map(x => x * .36), mane: k > .72 ? [.30, .17, .085] : f.map(x => x * .9) }; };
const lin = h => rgb(h).map(x => Math.pow(x, 2.2));
function mix3(a, b, k) { return a.map((x, j) => x + (b[j] - x) * k); }
