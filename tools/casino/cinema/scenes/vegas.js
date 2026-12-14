// tools/casino/cinema/scenes/vegas.js: the Vegas trip (tarmac, cabin, flyover, Strip, door, lobby,
// Picky's handshake, the table). Blocking follows the old SVG scenes (js/casino/vegas.js).
import { cam, loopCam, person, pickyAt, glow, beam, bulbs, starsP, dust, fadeIO, tex,
  track, ease, noise, emit, lerp, clamp, smooth, svgTex, blinkAt, talkAt, rr, Z0 } from './common.js';
import { neonTex, cardTex, drawPicky, PICKY_BOX } from '../picky.js';
import { slot, pedestrian, impersonator } from '../../../../js/casino/cineArt.js';

export const NIGHT = [.8, .78, .98];
const WARM = [1, .95, .88];

// ---------- shared bits ----------
// An arm drawn from a shoulder to a hand (stage units), so two hands can actually meet.
export function armTo(S, key, [sx, sy], [hx, hy], z, { sleeve = '#0b0b14', cuff = '#f8fafc', skin = '#e8b98a', thick = 7, tint } = {}) {
  tex(S, key, 160, 40, g => { g.lineCap = 'round'; g.strokeStyle = sleeve; g.lineWidth = 22; g.beginPath(); g.moveTo(12, 20); g.lineTo(130, 20); g.stroke();
    g.strokeStyle = cuff; g.lineWidth = 8; g.beginPath(); g.moveTo(128, 8); g.lineTo(128, 32); g.stroke(); g.fillStyle = skin; g.beginPath(); g.arc(144, 20, 13, 0, 7); g.fill(); });
  const L = Math.hypot(hx - sx, hy - sy) + thick, a = Math.atan2(hy - sy, hx - sx);
  return { img: key, tex: S.tex.get(key), x: sx, y: sy, z, w: L, h: thick * 1.8, anchor: [0, .5], rot: a, tint };
}
// Picky's hand (stage units) for a pose, given his feet (x, y) and scale s.
export function pickyHand(x, y, s, side, ang, reach = 1) {
  const sx = side < 0 ? 14 : 106, L = 34 * reach;
  const hx = sx + side * Math.cos(ang) * L, hy = 42 - Math.sin(ang) * L;
  return [x + (hx - 60) * s, y - (118 - hy) * s];
}
export function lobbyLife(t, S, { dim = 1, fountain = true } = {}) {
  const out = [];
  out.push(emit(t, { kind: 'glint', rate: 22, loop: 4, life: 1.1, box: [-180, -140, 720, 260], size: [3, 8], colors: ['#ffffff', '#fff7d6'], fade: [.3, .5], additive: true, emit: 2.2 * dim, z: 1700, zJitter: .4, seed: 21 }));
  for (const [x, y, r] of [[180, 15, 70], [-150, -50, 60], [520, -50, 60], [52, 90, 30], [302, 90, 30]]) out.push(glow(x, y, r, [1, .86, .6], .5 * dim, { emit: 1.5, z: S.zAt(x, y) }));
  if (fountain) {
    const fz = S.zAt(190, 300);
    out.push(emit(t, { kind: 'dot', rate: 140, loop: 2, life: 1.0, box: [186, 258, 8, 4], dir: -Math.PI / 2, spread: 1.2, speed: [40, 72], g: 130, size: [1.4, 2.6], colors: ['#e0f2fe', '#ffffff'], fade: [.05, .3], alpha: .75, emit: 1.6, z: fz, seed: 23 }));
    out.push(glow(190, 280, 40, [.7, .85, 1], .3 * dim, { emit: 1, z: fz }));
  }
  out.push(dust(t, [-100, 0, 560, 380], 36, { seed: 25, alpha: .22 * dim, z: 1400 }));
  return out;
}
const confettiBurst = (t, t0, box, z, seed = 31, n = 70) => emit(t, { kind: 'confetti', rate: n / .3, start: t0, end: t0 + .3, life: 3.4, box, dir: -Math.PI / 2, spread: 1.7, speed: [120, 250], g: 230, drag: 1.3, size: [3.4, 6], aspect: .55, tumble: 9, spin: 6,
  colors: ['#F0C75E', '#ef4444', '#22d3ee', '#a78bfa', '#ffffff', '#4ade80'], fade: [.02, .25], seed, z, zJitter: .35 });

