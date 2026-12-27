// js/casino/downsFlat.js: the horses of the flat picture. They are our own 3D horse and rider, photographed once a pose
// (tools/casino/cine/flatsheet.mjs + .py) in plain colors, and dyed here for each horse: its coat, silks, cap and cloth.
const img = n => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = new URL(`../../img/downs/${n}.webp`, import.meta.url).href; });
// where things are in the sheet: cell size, the anchor (36 units behind the nose, on the ground), pixels a meter, and the middle of the cloth in each cell
const S = { cw: 290, ch: 192, ax: 125, ay: 187.7, ppm: 84, cols: 5, rows: 4, cloth: [[137.3, 86.3], [136.9, 89], [136.9, 92.6], [136.5, 98.8], [136.5, 102], [136.1, 102], [135.7, 100.4], [135.7, 97.3], [136.1, 93.7], [136.9, 89.8], [137.7, 86.7], [138.1, 85.1], [147.9, 87.5], [148.6, 86.3], [148.2, 84.3], [148.2, 83.5], [149.4, 83.9], [149, 85.5], [147.5, 87.5], [147.5, 86.3]] };
// the coats of downs3d.js (linear light): body, legs and hair. Same order as COAT in downs2d.js
const COATS = [[[.082, .037, .020], [.013, .011, .010]], [[.040, .0205, .0135], [.012, .010, .009]], [[.100, .037, .0175], [.075, .030, .015]], [[.240, .228, .222], [.080, .075, .073]], [[.0165, .0125, .0110], [.010, .009, .009]], [[.058, .030, .019], [.018, .014, .012]]];
const lin = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map(x => (x / 255) ** 2.2); }, times = (c, ref) => c.map(x => (Math.max(x, .004) / ref) ** (1 / 2.2));
let sheet = null, tree = null, failed = false, asked = 0, last = 0; const dyed = new Map();
export function askFlat() {
  if (asked) return; asked = performance.now();
  Promise.all([img('flat'), img('flat-m')]).then(([a, b]) => {
    const px = i => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    sheet = [px(a), px(b).data];
  }).catch(() => { failed = true; });
  img('flat-woods').then(i => { tree = i; }).catch(() => {});
}
export const woods = () => tree;
// null: not here yet. false: no sheet, or it's taking too long: draw it by hand.
export function flatHorse(lk, n, towel, ink) {
  const now = performance.now(); if (failed || !sheet) return !failed && now - asked < 4000 ? null : false;
  const key = `${n}${lk.coat}${lk.c1}${lk.c2}${lk.pat}${lk.cap}`; let c = dyed.get(key); if (c) return c; if (now - last < 60) return null; last = now;   // one at a time, so no frame is long
  const [src, m] = sheet, w = src.width, h = src.height, out = new ImageData(new Uint8ClampedArray(src.data), w, h), d = out.data, [body, hair] = COATS[lk.coat];
  const k = [times(body, .16), times(hair, .05), times(lin(lk.c1), .72), times(lin(['hoops', 'stars', 'dots'].includes(lk.pat) ? lk.c2 : lk.c1), .72), times(lin(lk.cap ? lk.c2 : lk.c1), .72), times(lin(towel), .72)], low = w * h * 4;
  for (let i = 0; i < low; i += 4) {
    if (!d[i + 3]) continue;
    for (let j = 0; j < 3; j++) { let f = 1; for (let q = 0; q < 3; q++) { const a = m[i + q], b = m[low + i + q]; if (a) f += a / 255 * (k[q][j] - 1); if (b) f += b / 255 * (k[3 + q][j] - 1); } d[i + j] *= f; }
  }
  c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.putImageData(out, 0, 0);
  if (n) { g.fillStyle = ink; g.font = "700 25px 'Oswald',sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; S.cloth.forEach(([x, y], i) => g.fillText(String(n), i % S.cols * S.cw + x - 3, (i / S.cols | 0) * S.ch + y + 1)); }
  if (dyed.size > 20) dyed.clear(); dyed.set(key, c); return c;
}
// ppm: pixels a meter on the screen, (x, y) the anchor
export function drawFlat(g, c, { x, y, ppm, lean = 0, gait, p }) {
  const u = p - Math.floor(p), i = gait === 'gallop' ? (u * 12 | 0) % 12 : gait === 'walk' ? 12 + (u * 7 | 0) % 7 : 19, r = ppm / S.ppm;
  g.save(); g.translate(x, y); if (lean) g.rotate(lean); g.imageSmoothingQuality = 'high'; g.drawImage(c, i % S.cols * S.cw, (i / S.cols | 0) * S.ch, S.cw, S.ch, -S.ax * r, -S.ay * r, S.cw * r, S.ch * r); g.restore();
}
