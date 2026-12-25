// js/casino/bowls.js: Bowl Night. While bowl games are live the casino dresses up.
//
// The server decides everything (casino_bowls / casino_bowl_enter, migration
// 20261213073000): which bowls are live (Bowl Mania's bowl list + the site's live score
// feed), which one is featured (closest score, then the later kickoff), which room the
// player is in (their pick while it's live, else the featured one = "Main floor"), and
// every bonus (a ledger trigger after a win; small, capped, logged). This file only:
//   * shows the Bowl Night strip in the lobby: a score card per live bowl (scorebug.js), then
//     what just finished and what's next. With two or more on, a card is also the way into that
//     bowl's room, and "Closest game" is the main floor. While you play a game the score of your
//     room's bowl sits in the room bar, where the casino's name was (tap: the lobby)
//   * asks every 10 s while a bowl is on and you're looking, every minute otherwise. Scores show
//     at once; anything that could give a hand away waits for it (hold.js)
//   * reskins the casino to the room's bowl (js/bowlmania/themes.js colors, Picky in that
//     bowl's costume from js/bowlmania/art.js, felt tint + the bowl's item on the felt,
//     Picky on the classic reels in costume)
//   * plays the bowl's gag when one of the player's bonuses lands
// Nothing shows on a day without bowls. prefers-reduced-motion: no rain.

