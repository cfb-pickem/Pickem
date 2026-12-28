// js/casino/roulette.js: Picky's roulette table (European single zero or
// American double zero), every inside and outside bet.
//
// Bets are built on the page and checked with rouletteLogic.coverage() (the
// same rules the server uses), then sent all at once: casino_roulette_spin
// draws the pocket with Postgres' secure RNG, takes the whole stake and pays
// in one transaction. The wheel animation only shows the pocket it was given.
//
// The round plays like a live table (2026-12-13, "it should feel realistic"):
// Spin pushes the rotor and the camera cuts to the wheel; the ball is thrown
// as soon as the server's pocket is back (rouletteWheel.js plans its run
// backwards from that pocket), "No more bets", the ball drops off the rim,
// clips a diamond and rattles in, the number is called, then back on the felt
// the dolly goes on the number, losing chips are swept and winners are paid.

import { WHEELS, DZ, color, label, layoutRows, coverage, settle, PAYS, KIND_NAMES, MAX_BETS } from './rouletteLogic.js';
import { WheelView, spinSound } from './rouletteWheel.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { balanceAfterResult, reducedMotion, sleep } from './pace.js';
import { historyPanel } from './history.js';
import { scheduleClick, winStop, soundEnabled, unlock, sfx } from '../slotsound.js';
import { pop } from './fx.js';
import { ladder, ring } from './reelfx.js';
import { bonusBox, setBonus } from './bonus.js';
import { loadRanks } from './rank.js';

