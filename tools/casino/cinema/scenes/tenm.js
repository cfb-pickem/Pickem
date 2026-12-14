// tools/casino/cinema/scenes/tenm.js: THE $10 MILLION CLUB (the gold vault door, Picky's
// snooty handshake in the penthouse, the diamond table).
import { cam, loopCam, person, glow, beam, dust, fadeIO, tex, ease, emit, lerp, clamp, smooth, svgTex, track, rr, Z0 } from './common.js';
import { cardTex } from '../picky.js';
import { greetLayers } from './vegas.js';
import { ITEM_SVG } from '../../../../js/casino/tenmItems.js';

const ICE = [.92, .96, 1.04];
const gold = (g, y0, y1) => { const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, '#fff7d6'); gr.addColorStop(.45, '#F0C75E'); gr.addColorStop(.55, '#a16207'); gr.addColorStop(1, '#fff2b8'); return gr; };

async function penthouseInit(S) {
  tex(S, 'tower', 180, 240, g => {
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4 - r; k++) {
      const x = 18 + r * 20 + k * 40, y = 190 - r * 56;
      g.fillStyle = 'rgba(255,236,170,.6)'; g.strokeStyle = '#fff7d6'; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 34, y); g.lineTo(x + 24, y + 24); g.lineTo(x + 10, y + 24); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(x + 17, y + 24); g.lineTo(x + 17, y + 44); g.moveTo(x + 7, y + 46); g.lineTo(x + 27, y + 46); g.stroke();
    }
  });
}
// The penthouse breathing: the chandelier's ice glints, the city twinkling, bubbles up the towers.
function penthouseLife(t, S, { dim = 1, towers = true } = {}) {
  const out = [];
  out.push(emit(t, { kind: 'glint', rate: 30, loop: 4, life: 1, box: [140, 20, 80, 120], size: [4, 10], colors: ['#ffffff', '#cfefff'], fade: [.3, .4], additive: true, emit: 3 * dim, z: S.zAt(180, 80) - 10, seed: 151 }));
  out.push(glow(180, 70, 70, [.85, .92, 1], .45 * dim, { emit: 1.6, z: S.zAt(180, 80) - 12 }));
  out.push(emit(t, { kind: 'glint', rate: 24, loop: 4, life: 3, box: [-200, 120, 760, 180], size: [2, 5], colors: ['#fde68a', '#e0f2fe', '#f472b6'], twinkle: 4, fade: [.3, .3], additive: true, emit: 2, z: 3600, seed: 153 }));
  if (towers) for (const x of [24, 336]) {
    const z = S.zAt(x, 380) - 20;
    out.push({ img: 'tower', x, y: 380, z, h: 112, w: 84, tint: [1, .98, .92], rim: [1, .95, .8, 1.2], rimDir: [0, -1], emit: 1.1 });
    out.push(glow(x, 330, 40, [1, .9, .6], .3 * dim, { emit: 1.4, z: z - 1 }));
    out.push(emit(t, { kind: 'dot', rate: 10, loop: 4, life: 1.4, box: [x - 26, 360, 52, 6], v: [0, -50], size: [1.2, 2], colors: ['#ffffff'], fade: [.1, .3], additive: true, emit: 1.6, z: z - 2, seed: 155 + x }));
  }
  out.push(dust(t, [-40, 60, 440, 400], 30, { seed: 157, alpha: .22 * dim, colors: ['#e0f2fe'], z: 1200, loop: 4 }));
  return out;
}

