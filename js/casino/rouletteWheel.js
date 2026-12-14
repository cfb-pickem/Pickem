// js/casino/rouletteWheel.js: the roulette wheel you watch (canvas), and the ball's flight.
//
// The pocket is drawn by the server (casino_roulette_spin). Nothing here picks it:
// planBall() is handed the winning pocket and works BACKWARDS from it, so the ball
// that comes off the rim, clips a diamond and rattles over the frets always ends
// in that pocket. The constraints, in order:
//   1. the rotor's motion is fixed the moment the dealer pushes it (rotorAt),
//   2. the ball lands on the rotor a few pockets short of the winner and hops in,
//      so its landing angle follows from where that pocket will be then,
//   3. it reaches the pocket ring off a deflector diamond, so how far it flies
//      after the hit is chosen to put the hit exactly on a diamond,
//   4. the rest of the run (rim laps, the drop) is then counted back to a release
//      point, which can be anywhere on the track (the dealer flicks it from there).
// So no step ever snaps or slides the ball to make the result fit.
//
// Pure planning (rotorAt, pushRotor, planBall, pocketUnder) has no DOM and is unit
// tested in tools/casino/roulette.test.mjs. WheelView draws it: three sprites made
// once per size (bowl, rotor, gloss) plus the turret and ball each frame.

const DEG = Math.PI / 180, TAU = Math.PI * 2;
const mod = (a, m) => ((a % m) + m) % m;

// The view: a wheel seen from about 35 degrees above the table.
export const TILT = 0.58;
// Radii as a fraction of the bowl's: lip, ball track, apron (diamonds), rotor.
export const GEO = {
  lip: 0.945, track: 0.80, ballRim: 0.872, apron: 0.665, diamond: 0.735,
  rotor: 0.655, numIn: 0.56, pocketIn: 0.425, cone: 0.16, ballPocket: 0.495, ball: 0.034,
};
export const DIAMOND0 = 22.5;            // the deflectors sit at 22.5 + 45k degrees (canvas angle)
const ROT = { idle: 14, tau: 5.5 };       // the rotor coasts down to a slow idle turn (deg/s)

/** The rotor: pushed at t0 from angle a0 with speed w0, then coasting toward idle. */
export function rotorAt(seg, t) {
  const d = Math.max(0, t - seg.t0), e = Math.exp(-d / ROT.tau);
  return { a: seg.a0 + ROT.idle * d + (seg.w0 - ROT.idle) * ROT.tau * (1 - e), w: ROT.idle + (seg.w0 - ROT.idle) * e };
}

/** The dealer gives the rotor a fresh push (never slows it). */
export function pushRotor(seg, t, rng = Math.random) {
  const { a, w } = rotorAt(seg, t);
  return { t0: t, a0: a, w0: Math.max(w, 150 + 40 * rng()) };
}

/** The pocket index under a ball at world angle th when the rotor is at angle ra. */
export function pocketUnder(th, ra, pockets) {
  return Math.floor(mod(th - ra + 90, 360) / (360 / pockets)) % pockets;
}

/** Rotor-frame angle of pocket idx's centre (pocket 0 starts at 12 o'clock). */
export const pocketAngle = (idx, pockets) => (idx + 0.5) * (360 / pockets) - 90;

/**
 * Plan one spin: the ball is released at t0 and must come to rest in pocket idx
 * (index into the wheel's order) of a rotor moving as `rotor` says.
 * Returns times, sound events and at(t) -> {th (world deg), r, z, alpha, phase}.
 */
