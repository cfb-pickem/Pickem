// js/casino/craps.js: Picky's craps table.
//
// Pass / Don't Pass, Come / Don't Come, free odds (3-4-5x behind, lay 6x),
// place bets, the field, hardways and the one-roll props. New bets wait on the
// page (checked with crapsLogic.addBet, the server's own rules) and go down
// with the next roll: casino_craps_roll(bets) takes the money, rolls two dice
// with Postgres' secure RNG and settles every bet in one transaction. Place
// bets, hardways and odds can come down between rolls (casino_craps_take_down).

import { POINTS, ODDS_MAX, LAY_MAX, TRUE_ODDS, LAY_ODDS, PLACE, HARD, PROPS, NAMES, addBet, multipleFor } from './crapsLogic.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { historyPanel } from './history.js';
import { scheduleClick, soundEnabled, unlock, fanfare } from '../slotsound.js';
import { quip } from './standing.js';
import { PACE, balanceAfterResult } from './pace.js';

export const SEVEN_OUT = {
  any: ['Seven out. The rail takes everything.'],
  out: ['Seven out. The rail takes everything, like your picks.'],
  in: ['Seven out. Better the dice than your playoff run.'],
};

const CSS = `
.ccr{max-width:640px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0)}
.ccr-felt{background:radial-gradient(120% 100% at 50% 0%,#14703a,#0b3d21);border:3px solid #5b3a1a;border-radius:14px;padding:8px;
  box-shadow:inset 0 0 30px rgba(0,0,0,.5);display:grid;gap:5px}
.ccr-pts{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px}
.ccr-box{position:relative;min-height:54px;border:1px solid rgba(255,255,255,.6);border-radius:5px;padding:3px 2px;text-align:center;cursor:pointer;
  font:700 1.05rem/1.1 'Oswald',sans-serif;color:#fff;background:rgba(0,0,0,.12);user-select:none}
.ccr-box small{display:block;font:600 .58rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;color:#d1fae5;text-transform:uppercase}
.ccr-box.on{box-shadow:inset 0 0 0 3px #fde68a}
.ccr-puck{position:absolute;left:50%;top:-9px;margin-left:-15px;width:30px;height:18px;border-radius:999px;font:700 .55rem/18px 'Oswald',sans-serif;
  letter-spacing:.06em;background:#fff;color:#000;border:2px solid #111}
.ccr-wide{min-height:46px;display:flex;align-items:center;justify-content:center;gap:.4rem;font-size:.95rem;letter-spacing:.08em;text-transform:uppercase}
.ccr-two{display:grid;grid-template-columns:1fr 1fr;gap:4px}
.ccr-four{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.ccr-six{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
.ccr-field{font-size:.82rem}
.ccr-chip{display:inline-block;min-width:22px;height:20px;padding:0 4px;border-radius:999px;background:#fde68a;color:#000;border:2px dashed #7a5a0a;
  font:700 .62rem/16px 'Oswald',sans-serif;box-shadow:0 2px 0 #5b4508,0 4px 0 #3d2f05;vertical-align:middle}
.ccr-chip.new{background:#93c5fd;border-color:#1e3a8a}
.ccr-chip.odds{background:#fca5a5;border-color:#7f1d1d}
.ccr-x{margin-left:3px;min-width:26px;min-height:26px;border-radius:999px;border:1px solid rgba(255,255,255,.4);background:rgba(0,0,0,.35);color:#fecaca;
  font:700 .7rem 'Oswald',sans-serif;cursor:pointer;vertical-align:middle}
.ccr-oddsbtn{margin-top:2px;min-height:26px;padding:0 6px;border-radius:999px;border:1px solid #fde68a;background:rgba(0,0,0,.35);color:#fde68a;
  font:600 .6rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.ccr-stage{display:flex;align-items:center;justify-content:center;gap:1rem;margin:.6rem 0}
.ccr-dice{display:flex;gap:.5rem}
.ccr-die{width:54px;height:54px;border-radius:10px;background:#fff;box-shadow:inset 0 -4px 0 #d1d5db,0 4px 10px rgba(0,0,0,.5);
  display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);padding:7px}
.ccr-die i{width:10px;height:10px;border-radius:50%;background:#111;place-self:center;visibility:hidden}
.ccr-die i.on{visibility:visible}
.ccr-die.roll{animation:ccrRoll var(--ccr-roll,1.2s) linear both;will-change:transform}
.ccr-die.roll+.ccr-die.roll{animation-name:ccrRoll2}
.ccr-die.roll i{animation:ccrPips var(--ccr-roll,1.2s) linear both}
@keyframes ccrPips{0%,66%{opacity:0}74%,100%{opacity:1}}
@keyframes ccrRoll{0%{transform:translate(-170px,-80px) rotate(-470deg) scale(1.18);opacity:0;animation-timing-function:cubic-bezier(.4,0,.9,.6)}
 8%{opacity:1}
 36%{transform:translate(-50px,0) rotate(-170deg) scale(1.08,.88);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
 52%{transform:translate(-22px,-26px) rotate(-70deg);animation-timing-function:cubic-bezier(.5,0,.9,.5)}
 68%{transform:translate(0,0) rotate(-12deg) scale(1.05,.93);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
 80%{transform:translate(7px,-7px) rotate(7deg);animation-timing-function:cubic-bezier(.5,0,.9,.5)}
 90%{transform:translate(4px,0) rotate(-2deg) scale(1.02,.98);animation-timing-function:ease-out}
 100%{transform:none;opacity:1}}
@keyframes ccrRoll2{0%{transform:translate(-210px,-40px) rotate(-560deg) scale(1.18);opacity:0;animation-timing-function:cubic-bezier(.4,0,.9,.6)}
 10%{opacity:1}
 40%{transform:translate(-60px,0) rotate(-200deg) scale(1.08,.88);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
 56%{transform:translate(-26px,-20px) rotate(-96deg);animation-timing-function:cubic-bezier(.5,0,.9,.5)}
 72%{transform:translate(-4px,0) rotate(14deg) scale(1.05,.93);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
 84%{transform:translate(3px,-5px) rotate(-5deg);animation-timing-function:cubic-bezier(.5,0,.9,.5)}
 93%{transform:translate(1px,0) rotate(1deg) scale(1.02,.98);animation-timing-function:ease-out}
 100%{transform:none;opacity:1}}
.ccr-msg{min-height:2.8em;text-align:center;font:700 1rem/1.3 'Oswald',sans-serif;letter-spacing:.04em;color:#d1d5db}
.ccr-msg.won{color:#fde68a}
.ccr-msg small{display:block;font:500 .76rem/1.35 system-ui,sans-serif;color:#cbd5e1}
.ccr-rolls{display:flex;gap:.2rem;justify-content:center;flex-wrap:wrap;min-height:1.5rem;margin-bottom:.4rem}
.ccr-rolls span{min-width:1.6rem;padding:.1rem .25rem;border-radius:.35rem;background:#1f2937;font:700 .72rem 'Oswald',sans-serif;text-align:center}
.ccr-rolls span.seven{background:#7f1d1d}
.ccr-row{display:flex;gap:.45rem;justify-content:center;flex-wrap:wrap;margin-top:.6rem}
.ccr-go{min-height:54px;min-width:9rem;border:0;border-radius:999px;cursor:pointer;font:700 1.25rem 'Oswald',sans-serif;letter-spacing:.16em;
  text-transform:uppercase;color:#1a1200;background:linear-gradient(180deg,#fde68a,#daa520);box-shadow:0 4px 0 #8a6510}
.ccr-go:disabled{opacity:.55;cursor:wait}
.ccr-sm{min-height:44px;padding:0 .8rem;border-radius:.5rem;border:1px solid rgba(255,255,255,.25);background:transparent;color:#e5e7eb;
  font:600 .72rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.ccr-tot{text-align:center;font:600 .76rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#b4b9c2;margin-top:.35rem}
.ccr-help{margin-top:.5rem;font-size:.76rem;color:#b4b9c2}
.ccr-help summary{cursor:pointer;min-height:32px;display:flex;align-items:center;font:600 .7rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase}
@media (max-width:480px){
  .ccr{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:.5rem;align-items:center}
  .ccr>*{grid-column:1/-1}.ccr>.ccr-stage{grid-column:1;margin:.2rem 0}.ccr>.ccr-msg{grid-column:2}
  .ccr-dice{gap:.3rem}.ccr-die{width:40px;height:40px;border-radius:7px;padding:4px}.ccr-die i{width:7px;height:7px}
  .ccr-msg{min-height:2.5em;font-size:.8rem;line-height:1.25;text-align:left}.ccr-msg small{font-size:.66rem;line-height:1.25}
  .ccr-rolls{flex-wrap:nowrap;overflow:hidden;min-height:1.1rem;margin-bottom:.2rem}.ccr-rolls span{flex:none;font-size:.6rem;min-width:1.3rem;padding:0 .2rem}
  .ccr-felt{padding:4px;border-width:2px;border-radius:10px}
  .ccr-felt>div+div{margin-top:3px}
  .ccr-pts,.ccr-two,.ccr-four,.ccr-six{gap:3px}
  .ccr-box{min-height:32px;padding:1px;font-size:.8rem;line-height:1.1}.ccr-box small{font-size:.5rem;line-height:1.1}
  .ccr-wide{min-height:30px;font-size:.75rem;gap:.25rem}.ccr-field{font-size:.62rem}
  .ccr-chip{min-width:16px;height:15px;padding:0 2px;font-size:.5rem;line-height:11px;border-width:1px}
  .ccr-x{min-width:22px;min-height:22px}.ccr-oddsbtn{min-height:22px}
  .ccr-puck{top:-7px;height:14px;line-height:14px;width:24px;margin-left:-12px;font-size:.45rem}
  .ccr-tot{margin-top:.15rem;font-size:.66rem}
  .ccr-row{flex-wrap:nowrap;gap:.3rem;margin-top:.2rem;position:sticky;bottom:0;z-index:5;padding:4px 0;background:linear-gradient(transparent,rgba(5,10,8,.92) 30%)}
  .ccr-sm{min-height:40px;padding:0 .5rem;font-size:.6rem}.ccr-go{min-height:42px;min-width:0;flex:1;font-size:1.05rem}
}
@media (prefers-reduced-motion:reduce){.ccr-die.roll,.ccr-die.roll i{animation:none}}
`;