// ---------- 1. the tarmac ----------
const tarmac = {
  id: 'tarmac', dur: 4.4, plate: 'tarmac', zRange: [4200, 520], images: ['jet', 'guest'],
  async init(S) {
    tex(S, 'stairs', 200, 220, (g, w, h) => {
      g.fillStyle = '#c9ced6'; g.strokeStyle = '#59606b'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(w * .62, 4); g.lineTo(w * .98, 4); g.lineTo(w * .4, h - 4); g.lineTo(w * .02, h - 4); g.closePath(); g.fill(); g.stroke();
      for (let i = 1; i < 8; i++) { const k = i / 8; g.beginPath(); g.moveTo(lerp(w * .62, w * .02, k), lerp(4, h - 4, k)); g.lineTo(lerp(w * .98, w * .4, k), lerp(4, h - 4, k)); g.stroke(); }
      g.strokeStyle = '#e5e7eb'; g.lineWidth = 5; g.beginPath(); g.moveTo(w * .64, -2); g.lineTo(w * .04, h - 40); g.stroke();
    });
    tex(S, 'picky-air', 360, 70, g => { g.font = "italic 700 46px Georgia, serif"; g.fillStyle = '#fff7d6'; g.textBaseline = 'middle'; g.fillText('Picky Air', 6, 36); });
  },
  camera: cam([[0, [250, 352, 240, 0, 0, 30]], [4.4, [196, 318, 400, 40, 0, -30]]], { shake: .4, e: ease.inOut }),
  lens: (t, S) => ({ focus: S.zAt(220, 398), dof: 8 }),
  grade: t => ({ bloom: .75, thresh: .85, lift: [.02, .01, .05], gain: [.97, .98, 1.06], sat: 1.12, contrast: 1.1, vig: .6, fade: fadeIO(t, 4.4, .35, .01) }),
  layers(t, S) {
    const zj = S.zAt(176, 396);
    const out = [starsP(t, [-200, -150, 760, 250], 70, 4, { z: 2400 })];
    for (let i = 0; i < 16; i++) {
      const k = Math.pow(i / 15, 1.7);
      const L = [lerp(-110, 150, k), lerp(392, 126, k)], R = [lerp(470, 215, k), lerp(392, 126, k)];
      const blink = 0.6 + 0.4 * Math.sin(t * 3 + i * 0.7);
      for (const [x, y] of [L, R]) out.push(glow(x, y, lerp(6, 1.6, k), [.55, .8, 1], blink, { emit: 4 }));
    }
    out.push(emit(t, { kind: 'smoke', rate: 3, loop: 6, life: 6, box: [-220, 360, 800, 60], v: [10, 0], size: [70, 140], colors: ['#8a83c9'], alpha: .13, fade: [.4, .4], seed: 5, z: S.zAt(180, 420), zJitter: .6 }));
    out.push({ img: 'jet', x: 176, y: 396, z: zj, h: 108, tint: NIGHT, rim: [.6, .85, 1, .7], rimDir: [0, -1] });
    out.push({ img: 'picky-air', tex: S.tex.get('picky-air'), x: 196, y: 364, z: zj - 1, h: 11, w: 56, tint: [1, .97, .85], emit: 1.2 });
    out.push(glow(140, 330, 14, [1, .15, .1], Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.25)), 6) * 1.2, { z: zj - 2, emit: 4 }));
    out.push(glow(112, 372, 9, [1, 1, 1], (t * 1.4 % 1) < .06 ? 1.2 : 0, { z: zj - 2, emit: 5 }));
    out.push(glow(250, 364, 22, [1, .78, .45], .6 + .05 * Math.sin(t * 7), { z: zj - 2, emit: 2.2 }));
    out.push({ img: 'stairs', tex: S.tex.get('stairs'), x: 243, y: 400, z: zj - 6, h: 40, w: 34, tint: [.7, .7, .84], rim: [1, .8, .5, .7], rimDir: [1, -1] });
    out.push(emit(t, { kind: 'smoke', rate: 9, start: -2, life: 1.6, box: [86, 376, 8, 8], v: [-46, -6], spread: .4, speed: [4, 12], size: [10, 26], grow: 2, colors: ['#c7c9e8'], alpha: .2, fade: [.2, .6], seed: 9, z: zj + 4 }));
    // the guest: walks in, climbs the stairs, steps inside
    const walkK = clamp(t / 1.5), climbK = clamp((t - 1.5) / 1.8);
    let gx, gy;
    if (climbK <= 0) { gx = lerp(320, 234, ease.sine(walkK)); gy = 400; } else { gx = lerp(234, 252, climbK); gy = lerp(400, 364, climbK); }
    const galpha = 1 - smooth((t - 3.35) / .4);
    if (galpha > 0) out.push(person(S, 'guest', gx, gy, 44, { t, walk: t < 3.3 ? 1.9 : 0, z: zj - 8, tint: NIGHT, rim: [1, .78, .5, 1.4], rimDir: [1, -.5], alpha: galpha, flip: climbK <= 0, shadow: climbK <= 0 }));
    return out;
  },
};

