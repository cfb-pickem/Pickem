// tools/casino/cinema/scenes/heist.js: the robbery (undercover, the vault, the shootout with
// Picky, the helicopter getaway, busted, jail). Blocking follows the old SVG scenes.
import { cam, loopCam, person, pickyAt, glow, beam, dust, fadeIO, tex, flashAt, wordTex, bubbleTex, pop,
  track, ease, emit, lerp, clamp, smooth, svgTex, blinkAt, talkAt, rr, Z0 } from './common.js';
import { cardTex } from '../picky.js';
import { pickyHand } from './vegas.js';
import { slot, donut, moneyBag, cellmate } from '../../../../js/casino/cineArt.js';

const FLOOR = [1, .9, .95];

// ---------- shared props ----------
async function floorProps(S) {
  await svgTex(S, 'sleeper', slot(0, 0, { s: 1.2, k: .2, sleeper: true }), [-32, -96, 64, 98], 8);
  await svgTex(S, 'donut', donut(0, 0), [-8, -8, 16, 16], 12);
  tex(S, 'tray', 200, 150, g => {
    for (const [x, d] of [[70, 0], [120, 1]]) { g.fillStyle = 'rgba(253,230,138,.9)'; g.strokeStyle = '#fff'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x - 14, 8); g.lineTo(x + 14, 8); g.lineTo(x + 8, 70); g.quadraticCurveTo(x, 80, x - 8, 70); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(x, 78); g.lineTo(x, 112); g.stroke(); }
    const gr = g.createLinearGradient(0, 108, 0, 132); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#8b93a3');
    g.fillStyle = gr; g.beginPath(); g.ellipse(100, 118, 94, 16, 0, 0, 7); g.fill();
  });
}
// The guard munches: the donut rides from his hands to his mouth.
function guardWithDonut(S, out, t, gx, gy, gh, { tint = FLOOR, rim = [1, .4, .7, 1.4], munch = true } = {}) {
  out.push(person(S, 'guard', gx, gy, gh, { t, tint, rim, rimDir: [-1, -.4] }));
  const z = S.zAt(gx, gy) - 2, k = munch ? (Math.sin(t * 2.6) * .5 + .5) : 0;
  const dx = gx - gh * .08 + k * gh * .04, dy = gy - gh * (.52 + k * .26);
  out.push({ img: 'donut', tex: S.tex.get('donut'), x: dx, y: dy, z, h: gh * .12, tint: [1, .95, .9], rim: [1, .8, .6, .8], rot: Math.sin(t * 3) * .2 });
  out.push(emit(t, { kind: 'dot', rate: 5, loop: 4, life: .9, box: [gx - gh * .05, gy - gh * .78, gh * .06, 3], v: [0, 20], g: 220, size: [1.4, 2.4], colors: ['#d97706', '#f472b6'], fade: [0, .2], z: z - 1, seed: 7 }));
}
// A craps table seen from the side: felt, a gold rail, the wood skirt.
function crapsTex(S) {
  tex(S, 'craps', 360, 180, (g, w, h) => {
    const wd = g.createLinearGradient(0, 70, 0, h); wd.addColorStop(0, '#6b4423'); wd.addColorStop(1, '#2a160a');
    g.fillStyle = wd; rr(g, 6, 60, w - 12, h - 66, 10); g.fill();
    const fl = g.createLinearGradient(0, 0, 0, 70); fl.addColorStop(0, '#0f7a52'); fl.addColorStop(1, '#064e3b');
    g.fillStyle = fl; rr(g, 4, 18, w - 8, 56, 26); g.fill();
    const gd = g.createLinearGradient(0, 8, 0, 36); gd.addColorStop(0, '#fff2b8'); gd.addColorStop(.5, '#d4a017'); gd.addColorStop(1, '#7a5a10');
    g.strokeStyle = gd; g.lineWidth = 12; rr(g, 8, 16, w - 16, 54, 26); g.stroke();
    g.fillStyle = 'rgba(253,230,138,.6)'; g.font = "600 20px Georgia, serif"; g.fillText('PASS LINE', 60, 56);
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2; for (let x = 40; x < w; x += 46) { g.beginPath(); g.moveTo(x, 84); g.lineTo(x, h - 12); g.stroke(); }
  });
}

