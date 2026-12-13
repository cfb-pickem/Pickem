// js/casino/roulette.js: Picky's roulette table (European single zero or
// American double zero), every inside and outside bet.
//
// Bets are built on the page and checked with rouletteLogic.coverage() (the
// same rules the server uses), then sent all at once: casino_roulette_spin
// draws the pocket with Postgres' secure RNG, takes the whole stake and pays
// in one transaction. The wheel animation only shows the pocket it was given.

import { WHEELS, DZ, color, label, layoutRows, coverage, PAYS, KIND_NAMES, MAX_BETS } from './rouletteLogic.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { balanceAfterResult } from './pace.js';
import { historyPanel } from './history.js';
import { scheduleClick, fanfare, soundEnabled, unlock } from '../slotsound.js';
import { pop } from './fx.js';

const CSS = `
.crl{max-width:640px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0)}
.crl-top{display:flex;gap:.6rem;align-items:center;justify-content:center;flex-wrap:wrap;margin-bottom:.5rem}
.crl-seg{display:flex;gap:.3rem}
.crl-seg button,.crl-modes button{min-height:40px;padding:0 .7rem;border-radius:999px;border:1px solid rgba(218,165,32,.45);background:transparent;
  color:var(--cfp-ivory,#f5f0e0);font:600 .74rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.crl-seg button[aria-pressed="true"],.crl-modes button[aria-pressed="true"]{background:var(--cfp-gold,#DAA520);color:#000}
.crl-stage{display:grid;grid-template-columns:auto 1fr;gap:.8rem;align-items:center;justify-content:center;margin:.4rem 0}
@media (max-width:520px){.crl-stage{grid-template-columns:1fr;justify-items:center}}
.crl-wheelbox{position:relative;width:200px;height:200px}
.crl-wheel{position:absolute;inset:0;border-radius:50%;border:8px solid #5b3a1a;box-shadow:0 0 0 3px #daa520,0 8px 24px rgba(0,0,0,.6);
  transition:transform 4.2s cubic-bezier(.15,.65,.12,1)}
.crl-wheel span{position:absolute;left:50%;top:50%;width:18px;margin-left:-9px;text-align:center;font:700 9px/1 'Oswald',sans-serif;color:#fff}
.crl-hub{position:absolute;inset:34%;border-radius:50%;background:radial-gradient(circle,#f0c75e,#8a6510);box-shadow:0 0 8px rgba(0,0,0,.6)}
.crl-orbit{position:absolute;inset:0;z-index:2;pointer-events:none;will-change:transform}
.crl-wheelbox::after{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;z-index:2;
  background:radial-gradient(circle at 34% 26%,rgba(255,255,255,.28),rgba(255,255,255,0) 42%),radial-gradient(circle,rgba(0,0,0,0) 58%,rgba(0,0,0,.35) 72%,rgba(0,0,0,0) 74%)}
.crl-ball{position:absolute;left:50%;top:6px;will-change:transform;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff,#bbb);
  box-shadow:0 1px 3px rgba(0,0,0,.7);z-index:2}
.crl-ptr{position:absolute;left:50%;top:-6px;margin-left:-7px;width:0;height:0;border:7px solid transparent;border-top-color:#fde68a;z-index:3}
.crl-out{text-align:center}
.crl-num{display:inline-flex;align-items:center;justify-content:center;width:4.2rem;height:4.2rem;border-radius:50%;font:700 2rem 'Oswald',sans-serif;
  color:#fff;border:3px solid #fde68a;background:#111}
.crl-num.red{background:#b91c1c}.crl-num.green{background:#15803d}.crl-num.black{background:#111}
.crl-msg{min-height:2.6em;margin-top:.3rem;font:700 1rem/1.3 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#d1d5db}
.crl-msg.won{color:#fde68a}
.crl-board{display:flex;gap:.2rem;justify-content:center;flex-wrap:wrap;margin:.2rem 0 .5rem;min-height:1.6rem}
.crl-dot{width:1.6rem;height:1.6rem;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 .7rem 'Oswald',sans-serif;color:#fff}
.crl-dot.red{background:#b91c1c}.crl-dot.black{background:#1f2937}.crl-dot.green{background:#15803d}
.crl-modes{display:flex;gap:.25rem;flex-wrap:wrap;justify-content:center;margin:.4rem 0}
.crl-felt{background:radial-gradient(120% 100% at 50% 0%,#14703a,#0b3d21);border:3px solid #5b3a1a;border-radius:14px;padding:8px;
  box-shadow:inset 0 0 30px rgba(0,0,0,.5)}
.crl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
.crl-z{display:grid;gap:3px;margin-bottom:3px}
.crl-c{position:relative;min-height:40px;border:1px solid rgba(255,255,255,.55);border-radius:4px;display:flex;align-items:center;justify-content:center;
  font:700 .95rem 'Oswald',sans-serif;color:#fff;cursor:pointer;background:transparent;user-select:none}
.crl-c.red{background:rgba(185,28,28,.85)}.crl-c.black{background:rgba(17,17,17,.85)}.crl-c.green{background:rgba(21,128,61,.9)}
.crl-c.sel{outline:3px solid #fde68a;outline-offset:-3px}
.crl-c.hit{animation:crlHit .6s ease-in-out 5}
@keyframes crlHit{50%{box-shadow:0 0 0 3px #fde68a,0 0 18px #fde68a}}
.crl-outs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;margin-top:3px}
.crl-outs2{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3px;margin-top:3px}
.crl-outs2 .crl-c{font-size:.72rem}
.crl-chip{position:absolute;right:2px;top:2px;min-width:20px;height:20px;padding:0 3px;border-radius:999px;background:#fde68a;color:#000;
  border:2px dashed #7a5a0a;font:700 .6rem/16px 'Oswald',sans-serif;box-shadow:0 2px 0 #5b4508,0 4px 0 #3d2f05}
.crl-bets{margin-top:.5rem;font-size:.8rem;color:#e5e7eb}
.crl-bets li{display:flex;justify-content:space-between;align-items:center;gap:.4rem;padding:.15rem 0;border-bottom:1px solid rgba(255,255,255,.06)}
.crl-bets button{min-height:32px;min-width:32px;border-radius:.4rem;border:1px solid rgba(255,255,255,.25);background:transparent;color:#fca5a5;cursor:pointer}
.crl-row{display:flex;gap:.45rem;justify-content:center;flex-wrap:wrap;margin-top:.6rem}
.crl-go{min-height:54px;min-width:9rem;border:0;border-radius:999px;cursor:pointer;font:700 1.25rem 'Oswald',sans-serif;letter-spacing:.16em;
  text-transform:uppercase;color:#1a1200;background:linear-gradient(180deg,#fde68a,#daa520);box-shadow:0 4px 0 #8a6510}
.crl-go:disabled{opacity:.55;cursor:wait}
.crl-sm{min-height:44px;padding:0 .8rem;border-radius:.5rem;border:1px solid rgba(255,255,255,.25);background:transparent;color:#e5e7eb;
  font:600 .72rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.crl-tot{text-align:center;font:600 .78rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#b4b9c2;margin-top:.35rem}
@media (max-width:480px){
  .crl{display:flex;flex-direction:column}.crl-bets{order:9}.crl-hist{order:10}
  .crl-top{margin-bottom:2px}.crl-seg button{min-height:26px;padding:0 .5rem;font-size:.58rem}
  .crl-stage{grid-template-columns:auto 1fr;justify-items:stretch;gap:.5rem;margin:.15rem 0}
  .crl-wheelbox{width:96px;height:96px}.crl-wheel{border-width:4px}.crl-wheel span{font-size:5px;width:10px;margin-left:-5px}
  .crl-ball{width:8px;height:8px;margin-left:-4px;top:3px}
  .crl-num{width:2.5rem;height:2.5rem;font-size:1.2rem;border-width:2px}
  .crl-msg{min-height:2.5em;margin-top:.1rem;font-size:.76rem;line-height:1.25}
  .crl-board{flex-wrap:nowrap;overflow:hidden;min-height:1.1rem;height:1.1rem;margin:0}.crl-dot{width:1.1rem;height:1.1rem;flex:none;font-size:.55rem}
  .crl-modes{flex-wrap:nowrap;overflow-x:auto;justify-content:flex-start;margin:.2rem 0;scrollbar-width:none}
  .crl-modes button{min-height:30px;padding:0 .55rem;font-size:.6rem;flex:none}
  .crl-felt{display:grid;grid-template-columns:24px minmax(0,1fr) 30px;grid-template-areas:"z g c" ". d ." ". e .";gap:2px;padding:4px;border-width:2px;border-radius:10px}
  .crl-felt .crl-c{min-height:0;font-size:.66rem;border-radius:3px}
  .crl-z{grid-area:z;grid-template-columns:1fr!important;grid-auto-rows:1fr;margin:0;gap:2px}
  .crl-grid{grid-area:g;grid-template-columns:repeat(12,minmax(0,1fr));grid-template-rows:repeat(3,30px);gap:2px}
  .crl-grid>:nth-child(3n+1){grid-row:3}.crl-grid>:nth-child(3n+2){grid-row:2}.crl-grid>:nth-child(3n){grid-row:1}
  .crl-felt>:nth-child(3){grid-area:c;display:flex;flex-direction:column-reverse;margin:0;gap:2px}
  .crl-felt>:nth-child(3) .crl-c{flex:1;font-size:.5rem;line-height:1;text-align:center}
  .crl-felt>:nth-child(5){grid-area:d;margin:0}.crl-outs2{grid-area:e;margin:0}
  .crl-felt>:nth-child(5) .crl-c,.crl-outs2 .crl-c{height:26px;font-size:.62rem}
  .crl-chip{right:-3px;top:-5px;min-width:14px;height:14px;padding:0 2px;font-size:.48rem;line-height:10px;border-width:1px;z-index:1}
  .crl-tot{margin-top:.15rem;font-size:.66rem}
  .crl-row{flex-wrap:nowrap;gap:.3rem;margin-top:.2rem}
  .crl-sm{min-height:40px;padding:0 .5rem;font-size:.62rem}
  .crl-go{min-height:42px;min-width:0;flex:1;font-size:1.05rem}
}
@media (prefers-reduced-motion:reduce){.crl-wheel{transition:none}.crl-c.hit{animation:none;outline:3px solid #fde68a}}
`;