export function planBall({ rotor, t0, idx, pockets, rng = Math.random }) {
  const seg = 360 / pockets;
  const Trim = 2.2 + 0.4 * rng(), wDrop = 300 + 40 * rng(), w0 = 980 + 140 * rng();
  const Tdesc = 0.5 + 0.1 * rng(), Tair = 0.34 + 0.08 * rng();
  // Hops over the frets: [pockets travelled backwards against the rotor, seconds, height].
  const nh = 2 + Math.floor(rng() * 3);
  const hops = [[1.1 + 1.4 * rng(), 0.26, 0.055], [0.5 + 0.9 * rng(), 0.19, 0.03],
    [-0.6 + 1.2 * rng(), 0.14, 0.016], [-0.4 + 0.8 * rng(), 0.1, 0.008]].slice(0, nh);
  let H = hops.reduce((s, h) => s + h[0], 0);
  if (H < 1) { hops[0][0] += 1 - H; H = 1; }
  const tRim = t0 + Trim, tHit = tRim + Tdesc, tLand = tHit + Tair;
  const phiT = pocketAngle(idx, pockets);
  const thL = rotorAt(rotor, tLand).a + phiT + H * seg;      // where it touches the rotor (world)
  const dMin = 28;
  const dAir = dMin + mod(DIAMOND0 - thL - dMin, 45);        // flight after the diamond: puts the hit ON a diamond
  const thHit = thL + dAir;
  const a = (w0 - wDrop) / Trim;
  const Drim = (w0 + wDrop) / 2 * Trim, Ddesc = wDrop * Tdesc * 1.06;
  const th0 = thHit + Ddesc + Drim;                          // release point (the ball runs negative: counter-clockwise)
  // waypoints on the rotor
  const way = [phiT + H * seg]; let left = H;
  const times = [tLand]; let tt = tLand;
  const rIn = [GEO.ballPocket + 0.09];
  hops.forEach((h, k) => {
    left -= h[0]; way.push(phiT + left * seg); tt += h[1]; times.push(tt);
    rIn.push(GEO.ballPocket + 0.09 - 0.06 * (k + 1) / hops.length);
  });
  const tSettle = tt, Ts = 0.45, tEnd = tSettle + Ts;
  const wob = (rng() < 0.5 ? -1 : 1) * (0.12 + 0.08 * rng());
  const events = [{ t: tHit, kind: 'diamond' }, { t: tLand, kind: 'fret', k: 0 }];
  times.slice(1).forEach((t, k) => events.push({ t, kind: k === hops.length - 1 ? 'settle' : 'fret', k: k + 1 }));

  function at(t) {
    if (t < t0) return { th: th0, r: GEO.ballRim, z: 0, alpha: 0, phase: 'hand' };
    if (t < tRim) {
      const u = t - t0, s = w0 * u - a * u * u / 2;
      const late = Math.max(0, (u - (Trim - 0.7)) / 0.7);    // the last lap: riding high and low on the wall
      return { th: th0 - s, r: GEO.ballRim - 0.012 * late * (1 + Math.sin(u * 19)) / 2, z: 0,
        alpha: Math.min(1, u / 0.12), phase: 'rim' };
    }
    if (t < tHit) {
      const u = t - tRim, x = u / Tdesc;
      const s = Drim + wDrop * u + 0.12 * wDrop / Tdesc * u * u / 2;
      return { th: th0 - s, r: GEO.ballRim - (GEO.ballRim - GEO.diamond) * x * x, z: 0, alpha: 1, phase: 'drop' };
    }
    if (t < tLand) {
      const x = (t - tHit) / Tair, e = 1 - Math.pow(1 - x, 1.4);
      return { th: thHit - dAir * e, r: GEO.diamond - (GEO.diamond - rIn[0]) * x + 0.03 * Math.sin(Math.PI * x),
        z: 0.075 * 4 * x * (1 - x), alpha: 1, phase: 'air' };
    }
    const ra = rotorAt(rotor, t).a;
    if (t < tSettle) {
      let k = 1; while (times[k] <= t) k++;
      const x = (t - times[k - 1]) / (times[k] - times[k - 1]);
      return { th: ra + way[k - 1] + (way[k] - way[k - 1]) * x, r: rIn[k - 1] + (rIn[k] - rIn[k - 1]) * x,
        z: hops[k - 1][2] * 4 * x * (1 - x), alpha: 1, phase: 'hop' };
    }
    if (t < tEnd) {
      const y = (t - tSettle) / Ts;
      const r = rIn[rIn.length - 1] + (GEO.ballPocket - rIn[rIn.length - 1]) * (1 - Math.pow(1 - y, 2));
      return { th: ra + phiT + wob * seg * Math.exp(-5 * y) * Math.sin(2 * Math.PI * 2.2 * y), r, z: 0, alpha: 1, phase: 'settle' };
    }
    return { th: ra + phiT, r: GEO.ballPocket, z: 0, alpha: 1, phase: 'rest' };
  }
  return { t0, tRim, tHit, tLand, tSettle, tEnd, idx, phiT, th0, events, at, speedAt: t => (t < tRim ? w0 - a * (t - t0) : 0) };
}

// ---------------------------------------------------------------------------
// Drawing

const POCKET_RGB = { red: ['#b3161c', '#7d0d12'], black: ['#1a1a1a', '#090909'], green: ['#12813f', '#0a5228'] };

function woodGrain(g, r0, r1, n, seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(0, 0, r0 + (r1 - r0) * rnd(), rnd() * 6.3, rnd() * 6.3 + 1 + rnd() * 4);
    g.strokeStyle = rnd() < 0.5 ? `rgba(0,0,0,${0.05 + 0.1 * rnd()})` : `rgba(255,214,170,${0.03 + 0.06 * rnd()})`;
    g.lineWidth = 0.5 + rnd() * 1.4;
    g.stroke();
  }
}

function chromeGrad(g, x0, y0, x1, y1) {
  const c = g.createLinearGradient(x0, y0, x1, y1);
  c.addColorStop(0, '#f8fafc'); c.addColorStop(0.35, '#9aa1ab'); c.addColorStop(0.55, '#eef1f5'); c.addColorStop(1, '#5b616b');
  return c;
}

