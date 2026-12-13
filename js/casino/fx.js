// js/casino/fx.js: the casino's motion kit (2026-12-12).
//
// One small, dependency-free module every casino animation shares:
//   * FX: a canvas particle system (one canvas, one requestAnimationFrame loop,
//     pooled particles, pre-rendered sprites) for confetti that flutters in 3D,
//     coins that spin, bills that tumble, sparks with motion-blur streaks, smoke,
//     embers, rain with splashes and twinkling glints. It thins itself out on a
//     slow phone and sleeps when nothing is alive.
//   * shake / flash / pop / flyArc: Web Animations helpers that only touch
//     transform and opacity, so the compositor (GPU) runs them at 60 fps.
//   * EASE: real easing curves, including a damped spring (CSS linear()).
//   * watchLongTasks: for the perf tests (Chromium only).
// prefers-reduced-motion: particles are off and the helpers resolve at once.

export const reduced = () => !!(globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

// A damped spring sampled into a CSS linear() easing (overshoot, then settle).
function springCurve(stiff = 170, damp = 12, n = 40) {
  const pts = [];
  const w = Math.sqrt(stiff), z = damp / (2 * w);
  const wd = w * Math.sqrt(Math.max(1e-6, 1 - z * z));
  const T = 1.1;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * T;
    const v = 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
    pts.push(i === n ? 1 : Math.round(v * 1000) / 1000);
  }
  return `linear(${pts.join(', ')})`;
}
const hasLinear = (() => { try { return CSS.supports('animation-timing-function', 'linear(0, 1)'); } catch (e) { return false; } })();
export const EASE = {
  out: 'cubic-bezier(.16,1,.3,1)',          // expo-ish out: fast, soft landing
  inOut: 'cubic-bezier(.65,0,.35,1)',
  in: 'cubic-bezier(.7,0,.84,0)',
  back: 'cubic-bezier(.34,1.56,.64,1)',     // overshoot
  anticipate: 'cubic-bezier(.6,-0.28,.735,.045)',
  spring: hasLinear ? springCurve() : 'cubic-bezier(.34,1.56,.64,1)',
  softSpring: hasLinear ? springCurve(120, 14) : 'cubic-bezier(.22,1.3,.36,1)',
};

// ---------- Web Animations helpers (transform / opacity only) ----------

const done = () => Promise.resolve();

// A camera shake that decays, like a hit.
export function shake(el, { px = 9, ms = 520, rot = 1.2 } = {}) {
  if (!el?.animate || reduced()) return done();
  const n = 9, kf = [];
  for (let i = 0; i <= n; i++) {
    const k = 1 - i / n, s = i % 2 ? 1 : -1;
    kf.push({ transform: i === n ? 'translate3d(0,0,0)' : `translate3d(${(s * px * k * (0.6 + Math.random() * 0.4)).toFixed(1)}px,${((Math.random() - 0.5) * px * k).toFixed(1)}px,0) rotate(${(s * rot * k).toFixed(2)}deg)` });
  }
  return el.animate(kf, { duration: ms, easing: 'linear', composite: 'add' }).finished.catch(() => {});
}

// A white (or any color) flash over a host.
export function flash(host, { color = '#fff', peak = 0.85, ms = 420 } = {}) {
  if (!host || reduced()) return done();
  const f = document.createElement('div');
  f.style.cssText = `position:absolute;inset:0;pointer-events:none;background:${color};opacity:0;z-index:30;will-change:opacity`;
  host.appendChild(f);
  return f.animate([{ opacity: 0 }, { opacity: peak, offset: 0.12 }, { opacity: 0 }], { duration: ms, easing: 'ease-out' })
    .finished.catch(() => {}).then(() => f.remove());
}

// Pop in with a spring (anticipation is a slight under-scale first).
export function pop(el, { from = 0.6, ms = 620, delay = 0 } = {}) {
  if (!el?.animate || reduced()) return done();
  return el.animate([
    { transform: `scale(${from})`, opacity: 0 },
    { transform: 'scale(1)', opacity: 1 },
  ], { duration: ms, delay, easing: EASE.spring, fill: 'backwards' }).finished.catch(() => {});
}

