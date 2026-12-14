// tools/casino/cinema/scenes/common.js: shared pieces for the cutscene scripts.
import { track, ease, noise, rnd, emit, lerp, clamp, smooth, Z0 } from '../engine.js';
import { shadow, svgTex, picky, blinkAt, talkAt, rr } from '../picky.js';
export { track, ease, noise, rnd, emit, lerp, clamp, smooth, Z0, shadow, svgTex, picky, blinkAt, talkAt, rr };

// A camera from keyframes: keys [[t, [x, y, h, z, roll, px, py]], ...] plus handheld drift.
// x, y frame the shot (no parallax); z dollies; px, py truck the camera (parallax).
export function cam(keys, { shake = 0.6, e = ease.inOut, kick } = {}) {
  return t => {
    const [x, y, h, z = 0, roll = 0, px = 0, py = 0] = track(keys, t, e);
    const hx = noise(t * 0.7, 1) * shake, hy = noise(t * 0.6, 2) * shake, hr = noise(t * 0.5, 3) * shake * 0.0015;
    let kx = 0, ky = 0;
    if (kick) for (const [kt, amp] of kick) { const a = t - kt; if (a > 0 && a < .6) { const d = Math.exp(-a * 7) * amp; kx += Math.sin(a * 55) * d; ky += Math.cos(a * 47) * d; } }
    return { x: x + hx + kx, y: y + hy + ky, h, z, roll: roll + hr, px, py };
  };
}
// A looping camera for hold scenes: a slow figure-eight around a base, period = loop length.
export function loopCam([x, y, h, z = 0], L, amp = [3, 1.5, 6], par = 10) {
  return t => { const a = t / L * Math.PI * 2; return { x: x + Math.sin(a) * amp[0], y: y + Math.sin(a * 2) * amp[1], h: h + Math.cos(a) * amp[2], z, px: Math.sin(a) * par, py: 0 }; };
}

// A person sprite: feet at (x, y), h tall, breathing, with a contact shadow.
// o: t, walk (steps per second), ph (phase), lean, flip, tint, rim, rimDir, alpha, z, sx, sy, rot, bend
export function person(S, img, x, y, h, o = {}) {
  const t = o.t || 0, ph = o.ph || 0;
  const br = 1 + Math.sin(t * 2.1 + ph) * 0.007;
  let bob = 0, sway = Math.sin(t * 1.1 + ph) * h * 0.006, sq = 1;
  if (o.walk) { const s = t * o.walk * Math.PI + ph; bob = Math.abs(Math.sin(s)) * h * 0.022; sway += Math.sin(s) * h * 0.018; sq = 1 - Math.abs(Math.cos(s)) * 0.012; }
  const z = o.z ?? S.zAt(x, y);
  const out = [];
  if (o.shadow !== false) out.push(shadow(S, x, y, h * (o.shadowW || 0.5), { z: z + 1, alpha: (o.alpha ?? 1) * (o.shadowA ?? .85) }));
  out.push({ img, x, y: y - bob * (Z0 / z), z, h, sy: br * sq * (o.sy || 1), sx: (o.sx || 1) / Math.sqrt(sq), bend: sway + (o.lean || 0), rot: o.rot || 0,
    tint: o.tint, rim: o.rim, rimDir: o.rimDir, flip: o.flip, alpha: o.alpha, add: o.add, order: o.order, blur: o.blur });
  return out;
}
// Picky on his feet at (x, y). s = old pickyFig scale. pose may include walk phase.
export function pickyAt(S, key, x, y, s, pose, o = {}) {
  const z = o.z ?? S.zAt(x, y);
  const h = 162 * s;
  return [shadow(S, x, y, 110 * s, { z: z + 1, alpha: o.shadowA ?? .85 }), picky(S, key, x, y, s, pose, { z, tint: o.tint, rim: o.rim, rimDir: o.rimDir, rot: o.rot, sx: o.sx, sy: o.sy, alpha: o.alpha, flip: o.flip })];
}

