// js/casino/videoslots.js: the video slot machines (Tailgate Inferno,
// Prospector's Gold, Neon 7s).
//
// THE SERVER DECIDES, THE REELS PERFORM. casino_slot_spin(machine, bet) draws
// the stops with Postgres' secure RNG, plays any free-spin round, feeds and pays
// the progressive, and settles the wallet before this file animates anything.
// Each reel then scrolls its real strip (machines.js, the same strips the SQL
// uses) onto the stop it was handed. Honest reels: nothing here can change an
// outcome, and there is no near-miss logic anywhere.

import { MACHINES, MACHINE_IDS, FS_CAP, payText } from './machines.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { balanceAfterResult } from './pace.js';
import { jackpotBoard, celebrate, SIZES_NOTE } from './jackpot.js';
import { historyPanel } from './history.js';
import { scheduleStop, scatterNote, lever, winStop, soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';
import { FX } from './fx.js';
import { reelArt } from './reelart.js';
import { injectReelCss, fastArt, spinColumn, smear, anticipate, meters as makeMeters, ladder, ring, bigWin, banner, smallWin, windowY, paidOut } from './reelfx.js';

const CSS = `
.cvs{max-width:600px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0)}
.cvs-pick{display:flex;gap:.35rem;justify-content:center;flex-wrap:wrap;margin-bottom:.6rem}
.cvs-pick button{min-height:44px;padding:0 .8rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;
  color:var(--cz-muted,#a29d8e);font:500 .74rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.cvs-pick button:disabled:not([aria-pressed="true"]){opacity:.45;cursor:default}
.cvs-pick button[aria-pressed="true"]{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e);background:var(--cz-panel-2,#1a201c)}
/* the cabinet: the machine's own paint inside a polished chrome rim */
.cvs-cab{position:relative;border-radius:18px;padding:9px;border:3px solid transparent;--cvs-chrome:linear-gradient(160deg,#fafafa 0%,#9ca3af 16%,#f3f4f6 30%,#4b5563 50%,#e5e7eb 68%,#6b7280 86%,#f9fafb 100%);
  box-shadow:0 0 0 2px #000,inset 0 2px 0 rgba(255,255,255,.12),inset 0 -6px 14px rgba(0,0,0,.6),0 12px 30px rgba(0,0,0,.6)}
.cvs-cab[data-m="tailgate"]{background:linear-gradient(180deg,#4a0d06,#1c0403 60%,#120302) padding-box,var(--cvs-chrome) border-box;--cvs-glow:255,110,40}
.cvs-cab[data-m="goldrush"]{background:linear-gradient(180deg,#3a2708,#140d04 60%,#0d0903) padding-box,var(--cvs-chrome) border-box;--cvs-glow:255,196,70}
.cvs-cab[data-m="neon"]{background:linear-gradient(180deg,#2a2a2c,#151516 60%,#0c0c0d) padding-box,var(--cvs-chrome) border-box;--cvs-glow:220,38,38}
/* the lit topper */
.cvs-top{position:relative;margin:0 0 .45rem;padding:9px .4rem;border-radius:.7rem;overflow:hidden;border:2px solid rgba(var(--cvs-glow),.9);
  background:linear-gradient(180deg,rgb(var(--cvs-glow)) 0%,rgba(var(--cvs-glow),.75) 100%);
  box-shadow:inset 0 2px 0 rgba(255,255,255,.3),inset 0 -3px 6px rgba(0,0,0,.35)}
.cvs-cab[data-m="goldrush"] .cvs-top{background:linear-gradient(180deg,#c8961a,#8a6410)}
.cvs-cab[data-m="tailgate"] .cvs-top{background:linear-gradient(180deg,#b3360f,#7a1f08)}
.cvs-cab[data-m="neon"] .cvs-top{background:linear-gradient(180deg,#b91c1c,#7f1010)}
.cvs-top .crx-bulbs{position:absolute;left:6px;right:6px}
.cvs-top .crx-bulbs:first-child{top:1px}.cvs-top .crx-bulbs:last-child{bottom:1px}
.cvs-top::after{content:'';position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(115deg,rgba(255,255,255,0) 22%,rgba(255,255,255,.14) 31%,rgba(255,255,255,0) 42%),linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,0) 50%)}
.cvs-name{position:relative;text-align:center;font:700 1.3rem/1.15 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#fff3c4;
  text-shadow:0 2px 0 rgba(0,0,0,.55)}
.cvs-blurb{text-align:center;font-size:.78rem;color:#d1d5db;margin:.2rem 0 .5rem;min-height:2.2em}
/* the reel window: chrome bezel, glass, drum shading on every reel */
.cvs-win{position:relative;display:grid;gap:4px;padding:5px;border-radius:10px;--crx-fill:#050505;box-shadow:inset 0 0 20px rgba(0,0,0,.9)}
.cvs-reel{position:relative;overflow:hidden;border-radius:6px;background:linear-gradient(180deg,#d6d9de,#fff 22%,#fff 78%,#c9ccd2)}
.cvs-reel::before{content:'';position:absolute;inset:0;pointer-events:none;z-index:3;
  background:linear-gradient(180deg,rgba(0,0,0,.5),rgba(0,0,0,.06) 22%,rgba(0,0,0,0) 40%,rgba(0,0,0,0) 60%,rgba(0,0,0,.06) 78%,rgba(0,0,0,.5)),
    linear-gradient(90deg,rgba(0,0,0,.16),rgba(0,0,0,0) 16%,rgba(0,0,0,0) 84%,rgba(0,0,0,.16))}
.cvs-strip{position:absolute;left:0;right:0;top:0;will-change:transform}
.cvs-smear{position:absolute;inset:0;pointer-events:none;opacity:0;z-index:2;will-change:opacity;
  background:repeating-linear-gradient(180deg,rgba(255,255,255,.1) 0,rgba(255,255,255,.75) calc(var(--row,58px) / 2),rgba(255,255,255,.1) var(--row,58px))}
.cvs-cell{display:flex;align-items:center;justify-content:center;user-select:none;transition:opacity .25s;padding:6%}
.cvs-cell svg,.cvs-cell .crx-ghost svg{width:100%;height:100%;max-width:64px}
.cvs-cell>span{display:flex;width:100%;height:100%;align-items:center;justify-content:center}
.cvs-pt-i{display:inline-block;width:1.5em;height:1.5em;vertical-align:middle}.cvs-pt-i svg,.cvs-pt-card td:first-child svg{width:1.5em;height:1.5em;vertical-align:middle}
.cvs-showing .cvs-cell:not(.crx-hit){opacity:.38}
/* a payout that isn't a win: which symbols paid, and nothing more */
.cvs-quiet .crx-hit{animation:none}.cvs-quiet .crx-hit::before{border:2px solid rgba(17,17,17,.3);background:none}
.cvs-quiet .cvs-lines{opacity:.55}
.cvs-lines{position:absolute;left:0;top:0;pointer-events:none;z-index:5;overflow:visible}
.cvs-lines polyline{fill:none;stroke-linecap:round;stroke-linejoin:round}
.cvs-msg{min-height:2.6em;margin-top:.3rem;text-align:center;font:700 1.05rem/1.25 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#d1d5db}
.cvs-msg.won{color:#fde68a}
.cvs-msg small{display:block;font:500 .74rem/1.3 system-ui,sans-serif;text-transform:none;letter-spacing:0;color:#cbd5e1}
.cvs-fs{display:none;text-align:center;font:700 .9rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#000;
  background:#f0c75e;border-radius:.5rem;padding:.25rem;margin-bottom:.4rem}
.cvs-fs.on{display:block}
/* the free-spin feature: the whole cabinet in bonus lights */
.cvs-cab.cvs-bonus .cvs-top{border-color:#f0c75e}
.cvs-row{display:flex;align-items:center;justify-content:center;gap:.5rem;margin-top:.55rem;flex-wrap:wrap}
.cvs-spin{min-height:58px;min-width:9rem;border:0;border-radius:999px;cursor:pointer;font:700 1.3rem 'Oswald',sans-serif;letter-spacing:.18em;
  text-transform:uppercase;color:#1a1200;background:radial-gradient(circle at 50% 30%,#fff3c4,#f59e0b 70%);box-shadow:0 5px 0 #92400e,0 10px 18px rgba(0,0,0,.5),inset 0 2px 0 rgba(255,255,255,.6)}
.cvs-spin:active{transform:translateY(3px);box-shadow:0 2px 0 #92400e}
.cvs-spin:disabled{opacity:.55;cursor:wait}
.cvs-small{min-height:44px;padding:0 .8rem;border-radius:.5rem;border:1px solid rgba(255,255,255,.25);background:transparent;color:#e5e7eb;
  font:600 .72rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.cvs-line{font:600 .7rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#9ca3af;text-align:center;margin-top:.3rem}
.cvs-pt{position:fixed;inset:0;z-index:65;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(0,0,0,.8)}
.cvs-pt-card{width:100%;max-width:30rem;max-height:calc(100dvh - 2rem);overflow:auto;padding:1rem;border-radius:1rem;background:#0d0f12;
  border:1px solid rgba(218,165,32,.55);color:#e5e7eb;font-size:.85rem}
.cvs-pt-card h3{font:700 1.1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#fde68a;margin:.2rem 0 .5rem}
.cvs-pt-card h4{font:600 .78rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#d6c08a;margin:.8rem 0 .3rem}
.cvs-pt-card table{width:100%;border-collapse:collapse}
.cvs-pt-card td{padding:.2rem .3rem;border-top:1px solid rgba(255,255,255,.07);text-align:right;font-variant-numeric:tabular-nums}
.cvs-pt-card td:first-child{text-align:left;font-size:1.2rem}
.cvs-lines-pt{display:grid;grid-template-columns:repeat(auto-fill,minmax(3.2rem,1fr));gap:.3rem}
.cvs-ld{display:grid;gap:1px;padding:2px;background:#1f2937;border-radius:3px}
.cvs-ld i{display:block;height:6px;background:#374151}.cvs-ld i.on{background:#f59e0b}
.cvs-ld-n{font-size:.6rem;color:#9ca3af;text-align:center}
/* iPhone portrait: machine, reels, result, bet and Spin in one screen (Charlie, 2026-12-12) */
@media (max-width:480px){
  .cvs-pick{flex-wrap:nowrap;margin-bottom:.3rem;gap:.25rem}.cvs-pick button{min-height:34px;padding:0 .45rem;font-size:.66rem;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cvs-cab{padding:7px}
  .cvs-cab .cjp{margin-bottom:.3rem}.cvs-cab .cjp-m{padding:.2rem .2rem .15rem}.cvs-cab .cjp-s{display:none}.cvs-cab .cjp-v{font-size:.95rem}
  .cvs-top{margin-bottom:.3rem;padding:8px .3rem}.cvs-name{font-size:1rem;line-height:1.1}.cvs-blurb{display:none}
  .cvs-msg{min-height:2.2em;margin-top:.2rem;font-size:.92rem}
  .cvs-line{margin-top:.15rem}
  .cvs-row{flex-wrap:nowrap;margin-top:.3rem;gap:.35rem}.cvs-spin{min-height:44px;min-width:0;flex:1}.cvs-small{min-height:40px;padding:0 .5rem;font-size:.7rem}
  .cvs .crx-meters{margin:.3rem 0 0}.cvs .crx-m b{font-size:.9rem}
  /* the per-line split rides on the BET meter's label; the line under the chips is for wider screens */
  .cvs-line{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
}
@media (max-width:480px) and (max-height:740px){
  .cvs-top{margin-bottom:.2rem;padding:7px .3rem}.cvs-name{font-size:.92rem}
  .cvs-msg{min-height:2em;font-size:.86rem}.cvs-msg small{font-size:.68rem}
  .cvs-cab{padding:5px}.cvs .crx-meters{margin-top:.15rem}.cvs .crx-m{padding:1px 5px 2px}.cvs-row{margin-top:.2rem}
}
`;

function injectCss() {
  if (document.getElementById('casino-vslots-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-vslots-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const PICK_KEY = 'cz-vslot-machine';
// a short phone (iPhone SE class) gets shorter rows so the whole machine fits one screen
const ROW_PX = () => (window.innerWidth < 420 ? (window.innerHeight < 740 ? 50 : 58) : 70);
const art = reelArt;   // drawn symbols (reelart.js), not emoji
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
// payline colors, the way a cabinet draws them: each line its own
const LINE_COLORS = ['#facc15', '#f87171', '#4ade80', '#60a5fa', '#f472b6', '#fb923c', '#a78bfa', '#2dd4bf', '#e879f9', '#fde68a'];

/**
 * Pure: is reel r worth the anticipation, judged ONLY from the reels left of it
 * (already landed)? Two scatters showing (the feature needs three), or crowns on
 * every landed reel of one line, one short of the Major. Never looks at reel r
 * or later, so it plays the same whether the bonus lands or not.
 */
export function closeAt(m, win, r) {
  if (r <= 0) return false;
  if (m.scatter) {
    let c = 0;
    for (let i = 0; i < r; i++) for (const s of win[i]) if (s === m.scatter.sym) c++;
    if (c >= 2) return true;
  }
  if (m.crown && r >= m.crown.major - 1) {
    for (const rows of m.lines) if (rows.slice(0, r).every((row, i) => win[i][row] === m.crown.sym)) return true;
  }
  return false;
}

/** Pure: which scatter each one on reel r is (0 = the first on the glass), counting only the
 *  reels already landed and this one. */
export function scatterSteps(m, win, r) {
  if (!m.scatter) return [];
  const on = i => win[i].filter(s => s === m.scatter.sym).length;
  let before = 0;
  for (let i = 0; i < r; i++) before += on(i);
  return Array.from({ length: on(r) }, (_, k) => before + k);
}

/** Pure: cells [reel, row] a line win lights up. */
export function winCells(m, lw) {
  const rows = m.lines[lw.line];
  const n = Math.min(lw.count || m.reels.length, m.reels.length);
  return Array.from({ length: n }, (_, r) => [r, rows[r]]);
}

/** Pure: chips a line or scatter win pays at this total bet. */
export const chipsFor = (m, bet, credits) => Math.floor((bet * credits) / m.lineCount);

/** Pure: the free-spin count as the player knows it at each spin: what the trigger gave, then
 *  what each retrigger adds once it has landed. free = the server's spins, start = the trigger's. */
export function freeCounts(start, free) {
  let of = Math.min(FS_CAP, start);
  return free.map(fs => {
    const added = Math.min(FS_CAP, of + (fs.spins || 0)) - of;
    const row = { of, added };
    of += added;
    return row;
  });
}

/** Pure: the paytable rows for the screen: [{sym, art, name, pays: {count: 'Nx'}}]. */
export function paytableRows(m) {
  return Object.entries(m.pays).map(([sym, p]) => ({
    sym,
    art: m.groups && m.groups[sym] ? m.groups[sym].map(s => art(m, s)).join(' ') : art(m, sym),
    name: m.groups && m.groups[sym] ? 'Any Bar' : (m.symbols[sym] || {}).name || sym,
    pays: Object.fromEntries(Object.entries(p).map(([k, c]) => [k, payText(m, c)])),
  }));
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  injectReelCss();
  let id = MACHINE_IDS.includes(localStorage.getItem(PICK_KEY)) ? localStorage.getItem(PICK_KEY) : MACHINE_IDS[0];
  let m = MACHINES[id];
  let busy = false;
  let rowPx = ROW_PX();    // set once per build: the reel box and its cells must agree
  let shown = [];          // the symbols each reel shows right now, so a spin starts from them
  let litTimer = null;
  let hurry = false;       // a tap on the glass during a feature: the rest of it plays faster

  el.innerHTML = `<div class="cvs">
    <div class="cvs-pick" role="group" aria-label="Machine">${MACHINE_IDS.map(k => `<button type="button" data-m="${k}" data-testid="vslot-pick-${k}" aria-pressed="${k === id}">${MACHINES[k].name}</button>`).join('')}</div>
    <div class="cvs-cab" data-m="${id}" data-testid="vslot">
      <div class="cvs-jp"></div>
      <div class="cvs-top"><div class="crx-bulbs" aria-hidden="true"></div><div class="cvs-name"></div><div class="crx-bulbs" aria-hidden="true"></div></div>
      <div class="cvs-blurb"></div>
      <div class="cvs-fs" data-testid="vslot-free" aria-live="polite"></div>
      <div class="cvs-win crx-chrome" data-testid="vslot-window"></div>
      <div class="cvs-meters"></div>
      <div class="cvs-msg" data-testid="vslot-result" aria-live="polite">Pick a bet and spin</div>
      <div class="cvs-bet"></div>
      <div class="cvs-line" data-testid="vslot-per-line"></div>
      <div class="cvs-row">
        <button type="button" class="cvs-small" data-act="pay" data-testid="vslot-paytable">Paytable</button>
        <button type="button" class="cvs-spin" data-testid="vslot-spin">Spin</button>
        <button type="button" class="cvs-small" data-act="sound" data-testid="vslot-sound"></button>
      </div>
    </div>
    <div class="cvs-hist"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const cab = $('.cvs-cab'); const win = $('.cvs-win'); const msg = $('.cvs-msg'); const fsBar = $('.cvs-fs');
  const spinBtn = $('.cvs-spin'); const soundBtn = $('[data-act="sound"]');
  const hist = historyPanel($('.cvs-hist'), casino, 'slots', { testid: 'vslot-history' });
  const meter = makeMeters($('.cvs-meters'), casino, { testid: 'vslot-meters' });
  let bet = null;
  jackpotBoard($('.cvs-jp'), { compact: true, testid: 'vslot-jackpots', bet: () => (bet ? bet.value : 1) });
  let fx = null;

  const paintSound = () => { soundBtn.textContent = soundEnabled() ? 'Sound on' : 'Sound off'; soundBtn.setAttribute('aria-pressed', String(soundEnabled())); };
  soundBtn.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); });
  document.addEventListener('casino:sound', paintSound);   // Classic has the same switch
  paintSound();

  function perLine() {
    const v = bet ? bet.value : 0;
    const step = m.lineCount;
    $('.cvs-line').textContent = v >= step
      ? `${fmt(Math.floor(v / step))} a line x ${step} lines${v % step ? ` (spins ${fmt(Math.floor(v / step) * step)})` : ''}`
      : `Minimum ${step} (1 a line x ${step} lines)`;
    if (!busy) meter.bet(Math.floor(v / step) * step);
    meter.label('bet', v >= step ? `Bet ${fmt(Math.floor(v / step))} x ${step}` : 'Bet');
  }

  function build() {
    cab.dataset.m = id;
    $('.cvs-name').textContent = m.name;
    $('.cvs-blurb').textContent = m.blurb;
    win.style.gridTemplateColumns = `repeat(${m.reels.length}, minmax(0, 1fr))`;
    const h = rowPx = ROW_PX();
    win.style.setProperty('--row', `${h}px`);
    win.innerHTML = m.reels.map((_, r) => `<div class="cvs-reel" data-r="${r}" style="height:${h * m.rows}px"><div class="cvs-strip"></div><div class="cvs-smear"></div></div>`).join('')
      + '<svg class="cvs-lines" aria-hidden="true"></svg><div class="crx-glass" aria-hidden="true"></div>';
    shown = m.reels.map((strip, r) => Array.from({ length: m.rows }, (_, k) => strip[k % strip.length]));
    shown.forEach((col, r) => setReel(r, col));
    const old = bet ? bet.value : 100;
    bet = casino.betInput($('.cvs-bet'), { min: m.lineCount, initial: Math.max(m.lineCount, Math.floor(old / m.lineCount) * m.lineCount), testid: 'vslot-bet', step: m.lineCount });
    $('.cvs-bet').addEventListener('change', perLine);
    $('.cvs-bet').addEventListener('click', () => setTimeout(perLine, 0));
    $('.cvs-bet').addEventListener('input', perLine);
    perLine();
    meter.win(0);
  }

  const cellHTML = (s, rr, fast) => `<div class="cvs-cell${fast ? ' crx-fast' : ''}" data-s="${s}" data-row="${rr}" style="height:${rowPx}px"${fast ? '' : ` aria-label="${(m.symbols[s] || {}).name || ''}"`}>${fast ? fastArt(`<span>${art(m, s)}</span>`) : art(m, s)}</div>`;
  const stripOf = r => win.querySelector(`[data-r="${r}"] .cvs-strip`);

  // Show reel r resting on these symbols (top to bottom).
  function setReel(r, col) {
    stripOf(r).innerHTML = col.map((x, k) => cellHTML(x, k)).join('');
  }

  // Spin reel r onto finalCol: the strip below the stop runs through the window
  // (blurred at speed), then the stop's own symbols drop in and the reel lands
  // with a bounce and a thunk. It starts from what the reel showed, so nothing
  // jumps when it lets go.
  function spinReel(r, s, turns, ms, finalCol, { easing, onLand } = {}) {
    const strip = m.reels[r]; const n = strip.length; const h = rowPx;
    const dist = Math.max(m.rows, turns);
    const passing = Array.from({ length: dist - m.rows }, (_, k) => strip[(s + m.rows + k) % n]);
    const crispIn = Math.max(3, Math.round(dist * 0.18));
    const quick = reduced();
    const col = [...finalCol, ...passing, ...(shown[r] || finalCol)];
    const node = stripOf(r);
    node.innerHTML = col.map((x, k) => cellHTML(x, k < m.rows ? k : -1, !quick && k >= m.rows + crispIn && k < col.length - m.rows - 1)).join('');
    smear(win.querySelector(`[data-r="${r}"] .cvs-smear`), ms);
    return spinColumn(node, h, -dist * h, ms, {
      easing: easing || 'cubic-bezier(.2,.6,.25,1)',
      bounce: 0.11,
      onLand: () => { if (soundEnabled()) scheduleStop(0, Math.pow(2, r / 12)); onLand?.(); },   // each reel stops a touch higher
    }).then(() => { shown[r] = finalCol.slice(); setReel(r, finalCol); });
  }

  // Spin every reel onto `window` (window[reel][row]), stopping left to right.
  // anticipation: base spins only; a reel the landed ones say is close glows
  // and crawls in late.
  async function spinAll(stops, window, { free = false } = {}) {
    const quick = reduced() || (free && hurry);
    const plan = [];
    let t = quick ? 250 : (free ? 540 : 950);
    let antics = 0;
    for (let r = 0; r < m.reels.length; r++) {
      const close = !quick && !free && closeAt(m, window, r);
      if (close) t += antics++ ? 850 : 1500;
      plan.push({ ms: t, close, turns: quick ? 2 : Math.round((t / 1000) * (free ? 17 : 20)) + 3 });
      t += quick ? 60 : (free ? 130 : 250);
    }
    const stopsAnt = [];
    const timers = plan.map((p, r) => (p.close && r > 0
      ? setTimeout(() => { stopsAnt[r] = anticipate(win.querySelector(`[data-r="${r}"]`), p.ms - plan[r - 1].ms); }, plan[r - 1].ms + 100)
      : 0));
    await Promise.all(window.map((col, r) => spinReel(r, stops ? stops[r] : 0, plan[r].turns, plan[r].ms, col, {
      easing: plan[r].close ? 'cubic-bezier(.25,.5,.2,1)' : undefined,
      onLand: () => {
        stopsAnt[r]?.();
        if (soundEnabled()) scatterSteps(m, window, r).forEach((n, k) => scatterNote(n, k * 0.1));
      },
    })));
    timers.forEach(clearTimeout);
    stopsAnt.forEach(f => f?.());
  }

  // ---- wins on the glass ----

  function clearShow() {
    clearInterval(litTimer); clearTimeout(litTimer);
    win.classList.remove('cvs-showing', 'cvs-quiet');
    win.querySelectorAll('.crx-hit').forEach(c => c.classList.remove('crx-hit'));
    const svg = win.querySelector('.cvs-lines');
    if (svg) svg.innerHTML = '';
  }

  // cell centers inside the window
  function geometry() {
    const wr = win.getBoundingClientRect();
    const reels = [...win.querySelectorAll('.cvs-reel')].map(x => x.getBoundingClientRect());
    const h = rowPx;
    return { w: wr.width, h: wr.height, x: reels.map(b => b.left - wr.left + b.width / 2), y: row => reels[0].top - wr.top + h * (row + 0.5) };
  }

  // light the cells and draw the lines (lines: [{line, count}], cells: [[r,row]])
  // Returns false when the machine is out of sight (another tab): no size, so no lines yet.
  function show(groups, quiet = false) {
    const geo = geometry();
    win.querySelectorAll('.crx-hit').forEach(c => c.classList.remove('crx-hit'));
    const svg = win.querySelector('.cvs-lines');
    svg.setAttribute('width', geo.w); svg.setAttribute('height', geo.h);
    svg.setAttribute('viewBox', `0 0 ${geo.w} ${geo.h}`);
    let html = '';
    for (const g of groups) {
      for (const [r, row] of g.cells) win.querySelector(`[data-r="${r}"] .cvs-cell[data-row="${row}"]`)?.classList.add('crx-hit');
      if (g.line == null) continue;
      const rows = m.lines[g.line];
      const pts = rows.map((row, r) => [geo.x[r], geo.y(row)]);
      pts.unshift([2, pts[0][1]]); pts.push([geo.w - 2, pts[pts.length - 1][1]]);
      const d = pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
      const c = LINE_COLORS[g.line % LINE_COLORS.length];
      html += `<polyline points="${d}" stroke="${c}" stroke-width="9" opacity=".28"/><polyline class="cvs-ln" points="${d}" stroke="${c}" stroke-width="3.5"/>`;
    }
    svg.innerHTML = html;
    win.classList.add(quiet ? 'cvs-quiet' : 'cvs-showing');
    if (quiet || reduced() || !geo.w) return geo.w > 0;
    svg.querySelectorAll('polyline').forEach(pl => {
      const len = pl.getTotalLength ? pl.getTotalLength() : 600;
      pl.style.strokeDasharray = `${len}`;
      pl.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 380, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
    });
    return true;
  }

  // quiet: every line that paid, once, then the glass clears (the bet or less came back, or a free spin's running total)
  function cycleWins(lines, scatterCells, quiet = false) {
    clearShow();
    const groups = lines.map(lw => ({ line: lw.line, cells: winCells(m, lw) }));
    if (scatterCells.length) groups.push({ line: null, cells: scatterCells });
    if (!groups.length) return;
    if (quiet) { show(groups, true); litTimer = setTimeout(clearShow, 1800); return; }
    let drawn = show(groups);   // every win at once first, then one at a time
    let i = 0;
    litTimer = setInterval(() => {
      if (!drawn) drawn = show(groups);
      else if (groups.length > 1) { show([groups[i % groups.length]]); i++; }
    }, 1200);
  }

  const scatterCells = windowSyms => {
    if (!m.scatter) return [];
    const out = [];
    windowSyms.forEach((col, r) => col.forEach((s, row) => { if (s === m.scatter.sym) out.push([r, row]); }));
    return out;
  };

  function lineText(res, lw) {
    const s = m.symbols[lw.sym] || { name: lw.sym === 'anybar' ? 'Any Bar' : lw.sym };
    return `Line ${lw.line + 1}: ${lw.count} ${s.name}${lw.mult > 1 ? ` x${lw.mult}` : ''} pays ${fmt(chipsFor(m, res.bet, lw.credits))}`;
  }

  function coinPop(mult) {
    if (reduced()) return;
    fx ||= new FX(cab, { z: 30 });
    const cr = cab.getBoundingClientRect(), wr = win.getBoundingClientRect();
    smallWin(fx, wr.left - cr.left + wr.width / 2, wr.top - cr.top + wr.height / 2, mult);
  }

  function setBusy(on, refocus = false) {
    busy = on;
    spinBtn.disabled = on;
    bet.disable(on);
    el.querySelectorAll('.cvs-pick button').forEach(b => { b.disabled = on; });
    if (refocus && document.activeElement === document.body) spinBtn.focus({ preventScroll: true });
  }

  async function spin() {
    if (busy || !bet) return;
    if (bet.held) return;
    const step = m.lineCount;
    let amount = Math.floor(bet.value / step) * step;
    if (amount < step) { casino.toast(`This machine bets at least ${step} (1 a line).`); return; }
    if (amount !== bet.value) { bet.value = amount; perLine(); }
    bet.placed(amount);
    const keys = document.activeElement === spinBtn;   // Space or Enter spins again without a new click
    setBusy(true);
    hurry = false;
    clearShow();
    fsBar.classList.remove('on');
    cab.classList.remove('cvs-bonus');
    msg.className = 'cvs-msg'; msg.textContent = 'Good luck';
    meter.bet(amount); meter.win(0); meter.ahead(false);
    unlock();
    winStop();
    if (soundEnabled()) lever();
    let res;
    const held = casino.hold(amount);   // the bet leaves the header now; the rest waits for the reels (hold.js)
    try {
      res = await casino.rpc('casino_slot_spin', { p_machine: id, p_bet: amount });
    } catch (err) {
      held.release();
      casino.toast(err.message);
      msg.textContent = 'Pick a bet and spin';
      setBusy(false, keys);
      if (!err.code) hist.lost('spin');   // no answer: it may have gone through
      perLine();
      return;
    }
    cab.classList.add('crx-hot');
    held.land(res.balance);
    try { await perform(res, held); }
    finally {
      held.release();
      cab.classList.remove('crx-hot');
      setBusy(false, keys);
      perLine();   // the box may have come down to what's left
    }
    hist.refresh(true, res.history);
    casino.roundOver();
  }

  async function perform(res, held) {
    const pay = paidOut(res);
    const credBase = casino.balance();   // the wallet with the bet out, before the win
    const quick = reduced();
    const nreels = m.reels.length;
    const stops = (res.stops || []).slice(0, nreels);
    await spinAll(stops, res.window);
    const rung = ladder(pay, res.bet);   // how all of it plays: the whole spin, feature included, against the bet (reelfx.js)
    const hasFree = !!(res.free && res.free.length);
    const party = !!(res.jackpots && res.jackpots.length);
    let shownWin = 0;
    const rollTo = (to, ms, ticks = false) => { const r = meter.roll(shownWin, to, credBase + shownWin, credBase + to, quick ? 0 : ms, { ticks }); shownWin = to; return r; };
    const jl = res.jackpot_line;
    const baseLines = (res.lines || []).filter(lw => !(jl && lw.line === jl.line && lw.sym === m.crown.sym));
    const sc = scatterCells(res.window);
    const baseCredits = baseLines.reduce((a, l) => a + Number(l.credits), 0) + (sc.length >= 3 && m.scatter && m.scatter.pays[Math.min(sc.length, 5)] ? m.scatter.pays[Math.min(sc.length, 5)] * m.lineCount : 0);
    // the crown line that took the progressive lights up with the rest
    cycleWins(jl ? [{ line: jl.line, count: m.crown[jl.tier] }, ...baseLines] : baseLines, sc.length >= 3 ? sc : [], !rung.win && !jl && !hasFree);
    const counts = m.scatter ? freeCounts(m.scatter.spins[Math.min(sc.length, 5)] || 0, res.free || []) : [];
    const parts = baseLines.slice(0, 3).map(lw => lineText(res, lw));
    if (res.jackpot_line) parts.unshift(`${res.jackpot_line.tier === 'grand' ? 'GRAND' : 'MAJOR'} PROGRESSIVE on line ${res.jackpot_line.line + 1}`);
    if (sc.length >= 3) parts.push(`${sc.length} ${m.symbols[m.scatter.sym].name}s: ${counts[0]?.of} free spins at ${res.free_mult}x`);
    if (pay < Number(res.payout)) parts.push(`Evil Picky keeps ${fmt(Number(res.payout) - pay)}`);
    const baseChips = Math.min(pay, chipsFor(m, res.bet, baseCredits));
    if (hasFree) msg.innerHTML = `Paid ${fmt(baseChips)}<small>${parts.join(' &middot; ')}</small>`;
    // the free-spin round, played back
    if (hasFree) {
      if (baseChips > 0) await rollTo(baseChips, 700).done;
      await wait(quick ? 300 : 1100);
      cab.classList.add('cvs-bonus');
      await banner(cab, { title: `${counts[0].of} Free Spins`, sub: `Every win pays ${res.free_mult}x. Tap the reels to go faster.`, ms: 1700, coins: ladder(baseChips, res.bet).win, testid: 'vslot-fs-intro', y: windowY(cab, win) });
      let run = 0;
      const soFar = () => Math.min(pay, baseChips + chipsFor(m, res.bet, run));   // the trigger's own pay is in it, as in the total
      for (let i = 0; i < res.free.length; i++) {
        const fs = res.free[i];
        fsBar.classList.add('on');
        fsBar.textContent = `Free spin ${i + 1} of ${counts[i].of} at ${res.free_mult}x  |  ${fmt(soFar())}`;
        clearShow();
        await spinAll(null, fs.window, { free: true });
        run += Number(fs.credits);
        fsBar.textContent = `Free spin ${i + 1} of ${counts[i].of} at ${res.free_mult}x  |  ${fmt(soFar())}`;
        const fsc = scatterCells(fs.window);
        cycleWins(fs.lines || [], fsc.length >= 3 ? fsc : [], true);
        if (fs.credits > 0) rollTo(soFar(), 450);
        if (counts[i].added) {
          fsBar.textContent += `  |  +${counts[i].added} more!`;
          if (!hurry) await banner(cab, { title: `+${counts[i].added} Free Spins`, sub: 'Retrigger', ms: 1200, coins: false, y: windowY(cab, win) });
        }
        await wait(quick || hurry ? 150 : (fs.credits > 0 ? 750 : 280));
      }
      if (!rung.takeover && !party) ring(rung);
      if (!quick) await banner(cab, { title: rung.win ? 'Feature Win' : 'Feature total', coins: !!rung.coins, sub: `${fmt(pay)} in ${res.free.length} free spins`, ms: 1500, testid: 'vslot-fs-total', y: windowY(cab, win) });
    }
    // a progressive on top says so itself: the line here is only what the reels paid
    const head = party && !rung.win ? (pay > 0 ? `Jackpot, and the reels paid ${fmt(pay)}` : 'Jackpot')
      : hasFree ? `${rung.win ? `Total win ${fmt(pay)}` : rung.text} in ${res.free.length} free spins` : rung.text;
    const small = parts.join(' &middot; ') || (rung.win ? `${(pay / res.bet).toFixed(1)}x your bet` : '');
    msg.className = rung.win || party ? 'cvs-msg won' : 'cvs-msg';
    msg.innerHTML = `${head}${small ? `<small>${small}</small>` : ''}`;
    if (rung.win) meter.ahead(true);
    if (pay > 0) {
      if (pay >= res.bet * 25) casino.say(`${fmt(pay)} on ${m.name}. Do not get used to it.`);
      if (rung.takeover && !party && !quick) {
        const roll = rollTo(pay, rung.ms * 0.72);   // the card's own count ticks
        await bigWin(cab, { amount: pay, tier: rung, sub: `${Math.round(pay / res.bet)}x your bet`, y: windowY(cab, win) });
        roll.skip();
        await roll.done;
      } else {
        if (rung.coins && shownWin < pay) coinPop(pay / res.bet);
        if (!party && (!hasFree || rung.takeover)) ring(rung);   // a feature's total has already rung; a progressive has its own fanfare
        await rollTo(pay, rung.ms, rung.ticks).done;
      }
    }
    if (party) await celebrate(res.jackpots, casino);
    await balanceAfterResult(held);   // the header moves after the result is up
  }

  function paytable() {
    const box = document.createElement('div');
    box.className = 'cvs-pt';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.dataset.testid = 'vslot-paytable-screen';
    const counts = [...new Set(Object.values(m.pays).flatMap(p => Object.keys(p).map(Number)))].sort((a, b) => a - b);
    box.innerHTML = `<div class="cvs-pt-card">
      <h3>${m.name}</h3>
      <p>${m.blurb}</p>
      <h4>Line pays, left to right, as times your total bet</h4>
      <table><tr><td></td>${counts.map(c => `<td>${c} in a row</td>`).join('')}</tr>
        ${paytableRows(m).map(r => `<tr><td title="${r.name}">${r.art || r.name}</td>${counts.map(c => `<td>${r.pays[c] || ''}</td>`).join('')}</tr>`).join('')}
      </table>
      ${m.scatter ? `<h4>Scatter: <span class="cvs-pt-i">${art(m, m.scatter.sym)}</span> ${m.symbols[m.scatter.sym].name}</h4>
        <p>Anywhere on the screen. ${Object.entries(m.scatter.pays).map(([k, v]) => `${k} pay ${v}x`).join(', ')} your total bet,
        and 3 or more start ${m.scatter.spins[3]} free spins at ${m.scatter.mult}x pay. Free spins can retrigger (up to 50 a round).</p>` : ''}
      <h4>Wilds</h4>
      <p>${Object.entries(m.symbols).filter(([, s]) => s.wild).map(([k, s]) => `<span class="cvs-pt-i">${art(m, k)}</span> ${s.name}${s.mult > 1 ? ` (multiplies the win by ${s.mult})` : ''}`).join(', ')}
        ${m.wild.mult > 1 ? `: any win with one in it pays ${m.wild.mult}x, except a line of nothing but ${m.symbols[m.wild.sym].name}, which pays as listed.` : '.'} Wilds stand in for everything but the scatter and the crown.</p>
      <h4>Progressive</h4>
      <p>${m.crown.grandLine === 0 ? `Three crowns on the middle line win the GRAND, three on any other line win the MAJOR`
        : `${m.crown.major} Picky Crowns from the left on a line win the MAJOR, ${m.crown.grand} win the GRAND`}
        (bets of 100 or more; under 100 they pay the crown line instead). Every spin also feeds the Mini and Minor,
        which must drop before they reach their cap. ${SIZES_NOTE}</p>
      <h4>${m.lineCount} paylines</h4>
      <div class="cvs-lines-pt">${m.lines.map((rows, li) => `<div><div class="cvs-ld" style="grid-template-columns:repeat(${m.reels.length},1fr)">
        ${Array.from({ length: m.rows }, (_, row) => rows.map(rr => `<i class="${rr === row ? 'on' : ''}"></i>`).join('')).join('')}
        </div><div class="cvs-ld-n">${li + 1}</div></div>`).join('')}</div>
      <h4>Return to player</h4>
      <p>${(m.rtpJp * 100).toFixed(2)}% over the long run at bets of 100 or more, plus the Major and Grand; ${(m.rtp * 100).toFixed(2)}% under 100
        (exact, every stop combination counted). The Mini and Minor come on top. Every reel is a fixed strip and every stop is equally likely.</p>
      <button type="button" class="cz-btn" data-testid="vslot-paytable-close">Back to the machine</button>
    </div>`;
    document.body.appendChild(box);
    const close = () => { box.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    box.querySelector('[data-testid="vslot-paytable-close"]').addEventListener('click', close);
    box.addEventListener('click', e => { if (e.target === box) close(); });
  }

  el.querySelectorAll('.cvs-pick button').forEach(b => b.addEventListener('click', () => {
    if (busy || b.dataset.m === id) return;
    id = b.dataset.m; m = MACHINES[id];
    try { localStorage.setItem(PICK_KEY, id); } catch { /* fine */ }
    el.querySelectorAll('.cvs-pick button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.m === id)));
    clearShow();
    msg.className = 'cvs-msg'; msg.textContent = 'Pick a bet and spin';
    fsBar.classList.remove('on');
    build();
  }));
  document.addEventListener('casino:balance', () => setTimeout(() => { if (!busy) perLine(); }, 0));   // after the box refits (ui.js)
  spinBtn.addEventListener('click', spin);
  win.addEventListener('pointerdown', () => { if (busy && fsBar.classList.contains('on')) hurry = true; });
  $('[data-act="pay"]').addEventListener('click', paytable);
  build();
}
