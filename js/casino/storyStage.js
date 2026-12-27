// js/casino/storyStage.js: puts on the show. A clock, a camera operator, the weather, the little flying things, and scripts that read like
// stage directions:   await T.wait(.6);  you.go([[2, 0]], 3.4, 'flee');  T.cam({ eye, at }, 1.2)
// Everything runs on the show's own clock, so a slow phone sees the same scene, a tap skips it, and the tests can step it.
import { Stage, V, lerp, smooth, rgb } from './storyGl.js';
import { Actor } from './storyCast.js';

export const SKIP = Symbol('skip');
const EASE = { io: t => t * t * (3 - 2 * t), out: t => 1 - (1 - t) ** 3, in: t => t * t, lin: t => t };
const q3 = (f, d) => (typeof f === 'function' ? f(d) : f);

/** any([...]): one of the lines, and never the same one twice until they've all been said. `more` adds to a list by its first line. Remembered on this phone. */
export function teller(more = {}, key = 'cz-story-told') {
  const got = () => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  return list => { const L = [...list, ...(more[list[0]] || [])], k = L[0].slice(0, 28), m = got(); let left = L.map((_, i) => i).filter(i => !(m[k] || []).includes(i)); if (!left.length) { left = L.map((_, i) => i).filter(i => i !== m[k][m[k].length - 1] || L.length < 2); m[k] = []; } const i = left[Math.floor(Math.random() * left.length)]; m[k] = [...(m[k] || []), i]; try { localStorage.setItem(key, JSON.stringify(m)); } catch { /* private mode */ } return L[i]; };
}

// ---------------------------------------------------------------- one night, six parts. az: set by the scene (where the light hangs)
const K = (h, k) => V.mul(rgb(h), k);
export const HOURS = [
  { name: 'Sundown', el: .13, key: K(0xff8a48, 2.7), top: K(0x353a86, .85), hor: K(0xe8705a, .72), gnd: K(0x7a4a62, .42), fog: K(0xa04e66, .55), sun: K(0xff9a4a, 1.25), rim: K(0xff8a58, .8), fogp: [.011, .11, .8, 0], cloud: .9, stars: .05, disc: .99865, shaft: .5, grade: { gain: [1.03, .99, .98], lift: [.010, .002, .022], glow: .5, con: .34 } },
  { name: 'Last light', el: .30, key: K(0x9fa4e0, 2.1), top: K(0x1b2558, .95), hor: K(0x8a5f8e, .85), gnd: K(0x3c3a5c, .5), fog: K(0x4f4876, .80), sun: K(0xffb08a, .9), rim: K(0xc6a4e0, .8), fogp: [.020, .11, .86, 0], cloud: .6, stars: .45, disc: .9992, shaft: .9, grade: { gain: [1, .98, 1.04], lift: [.006, .006, .022], glow: .8, con: .24 } },
  { name: 'Moonrise', el: .42, key: K(0xa4c2ee, 2.9), top: K(0x0e1d44, .95), hor: K(0x35558c, .75), gnd: K(0x22304e, .6), fog: K(0x2a4470, .74), sun: K(0xcfe0ff, 1.5), rim: K(0x9cc4f0, .8), fogp: [.020, .12, .84, 0], cloud: .5, stars: .8, disc: .99915, shaft: 1.2, grade: { gain: [.97, 1, 1.05], lift: [.004, .008, .022], glow: .85, con: .24 } },
  { name: 'Midnight', el: .60, key: K(0x9cc6ec, 3.5), top: K(0x0a1c40, 1.1), hor: K(0x28607e, .95), gnd: K(0x24485a, .95), fog: K(0x22566c, .85), sun: K(0xc0e4f4, 1.3), rim: K(0x86c8dc, .8), fogp: [.022, .13, .84, 0], cloud: .45, stars: 1, disc: .99925, shaft: 1.2, grade: { gain: [.95, 1.02, 1.02], lift: [.002, .011, .016], glow: .85, con: .24 } },
  { name: 'Before dawn', el: .16, key: K(0xc4b4dc, 2.7), top: K(0x26346e, .95), hor: K(0xd89a94, .78), gnd: K(0x3e4a62, .55), fog: K(0x6c6a92, .82), sun: K(0xffb89c, 1.4), rim: K(0xffb8b0, .8), fogp: [.022, .11, .86, 0], cloud: .75, stars: .3, disc: .9990, shaft: 1.0, grade: { gain: [1.01, 1.0, 1.01], lift: [.007, .006, .020], glow: .8, con: .26 } },
  { name: 'Sunrise', el: .15, key: K(0xffc070, 3.0), top: K(0x3f74bc, .9), hor: K(0xffc088, .8), gnd: K(0x7a6450, .45), fog: K(0xe8a478, .6), sun: K(0xffc070, 1.4), rim: K(0xffd8a0, .8), fogp: [.014, .10, .84, 0], cloud: .7, stars: 0, disc: .9986, shaft: .5, grade: { gain: [1.04, 1.01, .95], lift: [.012, .008, .010], glow: .5, con: .26 } }];
