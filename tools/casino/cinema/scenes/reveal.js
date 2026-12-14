// tools/casino/cinema/scenes/reveal.js: backdrops for the two big takeovers. The text, the
// name and the buttons stay live HTML on top (coronation.js, diamond.js); these clips are
// the room behind them.
//   crown         the $1M coronation: Picky crowned in the gold vault, siren beams, coins
//   diamond-room  the Diamond reveal (loops): a diamond on a beam of light, shards drifting
//   black-room    the Black Diamond reveal (loops): the same, in black and gold
import { cam, loopCam, pickyAt, glow, beam, dust, fadeIO, ease, emit, lerp, clamp, smooth, track, blinkAt } from './common.js';

const crown = {
  id: 'crown', dur: 7, poster: 3.2, plate: 'vault', zRange: [2600, 480], images: ['gold'],
  camera: cam([[0, [180, 360, 400, 0, 0, 0]], [2.3, [180, 340, 460, 40, 0, 0]], [7, [180, 345, 480, 90, 0, 0]]], { shake: .6, e: ease.inOut, kick: [[.6, 3], [2.25, 4]] }),
  lens: (t, S) => ({ focus: S.zAt(180, 560) - 60, dof: 8 }),
  grade: t => ({ bloom: .7, thresh: .9, expo: .8, lift: [.03, .0, .0], gain: [1.04, .94, .86], sat: 1.12, contrast: 1.12, vig: .7, fade: Math.min(1, smooth(t / .25)) }),
  layers(t, S) {
    const out = [];
    const pz = S.zAt(180, 560) - 60;
    // siren beams sweeping from the floor: red and gold, slowing down after 4 s like the page does
    const sp = t < 4.2 ? t : 4.2 + (t - 4.2) * .35;
    for (let i = 0; i < 6; i++) {
      const red = i % 2 === 0, a = (red ? 1 : -1) * sp * 1.6 + i * 1.05;
      out.push(beam(i < 3 ? -60 : 420, 520, 900, 90, Math.PI + Math.sin(a) * .7, red ? [1, .12, .08] : [1, .8, .2], .22, { z: pz + 200, soft: .85 }));
    }
    out.push(glow(180, 250, 140, [1, .75, .3], .18, { emit: 1.4, z: pz + 300 }));
    out.push(dust(t, [0, 60, 360, 420], 50, { seed: 181, alpha: .35, colors: ['#fff2b8'], z: 900 }));
    // Picky in the spotlight, arms up; the crown drops on at 2.25 s
    out.push(beam(180, -40, 640, 200, 0, [1, .95, .8], .16, { z: pz + 2, soft: .9 }));
    const land = 2.25, cy = t < land ? lerp(-150, 0, ease.in(clamp((t - 1.5) / .75))) : Math.exp(-(t - land) * 8) * Math.sin((t - land) * 30) * -6;
    const cheer = Math.sin(t * 7) * .15;
    const pose = { crown: t > 1.5, crownY: cy, armL: 1.25 + cheer, armR: 1.25 - cheer, reachL: 1.05, reachR: 1.05, brow: .5, smile: 1, talk: 0,
      blink: blinkAt(t, [1.1, 4.0, 6.1]), look: [0, -.2], squash: 1 + Math.max(0, Math.sin((t - land) * 14) * Math.exp(-(t - land) * 5)) * .12 * (t > land ? 1 : 0) + Math.sin(t * 7) * .015 };
    out.push(pickyAt(S, 'picky-lord', 180, 560, 1.15, pose, { z: pz, rim: [1, .85, .45, 2], rimDir: [0, -1] }));
    if (t > land) {
      const k = (t - land) / .6;
      if (k < 1) out.push(glow(180, 560 - 186, 30 + k * 120, [1, .9, .5], (1 - k) * 1.1, { emit: 3, z: pz - 2 }));
      out.push(emit(t, { kind: 'star', rate: 400, start: land, end: land + .08, life: 1.2, box: [176, 370, 8, 8], spread: 6.28, speed: [140, 320], drag: 2.4, size: [6, 12], colors: ['#fff7d6', '#facc15'], additive: true, emit: 3, fade: [0, .5], seed: 183, z: pz - 3 }));
    }
    // gold in the foreground, coins raining, confetti cannons
    for (const [x, y, h] of [[60, 500, 80], [300, 504, 70]]) out.push({ img: 'gold', x, y, h, z: S.zAt(x, y) - 80, tint: [1, .95, .85], rim: [1, .9, .5, 1.2], rimDir: [0, -1] });
    out.push(emit(t, { kind: 'coin', rate: 34, start: .5, life: 2.6, box: [-120, -260, 600, 10], v: [0, 120], g: 360, size: [9, 13], tumble: 9, colors: ['#ffffff'], fade: [.05, .2], seed: 185, z: 800, zJitter: .5 }));
    for (const [x, d, s] of [[-30, -1.1, 187], [390, -2.04, 189]]) out.push(emit(t, { kind: 'confetti', rate: 220, start: .6, end: .9, life: 3.6, box: [x, 500, 10, 10], dir: d, spread: .5, speed: [380, 560], g: 260, drag: 1.2, size: [4, 7], aspect: .55, tumble: 9, spin: 6,
      colors: ['#F0C75E', '#ef4444', '#ffffff', '#facc15'], fade: [0, .25], seed: s, z: 820, zJitter: .3 }));
    return out;
  },
};

