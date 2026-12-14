// tools/casino/cinema/scenes/evil.js: Evil Picky's Casino (the lobby, his handshake, the table).
import { cam, loopCam, person, glow, beam, dust, fadeIO, tex, ease, emit, lerp, clamp, smooth, svgTex, Z0 } from './common.js';
import { neonTex } from '../picky.js';
import { greetLayers, tableLayers, tableInit } from './vegas.js';
import { skullChandelier, bat } from '../../../../js/casino/cineArt.js';

const EVIL_SIGN = 'The house always wins. Here it wins a little more.';
const HELL = [1, .82, .76];

export async function evilInit(S) {
  await svgTex(S, 'skulls', skullChandelier(0, 0, 1), [-40, -82, 80, 110], 8);
  await svgTex(S, 'bat', bat(0, 0, 0, 1), [-15, -7, 30, 13], 16);
  neonTex(S, 'evil-sign', EVIL_SIGN, '#ef4444', { font: "italic 600 44px Georgia, serif" });
}
// Embers off the lava, the lava breathing, bats crossing, the skull chandelier swinging.
export function evilLife(t, S, { dim = 1, bats = true, chandelier = true, lava = true } = {}) {
  const out = [];
  out.push(emit(t, { kind: 'ember', rate: 22, loop: 4, life: 2.6, box: [-200, 300, 760, 260], v: [0, -50], spread: .7, speed: [10, 40], size: [2, 4.4], colors: ['#f97316', '#ef4444', '#fde68a'], fade: [.2, .4], additive: true, emit: 2.8 * dim, seed: 141, z: 1400, zJitter: .6, flutter: .4 }));
  if (lava) for (const [x, y, r, k] of [[180, 420, 120, 0], [60, 520, 80, 1], [300, 520, 80, 2], [180, 300, 70, 3]]) out.push(glow(x, y, r, [1, .3, .05], (.32 + .1 * Math.sin(t * Math.PI + k * 1.7)) * dim, { emit: 1.6, z: S.zAt(x, y) - 4 }));
  for (const [x, y] of [[-90, 160], [450, 160], [10, 230], [350, 230]]) out.push(glow(x, y, 28, [1, .55, .15], (.6 + .25 * Math.sin(t * 9 + x)) * dim, { emit: 3, z: S.zAt(x, y) }));
  if (chandelier) {
    const sw = Math.sin(t * Math.PI / 2) * .07;
    out.push({ img: 'skulls', x: 180, y: -10, z: S.zAt(180, 20) - 20, h: 72, w: 52, anchor: [.5, 1], rot: sw, tint: [1, .9, .85], rim: [1, .4, .1, 1.4], rimDir: [0, 1], emit: 1.1 });
    out.push(glow(180 + sw * 60, 48, 50, [1, .5, .15], .45 * dim, { emit: 2, z: S.zAt(180, 20) - 22 }));
  }
  if (bats) for (const [y0, ph, sp, z] of [[60, 0, 1, 1500], [110, 1.6, .8, 1800], [30, 2.9, 1.2, 1300], [140, 4.1, .9, 2100]]) {
    const k = ((t / 4 * sp + ph / 6.28) % 1 + 1) % 1, x = lerp(-180, 540, k), y = y0 + Math.sin(k * 12 + ph) * 18;
    out.push({ img: 'bat', x, y, z, h: 14, sy: .35 + .65 * Math.abs(Math.sin(t * 14 + ph)), anchor: [.5, .5], tint: [.4, .3, .3], rim: [1, .3, .1, 1.2], rimDir: [0, 1], flip: false });
  }
  out.push(dust(t, [-60, 100, 480, 400], 30, { seed: 143, alpha: .2 * dim, colors: ['#fca5a5'], z: 1200, loop: 4 }));
  return out;
}

const lobby = {
  id: 'evil-lobby', dur: 4.4, plate: 'evil-lobby', zRange: [3800, 560], images: ['guest'],
  init: evilInit,
  camera: cam([[0, [180, 110, 500, 0]], [4.4, [182, 320, 560, 90]]], { shake: .5, e: ease.inOut }),
  lens: (t, S) => ({ focus: lerp(1700, S.zAt(182, 440), smooth((t - 1.2) / 2)), dof: 10 }),
  grade: t => ({ bloom: .95, thresh: .8, lift: [.03, 0, 0], gain: [1.08, .94, .88], sat: 1.14, contrast: 1.12, vig: .62, fade: fadeIO(t, 4.4, .3, .2) }),
  layers(t, S) {
    const out = evilLife(t, S);
    const st = S.tex.get('evil-sign'), sz = S.zAt(180, 236) - 30, sh = 22;
    out.push({ img: 'evil-sign', x: 180, y: 236, z: sz, h: sh, w: sh * st.w / st.h, emit: 1.6 * (t > 1.7 && t < 1.85 ? .2 : 1) });
    const wk = clamp(t / 4.4), gy = lerp(392, 478, ease.sine(wk));
    out.push(person(S, 'guest', 182, gy, 110, { t, walk: 1.7, tint: [.55, .4, .4], rim: [1, .45, .15, 2.4], rimDir: [0, -1] }));
    return out;
  },
};
const greet = {
  id: 'evil-greet', dur: 5.8, plate: 'evil-lobby', zRange: [3800, 560], images: ['guest'],
  init: evilInit,
  camera: cam([[0, [164, 396, 440, 0, 0, 20]], [5.8, [162, 392, 400, 50, 0, -10]]], { shake: .4, e: ease.sine }),
  lens: (t, S) => ({ focus: S.zAt(170, 458), dof: 22 }),
  grade: t => ({ bloom: .85, thresh: .82, lift: [.03, 0, 0], gain: [1.08, .94, .88], sat: 1.12, contrast: 1.12, vig: .6, fade: fadeIO(t, 5.8, .25, .2) }),
  layers: (t, S) => greetLayers(t, S, { evil: true, key: 'picky-evil', life: (t, S, o) => evilLife(t, S, { ...o, chandelier: false }), tint: HELL, rim: [1, .4, .12, 1.8] }),
};
const table = {
  id: 'evil-table', dur: 4, loop: true, poster: 1, plate: 'evil-table', zRange: [3000, 520],
  async init(S) { await evilInit(S); await tableInit(S, true); },
  camera: loopCam([180, 300, 520, 20], 4, [4, 2, 8], 8),
  lens: (t, S) => ({ focus: S.zAt(180, 330), dof: 10 }),
  grade: () => ({ bloom: .85, thresh: .82, lift: [.03, 0, 0], gain: [1.06, .94, .9], sat: 1.12, contrast: 1.12, vig: .65 }),
  anchors: { name: (t, S) => ({ x: 180, y: 409, z: S.zAt(180, 418) - 10 }) },
  layers: (t, S) => [...tableLayers(t, S, { evil: true, at: { cards: 236, chips: 270, card: 418, k: 1.5 } }), ...evilLife(t, S, { dim: .6, chandelier: false, lava: false })],
};

export const SCENES = { 'evil-lobby': lobby, 'evil-greet': greet, 'evil-table': table };