const CSS = `
.crl{position:relative;isolation:isolate;max-width:640px;margin:0 auto;color:var(--cz-ivory,#efe8d6)}
.crl-top{display:flex;gap:.6rem;align-items:center;justify-content:center;flex-wrap:wrap;margin-bottom:.5rem}
.crl-seg{display:flex;gap:.25rem}
.crl-seg button,.crl-modes button{min-height:40px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;
  color:var(--cz-muted,#a29d8e);font:500 .74rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.crl-seg button[aria-pressed="true"],.crl-modes button[aria-pressed="true"]{background:var(--cz-panel-2,#1a201c);border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e)}
.crl-stage{display:grid;grid-template-columns:auto 1fr;gap:.8rem;align-items:center;justify-content:center;margin:.4rem 0}
@media (max-width:520px){.crl-stage{grid-template-columns:1fr;justify-items:center}}
.crl-wheelbox{position:relative;width:240px;height:158px}
.crl-view{position:absolute;left:0;top:0;transform-origin:0 0;z-index:6;pointer-events:none;will-change:transform}
.crl-view.fly{transition:transform .55s cubic-bezier(.2,.75,.2,1)}
.crl-view canvas{display:block}
.crl-cam{position:absolute;left:-6px;right:-6px;z-index:5;opacity:0;visibility:hidden;border-radius:var(--cz-r,10px);cursor:pointer;
  background:radial-gradient(70% 55% at 50% 40%,rgba(70,46,20,.3),rgba(8,6,4,0)),#080604;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));
  transition:opacity .35s,visibility 0s .35s}
.crl.cam-on .crl-cam{opacity:1;visibility:visible;transition:opacity .3s}
.crl-call{position:absolute;left:0;right:0;text-align:center;font:600 1.35rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;
  color:var(--cz-brass-hi,#dfbd6e);min-height:1.6em;font-variant-numeric:tabular-nums}
.crl-call b{display:inline-block;min-width:2.4em;padding:0 .35em;margin-right:.3em;border-radius:var(--cz-r-sm,6px);color:#fff;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.crl-call b.red{background:#b91c1c}.crl-call b.black{background:#111}.crl-call b.green{background:#15803d}
.crl-skip{position:absolute;top:8px;right:12px;font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.crl-out{text-align:center}
.crl-num{display:inline-flex;align-items:center;justify-content:center;width:4.2rem;height:4.2rem;border-radius:50%;font:600 2rem 'Oswald',sans-serif;
  font-variant-numeric:tabular-nums;color:#fff;border:2px solid var(--cz-line-strong,rgba(201,162,74,.6));background:#111}
.crl-num:empty{visibility:hidden}
.crl-num.red{background:#b91c1c}.crl-num.green{background:#15803d}.crl-num.black{background:#111}
.crl-msg{min-height:2.6em;margin-top:.3rem;font:500 1rem/1.3 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums}
.crl-msg.won{color:var(--cz-win,#7cc48a)}.crl-msg.lost{color:var(--cz-loss,#e07b6e)}
.crl-board{display:flex;gap:.15rem;justify-content:center;align-items:center;flex-wrap:wrap;margin:.2rem auto 0;min-height:1.7rem;max-width:22rem;padding:2px 5px;
  background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px)}
.crl-board:empty,.crl-split:empty{visibility:hidden}
.crl-dot{min-width:1.45rem;height:1.45rem;display:flex;align-items:center;justify-content:center;font:600 .78rem 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums}
.crl-dot.red{color:#e5534b}.crl-dot.black{color:var(--cz-ivory,#efe8d6)}
.crl-dot.green{color:#4fae6a}
.crl-dot.now{border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:4px;font-size:.92rem}
.crl-split{display:flex;height:3px;max-width:22rem;margin:3px auto 0;border-radius:2px;overflow:hidden;background:var(--cz-panel-2,#1a201c)}
.crl-split i{display:block;height:100%}.crl-split .r{background:#dc2626}.crl-split .g{background:#16a34a}.crl-split .b{background:#d1d5db}
.crl-modes{display:flex;gap:.25rem;flex-wrap:wrap;justify-content:center;margin:.4rem 0}
.crl-felt{position:relative;background:radial-gradient(120% 100% at 50% 0%,#17783f,#0b3d21);border:3px solid #5b3a1a;border-radius:14px;padding:8px;
  box-shadow:inset 0 0 30px rgba(0,0,0,.5)}
.crl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
.crl-z{display:grid;gap:3px;margin-bottom:3px}
.crl-c{position:relative;min-height:40px;border:1px solid rgba(255,255,255,.55);border-radius:4px;display:flex;align-items:center;justify-content:center;
  font:600 .95rem 'Oswald',sans-serif;color:#fff;cursor:pointer;background:transparent;user-select:none}
.crl-c.red{background:rgba(185,28,28,.85)}.crl-c.black{background:rgba(17,17,17,.85)}.crl-c.green{background:rgba(21,128,61,.9)}
.crl-c.sel{outline:3px solid var(--cz-brass-hi,#dfbd6e);outline-offset:-3px}
.crl-c.hit{animation:crlHit .6s ease-in-out 5}
.crl-c.won{box-shadow:inset 0 0 0 2px var(--cz-brass-hi,#dfbd6e)}
@keyframes crlHit{50%{box-shadow:inset 0 0 0 3px var(--cz-brass-hi,#dfbd6e)}}
.crl-outs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;margin-top:3px}
.crl-outs2{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3px;margin-top:3px}
.crl-outs2 .crl-c{font-size:.72rem}
.crl-chips{position:absolute;inset:0;pointer-events:none;z-index:2}
.crl-ch{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;box-sizing:border-box;border:3px dashed rgba(255,255,255,.92);
  background:radial-gradient(circle,var(--c) 0 50%,rgba(255,255,255,.9) 52% 57%,var(--c) 59%);color:var(--t);
  font:700 8px/20px 'Oswald',sans-serif;text-align:center;letter-spacing:0;white-space:nowrap;
  box-shadow:0 0 0 1px rgba(0,0,0,.45),0 2px 0 var(--c),0 2px 0 1px rgba(0,0,0,.4),0 4px 0 var(--c),0 4px 0 1px rgba(0,0,0,.4),0 6px 6px rgba(0,0,0,.45)}
.crl-ch.pay{z-index:1}
.crl-dolly{position:absolute;width:20px;height:28px;margin:-24px 0 0 -10px;z-index:3;filter:drop-shadow(0 3px 2px rgba(0,0,0,.6))}
.crl-bets{margin-top:.5rem;font-size:.8rem;color:var(--cz-ivory,#efe8d6)}
.crl-bets li{display:flex;justify-content:space-between;align-items:center;gap:.4rem;padding:.15rem 0;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14))}
.crl-bets small{color:var(--cz-muted,#a29d8e)}
.crl-bets button{min-height:32px;min-width:32px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);cursor:pointer}
.crl-row{display:flex;gap:.45rem;justify-content:center;flex-wrap:wrap;margin-top:.6rem}
.crl-go{min-height:54px;min-width:9rem;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 1.25rem 'Oswald',sans-serif;letter-spacing:.08em;
  text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a)}
.crl-go:active{background:var(--cz-brass-lo,#a8863a)}
.crl-go:disabled{opacity:.55;cursor:wait}
.crl-sm{min-height:44px;padding:0 .8rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);
  font:500 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.crl-tot{text-align:center;font:500 .8rem 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-muted,#a29d8e);margin-top:.35rem;font-variant-numeric:tabular-nums}
@media (max-width:480px){
  .crl{display:flex;flex-direction:column}.crl-bets{order:9}.crl-hist{order:10}
  .crl-top{margin-bottom:2px}.crl-seg button{position:relative;min-height:26px;padding:0 .5rem;font-size:.58rem}
  .crl-seg button::after{content:"";position:absolute;inset:-7px 0}
  .crl-stage{grid-template-columns:auto 1fr;justify-items:stretch;gap:.5rem;margin:.15rem 0}
  .crl-wheelbox{width:124px;height:82px}
  .crl-num{width:2.5rem;height:2.5rem;font-size:1.2rem;border-width:2px}
  .crl-msg{min-height:2.5em;margin-top:.1rem;font-size:.76rem;line-height:1.25}
  .crl-board{flex-wrap:nowrap;overflow:hidden;min-height:1.15rem;height:1.15rem;margin:0;padding:0 3px;gap:1px}
  .crl-dot{min-width:1.05rem;height:1.05rem;flex:none;font-size:.6rem}.crl-dot.now{font-size:.66rem}
  .crl-split{margin-top:2px;height:2px}
  .crl-modes{flex-wrap:nowrap;overflow-x:auto;justify-content:flex-start;margin:.2rem 0;scrollbar-width:none}
  .crl-modes button{min-height:30px;min-width:34px;padding:0 .25rem;font-size:.6rem;letter-spacing:.03em;flex:1 0 auto}   /* all seven in one row */
  .crl-felt{display:grid;grid-template-columns:24px minmax(0,1fr) 30px;grid-template-areas:"z g c" ". d ." ". e .";gap:2px;padding:4px;border-width:2px;border-radius:10px}
  .crl-felt .crl-c{min-height:0;font-size:.66rem;border-radius:3px}
  .crl-z{grid-area:z;grid-template-columns:1fr!important;grid-auto-rows:1fr;margin:0;gap:2px}
  .crl-grid{grid-area:g;grid-template-columns:repeat(12,minmax(0,1fr));grid-template-rows:repeat(3,30px);gap:2px}
  .crl-grid>:nth-child(3n+1){grid-row:3}.crl-grid>:nth-child(3n+2){grid-row:2}.crl-grid>:nth-child(3n){grid-row:1}
  .crl-felt>:nth-child(3){grid-area:c;display:flex;flex-direction:column-reverse;margin:0;gap:2px}
  .crl-felt>:nth-child(3) .crl-c{flex:1;font-size:.5rem;line-height:1;text-align:center}
  .crl-felt>:nth-child(5){grid-area:d;margin:0}.crl-outs2{grid-area:e;margin:0}
  .crl-felt>:nth-child(5) .crl-c,.crl-outs2 .crl-c{height:26px;font-size:.62rem}
  .crl-ch{width:19px;height:19px;margin:-10px 0 0 -10px;border-width:2px;font-size:6.5px;line-height:15px;
    box-shadow:0 0 0 1px rgba(0,0,0,.45),0 1.5px 0 var(--c),0 1.5px 0 1px rgba(0,0,0,.4),0 3px 0 var(--c),0 3px 0 1px rgba(0,0,0,.4),0 4px 4px rgba(0,0,0,.45)}
  .crl-dolly{width:15px;height:21px;margin:-18px 0 0 -7.5px}
  .crl-call{font-size:1.05rem}
  .crl-tot{margin-top:.15rem;font-size:.66rem}
  .crl-row{flex-wrap:nowrap;gap:.3rem;margin-top:.2rem}
  .crl-sm{min-height:40px;padding:0 .5rem;font-size:.62rem}
  .crl-go{min-height:42px;min-width:0;flex:1;font-size:1.05rem}
}
@media (prefers-reduced-motion:reduce){.crl-view.fly{transition:none}.crl-c.hit{animation:none;outline:3px solid var(--cz-brass-hi,#dfbd6e)}}
`;

