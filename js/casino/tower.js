// js/casino/tower.js: PICKY TOWER, the picture at the top of the lobby (docs/casino.md, "Picky Tower").
//
// The casino with its front off: one floor a tier, everybody on the floor their Picky Bucks put them on, the Lord's flag on the
// roof, the prize in the street window and the one only the $10 Million Club can win. Your elevator goes up to your floor when
// you walk in. Tap a floor: what it gets you, who's up there, how far you are, and the way in. Tap a window: the prize.
// One read, casino_prizes(), when the lobby opens and once a minute while it's up. The building is a picture
// (tools/casino/prizes/tower.py says where everything is in it); people, names, prizes and the elevator are drawn over it.
// Off: tools/casino/tiers.sh off tower (no picture people, no plates) and off prizes (empty windows). Both off = nothing here.
import { every, BACKGROUND_MS } from './pulse.js';
import { afterReveal } from './hold.js';
import { face } from './live.js';
import { startTax } from './tax.js';
import { LADDER } from './ladder.js';
import { ranks, loadRanks, plate, itemImg, TIERS } from './rank.js';
import { turntable, openPrize, startPrizes, title } from './prizes.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const url = f => new URL(`../../img/tower/${f}`, import.meta.url).href;

// Fractions of the picture (tower.json, written by tower.py): each floor's top and bottom, the two prize stands, the elevator, the flagpole.
const AT = {
  w: 1080, h: 1278,
  floors: { evil: { tl: [0.0869, 0.8809], br: [0.8231, 0.9865] }, main: { tl: [0.0869, 0.624], br: [0.8231, 0.8702] }, vegas: { tl: [0.0869, 0.4852], br: [0.8231, 0.6106] }, tenm: { tl: [0.0869, 0.3107], br: [0.8231, 0.4718] }, club100: { tl: [0.0869, 0.1719], br: [0.8231, 0.2972] } },
  stands: { street: [0.6629, 0.8302], club: [0.6985, 0.4508] }, shaft: { x0: 0.8337, x1: 0.9131 }, pole: [0.8138, 0.0256],
};
const UP = ['club100', 'tenm', 'vegas', 'main', 'evil'];
export const FLOORS = {
  club100: { label: '100M+', name: TIERS.club100.name, gets: ['The throne room: white marble, purple felt, no max bet', 'Your name in platinum at every table'], door: 'casino-club100-enter' },
  tenm: { label: '10M+', name: TIERS.tenm.name, gets: ['Your name on a gold plate at every table', 'Dealers who know your name, and black and gold cards', 'Its own prize window, with the best things in the building', 'No max bet. You play with diamonds and gold bars'], door: 'casino-tenm-enter' },
  vegas: { label: '100K+', name: "Picky's Casino Las Vegas", gets: ['A ride to Las Vegas and its bigger tables: 5,000 is the smallest bet', 'A brass plate around your name'], door: 'casino-vip-enter' },
  main: { label: 'Street', name: 'The main floor', gets: ["Every game, and a shot at what's in the street window"] },
  evil: { label: 'Evil', name: "Evil Picky's Casino", gets: ['He sends for you. You don\'t ask'] },
};
/** Pure: how far this many Picky Bucks are from a floor (0 = there). */
export const short = (k, total) => Math.max(0, (TIERS[k]?.at || 0) - Number(total || 0));
/** Pure: who's on each floor, me first. */
export function byFloor(people) {
  const out = Object.fromEntries(UP.map(k => [k, []]));
  for (const p of people || []) (out[p.floor] || out.main).push(p);
  for (const k of UP) out[k].sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0));
  return out;
}