function injectCss() {
  if (document.getElementById('casino-craps-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-craps-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieHTML = n => Array.from({ length: 9 }, (_, i) => `<i class="${(PIPS[n] || []).includes(i) ? 'on' : ''}"></i>`).join('');
const short = v => (v >= 1000 ? `${Math.round(v / 100) / 10}K` : String(v));

/** Pure: round a chip down to what this bet accepts (place 6/8 in 6s, odds in their multiples). 0 = can't. */
export function fitAmount(kind, num, amount) {
  if (kind === 'place') return amount - (amount % multipleFor(PLACE, num));
  if (kind === 'odds') return amount - (amount % multipleFor(num.lay ? LAY_ODDS : TRUE_ODDS, num.pt));
  return amount;
}

/** Pure: the most odds that can go behind a bet {k, a, o} on point pt. */
export function oddsRoom(bet, pt) {
  const lay = bet.k === 'dont' || bet.k === 'dcome';
  const max = lay ? LAY_MAX * bet.a : ODDS_MAX[pt] * bet.a;
  const m = multipleFor(lay ? LAY_ODDS : TRUE_ODDS, pt);
  const room = max - (bet.o || 0);
  return room - (room % m);
}

/** Pure: one line for a settled bet result {k, n, result, stake, ret}. */
export function resultLine(r) {
  const name = r.k === 'place' ? `Place ${r.n}` : r.k === 'hard' ? `Hard ${r.n}` : (r.k === 'come' || r.k === 'dcome') && r.n ? `${NAMES[r.k]} ${r.n}` : NAMES[r.k] || r.k;
  if (r.result === 'win') return `${name} wins ${fmt(Number(r.ret) - Number(r.stake))}`;
  if (r.result === 'push') return `${name} pushes`;
  return `${name} loses`;
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  let table = { point: null, bets: [] };    // what the server says is on the felt
  let pending = [];                          // new wagers waiting for the next roll
  let rolls = [];
  let busy = false;

  el.innerHTML = `<div class="ccr" data-testid="craps">
    <div class="ccr-stage">
      <div class="ccr-dice"><div class="ccr-die" data-testid="craps-die-1">${dieHTML(5)}</div><div class="ccr-die" data-testid="craps-die-2">${dieHTML(2)}</div></div>
    </div>
    <div class="ccr-msg" data-testid="craps-result" aria-live="polite">Coming out. Pass line or don't?</div>
    <div class="ccr-rolls" aria-label="Last rolls"></div>
    <div class="ccr-bet"></div>
    <div class="ccr-felt"></div>
    <div class="ccr-tot" data-testid="craps-total"></div>
    <div class="ccr-row">
      <button type="button" class="ccr-sm" data-act="clear" data-testid="craps-clear">Clear new bets</button>
      <button type="button" class="ccr-go" data-testid="craps-roll">Roll</button>
    </div>
    <details class="ccr-help"><summary>How it pays</summary>
      <p>Pass Line wins on 7 or 11 coming out, loses on 2, 3 or 12; then hit the point before a 7. Don't Pass is the opposite (12 pushes).
      Come and Don't Come work the same once there is a point. Odds behind the line pay true odds (2 to 1 on 4 and 10, 3 to 2 on 5 and 9,
      6 to 5 on 6 and 8): up to 3x, 4x, 5x the flat bet; lay up to 6x behind Don't. Place 4 or 10 pays 9 to 5, 5 or 9 pays 7 to 5, 6 or 8 pays 7 to 6.
      Field pays even money on 3, 4, 9, 10, 11 and double on 2 and 12. Hard 4 and 10 pay 7 to 1, hard 6 and 8 pay 9 to 1.
      Props are one roll: Any Seven 4 to 1, Any Craps 7 to 1, Yo and Ace-Deuce 15 to 1, Aces and Boxcars 30 to 1.
      Place bets, hardways and come odds are off on the come-out roll.</p></details>
    <div class="ccr-hist"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const chip = casino.betInput($('.ccr-bet'), { initial: 60, testid: 'craps-chip', rebet: false });   // a chip size, not a bet
  const felt = $('.ccr-felt'); const msg = $('.ccr-msg'); const rollBtn = $('.ccr-go');
  const hist = historyPanel($('.ccr-hist'), casino, 'craps', { testid: 'craps-history' });

  // The felt with pending bets applied (so validation sees both).
  function projected() {
    let t = { point: table.point, bets: table.bets.map(b => ({ ...b })) };
    for (const w of pending) t = addBet(t, w);
    return t;
  }

  const chipsFor = (k, n) => {
    const out = [];
    for (const b of table.bets) if (b.k === k && (b.n ?? null) === (n ?? null)) {
      out.push(`<span class="ccr-chip">${short(b.a)}</span>`);
      if (b.o) out.push(`<span class="ccr-chip odds" title="odds">${short(b.o)}</span>`);
    }
    const p = pending.filter(w => w.kind === k && (w.num ?? null) === (n ?? null)).reduce((a, w) => a + w.amount, 0);
    if (p) out.push(`<span class="ccr-chip new" title="goes down on the next roll">+${short(p)}</span>`);
    const po = pending.filter(w => w.kind === 'odds' && w.target === k && (w.num ?? null) === (n ?? null)).reduce((a, w) => a + w.amount, 0);
    if (po) out.push(`<span class="ccr-chip new odds">+${short(po)}</span>`);
    return out.join(' ');
  };

  function paint() {
    const pt = table.point;
    const comeOn = n => table.bets.filter(b => (b.k === 'come' || b.k === 'dcome') && b.n === n);
    felt.innerHTML = `
      <div class="ccr-pts">${POINTS.map(n => `<div class="ccr-box ${pt === n ? 'on' : ''}" data-bet="place" data-num="${n}" data-testid="craps-place-${n}" role="button" tabindex="0">
        ${pt === n ? '<span class="ccr-puck">ON</span>' : ''}${n === 6 ? 'SIX' : n === 9 ? 'NINE' : n}<small>place ${PLACE[n][0]}:${PLACE[n][1]}</small>
        ${chipsFor('place', n)}${table.bets.some(b => b.k === 'place' && b.n === n) ? `<button type="button" class="ccr-x" data-down="place" data-num="${n}" aria-label="Take down place ${n}">x</button>` : ''}
        ${comeOn(n).map(b => `<div><small>${b.k === 'come' ? 'come' : "don't come"}</small>${chipsFor(b.k, n)}
          <button type="button" class="ccr-oddsbtn" data-odds="${b.k}" data-num="${n}">odds</button>
          ${b.o ? `<button type="button" class="ccr-x" data-down="${b.k}_odds" data-num="${n}" aria-label="Take odds down">x</button>` : ''}</div>`).join('')}
      </div>`).join('')}</div>
      <div class="ccr-two">
        <div class="ccr-box ccr-wide" data-bet="come" data-testid="craps-come" role="button" tabindex="0">Come ${chipsFor('come', null)}</div>
        <div class="ccr-box ccr-wide" data-bet="dcome" data-testid="craps-dcome" role="button" tabindex="0">Don't Come ${chipsFor('dcome', null)}</div>
      </div>
      <div class="ccr-box ccr-wide ccr-field" data-bet="field" data-testid="craps-field" role="button" tabindex="0">Field 2 · 3 · 4 · 9 · 10 · 11 · 12 (2 and 12 pay double) ${chipsFor('field', null)}</div>
      <div class="ccr-four">${[4, 6, 8, 10].map(n => `<div class="ccr-box" data-bet="hard" data-num="${n}" data-testid="craps-hard-${n}" role="button" tabindex="0">
        Hard ${n}<small>${HARD[n][0]} to 1</small>${chipsFor('hard', n)}${table.bets.some(b => b.k === 'hard' && b.n === n) ? `<button type="button" class="ccr-x" data-down="hard" data-num="${n}" aria-label="Take down hard ${n}">x</button>` : ''}</div>`).join('')}</div>
      <div class="ccr-six">${Object.entries(PROPS).map(([k, p]) => `<div class="ccr-box" data-bet="${k}" data-testid="craps-${k}" role="button" tabindex="0">
        <small>${p.name}</small>${p.pays} to 1 ${chipsFor(k, null)}</div>`).join('')}</div>
      <div class="ccr-two">
        <div class="ccr-box ccr-wide" data-bet="dont" data-testid="craps-dont" role="button" tabindex="0">Don't Pass ${chipsFor('dont', null)}
          ${pt && table.bets.some(b => b.k === 'dont') ? `<button type="button" class="ccr-oddsbtn" data-odds="dont">lay odds</button>` : ''}
          ${table.bets.some(b => b.k === 'dont' && b.o) ? `<button type="button" class="ccr-x" data-down="dont_odds" aria-label="Take odds down">x</button>` : ''}</div>
        <div class="ccr-box ccr-wide" data-bet="pass" data-testid="craps-pass" role="button" tabindex="0">Pass Line ${chipsFor('pass', null)}
          ${pt && table.bets.some(b => b.k === 'pass') ? `<button type="button" class="ccr-oddsbtn" data-odds="pass" data-testid="craps-pass-odds">odds</button>` : ''}
          ${table.bets.some(b => b.k === 'pass' && b.o) ? `<button type="button" class="ccr-x" data-down="pass_odds" aria-label="Take odds down">x</button>` : ''}</div>
      </div>`;
    felt.querySelectorAll('[data-bet]').forEach(b => {
      const go = e => { if (e.target.closest('button')) return; place(b.dataset.bet, b.dataset.num ? Number(b.dataset.num) : null); };
      b.addEventListener('click', go);
      b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
    });
    felt.querySelectorAll('[data-odds]').forEach(b => b.addEventListener('click', () => odds(b.dataset.odds, b.dataset.num ? Number(b.dataset.num) : null)));
    felt.querySelectorAll('[data-down]').forEach(b => b.addEventListener('click', () => takeDown(b.dataset.down, b.dataset.num ? Number(b.dataset.num) : null)));
    const riding = table.bets.reduce((a, b) => a + b.a + (b.o || 0), 0);
    const newer = pending.reduce((a, w) => a + w.amount, 0);
    $('.ccr-tot').textContent = `${fmt(riding)} on the felt${newer ? `, ${fmt(newer)} going down on the next roll` : ''}${pt ? `. Point is ${pt}` : '. Coming out'}`;
    $('.ccr-rolls').innerHTML = rolls.slice(-14).map(d => { const s = d[0] + d[1]; return `<span class="${s === 7 ? 'seven' : ''}">${s}</span>`; }).join('');
  }

  function tryAdd(w) {
    try { addBet(projected(), w); } catch (e) { casino.toast(e.message.replace(/^./, c => c.toUpperCase()) + '.'); return false; }
    pending.push(w);
    unlock();
    if (soundEnabled()) scheduleClick(0, 0.6, 0);
    paint();
    return true;
  }

  function place(kind, num) {
    if (busy) return;
    let amount = chip.value;
    if (!Number.isInteger(amount) || amount < 1) { casino.toast('Pick a chip amount first.'); return; }
    if (kind === 'place') {
      amount = fitAmount('place', num, amount);
      if (amount < 1) { casino.toast(`Place the ${num} in multiples of ${multipleFor(PLACE, num)}.`); return; }
    }
    tryAdd({ kind, amount, ...(num != null ? { num } : {}) });
  }

  function odds(target, num) {
    if (busy) return;
    const t = projected();
    const b = t.bets.find(x => x.k === target && (target === 'pass' || target === 'dont' ? true : x.n === num));
    if (!b) return;
    const pt = target === 'pass' || target === 'dont' ? t.point : b.n;
    const room = oddsRoom(b, pt);
    let amount = Math.min(chip.value, room);
    amount = fitAmount('odds', { lay: target === 'dont' || target === 'dcome', pt }, amount);
    if (amount < 1) { casino.toast(room < 1 ? 'Odds are maxed out there.' : `Odds on the ${pt} go in multiples of ${multipleFor(target === 'dont' || target === 'dcome' ? LAY_ODDS : TRUE_ODDS, pt)}.`); return; }
    tryAdd({ kind: 'odds', target, amount, ...(target === 'come' || target === 'dcome' ? { num } : {}) });
  }

  async function takeDown(kind, num) {
    if (busy) return;
    busy = true;
    try {
      const v = await casino.rpc('casino_craps_take_down', { p_kind: kind, p_num: num });
      apply(v);
      casino.setBalance(v.balance);
    } catch (e) { casino.toast(e.message); }
    busy = false;
    paint();
  }

  function apply(v) {
    table = { point: v.point == null ? null : Number(v.point), bets: (v.bets || []).map(b => ({ k: b.k, n: b.n == null ? null : Number(b.n), a: Number(b.a), o: Number(b.o || 0) })) };
    rolls = v.rolls || [];
    // pending bets that no longer fit (the point moved) are dropped with a note
    const keep = [];
    let t = { point: table.point, bets: table.bets };
    for (const w of pending) { try { t = addBet(t, w); keep.push(w); } catch { /* dropped */ } }
    if (keep.length < pending.length) casino.toast('Some new bets no longer fit the table and were taken back.');
    pending = keep;
  }

  async function roll() {
    if (busy) return;
    if (chip.held) return;
    if (!pending.length && !table.bets.length) { casino.toast('Put a bet down first. Pass Line is the classic.'); return; }
    busy = true; rollBtn.disabled = true;
    unlock();
    const sent = pending.slice();
    let v;
    try {
      v = await casino.rpc('casino_craps_roll', { p_bets: sent });
    } catch (e) {
      casino.toast(e.message);
      busy = false; rollBtn.disabled = false;
      return;
    }
    pending = [];
    const last = v.last || {};
    const d = last.dice || [1, 1];
    const ret = Number(last.ret || 0);
    casino.setBalance(Number(v.balance) - ret);
    const dice = el.querySelectorAll('.ccr-die');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    dice.forEach((die, i) => { die.classList.remove('roll'); void die.offsetWidth; die.innerHTML = dieHTML(d[i]); die.style.setProperty('--ccr-roll', `${PACE.DICE_MS}ms`); if (!reduce) die.classList.add('roll'); });
    if (soundEnabled()) { const s = PACE.DICE_MS / 1000; scheduleClick(0.36 * s, 1, 1); scheduleClick(0.68 * s, 0.8, 1); scheduleClick(0.9 * s, 0.6, 0); }
    await new Promise(r => setTimeout(r, reduce ? 80 : PACE.DICE_MS + PACE.RESULT_BEAT_MS));   // the dice land, then the result
    const hadPoint = table.point;
    apply(v);
    const sum = d[0] + d[1];
    const res = last.results || [];
    const won = res.filter(r => r.result === 'win');
    const head = `${d[0]} + ${d[1]} = ${sum}${d[0] === d[1] && [4, 6, 8, 10].includes(sum) ? ' (hard)' : ''}${hadPoint && sum === 7 ? '. Seven out' : table.point ? `. Point is ${table.point}` : ''}`;
    msg.className = won.length ? 'ccr-msg won' : 'ccr-msg';
    msg.innerHTML = `${head}<small>${res.length ? res.map(resultLine).join(' &middot; ') : 'No decision'}${ret ? ` &middot; paid ${fmt(ret)}` : ''}</small>`;
    if (won.some(r => Number(r.ret) - Number(r.stake) >= 15 * Math.max(1, Number(r.stake))) && soundEnabled()) fanfare();
    if (hadPoint && sum === 7 && res.some(r => r.result === 'lose') && Math.random() < 0.4) casino.say(quip(SEVEN_OUT));
    paint();
    await balanceAfterResult(casino, Number(v.balance));   // the header moves after the result is up
    busy = false; rollBtn.disabled = false;
    hist.refresh();
    casino.roundOver();
  }

  $('[data-act="clear"]').addEventListener('click', () => { if (!busy) { pending = []; paint(); } });
  rollBtn.addEventListener('click', roll);
  paint();
  casino.rpc('casino_craps_state', {}).then(v => { apply(v); casino.setBalance(v.balance); paint(); }).catch(e => casino.toast(e.message));
}
