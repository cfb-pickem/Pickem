// js/casino/jackpot.js: the casino-wide progressive jackpots on the page.
//
// Four meters (Mini, Minor, Major, Grand) live in Postgres (casino_jackpots).
// Every slot spin and video poker deal feeds them a small slice; Mini and Minor
// are "must hit by" mystery jackpots (they drop on a random bet before their
// cap), Major and Grand drop on Picky Crowns lines and a max-coin Royal Flush.
// The server pays them under row locks. This file only shows the meters
// (casino_jackpots_view, polled while the page is visible) and throws the party
// when a spin comes back with jackpot wins in it.

import { fmt } from './ui.js';
import { fanfare, soundEnabled } from '../slotsound.js';
import { FX, celebrate as fxCelebrate, shake as fxShake, countUp } from './fx.js';

const CSS = `
.cjp{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.35rem;margin-bottom:.75rem}
.cjp-m{position:relative;padding:.45rem .3rem .4rem;border-radius:.65rem;text-align:center;overflow:hidden;
  background:linear-gradient(180deg,#1b1206,#0b0906);border:1px solid rgba(218,165,32,.45);box-shadow:inset 0 0 18px rgba(218,165,32,.12)}
.cjp-m::after{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(255,240,190,.16) 50%,transparent 70%);
  transform:translateX(-120%);animation:cjpShine 4.5s ease-in-out infinite}
.cjp-m[data-tier="minor"]::after{animation-delay:1.1s}.cjp-m[data-tier="major"]::after{animation-delay:2.2s}.cjp-m[data-tier="grand"]::after{animation-delay:3.3s}
@keyframes cjpShine{60%,100%{transform:translateX(120%)}}
.cjp-n{font:700 .66rem/1 'Oswald',sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#d6c08a}
.cjp-v{font:700 1.15rem/1.15 'Teko','Oswald',sans-serif;color:#fde68a;text-shadow:0 0 10px rgba(253,230,138,.45);white-space:nowrap;
  font-variant-numeric:tabular-nums}
.cjp-s{font:500 .58rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cjp-m[data-tier="grand"]{border-color:#f0c75e;background:linear-gradient(180deg,#3a1d05,#120a04)}
.cjp-m[data-tier="grand"] .cjp-v{color:#fff3c4;font-size:1.3rem}
.cjp-m[data-tier="major"] .cjp-v{color:#fcd34d}
.cjp-m.cjp-hit{animation:cjpHit .6s ease-in-out 4}
@keyframes cjpHit{50%{box-shadow:0 0 0 3px #fde68a,inset 0 0 30px rgba(253,230,138,.5)}}
.cjp.cjp-mini{grid-template-columns:repeat(4,minmax(0,1fr));margin:0 0 .5rem}
.cjp.cjp-mini .cjp-m{padding:.25rem .2rem}
.cjp.cjp-mini .cjp-v{font-size:.98rem}.cjp.cjp-mini .cjp-m[data-tier="grand"] .cjp-v{font-size:1.05rem}
.cjp.cjp-mini .cjp-s{display:none}
.cjp-recent{grid-column:1/-1;font:500 .7rem/1.3 'Oswald',sans-serif;letter-spacing:.04em;color:#b4b9c2;text-align:center;min-height:1.3em}
@media (max-width:420px){.cjp-v{font-size:.98rem}.cjp-m[data-tier="grand"] .cjp-v{font-size:1.08rem}.cjp-n{letter-spacing:.1em}}
.cjw{position:fixed;inset:0;z-index:75;display:flex;align-items:center;justify-content:center;padding:1rem;overflow:hidden;
  perspective:900px;background:radial-gradient(circle at 50% 40%,rgba(253,230,138,.28),rgba(0,0,0,.88) 65%);animation:cjwBg .35s ease-out both}
@keyframes cjwBg{from{opacity:0}}
.cjw-rays{position:absolute;left:50%;top:42%;width:170vmax;height:170vmax;margin:-85vmax 0 0 -85vmax;pointer-events:none;opacity:.5;
  background:repeating-conic-gradient(from 0deg,rgba(253,230,138,.26) 0 6deg,transparent 6deg 18deg);
  -webkit-mask:radial-gradient(circle,#000 8%,transparent 58%);mask:radial-gradient(circle,#000 8%,transparent 58%);
  will-change:transform;animation:cjwRays 14s linear infinite,cjwBg .9s ease-out both}
@keyframes cjwRays{to{transform:rotate(360deg)}}
.cjw-card{position:relative;max-width:24rem;width:100%;text-align:center;padding:1.4rem 1rem;border-radius:1.1rem;
  background:linear-gradient(160deg,#1c150a,#0d0a05 55%,#160f04);overflow:hidden;
  border:2px solid #f0c75e;box-shadow:0 0 60px rgba(240,199,94,.55),0 30px 60px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,240,200,.35);
  transform-origin:50% 60%;animation:cjwIn .9s var(--cz-spring,cubic-bezier(.34,1.56,.64,1)) both}
@keyframes cjwIn{0%{opacity:0;transform:translateY(60px) rotateX(38deg) scale(.6)}40%{opacity:1}100%{transform:none}}
.cjw-card::after{content:"";position:absolute;inset:-40% auto -40% -60%;width:40%;pointer-events:none;
  background:linear-gradient(100deg,transparent,rgba(255,250,220,.45),transparent);transform:translateX(-120%) skewX(-18deg);
  animation:cjwShine 2.6s .7s ease-in-out infinite}
@keyframes cjwShine{0%{transform:translateX(0) skewX(-18deg)}45%,100%{transform:translateX(520%) skewX(-18deg)}}
.cjw-a.is-done{animation:cjwLand .5s var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cjwLand{0%{transform:scale(1.22)}100%{transform:none}}
.cjw-k{font:700 .85rem/1 'Oswald',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#d6c08a}
.cjw-t{margin:.45rem 0;font:700 2.1rem/1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#fde68a;
  text-shadow:0 0 18px rgba(253,230,138,.7);animation:cjwPulse .9s ease-in-out infinite alternate}
@keyframes cjwPulse{to{transform:scale(1.06)}}
.cjw-a{font:700 2.6rem/1.1 'Teko','Oswald',sans-serif;color:#fff;font-variant-numeric:tabular-nums}
.cjw-h{margin-top:.4rem;color:#e5e7eb;font-size:.95rem}
.cjw-ok{margin-top:1rem;width:100%;min-height:50px;border:0;border-radius:.7rem;cursor:pointer;
  font:700 1.05rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#000;
  background:linear-gradient(180deg,#fde68a,#daa520)}
.cjw canvas{z-index:2}.cjw-card{z-index:3}
@media (prefers-reduced-motion:reduce){.cjp-m::after,.cjw-t,.cjp-m.cjp-hit,.cjw,.cjw-rays,.cjw-card,.cjw-card::after,.cjw-a.is-done{animation:none}}
`;