// ---------- 2. the cabin ----------
const cabin = {
  id: 'cabin', dur: 5.2, plate: 'cabin', zRange: [2600, 480], images: ['guest', 'butler'],
  async init(S) {
    tex(S, 'portrait', 300, 230, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#fff7d6'); gr.addColorStop(.4, '#F0C75E'); gr.addColorStop(.6, '#a16207'); gr.addColorStop(1, '#fff2b8');
      g.fillStyle = gr; rr(g, 0, 0, w, h, 8); g.fill(); g.fillStyle = '#2a1a0c'; g.fillRect(18, 18, w - 36, h - 36);
      const bg = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 140); bg.addColorStop(0, '#5b3a1a'); bg.addColorStop(1, '#1a0f06'); g.fillStyle = bg; g.fillRect(18, 18, w - 36, h - 36);
      g.save(); g.translate(w / 2 - 128, 46); g.scale(.3, .3); drawPicky(g, { armL: -1.1, armR: -1.1, brow: .2 }); g.restore();
    });
    tex(S, 'tray', 160, 120, g => { g.fillStyle = '#d8dde6'; g.beginPath(); g.ellipse(80, 96, 74, 14, 0, 0, 7); g.fill();
      const gr = g.createLinearGradient(0, 30, 0, 96); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#9aa3b2'); g.fillStyle = gr;
      g.beginPath(); g.moveTo(16, 92); g.quadraticCurveTo(20, 30, 80, 28); g.quadraticCurveTo(140, 30, 144, 92); g.closePath(); g.fill(); g.fillStyle = '#e5e7eb'; g.beginPath(); g.arc(80, 24, 8, 0, 7); g.fill(); });
    tex(S, 'flute', 40, 120, g => { g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.fillStyle = 'rgba(253,230,138,.85)'; g.beginPath(); g.moveTo(8, 6); g.lineTo(32, 6); g.lineTo(26, 64); g.quadraticCurveTo(20, 74, 14, 64); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(20, 72); g.lineTo(20, 110); g.moveTo(8, 112); g.lineTo(32, 112); g.stroke(); });
  },
  camera: cam([[0, [140, 310, 450, 0, 0, -25]], [5.2, [178, 300, 410, 70, 0, 25]]], { shake: .4, e: ease.sine }),
  lens: (t, S) => ({ focus: lerp(S.zAt(112, 452), S.zAt(262, 474), smooth((t - 1.9) / .7)), dof: 14 }),
  grade: t => ({ bloom: .7, thresh: .85, lift: [.03, .01, .02], gain: [1.05, .98, .95], sat: 1.12, contrast: 1.1, vig: .55 }),
  layers(t, S) {
    const out = [];
    // sunset through the windows: glows and long shafts
    for (const [x, y] of [[45, 70], [190, 68], [305, 70], [-90, 60]]) {
      const z = S.zAt(x, y);
      out.push(glow(x, y, 60, [1, .62, .32], .5, { emit: 1.6, z }));
      out.push(beam(x, y - 10, 420, 90, .55, [1, .7, .4], .16, { z: z - 5, soft: .8 }));
    }
    out.push(dust(t, [-60, 60, 420, 360], 40, { seed: 41, alpha: .3, z: 900, colors: ['#ffd9a8'] }));
    const zw = S.zAt(110, 230);
    out.push({ img: 'portrait', tex: S.tex.get('portrait'), x: 118, y: 118, z: zw - 6, h: 44, w: 57, tint: [.95, .88, .82], rim: [1, .7, .4, .6], rimDir: [-1, -1] });
    // the guest by his seat, the bubbly on the side table
    const zg = S.zAt(112, 452);
    out.push(person(S, 'guest', 112, 452, 142, { t, z: zg, tint: WARM, rim: [1, .7, .4, 1.6], rimDir: [-1, -.6] }));
    for (const [x, d] of [[244, 0], [258, .3]]) {
      out.push({ img: 'flute', tex: S.tex.get('flute'), x, y: 336, z: S.zAt(250, 340) - 4, h: 26, w: 9, tint: [1, .96, .9], rim: [1, .8, .5, 1], rimDir: [-1, -.4] });
      out.push(emit(t, { kind: 'dot', rate: 6, loop: 2, life: 1.2, box: [x - 1.5, 322, 3, 2], v: [0, -14], size: [1, 1.8], colors: ['#ffffff'], fade: [.1, .3], additive: true, emit: 1.5, z: S.zAt(250, 340) - 6, seed: 43 + d * 10 }));
    }
    // the butler glides in, stops, bows with the tray
    const inK = ease.out(clamp((t - .2) / 1.6)), bow = smooth((t - 2.0) / .5) - smooth((t - 3.6) / .6);
    const bx = lerp(420, 240, inK), zb = S.zAt(262, 474);
    out.push(person(S, 'butler', bx, 474, 206, { t, walk: inK < .98 ? 1.6 : 0, z: zb, tint: WARM, rim: [1, .7, .4, 1.8], rimDir: [-1, -.6], lean: -bow * 18, rot: -bow * .05 }));
    // the monocle glint
    const mg = Math.max(0, 1 - Math.abs(t - 2.7) / .25);
    out.push(glow(bx + 20, 474 - 182, 6 + mg * 22, [1, .95, .8], .3 + mg, { z: zb - 6, emit: 4 }));
    if (mg > 0) out.push({ type: 'parts', additive: true, emit: 4, z: zb - 6, list: [[bx + 20, 474 - 182, zb - 6, 16 + mg * 20, t * 2, 1, 1, 1, 1, 1, 1, mg]] });
    return out;
  },
};