// ---------- the gold vault door ----------
const vault = {
  id: 'tenm-vault', dur: 3.8, plate: 'tenm-vault', zRange: [3000, 520], images: ['gold-vault-door', 'diamond'],
  async init(S) {
    tex(S, 'tm-title', 1300, 200, (g, w, h) => {
      g.textAlign = 'center'; g.font = "700 74px Georgia, serif"; g.letterSpacing = '10px'; g.shadowColor = '#000'; g.shadowBlur = 14; g.shadowOffsetY = 6;
      g.fillStyle = gold(g, 30, 110); g.fillText('THE $10 MILLION CLUB', w / 2, 96);
      g.shadowBlur = 6; g.font = "600 30px Oswald, sans-serif"; g.letterSpacing = '9px'; g.fillStyle = '#fff7d6'; g.fillText('NO CHIPS. NO MAX BET. NO PEASANTS.', w / 2, 162);
    });
  },
  camera: cam([[0, [180, 230, 560, 0, 0, 0]], [3.8, [180, 250, 420, 140, 0, 0]]], { shake: .4, e: ease.inOut }),
  lens: (t, S) => ({ focus: S.zAt(180, 380) - 40, dof: 8 }),
  grade: t => ({ bloom: .9 + smooth((t - 1.6) / 1) * .6, thresh: .8, lift: [.02, 0, .04], gain: [1.04, .98, .96], sat: 1.14, contrast: 1.1, vig: .6, fade: fadeIO(t, 3.8, .25, .2),
    flash: [1, .95, .8, Math.max(0, 1 - Math.abs(t - 2.0) / .35) * .3] }),
  layers(t, S) {
    const out = [];
    const open = ease.inOut(clamp((t - 1.5) / 1.1)), dz = S.zAt(180, 170) - 30;
    // the prize waiting inside: a diamond on a beam of light
    const pz = dz + 30;
    out.push(beam(180, -60, 440, 160, 0, [.85, .95, 1], .1 + open * .3, { z: pz + 20, soft: .9 }));
    out.push(glow(180, 262, 110, [1, .85, .5], .2 + open * .8, { emit: 2, z: pz + 10 }));
    out.push({ img: 'diamond', x: 180, y: 320 + Math.sin(t * 2) * 3, z: pz, h: 86 + open * 8, rot: Math.sin(t * 1.3) * .06, tint: [1, 1, 1], emit: 1 + open * .5, rim: [.8, .95, 1, 2], rimDir: [0, -1] });
    out.push(emit(t, { kind: 'star', rate: 22, start: 1.7, life: 1, box: [120, 220, 120, 110], size: [6, 14], colors: ['#ffffff', '#cfefff'], fade: [.2, .5], additive: true, emit: 3, z: pz - 4, seed: 161 }));
    out.push(emit(t, { kind: 'gem', rate: 200, start: 1.95, end: 2.05, life: 1.6, box: [170, 260, 20, 20], spread: 6.28, speed: [120, 280], drag: 1.6, g: 160, size: [5, 9], tumble: 8, spin: 6, colors: ['#e0f2fe', '#a5f3fc', '#ffffff', '#fde68a'], fade: [0, .3], seed: 163, z: pz - 30 }));
    // the door: the wheel spins, then it swings away on its hinge
    const spin = track([[0, 0], [1.0, 1.2], [1.4, 1.05]], t, ease.inOut);
    const sx = 1 - open * .88;
    out.push({ img: 'gold-vault-door', x: 180 - 118 * (1 - sx) - open * 26, y: 262, anchor: [.5, .5], z: dz, h: 236, sx, rot: spin, tint: [1, .96, .9], rim: [1, .9, .55, 1.4 + open * 2], rimDir: [1, -.3] });
    out.push(emit(t, { kind: 'glint', rate: 26, loop: 4, life: 1, box: [-160, -120, 680, 600], size: [3, 8], colors: ['#fff7d6', '#ffffff'], fade: [.3, .3], additive: true, emit: 2.4, z: 1600, zJitter: .5, seed: 165 }));
    const tt = S.tex.get('tm-title'), ta = smooth((t - .3) / .6), tz = S.zAt(180, 200);
    out.push({ img: 'tm-title', x: 180, y: 120 + (1 - ta) * 6, z: tz, h: 30, w: 30 * tt.w / tt.h, alpha: ta, emit: 1.2 });
    return out;
  },
};

// ---------- the snooty welcome ----------
const greet = {
  id: 'tenm-greet', dur: 5.8, plate: 'penthouse', zRange: [3600, 520], images: ['guest', 'doorman'],
  init: penthouseInit,
  camera: cam([[0, [170, 372, 390, 0, 0, 20]], [5.8, [168, 370, 350, 50, 0, -10]]], { shake: .4, e: ease.sine }),
  lens: (t, S) => ({ focus: S.zAt(170, 458), dof: 20 }),
  grade: t => ({ bloom: .75, thresh: .86, lift: [.02, .01, .04], gain: [1, .99, 1.03], sat: 1.1, contrast: 1.1, vig: .55, fade: fadeIO(t, 5.8, .25, .2) }),
  layers(t, S) {
    const out = greetLayers(t, S, { key: 'picky-tenm', life: (t, S, o) => penthouseLife(t, S, { ...o, towers: true }), tint: ICE, rim: [.9, .95, 1, 1.4] });
    out.push(person(S, 'doorman', 252, 404, 120, { t, tint: [.95, .97, 1.04], rim: [.9, .95, 1, 1.2], rimDir: [-1, -.4] }));
    out.push(emit(t, { kind: 'glint', rate: 6, loop: 4, life: .8, box: [236, 300, 32, 90], size: [4, 8], colors: ['#ffffff', '#cfefff'], fade: [.3, .4], additive: true, emit: 3, z: S.zAt(252, 404) - 3, seed: 167 }));
    return out;
  },
};

