// js/casino/caperCast.js: who works at Creative Accounting, on the same bones as the island crowd (storyCast.js).
import { M, V, lerp, smooth } from './storyGl.js';
import { Geo, tone } from './storyKit.js';
import { B, CO, YOU, joints, limb, face, hand, you } from './storyCast.js';

const PI = Math.PI;
const ring = (R, n = 17, k = 1) => Array.from({ length: n }, (_, i) => [Math.cos(i / (n - 1) * PI * 2) * R, Math.sin(i / (n - 1) * PI * 2) * R * k, 0]);

/** The Auditor: two meters of grey. He has a stamp and he is not afraid to use it. */
export function auditor() {
  const J = joints({ ...CO, cape: [0, 1.6, -.1] }), sk = 0xd8c4b8, suit = 0x6a6f7a, dk = 0x4e535e, parts = {}, mk = (k, f) => { const g = new Geo(); f(g); parts[k] = g; };
  mk('body', g => {
    for (const [s, a, b, f] of [[-1, B.thL, B.shL, B.ftL], [1, B.thR, B.shR, B.ftR]]) { limb(g, [s * CO.hipW, CO.thY, 0], .93, .092, .074, a, b, dk); g.bone(f).color(0x17151d).set({ gloss: .85 }); g.at([s * CO.hipW, .05, .075], [0, 0, 0], 1, g => g.ball([.068, .055, .175], 13, 8)); g.set({ gloss: 0 }); }
    g.boneAt = q => [B.hip, B.chest, smooth(1.1, 1.34, q[1])]; g.set({ gloss: .06 }); g.spin([[.165, .86], [.178, .96], [.150, 1.12], [.152, 1.28], [.185, 1.50], [.195, 1.62], [.16, 1.74], [.07, 1.80]], 20, { col: (u, v) => { const t = Math.abs(((u + .5) % 1) - .5) * 2; return v < .60 && t < .34 * (.60 - v) + .02 ? 0xf6f3ea : v > .70 && t < .02 ? dk : suit; } }); g.boneAt = null;
    g.bone(B.chest).color(0x23262e).set({ gloss: .2 }); g.at([0, 1.72, .105], [.25, 0, 0], 1, g => g.ball([.03, .026, .02], 8, 6)); g.sheet(2, 5, (u, v) => { const w = lerp(.020, .040, v) * (v > .85 ? .4 : 1); return [(u * 2 - 1) * w, 1.71 - v * .36, .135 + .055 * Math.sin(v * 1.6)]; }); g.color(0xc8402f); g.at([.10, 1.53, .175], [0, .4, 0], 1, g => g.box(.055, .03, .008)); g.color(0xf6f3ea); for (const s of [-1, 1]) g.at([s * .045, 1.765, .095], [.5, 0, s * .5], 1, g => g.box(.07, .035, .02));
    for (const [s, a, f] of [[-1, B.armL, B.foreL], [1, B.armR, B.foreR]]) { limb(g, [s * CO.shW, CO.shY, 0], .74, .066, .052, a, f, suit); g.bone(f).color(0xf6f3ea); g.at([s * CO.shW, 1.005, 0], [0, 0, 0], 1, g => g.spin([[.054, -.02], [.058, .01], [.05, .02]], 10)); hand(g, f, [s * CO.shW, .945, 0], .060, sk); }
    g.bone(B.chest, B.head, .5).color(sk).tube([[0, 1.74, 0], [0, 1.92, .01]], .052, 10); g.bone(B.head).set({ gloss: .22 }); g.at([0, 2.08, 0], [0, 0, 0], 1, g => g.ball([.150, .27, .165], 18, 15, d => 1 - .10 * Math.max(0, -d[1])));
    g.at([0, 2.04, .15], [1.45, 0, 0], 1, g => g.spin([[0, .13], [.022, .125], [.030, .09], [.024, .03], [.03, -.02]].reverse(), 9)); for (const s of [-1, 1]) { g.at([s * .152, 2.05, -.01], [0, 0, 0], 1, g => g.ball([.022, .058, .04], 8, 7)); g.color(0x8f939c); g.at([s * .128, 2.10, -.05], [0, 0, 0], 1, g => g.ball([.045, .11, .10], 9, 7)); g.color(sk); }
    g.color(0x8f939c); for (const x of [-.03, 0, .03]) g.tube([[-.13, 2.23 + x * .2, x], [-.05, 2.335, x + .01], [.06, 2.33, x], [.12, 2.25, x - .01]], .007, 4);
    face(g, J, { gap: .075, r: .040, lidCol: 0xbfaa9e, browCol: 0x8f939c, brow: .050, mouth: .030, pupil: 0x23262e });
  });
  mk('glasses', g => { g.bone(B.head).color(0x2a2d36).set({ gloss: .9 }); for (const s of [-1, 1]) { g.at([s * .078, 2.095, .182], [0, 0, 0], 1, g => { g.tube(ring(.058), .007, 5, { cap: false }); g.color(0xcfe6f4).set({ em: .10 }); g.ball([.054, .054, .004], 12, 5); g.color(0x2a2d36).set({ em: 0 }); }); g.tube([[s * .136, 2.10, .17], [s * .155, 2.10, 0]], .006, 4); } g.tube([[-.022, 2.10, .186], [0, 2.108, .194], [.022, 2.10, .186]], .006, 4); });
  mk('case', g => { g.bone(B.propL); g.at([-CO.shW, .74, .02], [0, 0, 0], 1, g => { g.color(0x3a2a22).set({ gloss: .45 }); g.box(.11, .30, .46, .03); g.color(0xd9a441).set({ gloss: .9 }); for (const z of [-.13, .13]) g.at([-.058, .09, z], [0, 0, 0], 1, g => g.box(.012, .05, .05)); g.color(0x23181a); g.tube([[0, .15, -.07], [0, .21, -.05], [0, .21, .05], [0, .15, .07]], .014, 6); }); });
  mk('stamp', g => { g.bone(B.propR); g.at([CO.shW, .945, .02], [0, 0, 0], 1, g => { g.color(0x7a3f26).set({ gloss: .6 }); g.spin([[.045, -.20], [.030, -.12], [.026, -.02], [.05, .05], [.055, .09], [.03, .125], [0, .13]], 14); g.color(0x23262e).at([0, -.235, 0], [0, 0, 0], 1, g => g.box(.24, .07, .17, .01)); g.color(0xc8302a).set({ gloss: .3 }); g.at([0, -.278, 0], [0, 0, 0], 1, g => g.box(.23, .02, .16)); }); });
  mk('pen', g => { g.bone(B.propR); g.at([CO.shW - .02, .93, .09], [1.1, 0, 0], 1, g => { g.color(0x23262e).set({ gloss: .9 }); g.tube([[0, -.09, 0], [0, .07, 0]], .010, 6); g.color(0xd9a441); g.tube([[0, .07, 0], [0, .10, 0]], .006, 5); }); });
  return { kind: 'biped', d: { ...CO }, J, parts, wear: { body: 1, glasses: 1, case: 1, stamp: 0, pen: 0 } };
}