// ---------- 1. undercover ----------
const undercover = {
  id: 'undercover', dur: 5.0, plate: 'floor', zRange: [3600, 520], images: ['waiter', 'guard'],
  async init(S) { await floorProps(S); wordTex(S, 'huh', '?', { font: "400 160px Bangers, Impact, sans-serif", fill: '#fff7d6' }); },
  camera: cam([[0, [110, 330, 560, 0, 0, -30]], [5, [230, 340, 520, 90, 0, 30]]], { shake: .4, e: ease.inOut }),
  lens: (t, S) => ({ focus: S.zAt(lerp(80, 200, t / 5), 444), dof: 10 }),
  grade: t => ({ bloom: .8, thresh: .82, lift: [.02, 0, .04], gain: [1.02, .96, 1.04], sat: 1.14, contrast: 1.1, vig: .6, fade: fadeIO(t, 5, .3, .2) }),
  layers(t, S) {
    const out = [];
    for (const [x, y, r] of [[180, -110, 90], [70, 60, 40], [290, 60, 40], [180, 150, 30]]) out.push(glow(x, y, r, [1, .7, .4], .5, { emit: 1.5, z: S.zAt(x, y) }));
    out.push(dust(t, [-80, 40, 520, 420], 40, { seed: 81, alpha: .25, z: 1300, colors: ['#ffd1e8'] }));
    out.push(emit(t, { kind: 'glint', rate: 16, loop: 4, life: 1, box: [-160, 120, 680, 260], size: [3, 7], colors: ['#fde68a', '#f472b6', '#ffffff'], fade: [.3, .3], additive: true, emit: 2.2, z: 1800, zJitter: .5, seed: 83 }));
    // the sleeper on a slot, snoring
    out.push({ img: 'sleeper', tex: S.tex.get('sleeper'), x: 30, y: 470, h: 130, w: 85, tint: FLOOR, rim: [1, .5, .8, 1], rimDir: [1, -.5] });
    out.push(emit(t, { kind: 'dot', rate: 1.2, loop: 4, life: 2.4, box: [36, 378, 4, 4], v: [10, -22], size: [3, 5], colors: ['#e0f2fe'], fade: [.2, .5], alpha: .7, z: S.zAt(30, 470) - 3, seed: 85 }));
    // the guard, eating, until the waiter catches his eye
    const notice = smooth((t - 2.9) / .3);
    guardWithDonut(S, out, t, 262, 474, 172, { munch: t < 2.9 });
    const hs = pop(t, 3.0, 4.6);
    if (hs > 0) out.push({ img: 'huh', tex: S.tex.get('huh'), x: 286, y: 474 - 184, z: S.zAt(262, 474) - 4, h: 54 * hs, rot: Math.sin(t * 9) * .08, emit: 1.3 });
    // the waiter tiptoes past with the tray, freezes, then strolls on
    const wk = t < 2.9 ? t / 2.9 * .62 : t < 3.9 ? .62 : .62 + (t - 3.9) / 1.1 * .3;
    const wx = lerp(60, 200, ease.sine(clamp(wk))), wy = lerp(446, 456, wk), moving = t < 2.9 || t > 3.9;
    const tip = moving ? Math.abs(Math.sin(t * 7)) * 6 : 0;
    out.push(person(S, 'waiter', wx, wy - tip, 168, { t, walk: moving ? 2.2 : 0, tint: FLOOR, rim: [1, .55, .8, 1.6], rimDir: [1, -.5], lean: moving ? 6 : -3 * notice, shadowW: .45 }));
    out.push({ img: 'tray', tex: S.tex.get('tray'), x: wx + 26, y: wy - tip - 106 + Math.sin(t * 7) * 1.5, z: S.zAt(wx, wy) - 3, h: 30, tint: [1, .97, .92], rim: [1, .8, .6, 1], rimDir: [0, -1], rot: Math.sin(t * 5) * .04 });
    out.push(emit(t, { kind: 'dot', rate: 5, loop: 4, life: 1, box: [wx + 20, wy - tip - 130, 14, 4], v: [0, -14], size: [1, 1.6], colors: ['#ffffff'], fade: [.1, .3], additive: true, emit: 1.6, z: S.zAt(wx, wy) - 4, seed: 87 }));
    return out;
  },
};