// Glows that breathe; bulbs that chase.
// lights stay where something actually shines, and soft: every glow and beam at about half
export const glow = (x, y, r, color, alpha = 1, o = {}) => ({ type: 'glow', x, y, r, color, alpha: alpha * .5, ...o });
export const beam = (x, y, len, w, rot, color, alpha = 1, o = {}) => ({ type: 'beam', x, y, len, w, rot, color, alpha: alpha * .6, ...o });
export function bulbs(pts, t, { color = [1, .85, .45], r = 4, speed = 8, every = 3, emit: em = 3, z } = {}) {
  return pts.map(([x, y], i) => glow(x, y, r, color, ((Math.floor(t * speed) + i) % every === 0 ? 1 : 0.35), { emit: em, z }));
}
// Stars that twinkle (additive glints), deterministic.
export function starsP(t, box, n, seed = 3, o = {}) {
  return emit(t, { kind: 'glint', sky: true, rate: n / 8, loop: 4, life: 4, box, size: [1.5, 3.5], colors: o.colors || ['#ffffff', '#f3efe6'], twinkle: 1.2, fade: [.25, .25], additive: true, emit: 1, z: o.z ?? 3000, seed, alpha: o.alpha ?? .6 });
}
// Drifting dust motes in light (additive dots)
export function dust(t, box, n, o = {}) {
  return emit(t, { kind: 'dot', rate: n / 6, loop: o.loop || 6, life: 6, box, v: o.v || [6, -4], size: [1.2, 3.2], colors: o.colors || ['#fff7d6'], fade: [.3, .3], additive: true, emit: 1.2, alpha: o.alpha ?? .35, z: o.z, zJitter: .5, seed: o.seed || 11, flutter: .3 });
}
// A whole-frame flash (camera flashes, siren washes): returns a grade patch
export function flashAt(t, times, dur = .12, color = [1, 1, 1], amt = .9) {
  let a = 0; for (const f of times) { const k = (t - f) / dur; if (k >= 0 && k <= 1) a = Math.max(a, (1 - k) * (1 - k) * amt); }
  return [...color, a];
}
// Fade in/out at the clip's ends (the player crossfades too; this keeps cuts soft)
export const fadeIO = (t, dur, a = .25, b = .2) => Math.min(1, smooth(t / a), smooth((dur - t) / b));

// A procedural texture helper: draw once
export const tex = (S, key, w, h, draw) => S.canvasTex(key, w, h, draw);

// Comic words ("PEW!", "OOF.", "?"): a fat display face with a dark outline.
export function wordTex(S, key, text, { font = "400 120px Bangers, Impact, sans-serif", fill = '#fde047', stroke = '#3b0d0d', sw = 12, pad = 30 } = {}) {
  const m = document.createElement('canvas').getContext('2d'); m.font = font;
  const w = Math.ceil(m.measureText(text).width) + pad * 2, h = Math.ceil(parseInt(font.match(/(\d+)px/)[1]) * 1.4) + pad;
  return S.canvasTex(key, w, h, g => {
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = sw; g.strokeStyle = stroke; g.strokeText(text, w / 2, h / 2);
    const gr = g.createLinearGradient(0, h * .2, 0, h * .8); gr.addColorStop(0, '#ffffff'); gr.addColorStop(.35, fill); gr.addColorStop(1, fill);
    g.fillStyle = gr; g.fillText(text, w / 2, h / 2);
  });
}
// A speech bubble with a tail (tail: 'l' | 'r' | 'c' at the bottom).
export function bubbleTex(S, key, text, { font = "italic 600 40px Georgia, serif", tail = 'l', bg = '#fffdf5', color = '#1a0f02' } = {}) {
  const m = document.createElement('canvas').getContext('2d'); m.font = font;
  const w = Math.ceil(m.measureText(text).width) + 70, h = 110;
  return S.canvasTex(key, w, h + 30, g => {
    g.fillStyle = 'rgba(0,0,0,.35)'; rr(g, 8, 12, w - 12, h - 8, 34); g.fill();
    g.fillStyle = bg; rr(g, 4, 4, w - 12, h - 10, 34); g.fill();
    const tx = tail === 'l' ? w * .22 : tail === 'r' ? w * .78 : w / 2;
    g.beginPath(); g.moveTo(tx - 16, h - 8); g.lineTo(tx + (tail === 'r' ? 14 : -14), h + 26); g.lineTo(tx + 18, h - 8); g.closePath(); g.fill();
    g.font = font; g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, (w - 8) / 2, (h - 6) / 2);
  });
}
// A pop-in scale for words and bubbles: 0 before t0, overshoot, settle; out after t1.
export const pop = (t, t0, t1 = 1e9, d = .35) => t < t0 ? 0 : t > t1 ? Math.max(0, 1 - (t - t1) / .2) : ease.outBack(clamp((t - t0) / d));
