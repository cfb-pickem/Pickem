// js/casino/jackpot.js: the casino-wide progressive jackpots on the page.
//
// Four meters (Mini, Minor, Major, Grand) live in Postgres (casino_jackpots).
// Every slot spin and video poker deal feeds them a small slice; Mini and Minor
// are "must hit by" mystery jackpots (they drop on a random bet before their
// cap), Major and Grand drop on Picky Crowns lines and a max-coin Royal Flush.
// Bets over 1,000 play for a Mini and Minor of their own size (latest.sizes): a machine's
// strip shows the pair its bet plays for, the lobby the pair of the room's smallest bet.
// The server pays them under row locks. This file only shows the meters
// (casino_jackpots_view, polled while the page is visible) and throws the party
// when a spin comes back with jackpot wins in it.

import { fmt as whole } from './ui.js';
import { every, BACKGROUND_MS } from './pulse.js';
import { afterReveal } from './hold.js';
import { fanfare, winStop, soundEnabled } from '../slotsound.js';
import { FX, celebrate as fxCelebrate, shake as fxShake, countUp } from './fx.js';

const CSS = `
/* Progressive meters: a dark sign with lit numbers, like the ones over a bank of machines. */
.cjp{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.35rem;margin-bottom:.75rem}
.cjp-m{position:relative;padding:.45rem .3rem .4rem;border-radius:var(--cz-r-sm,6px);text-align:center;
  background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cjp-n{font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cjp-v{margin-top:.15rem;font:600 1.1rem/1.1 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);white-space:nowrap;font-variant-numeric:tabular-nums}
.cjp-s{margin-top:.1rem;font:400 .58rem/1.25 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.cjp-m[data-tier="grand"]{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.cjp-m[data-tier="grand"] .cjp-v{color:var(--cz-ivory,#efe8d6);font-size:1.2rem}
.cjp-m.cjp-hit{animation:cjpHit .6s ease-in-out 4}
@keyframes cjpHit{50%{border-color:var(--cz-brass-hi,#dfbd6e);background:#1f1a0c}}
.cjp.cjp-mini{grid-template-columns:repeat(4,minmax(0,1fr));margin:0 0 .5rem}
.cjp.cjp-mini .cjp-m{padding:.25rem .2rem}
.cjp.cjp-mini .cjp-v{font-size:.95rem}.cjp.cjp-mini .cjp-m[data-tier="grand"] .cjp-v{font-size:1rem}
.cjp.cjp-mini .cjp-s{display:none}
.cjp-by{text-transform:none;letter-spacing:.02em}.cjp.cjp-mini .cjp-n{white-space:nowrap}
.cjp-recent{grid-column:1/-1;font:400 .72rem/1.3 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e);text-align:center;min-height:1.3em}
@media (max-width:420px){.cjp-v{font-size:.95rem}.cjp-m[data-tier="grand"] .cjp-v{font-size:1.02rem}.cjp-n{letter-spacing:.08em}}
.cjw{position:fixed;inset:0;z-index:75;display:flex;align-items:center;justify-content:center;padding:1rem;overflow:hidden;
  perspective:900px;background:rgba(0,0,0,.82);animation:cjwBg .35s ease-out both}
@keyframes cjwBg{from{opacity:0}}
.cjw-card{position:relative;max-width:24rem;width:100%;text-align:center;padding:1.5rem 1.25rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));
  transform-origin:50% 60%;animation:cjwIn .7s var(--cz-spring,cubic-bezier(.34,1.56,.64,1)) both}
@keyframes cjwIn{0%{opacity:0;transform:translateY(40px) scale(.8)}40%{opacity:1}100%{transform:none}}
.cjw-a.is-done{animation:cjwLand .5s var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cjwLand{0%{transform:scale(1.15)}100%{transform:none}}
.cjw-k{font:500 .78rem/1 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cjw-t{margin:.45rem 0;font:600 2rem/1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cjw-a{font:600 2.4rem/1.1 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums}
.cjw-h{margin-top:.4rem;color:var(--cz-ivory,#efe8d6);font-size:.95rem}
.cjw-ok{margin-top:1rem;width:100%;min-height:50px;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;
  font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a)}
.cjw-ok:active{background:var(--cz-brass-lo,#a8863a)}
.cjw canvas{z-index:2}.cjw-card{z-index:3}
@media (prefers-reduced-motion:reduce){.cjp-m.cjp-hit,.cjw,.cjw-card,.cjw-a.is-done{animation:none}}
`;


