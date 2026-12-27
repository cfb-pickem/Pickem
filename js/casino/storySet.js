// js/casino/storySet.js: what every place in the story games is built on (huntSets.js, caperSets.js): a patch of ground, things standing on it,
// things that move, lamps that glow, and the plant shed. docs/story-games.md has the rules of the look.
import { V, M, lerp, smooth, rgb } from './storyGl.js';
import { Geo, Plants, PAL, ground, places, tone, noise } from './storyKit.js';

export const P2 = Math.PI * 2, lin = (h, k = 1) => V.mul(rgb(h), k);
/** The shared plant shed: made once, planted everywhere. */
export const plant = (T, name, make) => { if (!T.cache.has(name)) T.cache.set(name, make().pack()); return T.cache.get(name); };
export const SHED = { palm0: () => Plants.palm(3, 5), palm1: () => Plants.palm(8, 6.2), giant0: () => Plants.giant(2, 9), giant1: () => Plants.giant(5, 11), fern0: () => Plants.fern(1), fern1: () => Plants.fern(4, 1.1, 11, 0x24654a, 0x7fb552), big0: () => Plants.bigleaf(2), big1: () => Plants.bigleaf(6, 5, 1.5, 0x1a4e40, 0x3f8f58), grass: () => Plants.grass(1), reed: () => Plants.grass(5, 1.5, 0x4a6b3a, 0xc2b465), bush0: () => Plants.bush(1), bush1: () => Plants.bush(4, .9, [0x2a5f52, 0x37785a, 0x1e4c48]), rock0: () => { const g = new Geo(); g.o.flat = true; g.o.jit = .12; g.aoAt = q => .45 + .55 * smooth(-.4, .5, q[1]); g.colorAt = (p, n, c) => (n[1] > .72 ? tone(c, PAL.moss, .45) : c); g.color(PAL.rock).rock(.6, 3, 1); return g; }, rock1: () => { const g = new Geo(); g.o.flat = true; g.o.jit = .12; g.aoAt = q => .45 + .55 * smooth(-.4, .5, q[1]); g.color(PAL.rock2).rock(.6, 11, 1, 1.1); return g; } };

export class Set {
  constructor(T, h) { this.T = T; this.h = h; this.items = []; this.own = []; this.ticks = []; this.marks = {}; this.lamps = []; }
  add(g, inst, o = {}) { const m = this.T.s.mesh(g, inst); this.own.push(m); const it = { mesh: m, ...o }; this.items.push(it); return it; }
  /** Copies of a plant from the shed. */
  grow(name, list, o) { if (list.length) return this.add(plant(this.T, name, SHED[name]), places(list), o); return null; }
  geo(f, o) { const g = new Geo(); f(g); return this.add(g, null, o); }
  /** A thing that moves: its own bone. .at(p, r, s) puts it somewhere. */
  prop(f, p = [0, 0, 0], r, s) { const it = this.geo(f); it.bones = new Float32Array(16); it.at = (q, a = [0, 0, 0], z = 1) => { it.p = q; it.r = a; it.z = z; it.bones.set(M.trs(q, a, z)); return it; }; return it.at(p, r, s); }
  land(color, o) { this.floor = this.add(ground(this.h, color, o)); return this.floor; }
  sea(size = 120, step = 1.6, o = {}) { const { cx = 0, cz = 0, deep, ...w } = o, m = this.T.s.sheet(size, step, (x, z) => deep ?? -this.h(x, z), cx, cz); this.own.push(m); this.water = { mesh: m, deep: lin(0x14506a), shal: lin(0x4fb3a8), ...w }; return this; }
  tick(t, dt) { for (const f of this.ticks) f(t, dt); }
  lamp(p, c = [1.5, .85, .35], r = .30, a = .55) { const l = { p, c, r, a, on: 1, ph: Math.random() * 9 }; this.lamps.push(l); return l; }
  glows(t) { return this.lamps.filter(l => l.on > .01).flatMap(l => { const f = l.on * (1 + .07 * Math.sin(t * 13 + l.ph) + .05 * Math.sin(t * 29 + l.ph * 2)); return [{ p: l.p, r: l.r * .35, c: l.c, a: Math.min(1, l.a * 1.4 * f) }, { p: l.p, r: l.r * 1.6, c: l.c, a: l.a * .28 * f }]; }); }
}
export const sandy = (h, wet = .25) => (p, n) => { const w = smooth(wet + .1, wet - .12, p[1] + .05 * noise(p[0] * 1.7, p[2] * 1.7)); let c = tone(PAL.sand, 0xdfba86, .5 + .5 * noise(p[0] * .7, p[2] * .7)); c = tone(c, PAL.sandW, w); if (n[1] < .8) c = tone(c, PAL.dirtL, .5); void h; return c; };
export const post = (g, x, y, z, h, r = .06, c = PAL.wood) => { g.o.flat = true; g.color(c).tube([[x, y, z], [x, y + h * .5, z], [x, y + h, z]], r, 7); g.o.flat = false; };
export const torch = (S, p, on = 1, k = 1) => { S.geo(g => { g.color(0x4a3426).tube([[p[0], p[1] - .5, p[2]], p], .03, 6); g.color(0x2c2430).set({ gloss: .5 }); g.at(p, [0, 0, 0], 1, g => g.spin([[.03, -.06], [.07, .02], [.055, .03]], 8)); }); const l = S.lamp(V.add(p, [0, .12, 0]), [1.7, .75, .22], .30 * k, .55 * on); S.ticks.push(t => { if (on && Math.random() < .25) S.T.puff({ p: V.add(p, [(Math.random() - .5) * .06, .05, (Math.random() - .5) * .06]), v: [0, .55 + Math.random() * .5, 0], life: .35 + Math.random() * .25, r0: .07 * k, r1: .01, c: [1.7, .7, .18], a: .8, add: 1 }); void t; }); return l; };
