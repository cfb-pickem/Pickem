// js/casino/tenm.js: THE $10 MILLION CLUB (Charlie, 2026-12-12).
//
// Open while a player holds 10,000,000 Picky Bucks (wallet + felt); the server
// owns the door (casino_room('tenm'), casino_room_ok), the 100,000 minimum and
// the missing max (casino_take_bet), and the odds (casino_vip_cfg tenm_pct, 0).
// This module is the snobbery:
//   * the tease after the first 1,000,000 coronation ("we play with real diamonds"),
//   * the door on the main floor (locked with a count for millionaires, open at 10M),
//   * Picky's snooty welcome at the vault door, then the penthouse: a diamond
//     chandelier, champagne towers, gold-leaf felt with a crystal rim, a dealer in
//     a tux, the skyline through the glass,
//   * the balance in Club terms ("1 superyacht + 4 supercar keys + ..."), and gold
//     bars and diamonds pouring down on a win.
// No chips in here: ui.js builds bets out of tenmItems.js. Reduced motion honored.

import { cinematic } from './vegas.js';
import { ITEMS, ITEM_SVG, clubTerms } from './tenmItems.js';
import { showTerms } from './clubs.js';
import { travel, land, warm } from './travel.js';
import { LADDER } from './ladder.js';
import { ranks } from './rank.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// the penthouse (tools/casino/prizes/penthouse.py): the brass plate on the desk is blank, and the member's name goes on it
const PENTHOUSE = new URL('../../img/tower/club.webp', import.meta.url).href;
export const TENM_AT = 10000000;
export const TEASE_TEXT = 'Congratulations... but our $10 Million Club plays with real diamonds instead of chips.';
export const TENM_GREETING = name => `Welcome to the $10 Million Club, Mr. ${name}. Please don't touch anything. It all costs more than your house.`;

function teaseHtml() {
  return `<div class="tm-modal" data-testid="casino-tenm-tease"><div class="tm-card" role="dialog" aria-modal="true" aria-labelledby="tm-tease-h">
    <div class="tm-preview" aria-hidden="true"><img class="tm-preview-ch" src="${PENTHOUSE}" alt="">
      <div class="tm-preview-row">${ITEMS.map(it => `<i>${ITEM_SVG[it.key]}</i>`).join('')}</div></div>
    <p class="tm-kicker">A word from the management</p>
    <h2 id="tm-tease-h" class="tm-h">The $10 Million Club</h2>
    <p class="tm-body" data-testid="casino-tenm-tease-text">${esc(TEASE_TEXT)}</p>
    <p class="tm-sub">Diamonds, gold bars, supercar keys and the odd superyacht on the table. A crystal chandelier the size of your apartment. No max bet. Members only.</p>
    <div class="tm-lock" data-testid="casino-tenm-lock">Reach 10,000,000 to enter</div>
    <button type="button" class="tm-btn" data-testid="casino-tenm-tease-ok">How quaint. Noted.</button></div></div>`;
}

let teased = false;
export function showTenmTease(casino) {
  if (teased || document.querySelector('[data-testid="casino-tenm-tease"]') || document.querySelector('[data-testid="casino-tenm-enter"],[data-testid="casino-tenm-inside"]')) return;   // already past the door
  teased = true;
  injectOnce();
  const w = document.createElement('div');
  w.innerHTML = teaseHtml();
  const m = w.firstElementChild;
  document.body.appendChild(m);
  m.querySelector('button').addEventListener('click', () => {
    m.remove();
    casino?.say?.('A million is cute. Down the hall they bet superyachts. Keep going, peasant.');
  });
}