/** Wheel sizes for a canvas cw css px wide. */
export function wheelLayout(cw) {
  const R = cw * 0.47, side = R * 0.13;
  const cy = R * TILT + R * 0.1;
  return { cw, ch: Math.round(cy + R * TILT + side + R * 0.1), R, cx: cw / 2, cy, side };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

function drawBowl(L, S) {
  const { cw, ch, R, cx, cy, side } = L;
  const cv = makeCanvas(cw * S, ch * S), g = cv.getContext('2d');
  g.scale(S, S);
  // shadow on the table
  g.save(); g.translate(cx, cy + side + R * 0.04); g.scale(1, TILT);
  let sh = g.createRadialGradient(0, 0, R * 0.8, 0, 0, R * 1.12);
  sh.addColorStop(0, 'rgba(0,0,0,.6)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = sh; g.beginPath(); g.arc(0, 0, R * 1.12, 0, TAU); g.fill(); g.restore();
  // the cabinet's wooden side
  g.beginPath();
  g.moveTo(cx + R, cy); g.lineTo(cx + R, cy + side);
  g.ellipse(cx, cy + side, R, R * TILT, 0, 0, Math.PI);
  g.lineTo(cx - R, cy); g.closePath();
  const sg = g.createLinearGradient(cx - R, 0, cx + R, 0);
  [['#1a0a03', 0], ['#5c2a10', 0.18], ['#8a4720', 0.42], ['#a45a2a', 0.5], ['#6e3313', 0.7], ['#1a0a03', 1]].forEach(([c, o]) => sg.addColorStop(o, c));
  g.fillStyle = sg; g.fill();
  g.strokeStyle = 'rgba(218,165,32,.85)'; g.lineWidth = R * 0.012;
  g.beginPath(); g.ellipse(cx, cy + side * 0.35, R, R * TILT, 0, 0, Math.PI); g.stroke();
  // the top, seen flat then squashed
  g.save(); g.translate(cx, cy); g.scale(1, TILT);
  const ring = (r0, r1, stops) => {
    const gr = g.createRadialGradient(0, 0, r0 * R, 0, 0, r1 * R);
    stops.forEach(([c, o]) => gr.addColorStop(o, c));
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r1 * R, 0, TAU); g.arc(0, 0, r0 * R, 0, TAU, true); g.fill();
  };
  ring(GEO.lip, 1, [['#3a1908', 0], ['#94511f', 0.35], ['#6f3512', 0.75], ['#2a1105', 1]]);
  woodGrain(g, GEO.lip * R, R, 60, 7);
  ring(GEO.track, GEO.lip, [['#1a0c05', 0], ['#4b2410', 0.35], ['#7a3f1a', 0.78], ['#2b1306', 1]]);
  woodGrain(g, GEO.track * R, GEO.lip * R, 90, 11);
  ring(GEO.apron, GEO.track, [['#0d0603', 0], ['#2b150a', 0.55], ['#3d1e0d', 1]]);
  g.strokeStyle = 'rgba(218,165,32,.9)'; g.lineWidth = R * 0.01;
  [1, GEO.lip].forEach(r => { g.beginPath(); g.arc(0, 0, r * R, 0, TAU); g.stroke(); });
  g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = R * 0.006;
  g.beginPath(); g.arc(0, 0, GEO.track * R, 0, TAU); g.stroke();
  // the rotor's well
  g.fillStyle = '#050302'; g.beginPath(); g.arc(0, 0, GEO.apron * R, 0, TAU); g.fill();
  // eight chrome deflectors, upright and flat in turn
  for (let k = 0; k < 8; k++) {
    g.save(); g.rotate((DIAMOND0 + 45 * k) * DEG); g.translate(GEO.diamond * R, 0);
    const [l, w] = k % 2 ? [0.035 * R, 0.09 * R] : [0.095 * R, 0.034 * R];
    g.beginPath(); g.moveTo(-l, 0); g.lineTo(0, -w / 2); g.lineTo(l, 0); g.lineTo(0, w / 2); g.closePath();
    g.fillStyle = chromeGrad(g, -l, -w / 2, l, w / 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = R * 0.004; g.stroke();
    g.restore();
  }
  g.restore();
  return cv;
}

function drawRotor(L, S, order, colorOf, labelOf) {
  const { R } = L, n = order.length, seg = 2 * Math.PI / n;
  const rr = GEO.rotor * R, cv = makeCanvas(2 * rr * S, 2 * rr * S), g = cv.getContext('2d');
  g.scale(S, S); g.translate(rr, rr);
  const wedge = (i, r0, r1) => {
    const a0 = i * seg - Math.PI / 2, a1 = a0 + seg;
    g.beginPath(); g.arc(0, 0, r1, a0, a1); g.arc(0, 0, r0, a1, a0, true); g.closePath();
  };
  // number ring
  order.forEach((p, i) => { wedge(i, GEO.numIn * R, rr); g.fillStyle = POCKET_RGB[colorOf(p)][0]; g.fill(); });
  // pockets: a darker floor, shaded deeper toward the inside
  order.forEach((p, i) => {
    wedge(i, GEO.pocketIn * R, GEO.numIn * R);
    const c = POCKET_RGB[colorOf(p)];
    const gr = g.createRadialGradient(0, 0, GEO.pocketIn * R, 0, 0, GEO.numIn * R);
    gr.addColorStop(0, '#000'); gr.addColorStop(0.35, c[1]); gr.addColorStop(0.75, c[0]); gr.addColorStop(1, c[1]);
    g.fillStyle = gr; g.fill();
  });
  // numbers, reading outward
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${(0.058 * R).toFixed(1)}px Oswald, 'Arial Narrow', sans-serif`;
  order.forEach((p, i) => {
    g.save(); g.rotate((i + 0.5) * seg); g.translate(0, -(GEO.numIn + GEO.rotor) / 2 * R);
    g.fillText(labelOf(p), 0, R * 0.004); g.restore();
  });
  // gold lines between the numbers, chrome frets between the pockets
  for (let i = 0; i < n; i++) {
    const a = i * seg - Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    g.strokeStyle = 'rgba(218,165,32,.9)'; g.lineWidth = R * 0.005;
    g.beginPath(); g.moveTo(c * GEO.numIn * R, s * GEO.numIn * R); g.lineTo(c * rr, s * rr); g.stroke();
    g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = R * 0.016;
    g.beginPath(); g.moveTo(c * GEO.pocketIn * R, s * GEO.pocketIn * R); g.lineTo(c * GEO.numIn * R, s * GEO.numIn * R); g.stroke();
    g.strokeStyle = '#e4e7ec'; g.lineWidth = R * 0.009;
    g.beginPath(); g.moveTo(c * GEO.pocketIn * R, s * GEO.pocketIn * R); g.lineTo(c * GEO.numIn * R, s * GEO.numIn * R); g.stroke();
  }
  g.strokeStyle = '#d6dae0'; g.lineWidth = R * 0.012;
  [GEO.numIn, GEO.pocketIn].forEach(r => { g.beginPath(); g.arc(0, 0, r * R, 0, TAU); g.stroke(); });
  g.strokeStyle = 'rgba(218,165,32,.95)'; g.lineWidth = R * 0.008;
  g.beginPath(); g.arc(0, 0, rr - R * 0.004, 0, TAU); g.stroke();
  // the cone: polished wood with gold inlay
  const cone = g.createRadialGradient(0, 0, GEO.cone * R, 0, 0, GEO.pocketIn * R);
  cone.addColorStop(0, '#4a210b'); cone.addColorStop(0.45, '#9a5428'); cone.addColorStop(1, '#5a280e');
  g.fillStyle = cone; g.beginPath(); g.arc(0, 0, GEO.pocketIn * R - R * 0.006, 0, TAU); g.fill();
  woodGrain(g, GEO.cone * R, GEO.pocketIn * R, 50, 23);
  g.strokeStyle = 'rgba(218,165,32,.8)'; g.lineWidth = R * 0.007;
  g.beginPath(); g.arc(0, 0, 0.3 * R, 0, TAU); g.stroke();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    g.beginPath(); g.moveTo(Math.cos(a) * 0.19 * R, Math.sin(a) * 0.19 * R); g.lineTo(Math.cos(a) * 0.4 * R, Math.sin(a) * 0.4 * R); g.stroke();
  }
  // chrome hub plate
  const hub = g.createRadialGradient(-0.03 * R, -0.03 * R, 0, 0, 0, GEO.cone * R);
  hub.addColorStop(0, '#ffffff'); hub.addColorStop(0.5, '#a7adb6'); hub.addColorStop(0.85, '#4b5059'); hub.addColorStop(1, '#c9ced6');
  g.fillStyle = hub; g.beginPath(); g.arc(0, 0, GEO.cone * R, 0, TAU); g.fill();
  return cv;
}

function drawGloss(L, S) {
  const { cw, ch, R, cx, cy } = L;
  const cv = makeCanvas(cw * S, ch * S), g = cv.getContext('2d');
  g.scale(S, S); g.translate(cx, cy); g.scale(1, TILT);
  g.save(); g.beginPath(); g.arc(0, 0, R, 0, TAU); g.clip();
  const hl = g.createRadialGradient(-0.4 * R, -0.55 * R, 0, -0.4 * R, -0.55 * R, 1.1 * R);
  hl.addColorStop(0, 'rgba(255,248,235,.2)'); hl.addColorStop(0.5, 'rgba(255,248,235,.05)'); hl.addColorStop(1, 'rgba(255,248,235,0)');
  g.fillStyle = hl; g.fillRect(-R, -R, 2 * R, 2 * R);
  // light along the far wall of the ball track, and a rim of shade near the viewer
  [[0.05, 0.05], [0.025, 0.12], [0.012, 0.2]].forEach(([w, al]) => {
    g.strokeStyle = `rgba(255,240,220,${al})`; g.lineWidth = w * R;
    g.beginPath(); g.arc(0, 0, 0.915 * R, 200 * DEG, 300 * DEG); g.stroke();
  });
  g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 0.05 * R;
  g.beginPath(); g.arc(0, 0, 0.97 * R, 20 * DEG, 160 * DEG); g.stroke();
  g.restore();
  return cv;
}

function drawBall(r) {
  const cv = makeCanvas(2 * r, 2 * r), g = cv.getContext('2d');
  const gr = g.createRadialGradient(r * 0.7, r * 0.6, r * 0.05, r, r, r);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, '#f3f1ea'); gr.addColorStop(0.8, '#b8b4aa'); gr.addColorStop(1, '#7a766d');
  g.fillStyle = gr; g.beginPath(); g.arc(r, r, r * 0.98, 0, TAU); g.fill();
  return cv;
}

const ease = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * The wheel on a canvas inside `holder`. Time is its own clock (seconds) so a
 * spin can be hurried along (speed) and the page can wait on it (until).
 */
export class WheelView {
  // Layers, back to front: bowl (static), rotor (a sprite the compositor turns: CSS transform), the ball and the
  // turret (the only pixels drawn per frame, dirty rects only), gloss (static). The close-up zoom is a CSS
  // transform on all of them. So a frame is a few style writes and two small redraws, never a full-canvas raster.
  constructor(holder, { order, colorOf, labelOf, reduced = false }) {
    this.holder = holder; this.order = order; this.colorOf = colorOf; this.labelOf = labelOf; this.reduced = reduced;
    this.box = document.createElement('div'); this.box.className = 'crl-wc';
    this.box.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0';
    this.dyn = document.createElement('canvas');
    this.fade = document.createElement('div'); this.fade.className = 'crl-wf';
    this.fade.style.cssText = 'position:absolute;inset:0;pointer-events:none;opacity:0;background:'
      + 'linear-gradient(90deg,#080604,rgba(8,6,4,0) 9%,rgba(8,6,4,0) 91%,#080604),linear-gradient(180deg,#080604,rgba(8,6,4,0) 9%,rgba(8,6,4,0) 91%,#080604)';
    holder.style.overflow = 'hidden';
    holder.append(this.box, this.fade);
    this.g = this.dyn.getContext('2d');
    this.cache = new Map();
    this.real = performance.now() / 1000; this.vt = this.real; this.speed = 1;
    this.rotor = { t0: this.vt, a0: Math.random() * 360, w0: ROT.idle };
    this.ball = null;          // {kind:'rest', idx} | {kind:'plan', plan} | null
    this.lift = null;          // time the ball was picked out of its pocket
    this.plan = null;
    this.cam = null;           // {zoomAt, outAt}
    this.waits = [];
    this.dirty = [];
    this.visible = true; this.raf = 0; this.frameN = 0; this.out = 1;
    this.cost = [];            // per-frame JS cost (ms), for perf checks
    if (typeof IntersectionObserver === 'function') {
      this.io = new IntersectionObserver(es => { this.visible = es.some(e => e.isIntersecting); this.kick(); });
      this.io.observe(holder);
    }
    this.onVis = () => this.kick();
    document.addEventListener('visibilitychange', this.onVis);
  }

  now() {
    const r = performance.now() / 1000;
    this.vt += Math.max(0, r - this.real) * this.speed; this.real = r;
    return this.vt;
  }

  setWheel(order) { this.order = order; this.ball = null; this.cache.clear(); this.mountLayers(); this.prewarm(); }

  resize(cw) {
    cw = Math.round(cw);
    if (!cw || (this.L && this.L.cw === cw)) return;
    this.L = wheelLayout(cw);
    this.dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.cache.clear();
    const { L } = this;
    this.holder.style.width = `${L.cw}px`; this.holder.style.height = `${L.ch}px`;
    this.box.style.width = `${L.cw}px`; this.box.style.height = `${L.ch}px`;
    this.mountLayers();
    this.prewarm();
  }

  /** The close-up's sprites get made while nobody is waiting on them, not on the Spin tap. */
  prewarm() {
    const idle = globalThis.requestIdleCallback || (f => setTimeout(f, 1200));
    idle(() => this.layers(this.dpr * 1.5));
  }

  /** Sprites at one backing scale (cached): close-up scale, or small while it sits in its box. */
  layers(S) {
    S = Math.round(S * 100) / 100;
    let set = this.cache.get(S);
    if (set || !this.L) return set;
    const { L } = this, rr = GEO.rotor * L.R;
    const size = (cv, w, h, x = 0, y = 0) => { cv.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px`; return cv; };
    set = {
      S,
      bowl: size(drawBowl(L, S), L.cw, L.ch),
      rotor: size(drawRotor(L, S, this.order, this.colorOf, this.labelOf), 2 * rr, 2 * rr, L.cx - rr, L.cy - rr),
      gloss: size(drawGloss(L, S), L.cw, L.ch),
      ball: drawBall(Math.ceil(GEO.ball * L.R * S * 1.25)),
    };
    set.rotor.style.willChange = 'transform';
    this.cache.set(S, set);
    return set;
  }

  /** Backing resolution: full size for the close-up, small (cheap) while it sits in its box on the table. */
  setOut(s) {
    this.out = Math.min(1, Math.max(0.1, s || 1));
    this.mountLayers();
  }

  mountLayers() {
    if (!this.L) return;
    const S = this.out >= 0.999 ? this.dpr * 1.5 : this.dpr * this.out;
    const set = this.layers(S);
    const { L } = this;
    const w = Math.round(L.cw * set.S), h = Math.round(L.ch * set.S);
    if (this.dyn.width !== w || this.dyn.height !== h) { this.dyn.width = w; this.dyn.height = h; }
    this.dyn.style.cssText = `position:absolute;left:0;top:0;width:${L.cw}px;height:${L.ch}px`;
    if (this.set !== set) { this.box.replaceChildren(set.bowl, set.rotor, this.dyn, set.gloss); this.set = set; }
    this.dirty = [[0, 0, L.cw, L.ch]];
    this.rotT = this.camT = null;
    this.draw();
  }

  /** Repaint the numbers once the web font is in. */
  fontsReady() { this.cache.clear(); this.set = null; this.mountLayers(); this.prewarm(); }

  // --- the round -----------------------------------------------------------
  rest(idx) { this.ball = idx == null || idx < 0 ? null : { kind: 'rest', idx }; this.lift = null; this.draw(); }

  /** Spin pressed: the dealer pushes the rotor and picks the ball up. */
  push() {
    const t = this.now();
    this.rotor = pushRotor(this.rotor, t);
    if (this.ball && this.ball.kind === 'rest') this.lift = t;
    this.spinning = true; this.speed = 1;
    this.kick();
  }

  /** The pocket is known: throw the ball. Returns the plan (times on this clock). */
  launch(idx) {
    const t = this.now();
    const pockets = this.order.length;
    if (this.reduced) {
      this.rotor = { t0: t, a0: rotorAt(this.rotor, t).a, w0: ROT.idle };
      this.ball = { kind: 'rest', idx }; this.lift = null; this.spinning = false;
      this.plan = { t0: t, tEnd: t, tSettle: t, events: [] };
      this.draw();
      return this.plan;
    }
    const t0 = t + (this.lift != null ? Math.max(0, this.lift + 0.22 - t) : 0.05);
    this.plan = planBall({ rotor: this.rotor, t0, idx, pockets });
    this.ball = { kind: 'plan', plan: this.plan };
    this.cam = { zoomAt: this.plan.tRim - 0.35, outAt: this.plan.tEnd + 0.55 };
    this.kick();
    return this.plan;
  }

  /** The spin failed: put the ball back. */
  cancel() { this.lift = null; this.spinning = false; this.speed = 1; this.draw(); }

  /** Round over on screen: the ball stays in its pocket and rides the rotor. */
  done() {
    if (this.plan && this.plan.idx != null) this.ball = { kind: 'rest', idx: this.plan.idx };
    this.spinning = false; this.speed = 1; this.cam = null; this.plan = null;
    this.kick();
  }

  hurry(x = 4) { if (this.spinning) this.speed = x; }

  /** Resolves once this clock reaches t (with a wall-clock fallback if frames stop). */
  until(t) {
    return new Promise(res => {
      const w = { t, res };
      this.waits.push(w);
      // frames can stop (a background tab): never strand the round
      setTimeout(() => {
        if (!this.waits.includes(w)) return;
        this.waits = this.waits.filter(x => x !== w);
        this.vt = Math.max(this.vt, t);
        res();
      }, Math.max(0, t - this.now()) / this.speed * 1000 + 700);
      this.kick();
    });
  }

  pocketNow() {
    const t = this.now();
    if (!this.ball) return null;
    const b = this.ballAt(t);
    return this.order[pocketUnder(b.th, rotorAt(this.rotor, t).a, this.order.length)];
  }

  // --- frames --------------------------------------------------------------
  kick() {
    if (this.raf || !this.L) return;
    if (!this.spinning && (!this.visible || document.hidden) && !this.waits.length) return;
    this.raf = requestAnimationFrame(() => this.tick());
  }

  tick() {
    this.raf = 0;
    const t = this.now();
    this.frameN++;
    // idle: half rate is plenty for a slow coast
    if (this.spinning || this.waits.length || this.frameN % 2 === 0 || this.speed !== 1) {
      const c0 = performance.now();
      this.draw(t);
      this.cost.push(performance.now() - c0); if (this.cost.length > 600) this.cost.shift();
    }
    const due = this.waits.filter(w => w.t <= t);
    if (due.length) { this.waits = this.waits.filter(w => w.t > t); due.forEach(w => w.res()); }
    if (this.spinning || this.waits.length || (this.visible && !document.hidden && !this.reduced)) this.raf = requestAnimationFrame(() => this.tick());
  }

  ballAt(t) {
    const b = this.ball;
    if (!b) return null;
    if (b.kind === 'plan') return b.plan.at(t);
    const p = { th: rotorAt(this.rotor, t).a + pocketAngle(b.idx, this.order.length), r: GEO.ballPocket, z: 0, alpha: 1, phase: 'rest' };
    if (this.lift != null) { const x = (t - this.lift) / 0.2; p.alpha = Math.max(0, 1 - x); p.z = 0.05 * Math.min(1, x); }
    return p;
  }

  camAt(t) {
    const L = this.L, c = this.cam;
    if (!c || this.reduced) return { z: 1, fx: L.cw / 2, fy: L.ch / 2 };
    const p = ease((t - c.zoomAt) / 0.7) * (1 - ease((t - c.outAt) / 0.55));
    if (p <= 0) return { z: 1, fx: L.cw / 2, fy: L.ch / 2 };
    const pl = this.plan;
    // look at where the ball will land, then ride along with that pocket
    const f = rotorAt(this.rotor, Math.max(t, pl.tLand)).a + pl.phiT;
    const z = 1 + 0.5 * p;
    let fx = L.cx + 0.4 * L.R * Math.cos(f * DEG) * p, fy = L.cy + 0.4 * L.R * TILT * Math.sin(f * DEG) * p;
    const hw = L.cw / (2 * z), hh = L.ch / (2 * z);
    fx = Math.min(Math.max(fx, hw), L.cw - hw); fy = Math.min(Math.max(fy, hh), L.ch - hh);
    return { z, fx, fy };
  }

  draw(t = this.now()) {
    if (!this.L || !this.set) return;
    const { g, L } = this, S = this.set.S, { cw, ch } = L;
    const cam = this.camAt(t), zoomed = cam.z > 1.0005;
    const camT = zoomed ? `translate(${(cw / 2 - cam.fx * cam.z).toFixed(2)}px,${(ch / 2 - cam.fy * cam.z).toFixed(2)}px) scale(${cam.z.toFixed(4)})` : 'none';
    if (camT !== this.camT) {
      this.box.style.transform = camT; this.camT = camT;
      this.fade.style.opacity = zoomed ? Math.min(1, (cam.z - 1) / 0.25).toFixed(3) : '0';
    }
    const ra = rotorAt(this.rotor, t).a;
    const rotT = `scale(1,${TILT}) rotate(${mod(ra, 360).toFixed(2)}deg)`;
    if (rotT !== this.rotT) { this.set.rotor.style.transform = rotT; this.rotT = rotT; }
    g.setTransform(S, 0, 0, S, 0, 0);
    g.imageSmoothingQuality = 'high';
    for (const [x, y, w, h] of this.dirty) g.clearRect(x - 1, y - 1, w + 2, h + 2);
    const next = [];
    const b = this.ballAt(t);
    if (b && b.alpha > 0) {
      // motion blur while it flies round the rim
      if (b.phase === 'rim' || b.phase === 'drop') {
        for (let j = 4; j >= 1; j--) next.push(this.drawBall(this.ballAt(t - j / 280), 0.22 * (1 - j / 5), false));
      }
      next.push(this.drawBall(b, 1, true));
    }
    next.push(this.drawTurret(ra));
    this.dirty = next;
  }

  drawBall(b, alpha, shadow) {
    const { g, L } = this, { R, cx, cy } = L;
    const th = b.th * DEG, x = cx + b.r * R * Math.cos(th), yg = cy + b.r * R * TILT * Math.sin(th);
    const inPocket = b.r < GEO.numIn;
    const br = GEO.ball * R * (1 + b.z * 1.2) * (inPocket && b.z < 0.004 ? 0.9 : 1);
    const y = yg - b.z * R * 0.8;
    if (shadow) {
      g.globalAlpha = Math.max(0, (inPocket ? 0.6 : 0.45) - b.z * 4) * b.alpha;
      g.fillStyle = '#000';
      g.beginPath(); g.ellipse(x + br * 0.25, yg + br * 0.45, br * 1.05, br * 0.55, 0, 0, TAU); g.fill();
    }
    g.globalAlpha = alpha * b.alpha;
    g.drawImage(this.set.ball, x - br, y - br, 2 * br, 2 * br);
    g.globalAlpha = 1;
    return [x - 1.6 * br, y - 1.6 * br, 3.4 * br, yg - y + 3.4 * br];
  }

  drawTurret(ra) {
    const { g, L } = this, { R, cx, cy } = L;
    const hA = R * 0.1, hT = R * 0.15, len = R * 0.22;
    const arms = [0, 1, 2, 3].map(k => (ra + 45 + 90 * k) * DEG).map(a => ({ a, s: Math.sin(a) })).sort((p, q) => p.s - q.s);
    const arm = ({ a }) => {
      const x2 = cx + len * Math.cos(a), y2 = cy - hA + len * TILT * Math.sin(a);
      g.strokeStyle = '#8f96a0'; g.lineWidth = R * 0.03; g.lineCap = 'round';
      g.beginPath(); g.moveTo(cx, cy - hA); g.lineTo(x2, y2); g.stroke();
      g.strokeStyle = '#eef1f5'; g.lineWidth = R * 0.011;
      g.beginPath(); g.moveTo(cx, cy - hA - R * 0.006); g.lineTo(x2, y2 - R * 0.006); g.stroke();
      const bg = g.createRadialGradient(x2 - R * 0.012, y2 - R * 0.014, 0, x2, y2, R * 0.034);
      bg.addColorStop(0, '#fff'); bg.addColorStop(0.6, '#a3a9b2'); bg.addColorStop(1, '#4b5059');
      g.fillStyle = bg; g.beginPath(); g.arc(x2, y2, R * 0.03, 0, TAU); g.fill();
    };
    // base flange
    const fl = g.createLinearGradient(cx - R * 0.07, 0, cx + R * 0.07, 0);
    fl.addColorStop(0, '#5b616b'); fl.addColorStop(0.4, '#f1f4f8'); fl.addColorStop(1, '#6b717b');
    g.fillStyle = fl; g.beginPath(); g.ellipse(cx, cy, R * 0.07, R * 0.07 * TILT, 0, 0, TAU); g.fill();
    arms.filter(p => p.s < 0).forEach(arm);
    // spindle
    g.fillStyle = chromeGrad(g, cx - R * 0.025, 0, cx + R * 0.025, 0);
    g.fillRect(cx - R * 0.022, cy - hT, R * 0.044, hT);
    arms.filter(p => p.s >= 0).forEach(arm);
    // cap
    const cg = g.createRadialGradient(cx - R * 0.015, cy - hT - R * 0.02, 0, cx, cy - hT, R * 0.05);
    cg.addColorStop(0, '#fff'); cg.addColorStop(0.55, '#b7bcc4'); cg.addColorStop(1, '#565c66');
    g.fillStyle = cg; g.beginPath(); g.ellipse(cx, cy - hT, R * 0.042, R * 0.05, 0, 0, TAU); g.fill();
    return [cx - 0.3 * R, cy - 0.32 * R, 0.6 * R, 0.46 * R];
  }

  destroy() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.io?.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
  }
}