// ---------- 2. the vault ----------
const laserAt = (x0, y0, x1, y1) => ({ len: Math.hypot(x1 - x0, y1 - y0), rot: Math.atan2(-(x1 - x0), y1 - y0) });
const vault = {
  id: 'vault', dur: 5.2, plate: 'vault', zRange: [2600, 480], images: ['vault-door', 'gold', 'waiter'],
  async init(S) {
    await svgTex(S, 'bag', moneyBag(0, 0, 1), [-18, -36, 36, 38], 10);
    wordTex(S, 'click', 'click.', { font: "700 90px Oswald, sans-serif", fill: '#fde047', stroke: '#1a1204', sw: 8 });
    tex(S, 'stetho', 220, 120, g => { g.strokeStyle = '#9ca3af'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(10, 30); g.quadraticCurveTo(110, -30, 190, 70); g.stroke();
      g.fillStyle = '#d1d5db'; g.strokeStyle = '#4b5563'; g.lineWidth = 4; g.beginPath(); g.arc(194, 80, 16, 0, 7); g.fill(); g.stroke(); });
  },
  camera: cam([[0, [180, 300, 560, 0, 0, -10]], [2.2, [170, 290, 470, 30, 0, 0]], [5.2, [180, 270, 430, 150, 0, 10]]], { shake: .4, e: ease.inOut, kick: [[2.3, 3]] }),
  lens: (t, S) => ({ focus: lerp(S.zAt(180, 400), 1500, smooth((t - 2.8) / 1.4)), dof: 8 }),
  grade: t => ({ bloom: .8 + smooth((t - 2.6) / 1) * .5, thresh: .8, lift: [.02, .0, .04], gain: [1.04, .98, .94], sat: 1.14, contrast: 1.1, vig: .6,
    flash: [1, .9, .6, flashAt(t, [2.7], .5, [1, 1, 1], .35)[3]], fade: fadeIO(t, 5.2, .3, .2) }),
  layers(t, S) {
    const out = [];
    const open = ease.inOut(clamp((t - 2.6) / 1.2));
    const inner = S.zAt(180, 260);
    // the treasure behind the door: warm light that blooms as the door swings
    out.push(glow(180, 230, 110, [1, .8, .35], .3 + open * .4, { emit: 1.6, z: inner + 40 }));
    for (const [a, k] of [[-.35, 0], [0, 1], [.35, 2], [-.15, 3], [.2, 4]]) out.push(beam(180, 150, 520, 46, a + Math.sin(t * .7 + k) * .04, [1, .85, .45], open * .22, { z: inner - 20, soft: .9 }));
    out.push(emit(t, { kind: 'glint', rate: 26, start: 2.6, life: 1.2, box: [80, 120, 200, 260], size: [4, 10], colors: ['#ffffff', '#fde68a'], fade: [.3, .4], additive: true, emit: 3, z: inner - 30, seed: 91 }));
    out.push(dust(t, [40, 100, 280, 360], 50, { seed: 93, alpha: .3 + open * .3, colors: ['#ffe6b0'], z: 900 }));
    // the door: the wheel spins it, the lock clicks, it swings off its hinge
    const spin = track([[0, 0], [.8, .9], [1.4, .55], [2.1, 1.6], [2.3, 1.5]], t, ease.inOut);
    const sx = 1 - open * .86, dz = S.zAt(180, 150) - 40, dk = dz / Z0;
    out.push({ img: 'vault-door', x: 180 - 140 * (1 - sx) - open * 30, y: 250, anchor: [.5, .5], z: dz, h: 290, sx, rot: spin, tint: [.95, .9, 1], rim: [1, .8, .4, 1.2 + open * 2], rimDir: [1, -.3] });
    out.push(glow(180 + 140 * sx - open * 30, 260, 30 + open * 40, [1, .85, .5], open * (1 - open) * 1.4, { z: dz - 2, emit: 2 }));
    // lasers sweep the room until the waiter cuts the power at 1.8 s (they flicker out)
    const on = t < 1.8 ? 1 : (t < 2.1 ? ((t * 30 | 0) % 2) : 0);
    if (on) for (let i = 0; i < 6; i++) {
      const y0 = 150 + i * 55 + Math.sin(t * 1.3 + i) * 30, y1 = 430 - i * 55 + Math.cos(t * 1.1 + i) * 30;
      const L = laserAt(-160, y0, 540, y1);
      out.push(beam(-160, y0, L.len, 2.2, L.rot, [1, .1, .08], .9, { z: dz - 30, soft: .2 }));
      out.push(beam(-160, y0, L.len, 12, L.rot, [1, .1, .08], .18, { z: dz - 31, soft: .9 }));
    }
    // the gold and the bags in the foreground
    for (const [img, x, y, h] of [['gold', 120, 478, 72], ['gold', 252, 482, 60]]) out.push({ img, x, y, h, z: S.zAt(x, y) - 30, tint: [1, .95, .85], rim: [1, .9, .5, 1.2], rimDir: [0, -1] });
    for (const [x, y, s] of [[58, 482, 1.3], [312, 484, 1.1], [190, 494, .95]]) out.push({ img: 'bag', tex: S.tex.get('bag'), x, y, h: 38 * s, z: S.zAt(x, y) - 40, tint: [1, .95, .9], rim: [1, .85, .5, 1], rimDir: [0, -1] });
    // the waiter at the dial with a stethoscope, leaning in to listen
    const lean = t < 2.3 ? Math.sin(t * 2.2) * 3 : -6 * smooth((t - 2.3) / .3);
    const wz = S.zAt(40, 500) - 50;
    out.push(person(S, 'waiter', 62, 500, 210, { t, z: wz, tint: [1, .92, .85], rim: [1, .85, .5, 2], rimDir: [1, -.3], lean, shadowW: .4 }));
    out.push({ img: 'stetho', tex: S.tex.get('stetho'), x: 112, y: 330, z: wz - 2, h: 48, w: 88, tint: [1, 1, 1], rim: [1, .8, .5, 1], rot: -.1 });
    const cl = pop(t, 2.25, 3.6, .25);
    if (cl > 0) out.push({ img: 'click', tex: S.tex.get('click'), x: 250, y: 170, z: dz - 40, h: 44 * cl, emit: 1.4 });
    return out;
  },
};