function injectCss() {
  if (document.getElementById('casino-jp-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-jp-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

/** The rule in words, for the machines' paytables (casino_jackpots_big). */
export const SIZES_NOTE = 'They go by the size of the bet. Up to 1,000 a spin, the Mini starts at 1,000 and must hit by 2,500, and the Minor starts at 10,000 and must hit by 25,000. '
  + 'Over 1,000 there is a pair ten times bigger, over 10,000 a hundred times, and so on up. A bigger pair takes ten times the play to hit, so the chance per chip and the return are the same at every size.';

const TIERS = ['mini', 'minor', 'major', 'grand'];
const NAMES = { mini: 'Mini', minor: 'Minor', major: 'Major', grand: 'Grand' };
let latest = null;
let timer = false;
let api = null;
const boards = new Set();
const shown = {};          // meter (tier, or tier:max_bet for a big one) -> number on screen (for the count-up)

/** Pure: ten million and up get short, so four meters fit side by side on a phone: 17.52M, 1.75B. */
export const fmt = n => (n >= 1e9 ? `${(Math.floor(n / 1e7) / 100).toFixed(2)}B` : n >= 1e7 ? `${(Math.floor(n / 1e4) / 100).toFixed(2)}M` : whole(n));

/** Pure: the four meters a bet of this size plays for, each with its key in `shown`. */
export function metersFor(v, bet = 1) {
  const sizes = v?.sizes || [];
  const big = bet > 1000 && (sizes.find(s => bet <= s.max_bet) || sizes[sizes.length - 1]);
  return (v?.tiers || []).map(t => {
    const b = big && big.tiers.find(x => x.tier === t.tier);
    return b ? { ...t, ...b, key: `${t.tier}:${big.max_bet}` } : { ...t, key: t.tier };
  });
}

export const jackpotsNow = () => latest;

/** Pure: a cap: 2,500, then 25K, 2.5M, 2.5B. */
const short = cap => { const [d, u] = cap >= 1e9 ? [1e9, 'B'] : cap >= 1e6 ? [1e6, 'M'] : cap > 25000 && cap % 1000 === 0 ? [1e3, 'K'] : [1, '']; return `${whole(cap / d)}${u}`; };
/** Pure: the subtitle under a meter. */
export function meterNote(t) {
  if (t.must_hit_by) return `Must hit by ${short(t.must_hit_by)}`;
  return t.tier === 'grand' ? '5 crowns or a max-coin royal' : '4 crowns on a line';
}

/** Pure: the same, short enough to sit beside the name on a machine's narrow strip: " by 2.5K". */
export const byNote = cap => ` by ${cap >= 1000 && cap < 1e6 && cap % 100 === 0 ? `${cap / 1000}K` : short(cap)}`;

/** Pure: one line about the latest jackpot winner, or ''. */
export function recentLine(recent) {
  const w = Array.isArray(recent) && recent[0];
  if (!w) return '';
  return `Last hit: ${w.name} took the ${NAMES[w.tier] || w.tier} for ${whole(w.amount)}`;
}

function paint(board) {
  if (!latest || !board.el.isConnected) return;
  for (const t of metersFor(latest, board.size = board.bet())) {
    const m = board.el.querySelector(`[data-tier="${t.tier}"]`);
    if (!m) continue;
    m.querySelector('.cjp-v').textContent = fmt(shown[t.key] ?? t.amount);
    m.querySelector('.cjp-s').textContent = meterNote(t);
    if (board.compact && t.must_hit_by) m.querySelector('.cjp-by').textContent = byNote(t.must_hit_by);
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
  const to = Object.fromEntries([1, ...(latest.sizes || []).map(s => s.max_bet)].flatMap(b => metersFor(latest, b)).map(t => [t.key, Number(t.amount)]));
  const step = now => {
    const k = Math.min(1, (now - start) / 1400);
    for (const key of Object.keys(to)) {
      const a = from[key] == null || from[key] > to[key] ? to[key] : from[key];
      shown[key] = Math.round(a + (to[key] - a) * k);
    }
    for (const b of boards) {
      if (!b.el.isConnected) { boards.delete(b); continue; }
      for (const t of metersFor(latest, b.size)) {
        const v = b.el.querySelector(`[data-tier="${t.tier}"] .cjp-v`);
        if (v) v.textContent = fmt(shown[t.key]);
      }
    }
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

export async function refreshJackpots() {
  if (!api) return null;
  try {
    const v = await api.rpc('casino_jackpots_view', {});
    afterReveal('jackpots', () => {   // a meter that just reset is my own hit
      latest = v;
      for (const b of boards) paint(b);
      animate();
    });
  } catch { /* the meters are decoration; the next poll tries again */ }
  return latest;
}

/** Start polling (once per page). */
export function startJackpots(casino) {
  injectCss();
  api = casino;
  if (timer) return;
  refreshJackpots();
  timer = true;
  every(BACKGROUND_MS, refreshJackpots);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshJackpots(); });
}

// The bet box says nothing when a chip moves it, so look after every tap: a strip whose bet changed shows its own pair.
function rebet() {
  setTimeout(() => { for (const b of boards) if (b.bet() !== b.size) paint(b); }, 0);
}
const wire = () => ['click', 'input', 'change', 'casino:room', 'casino:balance'].forEach(e => document.addEventListener(e, rebet));

/** A row of the four meters inside el. compact = the strip on a machine. bet() = the bet whose Mini and Minor it shows. */
export function jackpotBoard(el, { compact = false, testid = 'jackpots', bet = () => 1 } = {}) {
  injectCss();
  if (!boards.size) wire();   // the same function: adding it again does nothing
  el.innerHTML = `<div class="cjp${compact ? ' cjp-mini' : ''}" data-testid="${testid}" aria-label="Progressive jackpots">
    ${TIERS.map(t => `<div class="cjp-m" data-tier="${t}" data-testid="${testid}-${t}">
      <div class="cjp-n">${NAMES[t]}<span class="cjp-by"></span></div><div class="cjp-v">...</div><div class="cjp-s"></div></div>`).join('')}
    ${compact ? '' : '<div class="cjp-recent" aria-live="polite"></div>'}
  </div>`;
  const b = { el, compact, bet };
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

/** Throw the party for wins [{tier, name, amount, how}] (biggest last). Resolves when
 *  the amount has counted up (or the player closed it): the header moves after that. */
export function celebrate(wins, casino) {
  if (!Array.isArray(wins) || !wins.length) return Promise.resolve();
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
  box.innerHTML = `<div class="cjw-card">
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
  let counted;
  const shownAll = new Promise(res => { counted = res; });
  countUp(amt, 0, total, { ms: reduce ? 0 : 2200, fmt: n => '+' + whole(Math.round(n)) })
    .then?.(() => { if (box.isConnected) amt.classList.add('is-done'); counted(); });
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
  let again = 0;
  if (soundEnabled()) { fanfare(); again = setTimeout(fanfare, 900); }
  casino?.say?.(QUIPS[top.tier] || QUIPS.mini);
  const close = () => { clearTimeout(again); winStop(); fx?.destroy(); box.remove(); counted(); refreshJackpots(); };
  box.querySelector('.cjw-ok').addEventListener('click', close);
  box.querySelector('.cjw-ok').focus();
  for (const b of boards) {
    const m = b.el.querySelector(`[data-tier="${top.tier}"]`);
    if (m) { m.classList.remove('cjp-hit'); void m.offsetWidth; m.classList.add('cjp-hit'); }
  }
  return shownAll;
}