// Fly an element along an arc from a point (dx, dy relative to where it sits now)
// into place: spin, a little overshoot on landing, then settle. Returns a promise.
export function flyArc(el, { dx = 0, dy = -120, lift = 60, spin = 0, scale = 0.7, ms = 560, delay = 0, flipX = false } = {}) {
  if (!el?.animate || reduced()) return done();
  const kf = [], n = 10;
  for (let i = 0; i <= n; i++) {
    const t = i / n, e = 1 - Math.pow(1 - t, 3);        // ease-out position
    const x = dx * (1 - e), y = dy * (1 - e) - lift * 4 * e * (1 - e);
    const s = scale + (1 - scale) * e;
    const r = spin * (1 - e);
    const sx = flipX ? Math.max(0.05, Math.abs(Math.cos((1 - e) * Math.PI))) : 1;
    kf.push({ transform: `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${r.toFixed(1)}deg) scale(${(s * sx).toFixed(3)},${s.toFixed(3)})`, opacity: Math.min(1, 0.2 + t * 3), offset: t * 0.82 });
  }
  kf.push({ transform: 'translate3d(0,1.5px,0) scale(1.04,.96)', opacity: 1, offset: 0.9 });
  kf.push({ transform: 'none', opacity: 1, offset: 1 });
  return el.animate(kf, { duration: ms, delay, easing: 'linear', fill: 'backwards' }).finished.catch(() => {});
}

// Count a number up with an eased curve (for payouts).
export function countUp(el, from, to, { ms = 900, fmt = n => Math.round(n).toLocaleString('en-US') } = {}) {
  if (!el) return done();
  if (reduced() || from === to) { el.textContent = fmt(to); return done(); }
  return new Promise(res => {
    const t0 = performance.now();
    const step = t => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 4);
      el.textContent = fmt(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
}

// Long tasks (> 50 ms) seen since the page started; the perf tests read it.
export function watchLongTasks() {
  if (globalThis.__czLongTasks) return globalThis.__czLongTasks;
  const list = globalThis.__czLongTasks = [];
  try {
    new PerformanceObserver(l => l.getEntries().forEach(e => list.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) })))
      .observe({ type: 'longtask', buffered: true });
  } catch (e) { /* Safari: no longtask timing */ }
  return list;
}

// ---------- pre-rendered sprites ----------