// ---------- 3. the flyover ----------
const jetPath = t => { const k = clamp(t / 4.4); return [lerp(-170, 520, ease.sine(k)), lerp(150, 70, k) + Math.sin(k * 3) * 6]; };
const flyover = {
  id: 'flyover', dur: 4.4, plate: 'flyover', zRange: [5200, 700], images: ['jet'],
  camera: cam([[0, [120, 250, 600, 0, 0, -40]], [4.4, [250, 230, 560, 120, 0, 40]]], { shake: .5, e: ease.sine }),
  lens: () => ({ focus: 1000, dof: 4 }),
  grade: () => ({ bloom: .9, thresh: .8, lift: [.02, .0, .05], gain: [.98, .97, 1.08], sat: 1.12, contrast: 1.08, vig: .6 }),
  layers(t, S) {
    const out = [starsP(t, [-200, -150, 760, 220], 60, 7, { z: 5000 })];
    out.push(glow(180, 5, 120, [1, .85, .85], .35, { emit: 1.4, z: 5100 }));
    for (const [x, ph] of [[40, 0], [330, 1.7], [200, 3.1]]) out.push(beam(x, 400, 520, 34, Math.sin(t * .9 + ph) * .45, [.85, .9, 1], .22, { z: 3600, soft: .9 }));
    out.push(emit(t, { kind: 'glint', rate: 30, loop: 4, life: 1, box: [-100, 300, 560, 120], size: [2, 6], colors: ['#fde68a', '#f472b6', '#22d3ee'], twinkle: 6, fade: [.3, .3], additive: true, emit: 2.4, z: 3600, zJitter: .3, seed: 9 }));
    const [jx, jy] = jetPath(t), bank = Math.cos(t * 1.2) * .05 - .05;
    out.push(emit(t, { kind: 'smoke', rate: 40, start: -1, life: 2.2, box: b => { const [x, y] = jetPath(b); return [x - 44, y - 16, 4, 3]; }, v: [-10, 2], size: [4, 7], grow: 3, colors: ['#e5e7ff'], alpha: .35, fade: [.05, .7], seed: 13, z: 900 }));
    out.push({ img: 'jet', x: jx, y: jy, z: 900, h: 48, rot: bank, tint: [.85, .85, 1], rim: [.8, .85, 1, 1.4], rimDir: [0, -1] });
    out.push(glow(jx - 28, jy - 30, 6, [1, .2, .15], Math.pow(Math.max(0, Math.sin(t * 7)), 8) * 1.4, { z: 898, emit: 5 }));
    out.push(glow(jx + 14, jy - 14, 5, [.3, 1, .4], .8, { z: 898, emit: 3 }));
    out.push(glow(jx + 40, jy - 10, 18, [1, .95, .8], .55, { z: 898, emit: 3 }));
    return out;
  },
};

