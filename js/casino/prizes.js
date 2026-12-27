// js/casino/prizes.js: the prizes in the window (docs/casino.md, "The prize windows").
//
// One of each in the whole casino. Any hand, spin or roll of 100 or more is the same flat shot (casino_prizes().odds) at the
// one in the window of the floor you're on, drawn by the server after the round is settled. It goes next to your name and on
// your floor in the tower until somebody else wins it. Nothing here decides anything: this draws a win casino_prizes() reports,
// once the round it came from is over on screen (afterReveal), and tells the server it's been shown.
// Pictures: tools/casino/prizes (3D models, a full turn in 72 frames). Reduced motion: one still frame, no curtain ride.
import { ranks, loadRanks, itemImg, midHand } from './rank.js';
import { afterReveal } from './hold.js';
import { FOLDS } from './travel.js';
import { shake } from './fx.js';
import { winNotes, fanfare, scheduleStop, rollTick, unlock } from '../slotsound.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US');
export const FRAMES = 72, ACROSS = 9;
const TURN_MS = 6000;
// the little things that go around some of them (a person, a fridge, a house) come out in front of it: how far down to set it so the prize itself stands on the stand
const SINK = { duck: 0.1, disco: 0.2, diamond: 0.12, yacht: 0.07, truck: 0.04, statue: 0.04, toilet: 0.03, island: 0 };
/** Pure: "the solid gold toilet" -> "Solid gold toilet". */
export const title = name => { const s = String(name || '').replace(/^the /, ''); return s.charAt(0).toUpperCase() + s.slice(1); };
export const LINES = {
  toilet: 'Heavier than your car. Flushes.', duck: 'No bathtub on earth fits it.', truck: 'Parks on top of other cars.',
  disco: 'Bigger than the house next to it.', statue: 'My best side. All of them.', diamond: 'Yes, that is a fridge next to it.',
  island: 'Two palm trees. No neighbors.', yacht: 'Needs its own zip code.',
};

// ---------- the turntable: one canvas, drawn only while somebody can see it
const sheets = new Map();
function sheet(item, small) {
  const k = item + (small ? '-t' : '');
  if (!sheets.has(k)) { const i = new Image(); i.src = itemImg(k); sheets.set(k, i.decode().then(() => i)); sheets.get(k).catch(() => sheets.delete(k)); }
  return sheets.get(k);
}
/** Turn `item` on this canvas. Returns { stop(), drag }. small = the lobby-window size. */
export function turntable(cv, item, { small = false, drag = false } = {}) {
  let on = true, seen = true, at = 0, last = 0, held = null, raf = 0, img = null, shown = -1;
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; kick(); }) : null;
  io?.observe(cv);
  cv.style.translate = `0 ${SINK[item] * 100}%`;
  const draw = () => {
    const f = ((Math.floor(at) % FRAMES) + FRAMES) % FRAMES;
    if (f === shown || !img) return;
    const w = img.width / ACROSS, c = cv.getContext('2d');
    if (cv.width !== w) { cv.width = w; cv.height = w; }
    c.clearRect(0, 0, w, w); c.drawImage(img, (f % ACROSS) * w, Math.floor(f / ACROSS) * w, w, w, 0, 0, w, w);
    shown = f;
  };
  function step(t) {
    raf = 0;
    if (!on || !cv.isConnected) return;
    if (last && !held) at += Math.min(100, t - last) * FRAMES / TURN_MS;
    last = t; draw(); kick();
  }
  const kick = () => { if (on && img && !raf && seen && !reduced()) raf = requestAnimationFrame(step); else if (!seen) last = 0; };
  sheet(item, small).then(i => { if (!on) return; img = i; cv.dataset.ready = item; draw(); kick(); }, () => { cv.dataset.ready = 'none'; });
  if (drag) {
    cv.style.touchAction = 'pan-y';
    cv.addEventListener('pointerdown', e => { held = { x: e.clientX, at }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => { if (held) { at = held.at + (e.clientX - held.x) / 4; draw(); } });
    for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => { held = null; last = 0; kick(); });
  }
  return { stop() { on = false; cancelAnimationFrame(raf); io?.disconnect(); } };
}