const room = black => ({
  id: black ? 'black-room' : 'diamond-room', dur: 4, loop: true, poster: 1, plate: 'tenm-vault', zRange: [3000, 520], images: ['diamond'],
  plateTint: () => black ? [.45, .4, .35, 1] : [.75, .85, 1.1, 1],
  camera: loopCam([180, 250, 520, 30], 4, [3, 2, 10], 8),
  lens: (t, S) => ({ focus: S.zAt(180, 170), dof: 6 }),
  grade: () => ({ bloom: 1.1, thresh: .75, lift: black ? [.02, .015, 0] : [0, .01, .04], gain: black ? [1.1, .96, .8] : [.92, 1, 1.12], sat: black ? .9 : 1.15, contrast: 1.12, vig: .7 }),
  layers(t, S) {
    const a = t / 4 * Math.PI * 2, out = [];
    const z = S.zAt(180, 170) - 20, col = black ? [1, .8, .35] : [.7, .9, 1];
    for (let i = 0; i < 10; i++) out.push(beam(180, 230, 900, 60, i / 10 * Math.PI * 2 + a / 4, col, .12 + .05 * Math.sin(a + i), { z: z + 10, soft: .9 }));
    out.push(glow(180, 230, 150, col, .55, { emit: 2, z: z + 5 }));
    out.push({ img: 'diamond', x: 180, y: 300 + Math.sin(a) * 6, z, h: 130, rot: Math.sin(a) * .05, sx: .92 + .08 * Math.cos(a), tint: black ? [.25, .22, .25] : [1, 1, 1],
      emit: black ? .6 : 1.2, rim: black ? [1, .8, .35, 3] : [.8, .95, 1, 2], rimDir: [0, -1] });
    out.push(emit(t, { kind: 'gem', rate: 14, loop: 4, life: 3, box: [-120, -120, 600, 20], v: [0, 90], g: 30, size: [5, 9], tumble: 6, spin: 4, colors: black ? ['#1f1f1f', '#facc15', '#78350f'] : ['#e0f2fe', '#a5f3fc', '#ffffff'], fade: [.1, .3], seed: 191, z: 900, zJitter: .5 }));
    out.push(emit(t, { kind: 'star', rate: 10, loop: 4, life: .9, box: [110, 190, 140, 120], size: [8, 16], colors: ['#ffffff', black ? '#fde68a' : '#cfefff'], fade: [.3, .5], additive: true, emit: 3, z: z - 4, seed: 193 }));
    out.push(dust(t, [-60, 40, 480, 440], 40, { seed: 195, alpha: .3, loop: 4, colors: [black ? '#fde68a' : '#e0f2fe'], z: 1000 }));
    return out;
  },
});

export const SCENES = { crown, 'diamond-room': room(false), 'black-room': room(true) };
