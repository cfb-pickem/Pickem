// tools/casino/cinema/picky.js: Picky as a puppet, plus the procedural textures the cutscenes use.
//
// Picky is the house football (js/casino/shell.js PICKY_SVG: 120 x 80 units, same shapes and
// colors, same brows and laces), redrawn on a canvas so he can blink, look, talk, raise a
// brow, swing his arms and walk, with soft volume shading. Evil Picky is the same football
// recolored, with horns, a cape and red eyes. Props that already exist as SVG
// (js/casino/cineArt.js) are rasterized at high resolution with svgTex().

const U = 4;                       // canvas px per Picky unit
const BOX = { x: -46, y: -34, w: 212, h: 162 };   // canvas extent in Picky units
export const PICKY_FEET = 118;     // feet line (units)
export const PICKY_BOX = BOX;

const COL = {
  house: { body: '#8B4A1C', edge: '#4a2810', hi: '#a7622a', ink: '#2a1708', lace: '#f5efe4', eye: '#ffffff', pupil: '#111111', glove: '#f5efe4' },
  evil: { body: '#4a0b0b', edge: '#1a0202', hi: '#7f1d1d', ink: '#1a0202', lace: '#ffd7d7', eye: '#ffd7d7', pupil: '#ff1f1f', glove: '#e5e5e5' },
};