import { fmt } from './ui.js';
import { every } from './pulse.js';
import { afterReveal, till } from './hold.js';
import { bowlWipe } from './travel.js';
import { scoreRow, scoreSlim, scoreLine, gameState, isStale, addScoreCss } from './scorebug.js';
import { themeFor } from '../bowlmania/themes.js';
import { pickyCostume, ITEMS } from '../bowlmania/art.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.czb-night{margin:0 0 .75rem;padding:.5rem .75rem;border-radius:var(--cz-r,10px);border:1px solid var(--cz-line,rgba(233,222,193,.14));
  border-left:3px solid var(--bowl-a,#1b2a4a);background:var(--cz-panel,#131815);color:var(--cz-ivory,#efe8d6)}
.czb-night[hidden]{display:none}
.czb-top{display:flex;align-items:center;justify-content:space-between;gap:.5rem;min-height:32px}
.czb-tag{font:600 1rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.czb-main{position:relative;min-height:32px;padding:0 .7rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;
  color:var(--cz-ivory,#efe8d6);font:500 .78rem/1 'Oswald',sans-serif;letter-spacing:.04em;touch-action:manipulation}
.czb-main::after{content:"";position:absolute;inset:-6px 0}
.czb-main[aria-pressed="true"]{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e)}
.czb-main[hidden]{display:none}
.czb-rooms{display:flex;gap:.5rem;margin:.35rem -.75rem 0;padding:0 .75rem .1rem;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x proximity;scroll-padding:0 .75rem;-webkit-overflow-scrolling:touch}
.czb-rooms::-webkit-scrollbar{display:none}
.czb-game{flex:0 0 auto;box-sizing:border-box;width:min(17rem,80vw);padding:.5rem .65rem .55rem;border-radius:var(--cz-r-sm,6px);scroll-snap-align:start;
  border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel-2,#1a201c);color:inherit;touch-action:manipulation}
.czb-rooms:empty{display:none}
.czb-game.is-one{width:100%;padding:0;border:0;background:none}
button.czb-game{cursor:pointer}
button.czb-game[aria-pressed="true"]{border-color:var(--cz-brass,#c9a24a)}
.czb-more>div+div,.czb-rooms:not(:empty)+.czb-more>div:first-child{border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.czb-rooms:not(:empty)+.czb-more:not(:empty){margin-top:.45rem}
@media (min-width:481px){.czb-game.is-one,.czb-more{max-width:26rem}}
/* a phone: every live game in full view, one under the other; the last play only for the room you're in */
@media (max-width:480px){.czb-rooms{display:grid;overflow:visible;margin:.35rem 0 0;padding:0}.czb-game{width:auto}
  button.czb-game[aria-pressed="false"] :is(.csb-down,.csb-play){display:none}
  button.czb-game[aria-pressed="false"] .csb-p{font-size:1.15rem}button.czb-game[aria-pressed="false"]{padding:.4rem .65rem}}
.czb-go{margin-top:.35rem;padding-top:.35rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));font:500 .75rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-muted,#a29d8e)}
button.czb-game[aria-pressed="true"] .czb-go{color:var(--cz-brass-hi,#dfbd6e)}
.czb-mini{display:none;min-width:0;padding:0;border:0;background:none;cursor:pointer;text-align:left;color:var(--cz-ivory,#efe8d6);font:600 .84rem/1.1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
.czb-mini small{display:block;font:500 .66rem/1.2 'Oswald',sans-serif;letter-spacing:.03em;color:var(--cz-brass-hi,#dfbd6e)}
.czb-mini i{font-style:normal;color:var(--cz-muted,#a29d8e)}
.czb-mini.is-new{animation:csbNew 1.2s ease-out}
.cz-hero.has-score .czb-mini{position:relative;display:block}
.cz-hero.has-score .czb-mini::after{content:"";position:absolute;inset:-8px -6px}
.cz-hero.has-score .cz-title{display:none!important}
@media (min-width:481px){.czb-mini{font-size:1.15rem}.czb-mini small{display:inline;margin-left:.6rem;font-size:.85rem}}
@media (max-width:480px){.cz-hero .czb-mini{grid-area:title;align-self:center;justify-self:start}
  .cz-hero.has-here .czb-mini{align-self:start;min-height:0;font-size:.78rem;line-height:1}.cz-hero.has-here .czb-mini small{display:none}}
.czb-bonus{margin-top:.45rem;font-size:.75rem;line-height:1.25;color:var(--cz-muted,#a29d8e);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.czb-bonus:empty{display:none}
.czb-bonus b{font:500 .75rem 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-ivory,#efe8d6)}
#cz-casino.cz-bowl .cz-hero{background:color-mix(in srgb,var(--bowl-a) 30%,var(--cz-panel,#131815))}
#cz-casino.cz-bowl .cz-hero .cz-picky{width:62px}
/* his costume art has room around it for the hat and the prop: on a phone let that hang over the edges so he isn't tiny */
@media (max-width:480px){#cz-casino.cz-bowl .cz-hero .cz-picky{width:46px}#cz-casino.cz-bowl .cz-picky .bm-picky-svg{width:54px;height:36px;max-width:none;margin:-6px 0 0 -7px}}
#cz-casino.cz-bowl .cbj,#cz-casino.cz-bowl .ccr-felt,#cz-casino.cz-bowl .crl-felt{
  background:var(--bowl-mark) center/46px 46px repeat,radial-gradient(ellipse at 50% 20%,color-mix(in srgb,var(--bowl-a) 55%,#0b5d3b) 0%,color-mix(in srgb,var(--bowl-b) 45%,#04220f) 100%)}
.czb-rain i svg{width:100%;height:100%}
.czb-rain{position:fixed;inset:0;pointer-events:none;z-index:70;overflow:hidden}
.czb-rain i{position:absolute;top:-40px;width:28px;height:28px;animation:czb-drop 1.6s ease-in forwards}
@keyframes czb-drop{0%{transform:translateY(0) rotate(0)}100%{transform:translateY(110vh) rotate(300deg)}}
.czb-pop{position:fixed;left:50%;top:22%;z-index:71;transform:translateX(-50%);min-width:14rem;max-width:calc(100vw - 2rem);text-align:center;
  padding:.75rem 1rem;border-radius:var(--cz-r,10px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel,#131815);
  color:var(--cz-ivory,#efe8d6);box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));animation:czb-in .35s cubic-bezier(.2,1.6,.4,1)}
.czb-pop h3{margin:0;font:600 1.25rem/1.05 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.czb-pop p{margin:.25rem 0 0;font-size:.85rem}
.czb-pop .czb-amt{font:600 1.75rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-win,#7cc48a)}
.czb-pop .czb-pk{width:84px;height:56px;margin:0 auto .25rem}
.czb-pop.is-dunk .czb-pk{animation:czb-dunk .9s ease-in-out}
@keyframes czb-in{0%{transform:translateX(-50%) scale(.6);opacity:0}100%{transform:translateX(-50%) scale(1);opacity:1}}
@keyframes czb-dunk{0%{transform:translateY(-12px)}45%{transform:translateY(18px)}60%{transform:translateY(14px)}100%{transform:translateY(0)}}
.csl-s-picky.czb-costumed svg{max-width:104px}
@media (prefers-reduced-motion:reduce){.czb-rain{display:none}.czb-pop,.czb-pop.is-dunk .czb-pk{animation:none}.czb-mini.is-new{animation:none}}
`;

let api = null;
let data = null;           // last casino_bowls answer, as shown
let got = 0;               // when the scores in it arrived
let strip = null;
let lastSeen = null;       // newest bonus id already shown (null until the first answer)
let busy = false, again = false;
let picked = 0;            // goes up when a room is picked: an older answer still waiting its turn is dropped
let skin = null;           // game_id the page is dressed for
let pickyHome = null;      // the header Picky's own art, to put back

function addCss() {
  addScoreCss();
  if (document.getElementById('czb-css')) return;
  const s = document.createElement('style');
  s.id = 'czb-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const themeOf = g => themeFor(g.bowl, { cfp: g.kind === 'cfp' });
const itemSvg = th => (ITEMS[th.gag?.item] || ITEMS.confetti)(th.gag?.color);
const svgUrl = svg => `url("data:image/svg+xml,${encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" opacity="0.13" '))}")`;
const short = g => themeOf(g).short || g.bowl;
const aged = g => (g.age == null ? g : { ...g, age: g.age + Math.round((Date.now() - got) / 1000) });   // it keeps getting older between answers
const put = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };          // no redraw (or flash) for the same thing

function ensureStrip() {
  if (strip) return strip;
  strip = document.createElement('div');
  strip.className = 'czb-night';
  strip.dataset.testid = 'casino-bowl-night';
  strip.hidden = true;
  strip.innerHTML = `<div class="czb-top"><span class="czb-tag"></span>
    <button type="button" class="czb-main" data-room="main" data-testid="casino-bowl-main" hidden>Closest game</button></div>
    <div class="czb-rooms" role="group" aria-label="Bowl games today"></div>
    <div class="czb-more"></div>
    <div class="czb-bonus" data-testid="casino-bowl-bonus"></div>`;
  const after = document.getElementById('cz-lord') || document.querySelector('.cz-hero');
  if (after) after.insertAdjacentElement('afterend', strip);
  strip.addEventListener('click', e => {
    const b = e.target.closest('[data-room]');
    if (b) enter(b.dataset.room === 'main' ? null : Number(b.dataset.room));
  });
  return strip;
}

// The score in the room bar while a game is open (casino.html hides the strip there on a phone).
let mini = null, miniWas = '';
function paintMini(g) {
  const hero = document.querySelector('.cz-hero');
  if (!hero) return;
  if (!mini) {
    mini = document.createElement('button');
    mini.type = 'button';
    mini.className = 'czb-mini';
    mini.dataset.testid = 'casino-bowl-mini';
    mini.addEventListener('click', () => { document.querySelector('.cz-tab[data-tab="leaderboard"]')?.click(); strip?.scrollIntoView({ block: 'center' }); });
    hero.querySelector('.cz-titles')?.prepend(mini);
  }
  const tab = document.body.dataset.czTab;
  hero.classList.toggle('has-score', !!g && !!tab && tab !== 'leaderboard');
  if (!g) { miniWas = ''; return; }
  const ab = (g, side) => g[`${side}_abbr`] || String(g[side] || '').slice(0, 4).toUpperCase();
  put(mini, `${esc(ab(g, 'away'))} ${g.away_pts} <i>·</i> ${esc(ab(g, 'home'))} ${g.home_pts}<small>${esc(isStale(g) ? 'Score delayed' : gameState(g))}</small>`);
  mini.setAttribute('aria-label', `${scoreLine(g)}, ${gameState(g)}. All the scores`);
  const now = `${g.game_id}:${g.away_pts}-${g.home_pts}`;
  if (miniWas && now !== miniWas && now.split(':')[0] === miniWas.split(':')[0]) {
    mini.classList.remove('is-new'); void mini.offsetWidth; mini.classList.add('is-new');
  }
  miniWas = now;
}

function paintScores() {
  const el = ensureStrip();
  const live = (data?.live || []).map(aged), done = data?.final || [], next = data?.next || [];
  const pickedRoom = data?.room != null && live.some(g => g.game_id === data.room) ? data.room : null;
  const cur = live.find(g => g.game_id === data?.current) || live[0] || null;
  paintMini(cur);
  if (!live.length && !done.length && !next.length) { el.hidden = true; return cur; }
  el.querySelector('.czb-tag').textContent = live.length ? 'Bowl Night' : 'Bowl games';
  const main = el.querySelector('.czb-main'), many = live.length > 1;
  main.hidden = !many;
  main.setAttribute('aria-pressed', String(pickedRoom == null));
  const rooms = el.querySelector('.czb-rooms');
  put(rooms, live.map(g => {
    const here = g.game_id === cur.game_id, row = scoreRow(g, { title: short(g) });
    if (!many) return `<div class="czb-game czb-room is-one" data-testid="casino-bowl-room" data-game="${g.game_id}" data-bowl="${esc(themeOf(g).key)}">${row}</div>`;
    return `<button type="button" class="czb-game czb-room" data-room="${g.game_id}" data-testid="casino-bowl-room" data-bowl="${esc(themeOf(g).key)}"
      aria-pressed="${here}" aria-label="${esc(`${short(g)}: ${scoreLine(g)}, ${gameState(g)}`)}">${row}<div class="czb-go">${here ? 'You\'re in this room' : 'Go to this room'}</div></button>`;
  }).join(''));
  put(el.querySelector('.czb-more'), [...done, ...next].map(g => `<div data-testid="casino-bowl-${g.status === 'final' ? 'final' : 'next'}">${scoreSlim(g, { title: short(g) })}</div>`).join(''));
  el.dataset.current = cur ? String(cur.game_id) : '';
  el.dataset.count = String(live.length);
  el.hidden = false;
  return cur;
}

function paint() {
  const cur = paintScores();
  const b = cur?.bonus || {};
  put(ensureStrip().querySelector('.czb-bonus'), cur ? `<b>${esc(b.name)}</b>: ${esc(b.line)}`
    + ` <span data-testid="casino-bowl-mine">${fmt(cur.mine || 0)} of ${fmt(cur.player_cap || 0)} so far this bowl</span>` : '');
  dress(cur, cur && themeOf(cur));
}

// Dress the page for the room's bowl (or undress it).
function dress(g, th) {
  const root = document.getElementById('cz-casino');
  if (!root) return;
  const id = g ? g.game_id : null;
  if (id === skin) return;
  skin = id;
  const head = document.getElementById('cz-picky-head');
  if (!g) {
    root.classList.remove('cz-bowl');
    delete root.dataset.bowl;
    ['--bowl-a', '--bowl-b', '--bowl-mark'].forEach(v => root.style.removeProperty(v));
    if (head && pickyHome != null) { head.innerHTML = pickyHome; pickyHome = null; }
    reels(null);
    if (strip) ['--bowl-a', '--bowl-b'].forEach(v => strip.style.removeProperty(v));
    return;
  }
  root.classList.add('cz-bowl');
  root.dataset.bowl = th.key;
  const [a, b] = th.bg || ['#1b2a4a', '#0d1526'];
  for (const el of [root, strip]) {
    el.style.setProperty('--bowl-a', a);
    el.style.setProperty('--bowl-b', b);
  }
  root.style.setProperty('--bowl-mark', svgUrl(itemSvg(th)));
  if (head) {
    if (pickyHome == null) pickyHome = head.innerHTML;
    head.innerHTML = pickyCostume(th.costume, { title: `Picky dressed for the ${th.short}` });
  }
  reels(th);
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
    api.notify({ text: r.name || 'Bowl bonus', amount: r.amount, detail: hit0, testid: 'casino-bowl-pop' });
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
  document.dispatchEvent(new CustomEvent('casino:resync'));   // it's in the wallet: the header shows it with the pop
  bonusPop(r, (data.live || []).find(g => g.game_id === r.game_id));
}

async function refresh() {
  if (busy) { again = true; return; }   // the answer in the air may be from before whatever just happened
  busy = true;
  try {
    const at = picked, v = await api.rpc('casino_bowls');
    if (at !== picked) return;
    got = Date.now();
    if (data) {   // the scores now; the rest (a room change, what a bonus paid) with everything else below
      data = { ...v, room: data.room, current: data.current, recent: data.recent,
        live: v.live.map(g => ({ ...g, mine: data.live.find(x => x.game_id === g.game_id)?.mine ?? 0 })) };
      paintScores();
    }
    afterReveal('bowls', () => { if (at !== picked) return; data = v; paint(); newBonuses(); }, { hand: true });   // a bonus rides a win: not before the win shows
  } catch (e) { /* the last scores stay up and say how old they are */ }
  finally { busy = false; if (again) { again = false; refresh(); } }
}

// Every 10 s while a bowl is on (that's how often the feed moves), or about to kick off; else once a minute.
let asked = 0;
function tick() {
  if (document.hidden) return;
  const ct = new Date(Date.now() + 10 * 6e4).toLocaleString('sv-SE', { timeZone: 'America/Chicago' }).replace(' ', 'T');
  const soon = data?.live?.length || (data?.next || []).some(g => g.kickoff <= ct);
  if (Date.now() - asked >= (soon ? 9500 : 59500)) { asked = Date.now(); refresh(); }
  else if (data?.live?.some(g => isStale(aged(g)))) paintScores();
}

async function enter(gameId) {
  const go = async () => { data = await api.rpc('casino_bowl_enter', { p_game_id: gameId }); got = Date.now(); picked++; };
  const g = (data?.live || []).find(x => (gameId == null ? x.featured : x.game_id === gameId));
  try {
    // a hand on the table: just change the room, nothing slides over it
    if (!g || g.game_id === data.current || till.busy()) { await go(); paint(); }
    else {
      const th = themeOf(g), [a, b] = th.bg || ['#1b2a4a', '#0d1526'];
      await bowlWipe({ key: `bowl:${th.key}`, a, b, picky: pickyCostume(th.costume), kick: gameId == null ? 'Closest game' : 'Now entering',
        sign: th.short, score: scoreLine(g) }, go, paint);
    }
    const cur = (data.live || []).find(g => g.game_id === data.current);
    if (cur) api.say(`Welcome to the ${themeOf(cur).short} room. ${cur.bonus?.name} is on.`);
  } catch (e) {
    api.toast(/isn't live/i.test(e.message) ? 'That bowl just went final, so its room is closed.' : e.message);
    refresh();
  }
}

let balTimer = null;
export function startBowls(casinoApi) {
  api = casinoApi;
  addCss();
  asked = Date.now();
  refresh();
  // a win just settled: a bowl bonus may have landed with it
  // (tables announce the balance on every poll, so only a number that moved counts)
  let bal = null;
  document.addEventListener('casino:balance', e => {
    if (e.detail === bal) return;
    bal = e.detail;
    if (!data?.live?.length) return;   // no bowl on, no bonus to look for
    clearTimeout(balTimer); balTimer = setTimeout(refresh, 1200);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  every(10000, tick);
  // a game opened or closed: the score moves between the lobby and the room bar
  new MutationObserver(() => { if (data) paintScores(); }).observe(document.body, { attributes: true, attributeFilter: ['data-cz-tab'] });
}
