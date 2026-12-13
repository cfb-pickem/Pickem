// js/casino/bowls.js: Bowl Night. While bowl games are live the casino dresses up.
//
// The server decides everything (casino_bowls / casino_bowl_enter, migration
// 20261213073000): which bowls are live (Bowl Mania's bowl list + the site's live score
// feed), which one is featured (closest score, then the later kickoff), which room the
// player is in (their pick while it's live, else the featured one = "Main floor"), and
// every bonus (a ledger trigger after a win; small, capped, logged). This file only:
//   * shows the Bowl Night strip: one chip per live bowl with its score, plus "Main
//     floor" when two or more are on; tapping a chip picks that room
//   * reskins the casino to the room's bowl (js/bowlmania/themes.js colors, Picky in that
//     bowl's costume from js/bowlmania/art.js, felt tint + the bowl's item on the felt,
//     Picky on the classic reels in costume, a slow drift of the bowl's item)
//   * plays the bowl's gag when one of the player's bonuses lands
// Nothing shows when no bowl is live. prefers-reduced-motion: no drift, no rain.

import { fmt } from './ui.js';
import { themeFor } from '../bowlmania/themes.js';
import { pickyCostume, ITEMS } from '../bowlmania/art.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.czb-night{margin:0 0 .6rem;padding:.4rem .5rem .45rem;border-radius:.8rem;border:1px solid rgba(255,255,255,.18);
  background:linear-gradient(90deg,var(--bowl-a,#1b2a4a),var(--bowl-b,#0d1526));color:var(--bowl-ink,#fff)}
.czb-night[hidden]{display:none}
.czb-top{display:flex;align-items:center;gap:.45rem;min-width:0}
.czb-tag{flex:0 0 auto;font:700 .78rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czb-rooms{display:flex;gap:.35rem;overflow-x:auto;scrollbar-width:none;min-width:0;flex:1 1 auto;-webkit-overflow-scrolling:touch}
.czb-rooms::-webkit-scrollbar{display:none}
.czb-room{flex:0 0 auto;display:flex;align-items:center;gap:.3rem;min-height:32px;padding:.15rem .55rem;border-radius:999px;cursor:pointer;
  border:1px solid rgba(255,255,255,.35);background:rgba(0,0,0,.28);color:inherit;font:600 .74rem/1.1 'Oswald',sans-serif;white-space:nowrap;
  touch-action:manipulation}
.czb-room[aria-pressed="true"]{background:rgba(255,255,255,.92);color:#111;border-color:#fff}
.czb-room .czb-sc{font-family:'Teko','Oswald',sans-serif;font-size:.95rem;letter-spacing:.02em}
.czb-room .czb-q{font-size:.62rem;opacity:.75}
.czb-bonus{margin-top:.3rem;font-size:.74rem;line-height:1.25;opacity:.95;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.czb-bonus b{font-family:'Oswald',sans-serif;letter-spacing:.03em}
#cz-casino.cz-bowl .cz-hero{background:linear-gradient(135deg,color-mix(in srgb,var(--bowl-a) 70%,#000),color-mix(in srgb,var(--bowl-b) 70%,#000));position:relative;overflow:hidden}
#cz-casino.cz-bowl .cz-title{color:var(--bowl-ink,#fff)}
#cz-casino.cz-bowl .cz-picky{width:62px}
#cz-casino.cz-bowl .cbj,#cz-casino.cz-bowl .ccr-felt,#cz-casino.cz-bowl .crl-felt{
  background:var(--bowl-mark) center/46px 46px repeat,radial-gradient(ellipse at 50% 20%,color-mix(in srgb,var(--bowl-a) 55%,#0b5d3b) 0%,color-mix(in srgb,var(--bowl-b) 45%,#04220f) 100%)}
.czb-drift{position:absolute;inset:0;pointer-events:none;z-index:0;overflow:hidden}
.czb-drift i{position:absolute;top:-30px;width:18px;height:18px;opacity:.55;animation:czb-fall linear infinite}
.czb-drift i svg,.czb-rain i svg{width:100%;height:100%}
#cz-casino.cz-bowl .cz-hero>*{position:relative;z-index:1}
@keyframes czb-fall{0%{transform:translateY(0) rotate(0)}100%{transform:translateY(160px) rotate(220deg)}}
.czb-rain{position:fixed;inset:0;pointer-events:none;z-index:70;overflow:hidden}
.czb-rain i{position:absolute;top:-40px;width:28px;height:28px;animation:czb-drop 1.6s ease-in forwards}
@keyframes czb-drop{0%{transform:translateY(0) rotate(0)}100%{transform:translateY(110vh) rotate(300deg)}}
.czb-pop{position:fixed;left:50%;top:22%;z-index:71;transform:translateX(-50%);min-width:14rem;max-width:calc(100vw - 2rem);text-align:center;
  padding:.7rem 1rem;border-radius:1rem;border:2px solid #fff;background:linear-gradient(135deg,var(--bowl-a,#1b2a4a),var(--bowl-b,#0d1526));
  color:var(--bowl-ink,#fff);box-shadow:0 10px 30px rgba(0,0,0,.55);animation:czb-in .35s cubic-bezier(.2,1.6,.4,1)}
.czb-pop h3{margin:0;font:700 1.35rem/1.05 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase}
.czb-pop p{margin:.2rem 0 0;font-size:.85rem}
.czb-pop .czb-amt{font:700 1.8rem/1 'Teko','Oswald',sans-serif;color:#4ade80;text-shadow:0 2px 0 #0008}
.czb-pop .czb-pk{width:84px;height:56px;margin:0 auto .2rem}
.czb-pop.is-dunk .czb-pk{animation:czb-dunk .9s ease-in-out}
@keyframes czb-in{0%{transform:translateX(-50%) scale(.6);opacity:0}100%{transform:translateX(-50%) scale(1);opacity:1}}
@keyframes czb-dunk{0%{transform:translateY(-12px)}45%{transform:translateY(18px)}60%{transform:translateY(14px)}100%{transform:translateY(0)}}
.csl-s-picky.czb-costumed svg{max-width:104px}
@media (prefers-reduced-motion:reduce){.czb-drift{display:none}.czb-rain{display:none}.czb-pop,.czb-pop.is-dunk .czb-pk{animation:none}}
`;

let api = null;
let data = null;           // last casino_bowls answer
let strip = null;
let lastSeen = null;       // newest bonus id already shown (null until the first answer)
let busy = false;
let skin = null;           // game_id the page is dressed for
let pickyHome = null;      // the header Picky's own art, to put back

function addCss() {
  if (document.getElementById('czb-css')) return;
  const s = document.createElement('style');
  s.id = 'czb-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const themeOf = g => themeFor(g.bowl, { cfp: g.kind === 'cfp' });
const itemSvg = th => (ITEMS[th.gag?.item] || ITEMS.confetti)(th.gag?.color);
const svgUrl = svg => `url("data:image/svg+xml,${encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" opacity="0.13" '))}")`;
const quarter = g => (g.period ? (g.period > 4 ? 'OT' : `Q${g.period}`) : '') + (g.clock ? ` ${g.clock}` : '');

function ensureStrip() {
  if (strip) return strip;
  strip = document.createElement('div');
  strip.className = 'czb-night';
  strip.dataset.testid = 'casino-bowl-night';
  strip.hidden = true;
  strip.innerHTML = `<div class="czb-top"><span class="czb-tag">🏈 Bowl Night</span>
    <div class="czb-rooms" role="group" aria-label="Live bowl rooms"></div></div>
    <div class="czb-bonus" data-testid="casino-bowl-bonus" aria-live="polite"></div>`;
  const after = document.getElementById('cz-lord') || document.querySelector('.cz-hero');
  if (after) after.insertAdjacentElement('afterend', strip);
  strip.addEventListener('click', e => {
    const b = e.target.closest('[data-room]');
    if (b) enter(b.dataset.room === 'main' ? null : Number(b.dataset.room));
  });
  return strip;
}

function chip(g, pressed) {
  const th = themeOf(g);
  return `<button type="button" class="czb-room" data-room="${g.game_id}" data-testid="casino-bowl-room" data-bowl="${esc(th.key)}"
    aria-pressed="${pressed}" aria-label="${esc(th.short)}: ${esc(g.away)} ${g.away_pts}, ${esc(g.home)} ${g.home_pts}">
    <span>${esc(th.short.replace(/ Bowl$/, ''))}</span><span class="czb-sc">${g.away_pts}-${g.home_pts}</span><span class="czb-q">${esc(quarter(g))}</span></button>`;
}

function paint() {
  const el = ensureStrip();
  const live = data?.live || [];
  if (!live.length) { el.hidden = true; dress(null); return; }
  const picked = data.room != null && live.some(g => g.game_id === data.room) ? data.room : null;
  const cur = live.find(g => g.game_id === data.current) || live[0];
  const chips = [];
  if (live.length > 1) {
    const feat = live.find(g => g.featured) || live[0];
    chips.push(`<button type="button" class="czb-room" data-room="main" data-testid="casino-bowl-main" aria-pressed="${picked == null}">
      Main floor<span class="czb-q">${esc(themeOf(feat).short.replace(/ Bowl$/, ''))}</span></button>`);
  }
  live.forEach(g => chips.push(chip(g, live.length === 1 || picked === g.game_id)));
  el.querySelector('.czb-rooms').innerHTML = chips.join('');
  const th = themeOf(cur);
  const b = cur.bonus || {};
  el.querySelector('.czb-bonus').innerHTML = `<b>${esc(b.name)}</b>: ${esc(b.line)}`
    + ` <span data-testid="casino-bowl-mine">${fmt(cur.mine || 0)} / ${fmt(cur.player_cap || 0)} this bowl</span>`;
  el.dataset.current = String(cur.game_id);
  el.dataset.count = String(live.length);
  el.hidden = false;
  dress(cur, th);
}

// Dress the page for the room's bowl (or undress it).
function dress(g, th) {
  const root = document.getElementById('cz-casino');
  if (!root) return;
  const id = g ? g.game_id : null;
  if (id === skin) return;
  skin = id;
  const head = document.getElementById('cz-picky-head');
  root.querySelector('.czb-drift')?.remove();
  if (!g) {
    root.classList.remove('cz-bowl');
    delete root.dataset.bowl;
    ['--bowl-a', '--bowl-b', '--bowl-ink', '--bowl-mark'].forEach(v => root.style.removeProperty(v));
    if (head && pickyHome != null) { head.innerHTML = pickyHome; pickyHome = null; }
    reels(null);
    if (strip) ['--bowl-a', '--bowl-b', '--bowl-ink'].forEach(v => strip.style.removeProperty(v));
    return;
  }
  root.classList.add('cz-bowl');
  root.dataset.bowl = th.key;
  const [a, b] = th.bg || ['#1b2a4a', '#0d1526'];
  for (const el of [root, strip]) {
    el.style.setProperty('--bowl-a', a);
    el.style.setProperty('--bowl-b', b);
    el.style.setProperty('--bowl-ink', th.ink || '#fff');
  }
  root.style.setProperty('--bowl-mark', svgUrl(itemSvg(th)));
  if (head) {
    if (pickyHome == null) pickyHome = head.innerHTML;
    head.innerHTML = pickyCostume(th.costume, { title: `Picky dressed for the ${th.short}` });
  }
  reels(th);
  const hero = root.querySelector('.cz-hero');
  if (hero && !reduced()) {
    const d = document.createElement('div');
    d.className = 'czb-drift';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = Array.from({ length: 6 }, (_, i) =>
      `<i style="left:${8 + i * 16}%;animation-duration:${7 + (i % 3) * 2.5}s;animation-delay:-${i * 1.7}s">${itemSvg(th)}</i>`).join('');
    hero.prepend(d);
  }
}

// Picky on the classic reels wears the costume too (art only: the symbol is still Picky).
let reelObs = null;
function reels(th) {
  reelObs?.disconnect();
  reelObs = null;
  const swap = root => root.querySelectorAll('.csl-s-picky:not(.czb-costumed)').forEach(s => {
    s.dataset.czbHome = s.innerHTML;
    s.innerHTML = pickyCostume(th.costume, { title: 'Picky' });
    s.classList.add('czb-costumed');
  });
  const panel = document.querySelector('[data-panel="slots"]');
  if (!panel) return;
  if (!th) {
    panel.querySelectorAll('.csl-s-picky.czb-costumed').forEach(s => {
      s.innerHTML = s.dataset.czbHome || s.innerHTML;
      s.classList.remove('czb-costumed');
    });
    return;
  }
  swap(panel);
  reelObs = new MutationObserver(() => swap(panel));
  reelObs.observe(panel, { childList: true, subtree: true });
}

function bonusPop(r, g) {
  const th = g ? themeOf(g) : themeFor(null);
  const kind = th.gag?.kind || 'rain';
  const hit0 = g?.bonus?.hit || '';
  // a phone: one thin banner line, no pop-up or rain over the game (Charlie, 2026-12-13)
  if (matchMedia('(max-width: 600px)').matches && api.notify) {
    api.notify({ icon: '🏈', text: r.name || 'Bowl bonus', amount: r.amount, detail: hit0, testid: 'casino-bowl-pop' });
    api.say(`${r.name}! ${hit0} Enjoy it. The house wants it back.`);
    return;
  }
  document.querySelector('.czb-pop')?.remove();
  const pop = document.createElement('div');
  pop.className = `czb-pop${kind === 'dunk' ? ' is-dunk' : ''}`;
  pop.dataset.testid = 'casino-bowl-pop';
  pop.setAttribute('role', 'status');
  const hit = g?.bonus?.hit || '';
  pop.innerHTML = `<div class="czb-pk" aria-hidden="true">${pickyCostume(th.costume)}</div>
    <h3>${esc(r.name || 'Bowl bonus')}!</h3><div class="czb-amt">+${fmt(r.amount)}</div><p>${esc(hit)}</p>`;
  for (const v of ['--bowl-a', '--bowl-b', '--bowl-ink']) pop.style.setProperty(v, v === '--bowl-ink' ? (th.ink || '#fff') : (v === '--bowl-a' ? th.bg[0] : th.bg[1]));
  document.body.appendChild(pop);
  setTimeout(() => pop.remove(), 2600);
  if (!reduced()) {
    const rain = document.createElement('div');
    rain.className = 'czb-rain';
    rain.setAttribute('aria-hidden', 'true');
    rain.innerHTML = Array.from({ length: 16 }, () =>
      `<i style="left:${Math.random() * 96}vw;animation-delay:${(Math.random() * .6).toFixed(2)}s">${itemSvg(th)}</i>`).join('');
    document.body.appendChild(rain);
    setTimeout(() => rain.remove(), 2600);
  }
  api.say(`${r.name}! ${hit} Enjoy it. The house wants it back.`);
}

function newBonuses() {
  const recent = data?.recent || [];
  const top = recent.length ? recent[0].id : 0;
  if (lastSeen === null) { lastSeen = top; return; }   // first look: old bonuses aren't news
  const fresh = recent.filter(r => r.id > lastSeen);
  lastSeen = Math.max(lastSeen, top);
  if (!fresh.length) return;
  const r = fresh[0];
  bonusPop(r, (data.live || []).find(g => g.game_id === r.game_id));
}

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    data = await api.rpc('casino_bowls');
    paint();
    newBonuses();
  } catch (e) { /* decoration: the casino works without it */ }
  finally { busy = false; }
}

async function enter(gameId) {
  try {
    data = await api.rpc('casino_bowl_enter', { p_game_id: gameId });
    paint();
    const cur = (data.live || []).find(g => g.game_id === data.current);
    if (cur) api.say(`Welcome to the ${themeOf(cur).short} room. ${cur.bonus?.name} is on.`);
  } catch (e) {
    api.toast(e.message);
    refresh();
  }
}

let balTimer = null;
export function startBowls(casinoApi) {
  api = casinoApi;
  addCss();
  refresh();
  // a win just settled: a bowl bonus may have landed with it
  document.addEventListener('casino:balance', () => { clearTimeout(balTimer); balTimer = setTimeout(refresh, 1200); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 30000);
}