/** You, dressed for work. The hat is not part of the dress code. */
export function boss() {
  const d = you({ suit: true, shirt: 0x2f4a7a, pants: 0x27406b }), J = d.J, mk = (k, f) => { const g = new Geo(); f(g); d.parts[k] = g; };
  mk('tie', g => { g.bone(B.chest).color(0xc8402f).set({ gloss: .2 }); g.at([0, .915, .125], [.5, 0, 0], 1, g => g.ball([.030, .024, .02], 8, 6)); g.sheet(2, 6, (u, v) => [(u * 2 - 1) * (v > .9 ? .012 : lerp(.022, .046, v)), .905 - v * .27, .140 + .058 * Math.sin(Math.min(1, v * 1.5) * PI * .5)], { col: (u, v) => (Math.floor(v * 6) % 2 ? 0xc8402f : 0xe2705a) }); });
  // forty million, worn close
  mk('cash', g => { const r = [.3, -.4, .15, -.2, .5, -.6, .1, .35]; g.set({ gloss: .06 }); g.boneAt = q => [B.hip, B.chest, smooth(.48, .66, q[1])]; g.at([0, .68, .0], [0, 0, 0], 1, g => g.ball([.285, .245, .265], 18, 13, k => 1 + .07 * Math.sin(k[0] * 11) * Math.sin(k[1] * 9), { col: (u, v) => { const t = Math.abs(((u + .5) % 1) - .5) * 2; return v < .5 && t < .22 * (.5 - v) + .02 ? 0xfaf6ea : 0x2f4a7a; } })); g.boneAt = null; g.bone(B.chest); for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2 + r[i % 8]; g.color(i % 3 ? 0x6fae6a : 0x8fc486); g.at([Math.sin(a) * .13, .915 + .02 * (i % 3), Math.cos(a) * .12], [-.5 * Math.cos(a) + r[i % 8] * .6, a, r[(i + 3) % 8]], 1, g => { g.box(.12, .07, .006); g.color(0xe6f2dc).box(.045, .045, .010); }); } for (let i = 0; i < 6; i++) { const s = i % 2 ? 1 : -1; g.color(0x6fae6a); g.at([s * .15, .60 + i * .05, .215], [.2, s * .4, r[i] * 2], 1, g => g.box(.10, .06, .006)); } });
  Object.assign(d.wear, { vest: 0, tie: 1, cash: 0 }); void J; return d;
}