// ---------- 3. the shootout ----------
const PICKY_S = .95;
const shotTimes = [1.7, 2.15, 2.6, 3.3, 3.75, 4.2];
const shootout = {
  id: 'shootout', dur: 5.8, plate: 'floor', zRange: [3600, 520], images: ['waiter'],
  async init(S) {
    crapsTex(S);
    wordTex(S, 'pew', 'PEW!', { fill: '#fde047', stroke: '#7c2d12' });
    wordTex(S, 'pew2', 'PEW PEW!', { fill: '#fb923c', stroke: '#431407' });
    tex(S, 'dart', 120, 30, g => { g.fillStyle = '#f97316'; rr(g, 4, 7, 84, 16, 8); g.fill(); g.fillStyle = '#22c55e'; rr(g, 80, 3, 36, 24, 12); g.fill(); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(10, 9, 60, 3); });
    tex(S, 'dice', 120, 60, g => { for (const [x, n] of [[8, 3], [64, 5]]) { g.fillStyle = '#fff'; rr(g, x, 6, 48, 48, 8); g.fill(); g.fillStyle = '#111';
      const P = { 3: [[14, 14], [24, 24], [34, 34]], 5: [[12, 12], [36, 12], [24, 24], [12, 36], [36, 36]] }[n]; for (const [a, b] of P) { g.beginPath(); g.arc(x + a, 6 + b, 4.5, 0, 7); g.fill(); } } });
  },
  camera: cam([[0, [200, 340, 430, 0, 0, 20]], [1.4, [210, 350, 420, 20, 0, 10]], [5.8, [196, 360, 470, 80, 0, -20]]], { shake: .9, e: ease.inOut, kick: shotTimes.map(s => [s, 2.2]) }),
  lens: (t, S) => ({ focus: S.zAt(200, 470) - 30, dof: 12 }),
  grade: t => ({ bloom: .9, thresh: .8, lift: [.02, 0, .04], gain: [1.03, .96, 1.02], sat: 1.15, contrast: 1.12, vig: .6, flash: flashAt(t, shotTimes, .08, [1, .9, .6], .16), fade: fadeIO(t, 5.8, .3, .2) }),
  layers(t, S) {
    const out = [];
    for (const [x, y, r] of [[180, -110, 90], [70, 60, 40], [290, 60, 40]]) out.push(glow(x, y, r, [1, .7, .4], .5, { emit: 1.5, z: S.zAt(x, y) }));
    const tz = S.zAt(180, 490) - 60;
    // the guest pops up from behind the left table, then ducks when the darts fly
    const peek = t < 1.5 ? smooth((t - .3) / .4) : t < 2.9 ? 0.15 : smooth((t - 3) / .3) * (t < 3.25 ? 1 : .15);
    out.push(person(S, 'waiter', 104, 630 - peek * 110, 176, { t, z: tz + 8, tint: [1, .9, .9], rim: [1, .55, .8, 1.6], rimDir: [1, -.5], shadow: false, lean: Math.sin(t * 12) * 2 }));
    out.push({ img: 'craps', tex: S.tex.get('craps'), x: 110, y: 540, z: tz, h: 92, w: 184, tint: [.95, .9, .92], rim: [1, .7, .5, .8], rimDir: [0, -1] });
    out.push({ img: 'dice', tex: S.tex.get('dice'), x: 150 + Math.sin(t * 9) * 2, y: 466, z: tz - 2, h: 10, rot: t * 2.5, tint: [1, 1, 1] });
    // Picky dives in from the right, lands behind his table, and opens fire with the foam blaster
    const dive = clamp((t - .4) / .9), landed = t > 1.3;
    const px = lerp(380, 276, ease.out(dive)), arc = Math.sin(dive * Math.PI) * 70;
    const kick = shotTimes.reduce((a, s) => { const k = t - s; return k >= 0 && k < .15 ? Math.max(a, 1 - k / .15) : a; }, 0);
    const ang = .12 + Math.sin(t * 3) * .05, py = 486 - arc + (landed ? Math.sin(t * 5) * 1.5 : 0);
    const pose = { prop: 'blaster', armL: landed ? ang + kick * .25 : -.6, reachL: 1.05, armR: landed ? -.3 : -1.4, brow: -.5, smile: .6, look: [-.8, 0],
      blink: blinkAt(t, [1.1, 4.6]), squash: landed ? 1 + Math.max(0, Math.sin((t - 1.3) * 14) * Math.exp(-(t - 1.3) * 6)) * .12 : 1 };
    out.push(pickyAt(S, 'picky-shoot', px + kick * 3, py, PICKY_S, pose, { z: tz + 6, rot: landed ? 0 : (1 - dive) * -.7, rim: [1, .7, .5, 1.4], rimDir: [-1, -.5], shadowA: landed ? .85 : .3 }));
    out.push({ img: 'craps', tex: S.tex.get('craps'), x: 286, y: 548, z: tz - 4, h: 88, w: 180, tint: [.95, .9, .92], rim: [1, .7, .5, .8], rimDir: [0, -1] });
    // muzzle flashes, darts, sparks where they hit, confetti from the bumpers
    const [hx, hy] = pickyHand(px, py, PICKY_S, -1, ang, 1.05), mx = hx - 22, my = hy - 2;
    for (const s of shotTimes) {
      const k = t - s; if (k < 0) continue;
      if (k < .1) { out.push(glow(mx, my, 26, [1, .85, .3], (1 - k / .1) * 1.6, { z: tz - 2, emit: 5 })); }
      const fly = k / .42;
      if (fly < 1) out.push({ img: 'dart', tex: S.tex.get('dart'), x: lerp(mx, 168, fly), y: lerp(my, 470 - (s * 13 % 30), fly) + Math.sin(fly * Math.PI) * -18, z: tz - 3, h: 11, w: 40, flip: true, rot: -.12 + fly * .2, anchor: [.5, .5], emit: 1.2, blur: 1 });
      else if (k < 1.6) { const b = (k - .42) / 1.18; out.push({ img: 'dart', tex: S.tex.get('dart'), x: 168 + b * 30, y: 470 - (s * 13 % 30) + b * b * 70 - Math.sin(b * Math.PI) * 30, z: tz - 3, h: 11, w: 40, rot: b * 8, anchor: [.5, .5], alpha: 1 - smooth((b - .8) / .2) }); }
    }
    out.push(emit(t, { kind: 'spark', rate: 400, start: 0, life: .4, box: b => { const s = shotTimes.find(s => b >= s && b < s + .05); return s ? [mx - 4, my - 4, 8, 8] : [-999, -999, 0, 0]; }, dir: Math.PI, spread: 1, speed: [120, 260], drag: 4, size: [2, 4], colors: ['#fde047', '#fb923c'], stretch: .04, align: true, additive: true, emit: 3, fade: [0, .6], seed: 95, z: tz - 3 }));
    out.push(emit(t, { kind: 'confetti', rate: 60, start: 1.8, end: 4.4, life: 2.4, box: [150, 440, 60, 10], dir: -Math.PI / 2, spread: 1.8, speed: [100, 200], g: 240, drag: 1.4, size: [3, 5], aspect: .55, tumble: 9, spin: 6, colors: ['#F0C75E', '#ef4444', '#22d3ee', '#a78bfa', '#4ade80'], fade: [0, .3], seed: 97, z: tz - 6 }));
    for (const [t0, key, x, y] of [[1.75, 'pew', 300, 330], [3.35, 'pew2', 250, 300]]) { const p = pop(t, t0, t0 + 1.1, .2); if (p > 0) out.push({ img: key, tex: S.tex.get(key), x, y, z: tz - 20, h: 34 * p, rot: (key === 'pew' ? .12 : -.1), emit: 1.3 }); }
    return out;
  },
};

