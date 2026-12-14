// tools/casino/cinema/scenes/kick.js: security walks you out (escort), the toss onto the curb,
// and the curb (hold). Each has an Evil twin: demons for guards, the street lit like a furnace.
import { cam, loopCam, person, glow, beam, dust, fadeIO, tex, bubbleTex, wordTex, pop,
  ease, emit, lerp, clamp, smooth, svgTex, rr } from './common.js';
import { slot, bat } from '../../../../js/casino/cineArt.js';
import { evilLife, evilInit } from './evil.js';

const DEMON = [1, .42, .36];
async function kickInit(S) {
  tex(S, 'horns', 120, 60, g => { g.fillStyle = '#efe7dc'; g.strokeStyle = '#1a0202'; g.lineWidth = 4;
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(60 + s * 22, 56); g.quadraticCurveTo(60 + s * 54, 40, 60 + s * 50, 4); g.quadraticCurveTo(60 + s * 40, 34, 60 + s * 8, 50); g.closePath(); g.fill(); g.stroke(); } });
  tex(S, 'hat', 100, 60, g => { g.fillStyle = '#1f2937'; g.beginPath(); g.ellipse(50, 48, 46, 9, 0, 0, 7); g.fill(); rr(g, 22, 8, 56, 40, 10); g.fill(); g.fillStyle = '#b91c1c'; g.fillRect(22, 32, 56, 8); });
  tex(S, 'pigeon', 90, 70, g => { g.fillStyle = '#9ca3af'; g.beginPath(); g.ellipse(40, 42, 26, 17, -.1, 0, 7); g.fill(); g.fillStyle = '#6b7280'; g.beginPath(); g.arc(64, 26, 12, 0, 7); g.fill();
    g.fillStyle = '#4b5563'; g.beginPath(); g.ellipse(32, 40, 16, 9, -.3, 0, 7); g.fill(); g.fillStyle = '#f59e0b'; g.beginPath(); g.moveTo(75, 24); g.lineTo(86, 27); g.lineTo(75, 30); g.fill();
    g.fillStyle = '#111'; g.beginPath(); g.arc(67, 23, 2.4, 0, 7); g.fill(); g.strokeStyle = '#f59e0b'; g.lineWidth = 3; g.beginPath(); g.moveTo(36, 58); g.lineTo(34, 68); g.moveTo(46, 58); g.lineTo(46, 68); g.stroke();
    g.fillStyle = '#34d399'; g.globalAlpha = .5; g.beginPath(); g.arc(58, 36, 6, 0, 7); g.fill(); });
  tex(S, 'cloud', 200, 90, g => { g.fillStyle = '#1f2937'; for (const [x, y, r] of [[60, 52, 34], [100, 40, 42], [146, 54, 32], [100, 62, 34]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    g.fillStyle = '#374151'; g.beginPath(); g.arc(90, 30, 22, 0, 7); g.fill(); });
}
const rainAt = (t, o = {}) => [
  emit(t, { kind: 'rain', rate: o.rate || 150, loop: 4, life: .7, box: [-260, -260, 860, 10], v: [-70, 980], size: [16, 26], aspect: .12, align: true, colors: ['#bfdbfe'], alpha: o.alpha ?? .38, fade: [.05, .1], z: o.z || 900, zJitter: .7, seed: 121 }),
  emit(t, { kind: 'dot', rate: 60, loop: 4, life: .18, box: o.ground || [-120, 420, 600, 90], dir: -Math.PI / 2, spread: 2, speed: [20, 50], g: 300, size: [1.2, 2.2], colors: ['#dbeafe'], fade: [0, .5], alpha: .6, z: o.gz || 700, zJitter: .3, seed: 123 }),
];

// ---------- the escort ----------
const escort = evil => ({
  id: evil ? 'escort-evil' : 'escort', dur: 3.8, plate: evil ? 'evil-lobby' : 'floor', zRange: [3600, 520], images: ['guard', 'guest'],
  async init(S) { await kickInit(S); if (evil) await evilInit(S); bubbleTex(S, 'icanwalk', 'I can walk!', { tail: 'c' }); if (!evil) await svgTex(S, 'sleeper', slot(0, 0, { s: 1.2, k: .3, sleeper: true }), [-32, -96, 64, 98], 8); },
  camera: cam([[0, [230, 330, 520, 0, 0, 20]], [3.8, [140, 340, 500, 60, 0, -20]]], { shake: .6, e: ease.inOut }),
  lens: (t, S) => ({ focus: S.zAt(180, 480), dof: 12 }),
  grade: t => ({ bloom: .8, thresh: .82, lift: [.02, 0, .04], gain: evil ? [1.08, .92, .88] : [1.02, .96, 1.04], sat: 1.14, contrast: 1.1, vig: .6, fade: fadeIO(t, 3.8, .25, .2) }),
  layers(t, S) {
    const out = evil ? evilLife(t, S, { dim: .9 }) : [];
    if (!evil) {
      for (const [x, y, r] of [[180, -110, 90], [70, 60, 40], [290, 60, 40]]) out.push(glow(x, y, r, [1, .7, .4], .5, { emit: 1.5, z: S.zAt(x, y) }));
      out.push({ img: 'sleeper', x: 0, y: 470, h: 130, w: 85, tint: [1, .9, .95], rim: [1, .5, .8, 1], rimDir: [1, -.5] });
    }
    // two big men march the guest off the floor, his feet paddling the air
    const gx = lerp(300, 110, ease.inOut(clamp(t / 3.8))), step = t * 2.2 * Math.PI;
    const tint = evil ? DEMON : [1, .92, .95], rim = evil ? [1, .35, .1, 2] : [1, .5, .8, 1.5];
    for (const [dx, ph] of [[-50, 0], [50, Math.PI]]) {
      out.push(person(S, 'guard', gx + dx, 482, 182, { t, walk: 2.2, ph, tint, rim, rimDir: [0, -1] }));
      if (evil) out.push({ img: 'horns', x: gx + dx, y: 482 - 170 - Math.abs(Math.sin(step + ph)) * 4, z: S.zAt(gx + dx, 482) - 2, h: 22, tint: [1, .92, .85], rim: [1, .4, .1, 1.5], rimDir: [0, -1] });
      if (evil) for (const ex of [-6, 6]) out.push(glow(gx + dx + ex, 482 - 156, 4, [1, .15, .05], .9, { emit: 4, z: S.zAt(gx + dx, 482) - 3 }));
    }
    const kick = Math.sin(t * 13);
    // carried like a plank between them, head first, kicking
    out.push(person(S, 'guest', gx, 372 + Math.abs(Math.sin(step)) * 3, 126, { t, z: S.zAt(gx, 482) - 3, tint: evil ? [1, .8, .75] : [1, .95, .95], rim, rimDir: [0, -1], bend: kick * 10, rot: -1.42 + Math.sin(t * 5) * .06, shadow: false }).map(o => o.img === 'guest' ? { ...o, anchor: [.5, .5] } : o));
    const b = pop(t, .6, 3.2, .3);
    if (b > 0) out.push({ img: 'icanwalk', x: gx - 30, y: 300, z: S.zAt(gx, 482) - 4, h: 24 * b, emit: 1 });
    return out;
  },
});

// ---------- the toss ----------
const FURNACE = t => [1.25, .62, .55, 1];
const toss = evil => ({
  id: evil ? 'toss-evil' : 'toss', dur: 3.8, plate: 'curb', zRange: [4200, 480], images: ['guest'],
  async init(S) { await kickInit(S); wordTex(S, 'oof', 'OOF.', { fill: '#fde047', stroke: '#111' }); },
  camera: cam([[0, [290, 300, 540, 0, 0, 20]], [1.1, [210, 320, 520, 30, 0, 0]], [3.8, [190, 330, 470, 80, 0, -15]]], { shake: .7, e: ease.inOut, kick: [[1.28, 4]] }),
  lens: (t, S) => ({ focus: S.zAt(lerp(360, 150, clamp(t / 1.3)), 430), dof: 10 }),
  plateTint: evil ? FURNACE : undefined,
  grade: t => ({ bloom: .9, thresh: .8, lift: [.02, .01, .05], gain: evil ? [1.1, .9, .85] : [.96, .98, 1.08], sat: 1.12, contrast: 1.1, vig: .6, fade: fadeIO(t, 3.8, .25, .2) }),
  layers(t, S) {
    const out = [...rainAt(t)];
    if (evil) out.push(emit(t, { kind: 'ember', rate: 16, loop: 4, life: 2.4, box: [-200, 300, 760, 200], v: [0, -40], spread: .6, speed: [10, 30], size: [2, 4], colors: ['#f97316', '#ef4444', '#fde68a'], fade: [.2, .4], additive: true, emit: 2.5, seed: 125, z: 900, zJitter: .5 }));
    // the door bangs open: a slab of warm light on the wet sidewalk
    const dOpen = smooth(t / .25) * (1 - smooth((t - 1.6) / .4));
    out.push(glow(392, 250, 80, evil ? [1, .3, .1] : [1, .8, .5], .7 * dOpen, { emit: 2, z: S.zAt(392, 330) - 10 }));
    out.push(beam(392, 240, 300, 120, .9, evil ? [1, .35, .1] : [1, .85, .55], .22 * dOpen, { z: S.zAt(392, 330) - 20, soft: .9 }));
    // the guest sails out of the door and lands on the sidewalk
    const k = clamp(t / 1.28), land = 1.28;
    let gx, gy, rot, sq = 1;
    if (t < land) { gx = lerp(392, 170, k); gy = lerp(330, 420, k) - Math.sin(k * Math.PI) * 120; rot = -k * 4.4; }
    else { const a = t - land; gx = 170 - Math.min(a, .3) * 40; gy = 420; rot = -Math.PI / 2 + Math.exp(-a * 7) * Math.sin(a * 30) * .1; sq = 1 - Math.exp(-a * 9) * .25; }
    out.push(person(S, 'guest', gx, gy, 124, { t, z: S.zAt(gx, Math.max(gy, 430)), tint: evil ? [1, .8, .7] : [.92, .95, 1.05], rim: evil ? [1, .4, .1, 2] : [1, .4, .8, 1.6], rimDir: [0, -1], rot, sy: sq, shadow: t > land - .2 }).map(o => o.img === 'guest' && t >= land ? { ...o, anchor: [.5, .2], y: gy - 18 } : o));
    out.push(emit(t, { kind: 'smoke', rate: 120, start: land, end: land + .1, life: 1, box: [110, 410, 100, 10], dir: -Math.PI / 2, spread: 2.6, speed: [30, 90], drag: 3, size: [12, 26], grow: 1.6, colors: ['#b8bccb'], alpha: .5, fade: [0, .7], seed: 127, z: S.zAt(160, 420) - 4 }));
    out.push(emit(t, { kind: 'dot', rate: 300, start: land, end: land + .08, life: .7, box: [120, 414, 80, 6], dir: -Math.PI / 2, spread: 2.2, speed: [80, 200], g: 600, size: [1.6, 3], colors: ['#dbeafe'], fade: [0, .4], z: S.zAt(160, 420) - 5, seed: 129 }));
    // his hat keeps going
    const hk = clamp((t - .3) / 1.6);
    if (t > .3) out.push({ img: 'hat', x: lerp(380, 60, ease.out(hk)), y: lerp(300, 424, hk) - Math.sin(hk * Math.PI) * 80, z: S.zAt(60, 424) - 2, h: 16, rot: hk * 9, tint: [1, 1, 1], rim: [1, .5, .8, 1], anchor: [.5, .5] });
    // a pigeon, deeply unimpressed, hops out of the way
    const pk = clamp((t - 1.3) / .5), pj = Math.sin(pk * Math.PI) * 30;
    out.push({ img: 'pigeon', x: lerp(104, 64, pk), y: 430 - pj, z: S.zAt(80, 430), h: 20, flip: pk > 0, tint: evil ? [1, .8, .7] : [1, 1, 1], rim: [1, .5, .8, 1], rimDir: [0, -1] });
    const o = pop(t, 1.3, 3.0, .2);
    if (o > 0) out.push({ img: 'oof', x: 176, y: 360, z: S.zAt(160, 420) - 20, h: 50 * o, rot: -.1, emit: 1.3 });
    return out;
  },
});

// ---------- the curb (hold, loops) ----------
const curb = evil => ({
  id: evil ? 'curb-evil' : 'curb', dur: 4, loop: true, poster: 1.4, plate: 'curb', zRange: [4200, 480], images: ['guest'],
  init: kickInit,
  camera: loopCam([176, 340, 380, 40], 4, [4, 2, 8], 10),
  lens: (t, S) => ({ focus: S.zAt(150, 420), dof: 12 }),
  plateTint: evil ? FURNACE : undefined,
  grade: () => ({ bloom: .85, thresh: .8, lift: [.02, .01, .05], gain: evil ? [1.1, .9, .85] : [.95, .97, 1.08], sat: 1.1, contrast: 1.1, vig: .65 }),
  layers(t, S) {
    const a = t / 4 * Math.PI * 2;
    const out = [...rainAt(t, { rate: 120 })];
    if (evil) out.push(emit(t, { kind: 'ember', rate: 12, loop: 4, life: 2.4, box: [-200, 300, 760, 200], v: [0, -40], spread: .6, speed: [10, 30], size: [2, 4], colors: ['#f97316', '#ef4444', '#fde68a'], fade: [.2, .4], additive: true, emit: 2.5, seed: 131, z: 900, zJitter: .5 }));
    // sitting on the curb, head down, his own little rain cloud
    const gz = S.zAt(150, 420);
    out.push(person(S, 'guest', 150, 424, 112, { t: t * Math.PI / 2.1, z: gz, tint: evil ? [.95, .75, .7] : [.85, .88, 1], rim: evil ? [1, .4, .1, 1.4] : [1, .4, .8, 1.2], rimDir: [1, -.6], sy: .82, lean: -8, rot: .04 }));
    out.push({ img: 'cloud', x: 150 + Math.sin(a) * 3, y: 318 + Math.sin(a * 2) * 2, z: gz - 6, h: 34, tint: evil ? [.6, .3, .3] : [.8, .8, .9], rim: [1, .4, .8, .8], rimDir: [0, -1] });
    out.push(emit(t, { kind: 'rain', rate: 40, loop: 4, life: .4, box: [128, 312, 44, 4], v: [0, 420], size: [8, 12], aspect: .14, align: true, colors: ['#93c5fd'], alpha: .7, fade: [0, .1], z: gz - 5, seed: 133 }));
    // the upturned hat with one sad coin, and the pigeon pecking
    out.push({ img: 'hat', x: 200, y: 424, z: S.zAt(200, 424), h: 14, rot: Math.PI, anchor: [.5, 1], tint: [1, 1, 1], rim: [1, .5, .8, .8] });
    out.push(glow(200, 418, 4 + 3 * Math.max(0, Math.sin(a * 2)), [1, .85, .3], .9, { emit: 4, z: S.zAt(200, 424) - 2 }));
    const peck = Math.max(0, Math.sin(a * 3)) ** 4;
    out.push({ img: 'pigeon', x: 248, y: 428, z: S.zAt(248, 428), h: 20, flip: true, rot: -peck * .45, tint: evil ? [1, .8, .7] : [1, 1, 1], rim: [1, .5, .8, 1], rimDir: [0, -1] });
    out.push(glow(392, 250, 60, evil ? [1, .3, .1] : [1, .8, .5], .35 + .05 * Math.sin(a), { emit: 1.6, z: S.zAt(392, 330) - 10 }));
    return out;
  },
});

export const SCENES = {
  escort: escort(false), 'escort-evil': escort(true),
  toss: toss(false), 'toss-evil': toss(true),
  curb: curb(false), 'curb-evil': curb(true),
};