const CSS = `
#cz-tower[hidden]{display:none}
#cz-tower{scroll-margin-top:7.5rem;margin:0 0 .75rem;border-radius:var(--cz-r,10px);overflow:hidden;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:#0b1022}
.pt{position:relative;width:100%;max-width:34rem;margin:0 auto;aspect-ratio:var(--ar);container-type:inline-size;user-select:none;-webkit-user-select:none}
.pt-sky{background:radial-gradient(1px 1px at 12% 14%,#fff,transparent),radial-gradient(1px 1px at 93% 22%,#dfe8ff,transparent),radial-gradient(1.5px 1.5px at 5% 42%,#fff,transparent),radial-gradient(1px 1px at 96% 58%,#fff,transparent),radial-gradient(1px 1px at 3% 66%,#cfdcff,transparent),radial-gradient(1.5px 1.5px at 90% 5%,#fff,transparent),radial-gradient(1px 1px at 6% 5%,#fff,transparent),linear-gradient(180deg,#0a1130,#1a2450 55%,#3a2c4e 80%,#15101a 86%)}
.pt img.pt-b{position:absolute;inset:0;width:100%;height:100%}
.pt-f{position:absolute;left:0;width:92%;padding:0;border:0;background:none;cursor:pointer;color:var(--cz-ivory,#efe8d6);-webkit-tap-highlight-color:transparent}
.pt-f:focus-visible,.pt-w:focus-visible{outline:2px solid #fff;outline-offset:-2px;z-index:6}
.pt-k{position:absolute;left:0;top:50%;width:9.6cqw;transform:translateY(-50%);text-align:center;font:600 3.1cqw/1 'Oswald',sans-serif;letter-spacing:.02em;color:#d9c9a0;text-shadow:0 1px 2px #000}
.pt-f[data-me] .pt-k{color:#fff}
.pt-f[data-me] .pt-k::after{content:"You";display:block;margin:.8cqw auto 0;width:max-content;padding:.4cqw 1.2cqw;border-radius:1cqw;background:var(--cz-brass,#c9a24a);color:#17130a;font-size:2.7cqw;text-shadow:none}
.pt-ppl{position:absolute;left:10.4cqw;bottom:.6cqw;display:flex;align-items:flex-end;gap:1.2cqw;max-width:46cqw}
.pt-f[data-floor="vegas"] .pt-ppl,.pt-f[data-floor="evil"] .pt-ppl{max-width:70cqw}
.pt-p{position:relative;display:flex;flex-direction:column;align-items:center;gap:.5cqw;min-width:0;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.75))}
.pt-p .lv-face{width:6.6cqw;height:6.6cqw;font-size:2.5cqw;border:.35cqw solid #f4ead0}
.pt-p.is-me .lv-face{border-color:#fff}
.pt-p.is-here .lv-face::after{content:"";position:absolute;right:-.6cqw;bottom:-.4cqw;width:2.2cqw;height:2.2cqw;border-radius:50%;background:var(--cz-win,#7cc48a);border:.4cqw solid #17181d}
.pt-p .lv-face{position:relative}
.pt-p>i{width:7.4cqw;height:3cqw;margin-top:-1cqw;border-radius:3cqw 3cqw .6cqw .6cqw;background:#17181d}
.pt-f[data-floor="tenm"] .pt-p>i,.pt-f[data-floor="club100"] .pt-p>i{background:linear-gradient(90deg,#15151b 38%,#f4f1ea 38% 62%,#15151b 62%)}
.pt-n{max-width:24cqw;font:600 2.9cqw/1.2 'Oswald',sans-serif;letter-spacing:.02em;white-space:nowrap;color:#fff}
.pt-n .rk-plate{font-size:2.9cqw;padding:.3cqw 1.2cqw}
.pt-n:not(:has(.rk-plate)){padding:.1cqw 1cqw;border-radius:.8cqw;background:rgba(8,10,12,.72);overflow:hidden;text-overflow:ellipsis}
.pt-own{position:absolute;left:82%;bottom:0;display:flex}.pt-own img{max-width:none;width:7.4cqw;height:7.4cqw;object-fit:contain;margin-left:-2cqw}
.pt-p:has(.pt-own){margin-right:calc(5cqw*var(--own,1))}
.pt-crowd{flex-wrap:wrap;gap:.7cqw}.pt-crowd .pt-n{display:none}.pt-crowd .pt-p{gap:0}
.pt-mt{position:absolute;left:10.4cqw;right:12cqw;top:50%;transform:translateY(-50%);text-align:center;font:500 3.2cqw/1.3 'Oswald',sans-serif;letter-spacing:.04em;color:#dfe4f2;text-shadow:0 1px 3px #000}
.pt-w{position:absolute;padding:0;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent;transform:translate(-50%,-100%)}
.pt-w canvas{display:block;width:100%;height:100%;filter:drop-shadow(0 .6cqw .8cqw rgba(0,0,0,.6))}
.pt-win{position:absolute;left:50%;top:-1cqw;transform:translateX(-50%);padding:.4cqw 1.2cqw;border-radius:.6cqw;background:#101013;color:#f4ead0;font:600 2.5cqw/1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
.pt-shut{position:absolute;display:grid;place-items:center;background:#101013;color:#b9b2a2;font:500 2.8cqw/1 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase}
.pt-car{position:absolute;display:grid;place-items:center;border-radius:.8cqw;border:.35cqw solid #d9b25a;background:linear-gradient(90deg,transparent 47%,#6d5520 47% 53%,transparent 53%),linear-gradient(180deg,#e9cf86,#a47a2c);box-shadow:0 0 0 .3cqw rgba(0,0,0,.4)}
.pt-car .lv-face{width:5cqw;height:5cqw;font-size:2cqw}
.pt-flag{position:absolute;width:17cqw;padding:.7cqw .4cqw .8cqw 1.2cqw;clip-path:polygon(0 0,100% 0,86% 50%,100% 100%,0 100%);background:linear-gradient(90deg,#8a1424,#c0182c 40%,#9a1526 70%,#c0182c);color:#ffe9b8;text-align:left;font:600 2.8cqw/1.15 'Oswald',sans-serif;text-transform:uppercase;white-space:nowrap;overflow:hidden}
.pt-flag small{display:block;font-size:2cqw;letter-spacing:.14em}
.pt-line{display:flex;align-items:center;gap:.6rem;width:100%;min-height:48px;padding:.5rem .75rem;border:0;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel,#131815);color:var(--cz-ivory,#efe8d6);text-align:left;font:400 .84rem/1.3 'Roboto',sans-serif;cursor:pointer}
.pt-line b{font:600 .95rem/1.2 'Oswald',sans-serif;letter-spacing:.03em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.pt-line span{flex:1 1 auto;min-width:0}
.pt-line::after{content:"";flex:none;width:7px;height:7px;border:solid var(--cz-muted,#a29d8e);border-width:1.5px 1.5px 0 0;transform:rotate(45deg)}
.pt-bg{position:fixed;inset:0;z-index:400;display:flex;align-items:flex-end;justify-content:center;background:rgba(5,6,8,.7)}
.pt-sh{width:min(100%,30rem);max-height:86vh;overflow:auto;padding:1rem 1rem calc(env(safe-area-inset-bottom) + 1rem);border-radius:14px 14px 0 0;background:var(--cz-panel,#131815);color:var(--cz-ivory,#efe8d6);border-top:3px solid var(--tier,var(--cz-brass,#c9a24a))}
.pt-sh h2{margin:0;font:600 1.35rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--tier,var(--cz-ivory,#efe8d6))}
.pt-sh p.pt-hard{margin:1rem 0 0;font:500 .74rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.pt-sh .pt-hard+ul{margin-top:.2rem}
.pt-sh .pt-far{margin:.35rem 0 0;font-size:.95rem}
.pt-sh ul{margin:.7rem 0 0;padding:0;list-style:none;font-size:.92rem;line-height:1.35}
.pt-sh li{padding:.45rem 0;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.pt-who{display:flex;flex-wrap:wrap;gap:.4rem .5rem;margin-top:.7rem;font-size:.92rem}
.pt-sh button{width:100%;min-height:46px;margin-top:.8rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .95rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-ivory,#efe8d6)}
.pt-sh button.is-go{background:var(--tier,var(--cz-brass,#c9a24a));color:var(--tier-ink,#17130a);border-color:var(--tier,var(--cz-brass,#c9a24a))}
.pt-sh[data-tier="vegas"] button.is-go{color:#17130a}
@keyframes pt-in{from{opacity:0;transform:translateX(24cqw)}to{opacity:1;transform:none}}
.pt-p.is-new{animation:pt-in .7s ease-out both}
@media (min-width:700px){.pt-n .rk-plate,.pt-n{font-size:2.6cqw}}
`;
const pc = n => `${(n * 100).toFixed(2)}%`;
const st = { casino: null, spins: [], key: '', rode: false, here: [] };
const lights = () => document.querySelectorAll('#cz-tower .pt-p').forEach(p => p.classList.toggle('is-here', p.classList.contains('is-me') || st.here.includes(p.dataset.name)));

