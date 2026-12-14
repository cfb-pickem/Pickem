// js/casino/reelfx.js: the slot cabinet kit shared by Picky's slot (slots.js) and
// the video machines (videoslots.js), 2026-12-13.
//
// DISPLAY ONLY. The server has already drawn the stops and settled the money
// before anything here runs; these helpers only decide how the reveal looks and
// sounds. No odds, pays or stops are read or changed here.
//
// What a real cabinet does, and where it lives:
//   * reels that kick back, run blurred at speed, slow down and land one at a
//     time with a detent bounce and a thunk          spinColumn, .crx-fast cells
//   * the anticipation slowdown: once the reels that have ALREADY landed show a
//     bonus is one symbol away, the next reel glows and crawls in longer under a
//     rising drone. It reads only landed reels, so it fires the same whether or
//     not the last reel hits (no near-miss logic)     anticipate
//   * LED CREDIT / BET / WIN meters, the win counting up tick by tick with a
//     rising ping                                      meters, rollup
//   * the win presentation scaled to the win: a small win just counts up; 10x a
//     BIG WIN takeover, 25x MEGA, 75x EPIC, each longer, louder and with more
//     coins. Tap to collect skips it                   winTier, bigWin
//   * the free-spin feature: an intro card, the cabinet in bonus lights, a
//     closing total                                    banner
//   * chrome, glass and a lit marquee                  CSS (.crx-*)
// Everything is transform / opacity on the compositor, or the shared canvas
// particle system (fx.js), so it holds 60 fps on a phone. prefers-reduced-motion
// gets the result at once.

import { FX, celebrate as fxCelebrate, EASE } from './fx.js';
import { soundEnabled, strainStart, strainStop, rollTick, fanfare } from '../slotsound.js';

