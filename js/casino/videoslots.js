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
import { scheduleClick, fanfare, lever, soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';

const CSS = `
.cvs{max-width:600px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0)}
.cvs-pick{display:flex;gap:.35rem;justify-content:center;flex-wrap:wrap;margin-bottom:.6rem}
.cvs-pick button{min-height:44px;padding:0 .8rem;border-radius:999px;border:1px solid rgba(218,165,32,.45);background:transparent;
  color:var(--cfp-ivory,#f5f0e0);font:600 .78rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.cvs-pick button[aria-pressed="true"]{background:var(--cfp-gold,#DAA520);color:#000}
.cvs-cab{border-radius:18px;padding:10px;border:2px solid rgba(218,165,32,.6);box-shadow:0 10px 30px rgba(0,0,0,.55)}
.cvs-cab[data-m="tailgate"]{background:linear-gradient(180deg,#3b0a05,#120302)}
.cvs-cab[data-m="goldrush"]{background:linear-gradient(180deg,#2b1d06,#0d0903)}
.cvs-cab[data-m="neon"]{background:linear-gradient(180deg,#14062e,#05020d);border-color:#c026d3;box-shadow:0 0 24px rgba(192,38,211,.35)}
.cvs-name{text-align:center;font:700 1.3rem/1.1 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#fde68a;
  text-shadow:0 0 12px rgba(253,230,138,.45)}
.cvs-cab[data-m="neon"] .cvs-name{color:#f0abfc;text-shadow:0 0 14px #e879f9}
.cvs-blurb{text-align:center;font-size:.78rem;color:#d1d5db;margin:.2rem 0 .5rem;min-height:2.2em}
.cvs-win{position:relative;display:grid;gap:4px;padding:6px;border-radius:10px;background:#050505;box-shadow:inset 0 0 20px rgba(0,0,0,.9)}
.cvs-reel{position:relative;overflow:hidden;border-radius:6px;background:linear-gradient(180deg,#e5e7eb,#fff 20%,#fff 80%,#d1d5db)}
.cvs-cab[data-m="neon"] .cvs-reel{background:linear-gradient(180deg,#1e1b4b,#312e81 50%,#1e1b4b)}
.cvs-strip{position:absolute;left:0;right:0;top:0;will-change:transform}
.cvs-cell{display:flex;align-items:center;justify-content:center;font-size:clamp(1.6rem,7.5vw,2.5rem);line-height:1;user-select:none}
.cvs-cab[data-m="neon"] .cvs-cell{font:700 clamp(1.6rem,8vw,2.6rem)/1 'Oswald',sans-serif;color:#f5d0fe;text-shadow:0 0 10px #e879f9}
.cvs-cell[data-s="seven"]{color:#f87171;text-shadow:0 0 10px #ef4444}
.cvs-cell.cvs-hot{animation:cvsHot .7s ease-in-out infinite alternate;border-radius:8px}
@keyframes cvsHot{to{background:rgba(253,230,138,.55);box-shadow:inset 0 0 0 3px #f59e0b}}
.cvs-msg{min-height:2.6em;margin-top:.45rem;text-align:center;font:700 1.05rem/1.25 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#d1d5db}
.cvs-msg.won{color:#fde68a;text-shadow:0 0 12px rgba(253,230,138,.6)}
.cvs-msg small{display:block;font:500 .74rem/1.3 system-ui,sans-serif;text-transform:none;letter-spacing:0;color:#cbd5e1}
.cvs-fs{display:none;text-align:center;font:700 .9rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#000;
  background:linear-gradient(90deg,#fde68a,#f59e0b,#fde68a);border-radius:.5rem;padding:.25rem;margin-bottom:.4rem}
.cvs-fs.on{display:block}
.cvs-row{display:flex;align-items:center;justify-content:center;gap:.5rem;margin-top:.55rem;flex-wrap:wrap}
.cvs-spin{min-height:58px;min-width:9rem;border:0;border-radius:999px;cursor:pointer;font:700 1.3rem 'Oswald',sans-serif;letter-spacing:.18em;
  text-transform:uppercase;color:#1a1200;background:radial-gradient(circle at 50% 30%,#fff3c4,#f59e0b 70%);box-shadow:0 5px 0 #92400e,0 10px 18px rgba(0,0,0,.5)}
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
.cvs-lines{display:grid;grid-template-columns:repeat(auto-fill,minmax(3.2rem,1fr));gap:.3rem}
.cvs-ld{display:grid;gap:1px;padding:2px;background:#1f2937;border-radius:3px}
.cvs-ld i{display:block;height:6px;background:#374151}.cvs-ld i.on{background:#f59e0b}
.cvs-ld-n{font-size:.6rem;color:#9ca3af;text-align:center}
@media (prefers-reduced-motion:reduce){.cvs-cell.cvs-hot{animation:none;background:rgba(253,230,138,.55)}}
/* iPhone portrait: machine, reels, result, bet and Spin in one screen (Charlie, 2026-12-12) */
@media (max-width:480px){
  .cvs-pick{flex-wrap:nowrap;margin-bottom:.3rem;gap:.25rem}.cvs-pick button{min-height:34px;padding:0 .45rem;font-size:.66rem;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cvs-cab .cjp{margin-bottom:.3rem}.cvs-cab .cjp-m{padding:.2rem .2rem .15rem}.cvs-cab .cjp-s{display:none}.cvs-cab .cjp-v{font-size:.95rem}
  .cvs-name{font-size:1rem}.cvs-blurb{display:none}
  .cvs-msg{min-height:2.2em;margin-top:.25rem;font-size:.92rem}
  .cvs-line{margin-top:.15rem}
  .cvs-row{flex-wrap:nowrap;margin-top:.3rem;gap:.35rem}.cvs-spin{min-height:44px;min-width:0;flex:1}.cvs-small{min-height:40px;padding:0 .5rem;font-size:.7rem}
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
const ROW_PX = () => (window.innerWidth < 420 ? 58 : 70);
const art = (m, s) => (m.symbols[s] ? m.symbols[s].art : '');
const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));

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
  let id = MACHINE_IDS.includes(localStorage.getItem(PICK_KEY)) ? localStorage.getItem(PICK_KEY) : MACHINE_IDS[0];
  let m = MACHINES[id];
  let busy = false;
  let current = m.reels.map(() => 0);
  let litTimer = null;

  el.innerHTML = `<div class="cvs">
    <div class="cvs-pick" role="group" aria-label="Machine">${MACHINE_IDS.map(k => `<button type="button" data-m="${k}" data-testid="vslot-pick-${k}" aria-pressed="${k === id}">${MACHINES[k].name}</button>`).join('')}</div>
    <div class="cvs-cab" data-m="${id}" data-testid="vslot">
      <div class="cvs-jp"></div>
      <div class="cvs-name"></div>
      <div class="cvs-blurb"></div>
      <div class="cvs-fs" data-testid="vslot-free" aria-live="polite"></div>
      <div class="cvs-win" data-testid="vslot-window"></div>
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
  let bet = null;

  const paintSound = () => { soundBtn.textContent = soundEnabled() ? 'Sound on' : 'Sound off'; soundBtn.setAttribute('aria-pressed', String(soundEnabled())); };
  soundBtn.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); paintSound(); });
  paintSound();

  function perLine() {
    const v = bet ? bet.value : 0;
    const step = m.lineCount;
    $('.cvs-line').textContent = v >= step
      ? `${fmt(Math.floor(v / step))} a line x ${step} lines${v % step ? ` (spins ${fmt(Math.floor(v / step) * step)})` : ''}`
      : `Minimum ${step} (1 a line x ${step} lines)`;
  }

  function build() {
    cab.dataset.m = id;
    $('.cvs-name').textContent = m.name;
    $('.cvs-blurb').textContent = m.blurb;
    win.style.gridTemplateColumns = `repeat(${m.reels.length}, minmax(0, 1fr))`;
    const h = ROW_PX();
    win.innerHTML = m.reels.map((_, r) => `<div class="cvs-reel" data-r="${r}" style="height:${h * m.rows}px"><div class="cvs-strip"></div></div>`).join('');
    current.forEach((s, r) => setReel(r, s));
    const old = bet ? bet.value : 100;
    bet = casino.betInput($('.cvs-bet'), { min: m.lineCount, initial: Math.max(m.lineCount, Math.floor(old / m.lineCount) * m.lineCount), testid: 'vslot-bet', step: m.lineCount });
    $('.cvs-bet').addEventListener('change', perLine);
    $('.cvs-bet').addEventListener('click', () => setTimeout(perLine, 0));
    $('.cvs-bet').addEventListener('input', perLine);
    perLine();
  }

  const cellHTML = (s, rr) => `<div class="cvs-cell" data-s="${s}" data-row="${rr}" style="height:${ROW_PX()}px" aria-label="${(m.symbols[s] || {}).name || ''}">${art(m, s)}</div>`;

  // Show reel r resting on stop s.
  function setReel(r, s, symbols) {
    const strip = m.reels[r]; const n = strip.length;
    const col = symbols || Array.from({ length: m.rows }, (_, k) => strip[(s + k) % n]);
    const node = win.querySelector(`[data-r="${r}"] .cvs-strip`);
    node.style.transition = 'none';
    node.style.transform = 'translateY(0)';
    node.innerHTML = col.map((x, k) => cellHTML(x, k)).join('');
  }

  // Scroll reel r's real strip down onto stop s: the strip below the stop
  // passes through the window first, then the stop's own symbols drop in.
  function spinReel(r, s, turns, ms, symbols) {
    const strip = m.reels[r]; const n = strip.length; const h = ROW_PX();
    const finalCol = symbols || Array.from({ length: m.rows }, (_, k) => strip[(s + k) % n]);
    const dist = Math.max(1, turns);
    const col = [...finalCol, ...Array.from({ length: dist }, (_, k) => strip[(s + m.rows + k) % n])];
    const node = win.querySelector(`[data-r="${r}"] .cvs-strip`);
    node.style.transition = 'none';
    node.innerHTML = col.map((x, k) => cellHTML(x, k < m.rows ? k : -1)).join('');
    node.style.transform = `translateY(${-dist * h}px)`;
    void node.offsetHeight;
    return new Promise(res => {
      node.style.transition = `transform ${ms}ms cubic-bezier(.12,.6,.25,1.04)`;
      node.style.transform = 'translateY(0)';
      setTimeout(() => {
        node.innerHTML = finalCol.map((x, k) => cellHTML(x, k)).join('');
        node.style.transition = 'none';
        node.style.transform = 'translateY(0)';
        if (soundEnabled()) scheduleClick(0, 1, 1);
        res();
      }, ms + 20);
    });
  }

  function light(cells) {
    win.querySelectorAll('.cvs-hot').forEach(c => c.classList.remove('cvs-hot'));
    for (const [r, row] of cells) {
      const c = win.querySelector(`[data-r="${r}"] .cvs-cell[data-row="${row}"]`);
      if (c) c.classList.add('cvs-hot');
    }
  }

  function cycleWins(lines, scatterCells) {
    clearInterval(litTimer);
    const groups = lines.map(lw => winCells(m, lw));
    if (scatterCells.length) groups.push(scatterCells);
    if (!groups.length) { light([]); return; }
    let i = 0;
    light(groups.flat());
    if (groups.length > 1) litTimer = setInterval(() => { light(groups[i % groups.length]); i++; }, 1100);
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

  async function spin() {
    if (busy || !bet) return;
    if (bet.held) return;
    const step = m.lineCount;
    let amount = Math.floor(bet.value / step) * step;
    if (amount < step) { casino.toast(`This machine bets at least ${step} (1 a line).`); return; }
    if (amount !== bet.value) { bet.value = amount; perLine(); }
    bet.placed(amount);
    busy = true; spinBtn.disabled = true; bet.disable(true);
    clearInterval(litTimer); light([]);
    fsBar.classList.remove('on');
    msg.className = 'cvs-msg'; msg.textContent = 'Good luck';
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
    const jpTotal = (res.jackpots || []).reduce((a, w) => a + Number(w.amount || 0), 0);
    casino.setBalance(Number(res.balance) - Number(res.payout) - jpTotal);
    const nreels = m.reels.length;
    const stops = (res.stops || []).slice(0, nreels);
    const quick = reduced();
    await Promise.all(stops.map((s, r) => spinReel(r, s, quick ? 2 : 14 + r * 7, quick ? 250 : 900 + r * 280, res.window[r])));
    current = stops;
    const jl = res.jackpot_line;
    const baseLines = (res.lines || []).filter(lw => !(jl && lw.line === jl.line && lw.sym === m.crown.sym));
    const sc = scatterCells(res.window);
    const baseCredits = baseLines.reduce((a, l) => a + Number(l.credits), 0) + (sc.length >= 3 && m.scatter && m.scatter.pays[Math.min(sc.length, 5)] ? m.scatter.pays[Math.min(sc.length, 5)] * m.lineCount : 0);
    cycleWins(baseLines, sc.length >= 3 ? sc : []);
    const parts = baseLines.slice(0, 3).map(lw => lineText(res, lw));
    if (res.jackpot_line) parts.unshift(`${res.jackpot_line.tier === 'grand' ? 'GRAND' : 'MAJOR'} PROGRESSIVE on line ${res.jackpot_line.line + 1}`);
    if (sc.length >= 3) parts.push(`${sc.length} ${m.symbols[m.scatter.sym].name}s: ${res.free.length} free spins at ${res.free_mult}x`);
    if (baseCredits > 0 || parts.length) {
      msg.className = 'cvs-msg won';
      msg.innerHTML = `${baseCredits > 0 ? `Win ${fmt(chipsFor(m, res.bet, baseCredits))}` : 'Feature!'}<small>${parts.join(' &middot; ')}</small>`;
    }
    // the free-spin round, played back
    if (res.free && res.free.length) {
      await wait(quick ? 400 : 1400);
      let run = 0;
      for (let i = 0; i < res.free.length; i++) {
        const fs = res.free[i];
        fsBar.classList.add('on');
        fsBar.textContent = `Free spin ${i + 1} of ${res.free.length} at ${res.free_mult}x  |  ${fmt(chipsFor(m, res.bet, run))}`;
        clearInterval(litTimer); light([]);
        await Promise.all(fs.window.map((col, r) => spinReel(r, current[r], quick ? 1 : 6 + r * 2, quick ? 120 : 380 + r * 90, col)));
        run += Number(fs.credits);
        fsBar.textContent = `Free spin ${i + 1} of ${res.free.length} at ${res.free_mult}x  |  ${fmt(chipsFor(m, res.bet, run))}`;
        const fsc = scatterCells(fs.window);
        cycleWins(fs.lines || [], fsc.length >= 3 ? fsc : []);
        if (fs.spins) { fsBar.textContent += `  |  +${fs.spins} more!`; }
        await wait(quick ? 150 : (fs.credits > 0 ? 900 : 350));
      }
    }
    const pay = Number(res.payout);
    if (pay > 0) {
      msg.className = 'cvs-msg won';
      const head = res.free && res.free.length ? `Total win ${fmt(pay)}` : `Win ${fmt(pay)}`;
      msg.innerHTML = `${head}<small>${parts.join(' &middot; ') || `${(pay / res.bet).toFixed(1)}x your bet`}</small>`;
      if (pay >= res.bet * 10 && soundEnabled()) fanfare();
      if (pay >= res.bet * 25) casino.say(`${fmt(pay)} on ${m.name}. Do not get used to it.`);
    } else if (!parts.length) {
      msg.className = 'cvs-msg';
      msg.textContent = 'No win';
    }
    if (res.jackpots && res.jackpots.length) celebrate(res.jackpots, casino);
    await balanceAfterResult(casino, Number(res.balance));   // the header moves after the result is up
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
      <div class="cvs-lines">${m.lines.map((rows, li) => `<div><div class="cvs-ld" style="grid-template-columns:repeat(${m.reels.length},1fr)">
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
    current = m.reels.map(() => 0);
    el.querySelectorAll('.cvs-pick button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.m === id)));
    clearInterval(litTimer);
    msg.className = 'cvs-msg'; msg.textContent = 'Pick a bet and spin';
    fsBar.classList.remove('on');
    build();
  }));
  spinBtn.addEventListener('click', spin);
  $('[data-act="pay"]').addEventListener('click', paytable);
  build();
}