const NIGHTS = {
  calm: L => L, fog: L => { L.fogp = [L.fogp[0] * 2.5, .09, .93, 0]; L.cloud = 1; L.stars *= .2; L.key = V.mul(L.key, .8); L.shaft *= .8; }, moon: L => { L.key = V.mul(L.key, 1.45); L.disc = 1 - (1 - L.disc) * 2.4; L.stars *= .6; L.fogp[0] *= .75; },
  storm: L => { L.cloud = 1.5; L.stars = 0; L.wet = 1; L.wind = 2.6; L.rain = 1; L.key = V.mul(L.key, .72); L.fogp[0] *= 1.5; L.top = V.mul(L.top, .75); L.chop = 2.2; }, cold: L => { L.breath = 1; L.gnd = V.mix(L.gnd, K(0x8ab0d8, .6), .4); L.fog = V.mix(L.fog, K(0x9cc0e0, .7), .25); L.motes = 'frost'; L.snow = 1; L.hor = V.mix(L.hor, K(0x86a8d8, .8), .55); L.top = V.mix(L.top, K(0x3a5a98, .9), .4); L.key = V.mix(L.key, K(0xb8d0f4, 2.4), .5); }, soup: L => { L.fogp[0] *= .9; } };

export class Theater {
  constructor(canvas, { sound = null, calm = false } = {}) { this.s = new Stage(canvas); this.cv = canvas; this.sound = sound; this.calm = calm; this.t = 0; this.waits = []; this.bits = []; this.fx = []; this.c = { eye: [0, 1.5, 6], at: [0, 1, 0], fov: .75, roll: 0, shift: 0, dof: .8 }; this.to = null; this.pan = [0, 0]; this.panV = [0, 0]; this.trauma = 0; this.hand = .4; this.actors = []; this.extra = []; this.dim = 1; this.dimTo = 1; this.dimRate = 3; this.flash = 0; this.slow = 1; this.cache = new Map(); this.kin = {}; this.hour = HOURS[0]; this.L = this.light(0, 'calm'); this.times = []; this.push = []; this.every = []; }
  // ---- time
  wait(s) { return new Promise((ok, no) => { if (this.skipping) return no(SKIP); this.waits.push({ t: this.t + s, ok, no }); }); }
  until(f, max = 6) { return new Promise((ok, no) => { if (this.skipping) return no(SKIP); this.waits.push({ t: this.t + max, f, ok, no }); }); }
  /** Run a script; a skip ends it early. True if it was seen to the end. */
  async play(f) { this.skipping = false; try { await f(this); return true; } catch (e) { if (e !== SKIP) throw e; return false; } finally { this.skipping = false; } }
  skip() { this.skipping = true; const w = this.waits; this.waits = []; w.forEach(x => x.no(SKIP)); this.slow = 1; }
  // ---- the light tonight
  light(hour, night, az = 0, over = {}) { const h = HOURS[Math.max(0, Math.min(5, hour))], L = { ...h, fogp: [...h.fogp], wind: 1, chop: 1, name: h.name }; (NIGHTS[night] || NIGHTS.calm)(L); Object.assign(L, typeof over === 'function' ? over(L, hour) : over); const e = L.el; L.dir = V.norm([Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e)]); L.pts = L.pts || []; this.L = L; this.night = night; this.hourN = hour; return L; }
  // ---- the cast
  actor(name, def, o) { const a = new Actor(this.s, def, { ground: (x, z) => (this.set?.h ? this.set.h(x, z) : 0), ...o }); this.kin[name] = a; this.actors.push(a); return a; }
  // ---- camera. shot: {eye, at, fov, roll, shift, dof, foc} (eye and at may be functions); seconds 0 = a cut
  cam(o, sec = 0, ease = 'io') { const now = this.now || this.c; this.from = { ...now, eye: [...(now.eyeV || q3(now.eye))], at: [...(now.atV || q3(now.at))] }; this.to = { ...this.c, roll: 0, dof: .8, lag: 0, foc: null, ...o }; this.c = this.to; this.ct = 0; this.cd = this.calm && sec < 1.5 ? 0 : sec; this.ce = EASE[ease]; if (!this.cd) { this.cut = true; this.now = null; } }
  shake(k) { if (!this.calm) this.trauma = Math.min(1, this.trauma + k); }
  // ---- fades and flashes
  fade(to, sec = .4) { this.dimTo = to; this.dimRate = 1 / Math.max(.01, sec); return this.wait(sec); }
  // ---- little things that fly. b: { p, v, g (pull down), drag, life, r0, r1 (size), c, a, add, stretch, wind }
  puff(b) { if (this.fx.length < 420) this.fx.push({ age: 0, v: [0, 0, 0], g: 0, drag: 0, life: 1, r0: .05, r1: .05, c: [1, 1, 1], a: 1, add: 0, stretch: 0, ...b }); }
  burst(n, f) { for (let i = 0; i < n * (this.s.gear > 0 ? 1 : .5); i++) this.puff(f(i, i / n)); }
  dust(p, n = 6, k = 1, c = [.55, .42, .30]) { this.burst(n, () => { const a = Math.random() * 6.28; return { p: V.add(p, [Math.sin(a) * .08, .04, Math.cos(a) * .08]), v: [Math.sin(a) * .7 * k, .35 + Math.random() * .6 * k, Math.cos(a) * .7 * k], drag: 2.6, life: .5 + Math.random() * .5, r0: .05 * k, r1: .24 * k, c, a: .30 }; }); }
  splash(p, n = 16, k = 1) { this.burst(n, () => { const a = Math.random() * 6.28, s = (.4 + Math.random()) * k; return { p: [...p], v: [Math.sin(a) * s, (1.6 + Math.random() * 2.2) * k, Math.cos(a) * s], g: 9, life: .7 + Math.random() * .3, r0: .035, r1: .02, c: this.L.hor.map((x, i) => x * .8 + this.L.key[i] * .25 + .15), a: .8, stretch: .05 }; }); this.burst(5, () => ({ p: V.add(p, [0, .05, 0]), v: [(Math.random() - .5) * k, .5 * k, (Math.random() - .5) * k], drag: 2, life: .7, r0: .1 * k, r1: .45 * k, c: this.L.hor.map(x => x + .25), a: .22 })); }
  sparks(p, n = 14, c = [1.6, .8, .25], k = 1) { this.burst(n, () => { const a = Math.random() * 6.28, e = Math.random() * 1.4; return { p: [...p], v: [Math.sin(a) * Math.cos(e) * 3 * k, Math.sin(e) * 3 * k, Math.cos(a) * Math.cos(e) * 3 * k], g: 5, drag: 1.5, life: .3 + Math.random() * .4, r0: .022, r1: .005, c, a: 1, add: 1, stretch: .04 }; }); }
  leaves(p, n = 10, k = 1) { this.burst(n, () => ({ p: V.add(p, [(Math.random() - .5) * k, Math.random() * .4, (Math.random() - .5) * k]), v: [(Math.random() - .5) * 2.4 * k, 1 + Math.random() * 2 * k, (Math.random() - .5) * 2.4 * k], g: 2.6, drag: 1.6, life: 1.4 + Math.random(), r0: .05, r1: .045, c: Math.random() < .5 ? [.10, .30, .12] : [.25, .38, .10], a: .95, spin: 1 })); }
  weather(dt) {
    const L = this.L, c = this.now?.eyeV || [0, 1, 5], f = this.s.look?.f || [0, 0, -1], n = this.s.gear > 1 ? 1 : .5, R = (a) => (Math.random() - .5) * a, ahead = (d, w, h) => [c[0] + f[0] * d + R(w), c[1] + R(h), c[2] + f[2] * d + R(w)];
    if (L.snow) for (let k = 0; k < 2 * n; k++) if (this.fx.length < 260) { const p = ahead(1 + Math.random() * 8, 8, 1); p[1] = c[1] + 1.5 + Math.random() * 2; this.puff({ p, v: [-.35 + R(.3), -.85, R(.3)], life: 4, r0: .018 + Math.random() * .016, r1: .02, c: [.92, .96, 1.05], a: .85, wander: .9 }); }
    if (L.rain) { for (let k = 0; k < 5 * n; k++) { const p = ahead(1 + Math.random() * 9, 9, 1); p[1] = c[1] + 3 + Math.random() * 2; this.fx.length < 300 && this.puff({ p, v: [-1.6, -13, .4], life: .5, r0: .008, r1: .008, c: V.add(V.mul(L.hor, .9), V.mul(L.key, .12)), a: .5, stretch: .035, rain: 1 }); } if (!this.nextBolt) this.nextBolt = this.t + 3 + Math.random() * 6; if (this.t > this.nextBolt && !this.calm) { this.nextBolt = this.t + 6 + Math.random() * 9; this.flash = 1; this.sound?.thunder(); } }
    const kind = L.motes; if (Math.random() < dt * (kind === 'fireflies' ? 5 : 9) * n && this.fx.length < 220) { const p = ahead(1.5 + Math.random() * 7, 7, 2.6); if (kind === 'fireflies') this.puff({ p, v: [R(.5), R(.3), R(.5)], life: 4 + Math.random() * 2, r0: .030, r1: .030, c: [.9, 1.3, .35], a: 1, add: 1, wander: 1, pulse: 1 }); else if (kind === 'frost') this.puff({ p, v: [R(.2), -.18, R(.2)], life: 5, r0: .012, r1: .012, c: [1, 1.1, 1.3], a: .8, add: 1, wander: .6, pulse: 1 }); else this.puff({ p, v: [R(.16), R(.08), R(.16)], life: 5, r0: .011, r1: .011, c: V.mul(L.sun, .7), a: .5, add: 1, wander: .5, pulse: 1 }); }
    if (L.breath) for (const a of this.actors) { if (a.hidden || a.def.kind !== 'biped') continue; a.br = (a.br ?? Math.random() * 2) - dt; if (a.br < 0) { a.br = 1.7 + Math.random(); const h = a.point(14, a.def.J[14]), d = [Math.sin(a.yaw), 0, Math.cos(a.yaw)]; for (let k = 0; k < 4; k++) this.puff({ p: V.add(h, V.mul(d, .05)), v: V.add(V.mul(d, .5 + k * .08), [0, .06, 0]), drag: 2, life: 1.1, r0: .03, r1: .16, c: [.7, .8, .95], a: .16 }); } }
  }
  step(dt) {
    dt = Math.min(dt, .1) * this.slow; this.t += dt; const w = this.waits; this.waits = []; for (const x of w) { if (this.t >= x.t || (x.f && x.f())) x.ok(); else this.waits.push(x); }
    this.dim += Math.sign(this.dimTo - this.dim) * Math.min(Math.abs(this.dimTo - this.dim), dt * this.dimRate); this.flash = Math.max(0, this.flash - dt * 2.2);
    for (const a of this.actors) if (!a.hidden) a.tick(dt); this.set?.tick?.(this.t, dt); for (const f of this.every) f(this.t, dt); this.weather(dt);
    this.fx = this.fx.filter(b => { b.age += dt; if (b.age > b.life) return false; const k = Math.exp(-b.drag * dt); b.v = [b.v[0] * k, b.v[1] * k - b.g * dt, b.v[2] * k]; if (b.wander) { b.v[0] += Math.sin(this.t * 1.3 + b.p[2] * 3) * dt * b.wander; b.v[1] += Math.sin(this.t * 1.9 + b.p[0] * 3) * dt * b.wander * .6; b.v[2] += Math.cos(this.t * 1.1 + b.p[0] * 2) * dt * b.wander; } b.p = V.add(b.p, V.mul(b.v, dt)); if (b.home) b.p = V.mix(b.p, q3(b.home), 1 - Math.exp(-dt * (b.pull || 3))); return true; });
  }
  view(dt) {
    const c = this.c; this.ct = (this.ct || 0) + dt * this.slow; const k = this.cd ? this.ce(Math.min(1, this.ct / this.cd)) : 1, f = this.from || c; let eye = V.mix(q3(f.eye), q3(c.eye), k), at = V.mix(q3(f.at), q3(c.at), k); const L = n => lerp(f[n] ?? c[n], c[n], k);
    if (c.lag && !this.cut && this.now) { const e = 1 - Math.exp(-dt / c.lag); eye = V.mix(this.now.rawE, eye, e); at = V.mix(this.now.rawA, at, Math.min(1, e * 1.6)); } const rawE = eye, rawA = at; this.cut = false;
    // the finger looks around; let go and it drifts back
    if (!this.held) { const e = Math.exp(-dt * 1.1); this.pan = [this.pan[0] * e, this.pan[1] * e]; } if (this.pan[0] || this.pan[1]) { const d = V.sub(eye, at), y = this.pan[0], p = Math.max(-.25, Math.min(.35, this.pan[1])), l = Math.hypot(d[0], d[2]), a = Math.atan2(d[0], d[2]) + y, e = Math.atan2(d[1], l) + p, r = V.len(d); eye = V.add(at, [Math.sin(a) * Math.cos(e) * r, Math.sin(e) * r, Math.cos(a) * Math.cos(e) * r]); if (this.set?.h) eye[1] = Math.max(eye[1], this.set.h(eye[0], eye[2]) + .25); }
    const t = this.t, h = this.calm ? 0 : (c.hand ?? this.hand) * .008; this.trauma = Math.max(0, this.trauma - dt * 1.1); const s = this.trauma ** 2 * .05, n = (a, b) => Math.sin(t * a + b) * .6 + Math.sin(t * a * 1.73 + b * 2.1) * .4, off = [n(1.1, 1) * h + n(37, 2) * s, n(1.4, 4) * h + n(41, 7) * s], D = V.sub(at, eye), dl = V.len(D), R = V.norm(V.cross(D, [0, 1, 0])); at = V.add(at, V.add(V.mul(R, off[0] * dl), [0, off[1] * dl, 0]));
    this.now = { eye, at, eyeV: eye, atV: at, rawE, rawA, fov: L('fov'), roll: L('roll') + n(33, 5) * s * .6, shift: L('shift'), dof: L('dof'), foc: c.foc ? V.len(V.sub(q3(c.foc), eye)) : null }; return this.now;
  }
  frame(dt) {
    if (!this.s.ready()) return false; this.step(dt); const cam = this.view(dt), L = this.L; this.hero(L); L.t = this.t; L.flash = this.flash > .8 ? 1 : this.flash > .6 ? .25 : this.flash > .45 ? .8 : this.flash * .6; const S = this.set, items = [...(S ? S.items : []), ...this.extra]; for (const a of this.actors) if (!a.hidden) items.push(...a.list);
    const bits = this.fx.map(b => { const k = b.age / b.life, sp = b.stretch, a = b.a * (b.pulse ? Math.sin(k * Math.PI) * (.55 + .45 * Math.sin(b.age * 5 + b.life * 9)) : smooth(1, .55, k)); return [b.p[0], b.p[1], b.p[2], lerp(b.r0, b.r1, k), b.c[0], b.c[1], b.c[2], b.add ? -Math.max(a, .0001) : a, b.v[0] * sp, b.v[1] * sp, b.v[2] * sp, 0]; }); for (const g of this.glows?.() || []) bits.push([...g.p, g.r, ...g.c, -g.a, 0, 0, 0, 0]); for (const g of S?.glows?.(this.t) || []) bits.push([...g.p, g.r, ...g.c, -g.a, 0, 0, 0, 0]);
    this.s.draw({ cam, light: L, items, water: S?.water ? { ...S.water, chop: (S.water.chop ?? 1) * L.chop } : null, bits, wind: L.wind, push: this.actors.filter(a => !a.hidden && a.lift < .6).slice(0, 4).map(a => [...a.pos, a.def.kind === 'dog' ? .5 : .62 * Math.max(1, (a.def.d?.shW || .2) * 2.6)]), focus: q3(S?.focus) || cam.at, reach: S?.reach || 12, grade: { ...L.grade, dim: this.dim } }); return true;
  }
  // a soft lamp the audience never notices: over the camera's shoulder, on whoever matters
  hero(L) { const a = this.star || this.kin.you, p = a && !a.hidden ? a.pos : q3(this.set?.focus) || [0, 0, 0], c = this.now.eyeV, d = V.norm([c[0] - p[0], 0, c[2] - p[2]]), k = L.fill ?? 1; const f = { at: [p[0] + d[0] * 2.3 - d[2] * 1.1, p[1] + 2.7, p[2] + d[2] * 2.3 + d[0] * 1.1], col: V.mul(V.mix(L.rim, [.9, .85, .8], .35), 1.9 * k * (this.hourN === 0 || this.hourN === 5 ? .6 : 1)), fall: .10, on: 1, hero: 1 }; L.pts = [...(L.pts || []).filter(x => !x.hero).slice(0, 2), f]; }
  /** Leave the scene: drop what belonged to it. */
  clear() { for (const m of this.set?.own || []) this.s.free(m); this.set = null; this.fx = []; this.every = []; this.extra = []; this.glows = null; this.push = []; this.L.spot = null; for (const a of this.actors) { a.hidden = true; a.look = null; a.hold = {}; a.tremble = 0; a.spin = [0, 0, 0]; a.fade = 1; a.float = false; a.onStep = null; a.legs = 1; a.path = null; a.grip = a.grip0; a.scale = a.scale0 || 1; a.bust = false; a.snap = 1; a.kick = null; } }
  drop() { this.gone = true; this.s.drop(); }
}
