// js/casino/videoslots.js: the video slot machines (Tailgate Inferno,
// Prospector's Gold, Neon 7s).
//
// THE SERVER DECIDES, THE REELS PERFORM. casino_slot_spin(machine, bet) draws
// the stops with Postgres' secure RNG, plays any free-spin round, feeds and pays
// the progressive, and settles the wallet before this file animates anything.
// Each reel then scrolls its real strip (machines.js, the same strips the SQL
// uses) onto the stop it was handed. Honest reels: nothing here can change an
// outcome, and there is no near-miss logic anywhere.

import { MACHINES, MACHINE_IDS, payText } from './machines.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { balanceAfterResult } from './pace.js';
import { jackpotBoard, celebrate } from './jackpot.js';
import { historyPanel } from './history.js';
import { scheduleStop, fanfare, lever, soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';
import { FX } from './fx.js';
import { injectReelCss, fastArt, spinColumn, smear, anticipate, meters as makeMeters, winTier, bigWin, banner, smallWin, windowY } from './reelfx.js';

const CSS = `
.cvs{max-width:600px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0)}
.cvs-pick{display:flex;gap:.35rem;justify-content:center;flex-wrap:wrap;margin-bottom:.6rem}
.cvs-pick button{min-height:44px;padding:0 .8rem;border-radius:999px;border:1px solid rgba(218,165,32,.45);background:transparent;
  color:var(--cfp-ivory,#f5f0e0);font:600 .78rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.cvs-pick button[aria-pressed="true"]{background:var(--cfp-gold,#DAA520);color:#000}
/* the cabinet: the machine's own paint inside a polished chrome rim */
.cvs-cab{position:relative;border-radius:18px;padding:9px;border:3px solid transparent;--cvs-chrome:linear-gradient(160deg,#fafafa 0%,#9ca3af 16%,#f3f4f6 30%,#4b5563 50%,#e5e7eb 68%,#6b7280 86%,#f9fafb 100%);
  box-shadow:0 0 0 2px #000,inset 0 2px 0 rgba(255,255,255,.12),inset 0 -6px 14px rgba(0,0,0,.6),0 12px 30px rgba(0,0,0,.6)}
.cvs-cab[data-m="tailgate"]{background:linear-gradient(180deg,#4a0d06,#1c0403 60%,#120302) padding-box,var(--cvs-chrome) border-box;--cvs-glow:255,110,40}
.cvs-cab[data-m="goldrush"]{background:linear-gradient(180deg,#3a2708,#140d04 60%,#0d0903) padding-box,var(--cvs-chrome) border-box;--cvs-glow:255,196,70}
.cvs-cab[data-m="neon"]{background:linear-gradient(180deg,#1c0840,#0a0320 60%,#05020d) padding-box,var(--cvs-chrome) border-box;--cvs-glow:232,121,249;
  box-shadow:0 0 0 2px #000,0 0 26px rgba(192,38,211,.45),inset 0 -6px 14px rgba(0,0,0,.6),0 12px 30px rgba(0,0,0,.6)}
/* side light strips, brighter while the reels run */
.cvs-cab::before,.cvs-cab::after{content:'';position:absolute;top:22%;bottom:22%;width:3px;border-radius:3px;pointer-events:none;opacity:.45;transition:opacity .3s;
  background:linear-gradient(180deg,rgba(var(--cvs-glow),0),rgb(var(--cvs-glow)) 30%,#fff 50%,rgb(var(--cvs-glow)) 70%,rgba(var(--cvs-glow),0))}
.cvs-cab::before{left:-7px}.cvs-cab::after{right:-7px}
.cvs-cab.crx-hot::before,.cvs-cab.crx-hot::after{opacity:1}
/* the lit topper */
.cvs-top{position:relative;margin:0 0 .45rem;padding:9px .4rem;border-radius:.7rem;overflow:hidden;border:2px solid rgba(var(--cvs-glow),.9);
  background:radial-gradient(ellipse at 50% 0%,rgba(var(--cvs-glow),.55),rgba(0,0,0,.2) 70%),#160805;
  box-shadow:inset 0 0 16px rgba(var(--cvs-glow),.45),0 0 14px rgba(var(--cvs-glow),.3)}
.cvs-cab[data-m="neon"] .cvs-top{background:radial-gradient(ellipse at 50% 0%,rgba(232,121,249,.45),rgba(0,0,0,.2) 70%),#12052a}
.cvs-top .crx-bulbs{position:absolute;left:6px;right:6px}
.cvs-top .crx-bulbs:first-child{top:1px}.cvs-top .crx-bulbs:last-child{bottom:1px}
.cvs-top::after{content:'';position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(115deg,rgba(255,255,255,0) 22%,rgba(255,255,255,.14) 31%,rgba(255,255,255,0) 42%),linear-gradient(180deg,rgba(255,255,255,.12),rgba(255,255,255,0) 50%)}
.cvs-name{position:relative;text-align:center;font:700 1.3rem/1.15 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#fff3c4;
  text-shadow:0 2px 0 rgba(0,0,0,.7),0 0 8px rgba(var(--cvs-glow),.95),0 0 22px rgba(var(--cvs-glow),.6)}
.cvs-cab[data-m="neon"] .cvs-name{color:#fdf4ff;text-shadow:0 0 6px #f0abfc,0 0 16px #e879f9,0 0 30px #c026d3}
.cvs-blurb{text-align:center;font-size:.78rem;color:#d1d5db;margin:.2rem 0 .5rem;min-height:2.2em}
/* the reel window: chrome bezel, glass, drum shading on every reel */
.cvs-win{position:relative;display:grid;gap:4px;padding:5px;border-radius:10px;--crx-fill:#050505;box-shadow:inset 0 0 20px rgba(0,0,0,.9)}
.cvs-reel{position:relative;overflow:hidden;border-radius:6px;background:linear-gradient(180deg,#d6d9de,#fff 22%,#fff 78%,#c9ccd2)}
.cvs-reel::before{content:'';position:absolute;inset:0;pointer-events:none;z-index:3;
  background:linear-gradient(180deg,rgba(0,0,0,.5),rgba(0,0,0,.06) 22%,rgba(0,0,0,0) 40%,rgba(0,0,0,0) 60%,rgba(0,0,0,.06) 78%,rgba(0,0,0,.5)),
    linear-gradient(90deg,rgba(0,0,0,.16),rgba(0,0,0,0) 16%,rgba(0,0,0,0) 84%,rgba(0,0,0,.16))}
.cvs-cab[data-m="neon"] .cvs-reel{background:linear-gradient(180deg,#1e1b4b,#312e81 50%,#1e1b4b)}
.cvs-strip{position:absolute;left:0;right:0;top:0;will-change:transform}
.cvs-smear{position:absolute;inset:0;pointer-events:none;opacity:0;z-index:2;will-change:opacity;
  background:repeating-linear-gradient(180deg,rgba(255,255,255,.1) 0,rgba(255,255,255,.75) calc(var(--row,58px) / 2),rgba(255,255,255,.1) var(--row,58px))}
.cvs-cab[data-m="neon"] .cvs-smear{background:repeating-linear-gradient(180deg,rgba(49,46,129,.1) 0,rgba(91,33,182,.7) calc(var(--row,58px) / 2),rgba(49,46,129,.1) var(--row,58px))}
.cvs-cell{display:flex;align-items:center;justify-content:center;font-size:clamp(1.6rem,7.5vw,2.5rem);line-height:1;user-select:none;transition:opacity .25s}
.cvs-cab[data-m="neon"] .cvs-cell{font:700 clamp(1.6rem,8vw,2.6rem)/1 'Oswald',sans-serif;color:#f5d0fe;text-shadow:0 0 10px #e879f9}
.cvs-cell[data-s="seven"]{color:#f87171;text-shadow:0 0 10px #ef4444}
.cvs-showing .cvs-cell:not(.crx-hit){opacity:.38}
.cvs-lines{position:absolute;left:0;top:0;pointer-events:none;z-index:5;overflow:visible}
.cvs-lines polyline{fill:none;stroke-linecap:round;stroke-linejoin:round}
.cvs-msg{min-height:2.6em;margin-top:.3rem;text-align:center;font:700 1.05rem/1.25 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#d1d5db}
.cvs-msg.won{color:#fde68a;text-shadow:0 0 12px rgba(253,230,138,.6)}
.cvs-msg small{display:block;font:500 .74rem/1.3 system-ui,sans-serif;text-transform:none;letter-spacing:0;color:#cbd5e1}
.cvs-fs{display:none;text-align:center;font:700 .9rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#000;
  background:linear-gradient(90deg,#fde68a,#f59e0b,#fde68a);border-radius:.5rem;padding:.25rem;margin-bottom:.4rem;box-shadow:0 0 14px rgba(245,158,11,.6)}
.cvs-fs.on{display:block}
/* the free-spin feature: the whole cabinet in bonus lights */
.cvs-cab.cvs-bonus .cvs-top{border-color:#fde68a;box-shadow:inset 0 0 22px rgba(253,230,138,.6),0 0 22px rgba(253,230,138,.55)}
.cvs-cab.cvs-bonus .cvs-win{box-shadow:inset 0 0 20px rgba(0,0,0,.9),0 0 18px rgba(253,230,138,.55)}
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
const art = (m, s) => (m.symbols[s] ? m.symbols[s].art : '');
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

/** Pure: cells [reel, row] a line win lights up. */
export function winCells(m, lw) {
  const rows = m.lines[lw.line];
  const n = Math.min(lw.count || m.reels.length, m.reels.length);
  return Array.from({ length: n }, (_, r) => [r, rows[r]]);
}

/** Pure: chips a line or scatter win pays at this total bet. */
export const chipsFor = (m, bet, credits) => Math.floor((bet * credits) / m.lineCount);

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
  jackpotBoard($('.cvs-jp'), { compact: true, testid: 'vslot-jackpots' });
  const hist = historyPanel($('.cvs-hist'), casino, 'slots', { testid: 'vslot-history' });
  const meter = makeMeters($('.cvs-meters'), casino, { testid: 'vslot-meters' });
  let bet = null;
  let fx = null;

  const paintSound = () => { soundBtn.textContent = soundEnabled() ? 'Sound on' : 'Sound off'; soundBtn.setAttribute('aria-pressed', String(soundEnabled())); };
  soundBtn.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); paintSound(); });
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
    const h = ROW_PX();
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

  const cellHTML = (s, rr, fast) => `<div class="cvs-cell${fast ? ' crx-fast' : ''}" data-s="${s}" data-row="${rr}" style="height:${ROW_PX()}px"${fast ? '' : ` aria-label="${(m.symbols[s] || {}).name || ''}"`}>${fast ? fastArt(`<span>${art(m, s)}</span>`) : art(m, s)}</div>`;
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
    const strip = m.reels[r]; const n = strip.length; const h = ROW_PX();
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
      onLand: () => { if (soundEnabled()) scheduleStop(0); onLand?.(); },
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
      onLand: () => { stopsAnt[r]?.(); },
    })));
    timers.forEach(clearTimeout);
    stopsAnt.forEach(f => f?.());
  }

  // ---- wins on the glass ----

  function clearShow() {
    clearInterval(litTimer);
    win.classList.remove('cvs-showing');
    win.querySelectorAll('.crx-hit').forEach(c => c.classList.remove('crx-hit'));
    const svg = win.querySelector('.cvs-lines');
    if (svg) svg.innerHTML = '';
  }

  // cell centers inside the window, measured once a show
  function geometry() {
    const wr = win.getBoundingClientRect();
    const reels = [...win.querySelectorAll('.cvs-reel')].map(x => x.getBoundingClientRect());
    const h = ROW_PX();
    return { w: wr.width, h: wr.height, x: reels.map(b => b.left - wr.left + b.width / 2), y: row => reels[0].top - wr.top + h * (row + 0.5) };
  }

  // light the cells and draw the lines (lines: [{line, count}], cells: [[r,row]])
  function show(groups, geo) {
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
    win.classList.add('cvs-showing');
    if (reduced()) return;
    svg.querySelectorAll('polyline').forEach(pl => {
      const len = pl.getTotalLength ? pl.getTotalLength() : 600;
      pl.style.strokeDasharray = `${len}`;
      pl.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 380, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
    });
  }

  function cycleWins(lines, scatterCells) {
    clearShow();
    const groups = lines.map(lw => ({ line: lw.line, cells: winCells(m, lw) }));
    if (scatterCells.length) groups.push({ line: null, cells: scatterCells });
    if (!groups.length) return;
    const geo = geometry();
    show(groups, geo);   // every win at once first, then one at a time
    if (groups.length > 1) {
      let i = 0;
      litTimer = setInterval(() => { show([groups[i % groups.length]], geo); i++; }, 1200);
    }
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

  async function spin() {
    if (busy || !bet) return;
    if (bet.held) return;
    const step = m.lineCount;
    let amount = Math.floor(bet.value / step) * step;
    if (amount < step) { casino.toast(`This machine bets at least ${step} (1 a line).`); return; }
    if (amount !== bet.value) { bet.value = amount; perLine(); }
    bet.placed(amount);
    busy = true; spinBtn.disabled = true; bet.disable(true);
    hurry = false;
    clearShow();
    fsBar.classList.remove('on');
    cab.classList.remove('cvs-bonus');
    msg.className = 'cvs-msg'; msg.textContent = 'Good luck';
    meter.bet(amount); meter.win(0);
    unlock();
    if (soundEnabled()) lever();
    let res;
    try {
      res = await casino.rpc('casino_slot_spin', { p_machine: id, p_bet: amount });
    } catch (err) {
      casino.toast(err.message);
      msg.textContent = 'Pick a bet and spin';
      busy = false; spinBtn.disabled = false; bet.disable(false);
      return;
    }
    cab.classList.add('crx-hot');
    const jpTotal = (res.jackpots || []).reduce((a, w) => a + Number(w.amount || 0), 0);
    const pay = Number(res.payout);
    const credBase = Number(res.balance) - pay - jpTotal;   // the wallet with the bet out, before the win
    casino.setBalance(credBase);
    const quick = reduced();
    const nreels = m.reels.length;
    const stops = (res.stops || []).slice(0, nreels);
    await spinAll(stops, res.window);
    let shownWin = 0;
    const rollTo = (to, ms) => { const r = meter.roll(shownWin, to, credBase + shownWin, credBase + to, quick ? 0 : ms); shownWin = to; return r; };
    const jl = res.jackpot_line;
    const baseLines = (res.lines || []).filter(lw => !(jl && lw.line === jl.line && lw.sym === m.crown.sym));
    const sc = scatterCells(res.window);
    const baseCredits = baseLines.reduce((a, l) => a + Number(l.credits), 0) + (sc.length >= 3 && m.scatter && m.scatter.pays[Math.min(sc.length, 5)] ? m.scatter.pays[Math.min(sc.length, 5)] * m.lineCount : 0);
    cycleWins(baseLines, sc.length >= 3 ? sc : []);
    const parts = baseLines.slice(0, 3).map(lw => lineText(res, lw));
    if (res.jackpot_line) parts.unshift(`${res.jackpot_line.tier === 'grand' ? 'GRAND' : 'MAJOR'} PROGRESSIVE on line ${res.jackpot_line.line + 1}`);
    if (sc.length >= 3) parts.push(`${sc.length} ${m.symbols[m.scatter.sym].name}s: ${res.free.length} free spins at ${res.free_mult}x`);
    const baseChips = Math.min(pay, chipsFor(m, res.bet, baseCredits));
    if (baseCredits > 0 || parts.length) {
      msg.className = 'cvs-msg won';
      msg.innerHTML = `${baseCredits > 0 ? `Win ${fmt(baseChips)}` : 'Feature!'}<small>${parts.join(' &middot; ')}</small>`;
    }
    const hasFree = !!(res.free && res.free.length);
    // the free-spin round, played back
    if (hasFree) {
      if (baseChips > 0) await rollTo(baseChips, 700).done;
      await wait(quick ? 300 : 1100);
      cab.classList.add('cvs-bonus');
      await banner(cab, { title: `${res.free.length} Free Spins`, sub: `Every win pays ${res.free_mult}x`, ms: 1700, testid: 'vslot-fs-intro', y: windowY(cab, win) });
      let run = 0;
      for (let i = 0; i < res.free.length; i++) {
        const fs = res.free[i];
        fsBar.classList.add('on');
        fsBar.textContent = `Free spin ${i + 1} of ${res.free.length} at ${res.free_mult}x  |  ${fmt(chipsFor(m, res.bet, run))}`;
        clearShow();
        await spinAll(null, fs.window, { free: true });
        run += Number(fs.credits);
        fsBar.textContent = `Free spin ${i + 1} of ${res.free.length} at ${res.free_mult}x  |  ${fmt(chipsFor(m, res.bet, run))}`;
        const fsc = scatterCells(fs.window);
        cycleWins(fs.lines || [], fsc.length >= 3 ? fsc : []);
        if (fs.credits > 0) rollTo(Math.min(pay, baseChips + chipsFor(m, res.bet, run)), 450);
        if (fs.spins) {
          fsBar.textContent += `  |  +${fs.spins} more!`;
          if (!hurry) await banner(cab, { title: `+${fs.spins} Free Spins`, sub: 'Retrigger', ms: 1200, coins: false, y: windowY(cab, win) });
        }
        await wait(quick || hurry ? 150 : (fs.credits > 0 ? 750 : 280));
      }
      if (!quick) await banner(cab, { title: 'Feature Win', sub: `${fmt(chipsFor(m, res.bet, run))} in ${res.free.length} free spins`, ms: 1500, testid: 'vslot-fs-total', y: windowY(cab, win) });
    }
    if (pay > 0) {
      msg.className = 'cvs-msg won';
      const head = hasFree ? `Total win ${fmt(pay)}` : `Win ${fmt(pay)}`;
      msg.innerHTML = `${head}<small>${parts.join(' &middot; ') || `${(pay / res.bet).toFixed(1)}x your bet`}</small>`;
      // the win plays at its size: 10x a BIG WIN takeover, 25x MEGA, 75x EPIC
      const tier = winTier(pay / res.bet);
      const party = !!(res.jackpots && res.jackpots.length);
      if (pay >= res.bet * 25) casino.say(`${fmt(pay)} on ${m.name}. Do not get used to it.`);
      if (tier.takeover && !party && !quick) {
        const roll = rollTo(pay, tier.ms * 0.72);
        if (tier.key === 'big' && soundEnabled()) fanfare();
        await bigWin(cab, { amount: pay, tier, sub: m.name, y: windowY(cab, win) });
        roll.skip();
        await roll.done;
      } else {
        if (shownWin < pay) coinPop(pay / res.bet);
        if (pay >= res.bet * 10 && soundEnabled()) fanfare();
        await rollTo(pay, tier.ms).done;
      }
    } else if (!parts.length) {
      msg.className = 'cvs-msg';
      msg.textContent = 'No win';
    }
    if (res.jackpots && res.jackpots.length) celebrate(res.jackpots, casino);
    await balanceAfterResult(casino, Number(res.balance));   // the header moves after the result is up
    cab.classList.remove('crx-hot');
    busy = false; spinBtn.disabled = false; bet.disable(false);
    hist.refresh();
    casino.roundOver();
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
      <h4>Line pays, as times your total bet</h4>
      <table><tr><td></td>${counts.map(c => `<td>${c} in a row</td>`).join('')}</tr>
        ${paytableRows(m).map(r => `<tr><td title="${r.name}">${r.art || r.name}</td>${counts.map(c => `<td>${r.pays[c] || ''}</td>`).join('')}</tr>`).join('')}
      </table>
      ${m.scatter ? `<h4>Scatter: ${m.symbols[m.scatter.sym].art} ${m.symbols[m.scatter.sym].name}</h4>
        <p>Anywhere on the screen. ${Object.entries(m.scatter.pays).map(([k, v]) => `${k} pay ${v}x`).join(', ')} your total bet,
        and 3 or more start ${m.scatter.spins[3]} free spins at ${m.scatter.mult}x pay. Free spins can retrigger (up to 50 a round).</p>` : ''}
      <h4>Wilds</h4>
      <p>${Object.values(m.symbols).filter(s => s.wild).map(s => `${s.art} ${s.name}${s.mult > 1 ? ` (multiplies the win by ${s.mult})` : ''}`).join(', ')}
        ${m.wild.mult > 1 ? `: any win with one in it pays ${m.wild.mult}x.` : '.'} Wilds stand in for everything but the scatter and the crown.</p>
      <h4>Progressive</h4>
      <p>${m.crown.grandLine === 0 ? `Three crowns on the middle line win the GRAND, three on any other line win the MAJOR`
        : `${m.crown.major} Picky Crowns from the left on a line win the MAJOR, ${m.crown.grand} win the GRAND`}
        (bets of 100 or more; under 100 they pay the crown line instead). Every spin also feeds the Mini and Minor,
        which must drop before they reach their cap.</p>
      <h4>${m.lineCount} paylines</h4>
      <div class="cvs-lines-pt">${m.lines.map((rows, li) => `<div><div class="cvs-ld" style="grid-template-columns:repeat(${m.reels.length},1fr)">
        ${Array.from({ length: m.rows }, (_, row) => rows.map(rr => `<i class="${rr === row ? 'on' : ''}"></i>`).join('')).join('')}
        </div><div class="cvs-ld-n">${li + 1}</div></div>`).join('')}</div>
      <h4>Return to player</h4>
      <p>${(m.rtp * 100).toFixed(2)}% over the long run at bets of 100 or more (exact, every stop combination counted),
        plus the progressive slice that comes back as jackpots. Every reel is a fixed strip and every stop is equally likely.</p>
      <button type="button" class="cz-btn" data-testid="vslot-paytable-close">Back to the machine</button>
    </div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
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
  spinBtn.addEventListener('click', spin);
  win.addEventListener('pointerdown', () => { if (busy && fsBar.classList.contains('on')) hurry = true; });
  $('[data-act="pay"]').addEventListener('click', paytable);
  build();
}