// ---------- 4. the helicopter ----------
const heliPath = t => { const k = clamp((t - .9) / 4.7); return [lerp(196, 330, ease.in(k)), lerp(452, 150, ease.inOut(k)), lerp(0, .18, smooth(k * 2))]; };
const helicopter = {
  id: 'helicopter', dur: 5.6, plate: 'helipad', zRange: [5200, 560], images: ['heli'],
  async init(S) {
    await svgTex(S, 'bag', moneyBag(0, 0, 1), [-18, -36, 36, 38], 10);
    tex(S, 'rotor', 256, 32, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(230,232,240,0)'); gr.addColorStop(.2, 'rgba(230,232,240,.5)'); gr.addColorStop(.5, 'rgba(230,232,240,.25)'); gr.addColorStop(.8, 'rgba(230,232,240,.5)'); gr.addColorStop(1, 'rgba(230,232,240,0)');
      g.fillStyle = gr; g.beginPath(); g.ellipse(w / 2, h / 2, w / 2, h / 2 - 2, 0, 0, 7); g.fill(); });
    tex(S, 'rope', 8, 64, g => { g.fillStyle = '#c8b38a'; g.fillRect(3, 0, 2, 64); });
    bubbleTex(S, 'comeback', 'Come back here!', { tail: 'l' });
  },
  camera: t => { const [hx, hy] = heliPath(t); const c = cam([[0, [190, 380, 420, 40, 0, 0]], [5.6, [210, 300, 640, 0, 0, 30]]], { shake: .7, e: ease.inOut })(t);
    return { ...c, y: lerp(c.y, hy + 40, .35 * smooth(t / 3)), x: lerp(c.x, hx, .25 * smooth(t / 3)) }; },
  lens: () => ({ focus: 1000, dof: 6 }),
  grade: t => ({ bloom: 1, thresh: .78, lift: [.02, 0, .05], gain: [.98, .96, 1.08], sat: 1.15, contrast: 1.08, vig: .6, fade: fadeIO(t, 5.6, .3, .25) }),
  layers(t, S) {
    const out = [emit(t, { kind: 'glint', rate: 20, loop: 4, life: 4, box: [-200, -150, 760, 240], size: [2, 6], colors: ['#ffffff', '#e0e7ff', '#fde68a'], twinkle: 3, fade: [.25, .25], additive: true, emit: 2, z: 5000, seed: 101 })];
    const [hx, hy, tilt] = heliPath(t), hz = lerp(S.zAt(196, 452), 1100, smooth((t - .9) / 4.7));
    // downwash: dust rings on the pad while the heli is low
    const low = 1 - smooth((t - 1.6) / 1.6);
    out.push(emit(t, { kind: 'smoke', rate: 26, loop: 4, life: 1.6, box: [150, 446, 90, 8], dir: 0, spread: 6.28, speed: [60, 140], drag: 1.6, size: [14, 30], grow: 2, colors: ['#bdb6c9'], alpha: .32 * low, fade: [.1, .6], seed: 103, z: S.zAt(196, 452) - 4 }));
    out.push(glow(196, 440, 70, [1, .8, .35], .15, { emit: 1.5, z: S.zAt(196, 452) + 2 }));
    // money bags on ropes under the skids, swinging
    const sw = Math.sin(t * 3.4) * .25 * smooth((t - .9) / .6);
    for (const [dx, k] of [[-26, 0], [0, .6], [26, 1.2]]) {
      const a = sw + Math.sin(t * 3.4 + k) * .08, L = 34;
      const bx = hx + dx - Math.sin(a) * L, by = hy + Math.cos(a) * L * smooth((t - .9) / .5) + 4;
      out.push({ img: 'rope', tex: S.tex.get('rope'), x: hx + dx, y: hy + 4, z: hz + 1, h: L, w: 2, anchor: [.5, 1], rot: a, tint: [1, 1, 1] });
      out.push({ img: 'bag', tex: S.tex.get('bag'), x: bx, y: by + 12, z: hz + 1, h: 26, rot: a * .6, tint: [.95, .9, .95], rim: [1, .5, .9, 1], rimDir: [0, -1] });
    }
    out.push({ img: 'heli', x: hx, y: hy, z: hz, h: 120, rot: tilt, tint: [.9, .88, 1], rim: [1, .5, .9, 1.5], rimDir: [0, -1] });
    const rp = t * 37;
    out.push({ img: 'rotor', tex: S.tex.get('rotor'), x: hx - 6, y: hy - 104, z: hz - 1, h: 9, w: 190, sx: .85 + .15 * Math.sin(rp), anchor: [.5, .5], rot: tilt, emit: 1.2, alpha: .8 });
    out.push(glow(hx - 50, hy - 60, 5, [1, .15, .1], Math.pow(Math.max(0, Math.sin(t * 8)), 8) * 1.4, { z: hz - 2, emit: 5 }));
    // cash streaming from the open door, then raining on the roof
    out.push(emit(t, { kind: 'bill', rate: 26, start: 1.2, life: 2.2, box: b => { const [x, y] = heliPath(b); return [x + 10, y - 50, 8, 8]; }, dir: Math.PI * .6, spread: 1.2, speed: [40, 110], g: 70, drag: 1.2, size: [10, 14], aspect: .5, tumble: 7, spin: 5, colors: ['#86efac', '#4ade80'], fade: [0, .3], seed: 105, z: hz - 4, flutter: .6 }));
    out.push(emit(t, { kind: 'bill', rate: 22, start: 2.4, life: 3, box: [-180, -200, 720, 10], v: [10, 70], g: 30, drag: .8, size: [10, 16], aspect: .5, tumble: 6, spin: 4, colors: ['#86efac', '#4ade80', '#bbf7d0'], fade: [.1, .3], seed: 107, z: 800, zJitter: .5, flutter: .8 }));
    // Picky on the roof, shaking his fist
    const shake = Math.sin(t * 16) * .25;
    const pose = { prop: 'fist', armL: 1.1 + shake, reachL: 1, armR: -.9, brow: -.8, smile: -.3, talk: talkAt(t, .6, 2.4, 9), look: [.7, -.5], blink: blinkAt(t, [3.1]), squash: 1 + Math.abs(Math.sin(t * 8)) * .04 };
    out.push(pickyAt(S, 'picky-fist', 118, 560, .9, pose, { rim: [1, .6, .9, 1.4], rimDir: [1, -.5] }));
    const b = pop(t, .7, 3.4, .3);
    if (b > 0) out.push({ img: 'comeback', tex: S.tex.get('comeback'), x: 160, y: 396, z: S.zAt(118, 560) - 6, h: 36 * b, emit: 1 });
    return out;
  },
};