/** Norman. Senior accountant. He would like it noted that he said no. */
export function norman() {
  const d = you({ suit: true, shirt: 0xa08a5c, pants: 0x6b5a3e, skin: 0xf0c4a0, hair: 0xa86a34 }), J = d.J, mk = (k, f) => { const g = new Geo(); f(g); d.parts[k] = g; };
  mk('visor', g => { g.bone(B.head).color(0x2a5a3c).set({ gloss: .3 }); g.at([0, 1.29, -.01], [-.10, 0, 0], 1, g => { g.spin([[.262, -.03], [.268, 0], [.258, .03]], 20); g.color(0x4fae6a).set({ gloss: .9, em: .10 }); g.sheet(14, 3, (u, v) => { const t = (u - .5) * 2.4, r = .262 + v * .15; return [Math.sin(t) * r, .005 - v * .035, Math.cos(t) * r]; }); }); });
  mk('glasses', g => { g.bone(B.head).color(0x3a241c).set({ gloss: .9 }); for (const s of [-1, 1]) { g.at([s * .098, 1.21, .285], [0, 0, 0], 1, g => { g.tube(ring(.074), .010, 5, { cap: false }); }); g.tube([[s * .17, 1.22, .27], [s * .255, 1.21, .05]], .008, 4); } g.tube([[-.024, 1.215, .292], [.024, 1.215, .292]], .009, 4); });
  mk('tie', g => { g.bone(B.chest).color(0x7a4a9a).set({ gloss: .2 }); for (const s of [-1, 1]) g.at([s * .055, .915, .14], [0, 0, s * PI / 2], 1, g => g.spin([[.012, 0], [.035, .03], [.04, .06], [0, .055]], 8)); g.at([0, .915, .15], [0, 0, 0], 1, g => g.ball(.02, 7, 6)); });
  mk('sweat', g => { g.bone(B.head).color(0xbfe8ff).set({ gloss: 1, em: .15 }); for (const [x, y, z, s] of [[.20, 1.27, .17, 1], [-.21, 1.20, .15, .8], [.15, 1.04, .22, .9], [-.10, 1.34, .24, .7]]) g.at([x, y, z], [0, 0, 0], s, g => g.spin([[0, -.028], [.018, -.016], [.02, 0], [.010, .022], [0, .042]], 8)); });
  mk('apron', g => { g.boneAt = q => [B.hip, B.chest, smooth(.5, .62, q[1])]; g.color(0xf6f3ea); g.sheet(12, 6, (u, v) => { const t = (u - .5) * lerp(1.0, 2.3, v), r = lerp(.205, .235, v); return [Math.sin(t) * r, lerp(.88, .36, v), Math.cos(t) * r]; }, { col: (u, v) => (v > .55 && v < .85 && Math.abs(u - .5) < .22 ? 0xe2705a : 0xf6f3ea) }); });
  mk('chefhat', g => { g.bone(B.hat).color(0xfaf8f0); g.at([0, .01, -.02], [-.08, 0, 0], 1, g => { g.spin([[.215, 1.32], [.215, 1.44], [.21, 1.45]], 18); g.at([0, 1.52, 0], [0, 0, 0], 1, g => g.ball([.27, .14, .27], 18, 10, k => 1 + .07 * Math.sin(Math.atan2(k[0], k[2]) * 7))); }); });
  Object.assign(d.wear, { vest: 0, hat: 0, visor: 1, glasses: 1, tie: 1, sweat: 1, apron: 0, chefhat: 0 }); void J; return d;
}

