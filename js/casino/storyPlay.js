// js/casino/storyPlay.js: stage directions every story game shares: where to stand, where the camera goes, how to walk, throw and carry.
// Each game's own Play (huntPlay.js, caperPlay.js) adds its cast, its props and its scenes.
import { V, M, lerp, smooth } from './storyGl.js';
import { Geo } from './storyKit.js';
import * as C from './storyCast.js';

export class Acting {
  constructor(T, { say = () => {}, sfx = () => {} } = {}) { this.T = T; this.say = say; this.sfx = sfx; this.fly = []; }
  /** Something to hold, wear or throw. Off until somebody needs it. */
  prop(f) { const g = new Geo(); f(g); const it = { mesh: this.T.s.mesh(g), bones: M.id(), off: true }; it.at = (p, r = [0, 0, 0], s = 1) => { it.p = p; it.bones.set(M.trs(p, r, s)); return it; }; return it; }
  /** What can come off: a hat, a shoe, the pants. */
  clothes(pants = 0x5b4470) { const prop = f => this.prop(f); this.hatFly = prop(g => { g.at([0, -1.35, 0], [0, 0, 0], 1, g => g.spin([[.285, 1.275], [.36, 1.225], [.37, 1.225], [.30, 1.30], [.262, 1.325], [.245, 1.44], [.22, 1.485], [0, 1.50]], 18, { col: (u, v) => (v > .38 && v < .52 ? 0x2f7f86 : 0xf6c445) })); }); this.shoeFly = prop(g => { g.color(0xc8402f).ball([.078, .066, .135], 12, 8); g.color(0xf4e7c8); g.at([0, -.04, 0], [0, 0, 0], 1, g => g.ball([.084, .024, .142], 12, 6)); }); this.pantsFly = prop(g => { g.color(pants); g.spin([[.19, .0], [.188, .10]], 14); for (const s of [-1, 1]) g.tube([[s * .1, .02, 0], [s * .12, -.2, 0]], .1, 10, { cap: false }); }); }
  lose(what, vel = [.5, 3.2, .6]) { this.cost?.(); this.cost = null; const y = this.you, w = y.wear; const p = V.add(y.pos, [0, what === 'hat' ? 1.4 : what === 'pants' ? .5 : .1, 0]); const f = { hat: this.hatFly, shoe: this.shoeFly, pants: this.pantsFly }[what]; if (what === 'hat') w.hat = 0; if (what === 'shoe') { w.shoeR = 0; w.bareR = 1; } if (what === 'pants') { w.pants = 0; w.boxers = 1; } if (f) this.toss(f, p, vel, { spin: [3, 5, 4], g: 7 }); this.sfx('whoosh'); }
  tick(t, dt) { for (const f of this.fly) { f.t += dt; f.f(f.t, dt); } this.fly = this.fly.filter(f => !f.done); }
  steps() { /* what a footstep sounds like here */ }
  at(a, m, pose, more) { if (!m) return a; a.hidden = false; a.put([m[0], m[1] || (this.S.wade || m[1] ? m[1] : this.S.h(m[0], m[2])), m[2]], m[3] ?? a.yaw); if (pose) a.pose(pose, more, true); return a; }
  // ---- camera shorthand: clips sit a little above the middle, the cards are away
  cut(eye, at, o = {}) { this.T.cam({ eye, at, shift: .06, fov: .92, hand: .5, ...o }, 0); } move(eye, at, sec, o = {}, ease) { this.T.cam({ eye, at, shift: .06, fov: .92, hand: .5, ...o }, sec, ease); }
  near(a, d = [0, 0, 1], dist = 2.4, up = .2, o = {}, sec = 0) { const y = (a.def.d ? a.def.d.head + .15 : .5) * (o.low ?? 1); const at = () => [a.pos[0], a.pos[1] + a.lift + y, a.pos[2]], n = V.norm(d); (sec ? this.move : this.cut).call(this, () => V.add(at(), V.add(V.mul(n, dist), [0, up, 0])), at, sec || o, sec ? o : undefined); }
  /** Keep somebody in the picture while they go. */
  follow(a, off = [.6, 1.4, 3.6], o = {}, sec = 0) { const up = o.up ?? .85; this.move(() => V.add(a.pos, [off[0], off[1] + a.lift * .3, off[2]]), () => V.add(a.pos, [o.lead || 0, up + a.lift * .5, 0]), sec, { fov: .98, lag: sec ? 0 : .14, ...o }); }
  hand(a, s = 'R', d = [0, 0, 0]) { const b = s === 'L' ? C.B.propL : C.B.propR; return V.add(a.point(b, a.def.J[b]), d); }
  /** Stick a prop to somebody's head: it goes where the head goes. */
  wearOn(p, a, b = C.B.head) { p.off = false; const it = { t: 0, f: () => { p.bones.set(a.bones.subarray(b * 16, b * 16 + 16)); if (a.hidden) p.off = true; } }; this.fly.push(it); it.f(); return it; }
  // ---- things that get thrown
  toss(p, from, vel, { g = 9, spin = [4, 6, 2], life = 3, floor = null, s = 1 } = {}) { p.off = false; let pos = [...from], v = [...vel]; const it = { t: 0, f: (t, dt) => { v[1] -= g * dt; pos = V.add(pos, V.mul(v, dt)); if (floor != null && pos[1] < floor) { pos[1] = floor; v = [v[0] * .5, -v[1] * .3, v[2] * .5]; spin = V.mul(spin, .4); } p.at(pos, V.mul(spin, t), s); if (t > life) { it.done = true; p.off = true; } } }; this.fly.push(it); return it; }
  run_(a, pts, sp = 3.6, gait = 'flee') { this.steps(a); a.pose(gait === 'sneak' ? 'sneak' : 'stand', { brow: .9, mouth: gait === 'flee' ? .6 : .1 }); a.go(pts, sp, gait); return this.T.until(() => a.there, 6); }
  walk(a, pts, sp = 1.1, gait = 'stalk') { this.steps(a, .7); a.go(pts, sp, gait); return this.T.until(() => a.there, 9); }
  /** Along points with heights: ledges, ropes, planks. */
  trek(a, pts, sp = 2, gait = 'sneak', pose) { if (pose !== false) a.pose(pose || (gait === 'flee' || gait === 'run' ? 'stand' : 'sneak'), { brow: .8 }); a.float = true; this.steps(a); const P = [[...a.pos], ...pts]; a.go(pts.map(p => [p[0], p[2]]), sp, gait); const q = a.path; this.fly.push({ t: 0, f() { if (a.path !== q) { a.pos[1] = P[P.length - 1][1]; this.done = true; return; } let i = 1; while (i < q.L.length - 1 && q.L[i] < q.s) i++; a.pos[1] = lerp(P[i - 1][1], P[i][1], smooth(0, 1, (q.s - q.L[i - 1]) / Math.max(.001, q.L[i] - q.L[i - 1]))); } }); return this.T.until(() => a.path !== q, 8); }
  /** Move something by hand for a while: f(0..1). */
  over(sec, f, ease = t => t) { this.fly.push({ t: 0, f(t) { const u = Math.min(1, t / sec); f(ease(u), u); if (u >= 1) this.done = true; } }); return this.T.wait(sec); }
}
