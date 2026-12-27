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

import { cinematic, skyline } from './vegas.js';
import { ITEMS, ITEM_SVG, clubTerms } from './tenmItems.js';
import { showTerms } from './clubs.js';
import { travel, land, warm } from './travel.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const TENM_AT = 10000000;
export const TEASE_TEXT = 'Congratulations... but our $10 Million Club plays with real diamonds instead of chips.';
export const TENM_GREETING = name => `Welcome to the $10 Million Club, Mr. ${name}. Please don't touch anything. It all costs more than your house.`;

const CHANDELIER = `<svg viewBox="0 0 240 150" width="100%" height="100%" aria-hidden="true">
  <defs><linearGradient id="tmIce" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#cfefff"/><stop offset="1" stop-color="#8fd3ff"/></linearGradient></defs>
  <line x1="120" y1="0" x2="120" y2="24" stroke="#e5e7eb" stroke-width="2"/>
  ${[0, 1, 2, 3].map(r => `<ellipse cx="120" cy="${34 + r * 20}" rx="${40 + r * 22}" ry="${6 + r * 2}" fill="none" stroke="#f1f5f9" stroke-width="1.4" opacity=".8"/>`).join('')}
  ${Array.from({ length: 26 }, (_, i) => {
    const r = i % 4, a = (i * 137) % 360, rx = 40 + r * 22;
    const x = 120 + Math.cos(a * Math.PI / 180) * rx, y = 34 + r * 20 + Math.sin(a * Math.PI / 180) * (6 + r * 2) + 8;
    return `<path d="M${x.toFixed(1)} ${(y - 6).toFixed(1)} l4 5 l-4 10 l-4 -10 z" fill="url(#tmIce)"/>`;
  }).join('')}
  <path d="M106 112 l14 -14 l14 14 l-14 24 z" fill="url(#tmIce)" stroke="#fff" stroke-width="1"/></svg>`;

const TOWER = `<svg viewBox="0 0 60 120" width="100%" height="100%" aria-hidden="true">
  ${[0, 1, 2, 3].map(r => Array.from({ length: 4 - r }, (_, k) => {
    const x = 6 + r * 6.5 + k * 13, y = 98 - r * 24;
    return `<path d="M${x} ${y} l12 0 l-4 10 l-4 0 z M${x + 6} ${y + 10} l0 10 M${x + 2} ${y + 20} l8 0" fill="rgba(255,236,170,.55)" stroke="#fff7d6" stroke-width="1"/>`;
  }).join('')).join('')}
  <g class="tm-bubbles">${[12, 24, 36, 48].map((x, i) => `<circle style="animation-delay:${i * 0.4}s" cx="${x}" cy="100" r="1.4" fill="#fff"/>`).join('')}</g></svg>`;

const DEALER = `<svg viewBox="0 0 40 60" width="100%" height="100%" aria-hidden="true">
  <rect x="8" y="22" width="24" height="34" rx="7" fill="#0b0b0f"/><path d="M16 22 L20 38 L24 22 Z" fill="#fff"/><path d="M16 25 L20 28 L24 25 L20 22 Z" fill="#111"/>
  <circle cx="20" cy="12" r="9" fill="#e8b98a"/><path d="M11 10 Q20 0 29 10" fill="#1f2937"/><path d="M16 15 Q20 17 24 15" stroke="#3b2412" stroke-width="1.2" fill="none"/></svg>`;