/** The CEO. A crab in a top hat. An actor like the rest, with fewer opinions. */
export class Crab {
  constructor(stage) {
    this.def = { kind: 'crab' }; this.pos = [0, 0, 0]; this.yaw = 0; this.want = 0; this.lift = 0; this.hidden = true; this.scale = 1; this.t = 0; this.claw = 0; this.snapN = 0; this.speed = 0; this.path = null; this.spin = [0, 0, 0]; const it = f => { const g = new Geo(); f(g); return { mesh: stage.mesh(g), bones: M.id(), fade: 1 }; }, R = 0xe2502f, L = 0xf08a5a;
    this.body = it(g => { g.color(R).set({ gloss: .5 }); g.at([0, .17, 0], [0, 0, 0], 1, g => g.ball([.20, .105, .145], 18, 11, d => 1 + .05 * Math.sin(Math.atan2(d[0], d[2]) * 9) * (d[1] > -.2 ? 1 : 0))); g.color(L); g.at([0, .135, .03], [0, 0, 0], 1, g => g.ball([.17, .07, .125], 14, 8)); for (const s of [-1, 1]) { g.color(R).tube([[s * .06, .25, .07], [s * .065, .33, .09]], .012, 6); g.color(0xfdf8ec); g.at([s * .066, .355, .095], [0, 0, 0], 1, g => g.ball(.036, 10, 8)); g.color(0x17131d); g.at([s * .066, .358, .125], [0, 0, 0], 1, g => g.ball([.016, .020, .010], 7, 6)); } g.color(0x3b1420); g.tube([[-.03, .165, .150], [0, .158, .156], [.03, .165, .150]], .006, 4);
      g.color(0x17131d).set({ gloss: .4 }); g.at([0, .265, -.02], [-.1, 0, .06], 1, g => { g.spin([[.12, 0], [.125, .008], [.075, .014], [.072, .15], [0, .152]], 16, { col: (u, v) => (v > .55 && v < .75 ? 0xd9a441 : 0x1f1b28) }); }); g.color(0x2f4a7a); for (const s of [-1, 1]) g.at([s * .032, .115, .148], [0, 0, s * PI / 2], 1, g => g.spin([[.006, 0], [.022, .02], [.026, .045], [0, .04]], 8)); });
    this.legs = [0, 1].map(k => it(g => { g.color(R).set({ gloss: .4 }); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) if ((i + (s > 0 ? 1 : 0)) % 2 === k) { const z = (i - 1) * .075; g.tube([[s * .16, .15, z], [s * .27, .20, z * 1.5], [s * .32, .0, z * 1.8]], t => .018 * (1 - t * .6), 6); } }));
    this.claws = [-1, 1].map(s => it(g => { g.color(R).set({ gloss: .5 }); g.tube([[0, 0, 0], [s * .07, .05, .06], [s * .06, .10, .13]], .020, 7); g.at([s * .06, .13, .17], [-.3, 0, 0], 1, g => { g.ball([.062, .045, .075], 12, 8); g.color(L); g.at([-.022, .02, .085], [.25, .12, 0], 1, g => g.ball([.02, .02, .06], 8, 6)); g.at([.026, .012, .085], [.25, -.12, 0], 1, g => g.ball([.026, .022, .065], 8, 6)); }); })); this.put([0, 0, 0], 0);
  }
  get list() { return [this.body, ...this.legs, ...this.claws]; }
  put(p, yaw = this.yaw) { this.pos = [p[0], p[1] || 0, p[2]]; this.yaw = yaw; this.path = null; this.lift = 0; this.liftV = 0; return this; }
  jump(v = 2) { this.liftV = v; this.lift = .001; return this; }
  /** Sideways, of course. */
  go(to, speed = 1) { this.path = [to[0], to[2] ?? to[1]]; this.speed = speed; return this; }
  get there() { return !this.path; }
  pinch() { this.snapN = .5; }
  point(b, p) { return M.at(this.root, p); }
  tick(dt) {
    this.t += dt; if (this.path) { const d = [this.path[0] - this.pos[0], this.path[1] - this.pos[2]], l = Math.hypot(...d), s = Math.min(l, this.speed * dt); if (l < .01) this.path = null; else { this.pos[0] += d[0] / l * s; this.pos[2] += d[1] / l * s; } } if (this.lift > 0) { this.liftV -= 9.8 * dt; this.lift = Math.max(0, this.lift + this.liftV * dt); } this.snapN = Math.max(0, this.snapN - dt);
    const mv = this.path ? 1 : 0, t = this.t, y = this.pos[1] + this.lift, R = M.trs([this.pos[0], y + .008 * Math.sin(t * 3) + mv * .012 * Math.abs(Math.sin(t * 16)), this.pos[2]], [this.spin[0], this.yaw + this.spin[1], this.spin[2] + mv * .06 * Math.sin(t * 16)], this.scale); this.root = R; this.body.bones.set(R); this.legs.forEach((l, i) => l.bones.set(M.mul(R, M.trs([mv * .02 * Math.sin(t * 16 + i * PI), mv * .015 * Math.max(0, Math.sin(t * 16 + i * PI)), 0], [0, 0, mv * .10 * Math.sin(t * 16 + i * PI)])))); this.claws.forEach((c, i) => { const s = i ? 1 : -1; c.bones.set(M.mul(R, M.trs([s * .16, .17 + .012 * Math.sin(t * 2.2 + i * 2), .08], [-.25 * this.claw - .12 * Math.sin(t * 2 + i) - (this.snapN > 0 ? .5 * Math.sin(this.snapN * 25) : 0), s * -.1, s * (.15 + .5 * this.claw)]))); });
  }
}
void V; void tone;