// ---------- 4. the Strip ----------
const SIGNS = [["PICKY'S PALACE", '#F0C75E', 70, 70, 1.05, 900], ['THE FUMBLE INN', '#22d3ee', 286, 40, 1, 1100], ['BAD BEAT BUFFET', '#f472b6', -40, 160, 1, 760], ['HAIL MARY HOTEL', '#a78bfa', 400, 150, 1, 760], ['COVER THE SPREAD SPA', '#4ade80', 250, 186, .8, 1300]];
const strip = {
  id: 'strip', dur: 5.2, plate: 'strip', zRange: [5200, 480], images: ['car'],
  async init(S) {
    SIGNS.forEach(([txt, col], i) => neonTex(S, 'sign' + i, txt, col));
    tex(S, 'marquee', 560, 130, (g, w, h) => {
      g.fillStyle = '#0b0712'; rr(g, 6, 6, w - 12, h - 12, 16); g.fill();
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff7d6'); gr.addColorStop(.45, '#F0C75E'); gr.addColorStop(.55, '#a16207'); gr.addColorStop(1, '#fff2b8');
      g.strokeStyle = gr; g.lineWidth = 8; g.stroke();
      g.font = "600 30px Oswald, sans-serif"; g.fillStyle = '#F0C75E'; g.textAlign = 'center'; g.letterSpacing = '8px'; g.fillText('TONIGHT ONLY', w / 2, 46);
    });
    tex(S, 'pole', 16, 400, g => { g.fillStyle = '#141024'; g.fillRect(4, 0, 8, 400); });
    await svgTex(S, 'crowd', [[-150, 426, .2], [-110, 430, .6], [-70, 424, .9], [-30, 432, .3], [320, 428, .5], [360, 424, .8], [400, 432, .1], [440, 428, .7]].map(([x, y, k]) => pedestrian(x, y, k, { s: 1.35 })).join(''), [-180, 330, 660, 120], 5);
    await svgTex(S, 'elvis', impersonator(0, 0, 1.3), [-30, -100, 60, 104], 10);
  },
  camera: cam([[0, [150, 250, 540, 0, 0, -20]], [5.2, [195, 262, 500, 220, 0, 20]]], { shake: .5, e: ease.sine }),
  lens: (t, S) => ({ focus: 900, dof: 5 }),
  grade: () => ({ bloom: 1.0, thresh: .75, lift: [.02, 0, .05], gain: [1, .96, 1.06], sat: 1.15, contrast: 1.08, vig: .55 }),
  anchors: { name: (t, S) => ({ x: 136, y: 272, z: 859 }) },
  layers(t, S) {
    const out = [];
    SIGNS.forEach(([, col, x, y, s, z], i) => {
      const fl = (i === 1 && t > 2.1 && t < 2.35) ? .15 : 1;
      const tx = S.tex.get('sign' + i), h = 30 * s;
      out.push({ img: 'pole', tex: S.tex.get('pole'), x, y: 400, z: z + 2, h: 400 - y, w: 3, tint: [.5, .5, .6] });
      out.push({ img: 'sign' + i, tex: tx, x, y: y + h / 2, z, h, w: h * tx.w / tx.h, emit: 2.2 * fl });
      out.push(glow(x, y, 50 * s, (c => [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255])(col), .35 * fl, { z: z - 1, emit: 1.2 }));
    });
    // the marquee with the player's name (laid over live), chasing bulbs
    const mz = 860, mt = S.tex.get('marquee');
    out.push({ img: 'pole', tex: S.tex.get('pole'), x: 136, y: 400, z: mz + 2, h: 130, w: 3, tint: [.5, .5, .6] });
    out.push({ img: 'marquee', tex: mt, x: 136, y: 280, z: mz, h: 32, w: 32 * mt.w / mt.h, emit: 1.3 });
    out.push(bulbs(Array.from({ length: 13 }, (_, i) => [136 - 60 + i * 10, 248.5]), t, { r: 3.4, z: mz - 1, speed: 10 }));
    out.push(bulbs(Array.from({ length: 13 }, (_, i) => [136 - 60 + i * 10, 279.5]), t + .3, { r: 3.4, z: mz - 1, speed: 10 }));
    // crowd and the impersonator on the sidewalks
    const ct = S.tex.get('crowd'); out.push({ img: 'crowd', tex: ct, x: 150, y: 450, z: S.zAt(150, 452), h: 120, w: 660, tint: [.75, .7, .95], rim: [1, .4, .8, 1.2], rimDir: [0, -1] });
    out.push({ img: 'elvis', tex: S.tex.get('elvis'), x: 290, y: 444, z: S.zAt(290, 446), h: 104 * 1.0, w: 60, tint: [.95, .9, 1], rim: [1, .5, .9, 1.4], rimDir: [-1, -.5], bend: Math.sin(t * 6) * 4 });
    // the car: in from the left, headlights first, motion-blurred
    const ck = clamp((t - .3) / 4.2), cx = lerp(-260, 470, ease.inOut(ck)), cy = 476, cz = S.zAt(110, 476);
    out.push({ img: 'car', x: cx, y: cy, z: cz, h: 64, tint: [.85, .82, 1], rim: [1, .4, .8, 1.6], rimDir: [0, -1] });
    out.push(beam(cx + 118, cy - 22, 260, 70, -Math.PI / 2 + .12, [1, .97, .8], .25, { z: cz - 2, soft: .9 }));
    out.push(glow(cx + 120, cy - 22, 14, [1, .97, .85], 1, { z: cz - 3, emit: 4 }));
    out.push(glow(cx - 118, cy - 24, 8, [1, .1, .1], .9, { z: cz - 3, emit: 4 }));
    out.push(emit(t, { kind: 'glint', rate: 20, loop: 4, life: 1, box: [-200, -100, 760, 300], size: [3, 7], colors: ['#fde68a', '#ffffff'], fade: [.3, .3], additive: true, emit: 2, z: 2200, seed: 21 }));
    return out;
  },
};