function person(p, v, i) {
  const own = (v.shelf || []).filter(s => s.owner === p.name);
  return `<span class="pt-p${p.me ? ' is-me' : ''}" data-name="${esc(p.name)}"${own.length ? ` style="--own:${Math.min(2, own.length)}"` : ''}><span class="pt-n">${plate(p.name, { items: false })}</span>${face(p.name)}<i></i>${own.length ? `<span class="pt-own">${own.slice(-3).map(s => `<img src="${itemImg(s.item, true)}" data-item="${s.item}" alt="">`).join('')}</span>` : ''}</span>`;
}
/** Pure: what's harder up there (docs/casino.md, "The ladder"): the day's tax and the dealer's rule. */
export function costs(k, v) {
  const out = [];
  if (v.tax?.[k]) out.push(`Tax the Rich: Picky takes ${fmt(v.tax[k])} a day off your balance, ${v.tax.share ? `keeps ${100 - v.tax.share}% and splits the rest between everybody under ${fmt(v.tax.at.tenm)}, in bonus bets` : 'for income equality'}`);
  if (v.ladder && LADDER[k]?.rule) out.push(`${LADDER[k].rule.replace('. N', ', n')} at your own blackjack table. House edge ${LADDER[k].edge}%, not ${LADDER.main.edge}%`);
  return out;
}
const LIMIT = { club100: 3, tenm: 3, vegas: 5, main: 3, evil: 5 };   // names fit up to here, then it's faces
function floorHtml(k, ps, v) {
  const f = AT.floors[k], tight = ps.length > LIMIT[k];
  const mine = ps.some(p => p.me);
  const say = `${FLOORS[k].name}: ${ps.length ? ps.map(p => p.name).join(', ') : 'nobody'}`;
  return `<button type="button" class="pt-f" data-floor="${k}" data-testid="tower-${k}"${mine ? ' data-me' : ''} aria-label="${esc(say)}" style="top:${pc(f.tl[1])};height:${pc(f.br[1] - f.tl[1])}">
    <span class="pt-k">${FLOORS[k].label}</span>${ps.length ? `<span class="pt-ppl${tight ? ' pt-crowd' : ''}">${ps.slice(0, k === 'main' ? 12 : 16).map((p, i) => person(p, v, i)).join('')}</span>`
    : k === 'club100' ? `<span class="pt-mt">Empty. It takes 100,000,000.</span>` : ''}</button>`;
}
const STAND_W = { street: 0.25, club: 0.18 };
function draw() {
  const v = ranks(), el = document.getElementById('cz-tower');
  if (!el) return;
  const on = !!(v && (v.tower || v.prizes));
  el.hidden = !on;
  if (!on) { st.spins.forEach(s => s.stop()); st.spins = []; st.key = ''; el.innerHTML = ''; return; }
  const key = JSON.stringify([v.today, v.tower, v.prizes, v.people, v.windows, (v.shelf || []).map(s => [s.item, s.owner])]);
  if (key === st.key) return;
  st.key = key;
  st.spins.forEach(s => s.stop());
  const fl = byFloor(v.tower ? v.people : []), me = v.people?.find(p => p.me), lord = v.people?.find(p => p.lord), win = v.prizes ? v.windows : null;
  const club = ['tenm', 'club100'].includes(st.casino?.room?.()), street = win && v.shelf.find(s => s.item === (club ? win.club : win.street)), sh = AT.shaft;
  const carAt = k => { const f = AT.floors[k]; return `top:${pc(f.br[1] - 0.074)}`; };
  el.innerHTML = `<div class="pt pt-sky" style="--ar:${AT.w}/${AT.h}"><img class="pt-b" src="${url('tower.webp')}" alt="Picky Tower with its front off, a casino on every floor" width="${AT.w}" height="${AT.h}">
    ${fl.club100.length ? `<img class="pt-b" src="${url('lit.webp')}" alt="" style="clip-path:inset(${pc(AT.floors.club100.tl[1])} 0 ${pc(1 - AT.floors.club100.br[1])} 0)">` : ''}
    ${v.tower ? UP.map(k => floorHtml(k, fl[k], v)).join('') : ''}
    ${lord && v.tower ? `<span class="pt-flag" data-testid="tower-lord" style="left:${pc(AT.pole[0] + 0.004)};top:${pc(AT.pole[1])}"><small>The Lord</small>${esc(lord.name)}</span>` : ''}
    ${me && v.tower ? `<span class="pt-car" data-testid="tower-car" style="left:${pc(sh.x0 + 0.006)};width:${pc(sh.x1 - sh.x0 - 0.012)};height:7%;${carAt(me.floor)}"></span>` : ''}
    ${['street', 'club'].map(w => (win ? `<button type="button" class="pt-w" data-win="${w}" data-item="${win[w]}" data-testid="tower-window-${w}" aria-label="${esc(`In the window: ${v.shelf.find(s => s.item === win[w]).name}`)}" style="left:${pc(AT.stands[w][0])};top:${pc(AT.stands[w][1] + 0.018)};width:${pc(STAND_W[w])};aspect-ratio:1"><canvas aria-hidden="true"></canvas>${w === 'club' ? '<b class="pt-win">Win me</b>' : ''}</button>`
      : w === 'street' ? `<span class="pt-shut" style="left:${pc(AT.stands.street[0] - 0.15)};width:30%;top:${pc(AT.floors.main.tl[1])};height:3.6%">Closed</span>` : '')).join('')}</div>
    ${street ? `<button type="button" class="pt-line" data-testid="tower-line" data-item="${street.item}"><span><b>${esc(title(street.name))}</b><br>${v.today ? "You've won your prize for today. The next shot is tomorrow." : `Any hand, spin or roll ${club ? 'in here' : `of ${fmt(v.min)} or more`} has a 1 in ${fmt(v.odds)} shot at it.`}</span></button>` : ''}`;
  st.spins = [...el.querySelectorAll('.pt-w')].map(w => turntable(w.querySelector('canvas'), w.dataset.item, { small: true }));
  lights();
  if (me && v.tower) ride(el, me.floor);
}
// Once a visit: the elevator from the street up (or down) to my floor, and I step out.
function ride(el, floor) {
  const car = el.querySelector('.pt-car'), body = el.querySelector('.pt-p.is-me');
  if (st.rode || floor === 'main' || reduced() || document.body.dataset.czTab !== 'leaderboard') return;
  st.rode = true;
  const y = k => AT.floors[k].br[1], H = el.querySelector('.pt').clientHeight, from = (y('main') - y(floor)) * H, n = Math.abs(UP.indexOf(floor) - UP.indexOf('main'));
  car.innerHTML = face(body?.dataset.name || '');
  body?.style.setProperty('visibility', 'hidden');
  car.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], { duration: 700 + n * 550, delay: 350, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'backwards' }).finished
    .catch(() => {}).then(() => { car.innerHTML = ''; if (body) { body.style.visibility = ''; body.classList.add('is-new'); } });
}