// The snooty welcome: the vault door, Picky's handshake, the table (pre-rendered
// clips in img/cine/v, played by vegas.js; the name on the card is laid over live).
export const SCENES = [
  { id: 'tenm-vault', ms: 3800, cam: 'push', cap: () => 'The vault opens for members only.' },
  { id: 'tenm-greet', ms: 5800, cam: 'push', bubble: c => TENM_GREETING(c.name) },
  { id: 'tenm-table', hold: true, ms: 4000, cam: 'push', cap: () => 'Your table, sir. The chips have been replaced with diamonds.',
    names: { name: { text: c => `MR. ${String(c.name || '').toUpperCase()}`, size: 9 } } },
];

const PLATE_URL = `url('${PENTHOUSE}')`;
const PLATE = `<i class="cz-plate" style="background-image:${PLATE_URL}" aria-hidden="true"></i>`;
const CINE = 'cz-cine-tenm';
const beenIn = () => { try { return localStorage.getItem(CINE) === '1'; } catch (e) { return false; } };

// The first time: the vault, Picky's welcome and the table. After that the vault door, quickly.
async function enterClub(casino, btn, v) {
  btn.disabled = true;
  const open = () => casino.rpc('casino_room', { p_room: 'tenm' });
  try {
    if (beenIn()) { await travel(casino.room(), 'tenm', open); return; }
    await open();
  } catch (e) {
    btn.disabled = false;
    const m = String(e?.message || e || '');
    casino.toast(/finish your hand/i.test(m) ? 'Finish your hand first. The Club does not wait, but it does judge.'
      : /10,000,000/.test(m) ? 'The $10 Million Club opens at 10,000,000. The doorman checked.' : 'The doorman is polishing a diamond. Try again.');
    return;
  }
  cinematic({
    key: CINE, scenes: SCENES, ctx: { name: v?.last_name || 'Moneybags' }, theme: 'tenm',
    onHold: (id, me) => {
      me.ui.innerHTML += `<div class="cv-picker" data-testid="casino-cine-picker">${[['blackjack', 'Blackjack'], ['slots', 'Slots'], ['poker/vp', 'Video poker'], ['poker/holdem', "Hold'em"], ['racing', 'Racing']]
        .map(([k, n]) => `<button type="button" class="cv-gold-btn" data-game="${k}">${n}</button>`).join('')}</div>`;
      me.ui.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => { me.finish(true); location.hash = b.dataset.game; land('main', 'tenm'); }));
    },
    onDone: () => land('main', 'tenm'),
  });
}

let wasIn = false;
let lit = false;   // the lights come up once, on the way in
let lastKey = '';
let lastBal = null;