function teaseHtml() {
  return `<div class="tm-modal" data-testid="casino-tenm-tease"><div class="tm-card" role="dialog" aria-modal="true" aria-labelledby="tm-tease-h">
    <div class="tm-preview" aria-hidden="true"><div class="tm-preview-ch">${CHANDELIER}</div>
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
  if (teased || document.querySelector('[data-testid="casino-tenm-tease"]')) return;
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

const PLATE_URL = `url('${new URL('../../img/cine/penthouse.webp', import.meta.url).href}')`;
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
  decorate(inside);
  if (wasIn && !inside && settled) {
    casino.toast("The $10 Million Club has quietly revoked your membership. The doorman says it's nothing personal.");
    setTimeout(() => land('tenm', 'main'), 2600);
  }
  wasIn = inside;
  const bar = document.getElementById('cz-room');
  const total = Number(v.total || 0);
  const key = [d.room, v.tenm, total >= 1000000, inside ? '' : Math.floor(total / 100000)].join('|');
  if (bar && key !== lastKey) {
    lastKey = key;
    document.getElementById('cz-tenm-door')?.remove();
    if (inside) {
      bar.innerHTML = `<div class="tm-inside is-inside" style="--plate:${PLATE_URL}" data-testid="casino-tenm-inside"><i class="tm-dealer" aria-hidden="true">${DEALER}</i>
        <div><h2 class="tm-h">The $10 Million Club</h2><small>No max bet. Smallest bet: one diamond (100,000). The dealer has seen richer.</small></div>
        <button type="button" class="chh-out" data-testid="casino-tenm-leave">Main floor</button></div>`;
      warm('tenm');
      const out = bar.querySelector('button');
      out.addEventListener('click', async () => {
        out.disabled = true;
        try { await travel('tenm', 'main', () => casino.rpc('casino_room', { p_room: 'main' })); }
        catch (e) { out.disabled = false; casino.toast('Finish your hand first.'); }
      });
    } else if (total >= 1000000 || v.tenm) {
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
  } else terms?.remove();
}

// Gold bars and diamonds pour down on a win in the Club (wired on the first update).
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener('casino:balance', onBalance);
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

let decorated = null;
function decorate(on) {
  if (decorated === on) return;
  decorated = on;
  document.querySelectorAll('.tm-deco').forEach(x => x.remove());
  if (!on) return;
  const wrap = document.querySelector('.cz-wrap');
  const ch = document.createElement('div');
  ch.className = 'tm-deco tm-chandelier';
  ch.setAttribute('aria-hidden', 'true');
  ch.innerHTML = CHANDELIER;
  wrap?.prepend(ch);
  for (const side of ['l', 'r']) {
    const t = document.createElement('div');
    t.className = 'tm-deco tm-tower ' + side;
    t.setAttribute('aria-hidden', 'true');
    t.innerHTML = TOWER;
    document.body.appendChild(t);
  }
  const sky = document.createElement('div');
  sky.className = 'tm-deco tm-sky';
  sky.setAttribute('aria-hidden', 'true');
  sky.innerHTML = `<svg viewBox="0 0 360 200" preserveAspectRatio="none">${skyline(200)}</svg>`;
  document.body.appendChild(sky);
}

const CSS = `
.tm-modal{position:fixed;inset:0;z-index:395;display:grid;place-items:center;padding:1rem;background:rgba(0,0,0,.72)}
.tm-card{width:min(100%,27rem);max-height:calc(100vh - 2rem);overflow:auto;padding:1rem;border-radius:var(--cz-r,10px);text-align:center;color:var(--cz-ivory,#efe8d6);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));animation:tmPop .4s both}
.tm-preview{position:relative;height:120px;margin-bottom:.5rem}
.tm-preview-ch{position:absolute;left:50%;top:-6px;width:170px;height:106px;transform:translateX(-50%)}
.tm-preview-row{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:center;gap:.35rem}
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
.tm-door,.tm-inside{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);margin:0 0 .75rem;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.tm-door .tm-h,.tm-inside .tm-h{margin:0;font-size:1.1rem}
.tm-door.is-locked{border-color:var(--cz-line,rgba(233,222,193,.14))}
.tm-line,.tm-inside small{display:block;margin:.25rem 0 0;color:var(--cz-ivory,#efe8d6);font-size:.84rem;line-height:1.35}
.tm-inside small{color:var(--cz-muted,#a29d8e);font-size:.8rem}
.tm-dealer{flex:0 0 40px;height:60px;display:block}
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
body.cz-tenm .cz-wrap{position:relative;z-index:1;padding-top:calc(clamp(150px,44vw,240px)*.52)}   /* the whole chandelier, down to its last crystal */
body.cz-tenm .cz-panel{border-radius:var(--cz-r,10px);padding:.5rem;
  background:radial-gradient(ellipse at 50% 20%,#7a5c16,#4a370c 60%,#2a1f07);border:2px solid rgba(207,239,255,.7);
  box-shadow:inset 0 0 40px rgba(0,0,0,.45)}   /* gold-leaf felt with a crystal rim (the table, not chrome) */
body.cz-tenm .cbj{--felt:#5c4510}
.tm-chandelier{position:absolute;top:-.6rem;left:50%;width:clamp(150px,44vw,240px);aspect-ratio:240/150;transform:translateX(-50%);pointer-events:none;
  filter:drop-shadow(0 0 14px rgba(207,239,255,.55))}   /* the chandelier's own light (art) */
.tm-tower{position:fixed;bottom:2vh;width:clamp(34px,9vw,90px);aspect-ratio:1/2;z-index:2;pointer-events:none}
.tm-tower.l{left:4px}.tm-tower.r{right:4px}
.tm-sky{position:fixed;inset:auto 0 0 0;height:18vh;opacity:.35;pointer-events:none;z-index:0}
.tm-sky svg{width:100%;height:100%;display:block}
.tm-bubbles circle{animation:tmBubble 2s ease-in infinite}
.tm-pour{position:fixed;top:-60px;width:38px;height:38px;z-index:300;pointer-events:none;animation:tmPour 2.4s cubic-bezier(.4,0,.8,.6) both}
.cv-cine.is-tenm{background:#05070b}
@keyframes tmPop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes tmBubble{from{transform:translateY(0);opacity:.9}to{transform:translateY(-90px);opacity:0}}
@keyframes tmPour{from{transform:translateY(0) rotate(0)}to{transform:translateY(112vh) rotate(var(--r))}}
@media (prefers-reduced-motion:reduce){.tm-bubbles circle,.tm-card{animation:none}}
`;

function injectOnce() {
  if (document.getElementById('casino-tenm-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-tenm-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}