// ---------- 5. the door ----------
const door = {
  id: 'door', dur: 4.6, plate: 'door', zRange: [2400, 460], images: ['guest', 'doorman'],
  async init(S) {
    tex(S, 'casino-sign', 640, 170, (g, w, h) => {
      g.fillStyle = '#0b0712'; rr(g, 8, 8, w - 16, h - 16, 26); g.fill();
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff7d6'); gr.addColorStop(.45, '#F0C75E'); gr.addColorStop(.55, '#a16207'); gr.addColorStop(1, '#fff2b8');
      g.strokeStyle = gr; g.lineWidth = 9; g.stroke();
      g.textAlign = 'center'; g.font = "700 64px Georgia, serif"; g.fillStyle = gr; g.letterSpacing = '6px'; g.shadowColor = '#F0C75E'; g.shadowBlur = 16; g.fillText("PICKY'S CASINO", w / 2, 88);
      g.shadowBlur = 0; g.font = "400 30px Georgia, serif"; g.letterSpacing = '18px'; g.fillStyle = '#F0C75E'; g.fillText('LAS VEGAS', w / 2, 134);
    });
  },
  camera: cam([[0, [172, 260, 560, 0, 0, -15]], [4.6, [180, 236, 470, 150, 0, 10]]], { shake: .5, e: ease.sine }),
  lens: (t, S) => ({ focus: S.zAt(170, lerp(500, 380, clamp(t / 4))), dof: 10 }),
  grade: t => ({ bloom: .6, thresh: .9, expo: .9, lift: [.02, .0, .02], gain: [1.03, .97, .94], sat: 1.12, contrast: 1.1, vig: .55,
    flash: [1, .97, .9, [.5, 1.2, 1.9, 2.6, 3.3].reduce((a, f) => { const k = (t - f) / .1; return k >= 0 && k <= 1 ? Math.max(a, (1 - k) * (1 - k) * .12) : a; }, 0)] }),
  layers(t, S) {
    const out = [];
    const st = S.tex.get('casino-sign'), sz = S.zAt(180, 30);
    out.push({ img: 'casino-sign', tex: st, x: 180, y: 56, z: sz - 30, h: 54, w: 54 * st.w / st.h, emit: 1.5 });
    out.push(bulbs(Array.from({ length: 19 }, (_, i) => [180 - 95 + i * 10.5, 2]), t, { r: 3.4, z: sz - 31, speed: 12 }));
    // the doors breathe warm light, brighter as they open
    const open = smooth((t - 1.0) / 1.6);
    out.push(glow(180, 180, 100, [1, .75, .4], .18 + open * .25, { emit: 1.4, z: S.zAt(180, 200) - 10 }));
    out.push(beam(180, 140, 420, 200, 0, [1, .8, .5], .06 + open * .1, { z: S.zAt(180, 300), soft: .95 }));
    for (const [x, y, f] of [[10, 300, .5], [350, 270, 1.2], [0, 240, 1.9], [360, 330, 2.6], [30, 200, 3.3]]) {
      const k = (t - f) / .15; if (k >= 0 && k <= 1) out.push(glow(x, y, 22 + k * 16, [1, 1, 1], (1 - k) * .9, { emit: 4, z: S.zAt(x, 420) }));
    }
    out.push(dust(t, [40, 100, 280, 360], 40, { seed: 51, alpha: .3, colors: ['#ffe6b0'], z: 1100 }));
    // the guest walks the carpet to the door
    const wk = clamp(t / 4.3), gy = lerp(520, 330, ease.sine(wk)), gx = lerp(150, 176, wk);
    // seen from behind against the light: a silhouette with a hot rim
    out.push(person(S, 'guest', gx, gy, 118, { t, walk: 1.8, tint: [.16, .12, .14], rim: [1, .78, .45, 2.6], rimDir: [0, -1], shadowW: .6 }));
    // the doorman bows and sweeps the door
    const bow = smooth((t - 1.2) / .5) - smooth((t - 3.4) / .6);
    out.push(person(S, 'doorman', 292, 452, 150, { t, tint: [1, .9, .86], rim: [1, .75, .4, 1.6], rimDir: [-1, -.6], lean: -bow * 14, rot: -bow * .05 }));
    return out;
  },
};

// ---------- 6. the lobby ----------
const lobby = {
  id: 'lobby', dur: 4.6, plate: 'lobby', zRange: [3800, 560], images: ['guest'],
  async init(S) {
    for (const [k, sl] of [[.7, false], [.1, true], [.5, false]]) await svgTex(S, 'slot' + k, slot(0, 0, { s: 1.1, k, sleeper: sl }), [-30, -90, 60, 92], 8);
  },
  camera: cam([[0, [180, 120, 500, 0]], [4.6, [182, 330, 560, 90]]], { shake: .4, e: ease.inOut }),
  lens: (t, S) => ({ focus: lerp(1700, S.zAt(182, 440), smooth((t - 1.2) / 2)), dof: 10 }),
  grade: () => ({ bloom: .7, thresh: .88, lift: [.02, .0, .03], gain: [1.04, .99, .95], sat: 1.12, contrast: 1.1, vig: .5 }),
  layers(t, S) {
    const out = lobbyLife(t, S);
    [[-40, 470, .7], [28, 470, .1], [330, 470, .5], [384, 470, .7]].forEach(([x, y, k], i) => {
      const tx = S.tex.get('slot' + k); out.push({ img: 'slot' + k, tex: tx, x, y, h: 101, w: 66, tint: [1, .95, .9], rim: [1, .85, .6, 1], rimDir: [0, -1] });
      out.push(glow(x, y - 70, 18, [1, .3 + .3 * (i % 2), .6], .35 + .35 * Math.max(0, Math.sin(t * 6 + i)), { emit: 2.5, z: S.zAt(x, y) - 2 }));
    });
    out.push(emit(t, { kind: 'coin', rate: 14, start: .6, end: 4.6, life: 1.2, box: [326, 400, 8, 4], dir: -Math.PI / 2, spread: .9, speed: [80, 130], g: 260, size: [7, 9], tumble: 8, colors: ['#ffffff'], fade: [0, .2], seed: 61, z: S.zAt(330, 470) - 4 }));
    const wk = clamp(t / 4.6), gy = lerp(392, 478, ease.sine(wk));
    out.push(person(S, 'guest', 182, gy, 110, { t, walk: 1.7, tint: WARM, rim: [1, .85, .55, 1.4], rimDir: [0, -1] }));
    return out;
  },
};

