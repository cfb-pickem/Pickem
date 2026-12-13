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

import { cinematic, pickyFig, guest, skyline, SKY } from './vegas.js';
import { plate, sprite, sparkles, twinkles, confetti, diamondDealer, nameCard } from './cineArt.js';
import { ITEMS, ITEM_SVG, clubTerms } from './tenmItems.js';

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
    return `<path class="tm-gem" style="animation-delay:${((i * 0.23) % 2.4).toFixed(2)}s" d="M${x.toFixed(1)} ${(y - 6).toFixed(1)} l4 5 l-4 10 l-4 -10 z" fill="url(#tmIce)"/>`;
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
    <div class="tm-lock" data-testid="casino-tenm-lock"><span aria-hidden="true">🔒</span> Reach 10,000,000 to enter</div>
    <button type="button" class="cv-gold-btn" data-testid="casino-tenm-tease-ok">How quaint. Noted.</button></div></div>`;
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

// The snooty welcome: the vault door, Picky's handshake, the table.
export const SCENES = [
  { id: 'tenm-vault', ms: 3800, cam: 'push', cap: () => 'The vault opens for members only.', svg: () => `${SKY}
    ${plate('tenm-vault')}
    <circle cx="180" cy="262" r="170" fill="url(#cvWarm)" opacity=".3" class="tm-glow"/>
    ${sparkles(24, -200, -100, 760, 520, 61)}
    <g class="tm-prize"><circle cx="180" cy="262" r="90" fill="url(#cvWarm)" opacity=".7"/>${sprite('diamond', 180, 312, 96)}${sparkles(12, 120, 200, 120, 120, 65)}</g>
    <g transform="translate(180 262)"><g class="tm-vault-door">${sprite('gold-vault-door', 0, 118, 236)}</g></g>
    <text x="180" y="62" text-anchor="middle" font-family="Georgia,serif" font-size="20" fill="url(#cvGold)" letter-spacing="4" style="filter:drop-shadow(0 2px 3px #000)">THE $10 MILLION CLUB</text>
    <text x="180" y="82" text-anchor="middle" font-family="'Oswald',sans-serif" font-size="8" fill="#fff7d6" letter-spacing="3" opacity=".8">NO CHIPS. NO MAX BET. NO PEASANTS.</text>` },
  { id: 'tenm-greet', ms: 5800, cam: 'push', bubble: c => TENM_GREETING(c.name), svg: () => `${penthouse()}
    ${diamondDealer(318, 430, 1.05)}
    ${guest(108, 334, { s: 1.4, arm: true, cls: 'cv-shaker' })}${pickyFig(190, 330, 1.1, { cls: 'cv-walkup' })}
    <g class="cv-shakeburst">${sparkles(30, 90, 260, 200, 140, 67)}${confetti(22, 150, 360, 70, 69, { delay: 2 })}</g>` },
  { id: 'tenm-table', hold: true, cam: 'push', cap: () => 'Your table, sir. The chips have been replaced with diamonds.', svg: c => `${penthouse()}
    ${diamondDealer(180, 360, 1.1)}
    <ellipse cx="180" cy="420" rx="168" ry="70" fill="#7a5c16" stroke="#e0f2fe" stroke-width="8"/>
    <ellipse cx="180" cy="420" rx="140" ry="52" fill="none" stroke="#fff7d6" stroke-width="1.5" opacity=".6"/>
    ${sprite('gold', 86, 432, 34)}${sprite('diamond', 270, 430, 30)}${sprite('diamond', 296, 446, 20)}
    ${[[134, 410, 'diamond'], [172, 404, 'bar'], [212, 410, 'watch'], [150, 440, 'key'], [206, 444, 'yacht']].map(([x, y, k]) =>
      `<svg x="${x - 18}" y="${y - 18}" width="36" height="36" viewBox="0 0 40 40">${ITEM_SVG[k].replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`).join('')}
    ${sparkles(20, 20, 360, 320, 110, 71)}
    ${nameCard(180, 486, 'ENGRAVED', `MR. ${String(c.name || '').toUpperCase()}`, { w: 118 })}` },
];

function penthouse() {
  return `${SKY}${plate('penthouse')}
    ${twinkles(30, -200, -100, 760, 300, { seed: 63, color: '#e0f2fe' })}
    <svg x="14" y="250" width="56" height="112" viewBox="0 0 60 120">${TOWER.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>
    <svg x="290" y="250" width="56" height="112" viewBox="0 0 60 120">${TOWER.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`;
}

function enterClub(casino, btn, v) {
  btn.disabled = true;
  casino.rpc('casino_room', { p_room: 'tenm' }).then(() => {
    cinematic({
      key: 'cz-cine-tenm', scenes: SCENES, ctx: { name: v?.last_name || 'Moneybags' }, theme: 'tenm',
      onHold: (id, me) => {
        me.ui.innerHTML += `<div class="cv-picker" data-testid="casino-cine-picker">${[['blackjack', 'Blackjack'], ['slots', 'Slots'], ['vp', 'Video poker'], ['holdem', "Hold'em"], ['racing', 'Racing']]
          .map(([k, n]) => `<button type="button" class="cv-gold-btn" data-game="${k}">${n}</button>`).join('')}</div>`;
        me.ui.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => { me.finish(true); location.hash = b.dataset.game; location.reload(); }));
      },
      onDone: () => location.reload(),
    });
  }).catch(e => {
    btn.disabled = false;
    const m = String(e?.message || e || '');
    casino.toast(/finish your hand/i.test(m) ? 'Finish your hand first. The Club does not wait, but it does judge.'
      : /10,000,000/.test(m) ? 'The $10 Million Club opens at 10,000,000. The doorman checked.' : 'The doorman is polishing a diamond. Try again.');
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
    setTimeout(() => location.reload(), 2600);
  }
  wasIn = inside;
  const bar = document.getElementById('cz-room');
  const total = Number(v.total || 0);
  const key = [d.room, v.tenm, total >= 1000000, inside ? '' : Math.floor(total / 100000)].join('|');
  if (bar && key !== lastKey) {
    lastKey = key;
    document.getElementById('cz-tenm-door')?.remove();
    if (inside) {
      bar.innerHTML = `<div class="tm-inside" data-testid="casino-tenm-inside"><i class="tm-dealer" aria-hidden="true">${DEALER}</i>
        <div><h2 class="tm-h">The $10 Million Club</h2><small>No max bet. Smallest bet: one diamond (100,000). The dealer has seen richer.</small></div>
        <button type="button" class="chh-out" data-testid="casino-tenm-leave">Main floor</button></div>`;
      const out = bar.querySelector('button');
      out.addEventListener('click', async () => {
        out.disabled = true;
        try { await casino.rpc('casino_room', { p_room: 'main' }); location.reload(); }
        catch (e) { out.disabled = false; casino.toast('Finish your hand first.'); }
      });
    } else if (total >= 1000000 || v.tenm) {
      const w = document.createElement('div');
      w.id = 'cz-tenm-door';
      w.innerHTML = v.tenm
        ? `<div class="tm-door" data-testid="casino-tenm-door"><div><h2 class="tm-h">The $10 Million Club</h2>
            <p class="tm-line">Real diamonds instead of chips. No max bet. Your name is engraved on the list.</p></div>
            <button type="button" class="cv-gold-btn" data-testid="casino-tenm-enter">Enter the Club</button></div>`
        : `<div class="tm-door is-locked" data-testid="casino-tenm-locked"><div><h2 class="tm-h"><span aria-hidden="true">🔒</span> The $10 Million Club</h2>
            <p class="tm-line">Reach 10,000,000 to enter. You are ${fmt(Math.max(0, TENM_AT - total))} short. The doorman is not holding his breath.</p></div></div>`;
      (document.getElementById('cz-vip-door') || bar).after(w);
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
      document.getElementById('cz-balance')?.after(terms);
    }
    terms.textContent = clubTerms(casino.balance());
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
  if (t) t.textContent = clubTerms(n);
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
.tm-modal{position:fixed;inset:0;z-index:395;display:grid;place-items:center;padding:1rem;background:rgba(2,4,8,.82);backdrop-filter:blur(4px)}
.tm-card{width:min(100%,27rem);max-height:calc(100vh - 2rem);overflow:auto;padding:1.2rem 1.2rem 1.1rem;border-radius:1rem;text-align:center;color:#eef6ff;
  background:radial-gradient(120% 80% at 50% 0%,#1d2633,#06080c 70%);border:2px solid transparent;
  background-clip:padding-box;box-shadow:0 0 0 2px #cfefff,0 0 30px rgba(143,211,255,.35),0 20px 60px rgba(0,0,0,.7);animation:tmPop .5s both}
.tm-preview{position:relative;height:120px;margin-bottom:.4rem}
.tm-preview-ch{position:absolute;left:50%;top:-6px;width:170px;height:106px;transform:translateX(-50%);filter:drop-shadow(0 0 12px rgba(207,239,255,.7))}
.tm-preview-row{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:center;gap:.35rem;filter:blur(.6px) grayscale(.2)}
.tm-preview-row i{width:34px;height:34px;display:block}
.tm-kicker{margin:0;font:600 .68rem 'Oswald',sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#9fd8ff}
.tm-h{margin:.15rem 0 .5rem;font:700 clamp(1.25rem,5.6vw,1.7rem)/1.1 Georgia,'Times New Roman',serif;font-variant:small-caps;letter-spacing:.08em;
  background:linear-gradient(180deg,#ffffff,#cfefff 40%,#8fd3ff 55%,#ffffff 80%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 1px 0 rgba(0,0,0,.9)) drop-shadow(0 0 10px rgba(143,211,255,.45))}
.tm-body{margin:0 0 .5rem;font:600 1.02rem/1.45 Georgia,serif;color:#fff}
.tm-sub{margin:0 0 .8rem;font-size:.84rem;line-height:1.4;color:#cbd5e1}
.tm-lock{display:inline-block;margin:0 0 .9rem;padding:.45rem .8rem;border-radius:999px;border:1px solid #cfefff;color:#cfefff;
  font:700 .78rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;background:rgba(143,211,255,.08)}
.tm-door,.tm-inside{display:flex;align-items:center;justify-content:space-between;gap:.6rem;padding:.65rem .85rem;border-radius:.9rem;margin:0 0 .75rem;
  background:linear-gradient(160deg,#111827,#05070b 60%,#1a1608);border:1px solid #cfefff;box-shadow:inset 0 0 0 3px #05070b,inset 0 0 0 4px rgba(207,239,255,.45),0 0 22px rgba(143,211,255,.2)}
.tm-door .tm-h,.tm-inside .tm-h{margin:0;font-size:clamp(1.05rem,4.8vw,1.4rem)}
.tm-door.is-locked{opacity:.92}
.tm-line,.tm-inside small{display:block;margin:.2rem 0 0;color:#dbeafe;font:600 .74rem/1.35 'Oswald',sans-serif;letter-spacing:.06em}
.tm-dealer{flex:0 0 40px;height:60px;display:block}
.tm-terms{font:600 .7rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;color:#cfefff;text-align:right;max-width:15rem}
body.cz-tenm{background:radial-gradient(120% 60% at 50% 0%,#1a2230,#05070b 65%) fixed}
body.cz-tenm .cz-wrap{position:relative;z-index:1;padding-top:clamp(64px,18vw,110px)}
body.cz-tenm .cz-panel{border-radius:1.2rem;padding:.6rem;border:4px solid transparent;
  background:radial-gradient(ellipse at 50% 20%,#7a5c16,#4a370c 60%,#2a1f07) padding-box,
    linear-gradient(135deg,#ffffff,#bfe6ff 25%,#ffffff 45%,#8fd3ff 70%,#ffffff) border-box;
  box-shadow:0 0 26px rgba(143,211,255,.35),inset 0 0 40px rgba(0,0,0,.45)}
body.cz-tenm .cz-tab[aria-selected="true"]{background:linear-gradient(180deg,#ffffff,#cfefff 50%,#8fd3ff);color:#05070b}
body.cz-tenm .cbj{--felt:#5c4510}
.tm-chandelier{position:absolute;top:-.6rem;left:50%;width:clamp(150px,44vw,240px);aspect-ratio:240/150;transform:translateX(-50%);pointer-events:none;
  filter:drop-shadow(0 0 16px rgba(207,239,255,.75))}
.tm-tower{position:fixed;bottom:2vh;width:clamp(34px,9vw,90px);aspect-ratio:1/2;z-index:2;pointer-events:none;filter:drop-shadow(0 0 8px rgba(255,236,170,.5))}
.tm-tower.l{left:4px}.tm-tower.r{right:4px}
.tm-sky{position:fixed;inset:auto 0 0 0;height:18vh;opacity:.35;pointer-events:none;z-index:0}
.tm-sky svg{width:100%;height:100%;display:block}
.tm-gem{animation:tmTwinkle 2.4s ease-in-out infinite}
.tm-bubbles circle{animation:tmBubble 2s ease-in infinite}
.tm-pour{position:fixed;top:-60px;width:38px;height:38px;z-index:300;pointer-events:none;animation:tmPour 2.4s cubic-bezier(.4,0,.8,.6) both}
.tm-vault-door{transform-box:fill-box;transform-origin:center;animation:tmVault 3.8s ease-in-out both}
.tm-glow{animation:tmGlow 2.6s ease-in-out infinite alternate}
.tm-prize{opacity:0;animation:cvIn .5s 2.4s both}
.cv-cine.is-still .tm-prize{opacity:0}
.cv-cine.is-tenm{background:#05070b}
@keyframes tmPop{from{opacity:0;transform:scale(.9) translateY(10px)}to{opacity:1;transform:none}}
@keyframes tmTwinkle{0%,100%{opacity:.6}45%{opacity:1;filter:drop-shadow(0 0 5px #fff)}}
@keyframes tmBubble{from{transform:translateY(0);opacity:.9}to{transform:translateY(-90px);opacity:0}}
@keyframes tmPour{from{transform:translateY(0) rotate(0)}to{transform:translateY(112vh) rotate(var(--r))}}
@keyframes tmVault{0%{transform:rotate(0)}45%{transform:rotate(200deg)}58%{transform:rotate(180deg)}100%{transform:translateX(-150px) scaleX(.12) rotate(180deg);opacity:.85}}
@keyframes tmGlow{from{opacity:.12}to{opacity:.3}}
@media (prefers-reduced-motion:reduce){.tm-gem,.tm-bubbles circle,.tm-glow,.tm-card{animation:none}}
`;

function injectOnce() {
  if (document.getElementById('casino-tenm-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-tenm-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}