// ---------------------------------------------------------------------------
// Sound: the ball's roll, the diamond, the frets. Best effort, like slotsound.

export function spinSound(sfx, plan, clockNow) {
  const A = sfx && sfx();
  if (!A || !plan.tRim) return () => {};
  const { c, out, noise } = A;
  const at = t => c.currentTime + Math.max(0, t - clockNow);
  const nodes = [];
  try {
    const t0 = at(plan.t0), tR = at(plan.tRim), tH = at(plan.tHit);
    const src = c.createBufferSource(); src.buffer = noise; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(1700, t0); bp.frequency.linearRampToValueAtTime(700, tH);
    const lfo = c.createOscillator(); lfo.frequency.setValueAtTime(3, t0); lfo.frequency.linearRampToValueAtTime(0.9, tR);
    const lfoG = c.createGain(); lfoG.gain.value = 0.12;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.34, t0 + 0.12);
    g.gain.linearRampToValueAtTime(0.22, tR); g.gain.linearRampToValueAtTime(0.0001, tH);
    lfo.connect(lfoG).connect(g.gain);
    src.connect(bp).connect(g).connect(out);
    src.start(t0); src.stop(tH + 0.1); lfo.start(t0); lfo.stop(tH + 0.1);
    nodes.push(src, lfo);
    const tick = (t, f, gain, d) => {
      const n = c.createBufferSource(); n.buffer = noise; n.playbackRate.value = 1.3;
      const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = f; f1.Q.value = 6;
      const e = c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(gain, t + 0.002);
      e.gain.exponentialRampToValueAtTime(0.0001, t + d);
      n.connect(f1).connect(e).connect(out); n.start(t); n.stop(t + d + 0.05); nodes.push(n);
    };
    const ping = (t, f, gain) => {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const e = c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(gain, t + 0.002);
      e.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(e).connect(out); o.start(t); o.stop(t + 0.12); nodes.push(o);
    };
    for (const e of plan.events) {
      const t = at(e.t);
      if (e.kind === 'diamond') { tick(t, 3200, 1.1, 0.05); ping(t, 2650, 0.18); }
      else if (e.kind === 'fret') { tick(t, 2300 - 250 * e.k, 0.9 - 0.15 * e.k, 0.04); tick(t + 0.018, 1800, 0.35, 0.03); }
      else if (e.kind === 'settle') { tick(t, 1200, 0.6, 0.06); }
    }
  } catch { /* silence */ }
  return () => nodes.forEach(n => { try { n.stop(); } catch { /* already done */ } });
}