export const reduced = () => !!(globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
export const wait = ms => new Promise(r => setTimeout(r, ms));
const fmt = n => Math.round(Number(n) || 0).toLocaleString('en-US');

const CSS = `
/* chrome trim: a polished metal border around any panel */
.crx-chrome{border:3px solid transparent!important;
  background:linear-gradient(var(--crx-fill,#050505),var(--crx-fill,#050505)) padding-box,
    linear-gradient(160deg,#fafafa 0%,#9ca3af 16%,#f3f4f6 30%,#4b5563 50%,#e5e7eb 68%,#6b7280 86%,#f9fafb 100%) border-box!important}
.crx-brass{border:3px solid transparent!important;
  background:linear-gradient(var(--crx-fill,#050505),var(--crx-fill,#050505)) padding-box,
    linear-gradient(160deg,#fff4c2 0%,#b8860b 18%,#ffe9a0 32%,#7a5410 52%,#f0c75e 70%,#8a6410 86%,#fff1b8 100%) border-box!important}
/* the glass over the reels: two soft reflections and a lit top edge (static, never repainted) */
.crx-glass{position:absolute;inset:0;pointer-events:none;border-radius:inherit;z-index:6;
  background:linear-gradient(112deg,rgba(255,255,255,0) 14%,rgba(255,255,255,.14) 21%,rgba(255,255,255,0) 31%,rgba(255,255,255,0) 60%,rgba(255,255,255,.07) 65%,rgba(255,255,255,0) 72%),
    linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,0) 16%,rgba(255,255,255,0) 86%,rgba(0,0,0,.25));
  box-shadow:inset 0 1px 0 rgba(255,255,255,.4),inset 0 -1px 0 rgba(0,0,0,.6)}
/* marquee bulbs: dim sockets plus a lit layer that hops one bulb on a steps() clock (compositor only) */
.crx-bulbs{position:relative;height:8px;overflow:hidden;pointer-events:none}
.crx-bulbs::before,.crx-bulbs::after{content:'';position:absolute;top:0;bottom:0;left:0;right:-16px}
.crx-bulbs::before{background:radial-gradient(circle at 4px 4px,#6b4a0c 0 2.6px,transparent 3.2px) 0 0/8px 8px repeat-x}
.crx-bulbs::after{background:radial-gradient(circle at 4px 4px,#fffbe6 0 1.6px,#ffd166 2.8px,rgba(255,190,60,.35) 3.6px,transparent 4px) 0 0/16px 8px repeat-x;
  animation:crx-chase .9s steps(1) infinite}
.crx-hot .crx-bulbs::after{animation-duration:.18s}
@keyframes crx-chase{0%{transform:translateX(0)}50%{transform:translateX(8px)}}
/* a reel at full speed: the symbol drawn twice, stretched and soft (rasterized once with the moving column) */
.crx-fast{position:relative}
.crx-fast>*{filter:blur(1.1px);transform:scaleY(1.32);opacity:.9}
.crx-fast svg{filter:none!important}
.crx-fast>.crx-ghost{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;transform:translateY(-34%) scaleY(1.4);opacity:.32;filter:blur(2px)}
/* the reel a bonus is waiting on */
.crx-antic{z-index:2}
.crx-antic::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:5;
  box-shadow:inset 0 0 0 3px #ffd34d,inset 0 0 22px 6px rgba(255,170,40,.85);animation:crx-antic .26s ease-in-out infinite alternate}
@keyframes crx-antic{from{opacity:.35}to{opacity:1}}
/* a winning symbol: a pulse plus a static glow; the rest of the window dims */
.crx-hit{position:relative;z-index:2;animation:crx-hit .5s ease-in-out infinite alternate}
.crx-hit::before{content:'';position:absolute;inset:4%;border-radius:12px;pointer-events:none;z-index:-1;
  background:radial-gradient(closest-side,rgba(255,226,138,.85),rgba(255,200,80,.35) 60%,rgba(255,200,80,0))}
@keyframes crx-hit{from{transform:scale(1)}to{transform:scale(1.13)}}
.crx-dim{opacity:.38;transition:opacity .25s}
/* LED meters */
.crx-meters{display:grid;grid-template-columns:1fr .78fr 1fr;gap:4px;margin:.4rem 0 .1rem}
.crx-m{background:#050302;border:1px solid #3a2b0c;border-radius:5px;padding:2px 5px 3px;text-align:center;line-height:1;
  box-shadow:inset 0 1px 5px rgba(0,0,0,.95);transition:box-shadow .2s}
.crx-m span{display:block;font:600 .52rem/1.25 'Oswald',sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#a8894a}
.crx-m b{display:block;font:700 1rem/1.05 'Oswald',ui-monospace,monospace;color:#ff6a3d;letter-spacing:.05em;
  font-variant-numeric:tabular-nums;text-shadow:0 0 6px rgba(255,90,40,.75);white-space:nowrap;overflow:hidden;text-overflow:clip;height:1.05em;contain:strict}
.crx-m-win b{color:#ffd34d;text-shadow:0 0 8px rgba(255,200,60,.85)}
.crx-m.is-rolling{box-shadow:inset 0 1px 5px rgba(0,0,0,.95),0 0 12px rgba(255,200,60,.7);border-color:#b8860b}
/* the win takeover */
/* contain: the count changing inside never re-lays out the page around it */
.crx-bw{position:absolute;inset:0;z-index:40;contain:strict;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:inherit;cursor:pointer;
  background:radial-gradient(ellipse at 50% var(--crx-y,45%),rgba(40,18,0,.8),rgba(0,0,0,.93) 75%);-webkit-tap-highlight-color:transparent;will-change:opacity}
.crx-bw canvas{z-index:1}
.crx-bw-rays{position:absolute;left:50%;top:var(--crx-y,45%);width:620px;height:620px;margin:-310px 0 0 -310px;pointer-events:none;opacity:.5;border-radius:50%;
  background:repeating-conic-gradient(from 0deg,rgba(255,214,102,.34) 0 7deg,rgba(255,214,102,0) 7deg 18deg);
  -webkit-mask:radial-gradient(closest-side,#000 30%,transparent);mask:radial-gradient(closest-side,#000 30%,transparent);
  will-change:transform;animation:crx-rays 10s linear infinite}
@keyframes crx-rays{to{transform:rotate(360deg)}}
.crx-bw-at{position:absolute;left:0;right:0;top:var(--crx-y,45%);transform:translateY(-50%);z-index:2;display:flex;justify-content:center}
.crx-bw-card{position:relative;text-align:center;padding:.6rem 1rem;will-change:transform}
.crx-bw-t{font:700 clamp(2.1rem,11.5vw,3.3rem)/1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap;
  background:linear-gradient(180deg,#fffbe6 0%,#ffe08a 36%,#d99a1a 60%,#fff1b8 100%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 3px 0 #4a2e00) drop-shadow(0 0 14px rgba(255,190,60,.65))}
.crx-bw-n{margin-top:.4rem;font:700 clamp(1.9rem,10vw,2.8rem)/1 'Oswald',sans-serif;color:#fff;font-variant-numeric:tabular-nums;
  text-shadow:0 0 14px rgba(255,215,110,.9),0 2px 0 #000}
.crx-bw-s{margin-top:.35rem;font:600 .78rem/1.2 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#fde68a}
.crx-bw-tap{margin-top:.7rem;font:600 .64rem/1 'Oswald',sans-serif;color:rgba(255,255,255,.6);letter-spacing:.2em;text-transform:uppercase}
.crx-bw-mega .crx-bw-t{background-image:linear-gradient(180deg,#fff 0%,#ffd1f0 30%,#e879f9 58%,#fff1b8 100%);filter:drop-shadow(0 3px 0 #4a0a3a) drop-shadow(0 0 16px rgba(232,121,249,.7))}
.crx-bw-mega .crx-bw-rays{opacity:.6;animation-duration:7s}
.crx-bw-epic .crx-bw-t{font-size:clamp(2.5rem,13.5vw,3.9rem);background-image:linear-gradient(180deg,#fff 0%,#a5f3fc 30%,#38bdf8 55%,#fde68a 100%);
  filter:drop-shadow(0 3px 0 #082f49) drop-shadow(0 0 18px rgba(56,189,248,.8))}
.crx-bw-epic .crx-bw-rays{opacity:.75;animation-duration:4.5s}
.crx-bw-feat .crx-bw-t{font-size:clamp(1.8rem,10vw,2.8rem)}
@media (prefers-reduced-motion:reduce){.crx-hit,.crx-antic::after,.crx-bulbs::after,.crx-bw-rays{animation:none}}
`;

export function injectReelCss() {
  if (document.getElementById('casino-reelfx-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-reelfx-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---------- the reels ----------

/** A cell's content drawn as it looks at full speed (wrap it in the game's own cell). */
export const fastArt = html => `${html}<span class="crx-ghost" aria-hidden="true">${html}</span>`;

/**
 * Spin one reel column. `col` moves on transform from startPx (negative: the
 * column sits `turns` rows up) down to 0 over ms. It rocks back a fifth of a
 * symbol first, runs on `easing` (quick start, long slow finish), then drops a
 * little past the stop and springs back (the detent). onLand fires at the stop,
 * before the bounce, for the thunk.
 */
export function spinColumn(col, h, startPx, ms, { easing = 'cubic-bezier(.15,.55,.22,1)', kick = true, bounce = 0.1, onLand } = {}) {
  if (!col || !col.animate) { onLand?.(); return Promise.resolve(); }
  const Y = y => `translate3d(0,${Math.round(y)}px,0)`;
  if (reduced()) {
    return col.animate([{ transform: Y(startPx) }, { transform: Y(0) }], { duration: ms, easing }).finished
      .catch(() => {}).then(() => onLand?.());
  }
  const k = kick ? Math.min(0.12, 120 / ms) : 0;
  const kf = k ? [
    { transform: Y(startPx), easing: 'cubic-bezier(.3,0,.5,1)' },
    { transform: Y(startPx - h * 0.22), offset: k, easing },
    { transform: Y(0) },
  ] : [{ transform: Y(startPx), easing }, { transform: Y(0) }];
  return col.animate(kf, { duration: ms, easing: 'linear' }).finished
    .then(() => {
      onLand?.();
      return col.animate([{ transform: Y(0) }, { transform: Y(h * bounce), offset: 0.3 },
        { transform: Y(-h * bounce * 0.3), offset: 0.66 }, { transform: Y(0) }],
      { duration: 280, easing: 'ease-out' }).finished;
    })
    .catch(() => {});
}

/** The motion smear over a spinning reel (an overlay; opacity only). */
export function smear(el, ms) {
  if (!el?.animate || reduced()) return;
  el.animate([{ opacity: 0, offset: 0 }, { opacity: 0.7, offset: 0.15 }, { opacity: 0.45, offset: 0.6 }, { opacity: 0, offset: 0.88 }],
    { duration: ms, easing: 'linear' });
}

/**
 * The anticipation on one reel: it glows and a drone climbs until it lands.
 * Returns stop(). Called only when the reels already landed show the bonus is
 * one symbol away, never from the reel's own outcome.
 */
export function anticipate(reelEl, ms) {
  reelEl.classList.add('crx-antic');
  if (soundEnabled()) strainStart(Math.max(0.6, ms / 1000));
  return () => { reelEl.classList.remove('crx-antic'); strainStop(); };
}

// ---------- the meters ----------

/**
 * Count el's number from `from` to `to` over ms, a rising tick under it.
 * Returns { done, skip() }. A hidden tab (no frames) still finishes on time.
 */
export function rollup(el, from, to, ms, { ticks = true, onStep } = {}) {
  if (reduced() || ms <= 0 || to <= from) {
    el.textContent = fmt(to); onStep?.(1);
    return { done: Promise.resolve(), skip() {} };
  }
  let skipped = false, finished = false, res;
  const done = new Promise(r => { res = r; });
  const t0 = performance.now();
  let lastTick = 0, lastPaint = 0;
  const end = () => { if (finished) return; finished = true; el.textContent = fmt(to); onStep?.(1); res(); };
  const step = t => {
    if (finished) return;
    const k = skipped ? 1 : Math.min(1, (t - t0) / ms);
    const e = 1 - Math.pow(1 - k, 2.4);
    // the digits change at most ~30 times a second, the way an LED meter steps (and half the paint work)
    if (k >= 1 || t - lastPaint >= 32) { lastPaint = t; el.textContent = fmt(from + (to - from) * e); onStep?.(e); }
    if (ticks && t - lastTick > 65 && k < 1 && soundEnabled()) { lastTick = t; rollTick(e); }
    if (k < 1) requestAnimationFrame(step); else end();
  };
  requestAnimationFrame(step);
  setTimeout(end, ms + 400);
  return { done, skip() { skipped = true; } };
}

/**
 * CREDIT / BET / WIN, the way a cabinet shows them. credit follows the casino
 * balance (casino:balance) unless a roll is running it.
 */
export function meters(host, casino, { testid = 'slot-meters' } = {}) {
  host.innerHTML = `<div class="crx-meters" data-testid="${testid}" aria-hidden="true">
    <div class="crx-m"><span>Credit</span><b data-m="credit">0</b></div>
    <div class="crx-m"><span>Bet</span><b data-m="bet">0</b></div>
    <div class="crx-m crx-m-win"><span>Win</span><b data-m="win">0</b></div></div>`;
  const b = k => host.querySelector(`[data-m="${k}"]`);
  let rolling = null;
  const credit = n => { if (!rolling) b('credit').textContent = fmt(n); };
  const onBal = e => credit(e.detail);
  document.addEventListener('casino:balance', onBal);
  credit(casino.balance ? casino.balance() : 0);
  return {
    credit,
    bet: n => { b('bet').textContent = fmt(n); },
    /** The small word over a meter (the video machines put "Bet 5 x 20" there). */
    label: (k, text) => { b(k).previousElementSibling.textContent = text; },
    win: n => { b('win').textContent = fmt(n); },
    /** Roll the win up (and the credits with it). Returns { done, skip }. */
    roll(winFrom, winTo, creditFrom, creditTo, ms) {
      const box = b('win').parentElement;
      box.classList.add('is-rolling');
      const c = b('credit');
      const r = rollup(b('win'), winFrom, winTo, ms, {
        onStep: e => { c.textContent = fmt(creditFrom + (creditTo - creditFrom) * e); },
      });
      rolling = r;
      r.done.then(() => { box.classList.remove('is-rolling'); if (rolling === r) rolling = null; });
      return r;
    },
    stop() { rolling?.skip(); },
    destroy() { document.removeEventListener('casino:balance', onBal); },
  };
}

// ---------- the win presentation ----------

/** How big a win is, by how many times the bet it returned. */
export function winTier(mult) {
  if (mult >= 75) return { key: 'epic', label: 'Epic Win', ms: 5200, takeover: true };
  if (mult >= 25) return { key: 'mega', label: 'Mega Win', ms: 3900, takeover: true };
  if (mult >= 10) return { key: 'big', label: 'Big Win', ms: 2700, takeover: true };
  if (mult >= 3) return { key: 'nice', label: 'Nice Win', ms: 1300, takeover: false };
  return { key: 'small', label: 'Win', ms: 700, takeover: false };
}

/**
 * The takeover for a big win over `host` (the cabinet): rays, the tier title
 * springing in, the amount counting up, coins fountaining from the tray. Tap to
 * collect cuts it short. Resolves when it's gone.
 */
export function bigWin(host, { amount, tier, sub = '', y = null }) {
  if (reduced() || !tier.takeover) return Promise.resolve();
  const box = document.createElement('div');
  box.className = `crx-bw crx-bw-${tier.key}`;
  box.setAttribute('role', 'status');
  box.dataset.testid = 'slot-bigwin';
  box.innerHTML = `<div class="crx-bw-rays"></div><div class="crx-bw-at"><div class="crx-bw-card"><div class="crx-bw-t">${tier.label}</div>
    <div class="crx-bw-n">0</div>${sub ? `<div class="crx-bw-s">${sub}</div>` : ''}<div class="crx-bw-tap">Tap to collect</div></div></div>`;
  if (y != null) box.style.setProperty('--crx-y', `${Math.round(y)}px`);
  host.appendChild(box);
  const card = box.querySelector('.crx-bw-card');
  const fx = new FX(box, { z: 1, max: 420 });
  const w = fx.w, h = fx.h;
  const level = { big: 1, mega: 1.35, epic: 1.7 }[tier.key];
  box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  card.animate([{ transform: 'scale(.35)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 700, easing: EASE.spring, fill: 'backwards' });
  const cy = y != null ? y : h * 0.45;
  fxCelebrate(fx, w / 2, cy, { coins: Math.round(12 * level), confetti: Math.round(22 * level), sparks: Math.round(20 * level), ring: true });
  const fountain = [
    fx.emit('coin', { x: w * 0.08, y: h - 4, w: w * 0.2, h: 1 }, { rate: 6 * level, ms: tier.ms * 0.7, angle: -Math.PI / 2 + 0.25, spread: 0.5, speed: 1050, ground: h - 10 }),
    fx.emit('coin', { x: w * 0.72, y: h - 4, w: w * 0.2, h: 1 }, { rate: 6 * level, ms: tier.ms * 0.7, angle: -Math.PI / 2 - 0.25, spread: 0.5, speed: 1050, ground: h - 10 }),
  ];
  if (tier.key !== 'big') fountain.push(fx.emit('confetti', { x: 0, y: -10, w, h: 1 }, { rate: 9 * level, ms: tier.ms * 0.7, rain: true }));
  if (tier.key === 'epic') fountain.push(fx.emit('bill', { x: 0, y: -20, w, h: 1 }, { rate: 3, ms: tier.ms * 0.7, rain: true }));
  if (tier.key !== 'big') fanfare();
  const roll = rollup(box.querySelector('.crx-bw-n'), 0, amount, tier.ms * 0.72);
  return new Promise(resolve => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      roll.skip();
      fountain.forEach(e => e.stop());
      box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-in' }).finished.catch(() => {})
        .then(() => { fx.destroy(); box.remove(); resolve(); });
    };
    let tapped = false;
    box.addEventListener('click', () => {
      if (!tapped) { tapped = true; roll.skip(); setTimeout(close, 450); }   // first tap: show the total, then go
    });
    roll.done.then(() => setTimeout(close, 900));
  });
}

/**
 * A feature card over the cabinet (FREE SPINS, FEATURE WIN): title, a line under
 * it, gone after ms or on a tap. Resolves when it's gone.
 */
export function banner(host, { title, sub = '', ms = 1700, coins = true, testid = 'slot-banner', y = null }) {
  if (reduced()) return Promise.resolve();
  const box = document.createElement('div');
  box.className = 'crx-bw crx-bw-feat';
  box.setAttribute('role', 'status');
  box.dataset.testid = testid;
  box.innerHTML = `<div class="crx-bw-rays"></div><div class="crx-bw-at"><div class="crx-bw-card"><div class="crx-bw-t">${title}</div>${sub ? `<div class="crx-bw-s">${sub}</div>` : ''}</div></div>`;
  if (y != null) box.style.setProperty('--crx-y', `${Math.round(y)}px`);
  host.appendChild(box);
  const card = box.querySelector('.crx-bw-card');
  let fx = null;
  if (coins) {
    fx = new FX(box, { z: 1, max: 200 });
    const cy = y != null ? y : fx.h * 0.45;
    fx.burst('ring', fx.w / 2, cy, 1, { r1: Math.max(fx.w, fx.h) * 0.6, width: 7 });
    fx.burst('spark', fx.w / 2, cy, 30, { speed: 800, spread: Math.PI * 2 });
    fx.burst('confetti', fx.w / 2, cy, 40, { speed: 650, spread: Math.PI * 1.2 });
  }
  box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  card.animate([{ transform: 'scale(.4) rotate(-4deg)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 650, easing: EASE.spring, fill: 'backwards' });
  return new Promise(resolve => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-in' }).finished.catch(() => {})
        .then(() => { fx?.destroy(); box.remove(); resolve(); });
    };
    box.addEventListener('click', close);
    setTimeout(close, ms);
  });
}

/** Where a takeover centers on the cabinet: the middle of the reel window. */
export const windowY = (host, windowEl) => {
  const a = host.getBoundingClientRect(), b = windowEl.getBoundingClientRect();
  return b.top - a.top + b.height / 2;
};

/** A small win: a coin pop at a point inside fx's host (no takeover). */
export function smallWin(fx, x, y, mult) {
  if (!fx || fx.off) return;
  const k = Math.min(2, 0.5 + mult / 6);
  fxCelebrate(fx, x, y, { coins: Math.round(10 * k), confetti: Math.round(10 * k), sparks: Math.round(16 * k), ring: mult >= 3 });
}