function openFloor(k) {
  const v = ranks(), f = FLOORS[k], ps = byFloor(v.people)[k], me = v.people.find(p => p.me), total = Number(v.total);
  const there = me?.floor === k, away = short(k, total), door = f.door && document.querySelector(`[data-testid="${f.door}"]`), club = k === 'tenm' && v.prizes && v.shelf.find(s => s.item === v.windows.club);
  const w = document.createElement('div');
  w.className = 'pt-bg'; w.dataset.testid = 'tower-sheet';
  w.innerHTML = `<div class="pt-sh" role="dialog" aria-modal="true" aria-labelledby="pt-h"${TIERS[k] ? ` data-tier="${k}"` : ''}><h2 id="pt-h">${esc(f.name)}</h2>
    <p class="pt-far" data-testid="tower-far">${there ? 'This is your floor.' : k === 'evil' ? 'Nobody asks to go down there.' : away ? `Opens at ${fmt(TIERS[k].at)}. You're ${fmt(away)} away.` : 'You can walk right in.'}</p>
    ${ps.length ? `<div class="pt-who">${ps.map(p => `<span>${plate(p.name)}</span>`).join('')}</div>` : ''}
    <ul>${f.gets.map(g => `<li>${esc(g)}</li>`).join('')}</ul>
    ${costs(k, v).length ? `<p class="pt-hard">A little harder up here</p><ul data-testid="tower-costs">${costs(k, v).map(g => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
    ${door ? '<button type="button" class="is-go" data-go data-testid="tower-go">Go in</button>' : ''}${club ? `<button type="button" data-prize="${club.item}">See ${esc(club.name)}</button>` : ''}
    <button type="button" data-x data-testid="tower-close">Close</button></div>`;
  const was = document.activeElement, bye = () => { w.remove(); was?.focus?.({ preventScroll: true }); };
  w.addEventListener('click', e => {
    if (e.target.closest('[data-go]')) { bye(); door.click(); return; }
    const p = e.target.closest('[data-prize]');
    if (p) { bye(); openPrize(p.dataset.prize); return; }
    if (e.target === w || e.target.closest('[data-x]')) bye();
  });
  w.addEventListener('keydown', e => { if (e.key === 'Escape') bye(); });
  document.body.appendChild(w); w.querySelector('button').focus({ preventScroll: true });
}

export function startTower(casino) {
  st.casino = casino;
  const s = document.createElement('style');
  s.textContent = CSS; document.head.appendChild(s);
  const el = document.getElementById('cz-tower'), inLobby = () => document.body.dataset.czTab === 'leaderboard';
  const paint = () => afterReveal('tower', draw);   // my floor moves with my balance
  document.addEventListener('casino:ranks', paint);
  // a prize I just won: down onto my floor on the end of a rope
  document.addEventListener('casino:prize-home', async e => {
    await loadRanks(casino);
    if (!inLobby() || el.hidden) return;
    el.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    if (!reduced()) el.querySelector(`.pt-p.is-me [data-item="${e.detail.item}"]`)?.animate([{ transform: 'translateY(-70cqw)' }, { transform: 'none', offset: 0.7 }, { transform: 'translateY(-2cqw)', offset: 0.84 }, { transform: 'none' }], { duration: 1500, delay: 400, easing: 'ease-in', fill: 'backwards' });
  });
  document.addEventListener('casino:floor', e => { st.here = e.detail; lights(); });
  startPrizes(casino);
  startTax(casino);
  el.addEventListener('click', e => {
    const w = e.target.closest('.pt-w'), f = e.target.closest('.pt-f');
    if (w) openPrize(w.dataset.item);
    else if (e.target.closest('.pt-line')) openPrize(e.target.closest('.pt-line').dataset.item);
    else if (f) openFloor(f.dataset.floor);
  });
  let at = 0;
  const look = () => { at = Date.now(); loadRanks(casino); };
  look();
  every(BACKGROUND_MS, () => { if (inLobby() || ranks()?.prizes) look(); });   // on a table too: a prize I won, if the shout about it got lost
  document.querySelector('[data-tab="leaderboard"]')?.addEventListener('click', () => { if (Date.now() - at > 8000) look(); else draw(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && inLobby() && Date.now() - at > 30000) look(); });
}
