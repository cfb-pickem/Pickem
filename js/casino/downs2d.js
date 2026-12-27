// js/casino/downs2d.js: Picky Downs drawn on a flat canvas.
//
// Broadcast is the picture for phones without WebGL2, and the base class of the 3D one (downs3d.js), which
// keeps its graphics (the race bug, the lower thirds, the track map, the pins) and replaces the world.
import { oddsText, favoriteOf, raceTime, pos, standings, mulberry32, TRACK_M, lengthsText } from './racingLogic.js';

// ======================= Picky Downs: the broadcast =======================
// What makes a racebook / track feed feel real (research notes, 2026-12-13), and what this draws for each:
//  1. The tote board in the infield: race number, minutes to post, the odds, the money down. The odds here are
//     the card's FIXED prices (that's what pays), so they never fake-flicker; the pools are the real table bets.
//  2. The post parade: the field walks by in post order behind the outrider on a grey pony, one lower third a horse.
//  3. Loading: they walk into the gate one at a time, "the last one in", "the flag is up".
//  4. The bell, the front doors banging open, "And they're off!".
//  5. A tracking camera: side-on, rides with the leaders, widens when the field strings out, tightens late.
//  6. A sense of the track: the inner rail and posts, furlong poles in real colors (red/white quarters, green/white
//     eighths, black/white sixteenths), the far turn bending away from the camera, the stretch with the crowd on the
//     apron, the finish post and the wire. Night racing under the lights.
//  7. Horses that gallop (four-beat transverse gallop, the reach and the fold), jockeys crouched and driving, silks
//     with patterns and caps, saddle towels in the standard post colors (1 red, 2 white, 3 blue, 4 yellow, 5 green,
//     6 black), blinkers on some, socks and blazes.
//  8. Broadcast graphics: the race bug with the running time and the fractions (:22.84, :45.71), distance-to-go
//     captions at the poles, a position tracker and a track map.
//  9. The caller: the gate, every pole, lead changes, "down the stretch they come", the final time.
// 10. The photo: PHOTO lights up, the finish-line camera print, then OFFICIAL and the $2 payout board.
// Sound (opt in, the same switch as the slots): the call to the post, the bell, the gate, the hooves and a crowd
// that builds to the wire, synthesized; the announcer is raceVoice.js. No image files.
export const TOWEL = ['#d32f2f', '#f5f5f5', '#1565c0', '#fdd835', '#2e7d32', '#111111'];
export const TOWEL_INK = ['#ffffff', '#111111', '#ffffff', '#111111', '#ffffff', '#fdd835'];
export const COAT = [   // body, points (lower legs, mane, tail), highlight
  { b: '#7b4421', p: '#1b120c', h: '#b5703f' },   // bay
  { b: '#4f2a16', p: '#120b07', h: '#80502f' },   // dark bay
  { b: '#9c4f1d', p: '#7a3a14', h: '#d0843f' },   // chestnut
  { b: '#8f8f93', p: '#3d3d40', h: '#d4d4d8' },   // grey
  { b: '#2a2220', p: '#0d0a09', h: '#5a4943' },   // black
  { b: '#6b3d22', p: '#23160e', h: '#9a6444' },   // brown
];
const SILK2 = ['#ffffff', '#111111', '#F0C75E', '#1e3a8a', '#b91c1c', '#065f46'];
const PATTERNS = ['sash', 'hoops', 'stars', 'diamond', 'chevron', 'quartered', 'dots', 'braces', 'cross', 'halves'];
const lum = hex => { const n = parseInt(String(hex).slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
export function hashStr(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
// Everything about how a card horse looks, stable for its name: silks, coat, socks, blinkers.
export function looksOf(h, n) {
  const k = hashStr((h && h.name) || n);
  const c1 = (h && h.color) || '#e53935';
  let c2 = SILK2[k % SILK2.length];
  if (Math.abs(lum(c2) - lum(c1)) < 70) c2 = lum(c1) > 140 ? '#111111' : '#ffffff';
  return { c1, c2, pat: PATTERNS[(k >>> 4) % PATTERNS.length], coat: (k >>> 8) % COAT.length,
    socks: (k >>> 12) & 15, blinkers: ((k >>> 16) & 3) === 0, blaze: ((k >>> 18) & 1) === 1, cap: (k >>> 19) & 1 };
}
// The silks as a tiny SVG (the race program shows them next to every name).
export function silksSvg(lk, size = 26) {
  const { c1, c2, pat } = lk;
  const P = {
    sash: `<path d="M7 7 L12 7 L24 25 L19 25 Z" fill="${c2}"/>`,
    hoops: `<rect x="4" y="12" width="20" height="3.2" fill="${c2}"/><rect x="4" y="19" width="20" height="3.2" fill="${c2}"/>`,
    stars: `<circle cx="10" cy="13" r="1.8" fill="${c2}"/><circle cx="18" cy="13" r="1.8" fill="${c2}"/><circle cx="14" cy="20" r="1.8" fill="${c2}"/>`,
    diamond: `<path d="M14 10 L19 17 L14 24 L9 17 Z" fill="${c2}"/>`,
    chevron: `<path d="M5 12 L14 19 L23 12 L23 16 L14 23 L5 16 Z" fill="${c2}"/>`,
    quartered: `<rect x="14" y="7" width="10" height="9" fill="${c2}"/><rect x="4" y="16" width="10" height="9" fill="${c2}"/>`,
    dots: `<circle cx="9" cy="12" r="1.4" fill="${c2}"/><circle cx="15" cy="12" r="1.4" fill="${c2}"/><circle cx="12" cy="17" r="1.4" fill="${c2}"/><circle cx="18" cy="17" r="1.4" fill="${c2}"/><circle cx="9" cy="22" r="1.4" fill="${c2}"/><circle cx="15" cy="22" r="1.4" fill="${c2}"/>`,
    braces: `<rect x="9" y="7" width="2.6" height="18" fill="${c2}"/><rect x="16.4" y="7" width="2.6" height="18" fill="${c2}"/>`,
    cross: `<path d="M5 8 L8 8 L23 24 L20 24 Z M20 8 L23 8 L8 24 L5 24 Z" fill="${c2}"/>`,
    halves: `<rect x="14" y="7" width="10" height="18" fill="${c2}"/>`,
  };
  const sleeve = pat === 'hoops' || pat === 'stars' || pat === 'dots' ? c2 : c1;
  return `<svg class="chr-silk" width="${size}" height="${size}" viewBox="0 0 28 28" aria-hidden="true"><defs><clipPath id="cs${hashStr(c1 + c2 + pat)}"><path d="M8 7 Q14 9 20 7 L23 9 L23 25 L5 25 L5 9 Z"/></clipPath></defs>`
    + `<path d="M8 7 L1.5 14 L4 17 L6 15 Z M20 7 L26.5 14 L24 17 L22 15 Z" fill="${sleeve}" stroke="rgba(0,0,0,.55)" stroke-width=".8"/>`
    + `<path d="M8 7 Q14 9 20 7 L23 9 L23 25 L5 25 L5 9 Z" fill="${c1}" stroke="rgba(0,0,0,.55)" stroke-width=".8"/>`
    + `<g clip-path="url(#cs${hashStr(c1 + c2 + pat)})">${P[pat] || ''}</g>`
    + `<path d="M11 2.5 a3.5 3.5 0 0 1 6 0 L17.5 5 L10.5 5 Z" fill="${lk.cap ? c2 : c1}" stroke="rgba(0,0,0,.55)" stroke-width=".7"/></svg>`;
}

// ---- one horse, side on, facing right. Units: about 0.054 m each; hooves on y = 0; x = 0 under the girth.
const NOSE_U = 36;                 // the nose is this far in front of the anchor
const U_M = 0.054;                 // meters per unit
function legPose(gait, p, off, fore) {
  let q = (p - off) % 1; if (q < 0) q += 1;
  if (gait === 'gallop') {
    const S = 0.3;
    if (q < S) { const u = q / S; return [fore ? 0.55 - 1.2 * u : 0.62 - 1.17 * u, 0]; }
    const u = (q - S) / (1 - S);
    return [(fore ? -0.65 : -0.55) + (fore ? 1.2 : 1.17) * (0.5 - 0.5 * Math.cos(Math.PI * u)), Math.sin(Math.PI * u)];
  }
  if (gait === 'walk') {
    const S = 0.62;
    if (q < S) { const u = q / S; return [0.26 - 0.52 * u, 0]; }
    const u = (q - S) / (1 - S);
    return [-0.26 + 0.52 * (0.5 - 0.5 * Math.cos(Math.PI * u)), Math.sin(Math.PI * u) * 0.75];
  }
  return [fore ? 0.05 + 0.03 * Math.sin(p * 6.28) : -0.03, 0];
}
function leg(g, px, py, a, f, fore, upper, lower, sock) {
  let a1, a2, a3, L1, L2;
  if (fore) { L1 = 9.6; L2 = 8.4; a1 = a; a2 = a - 1.95 * f; a3 = a2 + 0.55 - 1.1 * f; }
  else { L1 = 9; L2 = 9.6; a1 = a - 0.52 + 0.2 * f; a2 = a + 0.28 + 0.95 * f; a3 = a2 + 0.5 - 0.7 * f; }
  const x1 = px + Math.sin(a1) * L1, y1 = py + Math.cos(a1) * L1;
  const x2 = x1 + Math.sin(a2) * L2, y2 = y1 + Math.cos(a2) * L2;
  const x3 = x2 + Math.sin(a3) * 3.3, y3 = y2 + Math.cos(a3) * 3.3;
  g.strokeStyle = upper; g.lineWidth = fore ? 4.4 : 5.2;
  g.beginPath(); g.moveTo(px, py); g.lineTo(x1, y1); g.stroke();
  g.strokeStyle = lower; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineTo(x3, y3); g.stroke();
  if (sock) {
    g.strokeStyle = '#efe9df'; g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(x1 + (x2 - x1) * 0.55, y1 + (y2 - y1) * 0.55); g.lineTo(x2, y2); g.lineTo(x3, y3); g.stroke();
  }
  g.fillStyle = '#17110c';
  g.beginPath(); g.ellipse(x3 + Math.sin(a3) * 0.7, y3 + 0.2, 1.9, 1.25, -a3, 0, 6.283); g.fill();
}
export const mix = (a, b, k) => a + (b - a) * k;
const gradCache = new WeakMap();
function coatGrad(g, coat) {
  let m = gradCache.get(g); if (!m) { m = new Map(); gradCache.set(g, m); }
  if (!m.has(coat)) {
    const c = COAT[coat], gr = g.createLinearGradient(0, -36, 0, -15);
    gr.addColorStop(0, c.h); gr.addColorStop(0.45, c.b); gr.addColorStop(1, c.p === '#7a3a14' ? '#5c2c10' : c.p);
    m.set(coat, gr);
  }
  return m.get(coat);
}
function shadeOf(hex, k = 0.62) {
  const n = parseInt(hex.slice(1), 16), f = c => Math.round(c * k);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
// o: { x, y, sc, p (stride phase 0..1), gait: gallop|walk|stand, lk (looksOf), n (post), push 0..1, whip 0..1,
//      lean (rad), rider: 'jockey'|'outrider', crouch 0..1 }
export function drawHorse(g, o) {
  const lk = o.lk, C = COAT[o.outrider ? 3 : lk.coat], gait = o.gait, p = o.p;
  const gal = gait === 'gallop';
  const bob = gal ? 1.7 * Math.sin(6.283 * (p + 0.12)) : gait === 'walk' ? 0.5 * Math.sin(12.566 * p) : 0;
  g.save();
  g.translate(o.x, o.y); if (o.lean) g.rotate(o.lean); g.scale(o.sc, o.sc);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const offs = gal ? [0, 0.09, 0.27, 0.36] : [0.5, 0, 0.75, 0.25];   // hind far, hind near, fore far, fore near
  const by = -bob;
  // far legs, a shade darker
  const farU = shadeOf(C.b, 0.6), farL = shadeOf(C.p === '#7a3a14' ? C.b : C.p, 0.7);
  let [a, f] = legPose(gait, p, offs[0], false); leg(g, -15, -19 + by, a, f, false, farU, farL, lk.socks & 1);
  [a, f] = legPose(gait, p, offs[2], true); leg(g, 13, -21 + by, a, f, true, farU, farL, lk.socks & 2);
  // tail
  const tw = gal ? Math.sin(6.283 * p) : Math.sin(3.1 * p);
  g.strokeStyle = C.p; g.lineWidth = 3.4;
  g.beginPath(); g.moveTo(-23, -30 + by);
  g.bezierCurveTo(-28, -31 + by, -32, -28 + by + tw * 1.2, gal ? -38 : -31, (gal ? -27 : -16) + by + tw * 2.2); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.moveTo(-24, -29 + by);
  g.bezierCurveTo(-29, -28 + by, -33, -24 + by + tw, gal ? -37 : -29, (gal ? -22 : -13) + by + tw * 2.6); g.stroke();
  // body
  g.fillStyle = coatGrad(g, o.outrider ? 3 : lk.coat);
  g.beginPath();
  g.moveTo(-23, -30 + by);
  g.bezierCurveTo(-19, -35.5 + by, -9, -33.5 + by, -1, -31.8 + by);
  g.bezierCurveTo(5, -31 + by, 8, -34.5 + by, 12, -33.5 + by);
  g.lineTo(18, -27 + by);
  g.bezierCurveTo(21.5, -23 + by, 18.5, -18.5 + by, 14, -17.6 + by);
  g.bezierCurveTo(6, -16.2 + by, -5, -16.4 + by, -11, -18 + by);
  g.bezierCurveTo(-15, -15.5 + by, -21, -16 + by, -24.5, -21 + by);
  g.bezierCurveTo(-26.5, -24 + by, -25.5, -28 + by, -23, -30 + by);
  g.fill();
  // neck and head
  const nk = gal ? 0.5 + 0.1 * Math.sin(6.283 * (p - 0.28)) : gait === 'walk' ? 0.95 + 0.05 * Math.sin(12.566 * p) : 1.0;
  const px = 9 + 15 * Math.cos(nk), py = -33 + by - 14 * Math.sin(nk);
  const ha = gal ? 0.62 + 0.12 * Math.sin(6.283 * (p - 0.28)) : 1.05;
  const ca = Math.cos(ha), sa = Math.sin(ha);
  const hx = (u, v) => px + u * ca - v * sa, hy = (u, v) => py + u * sa + v * ca;
  g.beginPath();
  g.moveTo(7.5, -33.5 + by);
  g.quadraticCurveTo(mix(7.5, px, 0.45), mix(-33.5 + by, py, 0.62) - 2.6, px - 0.5, py - 0.8);
  g.lineTo(hx(2.4, 5), hy(2.4, 5));
  g.quadraticCurveTo(mix(19, hx(2.4, 5), 0.5) + 1.5, mix(-25 + by, hy(2.4, 5), 0.5) + 1.5, 19.5, -24.5 + by);
  g.closePath(); g.fill();
  g.fillStyle = C.b;
  g.beginPath();
  g.moveTo(hx(-1, -1), hy(-1, -1));
  g.bezierCurveTo(hx(5, -2.2), hy(5, -2.2), hx(10.5, -0.2), hy(10.5, -0.2), hx(13.3, 2.4), hy(13.3, 2.4));
  g.bezierCurveTo(hx(14.4, 4.4), hy(14.4, 4.4), hx(12.4, 6.2), hy(12.4, 6.2), hx(10.4, 5.6), hy(10.4, 5.6));
  g.bezierCurveTo(hx(7, 5.6), hy(7, 5.6), hx(3.5, 6.4), hy(3.5, 6.4), hx(1.6, 4.8), hy(1.6, 4.8));
  g.closePath(); g.fill();
  g.beginPath(); g.moveTo(hx(0.4, -0.6), hy(0.4, -0.6)); g.lineTo(hx(-1.6, -4.6), hy(-1.6, -4.6)); g.lineTo(hx(1.9, -1.3), hy(1.9, -1.3)); g.fill();   // ear
  if (lk.blaze && !o.outrider) { g.strokeStyle = '#efe9df'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(hx(6.5, -1.3), hy(6.5, -1.3)); g.lineTo(hx(12.6, 2.4), hy(12.6, 2.4)); g.stroke(); }
  g.fillStyle = '#0b0806'; g.beginPath(); g.arc(hx(4.6, 0.8), hy(4.6, 0.8), 0.75, 0, 6.283); g.fill();
  if (lk.blinkers && !o.outrider) { g.fillStyle = lk.c1; g.beginPath(); g.ellipse(hx(4.4, 0.6), hy(4.4, 0.6), 1.9, 1.5, ha, 0, 6.283); g.fill(); }
  g.strokeStyle = '#2a1a10'; g.lineWidth = 0.7;   // bridle
  g.beginPath(); g.moveTo(hx(0.6, -0.4), hy(0.6, -0.4)); g.lineTo(hx(10.8, 4.8), hy(10.8, 4.8)); g.moveTo(hx(10, 1.4), hy(10, 1.4)); g.lineTo(hx(10.2, 5.6), hy(10.2, 5.6)); g.stroke();
  // mane
  g.strokeStyle = C.p; g.lineWidth = 1.5;
  g.beginPath();
  for (let k = 0; k < 5; k++) {
    const u = 0.15 + k * 0.18, mx = mix(8, px - 0.5, u), my = mix(-34 + by, py - 0.8, u) - 1.4 * Math.sin(Math.PI * u);
    g.moveTo(mx, my); g.lineTo(mx - 2.6 - (gal ? 1.2 * Math.sin(6.283 * p + k) : 0), my + 1.4);
  }
  g.stroke();
  // near legs
  const nearL = C.p === '#7a3a14' ? shadeOf(C.b, 0.85) : C.p;
  [a, f] = legPose(gait, p, offs[1], false); leg(g, -14, -19.5 + by, a, f, false, C.b, nearL, lk.socks & 4);
  [a, f] = legPose(gait, p, offs[3], true); leg(g, 14, -21 + by, a, f, true, C.b, nearL, lk.socks & 8);
  // saddle towel with the post number
  const jy = by + bob * 0.65;   // the rider stays quieter than the horse
  if (!o.outrider) {
    g.fillStyle = TOWEL[o.n - 1];
    g.beginPath(); g.moveTo(-8.5, -34.2 + by); g.lineTo(5, -34.6 + by); g.lineTo(5.6, -26.4 + by); g.lineTo(-8, -26 + by); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 0.6; g.stroke();
    g.fillStyle = TOWEL_INK[o.n - 1]; g.font = "700 7px 'Oswald',sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(o.n), -1.6, -30.1 + by);
  }
  g.fillStyle = '#2b1a10'; g.beginPath(); g.ellipse(-1, -33.6 + by, 6, 1.6, 0, 0, 6.283); g.fill();   // saddle
  // rider
  const cr = o.outrider ? 0 : (o.crouch == null ? (gal ? 1 : 0.15) : o.crouch);
  const pump = gal ? (0.6 + (o.push || 0)) * Math.sin(6.283 * p) : 0;
  const P = (cx, cy, ux, uy) => [mix(ux, cx, cr), mix(uy, cy, cr) + jy];
  const foot = P(2.5, -30.5, 2, -29.5), knee = P(7.5, -37, 4.5, -35), hip = P(-3, -39.5, -2.2, -37.5);
  const sh = P(9 + pump * 0.5, -45, 0.8, -48.5), hd = P(15 + pump * 0.4, -47.6, 2.2, -53), el = P(13.5 + pump, -40.5, 4.5, -42.5), hn = P(20 + pump * 1.6, -37.6, 10, -39.6);
  const c1 = o.outrider ? '#b91c1c' : lk.c1, c2 = o.outrider ? '#111' : lk.c2;
  g.strokeStyle = o.outrider ? '#e7e1d2' : '#f3f1ea'; g.lineWidth = 3.4;   // breeches
  g.beginPath(); g.moveTo(hip[0], hip[1]); g.lineTo(knee[0], knee[1]); g.stroke();
  g.strokeStyle = '#111'; g.lineWidth = 2.7;   // boot
  g.beginPath(); g.moveTo(knee[0], knee[1]); g.lineTo(foot[0], foot[1]); g.stroke();
  // torso (silks)
  const tx = sh[0] - hip[0], ty = sh[1] - hip[1], tl = Math.hypot(tx, ty), nx = -ty / tl * 3.3, ny = tx / tl * 3.3;
  g.beginPath();
  g.moveTo(hip[0] - nx, hip[1] - ny); g.lineTo(sh[0] - nx * 0.9, sh[1] - ny * 0.9);
  g.quadraticCurveTo(sh[0] + tx / tl * 2.2, sh[1] + ty / tl * 2.2, sh[0] + nx, sh[1] + ny);
  g.lineTo(hip[0] + nx * 1.1, hip[1] + ny * 1.1); g.closePath();
  g.fillStyle = c1; g.fill();
  if (!o.outrider && lk.pat) {
    g.save(); g.clip();
    g.translate(hip[0], hip[1]); g.rotate(Math.atan2(ty, tx)); g.fillStyle = c2;
    const L = tl;
    switch (lk.pat) {
      case 'sash': g.beginPath(); g.moveTo(L * 0.25, -4); g.lineTo(L * 0.45, -4); g.lineTo(L * 0.85, 4); g.lineTo(L * 0.65, 4); g.fill(); break;
      case 'hoops': g.fillRect(L * 0.25, -4, 1.6, 8); g.fillRect(L * 0.6, -4, 1.6, 8); break;
      case 'stars': case 'dots': for (const [u, v] of [[0.3, -1.2], [0.55, 1.4], [0.8, -1]]) { g.beginPath(); g.arc(L * u, v, 0.9, 0, 6.283); g.fill(); } break;
      case 'diamond': g.beginPath(); g.moveTo(L * 0.35, 0); g.lineTo(L * 0.55, -2.8); g.lineTo(L * 0.75, 0); g.lineTo(L * 0.55, 2.8); g.fill(); break;
      case 'chevron': g.beginPath(); g.moveTo(L * 0.3, -4); g.lineTo(L * 0.6, 0); g.lineTo(L * 0.3, 4); g.lineTo(L * 0.45, 4); g.lineTo(L * 0.75, 0); g.lineTo(L * 0.45, -4); g.fill(); break;
      case 'quartered': g.fillRect(0, -4, L * 0.5, 4); g.fillRect(L * 0.5, 0, L, 4); break;
      case 'braces': g.fillRect(0, -1.9, L * 1.2, 1); g.fillRect(0, 1.2, L * 1.2, 1); break;
      case 'cross': g.lineWidth = 1.1; g.strokeStyle = c2; g.beginPath(); g.moveTo(L * 0.2, -4); g.lineTo(L * 0.9, 4); g.moveTo(L * 0.2, 4); g.lineTo(L * 0.9, -4); g.stroke(); break;
      case 'halves': g.fillRect(0, 0, L * 1.2, 4); break;
    }
    g.restore();
  }
  g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 0.6;
  g.beginPath(); g.moveTo(hip[0] - nx, hip[1] - ny); g.lineTo(sh[0] - nx * 0.9, sh[1] - ny * 0.9); g.stroke();
  // reins: from the hands to the mouth
  g.strokeStyle = '#3a2516'; g.lineWidth = 0.7;
  g.beginPath(); g.moveTo(hn[0], hn[1]); g.lineTo(hx(10.8, 4.6), hy(10.8, 4.6)); g.stroke();
  // arm (sleeve), glove
  const sleeve = o.outrider ? c1 : (lk.pat === 'hoops' || lk.pat === 'stars' || lk.pat === 'dots' ? c2 : c1);
  g.strokeStyle = sleeve; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(sh[0], sh[1]); g.lineTo(el[0], el[1]); g.lineTo(hn[0], hn[1]); g.stroke();
  g.fillStyle = '#f4f1e8'; g.beginPath(); g.arc(hn[0], hn[1], 1, 0, 6.283); g.fill();
  if (!o.outrider) {   // the stick: carried down the shoulder, cocked and brought down in a drive
    const wa = o.whip > 0 ? -2.3 + 1.6 * o.whip : 2.5;
    g.strokeStyle = '#111'; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(hn[0], hn[1]); g.lineTo(hn[0] + Math.cos(wa) * 9, hn[1] + Math.sin(wa) * 9); g.stroke();
  }
  // helmet + cap, goggles, face
  g.fillStyle = '#e2b48c'; g.beginPath(); g.arc(hd[0] + 1.4, hd[1] + 1.3, 1.7, 0, 6.283); g.fill();
  g.fillStyle = o.outrider ? '#111' : (lk.cap ? c2 : c1);
  g.beginPath(); g.arc(hd[0], hd[1], 3.25, Math.PI * 0.95, Math.PI * 2.25); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 0.6; g.stroke();
  g.fillStyle = '#111'; g.fillRect(hd[0] + 1.6, hd[1] - 0.3, 2.2, 1.1);           // goggles
  g.beginPath(); g.moveTo(hd[0] + 2.2, hd[1] - 1.6); g.lineTo(hd[0] + 4.8, hd[1] - 1.1); g.lineTo(hd[0] + 2.6, hd[1] - 0.6); g.fill();   // peak
  g.restore();
}

// ---- the scene
const OUTRIDER = { c1: '#b91c1c', c2: '#111111', pat: null, coat: 3, socks: 0, blinkers: false, blaze: false, cap: 0 };
const PARK = 1125, BEND = 0.72;            // where the camera parks for the post parade (the tote board is behind it)
const TOTE_M = 1130, LAKE_M = 640, BED_M = 985;
export const zPost = i => 0.08 + i * 0.165;
export const smooth = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const turnOf = m => smooth((m - 380) / 70) * (1 - smooth((m - 760) / 70));
const FURL = { 1000: '5/8', 800: '1/2', 600: '3/8', 400: '1/4', 200: '1/8', 100: '1/16' };
export const clockOf = (plan, seed) => (70 + ((Number(seed) >>> 3) % 180) / 100) / plan.T[plan.order[0] - 1];
export function raceTimeText(s) {
  const m = Math.floor(s / 60), r = (s - m * 60).toFixed(2).padStart(5, '0');
  return m ? `${m}:${r}` : `:${r}`;
}

export class Broadcast {
  constructor(cv) {
    this.cv = cv; this.g = cv.getContext('2d');
    this.W = 0; this.H = 0; this.dpr = 1;
    this.cam = { m: PARK, zoom: 15, bend: 0, v: 0 };
    this.acc = { far: 0, inf: 0, dirt: 0, crowd: 0 };
    this.parts = []; this.lat = null; this.last = 0; this.dt = 1 / 60;
    this.cap = null; this.capKey = '';
  }

  resize() {
    const cv = this.cv, W = cv.clientWidth || 360;
    const H = W <= 480 ? Math.round(W * 0.56) : Math.round(Math.min(W * 0.5, 340));
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    if (W === this.W && H === this.H && dpr === this.dpr) return;
    this.W = W; this.H = H; this.dpr = dpr;
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    this.HOR = Math.round(H * 0.2); this.RAIL = Math.round(H * 0.43); this.NEAR = Math.round(H * 0.87);
    this.build();
  }

  // Everything that doesn't move per frame is painted once per size.
  build() {
    const { W, H, HOR, RAIL, dpr } = this;
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr)); const g = c.getContext('2d'); g.scale(dpr, dpr); return [c, g]; };
    const r = mulberry32(4242);
    // sky and infield base: dusk over the track, the lights already on
    let [c, g] = mk(W, H);
    const sky = g.createLinearGradient(0, 0, 0, HOR + 4);
    sky.addColorStop(0, '#070b1c'); sky.addColorStop(0.55, '#1b2350'); sky.addColorStop(0.85, '#5b3a63'); sky.addColorStop(1, '#c46a45');
    g.fillStyle = sky; g.fillRect(0, 0, W, HOR + 4);
    for (let i = 0; i < 36; i++) { g.fillStyle = `rgba(255,255,255,${(0.2 + r() * 0.6).toFixed(2)})`; g.fillRect(r() * W, r() * HOR * 0.6, 1, 1); }
    const inf = g.createLinearGradient(0, HOR, 0, RAIL);
    inf.addColorStop(0, '#173a26'); inf.addColorStop(1, '#2c6b3c');
    g.fillStyle = inf; g.fillRect(0, HOR, W, H - HOR);
    this.skyC = c;
    // far strip: hills, the tree line, the backstretch barns with their lights, tileable
    const FW = 560, FH = Math.round(H * 0.17);
    [c, g] = mk(FW, FH);
    g.fillStyle = '#20264a';
    g.beginPath(); g.moveTo(0, FH);
    for (let x = 0; x <= FW; x += 20) g.lineTo(x, FH * (0.42 + 0.16 * Math.sin(x / FW * 6.283 * 2) + 0.06 * Math.sin(x / FW * 6.283 * 5)));
    g.lineTo(FW, FH); g.fill();
    g.fillStyle = '#0d1a1d';
    g.beginPath(); g.moveTo(0, FH);
    for (let x = 0; x <= FW; x += 7) g.lineTo(x, FH * (0.62 + 0.1 * Math.sin(x * 0.21) * Math.sin(x * 0.037) + 0.05 * Math.sin(x * 0.9)));
    g.lineTo(FW, FH); g.fill();
    for (let b = 0; b < 5; b++) {
      const bx = 30 + b * 112 + r() * 20, bw = 44 + r() * 26, bh = FH * 0.22;
      g.fillStyle = '#1a1414'; g.fillRect(bx, FH - bh - 2, bw, bh + 2);
      g.fillStyle = '#2a201d'; g.beginPath(); g.moveTo(bx - 3, FH - bh - 1); g.lineTo(bx + bw / 2, FH - bh - 6); g.lineTo(bx + bw + 3, FH - bh - 1); g.fill();
      for (let wx = bx + 4; wx < bx + bw - 3; wx += 7) { g.fillStyle = r() < 0.7 ? 'rgba(255,196,110,.85)' : 'rgba(255,196,110,.2)'; g.fillRect(wx, FH - bh * 0.6, 2.4, 2); }
    }
    this.farC = c; this.FW = FW; this.FH = FH;
    // a soft light, for the lamp banks and the tote
    [c, g] = mk(64, 64);
    const gl = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gl.addColorStop(0, 'rgba(255,240,200,.9)'); gl.addColorStop(0.25, 'rgba(255,220,160,.35)'); gl.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = gl; g.fillRect(0, 0, 64, 64);
    this.glowC = c;
    // dirt: a fine, harrowed surface
    const DW = 256, DH = 128;
    const d = document.createElement('canvas'); d.width = DW * dpr; d.height = DH * dpr;
    const k = d.getContext('2d'); k.scale(dpr, dpr);
    k.fillStyle = '#93673f'; k.fillRect(0, 0, DW, DH);
    for (let i = 0; i < 1400; i++) {
      k.fillStyle = r() < 0.55 ? `rgba(60,36,18,${(0.15 + r() * 0.3).toFixed(2)})` : `rgba(214,170,118,${(0.12 + r() * 0.3).toFixed(2)})`;
      k.fillRect(r() * DW, r() * DH, 0.8 + r() * 1.8, 0.6 + r() * 0.8);
    }
    for (let y = 2; y < DH; y += 5 + r() * 4) { k.fillStyle = 'rgba(70,44,22,.16)'; k.fillRect(0, y, DW, 0.8); k.fillStyle = 'rgba(220,180,130,.08)'; k.fillRect(0, y + 1, DW, 0.7); }
    for (let i = 0; i < 40; i++) { k.fillStyle = 'rgba(60,35,15,.22)'; k.beginPath(); k.ellipse(r() * DW, r() * DH, 1.6, 0.9, 0, 0, 6.283); k.fill(); }
    this.dirtPat = this.g.createPattern(d, 'repeat'); this.DW = DW;
    // the crowd on the apron in the stretch (silhouettes, rim light, phones up)
    const CW = 420, CH = Math.round(H * 0.17);
    [c, g] = mk(CW, CH);
    for (let i = 0; i < 70; i++) {
      const x = (i / 70) * CW + r() * 6, hh = CH * (0.45 + r() * 0.35), w = 7 + r() * 4;
      g.fillStyle = ['#120f14', '#17121a', '#0e0c10', '#1c1520'][i % 4];
      g.beginPath(); g.ellipse(x, CH - hh + w * 0.9 + 4, w * 0.95, hh, 0, Math.PI, 0); g.lineTo(x + w, CH); g.lineTo(x - w, CH); g.fill();
      g.beginPath(); g.arc(x, CH - hh + 1, w * 0.45, 0, 6.283); g.fill();
      g.fillStyle = 'rgba(255,200,120,.35)'; g.fillRect(x - w * 0.4, CH - hh - 2.6, w * 0.8, 1);
      if (r() < 0.25) { g.strokeStyle = '#15111a'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(x + 3, CH - hh + 6); g.lineTo(x + 6, CH - hh - 7); g.stroke(); if (r() < 0.6) { g.fillStyle = 'rgba(210,230,255,.85)'; g.fillRect(x + 5, CH - hh - 11, 2.6, 4); } }
    }
    this.crowdC = c; this.CW = CW; this.CH = CH;
    // lens: a broadcast vignette
    [c, g] = mk(W, H);
    const v = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.42)');
    g.fillStyle = v; g.fillRect(0, 0, W, H);
    this.vigC = c;
    // light on the dirt: darker at the far rail, warm in the near lanes
    this.dirtLight = this.g.createLinearGradient(0, RAIL, 0, this.NEAR);
    this.dirtLight.addColorStop(0, 'rgba(10,6,20,.30)'); this.dirtLight.addColorStop(0.5, 'rgba(0,0,0,0)'); this.dirtLight.addColorStop(1, 'rgba(255,214,160,.08)');
  }

  // ---- camera and projection
  moveCam(m, zoom, bend) {
    const c = this.cam, dm = m - c.m;
    if (Math.abs(dm) < 80) {
      this.acc.far += dm * zoom * 0.045; this.acc.inf += dm * zoom * 0.5;
      this.acc.dirt += dm * zoom * 0.88; this.acc.crowd += dm * zoom * 1.45;
    }
    c.m = m; c.zoom = zoom; c.bend = bend;
  }
  gy(z) { return this.RAIL + (this.NEAR - this.RAIL) * (0.8 * z + 0.2 * z * z); }
  bendAt(x, z) { const dx = (x - this.W / 2) / this.W; return this.cam.bend * dx * dx * this.H * BEND * (1.2 - 0.6 * z); }
  proj(m, z) {
    const c = this.cam, s0 = 0.64 + 0.5 * z;
    const x = this.W / 2 + (m - c.m) * c.zoom * s0;
    const dx = (x - this.W / 2) / this.W, b = c.bend * dx * dx;
    return [x, this.gy(z) - this.bendAt(x, z), s0 * (1 - 0.7 * b)];
  }
  ys(z, x) { return this.gy(z) - this.bendAt(x, z); }
  lx(M, k) { return this.W / 2 + (M - this.cam.m) * this.cam.zoom * k; }   // a landmark at parallax k

  tick(now) { const dt = this.last ? (now - this.last) / 1000 : 1 / 60; this.last = now; this.dt = Math.max(0, Math.min(0.25, dt)); return this.dt; }

  // ---- the world, back to front. S: { horses:[{i,n,lk,m,z,p,gait,push,whip,mine}], gate: -1 | open 0..1, tote, t }
  world(S) {
    const g = this.g, { W, H, HOR, RAIL, NEAR } = this, c = this.cam;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.drawImage(this.skyC, 0, 0, W, H);
    // the far hills and barns
    const fx = -(((this.acc.far % this.FW) + this.FW) % this.FW);
    for (let x = fx; x < W; x += this.FW) g.drawImage(this.farC, x, HOR - this.FH + 3, this.FW, this.FH);
    // the light towers, and their glow
    const TK = 0.22, span = 170;
    for (let M = Math.floor((c.m - W / (c.zoom * TK)) / span) * span; ; M += span) {
      const x = this.lx(M + 40, TK); if (x > W + 40) break; if (x < -40) continue;
      const top = H * 0.03, base = HOR + (RAIL - HOR) * 0.2;
      g.fillStyle = '#2a2d3a'; g.fillRect(x - 1, top + 6, 2, base - top - 6);
      g.fillStyle = '#ffeec8'; g.fillRect(x - 8, top, 16, 6);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.75;
      g.drawImage(this.glowC, x - 26, top - 23, 52, 52); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // infield: mowing stripes, the lake, the flower bed, the tote board
    g.fillStyle = 'rgba(255,255,255,.035)';
    const sw = Math.max(10, 5 * c.zoom * 0.5), so = -(((this.acc.inf % (sw * 2)) + sw * 2) % (sw * 2));
    for (let x = so - sw; x < W + sw; x += sw * 2) { g.beginPath(); g.moveTo(x, HOR); g.lineTo(x + sw, HOR); g.lineTo(x + sw * 1.6, RAIL); g.lineTo(x + sw * 0.6, RAIL); g.fill(); }
    this.lake(); this.bed(); this.tote(S.tote);
    // the hedge behind the inner rail
    g.fillStyle = '#163a22';
    g.beginPath(); g.moveTo(-10, this.ys(-0.07, -10) - 5);
    for (let x = 0; x < W + 34; x += 24) g.lineTo(x, this.ys(-0.07, x) - 5 - 1.5 * Math.sin(x * 0.3 + this.acc.inf * 0.02));
    for (let x = W + 10; x >= -10; x -= 24) g.lineTo(x, this.ys(-0.01, x) + 1);
    g.fill();
    // the racing surface
    const pts = [];
    for (let x = -10; x < W + 30; x += 20) pts.push(x);
    g.beginPath(); g.moveTo(-10, this.ys(0, -10));
    for (const x of pts) g.lineTo(x, this.ys(0, x));
    for (let j = pts.length - 1; j >= 0; j--) g.lineTo(pts[j], this.ys(1.06, pts[j]));
    g.closePath();
    const ds = -this.acc.dirt;
    if (this.dirtPat.setTransform && globalThis.DOMMatrix) this.dirtPat.setTransform(new DOMMatrix([1 / this.dpr, 0, 0, 1 / this.dpr, ds % this.DW, RAIL]));
    g.fillStyle = this.dirtPat; g.fill();
    g.fillStyle = this.dirtLight; g.fill();
    // the hard path along the rail, and the harrow lines
    g.fillStyle = 'rgba(40,20,8,.13)';
    g.beginPath(); g.moveTo(-10, this.ys(0, -10));
    for (const x of pts) g.lineTo(x, this.ys(0, x));
    for (let j = pts.length - 1; j >= 0; j--) g.lineTo(pts[j], this.ys(0.16, pts[j]));
    g.fill();
    g.strokeStyle = 'rgba(255,226,190,.06)'; g.lineWidth = 1;
    g.beginPath();
    for (const z of [0.3, 0.5, 0.7, 0.9]) { g.moveTo(-10, this.ys(z, -10)); for (const x of pts) g.lineTo(x, this.ys(z, x)); }
    g.stroke();
    // apron below the outer rail
    g.fillStyle = '#18331f';
    g.beginPath(); g.moveTo(-10, this.ys(1.06, -10)); for (const x of pts) g.lineTo(x, this.ys(1.06, x)); g.lineTo(W + 10, H); g.lineTo(-10, H); g.fill();
    // inner rail, poles, the finish
    this.rail(-0.015, 3.5, 0.95, false);
    this.poles();
    // things on the track, far to near: gate partitions and horses
    const items = [];
    for (const h of S.horses) items.push({ z: h.z, h });
    if (S.gate >= 0) for (let k = 0; k <= 6; k++) items.push({ z: zPost(k) - 0.0825, part: k });
    items.sort((a, b) => a.z - b.z);
    for (const h of S.horses) this.shadow(h);
    if (S.gate >= 0) this.gateBack(S.gate);
    for (const it of items) { if (it.h) this.horse(it.h, S); else this.partition(it.part, S.gate); }
    if (S.gate >= 0) this.gateFront(S.gate);
    this.particles();
    this.rail(1.08, 3.5, 1.05, true);
    // the crowd on the apron, in the stretch
    const ca = smooth((c.m - 830) / 90);
    if (ca > 0) {
      g.globalAlpha = ca;
      const cx = -(((this.acc.crowd % this.CW) + this.CW) % this.CW);
      for (let x = cx; x < W; x += this.CW) g.drawImage(this.crowdC, x, H - this.CH + 2, this.CW, this.CH);
      g.globalAlpha = 1;
    }
    g.drawImage(this.vigC, 0, 0, W, H);
  }

  rail(z, every, hM, near) {
    const g = this.g, c = this.cam, W = this.W;
    const s0 = 0.64 + 0.5 * z, step = every;
    const m0 = Math.floor((c.m - (W / 2 + 40) / (c.zoom * s0)) / step) * step, m1 = c.m + (W / 2 + 40) / (c.zoom * s0);
    const hh = x => hM * c.zoom * s0 * (1 - 0.7 * c.bend * ((x - W / 2) / W) ** 2);
    g.fillStyle = near ? '#d8d8d2' : '#e9e9e2';
    const pw = Math.max(1, 0.1 * c.zoom * s0);
    const blur = near ? Math.min(4, Math.abs(c.v) * c.zoom * s0 * 0.006) : 0;
    if (blur > 1.5) g.globalAlpha = 0.8;
    for (let m = m0; m < m1; m += step) {
      const [x, y] = this.proj(m, z); const h = hh(x);
      g.fillRect(x - pw / 2 - blur / 2, y - h, pw + blur, h);
    }
    g.globalAlpha = 1;
    g.strokeStyle = near ? '#f3f3ee' : '#f7f7f2'; g.lineWidth = Math.max(1.5, 0.13 * c.zoom * s0);
    g.beginPath();
    for (let x = -10; x < W + 30; x += 20) { const y = this.ys(z, x) - hh(x); x === -10 ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
    if (!near) {   // its shadow on the dirt
      g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 2;
      g.beginPath(); for (let x = -10; x < W + 30; x += 20) { const y = this.ys(z + 0.03, x); x === -10 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
    }
  }

  poles() {
    const g = this.g, c = this.cam, W = this.W;
    for (let k = 0; k <= 12; k++) {
      const M = 1200 - k * 100;
      const [x, y, s] = this.proj(M, -0.035);
      if (x < -30 || x > W + 30) continue;
      const h = (k === 0 ? 4.2 : 3.1) * c.zoom * s, w = Math.max(1.6, 0.14 * c.zoom * s);
      if (k === 0) {   // the finish post and the wire
        g.fillStyle = '#f5f5f0'; g.fillRect(x - w / 2, y - h, w, h);
        g.fillStyle = '#d32f2f'; g.beginPath(); g.arc(x, y - h, w * 2.6, 0, 6.283); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y - h, w * 1.3, 0, 6.283); g.fill();
        const [x2, y2] = this.proj(M, 1.06);
        g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = Math.max(1, 0.06 * c.zoom);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
        continue;
      }
      const cols = k % 4 === 0 ? ['#d32f2f', '#fff'] : k % 2 === 0 ? ['#2e7d32', '#fff'] : ['#111', '#fff'];
      const n = 6, sh = h / n;
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x - w / 2 - 1, y - h - 1, w + 2, h + 1);
      for (let j = 0; j < n; j++) { g.fillStyle = cols[j % 2]; g.fillRect(x - w / 2, y - h + j * sh, w, sh + 0.5); }
    }
    // the starting gate's chute marker, and the stretch's "PICKY DOWNS" banner on the inner rail
  }

  shadow(h) {
    const [x, y, s] = this.proj(h.m - NOSE_U * U_M * 0.85, h.z);
    if (x < -80 || x > this.W + 80) return;
    const sc = this.cam.zoom * s * U_M;
    this.g.fillStyle = 'rgba(10,5,0,.32)';
    this.g.beginPath(); this.g.ellipse(x - 2 * sc, y + 0.5, 21 * sc, 2.8 * sc + 1, 0, 0, 6.283); this.g.fill();
  }

  horse(h, S) {
    const c = this.cam;
    const [x, y, s] = this.proj(h.m - NOSE_U * U_M, h.z);
    if (x < -90 || x > this.W + 90) return;
    const sc = c.zoom * s * U_M;
    const dx = (x - this.W / 2) / this.W;
    const lean = -Math.atan(c.bend * 2 * dx * this.H * BEND * (1.2 - 0.6 * h.z) / this.W) * 0.9;
    if (h.mine) {
      const g = this.g;
      g.strokeStyle = 'rgba(240,199,94,.9)'; g.lineWidth = 2;
      g.beginPath(); g.ellipse(x - 2 * sc, y + 0.5, 24 * sc, 3.6 * sc + 2, 0, 0, 6.283); g.stroke();
    }
    drawHorse(this.g, { x, y, sc, p: h.p, gait: h.gait, lk: h.lk, n: h.n, push: h.push, whip: h.whip, lean, outrider: h.outrider, crouch: h.crouch });
    if (h.dust && h.gait === 'gallop' && sc > 0.25) this.kick(x, y, sc, h);
    h.sx = x; h.sy = y; h.sc = sc;
  }

  // dirt clods and dust behind the hind feet (screen space; the world slides left at the camera's speed)
  kick(x, y, sc, h) {
    if (this.parts.length > 150 || Math.random() > h.dust * this.dt * 22) return;
    const flow = -this.cam.v * this.cam.zoom * (0.64 + 0.5 * h.z);
    const clod = Math.random() < 0.6;
    this.parts.push({ x: x - 14 * sc, y: y - 1, vx: flow * (0.75 + Math.random() * 0.3) - 20 * sc, vy: clod ? -(50 + Math.random() * 90) * sc : -12 * sc,
      g: clod ? 520 * sc : 0, r: clod ? 0.6 + Math.random() * 0.9 * sc : 3 * sc, grow: clod ? 0 : 16 * sc, life: clod ? 0.5 : 0.7, t: 0, clod, gy: y });
  }
  particles() {
    const g = this.g, dt = this.dt;
    this.parts = this.parts.filter(p => (p.t += dt) < p.life);
    for (const p of this.parts) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt; p.r += p.grow * dt;
      if (p.clod && p.y > p.gy) { p.y = p.gy; p.vy *= -0.25; }
      const a = 1 - p.t / p.life;
      if (p.clod) { g.fillStyle = `rgba(70,42,20,${(0.85 * a).toFixed(3)})`; g.fillRect(p.x, p.y, p.r * 1.6, p.r * 1.2); }
      else { g.fillStyle = `rgba(190,150,105,${(0.22 * a).toFixed(3)})`; g.beginPath(); g.arc(p.x, p.y - p.r * 0.6, p.r, 0, 6.283); g.fill(); }
    }
  }
  burst(x, y, sc) {   // the dust at the break
    for (let i = 0; i < 6; i++) this.parts.push({ x: x + (Math.random() - 0.5) * 20 * sc, y, vx: 30 * sc * (Math.random() - 0.2), vy: -8 * sc, g: 0, r: 4 * sc, grow: 30 * sc, life: 0.9, t: 0, clod: false, gy: y });
  }

  // ---- the starting gate (stalls across the track at m = 0)
  gateGeo(k) { const z = zPost(k) - 0.0825; return { z, back: this.proj(-3.6, z), front: this.proj(0.5, z) }; }
  gateBack() {
    const g = this.g, c = this.cam;
    const a = this.proj(-3.6, 0.0), b = this.proj(-3.6, 1.0);
    if (Math.max(a[0], b[0]) < -60 || Math.min(a[0], b[0]) > this.W + 60) return;
    // the back frame
    g.strokeStyle = '#1d4f31'; g.lineWidth = Math.max(2, 0.16 * c.zoom);
    g.beginPath(); g.moveTo(a[0], a[1] - 2.7 * c.zoom * a[2]); g.lineTo(b[0], b[1] - 2.7 * c.zoom * b[2]); g.stroke();
  }
  partition(k, open) {
    const g = this.g, c = this.cam, G = this.gateGeo(k);
    const [bx, by, bs] = G.back, [fx, fy, fs] = G.front;
    if (Math.max(bx, fx) < -40 || Math.min(bx, fx) > this.W + 40) return;
    const hb = 1.55 * c.zoom * bs, hf = 1.55 * c.zoom * fs, top = 2.7 * c.zoom;
    // the padded side panel
    g.fillStyle = k === 0 || k === 6 ? '#1f5a37' : '#2d7047';
    g.beginPath(); g.moveTo(bx, by - 0.25 * c.zoom * bs); g.lineTo(fx, fy - 0.25 * c.zoom * fs); g.lineTo(fx, fy - hf); g.lineTo(bx, by - hb); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.stroke();
    g.fillStyle = 'rgba(255,255,255,.12)';
    g.beginPath(); g.moveTo(bx, by - hb); g.lineTo(fx, fy - hf); g.lineTo(fx, fy - hf + 2); g.lineTo(bx, by - hb + 2); g.fill();
    // posts up to the top frame
    g.fillStyle = '#174a2c';
    g.fillRect(bx - 1.5, by - top * bs, 3, top * bs); g.fillRect(fx - 1.5, fy - top * fs, 3, top * fs);
    g.strokeStyle = '#174a2c'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(bx, by - top * bs); g.lineTo(fx, fy - top * fs); g.stroke();
  }
  gateFront(open) {
    const g = this.g, c = this.cam;
    const a = this.proj(0.5, 0), b = this.proj(0.5, 1.0);
    if (Math.max(a[0], b[0]) < -60 || Math.min(a[0], b[0]) > this.W + 60) return;
    // the front doors: edge-on bars when shut, leaves swung forward when open
    for (let k = 0; k < 6; k++) {
      const z = zPost(k), [x, y, s] = this.proj(0.5, z), h0 = 0.35 * c.zoom * s, h1 = 1.6 * c.zoom * s;
      if (open <= 0) {
        g.fillStyle = '#1f5a37'; g.fillRect(x - 1.8, y - h1, 3.6, h1 - h0);
        g.fillStyle = '#e8e8e0'; g.fillRect(x - 1.8, y - h1, 3.6, 2);
      } else {
        const sw = Math.sin(Math.min(1, open) * Math.PI / 2);
        for (const side of [-1, 1]) {
          const zz = z + side * 0.05, [x1, y1, s1] = this.proj(0.5, zz), [x2, y2, s2] = this.proj(0.5 + 0.9 * sw, zz + side * 0.035 * (1 - sw));
          g.fillStyle = side < 0 ? '#1a4d2f' : '#24653f';
          g.beginPath(); g.moveTo(x1, y1 - 0.45 * c.zoom * s1); g.lineTo(x2, y2 - 0.45 * c.zoom * s2); g.lineTo(x2, y2 - 1.45 * c.zoom * s2); g.lineTo(x1, y1 - 1.45 * c.zoom * s1); g.fill();
          g.strokeStyle = '#e8e8e0'; g.lineWidth = 1; g.beginPath(); g.moveTo(x1, y1 - 1.45 * c.zoom * s1); g.lineTo(x2, y2 - 1.45 * c.zoom * s2); g.lineTo(x2, y2 - 0.45 * c.zoom * s2); g.stroke();
        }
      }
    }
    // the top frame with the stall numbers and the gate's name
    const top = 2.7 * c.zoom;
    g.strokeStyle = '#16452a'; g.lineWidth = Math.max(3, 0.22 * c.zoom);
    g.beginPath(); g.moveTo(a[0], a[1] - top * a[2]); g.lineTo(b[0], b[1] - top * b[2]); g.stroke();
    g.font = `700 ${Math.max(7, Math.round(0.42 * c.zoom))}px 'Oswald',sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let k = 0; k < 6; k++) {
      const [x, y, s] = this.proj(0.5, zPost(k)), yy = y - top * s - 0.42 * c.zoom * s, w = 0.62 * c.zoom * s;
      g.fillStyle = TOWEL[k]; g.fillRect(x - w / 2, yy - w * 0.45, w, w * 0.9);
      g.fillStyle = TOWEL_INK[k]; g.fillText(String(k + 1), x, yy + 0.5);
    }
    const [nx, ny, ns] = this.proj(-1.6, 1.02);
    g.fillStyle = '#0c2a18'; const bw = 3.6 * c.zoom * ns, bh = 0.5 * c.zoom * ns;
    g.fillRect(nx - bw / 2, ny - top * ns - bh * 0.2, bw, bh);
    g.fillStyle = '#F0C75E'; g.font = `600 ${Math.max(6, Math.round(bh * 0.72))}px 'Oswald',sans-serif`;
    g.fillText('PICKY DOWNS', nx, ny - top * ns + bh * 0.3);
  }

  // ---- infield landmarks
  lake() {
    const g = this.g, { W, HOR, RAIL } = this, x = this.lx(LAKE_M, 0.4);
    const rx = W * 0.6, ry = (RAIL - HOR) * 0.2, y = HOR + (RAIL - HOR) * 0.45;
    if (x + rx < 0 || x - rx > W) return;
    g.fillStyle = '#0f2340'; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 6.283); g.fill();
    g.strokeStyle = 'rgba(255,214,150,.35)'; g.lineWidth = 1;
    g.beginPath();
    for (let k = -4; k <= 4; k++) { const lx = x + k * rx * 0.2, w = 6 + 4 * Math.sin(this.last / 300 + k); g.moveTo(lx - w, y + (k % 2) * 2); g.lineTo(lx + w, y + (k % 2) * 2); }
    g.stroke();
    // the fountain
    const t = this.last / 1000;
    g.strokeStyle = 'rgba(220,235,255,.55)'; g.lineWidth = 1.2;
    g.beginPath();
    for (let k = -3; k <= 3; k++) { const hh = ry * (2.2 + 0.25 * Math.sin(t * 3 + k)); g.moveTo(x, y); g.quadraticCurveTo(x + k * 3, y - hh * 1.6, x + k * 6, y - 1); }
    g.stroke();
  }
  bed() {
    const g = this.g, { W, HOR, RAIL } = this, x = this.lx(BED_M, 0.45);
    if (x < -W * 0.4 || x > W * 1.4) return;
    const y = HOR + (RAIL - HOR) * 0.62, rw = W * 0.34;
    g.fillStyle = '#123a20'; g.beginPath(); g.ellipse(x, y, rw, (RAIL - HOR) * 0.13, 0, 0, 6.283); g.fill();
    g.save(); g.translate(x, y + 1); g.scale(1, 0.42);
    g.fillStyle = '#f3efe2'; g.font = `700 ${Math.round(Math.min(rw * 0.2, 30))}px 'Oswald',sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('PICKY DOWNS', 0, 0); g.restore();
  }
  // The tote board. T: { race, right (top-right text), lamp ('PHOTO'|'OFFICIAL'|''), cols: [{n, top, bot}], foot }
  tote(T) {
    if (!T) return;
    const g = this.g, { W, HOR, RAIL, H } = this;
    const bw = Math.min(W * 0.56, 290), bh = Math.min(H * 0.3, 92), x = this.lx(TOTE_M, 0.38) - bw / 2;
    if (x > W || x + bw < 0) return;
    const y = HOR + (RAIL - HOR) * 0.72 - bh;
    g.fillStyle = '#1b1b20'; g.fillRect(x + bw * 0.2, y + bh, 4, RAIL - y - bh); g.fillRect(x + bw * 0.8 - 4, y + bh, 4, RAIL - y - bh);
    g.fillStyle = '#0c0c10'; g.fillRect(x - 3, y - 3, bw + 6, bh + 6);
    g.strokeStyle = '#8a6a1f'; g.lineWidth = 1.5; g.strokeRect(x - 3, y - 3, bw + 6, bh + 6);
    g.fillStyle = '#050507'; g.fillRect(x, y, bw, bh);
    const fs = Math.max(7, Math.round(bh * 0.15));
    g.textBaseline = 'middle';
    g.font = `600 ${fs}px 'Oswald',sans-serif`;
    g.fillStyle = '#F0C75E'; g.textAlign = 'left'; g.fillText(T.race, x + 5, y + fs * 0.85);
    g.fillStyle = '#ffb02e'; g.textAlign = 'right'; g.fillText(T.right, x + bw - 5, y + fs * 0.85);
    const cw = (bw - 8) / 6, rowY = y + bh * 0.47;
    g.textAlign = 'center';
    T.cols.forEach((col, i) => {
      const cx = x + 4 + cw * (i + 0.5), w = Math.min(cw * 0.6, fs * 1.4);
      g.fillStyle = TOWEL[col.n - 1]; g.fillRect(cx - w / 2, rowY - fs * 0.62, w, fs * 1.24);
      g.fillStyle = TOWEL_INK[col.n - 1]; g.font = `700 ${fs}px 'Oswald',sans-serif`; g.fillText(String(col.n), cx, rowY + 0.5);
      g.fillStyle = col.hot ? '#fff3c4' : '#ffb02e'; g.font = `600 ${fs}px ui-monospace,Menlo,monospace`; g.fillText(col.bot, cx, rowY + fs * 1.45);
    });
    if (T.foot) { g.fillStyle = '#ffcf6e'; g.font = `600 ${Math.round(fs * 0.9)}px 'Oswald',sans-serif`; g.fillText(T.foot, x + bw / 2, y + bh - fs * 0.6); }
    if (T.lamp) {
      const on = T.lamp === 'OFFICIAL' || Math.floor(this.last / 280) % 2 === 0;
      g.fillStyle = on ? (T.lamp === 'PHOTO' ? '#ff3b30' : '#16a34a') : '#3a1010';
      const lw = bw * 0.34; g.fillRect(x + bw / 2 - lw / 2, y - fs * 1.5, lw, fs * 1.25);
      g.fillStyle = '#fff'; g.font = `700 ${fs}px 'Oswald',sans-serif`; g.fillText(T.lamp, x + bw / 2, y - fs * 0.86);
    }
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.18; g.drawImage(this.glowC, x - 10, y - 10, bw + 20, bh + 20); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // ---- broadcast graphics
  panel(x, y, w, h, a = 0.8) { const g = this.g; g.fillStyle = `rgba(6,8,12,${a})`; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 4) : g.rect(x, y, w, h); g.fill(); }
  bug(line1, line2, line3) {
    const g = this.g, W = this.W, small = W < 420;
    const f1 = small ? 8 : 10, f2 = small ? 13 : 16;
    g.font = `600 ${f1}px 'Oswald',sans-serif`;
    g.font = `600 ${f2}px ui-monospace,Menlo,monospace`; const w2 = g.measureText(line2).width;
    g.font = `600 ${f1}px ui-monospace,Menlo,monospace`; const w3 = line3 && line3.trim() ? g.measureText(line3).width + 8 : 0;
    g.font = `600 ${f1}px 'Oswald',sans-serif`;
    const w = Math.max(g.measureText(line1).width + 14, small ? 98 : 124, w2 + w3 + 14);
    const h = f1 + f2 + 10;
    this.panel(5, 5, w, h, 0.78);
    g.fillStyle = '#F0C75E'; g.fillRect(5, 5, 3, h);
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillStyle = '#cbd5e1'; g.fillText(line1, 12, 8);
    g.fillStyle = '#fff'; g.font = `600 ${f2}px ui-monospace,Menlo,monospace`; g.fillText(line2, 12, 9 + f1);
    if (w3) { g.fillStyle = '#ffcf6e'; g.font = `600 ${f1}px ui-monospace,Menlo,monospace`; g.textBaseline = 'alphabetic'; g.fillText(line3, 12 + w2 + 8, 9 + f1 + f2 * 0.82); }
  }
  // the lower third: a gold bar and a dark plate
  third(title, sub, a = 1, sw) {
    if (a <= 0) return;
    const g = this.g, { W, H } = this, small = W < 420;
    const f1 = small ? 13 : 17, f2 = small ? 9 : 11;
    g.globalAlpha = a;
    g.font = `600 ${f1}px 'Oswald',sans-serif`;
    const tw = Math.max(g.measureText(title).width, (g.font = `500 ${f2}px 'Oswald',sans-serif`, g.measureText(sub || '').width));
    const w = Math.min(W - 16, tw + (sw ? 40 : 22)), h = sub ? f1 + f2 + 12 : f1 + 10, x = 8, y = H - h - 10;
    this.panel(x, y, w, h, 0.84);
    g.fillStyle = '#F0C75E'; g.fillRect(x, y + h - 3, w, 3);
    let tx = x + 10;
    if (sw) {
      const s = f1 + 2;
      g.fillStyle = TOWEL[sw - 1]; g.fillRect(tx, y + 5, s, s);
      g.fillStyle = TOWEL_INK[sw - 1]; g.font = `700 ${f1}px 'Oswald',sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(sw), tx + s / 2, y + 5 + s / 2 + 0.5); tx += s + 7;
    }
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillStyle = '#fff'; g.font = `600 ${f1}px 'Oswald',sans-serif`; g.fillText(title, tx, y + 4);
    if (sub) { g.fillStyle = '#F0C75E'; g.font = `500 ${f2}px 'Oswald',sans-serif`; g.fillText(sub, tx, y + 6 + f1); }
    g.globalAlpha = 1;
  }
  caption(text, a) {   // a centered pill near the top: poles and sections
    if (a <= 0) return;
    const g = this.g, small = this.W < 420, f = small ? 10 : 12;
    g.globalAlpha = a; g.font = `600 ${f}px 'Oswald',sans-serif`;
    const w = g.measureText(text).width + 16, x = this.W / 2 - w / 2 + (small ? 18 : 0), y = small ? 36 : 44;
    this.panel(x, y, w, f + 8, 0.7);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x + w / 2, y + (f + 8) / 2 + 0.5);
    g.globalAlpha = 1;
  }
  // the running order along the bottom, first to last, each with the odds he went off at (what a win ticket pays). The favorite's are gold.
  running(v, st, mine, a = 1) {
    const g = this.g, free = this.W - 62, w = Math.min(62, free / 6), h = 18, y = this.H - h - 8, fav = favoriteOf(v.horses); if (a <= 0) return;
    if (this.runKey !== v.race_no) { this.runKey = v.race_no; this.runX = {}; }
    g.save(); g.globalAlpha = a; this.panel(6, y, w * 6 + 2, h, .74); g.textBaseline = 'middle';
    st.forEach((n, r) => {
      const c = v.horses[n - 1], X = this.runX[n] = this.runX[n] == null ? r : r + (this.runX[n] - r) * Math.exp(-this.dt * 9), x = 8 + X * w;   // they slide past each other
      g.fillStyle = TOWEL[n - 1]; g.fillRect(x, y + 2, 14, 14); if (mine.has(n)) { g.strokeStyle = '#F0C75E'; g.lineWidth = 1.5; g.strokeRect(x - .25, y + 1.75, 14.5, 14.5); }
      g.fillStyle = TOWEL_INK[n - 1]; g.textAlign = 'center'; g.font = "700 10px 'Oswald',sans-serif"; g.fillText(String(n), x + 7, y + 9.5);
      g.textAlign = 'left'; g.fillStyle = n === fav ? '#ffcf6e' : '#dfe3e8'; g.font = `${n === fav ? 700 : 500} 10.5px 'Oswald',sans-serif`; g.fillText(oddsText(c.num, c.den), x + 18, y + 9.5, w - 20);
    });
    g.restore();
  }
  // the track map: three quarters of the oval from the backstretch chute to the wire
  map(fr, mine) {
    const g = this.g, W = this.W, mw = Math.min(96, W * 0.27), mh = mw * 0.42, ox = W - mw - 6, oy = 6;
    const r = mh / 2 - 4, Ls = mw - 2 * r - 10, cx = ox + mw / 2, cy = oy + mh / 2, P = 2 * Ls + 2 * Math.PI * r;
    const at = q => {
      let s = ((q % 1) + 1) % 1 * P;
      if (s < Ls) return [cx - Ls / 2 + s, cy + r];
      s -= Ls;
      if (s < Math.PI * r) { const a = s / r; return [cx + Ls / 2 + Math.sin(a) * r, cy + Math.cos(a) * r]; }
      s -= Math.PI * r;
      if (s < Ls) return [cx + Ls / 2 - s, cy - r];
      s -= Ls; const a = s / r; return [cx - Ls / 2 - Math.sin(a) * r, cy - Math.cos(a) * r];
    };
    const qF = (Ls * 0.8) / P, qS = qF - 0.75;
    this.panel(ox - 3, oy - 3, mw + 6, mh + 6, 0.62);
    g.fillStyle = '#1f4d2c'; g.beginPath(); g.ellipse(cx, cy, Ls / 2 + r - 3, r - 3, 0, 0, 6.283); g.fill();
    g.strokeStyle = '#a77a4c'; g.lineWidth = 4.5; g.beginPath();
    for (let k = 0; k <= 48; k++) { const [x, y] = at(k / 48); k ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.closePath(); g.stroke();
    const [fx, fy] = at(qF); g.fillStyle = '#fff'; g.fillRect(fx - 0.75, fy - 4, 1.5, 8);
    for (let i = 5; i >= 0; i--) {
      const [x, y] = at(qS + 0.75 * Math.min(fr[i], 1.04));
      g.fillStyle = TOWEL[i]; g.strokeStyle = mine.has(i + 1) ? '#F0C75E' : 'rgba(0,0,0,.8)'; g.lineWidth = mine.has(i + 1) ? 1.8 : 0.8;
      g.beginPath(); g.arc(x, y + (i - 2.5) * 0.5, mine.has(i + 1) ? 3.2 : 2.5, 0, 6.283); g.fill(); g.stroke();
    }
  }
  pin(h) {   // YOU over my horse
    if (h.sx == null || h.sx < -20 || h.sx > this.W + 20) return;
    const g = this.g, x = h.sx - 18 * h.sc, top = h.sy - 60 * h.sc - 8;
    g.fillStyle = '#F0C75E'; g.strokeStyle = '#111'; g.lineWidth = 1;
    g.beginPath(); g.roundRect ? g.roundRect(x - 14, top - 10, 28, 12, 3) : g.rect(x - 14, top - 10, 28, 12); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(x - 3, top + 2); g.lineTo(x + 3, top + 2); g.lineTo(x, top + 6); g.fill();
    g.fillStyle = '#111'; g.font = "700 9px 'Oswald',sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('YOU', x, top - 3.5);
  }
  flash(a, color = '255,255,255') { if (a > 0) { this.g.fillStyle = `rgba(${color},${a.toFixed(3)})`; this.g.fillRect(0, 0, this.W, this.H); } }

  // ======== scenes ========
  field(v) {
    if (this._fv !== v.horses) { this._fv = v.horses; this._lk = v.horses.map((h, i) => looksOf(h, i + 1)); }
    return this._lk;
  }
  pins(hs) { for (const h of hs) if (h.mine) this.pin(h); }

  // Betting open: the post parade in front of the tote board, behind the outrider's grey pony.
  // info: { mine: Set, tote, bug: [l1, l2] }
  paradeScene(v, now, info) {
    this.tick(now);
    const lk = this.field(v), W = this.W;
    this.moveCam(PARK + Math.sin(now / 9000) * 1.2, W <= 480 ? 17 : 21, 0); this.cam.v = 0;
    const ts = now / 1000, speed = 1.6, gap = 6.2, L = 74, hs = [];
    for (let k = 0; k < 7; k++) {
      const m = PARK - L / 2 + ((((ts * speed - k * gap) % L) + L) % L);
      const out = k === 0;
      hs.push({ i: k - 1, n: k, lk: out ? OUTRIDER : lk[k - 1], m, z: out ? 0.58 : 0.5 + (k % 2) * 0.05,
        p: (m / 1.9 + k * 0.31) % 1, gait: 'walk', outrider: out, mine: !out && info.mine.has(k), crouch: 0.12 });
    }
    this.world({ horses: hs, gate: -1, tote: info.tote });
    this.pins(hs);
    if (W > 480) this.bug(...info.bug);   // a phone reads the race and the minutes to post off the tote board
    // the lower third follows the horse nearest the middle of the shot
    let best = null, bd = 1e9;
    for (const h of hs) { if (h.outrider || h.sx == null) continue; const d = Math.abs(h.sx - W * 0.45); if (d < bd) { bd = d; best = h; } }
    if (best && bd < W * 0.4) {
      const c = v.horses[best.n - 1];
      this.third(c.name.toUpperCase(), `Morning line ${oddsText(c.num, c.den)}${best.mine ? ' · YOUR TICKET' : ''}`, Math.min(1, (W * 0.4 - bd) / (W * 0.12)), best.n);
    }
  }

  // The first seconds of the racing phase: loading, the flag, the bell.
  gateScene(v, now, tw, intro, info) {
    this.tick(now);
    const lk = this.field(v), u = Math.min(1, tw / intro);
    this.moveCam(-9.5 + 2.5 * smooth(u), (this.W <= 480 ? 14 : 17) + 2 * smooth(u), 0); this.cam.v = 0;
    const hs = [];
    for (let i = 0; i < 6; i++) {
      const st = 0.2 + i * 0.4, k = Math.max(0, Math.min(1, (tw - st) / 1.15));
      const m = mix(-9.5, 0.15, smooth(k));
      hs.push({ i, n: i + 1, lk: lk[i], m, z: zPost(i), p: k > 0 && k < 1 ? (m / 1.4) % 1 : (now / 2600 + i * 0.2) % 1,
        gait: k > 0 && k < 1 ? 'walk' : 'stand', mine: info.mine.has(i + 1), crouch: k >= 1 ? 0.55 : 0.2 });
    }
    this.world({ horses: hs, gate: 0, tote: info.tote });
    this.pins(hs);
    const flag = tw > intro - 1.1;
    this.bug(`RACE ${v.race_no} · 6 FURLONGS · DIRT`, flag ? 'FLAG IS UP' : 'LOADING', '');
    if (tw < 2.4) this.third(`RACE ${v.race_no} AT PICKY DOWNS`, "Six furlongs on the dirt. They're loading.", Math.min(1, tw / 0.3, (2.4 - tw) / 0.3));
    else if (flag) this.third('THE FLAG IS UP', 'All in line...', Math.min(1, (tw - intro + 1.1) / 0.2));
  }

  // The race itself. A: the anim state (lateral lanes, clock, fractions, my horses).
  raceScene(v, now, rt, A, plan) {
    const dt = this.tick(now), lk = this.field(v), W = this.W, c = this.cam;
    const t0 = plan.T[plan.order[0] - 1], hold = plan.hold || 0;
    const t = raceTime(plan, Math.min(rt, plan.total)), wire = A.wire || t0;
    const photo = hold > 0 && t >= t0 && t < t0 + 1e-6;
    const m = [], fr = [], sp = [];
    for (let i = 0; i < 6; i++) {
      fr[i] = pos(plan, i, t); m[i] = fr[i] * TRACK_M;
      sp[i] = t > 0 ? (pos(plan, i, t + 0.05) - pos(plan, i, Math.max(0, t - 0.05))) / (t > 0.05 ? 0.1 : t + 0.05) * TRACK_M : 0;
    }
    if (!A.lat) A.lat = [0, 1, 2, 3, 4, 5].map(zPost);
    if (!photo) this.lateral(A, m, t, dt);
    const st = standings(plan, t), lead = m[st[0] - 1];
    // camera: the leaders plus my horse when it's in it
    const focus = st.slice(0, 3).map(n => m[n - 1]);
    for (const n of A.horsesMine) if (lead - m[n - 1] < 28) focus.push(m[n - 1]);
    const lo = Math.min(...focus), span = lead - lo + 5.5;
    const zmax = W <= 480 ? 24 : 29;
    let zT = Math.max(10, Math.min(zmax, (W * 0.84) / (span + 2.6)));
    let mT = (lead + lo) / 2 + 0.8;
    const vT = sp[st[0] - 1] * (t > t0 + 0.5 ? 0.9 : 0.98);
    if (rt < 1.4) zT = mix(c.zoom, zT, smooth(rt / 1.4));
    c.v += (vT - c.v) * (1 - Math.exp(-dt * 3));
    const nm = Math.abs(mT - c.m) > 60 ? mT : c.m + c.v * dt + (mT - c.m) * (1 - Math.exp(-dt * 2.4));
    const nz = c.zoom + (zT - c.zoom) * (1 - Math.exp(-dt * 1.3));
    const nb = c.bend + (turnOf(nm) * 0.95 - c.bend) * (1 - Math.exp(-dt * 2));
    this.moveCam(nm, nz, nb);
    if (rt > 0.05 && !A.dusted) { A.dusted = true; for (let i = 0; i < 6; i++) { const [x, y, s] = this.proj(0.8, zPost(i)); if (rt < 1 && s > 0) this.burst(x, y, c.zoom * s * U_M); } }
    const hs = [];
    const beat = now / 1000;
    for (let i = 0; i < 6; i++) {
      const done = t >= plan.T[i], rank = st.indexOf(i + 1);
      const drive = m[i] > 930 && !done ? 1 : 0;
      const whip = drive && rank < 3 ? Math.max(0, Math.sin(beat * 6.283 * 1.6 + i * 1.7)) : 0;
      hs.push({ i, n: i + 1, lk: lk[i], m: m[i], z: A.lat[i], p: ((m[i] / 7.2 + i * 0.23) % 1 + 1) % 1, gait: rt > 0 ? 'gallop' : 'stand',
        push: drive ? 0.9 : m[i] > 800 ? 0.4 : 0, whip, mine: A.horsesMine.has(i + 1), dust: photo ? 0 : Math.min(1, sp[i] / 18), crouch: 1 });
    }
    const T = A.tote(t, rt, photo);
    if (photo) { this.photoPrint(v, plan, hs, rt - wire, A); return; }
    this.world({ horses: hs, gate: rt < 9 ? Math.min(1, rt / 0.18) : -1, tote: T });
    this.pins(hs);
    // graphics
    const clock = Math.min(t, t0) * A.clock;
    const fr3 = A.fracs.filter(f => t >= f.t).map(f => raceTimeText(f.s)).join('  ');
    this.bug(`RACE ${v.race_no} · 6 FURLONGS`, raceTimeText(t > t0 ? t0 * A.clock : clock), fr3 || ' ');
    this.map(fr, A.horsesMine);
    const cap = A.caps.find(e => lead >= e.m && lead < e.m + 38);
    if (cap) this.caption(cap.text, Math.min(1, (lead - cap.m) / 6, (cap.m + 38 - lead) / 6));
    if (rt > 1.8 && t < t0) this.running(v, st, A.horsesMine, Math.min(1, (rt - 1.8) / .3));
    if (rt < 1.8) this.third("AND THEY'RE OFF!", `Race ${v.race_no} · six furlongs`, Math.min(1, rt / 0.15, (1.8 - rt) / 0.3));
    else if (t > t0 + 0.05) {
      const w = plan.order[0], h = v.horses[w - 1];
      this.third(`${h.name.toUpperCase()} WINS`, `Final time ${raceTimeText(t0 * A.clock)} · ${oddsText(h.num, h.den)}`, Math.min(1, (t - t0) / 0.3), w);
    }
    if (rt > wire + hold && rt < wire + hold + 0.25 && hold) this.flash(1 - (rt - wire - hold) / 0.25);
  }

  // The finish-line camera: a sepia print, the wire, the margin.
  photoPrint(v, plan, hs, u, A) {
    const g = this.g, { W, H } = this, keep = { ...this.cam };
    if (u < 0.2) {   // the flash of the camera first, over the live shot
      this.world({ horses: hs, gate: -1, tote: A.tote(plan.T[plan.order[0] - 1], 0, true) });
      this.flash(0.9 * (1 - u / 0.2));
      return;
    }
    const [w, sec] = plan.order;
    const mid = (hs[w - 1].m + hs[sec - 1].m) / 2;
    this.cam.m = Math.min(mid, TRACK_M) - 1.6; this.cam.zoom = W / 12; this.cam.bend = 0; this.cam.v = 0;
    this.world({ horses: hs.map(h => ({ ...h, dust: 0, mine: false })), gate: -1, tote: null });
    g.globalCompositeOperation = 'color'; g.fillStyle = '#8a6a44'; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(245,232,205,.18)'; g.fillRect(0, 0, W, H);
    const [wx] = this.proj(TRACK_M, 0.5);
    g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(wx, 0); g.lineTo(wx, H); g.stroke();
    // the print's border and caption strip
    g.strokeStyle = '#f5efe0'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6);
    const small = W < 420, f = small ? 10 : 12;
    g.fillStyle = 'rgba(20,16,10,.85)'; g.fillRect(6, 6, W - 12, f + 8);
    g.fillStyle = '#f5efe0'; g.font = `600 ${f}px 'Oswald',sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(`PHOTO FINISH · RACE ${v.race_no} · PICKY DOWNS`, 12, 6 + (f + 8) / 2);
    for (let k = 0; k < W; k += 12) { g.fillStyle = 'rgba(20,16,10,.6)'; g.fillRect(k, f + 14, 1, k % 60 ? 3 : 6); }
    const on = Math.floor(u / 0.28) % 2 === 0;
    g.fillStyle = on ? '#ff3b30' : '#5a1310'; g.fillRect(W - 66, 6, 60, f + 8);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText('PHOTO', W - 36, 6 + (f + 8) / 2);
    if (u > 1.05) {
      const k = Math.min(1, (u - 1.05) / 0.2), margin = lengthsText(Math.max(0, pos(plan, w - 1, plan.T[w - 1]) - pos(plan, sec - 1, plan.T[w - 1])));
      this.third(`#${w} BY ${margin.toUpperCase()}`, `over #${sec} ${v.horses[sec - 1].name}`, k, w);
    }
    Object.assign(this.cam, keep);
  }

  // After the wire: they gallop out and pull up, the camera stays on the winner, OFFICIAL on the board.
  finaleScene(v, now, F, plan, A) {
    const dt = this.tick(now), lk = this.field(v), W = this.W, c = this.cam;
    const u = (now - F.start) / 1000, w = plan.order[0], hs = [];
    for (let i = 0; i < 6; i++) {
      const sp = F.v0[i] * Math.exp(-u / 1.7);
      const m = F.m0[i] + F.v0[i] * 1.7 * (1 - Math.exp(-u / 1.7));
      const gait = sp > 6 ? 'gallop' : sp > 0.5 ? 'walk' : 'stand';
      F.ph[i] = (F.ph[i] + dt * sp / (gait === 'gallop' ? 7.2 : 1.9)) % 1;
      hs.push({ i, n: i + 1, lk: lk[i], m, z: F.z[i], p: F.ph[i], gait, push: 0, whip: 0, mine: F.mine.has(i + 1), dust: gait === 'gallop' ? sp / 20 : 0, crouch: gait === 'gallop' ? 0.8 : 0.3 });
    }
    const wm = hs[w - 1].m;
    c.v = F.v0[w - 1] * Math.exp(-u / 1.7);
    const nm = c.m + c.v * dt + (wm - 1 - c.m) * (1 - Math.exp(-dt * 2));
    const nz = c.zoom + ((W <= 480 ? 21 : 26) - c.zoom) * (1 - Math.exp(-dt * 0.8));
    this.moveCam(nm, nz, c.bend * (1 - Math.min(1, dt * 2)));
    const h = v.horses[w - 1];
    this.world({ horses: hs, gate: -1, tote: F.tote });
    this.pins(hs);
    this.bug(`RACE ${v.race_no} · OFFICIAL`, raceTimeText(F.time), F.fracs);
    this.map([1, 1, 1, 1, 1, 1].map((x, i) => 1 + (hs[i].m - TRACK_M) / TRACK_M), F.mine);
    this.third(`${h.name.toUpperCase()}`, `Winner · ${raceTimeText(F.time)} · ${oddsText(h.num, h.den)}`, Math.min(1, u / 0.4), w);
  }

  // Lanes: they leave their post positions, the speed goes to the rail, horses coming through go around,
  // they spread on the turn and fan out in the stretch.
  lateral(A, m, t, dt) {
    const ord = [0, 1, 2, 3, 4, 5].sort((a, b) => m[b] - m[a]);
    const placed = [], early = smooth(t / 7);
    ord.forEach((i, r) => {
      let want = A.pref[i];
      if (m[i] > 420 && m[i] < 820) want += 0.03 * r;
      if (m[i] > 760) want += A.wide[i] * smooth((m[i] - 760) / 160);
      for (let pass = 0; pass < 2; pass++) for (const j of placed) {
        const d = m[j] - m[i];
        if (d < 3.4 && d > -1.4 && Math.abs(A.lat[j] - want) < 0.13) want = A.lat[j] + 0.14;
      }
      want = Math.max(0.04, Math.min(0.95, mix(zPost(i), want, early)));
      A.lat[i] += (want - A.lat[i]) * (1 - Math.exp(-dt * 1.5));
      placed.push(i);
    });
  }
}


// the anim's extras: lanes, the race clock, fractions, captions and the tote, all from (order, seed)
export function dress(a) {
  const { v, plan } = a, rng = mulberry32((Number(v.seed) ^ 0x2c1b3c6d) >>> 0);
  a.pref = [0, 1, 2, 3, 4, 5].map(() => 0.05 + rng() * 0.24);
  a.wide = [0, 1, 2, 3, 4, 5].map(() => rng() * 0.32);
  a.clock = clockOf(plan, v.seed);
  a.fracs = [];
  for (const goal of [400, 800]) {
    let lo = 0, hi = plan.T[plan.order[0] - 1];
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; const best = Math.max(...[0, 1, 2, 3, 4, 5].map(i => pos(plan, i, mid))); if (best * TRACK_M >= goal) hi = mid; else lo = mid; }
    a.fracs.push({ t: hi, s: hi * a.clock, at: goal });
  }
  a.caps = [[200, 'THE 5/8 POLE'], [400, 'INTO THE FAR TURN'], [600, 'THE 3/8 POLE'], [800, 'TOP OF THE STRETCH'], [1000, 'THE 1/8 POLE'], [1100, 'THE 1/16 POLE']].map(([m, text]) => ({ m, text }));
  const t0 = plan.T[plan.order[0] - 1];
  a.tote = (t, rt, photo) => {
    const st = standings(plan, t);
    return { race: `RACE ${v.race_no}`, right: raceTimeText(Math.min(t, t0) * a.clock), lamp: photo ? 'PHOTO' : '',
      cols: v.horses.map(h => ({ n: h.n, bot: oddsText(h.num, h.den), hot: a.horsesMine.has(h.n) })),
      foot: `ORDER ${st.slice(0, 4).join('-')}` };
  };
}