const SPR = {};
function sprite(name, size, draw) {
  const k = `${name}:${size}`;
  if (SPR[k]) return SPR[k];
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  return (SPR[k] = c);
}
const glow = (color, size = 64) => sprite(`glow${color}`, size, (g, s) => {
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  r.addColorStop(0, color); r.addColorStop(0.25, color.replace(/[\d.]+\)$/, '.55)')); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, s, s);
});
const star = (color = '#fff') => sprite(`star${color}`, 64, (g, s) => {
  const h = s / 2;
  const r = g.createRadialGradient(h, h, 0, h, h, h);
  r.addColorStop(0, 'rgba(255,255,255,.95)'); r.addColorStop(0.18, 'rgba(255,240,200,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, s, s);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(h, 2); g.quadraticCurveTo(h + 3, h - 3, s - 2, h); g.quadraticCurveTo(h + 3, h + 3, h, s - 2);
  g.quadraticCurveTo(h - 3, h + 3, 2, h); g.quadraticCurveTo(h - 3, h - 3, h, 2); g.fill();
});
const coin = () => sprite('coin', 48, (g, s) => {
  const h = s / 2;
  const r = g.createRadialGradient(h * 0.7, h * 0.6, 2, h, h, h);
  r.addColorStop(0, '#fff7c2'); r.addColorStop(0.35, '#facc15'); r.addColorStop(0.8, '#b45309'); r.addColorStop(1, '#78350f');
  g.fillStyle = r; g.beginPath(); g.arc(h, h, h - 2, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(120,53,15,.8)'; g.lineWidth = 2; g.beginPath(); g.arc(h, h, h * 0.68, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(255,255,255,.75)'; g.font = `bold ${Math.round(s * 0.42)}px Georgia,serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('P', h, h + 1);
});
const bill = () => sprite('bill', 64, (g, s) => {
  const w = s, hh = s * 0.5, y = (s - hh) / 2;
  const lg = g.createLinearGradient(0, y, 0, y + hh);
  lg.addColorStop(0, '#86efac'); lg.addColorStop(1, '#16a34a');
  g.fillStyle = lg; g.fillRect(2, y, w - 4, hh);
  g.strokeStyle = '#14532d'; g.lineWidth = 2; g.strokeRect(4, y + 2, w - 8, hh - 4);
  g.beginPath(); g.arc(s / 2, s / 2, hh * 0.28, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#14532d'; g.font = `bold ${Math.round(hh * 0.42)}px Georgia,serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', s / 2, s / 2 + 1);
});
const puff = (tone = '200,200,210') => sprite(`puff${tone}`, 96, (g, s) => {
  const h = s / 2;
  for (let i = 0; i < 6; i++) {
    const x = h + Math.cos(i) * s * 0.12, y = h + Math.sin(i * 1.7) * s * 0.1;
    const r = g.createRadialGradient(x, y, 0, x, y, s * 0.36);
    r.addColorStop(0, `rgba(${tone},.22)`); r.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  }
});

const CONF = ['#f472b6', '#22d3ee', '#F0C75E', '#ef4444', '#ffffff', '#a78bfa', '#4ade80', '#fde047'];
const GOLDS = ['#fff7d6', '#F0C75E', '#fde68a', '#facc15', '#ffffff'];

// ---------- the particle system ----------

export class FX {
  // host: the element to cover (position: relative/absolute/fixed). z: its z-index.
  // size: {width, height} when the caller knows it (no forced layout); else it's measured.
  constructor(host, { z = 5, max = 700, size = null } = {}) {
    this.host = host;
    this.max = max;
    this.ps = [];
    this.ems = [];
    this.q = 1;                 // quality: 1 normal, 0.5 when the phone is struggling
    this.off = reduced();
    this.c = document.createElement('canvas');
    this.c.className = 'cz-fx';
    this.c.setAttribute('aria-hidden', 'true');
    this.c.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:${z}`;
    host.appendChild(this.c);
    this.g = this.c.getContext('2d');
    this.resize(size || undefined);   // null means measure it (a default parameter only covers undefined)
    // the observer reports sizes after layout (never forces one)
    this._ro = globalThis.ResizeObserver ? new ResizeObserver(es => {
      const r = es[es.length - 1].contentRect;
      if (Math.abs(r.width - this.w) > 1 || Math.abs(r.height - this.h) > 1) this.resize(r);
    }) : null;
    this._ro?.observe(host);
    this._raf = 0;
    this._last = 0;
    this._slow = 0;
    this.frame = this.frame.bind(this);
  }

  resize(r = this.host.getBoundingClientRect()) {
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, this.q < 1 ? 1 : 1.5);   // soft particles: 1.5x is plenty
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.c.width = Math.round(this.w * this.dpr); this.c.height = Math.round(this.h * this.dpr);
  }

  destroy() { cancelAnimationFrame(this._raf); this._ro?.disconnect(); this.c.remove(); this.ps = []; this.ems = []; this.dead = true; }
  clear() { this.ps = []; this.ems = []; }

  wake() { if (!this._raf && !this.dead && !this.off) { this._last = performance.now(); this._raf = requestAnimationFrame(this.frame); } }

  // One-shot burst of n particles of a kind at (x, y) (CSS px inside the host).
  burst(kind, x, y, n = 30, o = {}) {
    if (this.off) return this;
    n = Math.round(n * this.q);
    for (let i = 0; i < n && this.ps.length < this.max; i++) this.ps.push(make(kind, x, y, o, this));
    this.wake();
    return this;
  }

  // A continuous emitter. at: {x, y, w, h} box (CSS px) or a function returning one.
  // rate: particles a second. ms: how long (Infinity until stop()).
  // prewarm: that many already mid-life, so a twinkling sky doesn't start empty.
  emit(kind, at, { rate = 20, ms = Infinity, delay = 0, prewarm = 0, ...o } = {}) {
    const em = { kind, at, rate, o, t0: performance.now() + delay, until: performance.now() + delay + ms, acc: 0, stop() { this.until = 0; } };
    if (this.off) return em;
    const box = typeof at === 'function' ? at() : at;
    for (let i = 0; box && i < Math.round(prewarm * this.q) && this.ps.length < this.max; i++) {
      const p = make(kind, box.x + Math.random() * (box.w || 0), box.y + Math.random() * (box.h || 0), o, this);
      p.t = Math.random() * p.life * 0.8;
      this.ps.push(p);
    }
    this.ems.push(em);
    this.wake();
    return em;
  }

  frame(now) {
    this._raf = 0;
    if (this.dead) return;
    const perf = globalThis.__czPerf, t0 = perf ? performance.now() : 0;
    // rAF's timestamp is the frame start, which can be a hair before wake()'s performance.now(): never step back
    let dt = Math.max(0, Math.min(0.05, (now - this._last) / 1000));
    this._last = now;
    // adaptive quality: a run of slow frames halves spawning and drops the glow
    if (dt > 0.024) { if (++this._slow > 24 && this.q === 1) { this.q = 0.5; this.resize({ width: this.w, height: this.h }); } } else this._slow = Math.max(0, this._slow - 1);
    if (document.hidden) dt = 0;
    // emitters
    this.ems = this.ems.filter(em => {
      if (now < em.t0) return true;
      if (now > em.until) return false;
      em.acc += em.rate * this.q * dt;
      const box = typeof em.at === 'function' ? em.at() : em.at;
      while (em.acc >= 1 && this.ps.length < this.max) {
        em.acc -= 1;
        if (!box) continue;
        const x = box.x + Math.random() * (box.w || 0), y = box.y + Math.random() * (box.h || 0);
        this.ps.push(make(em.kind, x, y, em.o, this));
      }
      return true;
    });
    // physics
    const g = this.g, ps = this.ps;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    let alive = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.t += dt;
      if (p.t >= p.life || p.y > this.h + 80 || p.x < -120 || p.x > this.w + 120) continue;
      step(p, dt, this);
      draw(g, p, this);
      ps[alive++] = p;
    }
    ps.length = alive;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    if (ps.length || this.ems.length) this._raf = requestAnimationFrame(this.frame);
    else g.clearRect(0, 0, this.w, this.h);
    if (perf) (perf.fx ||= []).push(performance.now() - t0);
  }
}

const rnd = (a, b) => a + Math.random() * (b - a);

function make(kind, x, y, o, fx) {
  const sc = o.scale || 1;
  const a = o.angle ?? -Math.PI / 2, sp = o.spread ?? Math.PI * 0.9, v = o.speed ?? 420;
  const dir = a + rnd(-sp / 2, sp / 2), vel = v * rnd(0.45, 1);
  const p = { kind, x, y, vx: Math.cos(dir) * vel, vy: Math.sin(dir) * vel, t: 0, life: 2.6, rot: rnd(0, 6.28), vr: rnd(-8, 8), ph: rnd(0, 6.28), sc, g: 900, drag: 0.6, ground: o.ground };
  switch (kind) {
    case 'confetti':
      p.color = (o.colors || CONF)[(Math.random() * (o.colors || CONF).length) | 0];
      p.w = rnd(5, 9) * sc; p.h = rnd(8, 14) * sc; p.g = 520; p.drag = 2.2; p.life = o.life || rnd(2.6, 4); p.flip = rnd(6, 14);
      if (o.rain) { p.vx = rnd(-40, 40); p.vy = rnd(40, 140); }
      break;
    case 'coin':
      p.r = rnd(9, 14) * sc; p.g = 1300; p.drag = 0.3; p.life = o.life || 3.2; p.spin = rnd(8, 16); p.bounce = o.ground != null ? 0.38 : 0;
      if (o.rain) { p.vx = rnd(-30, 30); p.vy = rnd(80, 300); }
      break;
    case 'bill':
      p.s = rnd(22, 30) * sc; p.g = 260; p.drag = 2.6; p.life = o.life || rnd(3, 4.5); p.flip = rnd(3, 6); p.sway = rnd(30, 70);
      if (o.rain) { p.vx = rnd(-30, 30); p.vy = rnd(40, 120); }
      break;
    case 'gem':
      p.color = (o.colors || ['#a5f3fc', '#67e8f9', '#c4b5fd', '#ffffff', '#818cf8'])[(Math.random() * (o.colors || [0, 0, 0, 0, 0]).length) | 0];
      p.w = rnd(7, 12) * sc; p.h = p.w * 1.35; p.g = o.rain ? 380 : 700; p.drag = o.rain ? 1.2 : 0.9; p.life = o.life || rnd(2.2, 3.4); p.flip = rnd(5, 11);
      if (o.rain) { p.vx = rnd(-30, 30); p.vy = rnd(60, 220); }
      break;
    case 'spark':
      p.g = o.g ?? 700; p.drag = 1.4; p.life = o.life || rnd(0.35, 0.8); p.len = rnd(0.03, 0.06); p.color = o.color || GOLDS[(Math.random() * GOLDS.length) | 0]; p.wd = rnd(1.2, 2.6) * sc;
      break;
    case 'ember':
      p.vx = rnd(-20, 20); p.vy = rnd(-90, -40); p.g = -30; p.drag = 0.4; p.life = o.life || rnd(1.8, 3.4); p.r = rnd(2, 4.5) * sc; p.color = o.color || 'rgba(255,120,30,1)';
      break;
    case 'smoke':
      p.vx = (o.vx ?? 0) + rnd(-25, 25); p.vy = (o.vy ?? -30) + rnd(-15, 15); p.g = o.g ?? -10; p.drag = 1.2; p.life = o.life || rnd(1.6, 2.6); p.r = rnd(26, 46) * sc; p.grow = o.grow ?? 1.6; p.tone = o.tone || '200,200,210'; p.a = o.alpha ?? 0.9;
      break;
    case 'rain':
      p.vx = o.wind ?? -60; p.vy = rnd(700, 950); p.g = 0; p.drag = 0; p.life = 3; p.len = rnd(0.018, 0.03); p.ground = o.ground ?? (fx.h - rnd(10, 90));
      break;
    case 'drop':
      p.g = 900; p.drag = 0; p.life = 0.35; p.vx = rnd(-60, 60); p.vy = rnd(-160, -60);
      break;
    case 'glint':
      p.vx = 0; p.vy = 0; p.g = 0; p.drag = 0; p.life = o.life || rnd(0.9, 1.8); p.r = rnd(8, 16) * sc; p.color = o.color || '#fff';
      break;
    case 'ring':   // a shockwave
      p.vx = 0; p.vy = 0; p.g = 0; p.drag = 0; p.life = o.life || 0.7; p.r0 = o.r0 || 10; p.r1 = o.r1 || 180; p.color = o.color || 'rgba(255,236,170,1)'; p.wd = o.width || 6;
      break;
    default: break;
  }
  return p;
}

function step(p, dt) {
  const d = Math.exp(-p.drag * dt);
  p.vx *= d; p.vy = p.vy * d + p.g * dt;
  if (p.kind === 'bill') p.x += Math.sin(p.t * 3 + p.ph) * p.sway * dt;
  if (p.kind === 'confetti') p.x += Math.sin(p.t * 5 + p.ph) * 26 * dt;
  if (p.kind === 'ember') p.x += Math.sin(p.t * 4 + p.ph) * 18 * dt;
  p.x += p.vx * dt; p.y += p.vy * dt;
  p.rot += p.vr * dt;
  if (p.ground != null && p.y > p.ground) {
    if (p.kind === 'rain') { p.t = p.life; return; }
    if (p.kind === 'coin' && p.bounce && Math.abs(p.vy) > 120) { p.y = p.ground; p.vy *= -p.bounce; p.vx *= 0.7; }
  }
}

const fade = p => { const k = p.t / p.life; return k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25; };

function draw(g, p, fx) {
  const k = p.t / p.life;
  switch (p.kind) {
    case 'confetti': {
      const c = Math.cos(p.t * p.flip + p.ph);          // 3D flutter: the face turns
      g.globalAlpha = fade(p);
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.max(0.08, Math.abs(c)));
      g.fillStyle = c < 0 ? shade(p.color) : p.color;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      g.restore();
      break;
    }
    case 'gem': {
      const c = Math.cos(p.t * p.flip + p.ph), w = p.w * Math.max(0.15, Math.abs(c)), h = p.h;
      g.globalAlpha = fade(p);
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot * 0.3);
      g.fillStyle = p.color;
      g.beginPath(); g.moveTo(0, -h / 2); g.lineTo(w / 2, -h * 0.12); g.lineTo(0, h / 2); g.lineTo(-w / 2, -h * 0.12); g.closePath(); g.fill();
      g.fillStyle = c > 0 ? 'rgba(255,255,255,.75)' : 'rgba(0,0,0,.25)';          // the facet facing the light
      g.beginPath(); g.moveTo(0, -h / 2); g.lineTo(w / 2, -h * 0.12); g.lineTo(0, -h * 0.02); g.closePath(); g.fill();
      if (Math.abs(c) > 0.96) { g.globalCompositeOperation = 'lighter'; g.drawImage(star('#fff'), -h, -h, h * 2, h * 2); g.globalCompositeOperation = 'source-over'; }
      g.restore();
      break;
    }
    case 'coin': {
      const c = Math.cos(p.t * p.spin + p.ph), s = p.r * 2;
      g.globalAlpha = fade(p);
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot * 0.2); g.scale(Math.max(0.1, Math.abs(c)), 1);
      g.drawImage(coin(), -s / 2, -s / 2, s, s);
      if (c < 0.25 && c > -0.25) { g.fillStyle = 'rgba(255,250,220,.8)'; g.fillRect(-s * 0.08, -s / 2, s * 0.16, s); }  // the rim catching light
      g.restore();
      break;
    }
    case 'bill': {
      const c = Math.cos(p.t * p.flip + p.ph);
      g.globalAlpha = fade(p);
      g.save(); g.translate(p.x, p.y); g.rotate(Math.sin(p.t * 2 + p.ph) * 0.6 + p.rot * 0.1); g.scale(1, Math.max(0.12, Math.abs(c)));
      g.drawImage(bill(), -p.s / 2, -p.s / 2, p.s, p.s);
      g.restore();
      break;
    }
    case 'spark': {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 1 - k;
      g.strokeStyle = p.color; g.lineWidth = p.wd; g.lineCap = 'round';
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * p.len, p.y - p.vy * p.len); g.stroke();  // a motion-blur streak
      g.globalCompositeOperation = 'source-over';
      break;
    }
    case 'ember': {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = (1 - k) * (0.6 + 0.4 * Math.sin(p.t * 22 + p.ph));
      const s = p.r * 4;
      g.drawImage(glow('rgba(255,140,40,1)'), p.x - s / 2, p.y - s / 2, s, s);
      g.globalCompositeOperation = 'source-over';
      break;
    }
    case 'smoke': {
      g.globalAlpha = p.a * Math.sin(Math.PI * Math.min(1, k * 1.15));
      const s = p.r * 2 * (1 + p.grow * k);
      g.drawImage(puff(p.tone), p.x - s / 2, p.y - s / 2, s, s);
      break;
    }
    case 'rain': {
      g.globalAlpha = 0.5;
      g.strokeStyle = '#c7ddff'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * p.len, p.y - p.vy * p.len); g.stroke();
      if (p.ground != null && p.y + p.vy * 0.017 > p.ground && fx.q === 1 && Math.random() < 0.5) {
        for (let i = 0; i < 2 && fx.ps.length < fx.max; i++) fx.ps.push(make('drop', p.x, p.ground, {}, fx));
      }
      break;
    }
    case 'drop': {
      g.globalAlpha = 0.6 * (1 - k); g.fillStyle = '#dbeafe';
      g.fillRect(p.x - 0.8, p.y - 0.8, 1.6, 1.6);
      break;
    }
    case 'glint': {
      g.globalCompositeOperation = 'lighter';
      const e = Math.sin(Math.PI * k), s = p.r * 2 * e;
      g.globalAlpha = e;
      g.save(); g.translate(p.x, p.y); g.rotate(k * 0.8);
      g.drawImage(star(p.color), -s / 2, -s / 2, s, s);
      g.restore();
      g.globalCompositeOperation = 'source-over';
      break;
    }
    case 'ring': {
      const e = 1 - Math.pow(1 - k, 3);
      g.globalAlpha = 1 - k;
      g.strokeStyle = p.color; g.lineWidth = p.wd * (1 - k) + 0.5;
      g.beginPath(); g.arc(p.x, p.y, p.r0 + (p.r1 - p.r0) * e, 0, Math.PI * 2); g.stroke();
      break;
    }
    default: break;
  }
  g.globalAlpha = 1;
}

const SHADES = {};
function shade(hex) {
  if (SHADES[hex]) return SHADES[hex];
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.round(v * 0.62).toString(16).padStart(2, '0');
  return (SHADES[hex] = `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`);
}

// A full celebration at a point: shockwave, sparks, confetti, coins.
export function celebrate(fx, x, y, { coins = 26, confetti = 70, sparks = 40, ring = true, colors } = {}) {
  if (!fx || fx.off) return;
  if (ring) fx.burst('ring', x, y, 1, { r1: Math.max(fx.w, fx.h) * 0.55, width: 8 });
  fx.burst('spark', x, y, sparks, { speed: 900, spread: Math.PI * 2 });
  fx.burst('confetti', x, y, confetti, { speed: 760, spread: Math.PI * 1.1, colors });
  fx.burst('coin', x, y, coins, { speed: 820, spread: Math.PI * 0.8, ground: fx.h - 24 });
}