// Called with every diamond view, after vegas.js.
export function tenmUpdate(d, casino, { settled = false } = {}) {
  if (!d || !d.vip) return;
  injectOnce();
  listen();
  const v = d.vip;
  const inside = d.room === 'tenm';
  document.body.classList.toggle('cz-tenm', inside);
  if (wasIn && !inside && settled) {
    casino.toast("The $10 Million Club has quietly revoked your membership. The doorman says it's nothing personal.");
    setTimeout(() => land('tenm', 'main'), 2600);
  }
  wasIn = inside;
  const bar = document.getElementById('cz-room');
  const total = Number(v.total || 0);
  const key = [d.room, v.tenm, !!v.lock, total >= 1000000, inside ? '' : Math.floor(total / 100000)].join('|');
  if (bar && key !== lastKey) {
    lastKey = key;
    document.getElementById('cz-tenm-door')?.remove();
    if (inside) {
      const name = v.name || 'Moneybags', first = !lit;
      lit = true;
      bar.innerHTML = `<div class="tm-pent${first && !reduced() ? ' is-dark' : ''}" data-testid="casino-tenm-inside"><div class="tm-pic"><img src="${PENTHOUSE}" width="1170" height="702" alt="The penthouse: a crystal chandelier, gold bars, champagne and the skyline">
          <b class="tm-name" data-testid="casino-tenm-plate" style="--fs:${Math.min(6.4, 41 / Math.max(4, name.length)).toFixed(2)}cqw">${esc(name)}</b></div>
        <div class="tm-foot"><div><h2 class="tm-h">The $10 Million Club</h2><small>No max bet. Smallest bet 100,000.<span class="tm-rule"></span></small></div>
        <button type="button" class="chh-out" data-testid="casino-tenm-leave">Main floor</button></div>
        <button type="button" class="tm-sit" data-testid="casino-tenm-sit">Sit at your table</button></div>`;
      bar.querySelector('.tm-sit').addEventListener('click', () => document.querySelector('[data-tab="blackjack"]')?.click());
      if (first && !reduced()) setTimeout(() => bar.querySelector('.tm-pent')?.classList.remove('is-dark'), 350);
      warm('tenm');
      const out = bar.querySelector('.chh-out');
      out.addEventListener('click', async () => {
        out.disabled = true;
        try { await travel('tenm', 'main', () => casino.rpc('casino_room', { p_room: 'main' })); }
        catch (e) { out.disabled = false; casino.toast('Finish your hand first.'); }
      });
    } else if (!v.lock && (total >= 1000000 || v.tenm)) {
      const w = document.createElement('div');
      w.id = 'cz-tenm-door';
      w.innerHTML = v.tenm
        ? `<div class="tm-door is-door" data-testid="casino-tenm-door">${PLATE}<div><h2 class="tm-h">The $10 Million Club</h2>
            <p class="tm-line">Real diamonds instead of chips. No max bet. Your name is engraved on the list.</p></div>
            <button type="button" class="tm-btn" data-testid="casino-tenm-enter">Go in</button></div>`
        : `<div class="tm-door is-door is-locked" data-testid="casino-tenm-locked">${PLATE}<div><h2 class="tm-h">The $10 Million Club</h2>
            <p class="tm-line">Reach 10,000,000 to enter. You are ${fmt(Math.max(0, TENM_AT - total))} short. The doorman is not holding his breath.</p></div></div>`;
      (document.getElementById('cz-vip-door') || bar).after(w);
      if (v.tenm) warm('tenm');
      w.querySelector('[data-testid="casino-tenm-enter"]')?.addEventListener('click', e => enterClub(casino, e.currentTarget, v));
    }
  }
  // The balance in Club terms.
  let terms = document.getElementById('cz-club-terms');
  if (inside) {
    if (!terms) {
      terms = document.createElement('div');
      terms.id = 'cz-club-terms';
      terms.className = 'tm-terms';
      terms.dataset.testid = 'casino-tenm-terms';
    }
    showTerms(terms, most => clubTerms(casino.balance(), most));
    ruleLine();
  } else terms?.remove();
}

// Gold bars and diamonds pour down on a win in the Club (wired on the first update).
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener('casino:balance', onBalance);
  document.addEventListener('casino:ranks', ruleLine);   // whether the ladder is on comes with casino_prizes()
}
function ruleLine() {
  const el = document.querySelector('.tm-rule');
  if (el) el.textContent = ranks()?.ladder ? ` The ${LADDER.tenm.rule.toLowerCase()} in here, so your odds are a touch worse.` : '';
}
function onBalance(e) {
  const n = Number(e.detail);
  const t = document.getElementById('cz-club-terms');
  if (t && document.body.classList.contains('cz-tenm')) showTerms(t, most => clubTerms(n, most));
  if (document.body.classList.contains('cz-tenm') && lastBal !== null && n > lastBal && !reduced()) pour();
  lastBal = n;
}

function pour() {
  injectOnce();
  for (let i = 0; i < 22; i++) {
    const p = document.createElement('i');
    p.className = 'tm-pour';
    p.innerHTML = ITEM_SVG[i % 3 ? 'bar' : 'diamond'];
    p.style.left = (Math.random() * 92) + 'vw';
    p.style.animationDelay = (Math.random() * 0.7).toFixed(2) + 's';
    p.style.setProperty('--r', (Math.random() * 720 - 360).toFixed(0) + 'deg');
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 3200);
  }
}