// ---------- 7. the greeting ----------
export function greetLayers(t, S, { evil = false, key = 'picky', life = lobbyLife, tint = WARM, rim = [1, .85, .55, 1.3] } = {}) {
  const out = life(t, S, { dim: .8 });
  const zf = S.zAt(170, 458), ps = .82, feetY = 458;
  const walkK = clamp(t / 1.8), px = lerp(330, 186, ease.out(walkK)), walking = walkK < 1;
  const shakeK = clamp((t - 1.9) / 1.6), pumping = shakeK > 0 && shakeK < 1;
  const pump = pumping ? Math.sin(shakeK * Math.PI * 4) * 2.2 : 0;
  // reach for the guest's hand: angle and length from the shoulder (14, 42 units) to it
  const sh = [px + (14 - 60) * ps, feetY - (118 - 42) * ps], hk = [112 + 16, feetY - 52];
  const toAng = Math.atan2(-(hk[1] - sh[1]), -(hk[0] - sh[0])), toReach = Math.hypot(hk[0] - sh[0], hk[1] - sh[1]) / ps / 34;
  const rk = smooth((t - 1.55) / .4);
  const armL = walking ? -0.9 + Math.sin(t * 11) * .3 : lerp(-0.9, toAng, rk);
  const bob = walking ? Math.abs(Math.sin(t * 11)) * 3 : 0;
  const pose = {
    walk: walking ? t * 11 : null, stride: 1 - walkK * .6, evil, cape: Math.sin(t * 3) * .5,
    armL, reachL: lerp(1, toReach, rk), shake: pump, armR: walking ? -0.9 - Math.sin(t * 11) * .3 : -1.0 + Math.sin(t * 2) * .05,
    blink: blinkAt(t, [.7, 3.4, 5.0]), look: [-.6, 0], brow: evil ? -.6 : .4,
    talk: talkAt(t, 2.1, 5.0, 8), smile: evil ? .6 : 1,
    squash: walking ? 1 + Math.sin(t * 22) * .03 : 1 + Math.max(0, Math.sin((t - 1.8) * 12) * Math.exp(-(t - 1.8) * 5)) * .07,
  };
  out.push(person(S, 'guest', 112, feetY, 132, { t, z: zf, tint, rim, rimDir: [1, -.5] }));
  const hand = [112 + 16, feetY - 52 + pump * .6];
  out.push(pickyAt(S, key, px, feetY - bob, ps, pose, { z: zf - 1, rim, rimDir: [-1, -.5] }));
  if (evil) for (const dx of [-11, 11]) out.push(glow(px + dx * ps + 2, feetY - bob - 92 * ps, 9, [1, .1, .05], .8 + .2 * Math.sin(t * 9), { z: zf - 3, emit: 4 }));
  if (t > 2.0) {
    out.push(confettiBurst(t, 2.0, [hand[0] - 60, hand[1] - 40, 120, 10], zf - 30, evil ? 37 : 31));
    out.push(emit(t, { kind: 'spark', rate: 600, start: 2.0, end: 2.08, life: .6, box: [hand[0] - 3, hand[1] - 3, 6, 6], spread: 6.28, speed: [120, 260], drag: 3, size: [2.4, 4.4], colors: evil ? ['#fca5a5', '#f97316'] : ['#fff7d6', '#F0C75E'], stretch: .05, align: true, additive: true, emit: 3, fade: [0, .6], seed: 33, z: zf - 3 }));
    const rk = (t - 2.0) / .45;
    if (rk < 1) out.push(glow(hand[0], hand[1], 16 + rk * 50, evil ? [1, .4, .2] : [1, .9, .6], (1 - rk) * .6, { emit: 2, z: zf - 3 }));
  }
  return out;
}
const greet = {
  id: 'greet', dur: 5.6, plate: 'lobby', zRange: [3800, 560], images: ['guest'],
  camera: cam([[0, [164, 396, 440, 0, 0, 20]], [5.6, [162, 392, 400, 50, 0, -10]]], { shake: .4, e: ease.sine }),
  lens: (t, S) => ({ focus: S.zAt(170, 458), dof: 22 }),
  grade: () => ({ bloom: .6, thresh: .9, lift: [.02, .0, .03], gain: [1.04, .99, .95], sat: 1.12, contrast: 1.1, vig: .55 }),
  layers: (t, S) => greetLayers(t, S),
};