// pose: { blink 0..1, look [-1..1, -1..1], brow -1 (scowl) .. 1 (up), talk 0..1, smile -1..1,
//   armL / armR: angle in radians (0 = straight out to that side, + = up), reach (0..1, arm length),
//   prop: 'blaster' | 'fist' | null (on armL), walk: phase (radians) or null, stride 0..1,
//   squash: >1 wide/short, <1 tall/thin, evil: bool, shake: hand pump offset (units) on armL }
export function drawPicky(g, pose = {}) {
  const c = pose.evil ? COL.evil : COL.house;
  g.save();
  g.scale(U, U); g.translate(-BOX.x, -BOX.y);
  g.lineCap = 'round'; g.lineJoin = 'round';
  // the body squashes around its bottom so the feet stay planted
  const sq = pose.squash || 1;
  const legLen = 40;
  // legs
  const hipY = 66, walk = pose.walk, stride = pose.stride ?? 1;
  const leg = (hx, ph) => {
    const sw = walk == null ? 0 : Math.sin(walk + ph) * 9 * stride;
    const lift = walk == null ? 0 : Math.max(0, Math.cos(walk + ph)) * 6 * stride;
    const fx = hx + sw + (hx < 60 ? -10 : 10), fy = hipY + legLen + 8 - lift;
    g.strokeStyle = c.ink; g.lineWidth = 7;
    g.beginPath(); g.moveTo(hx, hipY); g.quadraticCurveTo(hx + sw * 0.4, hipY + legLen * 0.55, fx - (hx < 60 ? -4 : 4), fy - 2); g.stroke();
    // shoe
    g.fillStyle = c.ink; g.beginPath(); g.ellipse(fx, fy, 10, 5.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.ellipse(fx - 2, fy - 2.5, 5, 1.6, 0, 0, Math.PI * 2); g.fill();
  };
  // cape (evil) behind everything
  if (pose.evil) {
    const fl = pose.cape || 0;
    g.fillStyle = '#7f1d1d'; g.strokeStyle = c.ink; g.lineWidth = 3;
    g.beginPath(); g.moveTo(14, 22); g.quadraticCurveTo(60, 6, 106, 22); g.lineTo(124 + fl * 6, 122); g.quadraticCurveTo(60, 106 + fl * 4, -4 - fl * 6, 122); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = '#dc2626'; g.beginPath(); g.moveTo(14, 22); g.quadraticCurveTo(60, 34, 106, 22); g.stroke();
  }
  // ground shadow is drawn by the scene (it sits on the floor), legs first
  leg(48, 0); leg(72, Math.PI);
  g.save();
  g.translate(60, 68); g.scale(sq, 1 / sq); g.translate(-60, -68);
  // arms behind? no: arms in front, drawn after the body
  // body
  g.fillStyle = c.body; g.strokeStyle = c.edge; g.lineWidth = 2.5;
  g.beginPath(); g.ellipse(60, 40, 52, 28, 0, 0, Math.PI * 2); g.fill();
  // volume: light from the top left, a darker belly, a soft rim at the bottom right
  g.save(); g.beginPath(); g.ellipse(60, 40, 52, 28, 0, 0, Math.PI * 2); g.clip();
  let gr = g.createRadialGradient(42, 22, 4, 60, 40, 64);
  gr.addColorStop(0, 'rgba(255,220,170,.28)'); gr.addColorStop(.55, 'rgba(255,220,170,0)'); gr.addColorStop(1, 'rgba(0,0,0,.42)');
  g.fillStyle = gr; g.fillRect(0, 0, 130, 90);
  // leather pebbling
  g.fillStyle = 'rgba(0,0,0,.07)';
  for (let i = 0; i < 160; i++) { const a = (i * 137.5) % 360 * Math.PI / 180, r = Math.sqrt((i * 0.618) % 1) ; g.beginPath(); g.arc(60 + Math.cos(a) * r * 50, 40 + Math.sin(a) * r * 26, .7, 0, 7); g.fill(); }
  g.restore();
  g.beginPath(); g.ellipse(60, 40, 52, 28, 0, 0, Math.PI * 2); g.stroke();
  g.globalAlpha = .55; g.fillStyle = c.hi; g.beginPath(); g.ellipse(46, 30, 18, 6, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
  // specular
  g.fillStyle = 'rgba(255,255,255,.28)'; g.beginPath(); g.ellipse(40, 24, 8, 2.4, -0.2, 0, Math.PI * 2); g.fill();
  // stripes at the tips
  g.globalAlpha = .9; g.fillStyle = c.lace;
  g.beginPath(); g.moveTo(10, 40); g.quadraticCurveTo(18, 28, 18, 40); g.quadraticCurveTo(18, 52, 10, 40); g.fill();
  g.beginPath(); g.moveTo(110, 40); g.quadraticCurveTo(102, 28, 102, 40); g.quadraticCurveTo(102, 52, 110, 40); g.fill();
  g.globalAlpha = 1;
  // laces
  g.fillStyle = c.lace; rr(g, 56, 34, 8, 12, 1.5); g.fill();
  g.strokeStyle = c.lace; g.lineWidth = 1.8; g.beginPath(); g.moveTo(52, 38); g.lineTo(68, 38); g.moveTo(52, 42); g.lineTo(68, 42); g.stroke();
  // eyes
  const blink = pose.blink || 0, look = pose.look || [0, 0];
  for (const ex of [48, 72]) {
    g.fillStyle = c.eye; g.beginPath(); g.arc(ex, 26, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = c.pupil; g.beginPath(); g.arc(ex + 1 + look[0] * 2.2, 27 + look[1] * 2, 2.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(ex + 0.2 + look[0] * 2.2, 25.9 + look[1] * 2, .8, 0, Math.PI * 2); g.fill();
    if (blink > 0.02) { // lids come down from the top
      g.save(); g.beginPath(); g.arc(ex, 26, 6.4, 0, Math.PI * 2); g.clip();
      g.fillStyle = c.body; g.fillRect(ex - 7, 19.5, 14, 13 * blink);
      g.strokeStyle = c.edge; g.lineWidth = 1.2; g.beginPath(); g.moveTo(ex - 7, 19.5 + 13 * blink); g.lineTo(ex + 7, 19.5 + 13 * blink); g.stroke();
      g.restore();
    }
  }
  // brows: house art is the mischievous slant; brow > 0 lifts the inner ends
  const b = pose.brow || 0;
  g.strokeStyle = c.ink; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(30, 14 - b * 2); g.lineTo(44, 19 - b * 6); g.stroke();
  g.beginPath(); g.moveTo(90, 14 - b * 2); g.lineTo(76, 19 - b * 6); g.stroke();
  // mouth: the house smirk, opening when he talks
  const talk = pose.talk || 0, sm = pose.smile ?? 1;
  if (talk > 0.05) {
    g.fillStyle = '#1a0a03'; g.beginPath();
    g.moveTo(50, 52); g.quadraticCurveTo(60, 52 + sm * 2, 70, 50);
    g.quadraticCurveTo(62, 52 + 9 * talk, 50, 52); g.fill();
    g.fillStyle = '#c2410c'; g.beginPath(); g.ellipse(60, 52 + 5 * talk, 5, 2 * talk, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = c.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(50, 52); g.quadraticCurveTo(60, 52 + sm * 2, 70, 50); g.stroke();
  } else {
    g.strokeStyle = c.ink; g.lineWidth = 2.5; g.beginPath(); g.moveTo(50, 53); g.quadraticCurveTo(62, 53 + 6 * sm, 70, 50); g.stroke();
  }
  if (pose.evil) {
    g.fillStyle = '#e5e5e5'; g.strokeStyle = c.ink; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(28, 18); g.quadraticCurveTo(16, -6, 32, -20); g.quadraticCurveTo(32, 2, 42, 14); g.closePath(); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(92, 18); g.quadraticCurveTo(104, -6, 88, -20); g.quadraticCurveTo(88, 2, 78, 14); g.closePath(); g.fill(); g.stroke();
  }
  if (pose.crown) {
    g.save(); g.translate(60, 10 + (pose.crownY || 0)); g.rotate(-0.12);
    const cg = g.createLinearGradient(0, -22, 0, 4); cg.addColorStop(0, '#fff7c2'); cg.addColorStop(.5, '#facc15'); cg.addColorStop(1, '#b45309');
    g.fillStyle = cg; g.strokeStyle = '#7c2d12'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(-20, 4); g.lineTo(-22, -16); g.lineTo(-10, -6); g.lineTo(0, -22); g.lineTo(10, -6); g.lineTo(22, -16); g.lineTo(20, 4); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#ef4444'; g.beginPath(); g.arc(0, -4, 3, 0, 7); g.fill(); g.restore();
  }
  // arms (in front of the body)
  const arm = (side, ang, reach, prop) => {
    const sx = side < 0 ? 14 : 106, sy = 42;
    const L = 34 * (reach ?? 1);
    const dx = side * Math.cos(ang), dy = -Math.sin(ang);
    const hx = sx + dx * L, hy = sy + dy * L + (side < 0 ? (pose.shake || 0) : 0);
    const mx = sx + dx * L * 0.5 - dy * 6 * side, my = sy + dy * L * 0.5 + 8;
    g.strokeStyle = c.ink; g.lineWidth = 7;
    g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(mx, my, hx, hy); g.stroke();
    if (prop === 'blaster') {
      g.save(); g.translate(hx, hy); g.rotate(side < 0 ? Math.PI - ang : -ang); g.scale(1, 1);
      g.fillStyle = '#22c55e'; g.strokeStyle = '#14532d'; g.lineWidth = 1.2; rr(g, 2, -6, 26, 10, 2); g.fill(); g.stroke();
      g.fillStyle = '#f97316'; g.fillRect(26, -5, 7, 8); g.fillStyle = '#15803d'; g.fillRect(6, 3, 6, 9);
      g.restore();
    }
    g.fillStyle = c.glove; g.strokeStyle = c.ink; g.lineWidth = 2.5;
    g.beginPath(); g.arc(hx, hy, prop === 'fist' ? 9 : 8, 0, Math.PI * 2); g.fill(); g.stroke();
    if (prop === 'fist') { g.lineWidth = 1.4; g.beginPath(); g.moveTo(hx - 4, hy - 3); g.lineTo(hx + 4, hy - 3); g.moveTo(hx - 4, hy + 1); g.lineTo(hx + 4, hy + 1); g.stroke(); }
  };
  arm(-1, pose.armL ?? -0.6, pose.reachL, pose.prop);
  arm(1, pose.armR ?? -0.6, pose.reachR, pose.propR);
  g.restore();
  g.restore();
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
export { rr };

// A Picky layer for a scene: feet at stage (x, y), s = the old pickyFig scale (1 = 120 units wide body).
export function picky(S, key, x, y, s, pose = {}, extra = {}) {
  const tex = S.canvasTex(key, BOX.w * U, BOX.h * U, g => drawPicky(g, pose), true);
  const h = BOX.h * s;
  // anchor: feet line, body center
  return { img: key, tex, x, y, h, anchor: [(60 - BOX.x) / BOX.w, (BOX.y + BOX.h - PICKY_FEET) / BOX.h], ...extra };
}

// Blink schedule: natural blinks at the given times (seconds), each 0.16 s.
export function blinkAt(t, times) {
  for (const b of times) { const k = (t - b) / 0.16; if (k >= 0 && k <= 1) return Math.sin(k * Math.PI); }
  return 0;
}
// Talking mouth from a line's length: syllable-ish flaps between t0 and t1.
export function talkAt(t, t0, t1, rate = 9) {
  if (t < t0 || t > t1) return 0;
  const k = (t - t0) * rate;
  return Math.max(0, Math.sin(k * Math.PI) * (0.55 + 0.45 * Math.sin(k * 1.7))) ;
}

// ---------- SVG props, rasterized ----------
export const DEFS = `<defs><linearGradient id="cvGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff7d6"/><stop offset=".45" stop-color="#F0C75E"/><stop offset=".55" stop-color="#a16207"/><stop offset="1" stop-color="#fff2b8"/></linearGradient>
  <radialGradient id="cvWarm" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3c4" stop-opacity=".95"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
  <radialGradient id="cvShadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".6" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  <linearGradient id="tmIce" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#cfefff"/><stop offset="1" stop-color="#8fd3ff"/></linearGradient></defs>`;
// svg: inner markup drawn in a viewBox [vx, vy, vw, vh]; returns the texture (async)
export async function svgTex(S, key, inner, [vx, vy, vw, vh], scale = 6) {
  if (S.tex.has(key)) return S.tex.get(key);
  const w = Math.round(vw * scale), h = Math.round(vh * scale);
  const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vx} ${vy} ${vw} ${vh}">${DEFS}${inner.replace(/class="[^"]*"/g, '')}</svg>`;
  const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src); await im.decode();
  const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
  const e = S.upload(c, { key }); e.vb = [vx, vy, vw, vh];
  return e;
}
// Place an svgTex so its viewBox maps 1:1 onto stage units at (ox, oy) offset (the SVG's own coordinates).
export function svgLayer(S, key, ox = 0, oy = 0, extra = {}) {
  const e = S.tex.get(key); const [vx, vy, vw, vh] = e.vb;
  return { img: key, tex: e, x: ox + vx + vw / 2, y: oy + vy + vh, h: vh, w: vw, ...extra };
}

// ---------- neon and signs ----------
export function neonTex(S, key, text, color, { font = "700 64px 'Oswald', 'Arial Narrow', sans-serif", pad = 26, board = true, sub = '', subColor } = {}) {
  const m = document.createElement('canvas').getContext('2d'); m.font = font;
  const tw = Math.ceil(m.measureText(text).width), w = tw + pad * 2, h = (sub ? 150 : 110);
  return S.canvasTex(key, w, h, g => {
    if (board) { g.fillStyle = 'rgba(8,6,16,.92)'; rr(g, 4, 4, w - 8, h - 8, 14); g.fill(); g.strokeStyle = color; g.globalAlpha = .55; g.lineWidth = 4; g.stroke(); g.globalAlpha = 1; }
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    // tube: wide soft glow, then the colored tube, then a hot white core
    g.shadowColor = color; g.shadowBlur = 22; g.fillStyle = color; g.fillText(text, w / 2, sub ? 58 : h / 2 + 2);
    g.shadowBlur = 0; g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,.85)'; g.strokeText(text, w / 2, sub ? 58 : h / 2 + 2);
    if (sub) { g.font = "600 30px 'Oswald', sans-serif"; g.fillStyle = subColor || '#fff7d6'; g.shadowColor = subColor || color; g.shadowBlur = 12; g.fillText(sub, w / 2, 112); }
  });
}
// A blank name card (the player's name is laid over it live on the phone)
export function cardTex(S, key, label, { color = '#F0C75E', bg = '#120b06', w = 520, h = 170 } = {}) {
  return S.canvasTex(key, w, h, g => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, bg); gr.addColorStop(1, '#000');
    g.fillStyle = gr; rr(g, 6, 6, w - 12, h - 12, 14); g.fill();
    g.strokeStyle = color; g.lineWidth = 6; g.stroke();
    g.strokeStyle = color; g.globalAlpha = .4; g.lineWidth = 2; rr(g, 18, 18, w - 36, h - 36, 8); g.stroke(); g.globalAlpha = 1;
    g.fillStyle = color; g.font = "600 30px 'Oswald', sans-serif"; g.textAlign = 'center'; g.letterSpacing = '6px'; g.fillText(label, w / 2, 58);
  });
}
// Soft contact shadow under a character (drawn on the floor just behind them)
export function shadowTex(S) {
  return S.canvasTex('__shadow', 256, 64, g => {
    const gr = g.createRadialGradient(128, 32, 0, 128, 32, 128); gr.addColorStop(0, 'rgba(0,0,0,.75)'); gr.addColorStop(.5, 'rgba(0,0,0,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.setTransform(1, 0, 0, .25, 0, 24); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  });
}
export const shadow = (S, x, y, w, extra = {}) => ({ img: '__shadow', tex: shadowTex(S), x, y: y + w * 0.06, z: S.zAt(x, y) + 2, h: w * 0.25, w, anchor: [.5, .5], tint: [0, 0, 0], sil: false, order: -1, ...extra });