function injectCss() {
  if (document.getElementById('casino-jp-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-jp-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const TIERS = ['mini', 'minor', 'major', 'grand'];
const NAMES = { mini: 'Mini', minor: 'Minor', major: 'Major', grand: 'Grand' };
let latest = null;
let timer = null;
let api = null;
const boards = new Set();
const shown = {};          // tier -> number on screen (for the count-up)

export const jackpotsNow = () => latest;

/** Pure: the subtitle under a meter. */
export function meterNote(t) {
  if (t.must_hit_by) return `Must hit by ${fmt(t.must_hit_by)}`;
  return t.tier === 'grand' ? '5 crowns or a max-coin royal' : '4 crowns on a line';
}

/** Pure: one line about the latest jackpot winner, or ''. */
export function recentLine(recent) {
  const w = Array.isArray(recent) && recent[0];
  if (!w) return '';
  return `Last hit: ${w.name} took the ${NAMES[w.tier] || w.tier} for ${fmt(w.amount)}`;
}

function paint(board) {
  if (!latest || !board.el.isConnected) return;
  for (const t of latest.tiers || []) {
    const m = board.el.querySelector(`[data-tier="${t.tier}"]`);
    if (!m) continue;
    m.querySelector('.cjp-s').textContent = meterNote(t);
  }
  const rec = board.el.querySelector('.cjp-recent');
  if (rec) rec.textContent = recentLine(latest.recent);
}

// Count each meter up to its new value; the meters only move one way between hits.
let raf = 0;
function animate() {
  cancelAnimationFrame(raf);
  if (!latest) return;
  const start = performance.now();
  const from = { ...shown };
  const to = Object.fromEntries((latest.tiers || []).map(t => [t.tier, Number(t.amount)]));
  const step = now => {
    const k = Math.min(1, (now - start) / 1400);
    for (const tier of TIERS) {
      if (to[tier] == null) continue;
      const a = from[tier] == null || from[tier] > to[tier] ? to[tier] : from[tier];
      shown[tier] = Math.round(a + (to[tier] - a) * k);
    }
    for (const b of boards) {
      if (!b.el.isConnected) { boards.delete(b); continue; }
      for (const tier of TIERS) {
        const v = b.el.querySelector(`[data-tier="${tier}"] .cjp-v`);
        if (v && shown[tier] != null) v.textContent = fmt(shown[tier]);
      }
    }
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

export async function refreshJackpots() {
  if (!api) return null;
  try {
    latest = await api.rpc('casino_jackpots_view', {});
    for (const b of boards) paint(b);
    animate();
  } catch { /* the meters are decoration; the next poll tries again */ }
  return latest;
}

/** Start polling (once per page). */
export function startJackpots(casino) {
  injectCss();
  api = casino;
  if (timer) return;
  refreshJackpots();
  timer = setInterval(() => { if (document.visibilityState === 'visible') refreshJackpots(); }, 12000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshJackpots(); });
}

/** A row of the four meters inside el. compact = the strip on a machine. */
export function jackpotBoard(el, { compact = false, testid = 'jackpots' } = {}) {
  injectCss();
  el.innerHTML = `<div class="cjp${compact ? ' cjp-mini' : ''}" data-testid="${testid}" aria-label="Progressive jackpots">
    ${TIERS.map(t => `<div class="cjp-m" data-tier="${t}" data-testid="${testid}-${t}">
      <div class="cjp-n">${NAMES[t]}</div><div class="cjp-v">${shown[t] != null ? fmt(shown[t]) : '...'}</div><div class="cjp-s"></div></div>`).join('')}
    ${compact ? '' : '<div class="cjp-recent" aria-live="polite"></div>'}
  </div>`;
  const b = { el };
  boards.add(b);
  paint(b);
  return b;
}

const QUIPS = {
  mini: 'A Mini. Cute. Do not spend it all on one bad pick.',
  minor: 'The Minor just dropped on you. Even a loser gets a sniff sometimes.',
  major: 'THE MAJOR. Somebody tell the group chat, this never happens to people like you.',
  grand: 'THE GRAND. I am going to need to see some ID. And maybe a lawyer.',
};

/** Throw the party for wins [{tier, name, amount, how}] (biggest last). */
export function celebrate(wins, casino) {
  if (!Array.isArray(wins) || !wins.length) return;
  injectCss();
  const order = wins.slice().sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
  const top = order[order.length - 1];
  const total = order.reduce((a, w) => a + Number(w.amount || 0), 0);
  const how = top.how === 'mystery' ? 'Mystery progressive, dropped on your bet'
    : top.how === 'royal' ? 'Royal Flush on max coins' : 'Picky Crowns across the line';
  const box = document.createElement('div');
  box.className = 'cjw';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.dataset.testid = 'jackpot-win';
  box.innerHTML = `<div class="cjw-rays"></div><div class="cjw-card">
    <div class="cjw-k">Progressive Jackpot</div>
    <div class="cjw-t">${NAMES[top.tier] || top.tier}!</div>
    <div class="cjw-a" data-testid="jackpot-win-amount">+0</div>
    <div class="cjw-h">${how}${order.length > 1 ? ` (plus ${order.slice(0, -1).map(w => NAMES[w.tier]).join(' and ')})` : ''}</div>
    <button type="button" class="cjw-ok" data-testid="jackpot-win-ok">Take the money</button>
  </div>`;
  document.body.appendChild(box);
  const amt = box.querySelector('.cjw-a');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The count-up lands with a spring when it hits the total.
  countUp(amt, 0, total, { ms: reduce ? 0 : 2200, fmt: n => '+' + fmt(Math.round(n)) })
    .then?.(() => box.isConnected && amt.classList.add('is-done'));
  let fx = null;
  if (!reduce) {
    // One canvas for the whole party: a burst off the title, then a coin and confetti rain sized to the tier.
    fx = new FX(box, { z: 2, size: { width: innerWidth, height: innerHeight } });
    const big = top.tier === 'grand' ? 2 : top.tier === 'major' ? 1.4 : 1;
    const card = box.querySelector('.cjw-card');
    setTimeout(() => {
      if (!box.isConnected) return;
      const r = box.querySelector('.cjw-t').getBoundingClientRect();
      fxCelebrate(fx, r.left + r.width / 2, r.top + r.height / 2,
        { coins: Math.round(18 * big), confetti: Math.round(50 * big), sparks: Math.round(30 * big) });
      if (top.tier === 'grand' || top.tier === 'major') fxShake(card, { px: top.tier === 'grand' ? 10 : 6, ms: 480 });
    }, 420);
    const sky = { x: -20, y: -30, w: innerWidth + 40, h: 1 };
    fx.emit('coin', sky, { rate: 14 * big, ms: 2600 * big, delay: 600, rain: true });
    fx.emit('confetti', sky, { rate: 22 * big, ms: 2400 * big, delay: 700, rain: true });
    if (top.tier === 'grand') setTimeout(() => {
      if (!box.isConnected) return;
      const r = card.getBoundingClientRect();
      fxCelebrate(fx, r.left + r.width / 2, r.top + r.height * 0.6, { coins: 30, confetti: 60, sparks: 50 });
    }, 2300);
  }
  if (soundEnabled()) { fanfare(); setTimeout(fanfare, 900); }
  casino?.say?.(QUIPS[top.tier] || QUIPS.mini);
  const close = () => { fx?.destroy(); box.remove(); refreshJackpots(); };
  box.querySelector('.cjw-ok').addEventListener('click', close);
  box.querySelector('.cjw-ok').focus();
  for (const b of boards) {
    const m = b.el.querySelector(`[data-tier="${top.tier}"]`);
    if (m) { m.classList.remove('cjp-hit'); void m.offsetWidth; m.classList.add('cjp-hit'); }
  }
}