function injectCss() {
  if (document.getElementById('casino-roulette-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-roulette-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const KEY = 'cz-roulette-wheel';

// The wheel's CSS curve, solved in JS so the ball can ride the same motion once it drops into a pocket.
const WHEEL_MS = 4200;
function bezier(x1, y1, x2, y2) {
  const f = (a, b, t) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  return x => { let lo = 0, hi = 1, t = x; for (let i = 0; i < 22; i++) { t = (lo + hi) / 2; if (f(x1, x2, t) < x) lo = t; else hi = t; } return f(y1, y2, t); };
}
const WHEEL_EASE = bezier(.15, .65, .12, 1);
/** The ball: spins the other way on the outer track, loses speed, drops, rattles between frets, then rides the
 *  winning pocket (which the wheel parks under the pointer). Keyframes only (transform), sampled from the wheel curve. */
function rollBall(box, rot0, rot1) {
  const orbit = box.querySelector('.crl-orbit'), ball = box.querySelector('.crl-ball');
  if (!orbit?.animate) return;
  const W = t => rot0 + (rot1 - rot0) * WHEEL_EASE(t), td = 0.6, S = 360 * 5;
  const ad = W(td) - rot1, kf = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    let a;
    if (t <= td) a = ad - S * Math.pow(1 - t / td, 1.7);
    else {
      const k = (t - td) / (1 - td);
      a = W(t) - rot1 + 16 * Math.exp(-k * 9) * Math.sin(k * 34);   // rattle over the frets, damped
    }
    kf.push({ transform: `rotate(${a.toFixed(2)}deg)`, offset: t });
  }
  orbit.animate(kf, { duration: WHEEL_MS, easing: 'linear', fill: 'forwards' });
  const R = 24;
  ball.animate([
    { transform: `translateY(${ball.dataset.in ? R : 0}px)`, offset: 0 },
    { transform: 'translateY(0px)', offset: 0.05 },
    { transform: 'translateY(0px)', offset: td - 0.05, easing: 'cubic-bezier(.5,0,.9,.6)' },
    { transform: `translateY(${R}px)`, offset: td + 0.02, easing: 'ease-out' },
    { transform: `translateY(${R - 9}px)`, offset: td + 0.06, easing: 'ease-in' },
    { transform: `translateY(${R}px)`, offset: td + 0.1, easing: 'ease-out' },
    { transform: `translateY(${R - 4}px)`, offset: td + 0.13, easing: 'ease-in' },
    { transform: `translateY(${R}px)`, offset: td + 0.16 },
    { transform: `translateY(${R}px)`, offset: 1 },
  ], { duration: WHEEL_MS, fill: 'forwards' });
  ball.dataset.in = '1';
}
const MODES = [['straight', 'Straight'], ['split', 'Split'], ['street', 'Street'], ['corner', 'Corner'], ['sixline', 'Six line'], ['trio', 'Trio'], ['top', 'Top line']];
const NEED = { split: 2, corner: 4, trio: 3 };

/** Pure: the bet a tap on number x makes in a mode (or a partial pick). */
export function betForTap(mode, x, picked = []) {
  if (mode === 'straight') return { kind: 'straight', nums: [x] };
  if (mode === 'street') { if (x < 1 || x > 36) return null; const a = 3 * Math.floor((x - 1) / 3) + 1; return { kind: 'street', nums: [a, a + 1, a + 2] }; }
  if (mode === 'sixline') {
    if (x < 1 || x > 36) return null;
    let a = 3 * Math.floor((x - 1) / 3) + 1; if (a > 31) a = 31;
    return { kind: 'sixline', nums: [a, a + 1, a + 2, a + 3, a + 4, a + 5] };
  }
  const next = picked.includes(x) ? picked.filter(y => y !== x) : [...picked, x];
  if (next.length < NEED[mode]) return { partial: next };
  return { kind: mode, nums: next.slice(0, NEED[mode]) };
}

/** Pure: same spot? (bets merge by adding amounts) */
export const sameBet = (a, b) => a.kind === b.kind && (a.n ?? null) === (b.n ?? null)
  && JSON.stringify([...(a.nums || [])].sort((x, y) => x - y)) === JSON.stringify([...(b.nums || [])].sort((x, y) => x - y));

export function betName(b) {
  if (b.kind === 'dozen') return ['1st 12', '2nd 12', '3rd 12'][b.n - 1];
  if (b.kind === 'column') return `Column ${b.n} (2 to 1)`;
  if (b.nums && b.nums.length) return `${KIND_NAMES[b.kind]} ${b.nums.map(label).join('-')}`;
  return KIND_NAMES[b.kind];
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  let wheel = WHEELS[localStorage.getItem(KEY)] ? localStorage.getItem(KEY) : 'european';
  let mode = 'straight';
  let picked = [];
  let bets = [];
  let last = [];
  let busy = false;
  let rot = 0;

  el.innerHTML = `<div class="crl" data-testid="roulette">
    <div class="crl-top">
      <div class="crl-seg" role="group" aria-label="Wheel">
        <button type="button" data-w="european" data-testid="roulette-eu">European (0)</button>
        <button type="button" data-w="american" data-testid="roulette-us">American (0, 00)</button>
      </div>
    </div>
    <div class="crl-stage">
      <div class="crl-wheelbox"><div class="crl-ptr"></div><div class="crl-orbit"><div class="crl-ball"></div></div><div class="crl-wheel" data-testid="roulette-wheel"></div><div class="crl-hub"></div></div>
      <div class="crl-out">
        <div class="crl-num" data-testid="roulette-pocket">?</div>
        <div class="crl-msg" data-testid="roulette-result" aria-live="polite">Place your bets</div>
        <div class="crl-board" aria-label="Last numbers"></div>
      </div>
    </div>
    <div class="crl-bet"></div>
    <div class="crl-modes" role="group" aria-label="Bet type"></div>
    <div class="crl-felt">
      <div class="crl-z"></div>
      <div class="crl-grid"></div>
      <div class="crl-outs"></div>
      <div class="crl-outs2"></div>
      <div class="crl-outs"></div>
    </div>
    <div class="crl-tot" data-testid="roulette-total"></div>
    <ul class="crl-bets" data-testid="roulette-bets"></ul>
    <div class="crl-row">
      <button type="button" class="crl-sm" data-act="clear" data-testid="roulette-clear">Clear</button>
      <button type="button" class="crl-sm" data-act="rebet" data-testid="roulette-rebet">Rebet</button>
      <button type="button" class="crl-sm" data-act="double" data-testid="roulette-double">Double</button>
      <button type="button" class="crl-go" data-testid="roulette-spin">Spin</button>
    </div>
    <div class="crl-hist"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const chip = casino.betInput($('.crl-bet'), { initial: 100, testid: 'roulette-chip', rebet: false });   // the felt has its own Rebet / 2x
  const wheelEl = $('.crl-wheel'); const numEl = $('.crl-num'); const msg = $('.crl-msg'); const spinBtn = $('.crl-go');
  const board = $('.crl-board');
  const hist = historyPanel($('.crl-hist'), casino, 'roulette', {
    testid: 'roulette-history',
    onRows: rows => {
      board.innerHTML = rows.filter(r => r.summary && r.summary.pocket != null).slice(0, 12)
        .map(r => `<span class="crl-dot ${color(r.summary.pocket)}">${label(r.summary.pocket)}</span>`).join('');
    },
  });

  function drawWheel() {
    const W = WHEELS[wheel]; const N = W.pockets; const seg = 360 / N;
    const stops = W.order.map((p, i) => `${color(p) === 'red' ? '#b91c1c' : color(p) === 'green' ? '#15803d' : '#111'} ${i * seg}deg ${(i + 1) * seg}deg`);
    wheelEl.style.background = `conic-gradient(${stops.join(',')})`;
    wheelEl.innerHTML = W.order.map((p, i) => `<span style="transform:rotate(${(i + 0.5) * seg}deg) translateY(-84px)">${label(p)}</span>`).join('');
    el.querySelectorAll('[data-w]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.w === wheel)));
  }

  function drawModes() {
    $('.crl-modes').innerHTML = MODES.map(([k, n]) => `<button type="button" data-mode="${k}" data-testid="roulette-mode-${k}" aria-pressed="${k === mode}">${k === 'top' ? (wheel === 'american' ? 'Top line' : 'First four') : n}</button>`).join('');
    el.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      picked = [];
      if (b.dataset.mode === 'top') { add({ kind: wheel === 'american' ? 'basket' : 'first_four' }); return; }
      mode = b.dataset.mode;
      drawModes(); paintSel();
      if (NEED[mode]) casino.toast(`Tap ${NEED[mode]} numbers for a ${KIND_NAMES[mode].toLowerCase()}.`);
    }));
  }

  const cell = (x, cls = '') => `<div class="crl-c ${color(x)} ${cls}" data-x="${x}" data-testid="roulette-n-${label(x)}" role="button" tabindex="0">${label(x)}</div>`;
  const outCell = (kind, n, text) => `<div class="crl-c ${kind === 'red' ? 'red' : kind === 'black' ? 'black' : ''}" data-kind="${kind}"${n ? ` data-n="${n}"` : ''} data-testid="roulette-${kind}${n ? '-' + n : ''}" role="button" tabindex="0">${text}</div>`;

  function drawFelt() {
    const z = wheel === 'american' ? [0, DZ] : [0];
    $('.crl-z').style.gridTemplateColumns = `repeat(${z.length}, 1fr)`;
    $('.crl-z').innerHTML = z.map(x => cell(x)).join('');
    $('.crl-grid').innerHTML = layoutRows().map(r => r.map(x => cell(x)).join('')).join('');
    const outs = el.querySelectorAll('.crl-outs');
    outs[0].innerHTML = [1, 2, 3].map(n => outCell('column', n, '2 to 1')).join('');
    $('.crl-outs2').innerHTML = [['low', '1-18'], ['even', 'Even'], ['red', 'Red'], ['black', 'Black'], ['odd', 'Odd'], ['high', '19-36']].map(([k, t]) => outCell(k, null, t)).join('');
    outs[1].innerHTML = [1, 2, 3].map(n => outCell('dozen', n, ['1st 12', '2nd 12', '3rd 12'][n - 1])).join('');
    el.querySelectorAll('.crl-c').forEach(c => {
      const go = () => tap(c);
      c.addEventListener('click', go);
      c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    paintChips();
  }

  function paintSel() {
    el.querySelectorAll('.crl-c[data-x]').forEach(c => c.classList.toggle('sel', picked.includes(Number(c.dataset.x))));
  }

  function paintChips() {
    el.querySelectorAll('.crl-chip').forEach(c => c.remove());
    const on = (c, amt) => { const s = document.createElement('span'); s.className = 'crl-chip'; s.textContent = amt >= 1000 ? `${Math.round(amt / 100) / 10}K` : amt; c.appendChild(s); };
    for (const b of bets) {
      let c = null;
      if (b.kind === 'straight') c = el.querySelector(`.crl-c[data-x="${b.nums[0]}"]`);
      else if (b.kind === 'dozen' || b.kind === 'column') c = el.querySelector(`.crl-c[data-kind="${b.kind}"][data-n="${b.n}"]`);
      else if (!b.nums) c = el.querySelector(`.crl-c[data-kind="${b.kind}"]`);
      if (c) on(c, b.amount);
    }
    const total = bets.reduce((a, b) => a + b.amount, 0);
    $('.crl-tot').textContent = bets.length ? `${bets.length} bet${bets.length > 1 ? 's' : ''}, ${fmt(total)} on the table` : 'Tap the felt to bet the chip amount';
    $('.crl-bets').innerHTML = bets.map((b, i) => `<li><span>${betName(b)} <small>(${PAYS[b.kind]} to 1)</small></span><span>${fmt(b.amount)}
      <button type="button" data-rm="${i}" aria-label="Remove ${betName(b)}">x</button></span></li>`).join('');
    el.querySelectorAll('[data-rm]').forEach(x => x.addEventListener('click', () => { if (busy) return; bets.splice(Number(x.dataset.rm), 1); paintChips(); }));
  }

  function add(bet) {
    if (busy) return;
    const amount = chip.value;
    if (!Number.isInteger(amount) || amount < 1) { casino.toast('Pick a chip amount first.'); return; }
    const b = { ...bet, amount };
    try { coverage(wheel, b); } catch (e) { casino.toast(e.message.replace(/^./, c => c.toUpperCase()) + '.'); return; }
    const ex = bets.find(x => sameBet(x, b));
    if (ex) ex.amount += amount;
    else if (bets.length >= MAX_BETS) { casino.toast(`${MAX_BETS} bets a spin is the limit.`); return; }
    else bets.push(b);
    unlock();
    if (soundEnabled()) scheduleClick(0, 0.6, 0);
    paintChips();
  }

  function tap(c) {
    if (busy) return;
    if (c.dataset.kind) { add({ kind: c.dataset.kind, ...(c.dataset.n ? { n: Number(c.dataset.n) } : {}) }); return; }
    const x = Number(c.dataset.x);
    const r = betForTap(mode, x, picked);
    if (!r) { casino.toast('That bet needs numbers from the grid.'); return; }
    if (r.partial) { picked = r.partial; paintSel(); return; }
    picked = []; paintSel();
    add(r);
  }

  async function spin() {
    if (busy) return;
    if (chip.held) return;
    if (!bets.length) { casino.toast('Put a bet on the felt first.'); return; }
    busy = true; spinBtn.disabled = true;
    el.querySelectorAll('.crl-c.hit').forEach(c => c.classList.remove('hit'));
    msg.className = 'crl-msg'; msg.textContent = 'No more bets';
    unlock();
    const sent = bets.map(b => ({ ...b }));
    let res;
    try {
      res = await casino.rpc('casino_roulette_spin', { p_wheel: wheel, p_bets: sent });
    } catch (err) {
      casino.toast(err.message);
      msg.textContent = 'Place your bets';
      busy = false; spinBtn.disabled = false;
      return;
    }
    casino.setBalance(Number(res.balance) - Number(res.payout));
    const W = WHEELS[wheel]; const seg = 360 / W.pockets; const idx = W.order.indexOf(res.pocket);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const want = ((-((idx + 0.5) * seg) % 360) + 360) % 360;
    const cur = ((rot % 360) + 360) % 360, cur0 = rot;
    let delta = want - cur;
    if (delta > 0) delta -= 360;
    rot += delta - 360 * (reduce ? 0 : 6);
    const rot0 = cur0;
    wheelEl.style.transform = `rotate(${rot}deg)`;
    if (!reduce) rollBall(el, rot0, rot);
    if (soundEnabled()) for (let i = 0; i < 24; i++) scheduleClick(i * 0.06 + i * i * 0.004, 0.4, 0);
    await new Promise(r => setTimeout(r, reduce ? 150 : 4300));
    numEl.textContent = res.label;
    numEl.className = `crl-num ${res.color}`;
    pop(numEl, { from: 0.4, ms: 520 });
    el.querySelectorAll(`.crl-c[data-x="${res.pocket}"]`).forEach(c => c.classList.add('hit'));
    const pay = Number(res.payout); const total = Number(res.total);
    if (pay > 0) {
      msg.className = 'crl-msg won';
      msg.textContent = `${res.label} ${res.color}. Paid ${fmt(pay)} (${pay > total ? '+' : ''}${fmt(pay - total)})`;
      if (pay >= total * 10 && soundEnabled()) fanfare();
      if (pay >= total * 20) casino.say(`${res.label}! Straight up. Somebody check the wheel.`);
    } else {
      msg.className = 'crl-msg';
      msg.textContent = `${res.label} ${res.color}. The house thanks you.`;
    }
    last = sent;
    bets = [];
    paintChips();
    await balanceAfterResult(casino, Number(res.balance));   // the header moves after the result is up
    busy = false; spinBtn.disabled = false;
    hist.refresh();
    casino.roundOver();
  }

  el.querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', () => {
    if (busy || b.dataset.w === wheel) return;
    wheel = b.dataset.w;
    try { localStorage.setItem(KEY, wheel); } catch { /* fine */ }
    bets = bets.filter(x => { try { coverage(wheel, x); return true; } catch { return false; } });
    picked = [];
    drawWheel(); drawModes(); drawFelt();
  }));
  $('[data-act="clear"]').addEventListener('click', () => { if (!busy) { bets = []; picked = []; paintSel(); paintChips(); } });
  $('[data-act="rebet"]').addEventListener('click', () => {
    if (busy) return;
    if (!last.length) { casino.toast('Nothing to rebet yet.'); return; }
    bets = last.filter(x => { try { coverage(wheel, x); return true; } catch { return false; } }).map(x => ({ ...x }));
    paintChips();
  });
  $('[data-act="double"]').addEventListener('click', () => { if (!busy) { bets.forEach(b => { b.amount *= 2; }); paintChips(); } });
  spinBtn.addEventListener('click', spin);
  drawWheel(); drawModes(); drawFelt();
}