// ---------- 8. the table (hold, loops) ----------
export function tableLayers(t, S, { evil = false, at = { cards: 372, chips: 396, card: 432, k: 1 } } = {}) {
  const k = at.k || 1;
  const out = [];
  const fz = S.zAt(185, 380);
  for (const [x, y, r] of evil ? [[180, 40, 90]] : [[185, -80, 110], [185, 40, 60]]) out.push(glow(x, y, r, evil ? [1, .3, .1] : [1, .85, .5], .45 + .05 * Math.sin(t * Math.PI), { emit: 1.6, z: S.zAt(x, y) }));
  out.push(beam(185, -60, 470, 250, 0, evil ? [1, .4, .2] : [1, .9, .7], .12, { z: fz + 40, soft: .9 }));
  out.push(dust(t, [40, 0, 290, 400], 40, { seed: 71, alpha: .3, loop: 4, z: fz + 20, colors: evil ? ['#fca5a5'] : ['#fff7d6'] }));
  if (evil) out.push(emit(t, { kind: 'ember', rate: 14, loop: 4, life: 2, box: [-200, 380, 760, 80], v: [0, -40], spread: .5, speed: [10, 30], size: [2, 4], colors: ['#f97316', '#ef4444', '#fde68a'], fade: [.2, .4], additive: true, emit: 2.5, seed: 73, z: fz - 100 }));
  // cards fanned on the felt and the chip stacks, catching glints
  const cards = S.tex.get('cards'), chips = S.tex.get(evil ? 'chips-evil' : 'chips');
  out.push({ img: 'cards', tex: cards, x: 182, y: at.cards, z: fz - 10, h: 24 * k, w: 24 * k * cards.w / cards.h, tint: [1, .97, .92], rim: [1, .9, .7, .8], rimDir: [0, -1] });
  out.push({ img: 'chips', tex: chips, x: 182, y: at.chips, z: fz - 20, h: 26 * k, w: 26 * k * chips.w / chips.h, tint: [1, .95, .9], rim: [1, .9, .7, .8], rimDir: [0, -1] });
  out.push(emit(t, { kind: 'glint', rate: 3, loop: 4, life: .9, box: [130, at.cards - 12, 110, 40], size: [6, 12], colors: ['#ffffff'], fade: [.4, .5], additive: true, emit: 3, z: fz - 25, seed: 75 }));
  const card = S.tex.get(evil ? 'namecard-evil' : 'namecard');
  out.push({ img: 'namecard', tex: card, x: 182, y: at.card, z: S.zAt(182, at.card) - 10, h: 30 * k, w: 34 * k * card.w / card.h, tint: [1, 1, 1], emit: 1.1 });
  return out;
}
export async function tableInit(S, evil = false) {
  tex(S, 'cards', 420, 150, (g, w, h) => { ['A', 'K', 'Q', 'J'].forEach((r, i) => { g.save(); g.translate(120 + i * 60, 140); g.rotate((i - 1.5) * .14);
    g.fillStyle = '#fff'; g.strokeStyle = '#222'; g.lineWidth = 2; rr(g, -36, -128, 72, 104, 8); g.fill(); g.stroke();
    g.fillStyle = i % 2 ? '#111' : '#dc2626'; g.font = '700 40px Georgia'; g.textAlign = 'center'; g.fillText(r, 0, -64); g.font = '28px Georgia'; g.fillText(i % 2 ? '♠' : '♥', 0, -36); g.restore(); }); });
  for (const [key, cols] of [['chips', ['#b91c1c', '#1d4ed8', '#15803d', '#111827']], ['chips-evil', ['#7f1d1d', '#111111', '#78350f', '#7f1d1d']]]) tex(S, key, 520, 170, (g, w, h) => {
    [[90, 6], [200, 9], [320, 5], [430, 7]].forEach(([x, n], j) => { for (let k = 0; k < n; k++) { const y = 150 - k * 13; g.fillStyle = cols[j]; g.beginPath(); g.ellipse(x, y, 44, 15, 0, 0, 7); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 3; g.setLineDash([10, 10]); g.stroke(); g.setLineDash([]); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 44, y, 88, 4); } }); });
  cardTex(S, 'namecard', 'RESERVED FOR');
  cardTex(S, 'namecard-evil', 'RESERVED FOREVER FOR', { color: '#f87171', bg: '#1a0202' });
}
const table = {
  id: 'table', dur: 4, loop: true, poster: 1, plate: 'table', zRange: [3000, 520],
  init: S => tableInit(S),
  camera: loopCam([184, 372, 300, 20], 4, [4, 2, 8], 8),
  lens: (t, S) => ({ focus: S.zAt(182, 440), dof: 12 }),
  grade: () => ({ bloom: .75, thresh: .85, lift: [.02, .0, .03], gain: [1.03, .98, .96], sat: 1.12, contrast: 1.1, vig: .6 }),
  anchors: { name: (t, S) => ({ x: 182, y: 423, z: S.zAt(182, 432) - 10 }) },
  layers: (t, S) => tableLayers(t, S),
};

export const SCENES = { tarmac, cabin, flyover, strip, door, lobby, greet, table };