const CSS = `
.tm-modal{position:fixed;inset:0;z-index:395;display:grid;place-items:center;padding:1rem;background:rgba(0,0,0,.72)}
.tm-card{width:min(100%,27rem);max-height:calc(100vh - 2rem);overflow:auto;padding:1rem;border-radius:var(--cz-r,10px);text-align:center;color:var(--cz-ivory,#efe8d6);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));animation:tmPop .4s both}
.tm-preview{position:relative;margin:-1rem -1rem .75rem}
.tm-preview-ch{display:block;width:100%;height:auto}
.tm-preview-row{position:absolute;left:0;right:0;bottom:.4rem;display:flex;justify-content:center;gap:.35rem}
.tm-preview-row i{width:34px;height:34px;display:block}
.tm-kicker{margin:0;font:500 .68rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.tm-h{margin:.25rem 0 .5rem;font:600 clamp(1.2rem,5.4vw,1.5rem)/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.tm-body{margin:0 0 .5rem;font-size:1rem;line-height:1.45;color:var(--cz-ivory,#efe8d6)}
.tm-sub{margin:0 0 .75rem;font-size:.84rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.tm-lock{display:inline-block;margin:0 0 1rem;padding:.1rem .35rem;border-radius:4px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  color:var(--cz-brass-hi,#dfbd6e);font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.tm-btn{min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;white-space:nowrap;border:0;
  font:600 .82rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a)}
.tm-btn:active{background:var(--cz-brass-lo,#a8863a)}
.tm-btn:disabled{opacity:.6;cursor:wait}
.tm-door{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);margin:0 0 .75rem;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.tm-door .tm-h{margin:0;font-size:1.1rem}
.tm-door.is-locked{border-color:var(--cz-line,rgba(233,222,193,.14))}
.tm-line{display:block;margin:.25rem 0 0;color:var(--cz-ivory,#efe8d6);font-size:.84rem;line-height:1.35}
/* inside: the penthouse, and it's your desk */
.tm-pent{margin:0 0 .75rem;border-radius:var(--cz-r,10px);overflow:hidden;border:1px solid #d9b25a;background:#0b0a08}
.tm-pic{position:relative;container-type:inline-size;background:#05070b}
.tm-pic img{display:block;width:100%;height:auto;transition:filter 1.1s cubic-bezier(.2,.7,.3,1)}
.tm-name{position:absolute;left:36.56%;top:76%;width:27.43%;height:12.95%;display:grid;place-items:center;overflow:hidden;white-space:nowrap;color:#3a2806;text-shadow:0 1px 0 rgba(255,250,225,.75);
  font:600 var(--fs,6cqw)/1 'Oswald',sans-serif;letter-spacing:.03em;text-transform:uppercase;transition:opacity .5s .7s}
.tm-pent.is-dark img{filter:brightness(.06)}
.tm-pent.is-dark .tm-name{opacity:0}
.tm-foot{display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem;padding:.7rem .85rem .8rem}
.tm-foot .tm-h{margin:0;font-size:1.25rem;color:#f0cf7f}
.tm-foot small{display:block;margin:.25rem 0 0;color:var(--cz-ivory,#efe8d6);font-size:.84rem;line-height:1.35}
.tm-sit{display:block;width:calc(100% - 1.7rem);min-height:50px;margin:0 .85rem .85rem;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;background:linear-gradient(180deg,#f0cf7f,#c08f35);color:#17130a;font:600 1.05rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase}
.tm-sit:active{background:#b98a34}
.tm-terms{font:500 .7rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-muted,#a29d8e);text-align:right;max-width:15rem;font-variant-numeric:tabular-nums}
@media (max-width:480px){
  body:is(.cz-tenm,.cz-club100)[data-cz-tab] .cz-hero{height:80px;grid-template-rows:25px 12px 1fr;grid-template-areas:"picky title bal" "terms terms terms" "says says says"!important}
  body:is(.cz-tenm,.cz-club100)[data-cz-tab] .cz-tabs{top:80px}
  .cz-hero>.tm-terms{grid-area:terms;min-width:0;max-width:none;font-size:.65rem;line-height:9px;margin-top:-1px;letter-spacing:.02em;white-space:nowrap}
}
@media (max-width:480px) and (max-height:659px){
  body:is(.cz-tenm,.cz-club100)[data-cz-tab] .cz-hero{height:64px;grid-template-rows:26px 14px 1fr;row-gap:0!important}
  body:is(.cz-tenm,.cz-club100)[data-cz-tab] .cz-tabs{top:64px}
}
body.cz-tenm{background:radial-gradient(120% 60% at 50% 0%,#1a2230,#05070b 65%) fixed,#05070b}
body.cz-tenm::before{content:"";position:fixed;inset:0;z-index:0;pointer-events:none;background:linear-gradient(rgba(5,7,11,.62),rgba(5,7,11,.9) 55%),${PLATE_URL} 50% 0/auto 72vh no-repeat}   /* the same room behind every table */
body.cz-tenm .cz-wrap{position:relative;z-index:1}
body.cz-tenm .cz-hero{border-color:#b98a34}
/* every game sits in a gold frame; the tables are black with a gold rail */
body.cz-tenm .cz-panel{padding:.25rem;border-radius:14px;border:7px solid transparent;
  background:linear-gradient(#16130d,#0c0a07) padding-box,linear-gradient(135deg,#f6dd96,#a97a26 22%,#ecc873 40%,#8a611b 58%,#e9c36a 78%,#9c6f22) border-box;box-shadow:0 0 0 1px #4a350d,0 14px 30px rgba(0,0,0,.55)}
body.cz-tenm .cz-panel>*{border-radius:8px}
body.cz-tenm .cbj{--felt:#1b1a1f}
body.cz-tenm :is(.cbj-table,.crl-felt,.ccr-felt){background:radial-gradient(ellipse 58% 42% at 50% 0%,rgba(255,226,160,.26),rgba(255,226,160,0) 72%),radial-gradient(ellipse at 50% 30%,#34323b 0%,#1d1c22 48%,#0d0c10 100%)}
body.cz-tenm .cbj-table::after{border-bottom-color:#d9b25a;box-shadow:0 2px 0 #7a5a17,0 6px 10px rgba(0,0,0,.45)}
body.cz-tenm .cz-tab[aria-selected="true"]{border-bottom-color:#d9b25a}
@media (max-width:430px){body.cz-tenm .cz-panel{border-width:4px;padding:0!important}}
body.cz-tenm :is(.cbj-card,.che-card,.cpk-card){box-shadow:0 0 0 1.5px #d9b25a,0 4px 8px rgba(0,0,0,.5)}   /* gilt edges */
body.cz-tenm :is(.cbj-back,.che-card.back,.che-card .bk){background:radial-gradient(circle at 50% 50%,#f3d68a 0 9%,#0d0d10 10% 17%,#c79b3b 18% 20%,transparent 21%),repeating-linear-gradient(45deg,transparent 0 6px,rgba(217,178,90,.75) 6px 7px),repeating-linear-gradient(-45deg,transparent 0 6px,rgba(217,178,90,.75) 6px 7px),#0d0d10;border-color:#d9b25a}
body.cz-tenm .cbj-back::after{border-color:#d9b25a}
.tm-pour{position:fixed;top:-60px;width:38px;height:38px;z-index:300;pointer-events:none;animation:tmPour 2.4s cubic-bezier(.4,0,.8,.6) both}
.cv-cine.is-tenm{background:#05070b}
@keyframes tmPop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes tmPour{from{transform:translateY(0) rotate(0)}to{transform:translateY(112vh) rotate(var(--r))}}
@media (prefers-reduced-motion:reduce){.tm-card{animation:none}}
`;

function injectOnce() {
  if (document.getElementById('casino-tenm-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-tenm-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}