function injectCss() {
  if (document.getElementById('casino-roulette-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-roulette-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const KEY = 'cz-roulette-wheel';

// The glass dolly the dealer sets on the winning number.
const DOLLY = `<svg viewBox="0 0 20 28" aria-hidden="true"><defs>
  <linearGradient id="crlDg" x1="0" x2="1"><stop offset="0" stop-color="#cfe8ff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#8fb3d9" stop-opacity=".6"/></linearGradient>
  <radialGradient id="crlDk" cx=".35" cy=".35"><stop offset="0" stop-color="#fff7cc"/><stop offset=".6" stop-color="#e6b422"/><stop offset="1" stop-color="#8a6510"/></radialGradient></defs>
  <path d="M4 25 L5.2 12 Q10 9.5 14.8 12 L16 25 Q10 28 4 25Z" fill="url(#crlDg)" stroke="rgba(255,255,255,.8)" stroke-width=".6"/>
  <ellipse cx="10" cy="12" rx="4.8" ry="1.7" fill="#f5d77a" stroke="#8a6510" stroke-width=".5"/>
  <circle cx="10" cy="7" r="4" fill="url(#crlDk)"/></svg>`;

// Chip colours by size, as on a real floor: white 1, red 5, green 25, black 100, purple 500, yellow 1K, orange 5K, pink 25K.
const DENOMS = [[25000, '#db2777', '#fff'], [5000, '#ea580c', '#fff'], [1000, '#eab308', '#1a1200'], [500, '#7c3aed', '#fff'],
  [100, '#18181b', '#fff'], [25, '#15803d', '#fff'], [5, '#c81e1e', '#fff'], [0, '#f3f4f6', '#111']];
const denom = n => DENOMS.find(d => n >= d[0]);
const short = n => (n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(n));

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

/** Pure: the last spin's bets again (x2 for Double), only those this wheel has. */
export const againBets = (wheel, last, times = 1) => last
  .filter(b => { try { coverage(wheel, b); return true; } catch { return false; } })
  .map(b => ({ ...b, amount: b.amount * times }));

/** Pure: the result line's color: green only when more came back than was staked, red under it. */
export const msgClass = (paid, staked) => `crl-msg${paid > staked ? ' won' : paid < staked ? ' lost' : ''}`;

/** Pure: the history row of a spin whose answer got lost, or null if it never went in.
 *  spin: {wheel, total, after: the newest row id before it (null = unknown)}. rows: casino_history, newest first. */
export function findSpin(rows, { wheel, total, after }) {
  if (after == null) return null;
  return (rows || []).find(r => Number(r.id) > after && Number(r.bet) === total && r.summary && r.summary.wheel === wheel) || null;
}

const SIMPLE = ['red', 'black', 'odd', 'even', 'low', 'high'];

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  let wheel = WHEELS[localStorage.getItem(KEY)] ? localStorage.getItem(KEY) : 'european';
  let mode = 'straight';
  let picked = [];
  let bets = [];
  let last = [];
  let busy = false;
  let bonus = { on: false };
  let resultUp = false;      // the last round's dolly, winners and payouts are still on the felt
  let camMode = 'box';
  let mute = null;
  let lastPockets = [];
  let seen = null;           // the newest spin the history has shown (null: not read yet)
  let lost = null;           // a spin that got no answer (it may have gone in): {wheel, total, after, sent}

  el.innerHTML = `<div class="crl" data-testid="roulette">
    <div class="crl-top">
      <div class="crl-seg" role="group" aria-label="Wheel">
        <button type="button" data-w="european" data-testid="roulette-eu">European (0)</button>
        <button type="button" data-w="american" data-testid="roulette-us">American (0, 00)</button>
      </div>
    </div>
    <div class="crl-stage">
      <div class="crl-wheelbox" data-testid="roulette-wheel"></div>
      <div class="crl-out">
        <div class="crl-num" data-testid="roulette-pocket" aria-label="Last number"></div>
        <div class="crl-msg" data-testid="roulette-result" aria-live="polite">Place your bets</div>
        <div class="crl-board" aria-label="Last numbers" data-testid="roulette-board"></div>
        <div class="crl-split" aria-hidden="true"></div>
      </div>
    </div>
    <div class="crl-bonus"></div>
    <div class="crl-bet"></div>
    <div class="crl-modes" role="group" aria-label="Bet type"></div>
    <div class="crl-felt">
      <div class="crl-z"></div>
      <div class="crl-grid"></div>
      <div class="crl-outs"></div>
      <div class="crl-outs2"></div>
      <div class="crl-outs"></div>
      <div class="crl-chips" aria-hidden="true"></div>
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
    <div class="crl-cam" data-testid="roulette-cam" aria-hidden="true"><span class="crl-skip">Tap to skip</span><div class="crl-call" data-testid="roulette-call"></div></div>
    <div class="crl-view" aria-hidden="true"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.crl');
  const chip = casino.betInput($('.crl-bet'), { initial: 100, testid: 'roulette-chip', rebet: false });   // the felt has its own Rebet / 2x
  const numEl = $('.crl-num'); const msg = $('.crl-msg'); const spinBtn = $('.crl-go');
  const board = $('.crl-board'); const split = $('.crl-split'); const felt = $('.crl-felt'); const chipsEl = $('.crl-chips');
  const box = $('.crl-wheelbox'); const viewEl = $('.crl-view'); const camEl = $('.crl-cam'); const callEl = $('.crl-call');
  const reduce = reducedMotion();
  const view = new WheelView(viewEl, { order: WHEELS[wheel].order, colorOf: color, labelOf: label, reduced: reduce });
  root.__view = view;   // for the perf / landing checks (tools/casino/cine/roulette-perf.mjs)

  function paintBoard() {
    const ps = lastPockets.filter(p => p.wheel === wheel || !p.wheel).map(p => p.pocket);
    board.innerHTML = ps.slice(0, 12).map((p, i) => `<span class="crl-dot ${color(p)}${i ? '' : ' now'}">${label(p)}</span>`).join('');
    const n = ps.length || 1, cnt = c => ps.filter(p => color(p) === c).length / n * 100;
    split.innerHTML = ps.length ? `<i class="r" style="width:${cnt('red')}%"></i><i class="g" style="width:${cnt('green')}%"></i><i class="b" style="width:${cnt('black')}%"></i>` : '';
    split.title = ps.length ? `Last ${ps.length}: ${Math.round(cnt('red'))}% red, ${Math.round(cnt('black'))}% black` : '';
  }
  const hist = historyPanel($('.crl-hist'), casino, 'roulette', {
    testid: 'roulette-history',
    onRows: rows => {
      seen = rows.length ? Number(rows[0].id) : 0;
      lastPockets = rows.filter(r => r.summary && r.summary.pocket != null).map(r => ({ pocket: r.summary.pocket, wheel: r.summary.wheel }));
      paintBoard();
      // the ball sits in the last winning pocket, like a real wheel between spins
      const lastHere = lastPockets.find(p => p.wheel === wheel);
      if (!busy && !view.ball && lastHere) view.rest(WHEELS[wheel].order.indexOf(lastHere.pocket));
      if (!busy) showLast(lastHere);
    },
  });

  // --- where the wheel sits: in its box on the table, or full size for the spin
  const rel = (a, b) => { const r = a.getBoundingClientRect(), h = b.getBoundingClientRect(); return { x: r.left - h.left, y: r.top - h.top, w: r.width, h: r.height }; };
  let camX = 0, camY = 0, camY0 = 0;
  function layoutView() {
    const W = root.clientWidth;
    if (!W) return;
    view.resize(Math.min(W, 560));
    const L = view.L, st = rel($('.crl-stage'), root);
    camX = (W - L.cw) / 2; camY0 = Math.max(0, st.y - 2);
    camEl.style.height = `${L.ch + 64}px`;
    callEl.style.top = `${L.ch + 12}px`;
    fitCam();
    place(camMode, false);
  }
  // The close-up opens over the wheel's spot, or wherever the player is looking if that spot is off screen
  // (a desktop felt is taller than the window, and Spin is at the bottom).
  function fitCam() {
    const L = view.L, H = L.ch + 64, r = root.getBoundingClientRect();
    const top = Math.max(0, -r.top) + 8, bot = Math.min(r.height, innerHeight - r.top) - 8;
    let y = camY0;
    if (camMode === 'cam' && (y - 8 < top || y - 8 + H > bot)) y = Math.min(Math.max(top + (bot - top - H) / 2, top), Math.max(0, r.height - H)) + 8;
    camY = y; camEl.style.top = `${camY - 8}px`;
  }
  function place(m, fly = true) {
    camMode = m;
    const L = view.L;
    if (!L) return;
    let x, y, s;
    if (m === 'cam') { x = camX; y = camY; s = 1; } else {
      const r = rel(box, root);
      s = Math.min(r.w / L.cw, r.h / L.ch) || 0.3;
      x = r.x + (r.w - L.cw * s) / 2; y = r.y + (r.h - L.ch * s) / 2;
    }
    viewEl.classList.toggle('fly', fly && !reduce);
    viewEl.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${s.toFixed(4)})`;
    // full resolution while it's big (and on the way); the box gets a small, cheap canvas
    if (m === 'cam') view.setOut(1);
    else if (!fly || reduce) view.setOut(s);
    else setTimeout(() => { if (camMode === 'box') view.setOut(s); }, 600);
  }
  function camOn() { root.classList.add('cam-on'); camEl.querySelector('.crl-skip').hidden = false; camMode = 'cam'; fitCam(); place('cam'); }
  function camOff() { root.classList.remove('cam-on'); place('box'); }
  const call = (html) => { callEl.innerHTML = html; };
  camEl.addEventListener('click', () => {
    if (!busy || view.speed !== 1) return;
    view.hurry(5);
    if (mute) mute();
    camEl.querySelector('.crl-skip').hidden = true;
  });

  // the number circle shows the last pocket on this wheel (empty, so hidden, before the first spin)
  function showLast(p) {
    numEl.textContent = p ? label(p.pocket) : '';
    numEl.className = p ? `crl-num ${color(p.pocket)}` : 'crl-num';
  }

  function drawWheel() {
    view.setWheel(WHEELS[wheel].order);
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

  // --- chips on the felt, where a dealer would put them: on the number, the line, the corner
  function spotOf(b) {
    const C = n => { const c = el.querySelector(`.crl-c[data-x="${n}"]`); if (!c) return null; const r = rel(c, felt); return [r.x + r.w / 2, r.y + r.h / 2, r]; };
    const at = q => { const c = el.querySelector(q); if (!c) return null; const r = rel(c, felt); return [r.x + r.w / 2, r.y + r.h / 2]; };
    if (b.kind === 'dozen' || b.kind === 'column') return at(`.crl-c[data-kind="${b.kind}"][data-n="${b.n}"]`);
    if (SIMPLE.includes(b.kind)) return at(`.crl-c[data-kind="${b.kind}"]`);
    let nums; try { nums = coverage(wheel, b); } catch { return null; }
    const pts = nums.map(C);
    if (pts.some(p => !p)) return null;
    const avg = ps => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
    if (b.kind === 'straight') return pts[0];
    if (b.kind === 'street' || b.kind === 'sixline') {   // on the row's outside line
      const starts = b.kind === 'street' ? [nums[0]] : [nums[0], nums[3]];
      return avg(starts.map(a => { const p = C(a), q = C(a + 1); return [p[0] + (p[0] - q[0]) / 2, p[1] + (p[1] - q[1]) / 2]; }));
    }
    const zero = n => n === 0 || n === DZ;
    const zs = nums.filter(zero).map(C), ns = nums.filter(n => !zero(n)).map(C);
    if (!zs.length) return avg(ns);
    if (!ns.length) return avg(zs);
    // on the line where the numbers meet the zero box, nudged toward the zero(s) it names
    const p = avg(ns), rs = zs.map(z => z[2]), zc = avg(zs);
    const x0 = Math.min(...rs.map(r => r.x)), x1 = Math.max(...rs.map(r => r.x + r.w)), y0 = Math.min(...rs.map(r => r.y)), y1 = Math.max(...rs.map(r => r.y + r.h));
    const q = [Math.min(Math.max(p[0], x0), x1), Math.min(Math.max(p[1], y0), y1)];
    return [q[0] + (zc[0] - q[0]) * 0.15, q[1] + (zc[1] - q[1]) * 0.15];
  }
  function chipAt(amount, spot, extra = '') {
    const s = document.createElement('span');
    const d = denom(amount);
    s.className = `crl-ch ${extra}`;
    s.style.setProperty('--c', d[1]); s.style.setProperty('--t', d[2]);
    s.textContent = short(amount);
    s._spot = spot;
    chipsEl.appendChild(s);
    putAt(s);
    return s;
  }
  function putAt(s) {
    const p = s._spot && s._spot();
    if (!p) { s.hidden = true; return; }
    s.hidden = false; s.style.left = `${p[0].toFixed(1)}px`; s.style.top = `${p[1].toFixed(1)}px`;
  }

  function paintChips() {
    if (!resultUp) {
      chipsEl.innerHTML = '';
      bets.forEach((b, i) => { chipAt(b.amount, () => spotOf(b)).dataset.i = i; });
    }
    const total = bets.reduce((a, b) => a + b.amount, 0);
    $('.crl-tot').textContent = bets.length ? `${bets.length} bet${bets.length > 1 ? 's' : ''}, ${fmt(total)} on the table` : resultUp ? $('.crl-tot').textContent || ' ' : 'Tap the felt to bet the chip amount';
    $('.crl-bets').innerHTML = bets.map((b, i) => `<li><span>${betName(b)} <small>(${PAYS[b.kind]} to 1)</small></span><span>${fmt(b.amount)}
      <button type="button" data-rm="${i}" aria-label="Remove ${betName(b)}">x</button></span></li>`).join('');
    el.querySelectorAll('[data-rm]').forEach(x => x.addEventListener('click', () => { if (busy) return; clearResult(); bets.splice(Number(x.dataset.rm), 1); paintChips(); }));
  }

  /** The next bet goes down: the dealer clears last round's dolly and chips. */
  function clearResult() {
    if (!resultUp) return;
    resultUp = false;
    chipsEl.innerHTML = '';
    el.querySelectorAll('.crl-c.hit, .crl-c.won').forEach(c => c.classList.remove('hit', 'won'));
    msg.className = 'crl-msg'; msg.textContent = 'Place your bets';
  }

  function add(bet) {
    if (busy) return;
    const amount = bonus.on ? bonus.stake : chip.value;
    if (!Number.isInteger(amount) || amount < 1) { casino.toast('Pick a chip amount first.'); return; }
    const b = { ...bet, amount };
    try { coverage(wheel, b); } catch (e) { casino.toast(e.message.replace(/^./, c => c.toUpperCase()) + '.'); return; }
    const ex = bets.find(x => sameBet(x, b));
    if (!ex && bets.length >= MAX_BETS) { casino.toast(`${MAX_BETS} bets a spin is the limit.`); return; }
    clearResult();
    if (bonus.on) bets = [b];   // one spot: the chip moves
    else if (ex) ex.amount += amount;
    else bets.push(b);
    unlock();
    if (soundEnabled()) { scheduleClick(0, 0.6, 0); scheduleClick(0.035, 0.35, 0.2); }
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

  const anim = (node, kf, o) => (reduce || !node.animate ? null : node.animate(kf, o));

  /** Back on the felt: dolly on the number, losers swept to the dealer, winners paid with a stack beside the bet. */
  async function settleFelt(sent, res) {
    const st = settle(wheel, sent, res.pocket);
    const won = new Map(st.wins.map(w => [w.i, w]));
    resultUp = true;
    const hitCell = el.querySelector(`.crl-c[data-x="${res.pocket}"]`);
    hitCell?.classList.add('hit');
    const d = document.createElement('span');
    d.className = 'crl-dolly'; d.innerHTML = DOLLY;
    d._spot = () => spotOf({ kind: 'straight', nums: [res.pocket] });
    chipsEl.appendChild(d); putAt(d);
    anim(d, [{ transform: 'translateY(-46px) scale(1.35)', opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1, offset: 0.7 },
      { transform: 'translateY(-4px) scale(1)', offset: 0.85 }, { transform: 'translateY(0) scale(1)', opacity: 1 }],
    { duration: 420, easing: 'ease-in' });
    if (soundEnabled()) scheduleClick(0.3, 0.9, 0.55);
    if (!reduce) await sleep(460);
    // the sweep
    const losers = [...chipsEl.querySelectorAll('.crl-ch[data-i]')].filter(c => !won.has(Number(c.dataset.i)));
    losers.forEach((c, k) => {
      const y = parseFloat(c.style.top) || 0;
      const a = anim(c, [{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${(felt.clientWidth / 2 - (parseFloat(c.style.left) || 0)) * 0.6}px,${-y - 40}px) scale(.8)`, opacity: 0 }],
        { duration: 430, delay: k * 25, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' });
      if (a) a.onfinish = () => c.remove(); else c.remove();
      if (soundEnabled() && k < 6) scheduleClick(k * 0.03, 0.25, 0.1);
    });
    if (losers.length && !reduce) await sleep(Math.min(700, 440 + losers.length * 25));
    // the payouts, one stack per winning bet, from the dealer's side
    let k = 0;
    for (const [i, w] of won) {
      const b = sent[i];
      if (['dozen', 'column', ...SIMPLE].includes(b.kind)) el.querySelector(`.crl-c[data-kind="${b.kind}"]${b.n ? `[data-n="${b.n}"]` : ''}`)?.classList.add('won');
      const s = chipAt(w.ret - w.amount, () => { const p = spotOf(b); return p && [p[0] + 11, p[1] - 9]; }, 'pay');
      const x = parseFloat(s.style.left) || 0, y = parseFloat(s.style.top) || 0;
      anim(s, [{ transform: `translate(${felt.clientWidth / 2 - x}px,${-y - 30}px)`, opacity: 0 }, { transform: 'translate(0,0)', opacity: 1 }],
        { duration: 420, delay: k * 110, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' });
      if (soundEnabled() && k < 8) { scheduleClick(0.38 + k * 0.11, 0.7, 0.25); scheduleClick(0.41 + k * 0.11, 0.4, 0.3); }
      k++;
    }
    if (k && !reduce) await sleep(440 + Math.min(k, 8) * 110);
  }

  // What became of a spin that got no answer. It went in: show its number and what it paid, so it isn't bet
  // twice (true). It never went in: the bets are still up (false). Still no signal: null.
  async function findLost() {
    let rows;
    try { rows = await casino.rpc('casino_history', { p_game: 'roulette' }); } catch { return null; }
    const { sent, total, ...was } = lost;
    const r = findSpin(rows, { total, ...was });
    lost = null;
    if (!r) return false;
    const p = Number(r.summary.pocket), pay = Number(r.payout);
    showLast({ pocket: p });
    view.rest(WHEELS[wheel].order.indexOf(p));
    msg.className = msgClass(pay, total);
    msg.textContent = `That spin went in: ${label(p)} ${color(p)}. ${pay > 0 ? `Paid ${fmt(pay)}` : 'No winners'}.`;
    last = sent; bets = [];
    chipsEl.innerHTML = ''; resultUp = true;   // stays up until the next bet
    $('.crl-tot').textContent = '';
    paintChips();
    hist.refresh();
    return true;
  }

  async function spin() {
    if (busy) return;
    if (chip.held) return;
    if (lost) {   // first find out what became of the last one
      busy = true; spinBtn.disabled = true;
      const wentIn = await findLost();
      busy = false; spinBtn.disabled = false;
      if (wentIn === null) { casino.toast('Still no connection. Your last spin will show here when it is back.'); return; }
      if (wentIn) return;
    }
    if (!bets.length) { casino.toast('Put a bet on the felt first.'); return; }
    busy = true; spinBtn.disabled = true;
    clearResult();
    picked = []; paintSel();   // a half picked split or corner goes back
    msg.className = 'crl-msg'; msg.textContent = 'No more bets';
    unlock();
    winStop();
    const sent = bets.map(b => ({ ...b })), free = bonus.on;
    bonus.busy(true);
    if (!reduce) { view.push(); call(''); camOn(); }
    if (soundEnabled()) scheduleClick(0, 0.5, 0.7);
    let res;
    const held = casino.hold(free ? 0 : sent.reduce((a, b) => a + b.amount, 0));   // the bets leave the header now; the rest waits for the ball (hold.js)
    try {
      if (free) { const { amount, ...spot } = sent[0]; res = await casino.rpc('casino_bonus_bet', { p_game: 'roulette', p_bet: amount, p_spot: { ...spot, wheel } }); }
      else res = await casino.rpc('casino_roulette_spin', { p_wheel: wheel, p_bets: sent });
    } catch (err) {
      held.release();
      casino.toast(err.message);
      msg.textContent = 'Place your bets';
      view.cancel(); camOff();
      if (free) loadRanks(casino);   // no answer: it may have gone in, so ask what's left (the shell asks for the balance)
      else if (!/^[0-9A-Z]{5}$/.test(err.code || '')) {   // not a refusal from the database: no answer
        lost = { wheel, total: sent.reduce((a, b) => a + b.amount, 0), after: seen, sent };
        await sleep(400);
        await findLost();
      }
      busy = false; spinBtn.disabled = false; bonus.busy(false);
      return;
    }
    held.land(res.balance);
    try { await perform(res, sent, held); }
    finally { held.release(); busy = false; spinBtn.disabled = false; if (free) setBonus(res.bonus); bonus.busy(false); }
    if (!free) hist.refresh(true, res.history);
    casino.roundOver();
  }

  async function perform(res, sent, held) {
    const idx = WHEELS[wheel].order.indexOf(res.pocket);
    const plan = view.launch(idx);
    if (!reduce) {
      mute = spinSound(soundEnabled() ? sfx : null, plan, view.now());
      view.until(plan.t0 + 0.9).then(() => { if (busy && !callEl.textContent) call('No more bets'); });
      await view.until(plan.tEnd + 0.12);
    }
    // the call
    const col = res.color.charAt(0).toUpperCase() + res.color.slice(1);
    call(`<b class="${res.color}">${res.label}</b>${col}`);
    numEl.textContent = res.label;
    numEl.className = `crl-num ${res.color}`;
    pop(numEl, { from: 0.4, ms: 520 });
    msg.className = 'crl-msg'; msg.textContent = `${res.label} ${res.color}.`;
    lastPockets.unshift({ pocket: res.pocket, wheel }); paintBoard();
    if (!reduce) {
      await view.until(plan.tEnd + 0.9);
      camOff();
      await sleep(280);
    }
    mute = null;
    view.done();
    await settleFelt(sent, res);
    const pay = Number(res.payout); const total = Number(res.total);
    const paid = Number(res.paid ?? pay);   // what reached the balance: the winners and the room's bonus
    msg.className = msgClass(paid, total);
    if (pay > 0) {
      msg.textContent = bonus.on ? `${res.label} ${res.color}. Paid ${fmt(paid)}, real chips` : `${res.label} ${res.color}. Paid ${fmt(paid)} (${paid === total ? 'even' : `${paid > total ? '+' : ''}${fmt(paid - total)}`})`;
      ring(ladder(paid, total));   // the slots' ladder: a few notes for a win, longer from 10x; the stake or less is silent
      if (pay >= total * 20) casino.say(`${res.label}! Straight up. Somebody check the wheel.`);
    } else {
      msg.textContent = `${res.label} ${res.color}. The house thanks you.`;
    }
    if (!bonus.on) last = sent;
    bets = [];
    $('.crl-tot').textContent = pay > 0 ? `Paid ${fmt(paid)} on ${fmt(total)}` : `${fmt(total)} swept`;
    paintChips();
    await balanceAfterResult(held);   // the header moves after the result is up
  }

  el.querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', () => {
    if (busy || b.dataset.w === wheel) return;
    wheel = b.dataset.w;
    try { localStorage.setItem(KEY, wheel); } catch { /* fine */ }
    clearResult();
    bets = bets.filter(x => { try { coverage(wheel, x); return true; } catch { return false; } });
    picked = [];
    drawWheel(); drawModes(); drawFelt(); paintBoard();
    const lastHere = lastPockets.find(p => p.wheel === wheel);
    if (lastHere) view.rest(WHEELS[wheel].order.indexOf(lastHere.pocket));
    showLast(lastHere);
  }));
  $('[data-act="clear"]').addEventListener('click', () => { if (!busy) { clearResult(); bets = []; picked = []; paintSel(); paintChips(); } });
  // Rebet, and Double when the felt is empty after a spin: the last bets, once or twice over.
  function again(times) {
    if (bonus.on) { casino.toast('Bonus bets: tap one spot a spin.'); return; }
    if (!last.length) { casino.toast('Nothing to rebet yet.'); return; }
    const next = againBets(wheel, last, times);
    if (!next.length) { casino.toast("Those bets aren't on this wheel."); return; }
    if (next.length < last.length) casino.toast("Bets that aren't on this wheel stayed off.");
    clearResult();
    bets = next;
    paintChips();
  }
  $('[data-act="rebet"]').addEventListener('click', () => { if (!busy) again(1); });
  $('[data-act="double"]').addEventListener('click', () => {
    if (busy) return;
    if (!bets.length || bonus.on) { again(2); return; }
    bets.forEach(b => { b.amount *= 2; });
    paintChips();
  });
  spinBtn.addEventListener('click', spin);
  // bonus bets (bonus.js): one spot a spin, the stake is Picky's, a win is real chips. Going in or out clears the felt.
  bonus = bonusBox($('.crl-bonus'), { chips: $('.crl-bet'), testid: 'roulette-bonus', note: 'One spot a spin.', change: flip => {
    if (busy) return;
    if (flip) bets = []; else if (bonus?.on && bets[0]) bets[0].amount = bonus.stake;
    if (bonus) paintChips();
  } });
  drawWheel(); drawModes(); drawFelt();
  layoutView();
  if (typeof ResizeObserver === 'function') {
    let raf = 0;
    new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { layoutView(); chipsEl.querySelectorAll('.crl-ch,.crl-dolly').forEach(putAt); });
    }).observe(root);
  }
  document.fonts?.ready?.then(() => view.fontsReady());
}