// ---------- the diamond table (hold, loops) ----------
const ITEMS_ON = [[134, 410, 'diamond'], [172, 404, 'bar'], [212, 410, 'watch'], [150, 440, 'key'], [206, 444, 'yacht']];
const table = {
  id: 'tenm-table', dur: 4, loop: true, poster: 1, plate: 'penthouse', zRange: [3600, 520], images: ['gold', 'diamond', 'doorman'],
  async init(S) {
    await penthouseInit(S);
    for (const [, , k] of ITEMS_ON) await svgTex(S, 'it-' + k, ITEM_SVG[k].replace(/^<svg[^>]*>|<\/svg>$/g, ''), [0, 0, 40, 40], 10);
    tex(S, 'tm-felt', 1024, 440, (g, w, h) => {
      g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.ellipse(w / 2, h / 2 + 22, w / 2 - 6, h / 2 - 22, 0, 0, 7); g.fill();
      const fl = g.createRadialGradient(w / 2, h * .4, 40, w / 2, h / 2, w / 2); fl.addColorStop(0, '#c99a2e'); fl.addColorStop(.7, '#7a5c16'); fl.addColorStop(1, '#4a360b');
      g.fillStyle = fl; g.beginPath(); g.ellipse(w / 2, h / 2, w / 2 - 20, h / 2 - 30, 0, 0, 7); g.fill();
      const rim = g.createLinearGradient(0, 0, w, h); rim.addColorStop(0, '#ffffff'); rim.addColorStop(.3, '#bfe6ff'); rim.addColorStop(.6, '#ffffff'); rim.addColorStop(1, '#8fd3ff');
      g.strokeStyle = rim; g.lineWidth = 26; g.stroke();
      g.strokeStyle = 'rgba(255,247,214,.55)'; g.lineWidth = 4; g.beginPath(); g.ellipse(w / 2, h / 2, w / 2 - 110, h / 2 - 80, 0, 0, 7); g.stroke();
    });
    cardTex(S, 'engraved', 'ENGRAVED');
  },
  camera: loopCam([180, 380, 360, 20], 4, [4, 2, 8], 8),
  lens: (t, S) => ({ focus: S.zAt(180, 470), dof: 10 }),
  grade: () => ({ bloom: .8, thresh: .85, lift: [.02, .01, .04], gain: [1.02, .99, 1.02], sat: 1.12, contrast: 1.1, vig: .58 }),
  anchors: { name: (t, S) => ({ x: 180, y: 474, z: S.zAt(180, 486) - 60 }) },
  layers(t, S) {
    const a = t / 4 * Math.PI * 2;
    const out = penthouseLife(t, S, { towers: true });
    const tz = S.zAt(180, 486) - 50;
    // the dealer behind the table, dealing with one gloved hand
    out.push(person(S, 'doorman', 180, 420, 150, { t: t * Math.PI / 2.1, z: tz + 30, shadow: false, tint: [.95, .97, 1.04], rim: [.9, .95, 1, 1.3], rimDir: [0, -1] }));
    out.push(emit(t, { kind: 'glint', rate: 8, loop: 4, life: .8, box: [160, 290, 40, 110], size: [4, 8], colors: ['#ffffff', '#cfefff'], fade: [.3, .4], additive: true, emit: 3, z: tz + 28, seed: 173 }));
    out.push({ img: 'tm-felt', x: 180, y: 476, z: tz + 10, h: 124, w: 300, tint: [1, 1, 1], emit: 1 });
    out.push(emit(t, { kind: 'glint', rate: 18, loop: 4, life: .8, box: [20, 380, 320, 90], size: [5, 11], colors: ['#ffffff', '#cfefff'], fade: [.3, .4], additive: true, emit: 3, z: tz, seed: 171 }));
    out.push({ img: 'gold', x: 86, y: 444, z: tz, h: 34, tint: [1, .95, .85], rim: [1, .9, .5, 1], rimDir: [0, -1] });
    for (const [x, y, h] of [[270, 442, 30], [296, 456, 20]]) out.push({ img: 'diamond', x, y, z: tz - 2, h, tint: [1, 1, 1], emit: 1.2, rim: [.8, .95, 1, 1.5], rimDir: [0, -1] });
    ITEMS_ON.forEach(([x, y, k], i) => out.push({ img: 'it-' + k, x, y: y + 18 + Math.sin(a + i) * .8, z: tz - 4, h: 40, tint: [1, 1, 1], emit: 1.1, rim: [1, 1, 1, .8], rimDir: [0, -1] }));
    const ct = S.tex.get('engraved');
    out.push({ img: 'engraved', x: 180, y: 486, z: S.zAt(180, 486) - 60, h: 28, w: 28 * ct.w / ct.h, tint: [1, 1, 1], emit: 1.1 });
    return out;
  },
};

export const SCENES = { 'tenm-vault': vault, 'tenm-greet': greet, 'tenm-table': table };