const CSS = `
.pz-bg{position:fixed;inset:0;z-index:410;display:grid;place-items:safe center center;overflow:auto;padding:.75rem;background:rgba(5,6,8,.88)}
.pz-card{width:min(100%,25rem);border-radius:var(--cz-r,10px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:#0d0f0e;color:var(--cz-ivory,#efe8d6);overflow:hidden}
.pz-show{position:relative;height:min(15rem,30vh);background:radial-gradient(60% 45% at 50% 82%,rgba(255,226,160,.28),transparent),${FOLDS}}
.pz-show canvas{position:absolute;left:50%;bottom:1.1rem;height:88%;aspect-ratio:1;transform:translateX(-50%);filter:drop-shadow(0 10px 8px rgba(0,0,0,.55))}
.pz-show::before{content:"";position:absolute;left:50%;bottom:.45rem;width:62%;height:1.8rem;transform:translateX(-50%);border-radius:50%;background:radial-gradient(#2c2620,#0b0a09 70%);border:1px solid var(--cz-brass,#c9a24a)}
.pz-b{padding:.75rem 1rem 1rem}
.pz-b h2{margin:0;font:600 1.45rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6)}
.pz-b p{margin:.35rem 0 0;font-size:.9rem;line-height:1.4}
.pz-b p.pz-dim{color:var(--cz-muted,#a29d8e);font-size:.8rem}
.pz-odds{display:flex;align-items:baseline;gap:.5rem;margin:.6rem 0 0;padding:.5rem .65rem;border-radius:var(--cz-r-sm,6px);background:var(--cz-panel-2,#1a201c);font-size:.86rem;line-height:1.35}
.pz-odds b{flex:none;font:600 1.25rem/1 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);white-space:nowrap}
.pz-shelf{display:grid;grid-template-columns:repeat(4,1fr);gap:.35rem;margin:.75rem 0 0;padding:0;list-style:none}
.pz-shelf li{min-width:0;padding:.3rem .2rem;border-radius:var(--cz-r-sm,6px);background:var(--cz-panel-2,#1a201c);text-align:center;font-size:.68rem;line-height:1.25;color:var(--cz-muted,#a29d8e);overflow-wrap:anywhere}
.pz-shelf li.is-up{box-shadow:inset 0 0 0 1px var(--cz-brass,#c9a24a)}
.pz-shelf img{display:block;width:46px;height:46px;margin:0 auto .15rem;object-fit:contain}
.pz-shelf li.is-free img{filter:brightness(.55)}
.pz-shelf b{display:block;color:var(--cz-ivory,#efe8d6);font-weight:500}
.pz-ok{width:100%;min-height:46px;margin-top:.85rem;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;background:var(--cz-brass,#c9a24a);color:#17130a;font:600 .95rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
/* the win: the whole screen is the stage */
.pz-win{position:fixed;inset:0;z-index:420;overflow:hidden;background:#060505;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:0 1rem calc(env(safe-area-inset-bottom) + 1.25rem);text-align:center}
.pz-back{position:absolute;inset:0;background:radial-gradient(75% 38% at 50% 58%,rgba(255,220,150,.42),transparent 72%),repeating-linear-gradient(90deg,#1b0306 0,#3d0810 14px,#560d18 24px,#3d0810 34px,#1b0306 48px)}
.pz-floor{position:absolute;left:0;right:0;bottom:0;height:41%;background:linear-gradient(180deg,#3a2a14,#120c07 55%);border-top:2px solid #b98a34}
.pz-beam{position:absolute;top:-6%;left:50%;width:62vmin;height:72%;transform-origin:50% 0;background:linear-gradient(180deg,rgba(255,240,205,.34),rgba(255,240,205,.03));clip-path:polygon(44% 0,56% 0,100% 100%,0 100%);mix-blend-mode:screen}
.pz-item{position:absolute;left:50%;bottom:35%;width:min(88vw,46vh,30rem);aspect-ratio:1;transform:translateX(-50%)}
.pz-item canvas{width:100%;height:100%;filter:drop-shadow(0 18px 14px rgba(0,0,0,.6))}
.pz-ped{position:absolute;left:50%;bottom:32.5%;width:min(80vw,42vh);height:3.6rem;transform:translateX(-50%);border-radius:50%;background:radial-gradient(#3a3128,#0e0b09 72%);border:2px solid #d9b25a}
.pz-c{position:absolute;top:0;bottom:0;width:52%;background:${FOLDS};box-shadow:0 0 30px rgba(0,0,0,.7);will-change:transform}
.pz-c.l{left:0}.pz-c.r{right:0}
.pz-top{position:absolute;left:0;right:0;top:calc(env(safe-area-inset-top) + 7vh);padding:0 1rem;font:600 clamp(1.7rem,8.4vw,3rem)/1.05 'Oswald',sans-serif;letter-spacing:.02em;text-transform:uppercase;text-shadow:0 2px 0 #000,0 0 26px rgba(0,0,0,.9)}
.pz-top small{display:block;margin-bottom:.4rem;font:500 .95rem/1.2 'Oswald',sans-serif;letter-spacing:.14em;color:#ffe2a6}
.pz-prop{position:relative;margin:0 0 .7rem;padding:.6rem 1.5rem;border-radius:4px;border:1px solid #8f6a1d;color:#17110a;background:linear-gradient(178deg,#fff0bd 0 5%,#e3c067 34%,#bf9335 64%,#e9cf86);box-shadow:inset 0 0 0 2px rgba(255,246,214,.5),0 6px 16px rgba(0,0,0,.6);font:600 1.35rem/1.1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase}
.pz-prop small{display:block;font:500 .68rem/1.3 'Oswald',sans-serif;letter-spacing:.2em}
.pz-prop::before,.pz-prop::after{content:"";position:absolute;top:50%;width:7px;height:7px;margin-top:-3px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff6d6,#7a5a17)}
.pz-prop::before{left:.5rem}.pz-prop::after{right:.5rem}
.pz-win p{position:relative;margin:0 0 .8rem;max-width:24rem;font-size:.95rem;line-height:1.4}
.pz-win .pz-ok{position:relative;max-width:22rem;margin:0}
.pz-late{opacity:0;transition:opacity .35s}.pz-late.is-on{opacity:1}
@media (max-height:600px){.pz-top{top:3vh}.pz-win p{font-size:.85rem;margin-bottom:.5rem}}
`;
function css() {
  if (document.getElementById('casino-prizes-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-prizes-css'; s.textContent = CSS;
  document.head.appendChild(s);
}
function modal(el, first) {
  const was = document.activeElement;
  document.body.appendChild(el);
  first?.focus({ preventScroll: true });
  return () => { el.remove(); was?.focus?.({ preventScroll: true }); };
}
const pick = item => (ranks()?.shelf || []).find(s => s.item === item);

/** One prize up close: what it is, the odds, and who has the others. */
export function openPrize(item) {
  const v = ranks(), p = pick(item);
  if (!v?.prizes || !p) return;
  css();
  const up = Object.values(v.windows || {}).includes(item), club = p.win === 'club';
  const w = document.createElement('div');
  w.className = 'pz-bg'; w.dataset.testid = 'prize-sheet';
  w.innerHTML = `<div class="pz-card" role="dialog" aria-modal="true" aria-labelledby="pz-h"><div class="pz-show"><canvas aria-hidden="true"></canvas></div><div class="pz-b">
    <h2 id="pz-h">${esc(title(p.name))}</h2><p>${esc(LINES[item] || '')}${p.owner ? ` <b>${p.me ? "It's yours." : `${esc(p.owner)} ${up ? 'has it now' : 'has it'}.`}</b>` : ''}</p>
    <p><b>Only one exists. Win it and it's yours until somebody wins it off you.</b></p>
    ${up ? `<div class="pz-odds" data-testid="prize-odds"><b>1 in ${fmt(v.odds)}</b><span>every hand, spin or roll of ${fmt(v.min)} or more${club ? ' inside the $10 Million Club' : ''}. A bigger bet doesn't help.</span></div>`
      : `<p class="pz-dim">It goes back in the window when its turn comes around.</p>`}
    <p class="pz-dim">It sits by your name, everywhere. You can win one prize a day. It can't be sold for Picky Bucks. Hold'em, the races and the sportsbook don't count.</p>
    <ul class="pz-shelf" aria-label="All the prizes">${v.shelf.map(s => `<li class="${s.owner ? '' : 'is-free'}${Object.values(v.windows).includes(s.item) ? ' is-up' : ''}"><img src="${itemImg(s.item, true)}" alt="${esc(title(s.name))}" loading="lazy">${s.owner ? `<b>${s.me ? 'You' : esc(s.owner)}</b>` : Object.values(v.windows).includes(s.item) ? 'In the window' : 'Not out yet'}</li>`).join('')}</ul>
    <button type="button" class="pz-ok" data-testid="prize-close">Got it</button></div></div>`;
  const t = turntable(w.querySelector('canvas'), item, { drag: true }), shut = modal(w, w.querySelector('.pz-ok'));
  const bye = () => { t.stop(); shut(); };
  w.addEventListener('click', e => { if (e.target === w || e.target.closest('.pz-ok')) bye(); });
  w.addEventListener('keydown', e => { if (e.key === 'Escape') bye(); });
}

// ---------- a win of mine
let showing = false;
const wait = ms => new Promise(r => setTimeout(r, ms));
/** The whole screen: the curtain, the thing itself, your name on it. Resolves when it's put away. */
export function showWin(m, { me = 'you', seen = () => {} } = {}) {
  css(); showing = true;
  const p = pick(m.item), name = title(p?.name || m.item), still = reduced();
  const w = document.createElement('div');
  w.className = 'pz-win'; w.dataset.testid = 'prize-win'; w.dataset.item = m.item;
  w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-label', `You won the ${name}`);
  w.innerHTML = `<div class="pz-back"></div>
    <div class="pz-beam" style="transform:translateX(-50%) rotate(-19deg)"></div><div class="pz-beam" style="transform:translateX(-50%) rotate(19deg)"></div><div class="pz-floor"></div><div class="pz-ped"></div><div class="pz-item"><canvas aria-hidden="true"></canvas></div>
    <div class="pz-c l"></div><div class="pz-c r"></div>
    <div class="pz-top" aria-live="polite"><small>You won what's in the window</small><span class="pz-late">${esc(name)}</span></div>
    <div class="pz-prop pz-late" data-testid="prize-plate"><small>Property of</small>${esc(me)}</div>
    <p class="pz-late">${m.was ? `It used to be ${esc(m.was)}'s. Not anymore.` : m.again ? 'You already had it. Nobody is taking it off you today.' : "You're the first one to ever own it."} It's yours until somebody wins it off you, and everybody can see it by your name.</p>
    <button type="button" class="pz-ok pz-late" data-testid="prize-ok">Take it home</button>`;
  const q = s => w.querySelector(s), t = turntable(q('.pz-item canvas'), m.item, { drag: true }), shut = modal(w, null);
  const late = [...w.querySelectorAll('.pz-late')], beams = [...w.querySelectorAll('.pz-beam')];
  let over; const done = new Promise(r => { over = r; });
  const end = () => { seen(); t.stop(); shut(); showing = false; over(); };
  q('.pz-ok').addEventListener('click', end);
  (async () => {
    if (still) { w.querySelectorAll('.pz-c').forEach(c => c.remove()); late.forEach(x => x.classList.add('is-on')); q('.pz-ok').focus(); seen(); return; }
    unlock();
    beams.forEach((b, i) => b.animate([{ transform: `translateX(-50%) rotate(${i ? 34 : -34}deg)` }, { transform: `translateX(-50%) rotate(${i ? -26 : 26}deg)` }, { transform: `translateX(-50%) rotate(${i ? 15 : -15}deg)` }], { duration: 2600, easing: 'ease-in-out', fill: 'forwards' }));
    // the roll: ticks that close up, about a second and a half, then the curtain goes
    for (let i = 0; i < 16 && w.isConnected; i++) { rollTick(i / 16); await wait(130 - i * 5); }
    await Promise.race([sheet(m.item).catch(() => {}), wait(2500)]);
    if (!w.isConnected) return;
    const go = (s, x) => q(s).animate([{ transform: 'none' }, { transform: `translateX(${x}) scaleX(.55)` }], { duration: 900, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' });
    go('.pz-c.l', '-82%'); go('.pz-c.r', '82%');
    q('.pz-c.l').style.transformOrigin = '0 0'; q('.pz-c.r').style.transformOrigin = '100% 0';
    q('.pz-item').animate([{ transform: 'translateX(-50%) scale(.72)' }, { transform: 'translateX(-50%) scale(1.06)', offset: 0.8 }, { transform: 'translateX(-50%)' }], { duration: 1100, easing: 'cubic-bezier(.2,.8,.3,1)' });
    fanfare();
    await wait(750); late[0].classList.add('is-on');
    late[0].animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'ease-out' });
    await wait(1000);
    const plate = late[1]; plate.classList.add('is-on');
    plate.animate([{ transform: 'translateY(-38vh) scale(2.1) rotate(-7deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.6,0,1,.6)' });
    await wait(290); try { scheduleStop(0, 0.6); } catch (e) { /* no sound */ } winNotes([[0, 0, 0.5], [7, 0.02, 0.5], [12, 0.04, 0.5]]); shake(w, { px: 7, ms: 380 }); navigator.vibrate?.(60);
    seen();
    await wait(350); late.slice(2).forEach(x => x.classList.add('is-on')); q('.pz-ok').focus({ preventScroll: true });
  })();
  return done;
}

/** After every casino_prizes() answer: a win I haven't been shown opens when nothing on screen is still being played out. */
function mineUp(casino) {
  const v = ranks(), m = v?.mine;
  if (!m || showing) return;
  afterReveal('prize', async () => {
    while (midHand() || document.querySelector('.czl,.tx-bg,.cv-cine')) await wait(400);
    if (showing || !ranks()?.mine) return;
    const id = ranks().mine.id;
    const me = v.people?.find(p => p.me)?.name || v.shelf.find(s => s.me)?.owner;
    let told = false;   // once my name is on it: a page that dies before that shows it again
    const over = showWin(m, { me, seen: () => { if (!told) { told = true; casino.rpc('casino_prize_seen', { p_id: id }).catch(() => {}); } } });
    ranks().mine = null;
    await over;
    document.dispatchEvent(new CustomEvent('casino:prize-home', { detail: { item: m.item } }));
    casino.say?.(`${title(pick(m.item)?.name)}. In your name. I want it on record that I hate this.`);
  }, { hand: true });
}
// The server says somebody won (presence.js hears it). It only means "ask": what's true comes from casino_prizes().
let asked = 0, again = 0;
export async function prizeCalled(casino) {
  const gap = 4000 - (Date.now() - asked);   // several at once: one look now, one after the last
  if (gap > 0) { again ||= setTimeout(() => { again = 0; prizeCalled(casino); }, gap + 50); return; }
  asked = Date.now();
  const was = new Map((ranks()?.shelf || []).map(s => [s.item, s.id]));
  const v = await loadRanks(casino);
  if (!v?.prizes || !was.size) return;
  const got = v.shelf.find(s => s.id && s.id !== was.get(s.item) && !s.me);
  if (!got) return;
  const lost = got.was && v.people?.find(p => p.me)?.name === got.was;
  casino.notify({ key: 'prize-won', text: `${got.owner} just won ${lost ? `your ${title(got.name).toLowerCase()}` : got.name}`, kind: 'reward', ttl: 6000, testid: 'prize-notice',
    action: { label: 'Look', testid: 'prize-look', run: () => openPrize(got.item) } });
}
export function startPrizes(casino) {
  document.addEventListener('casino:ranks', () => mineUp(casino));
}