// ---------- 5. busted ----------
const busted = {
  id: 'busted', dur: 3.8, plate: 'floor', zRange: [3600, 520], images: ['waiter', 'guard'],
  async init(S) {
    await floorProps(S);
    tex(S, 'cuffs', 140, 60, g => { g.strokeStyle = '#e5e7eb'; g.lineWidth = 9; for (const x of [38, 102]) { g.beginPath(); g.arc(x, 30, 20, 0, 7); g.stroke(); } g.lineWidth = 6; g.beginPath(); g.moveTo(58, 30); g.lineTo(82, 30); g.stroke(); });
  },
  camera: cam([[0, [180, 330, 520, 0, 0, 0]], [3.8, [182, 320, 420, 60, 0, 0]]], { shake: .8, e: ease.out, kick: [[1.2, 3.5]] }),
  lens: (t, S) => ({ focus: S.zAt(182, 474), dof: 12 }),
  plateTint: t => { const r = Math.max(0, Math.sin(t * 9)), b = Math.max(0, -Math.sin(t * 9)); return [1 + r * .5, 1 - (r + b) * .25, 1 + b * .6, 1]; },
  grade: t => ({ bloom: .9, thresh: .8, lift: [.02, 0, .04], sat: 1.15, contrast: 1.12, vig: .65, flash: [Math.sin(t * 9) > 0 ? 1 : .2, .1, Math.sin(t * 9) > 0 ? .1 : 1, .14 * Math.abs(Math.sin(t * 9))], fade: fadeIO(t, 3.8, .2, .2) }),
  anchors: { quip: () => ({ x: 182, y: 268 }) },
  layers(t, S) {
    const out = [];
    const sr = Math.max(0, Math.sin(t * 9)), sb = Math.max(0, -Math.sin(t * 9));
    out.push(glow(40, 60, 130, [1, .1, .1], sr * .7, { emit: 2, z: 1800 }), glow(320, 60, 130, [.2, .4, 1], sb * .8, { emit: 2, z: 1800 }));
    out.push(beam(40, -100, 600, 160, -.5 + t * .9, [1, .15, .1], sr * .2, { z: 1600, soft: .9 }), beam(320, -100, 600, 160, .5 - t * .9, [.2, .4, 1], sb * .22, { z: 1600, soft: .9 }));
    // the guards close in from both sides
    const inK = ease.out(clamp(t / 1.1));
    guardWithDonut(S, out, t, lerp(10, 86, inK), 480, 180, { rim: [1, .3, .3, 1.6] });
    out.push(person(S, 'guard', lerp(350, 280, inK), 480, 180, { t, tint: FLOOR, rim: [.4, .5, 1, 1.6], rimDir: [1, -.4], flip: true }));
    // the waiter jumps out of his shoes, then the cuffs click on
    const jump = Math.max(0, Math.sin(clamp((t - .15) / .45) * Math.PI)) * 26;
    out.push(person(S, 'waiter', 182, 474 - jump, 178, { t, tint: FLOOR, rim: [1, .7, .7, 1.6], rimDir: [0, -1], sy: 1 + jump * .004, shadowW: .45 }));
    const c = smooth((t - 1.05) / .2);
    if (c > 0) out.push({ img: 'cuffs', tex: S.tex.get('cuffs'), x: 182, y: 474 - 80 + (1 - c) * -30, z: S.zAt(182, 474) - 4, h: 13, emit: 1.2, rim: [1, 1, 1, 1], tint: [1, 1, 1], alpha: c });
    out.push(emit(t, { kind: 'spark', rate: 500, start: 1.2, end: 1.26, life: .5, box: [176, 388, 12, 6], spread: 6.28, speed: [80, 180], drag: 4, size: [2, 3.6], colors: ['#ffffff', '#e0f2fe'], stretch: .04, align: true, additive: true, emit: 3, fade: [0, .6], seed: 109, z: S.zAt(182, 474) - 6 }));
    return out;
  },
};

