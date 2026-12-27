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
//   * the result at its real size, by what came back against the TOTAL bet: the bet
//     or less is said plainly, with no coins, ticks or win colors; over it a win
//     counts up with a few notes; 10x, 25x and 75x take over the cabinet, each
//     longer, louder and with more coins. Tap to collect skips it    ladder, bigWin
//   * the free-spin feature: an intro card, the cabinet in bonus lights, a
//     closing total                                    banner
//   * chrome, glass and a lit marquee                  CSS (.crx-*)
// Everything is transform / opacity on the compositor, or the shared canvas
// particle system (fx.js), so it holds 60 fps on a phone. prefers-reduced-motion
// gets the result at once.

import { FX, EASE } from './fx.js';
import { soundEnabled, strainStart, strainStop, rollTick, winNotes, winStop } from '../slotsound.js';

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
  box-shadow:inset 0 0 0 3px #d4a017;animation:crx-antic .3s steps(1) infinite alternate}
@keyframes crx-antic{from{opacity:.25}to{opacity:1}}
/* a winning symbol: a pulse plus a static glow; the rest of the window dims */
.crx-hit{position:relative;z-index:2;animation:crx-hit .5s ease-in-out infinite alternate}
.crx-hit::before{content:'';position:absolute;inset:3%;border-radius:8px;pointer-events:none;z-index:-1;border:3px solid #d4a017;background:rgba(240,199,94,.18)}
@keyframes crx-hit{from{transform:scale(1)}to{transform:scale(1.13)}}
.crx-dim{opacity:.38;transition:opacity .25s}
/* LED meters */
.crx-meters{display:grid;grid-template-columns:1fr .78fr 1fr;gap:4px;margin:.4rem 0 .1rem}
.crx-m{background:#050302;border:1px solid #3a2b0c;border-radius:5px;padding:2px 5px 3px;text-align:center;line-height:1;
  box-shadow:inset 0 1px 5px rgba(0,0,0,.95);transition:box-shadow .2s}
.crx-m span{display:block;font:600 .52rem/1.25 'Oswald',sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#a8894a}
.crx-m b{display:block;font:700 1rem/1.05 'Oswald',ui-monospace,monospace;color:#ff6a3d;letter-spacing:.05em;
  font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:clip;height:1.05em;contain:strict}
.crx-m-win b{color:#ffcf40}
.crx-m-paid b{color:#cbbf9f}
.crx-m.is-rolling{border-color:#b8860b}
/* the win takeover */
/* contain: the count changing inside never re-lays out the page around it */
.crx-bw{position:absolute;inset:0;z-index:40;contain:strict;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:inherit;cursor:pointer;
  background:rgba(8,6,4,.9);-webkit-tap-highlight-color:transparent;will-change:opacity}
.crx-bw canvas{z-index:1}
.crx-bw-at{position:absolute;left:0;right:0;top:var(--crx-y,45%);transform:translateY(-50%);z-index:2;display:flex;justify-content:center}
.crx-bw-card{position:relative;text-align:center;padding:.7rem 1.4rem .8rem;will-change:transform;border-radius:.8rem;
  background:#120d06;border:3px solid transparent;background:linear-gradient(#120d06,#120d06) padding-box,linear-gradient(160deg,#fff4c2,#b8860b 22%,#ffe9a0 40%,#7a5410 60%,#f0c75e 80%,#8a6410) border-box}
.crx-bw-t{font:700 clamp(2rem,11vw,3.1rem)/1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap;color:#f0c75e;text-shadow:0 3px 0 #4a2e00}
.crx-bw-n{margin-top:.4rem;font:700 clamp(1.9rem,10vw,2.8rem)/1 'Oswald',sans-serif;color:#fff;font-variant-numeric:tabular-nums;
  text-shadow:0 2px 0 #000}
.crx-bw-s{margin-top:.35rem;font:600 .78rem/1.2 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#fde68a}
.crx-bw-tap{margin-top:.7rem;font:600 .64rem/1 'Oswald',sans-serif;color:rgba(255,255,255,.6);letter-spacing:.2em;text-transform:uppercase}
.crx-bw-epic .crx-bw-t{font-size:clamp(2.3rem,12.5vw,3.6rem)}
.crx-bw-feat .crx-bw-t{font-size:clamp(1.7rem,9.5vw,2.6rem)}
@media (prefers-reduced-motion:reduce){.crx-hit,.crx-antic::after,.crx-bulbs::after{animation:none}}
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

/** Pure: what the reels really paid. In Evil Picky's room the house keeps 2% of a win, so `paid`
 *  (which has any jackpot in it) comes in under `payout`; a bonus on top is not the reels' win. */
export function paidOut(res) {
  const pay = Number(res.payout || 0);
  if (res.paid == null) return pay;
  const jackpots = (res.jackpots || []).reduce((a, j) => a + Number(j.amount || 0), 0);
  return Math.max(0, Math.min(pay, Number(res.paid) - jackpots));
}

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
    <div class="crx-m crx-m-win crx-m-paid"><span>Paid</span><b data-m="win">0</b></div></div>`;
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
    /** The last meter reads Win, in gold, only when the round came out ahead; otherwise Paid. */
    ahead(on) {
      b('win').parentElement.classList.toggle('crx-m-paid', !on);
      b('win').previousElementSibling.textContent = on ? 'Win' : 'Paid';
    },
    /** Roll the win up (and the credits with it). Returns { done, skip }. */
    roll(winFrom, winTo, creditFrom, creditTo, ms, { ticks = true } = {}) {
      const box = b('win').parentElement;
      box.classList.toggle('is-rolling', ticks);
      const c = b('credit');
      const r = rollup(b('win'), winFrom, winTo, ms, {
        ticks,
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

// The bells for each rung ([semitones, at, level]; slotsound.js winNotes). A takeover's
// phrase climbs while its card counts and lands its chord as the count does.
const climb = (steps, end) => steps.map((semi, i) => [semi, (end * i) / steps.length, 0.42]);
const chord = (semis, at) => semis.map(semi => [semi, at, 0.32]);
const COUNT = 0.72;   // how much of a takeover's time the count takes
const RUNGS = [
  { from: 75, key: 'epic', ms: 5200, coins: 1.7, takeover: true,
    notes: end => [...climb([0, 4, 7, 12, 7, 12, 16, 19, 12, 16, 19, 24], end), ...chord([0, 12, 16, 19, 24], end)] },
  { from: 25, key: 'mega', ms: 3900, coins: 1.35, takeover: true,
    notes: end => [...climb([0, 4, 7, 12, 9, 12, 16, 19], end), ...chord([0, 12, 16, 19], end)] },
  { from: 10, key: 'big', ms: 2700, coins: 1, takeover: true,
    notes: end => [...climb([0, 4, 7, 9, 12], end), ...chord([4, 7, 12], end)] },
  { from: 3, key: 'nice', ms: 1300, coins: 1, takeover: false, notes: () => [[0, 0, 0.42], [4, 0.13, 0.42], [7, 0.26, 0.42], [12, 0.42, 0.46]] },
  { from: 0, key: 'small', ms: 700, coins: 1, takeover: false, notes: () => [[4, 0, 0.4], [7, 0.14, 0.4]] },
];

/**
 * Pure: how a result plays, by what came back against the TOTAL bet. One ladder for
 * every slot, a free-spin feature's total and roulette. The bet or less is never a
 * win: no coins, no ticks, no notes, and `text` says it plainly.
 */
export function ladder(paid, bet) {
  const quiet = { win: false, text: '', ms: 0, coins: 0, ticks: false, takeover: false, notes: [] };
  if (!(paid > 0)) return { ...quiet, key: 'none', text: 'No win' };
  if (paid < bet) return { ...quiet, key: 'part', text: `Paid ${fmt(paid)} of ${fmt(bet)}` };
  if (paid === bet) return { ...quiet, key: 'push', text: 'Bet back' };
  const { from, notes, ...r } = RUNGS.find(x => paid >= bet * x.from);
  return { ...r, win: true, text: `Win ${fmt(paid)}`, ticks: true, notes: notes((r.ms * COUNT) / 1000) };
}

/** Play a rung's notes, if it has any and sound is on. */
export const ring = rung => { if (rung.notes.length && soundEnabled()) winNotes(rung.notes); };

/**
 * The takeover for a big win over `host` (the cabinet): a plain gold-rimmed
 * card, the amount counting up, coins thrown up from the tray. Tap to
 * collect cuts it short. Resolves when it's gone.
 */
export function bigWin(host, { amount, tier, sub = '', y = null }) {
  if (reduced() || !tier.takeover) return Promise.resolve();
  const box = document.createElement('div');
  box.className = `crx-bw crx-bw-${tier.key}`;
  box.setAttribute('role', 'status');
  box.dataset.testid = 'slot-bigwin';
  box.innerHTML = `<div class="crx-bw-at"><div class="crx-bw-card"><div class="crx-bw-t">Big Win</div>
    <div class="crx-bw-n">0</div>${sub ? `<div class="crx-bw-s">${sub}</div>` : ''}<div class="crx-bw-tap">Tap to collect</div></div></div>`;
  if (y != null) box.style.setProperty('--crx-y', `${Math.round(y)}px`);
  host.appendChild(box);
  const card = box.querySelector('.crx-bw-card');
  const fx = new FX(box, { z: 1, max: 420 });
  const w = fx.w, h = fx.h;
  const level = tier.coins;
  box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  card.animate([{ transform: 'scale(.35)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 700, easing: EASE.spring, fill: 'backwards' });
  const cy = y != null ? y : h * 0.45;
  fx.burst('coin', w / 2, cy, Math.round(14 * level), { speed: 760, spread: Math.PI * 0.8, ground: h - 10 });
  const fountain = [
    fx.emit('coin', { x: w * 0.08, y: h - 4, w: w * 0.2, h: 1 }, { rate: 6 * level, ms: tier.ms * 0.7, angle: -Math.PI / 2 + 0.25, spread: 0.5, speed: 1050, ground: h - 10 }),
    fx.emit('coin', { x: w * 0.72, y: h - 4, w: w * 0.2, h: 1 }, { rate: 6 * level, ms: tier.ms * 0.7, angle: -Math.PI / 2 - 0.25, spread: 0.5, speed: 1050, ground: h - 10 }),
  ];
  ring(tier);
  const roll = rollup(box.querySelector('.crx-bw-n'), 0, amount, tier.ms * COUNT);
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
      if (!tapped) { tapped = true; winStop(); roll.skip(); setTimeout(close, 450); }   // first tap: show the total, then go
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
  box.innerHTML = `<div class="crx-bw-at"><div class="crx-bw-card"><div class="crx-bw-t">${title}</div>${sub ? `<div class="crx-bw-s">${sub}</div>` : ''}</div></div>`;
  if (y != null) box.style.setProperty('--crx-y', `${Math.round(y)}px`);
  host.appendChild(box);
  const card = box.querySelector('.crx-bw-card');
  let fx = null;
  if (coins) {
    fx = new FX(box, { z: 1, max: 200 });
    const cy = y != null ? y : fx.h * 0.45;
    fx.burst('coin', fx.w / 2, cy, 18, { speed: 700, spread: Math.PI * 0.8, ground: fx.h - 10 });
  }
  box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  card.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 650, easing: EASE.spring, fill: 'backwards' });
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

/** A small win (ladder().coins, never the bet or less): a coin pop at a point inside fx's host. */
export function smallWin(fx, x, y, mult) {
  if (!fx || fx.off) return;
  const k = Math.min(2, 0.5 + mult / 6);
  fx.burst('coin', x, y, Math.round(10 * k), { speed: 620, spread: Math.PI * 0.8, ground: fx.h - 20 });
}