// ---------- 6. jail (hold, loops) ----------
async function jailInit(S) {
  await svgTex(S, 'cellmate', cellmate(0, 0, 1), [-40, -104, 80, 106], 8);
  await svgTex(S, 'cellmate2', cellmate(0, 0, 1).replace('<g class="cv-wave">', '<g class="cv-wave" transform="rotate(-24 18 -56)">'), [-40, -104, 80, 106], 8);
  cardTex(S, 'inmate', 'INMATE', { color: '#e5e7eb', bg: '#1f2937' });
  tex(S, 'tally', 240, 120, g => { g.strokeStyle = 'rgba(229,231,235,.8)'; g.lineWidth = 4; g.lineCap = 'round';
    for (let k = 0; k < 9; k++) { const gx = (k % 4) * 58 + 8, gy = Math.floor(k / 4) * 40 + 4; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(gx + i * 10, gy); g.lineTo(gx + i * 10 + (i % 2), gy + 30); g.stroke(); }
      g.beginPath(); g.moveTo(gx - 5, gy + 24); g.lineTo(gx + 38, gy + 6); g.stroke(); } });
  tex(S, 'bars', 1024, 1024, (g, w, h) => {
    for (let i = 0; i < 12; i++) { const x = 30 + i * 86; const gr = g.createLinearGradient(x, 0, x + 20, 0); gr.addColorStop(0, '#1f2937'); gr.addColorStop(.35, '#9ca3af'); gr.addColorStop(.6, '#4b5563'); gr.addColorStop(1, '#111827');
      g.fillStyle = gr; g.fillRect(x, 0, 20, h); }
    for (const y of [70, 900]) { const gr = g.createLinearGradient(0, y, 0, y + 40); gr.addColorStop(0, '#9ca3af'); gr.addColorStop(1, '#1f2937'); g.fillStyle = gr; g.fillRect(0, y, w, 40); }
  });
}
const jail = {
  id: 'jail', dur: 4, loop: true, poster: 1.2, plate: 'jail', zRange: [2400, 480], images: ['waiter'],
  init: jailInit,
  camera: loopCam([184, 330, 470, 20], 4, [5, 2, 8], 10),
  lens: (t, S) => ({ focus: S.zAt(150, 470), dof: 16 }),
  grade: () => ({ bloom: .7, thresh: .85, lift: [.02, .02, .05], gain: [.96, .98, 1.06], sat: 1.05, contrast: 1.1, vig: .7 }),
  anchors: { name: (t, S) => ({ x: 168, y: 240, z: S.zAt(168, 240) - 6 }), bunk: (t, S) => ({ x: 224, y: 318, z: S.zAt(280, 474) - 4 }) },
  layers(t, S) {
    const out = [];
    const a = t / 4 * Math.PI * 2;
    // the window's light, sliding dust, a buzzing bulb
    out.push(glow(170, 205, 60, [1, .55, .8], .35, { emit: 1.4, z: S.zAt(170, 205) - 4 }), beam(170, 210, 420, 90, -.35, [1, .6, .85], .12, { z: S.zAt(170, 205) - 20, soft: .9 }));
    out.push(glow(180, -40, 50, [.9, .95, 1], .5 + .08 * Math.sin(a * 6), { emit: 2, z: S.zAt(180, -40) }));
    out.push(dust(t, [60, 160, 260, 320], 40, { seed: 111, alpha: .3, loop: 4, colors: ['#f5d0fe'], z: 1000 }));
    const wz = S.zAt(168, 240) - 6;
    out.push({ img: 'tally', tex: S.tex.get('tally'), x: 10, y: 300, z: wz, h: 40, w: 80, tint: [1, 1, 1], alpha: .8 });
    const ct = S.tex.get('inmate'); out.push({ img: 'inmate', tex: ct, x: 168, y: 262, z: wz, h: 40, w: 40 * ct.w / ct.h, tint: [1, 1, 1], emit: 1 });
    // the waiter, sulking; the cellmate waves and claims the top bunk
    out.push(person(S, 'waiter', 132, 478, 178, { t: t * Math.PI / 2.1, tint: [.95, .92, 1], rim: [1, .6, .9, 1.2], rimDir: [1, -.4], lean: -4 + Math.sin(a) * 2, shadowW: .45 }));
    const wave = Math.sin(a * 2) > 0;
    out.push(person(S, wave ? 'cellmate' : 'cellmate2', 280, 474, 140, { t: t * Math.PI / 2.1, tint: [1, .95, .95], rim: [1, .6, .9, 1], rimDir: [-1, -.4], shadowW: .55 }).map(o => o.img ? { ...o, tex: S.tex.get(o.img) } : o));
    // the bars, right in front of the lens (soft, out of focus)
    out.push({ img: 'bars', tex: S.tex.get('bars'), x: 184 + Math.sin(a) * 3, y: 900, z: 560, h: 1100, w: 1100, tint: [.85, .85, .95], rim: [1, .6, .9, 1], rimDir: [1, 0] });
    return out;
  },
};

export const SCENES = { undercover, vault, shootout, helicopter, busted, jail };
