// js/casino/travel.js: getting from one room to another (Charlie, 2026-12-23: "make it more fun
// when switching from room to room").
//
// Every trip has its own short scene, there and back:
//   Las Vegas       the jet over the Strip          High Roller Room   the velvet drapes close, then part
//   Evil Picky's    the elevator, a long way down   $10 Million Club   the vault door rolls away
//   $100 Million Club   the platinum gates
//   bowl rooms      a wipe in the bowl's colors, Picky in costume, the score
// A room change reloads the page (every game starts fresh in the right room), so the scene covers
// the reload: the tap starts it, sessionStorage carries it over, the small script at the top of
// casino.html's <body> puts it back at the same moment, and shell.js calls arrive() once the room
// is up. About 2 seconds the first time, about 1 after that. A tap ends it, nothing keeps it past
// MAX_MS, and it never plays over a hand (the server refuses a room change with chips down; a bowl
// room skips the wipe). Display only. Reduced motion: a still card that fades. Pictures come from
// img/cine; one that doesn't load leaves the color behind it.
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
const KEY = 'cz-travel', SEEN = 'cz-travel-seen';
const COVER_MS = 480;                                 // the page is fully covered by then: safe to reload
const FULL = { hold: 1300, in: 650 }, SHORT = { hold: 700, in: 400 };
export const MAX_MS = 5000;   // from the tap: on a bad signal the page's own loading card takes over

// Velvet: deep folds. highroller.js hangs the same drapes.
export const FOLDS = 'repeating-linear-gradient(90deg,#2a0409 0,#5e0d18 9px,#8a1424 15px,#5e0d18 21px,#2a0409 30px)';

const ROOMS = {
  main: { sign: "Picky's Losers Casino", kick: 'Back to the main floor' },
  high: { sign: 'High Roller Room', kick: 'The rope lifts' },
  vegas: { sign: "Picky's Casino Las Vegas", kick: 'Wheels up' },
  evil: { sign: "Evil Picky's Casino", kick: 'Going down' },
  tenm: { sign: 'The $10 Million Club', kick: 'Members only' },
  club100: { sign: 'The $100 Million Club', kick: 'Your Excellency' },
};
const SCENE_OF = { vegas: 'jet', high: 'drapes', evil: 'lift', tenm: 'vault', club100: 'gates' };
const ART = { jet: ['flyover', 'jet'], drapes: [], lift: ['evil-lobby', 'floor'], vault: ['gold-vault-door', 'penthouse', 'floor'] };

// What Picky says once you're in.
const LINES = {
  high: ['The drapes are velvet, the chairs are leather, the losses are the same.', 'No limit in here. Mostly on how sorry I feel for you.'],
  vegas: ['Wheels down in Las Vegas. The pilot would like a tip. So would I.', 'Welcome back to the Strip. Your suite is ready. Your luck is still on standby.'],
  evil: ['Bottom floor. He kept your chair warm. The rope is still on it.', 'You came back down here on purpose. He loves that about you.'],
  tenm: ['Welcome back to the Club. Wipe your feet. Twice.', 'The vault let you in. The dealer has concerns.'],
  club100: ['Your Excellency. The usual throne?', 'The gates know your walk by now.'],
  'main:club100': ['Main floor. Please don\'t touch anything, it might be cheap.'],
  'main:vegas': ['Home from Vegas. The ice machine is still broken.'],
  'main:high': ["Back on this side of the rope, with the rest of the losers."],
  'main:evil': ["You made it back upstairs. He says see you soon."],
  'main:tenm': ['Slumming it on the main floor. The chips are plastic here.'],
};
export function arrivalLine(t) {
  const l = t && LINES[t.to === 'main' ? `main:${t.from}` : t.to];
  return l ? l[Math.floor(Math.random() * l.length)] : null;
}

const art = f => `url('${new URL(`../../img/cine/${f}.webp`, import.meta.url).href}')`;
const sign = (r, kick = r.kick) => `<div class="czt-sign"><small>${esc(kick)}</small><b>${esc(r.sign)}</b></div>`;

function sceneHtml(kind, back, r) {
  if (kind === 'jet') {
    return `<i class="czt-plate" style="background-image:${art('flyover')}"></i><i class="czt-scrim"></i><i class="czt-cloud a"></i><i class="czt-cloud b"></i>
      <span class="czt-jet"><i style="background-image:${art('jet')}"></i></span>${sign(r, back ? 'Flying you home' : r.kick)}`;
  }
  if (kind === 'drapes') return `<i class="czt-drape l"></i><i class="czt-drape r"></i>${sign(r, back ? 'Mind the rope' : r.kick)}`;
  if (kind === 'gates') return `<i class="czt-door l"></i><i class="czt-door r"></i>${sign(r, back ? 'Mind the carpet' : r.kick)}`;
  if (kind === 'lift') {
    const floors = ['L', 'B1', 'B2', 'B3', 'B13', 'B66', 'B666'];
    if (back) floors.reverse();
    return `<i class="czt-plate" style="background-image:${art(back ? 'floor' : 'evil-lobby')}"></i><i class="czt-door l"></i><i class="czt-door r"></i>
      <div class="czt-lift"><i class="czt-arrow"></i><span><em>${floors.map(f => `<b>${f}</b>`).join('')}</em></span></div>${sign(r, back ? 'Going up' : r.kick)}`;
  }
  return `<i class="czt-plate" style="background-image:${art(back ? 'floor' : 'penthouse')}"></i><i class="czt-wall"></i>
    <span class="czt-vault"><i style="background-image:${art('gold-vault-door')}"></i></span>${sign(r, back ? 'Mind the door' : r.kick)}`;
}

// The scene picks up where the last page left it: every delay runs from the tap (--e = ms since).
const at = d => `calc(${d} - var(--e,0ms))`;
const CSS = `
.czt{--k:1;--in:.65s;position:fixed;inset:0;z-index:500;overflow:hidden;cursor:pointer;color:#efe8d6;-webkit-tap-highlight-color:transparent}
.czt.is-short{--k:.55;--in:.4s}
.czt *{pointer-events:none}
.czt i,.czt span{position:absolute;display:block}
.czt-plate{inset:-4%;background:#0b0d1f center/cover no-repeat}
.czt-sign{position:absolute;left:1rem;right:1rem;text-align:center;animation:cztSign calc(var(--k)*.45s) ease-out both ${at('0s')}}
.czt-sign small{display:block;margin-bottom:.35rem;font:500 .8rem/1 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#efe8d6}
.czt-sign b{display:block;font:600 clamp(1.6rem,8vw,2.6rem)/1.05 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#dfbd6e;text-shadow:0 1px 2px rgba(0,0,0,.85);text-wrap:balance}
.czt.is-full::after{content:'Tap to skip';position:absolute;left:0;right:0;bottom:calc(.9rem + env(safe-area-inset-bottom));text-align:center;font:400 .75rem/1 'Roboto',sans-serif;color:rgba(239,232,214,.6)}
.czt.is-in::after{content:none}
.czt.is-in{animation:cztGone calc(var(--in)*.6) ease-in calc(var(--in)*.4) forwards}
.czt.is-in .czt-sign{animation:cztGone calc(var(--in)*.4) ease-in forwards}
/* the jet over the Strip */
.czt-jet-s{background:#0b0d1f;animation:cztFade .25s ease-out both ${at('0s')}}
.czt-jet-s .czt-plate{animation:cztPan 7s linear both ${at('0s')}}
.czt-jet-s.is-back .czt-plate{animation-name:cztPanB}
.czt-jet{left:50%;top:25%;width:min(78vw,34rem);aspect-ratio:3/1;margin-left:calc(min(78vw,34rem)/-2);animation:cztFly calc(var(--k)*1.1s) cubic-bezier(.2,.7,.3,1) both ${at('0s')}}
.czt-jet i{inset:0;background:center/contain no-repeat;clip-path:inset(0 0 13% 0);animation:cztBob 2.4s ease-in-out infinite ${at('0s')}}
.czt-jet-s.is-back .czt-jet{animation-name:cztFlyB}
.czt-jet-s.is-back .czt-jet i{transform:scaleX(-1);animation:none ${at('0s')}}
.czt-cloud{width:70vw;height:11vh;border-radius:50%;background:radial-gradient(closest-side,rgba(226,220,240,.34),transparent);animation:cztCloud 2.6s linear infinite ${at('0s')}}
.czt-cloud.a{top:36%}.czt-cloud.b{top:18%;width:45vw;height:7vh;animation-duration:3.6s}
.czt-jet-s.is-back .czt-cloud{animation-direction:reverse}
.czt-scrim{left:0;right:0;bottom:0;height:45%;background:linear-gradient(transparent,rgba(5,6,16,.85) 55%)}
.czt-jet-s .czt-sign{bottom:12%}
.czt-jet-s.is-in .czt-jet{animation:cztAway var(--in) ease-in forwards;animation-delay:0s}
.czt-jet-s.is-back.is-in .czt-jet{animation-name:cztAwayB}
/* the drapes */
.czt-drape{top:0;bottom:0;width:51%;background:linear-gradient(90deg,rgba(0,0,0,.45),transparent 30%,rgba(0,0,0,.4)),${FOLDS};background-size:auto,60px 100%;animation:cztShutL calc(var(--k)*.6s) cubic-bezier(.4,0,.2,1) both ${at('0s')}}
.czt-drape.l{left:0;border-right:4px solid #b8892b}
.czt-drape.r{right:0;border-left:4px solid #b8892b;animation-name:cztShutR}
/* on the way out it drops from the ceiling and goes back up */
.czt-drapes-s.is-back .czt-drape.l{width:100%;border-right:0;border-bottom:4px solid #b8892b;animation-name:cztDrop}
.czt-drapes-s.is-back .czt-drape.r{display:none}
/* a brass plaque: the seam doesn't run through the name */
.czt-drapes-s .czt-sign,.czt-lift-s .czt-sign,.czt-gates-s .czt-sign{left:50%;right:auto;width:max-content;max-width:calc(100vw - 3rem);transform:translateX(-50%);padding:1rem 1.4rem;border:1px solid rgba(201,162,74,.6);border-radius:10px;background:#131815;animation-name:cztPlaque}
.czt-drapes-s .czt-sign{top:42%;animation-delay:${at('var(--k)*.4s')}}
.czt-drapes-s.is-in,.czt-lift-s.is-in,.czt-gates-s.is-in{animation-duration:calc(var(--in)*.35);animation-delay:calc(var(--in)*.65)}
.czt.is-in .czt-drape.l,.czt.is-in .czt-door.l{animation:cztOpenL var(--in) cubic-bezier(.6,0,.4,1) forwards;animation-delay:0s}
.czt-drapes-s.is-back.is-in .czt-drape.l{animation-name:cztLift}
.czt.is-in .czt-drape.r,.czt.is-in .czt-door.r{animation:cztOpenR var(--in) cubic-bezier(.6,0,.4,1) forwards;animation-delay:0s}
/* the elevator */
.czt-lift-s .czt-plate{animation:cztLate calc(var(--k)*.5s) step-end both ${at('0s')}}
.czt-door{top:0;bottom:0;width:50.5%;background:linear-gradient(90deg,rgba(0,0,0,.35),transparent 12%,transparent 88%,rgba(0,0,0,.45)),repeating-linear-gradient(90deg,#2b2a2c 0 3px,#323134 3px 6px);animation:cztShutL calc(var(--k)*.55s) cubic-bezier(.5,0,.3,1) both ${at('0s')}}
.czt-door.l{left:0;border-right:2px solid #0a0a0b}
.czt-door.r{right:0;border-left:2px solid #0a0a0b;animation-name:cztShutR}
.czt-lift{position:absolute;left:50%;top:24%;display:flex;align-items:center;gap:.6rem;transform:translateX(-50%);padding:.45rem .9rem;border:2px solid #57504a;border-radius:6px;background:#0b0708;animation:cztFade calc(var(--k)*.3s) ease-out both ${at('var(--k)*.3s')}}
.czt-lift i.czt-arrow{position:static;border:.5rem solid transparent;border-top:.75rem solid #e0523f;border-bottom:0}
.czt-lift-s.is-back .czt-arrow{transform:rotate(180deg)}
.czt-lift span{position:relative;height:2.6rem;min-width:5.2rem;overflow:hidden}
.czt-lift em{display:block;font-style:normal;transform:translateY(-15.6rem);animation:cztFloors calc(var(--k)*1.2s) steps(6,end) both ${at('var(--k)*.35s')}}
.czt-lift b{display:block;height:2.6rem;text-align:center;font:600 2.2rem/2.6rem 'Oswald',sans-serif;color:#ff6a50;font-variant-numeric:tabular-nums}
.czt-lift-s .czt-sign{top:46%;animation-delay:${at('var(--k)*.35s')}}
.czt.is-in .czt-lift{animation:cztGone calc(var(--in)*.4) ease-in forwards;animation-delay:0s}
/* the $100 Million Club's gates: platinum bars, midnight behind them */
.czt-gates-s .czt-door{background:linear-gradient(180deg,transparent 0 6%,#8d879c 6% 7%,transparent 7% 92%,#8d879c 92% 93%,transparent 93%),repeating-linear-gradient(90deg,#120f1f 0 15px,#6f6a80 15px 17px,#f4f2f7 17px 20px,#8d879c 20px 22px)}
.czt-gates-s .czt-door.l{border-right:4px solid #f4f2f7}.czt-gates-s .czt-door.r{border-left:4px solid #f4f2f7}
.czt-gates-s .czt-sign{top:40%;border-color:#d9d6e3;background:#4b2a78;animation-delay:${at('var(--k)*.35s')}}.czt-gates-s .czt-sign b{color:#f4f2f7}
/* the vault */
.czt-vault-s{background:#08080b;animation:cztFade .25s ease-out both ${at('0s')}}
.czt-wall{inset:0;background:radial-gradient(circle at 50% 40%,#23202a 0,#0c0b10 65%)}
.czt-vault{--w:min(76vw,46vh);left:50%;top:40%;width:var(--w);height:var(--w);margin:calc(var(--w)/-2) 0 0 calc(var(--w)/-2);animation:cztSlam calc(var(--k)*.5s) cubic-bezier(.3,1.3,.5,1) both ${at('0s')}}
.czt-vault i{inset:0;background:center/contain no-repeat;animation:cztDial calc(var(--k)*1.4s) cubic-bezier(.5,0,.3,1) both ${at('var(--k)*.3s')}}
.czt-vault-s .czt-sign{bottom:15%}
.czt-vault-s.is-back .czt-vault{animation-name:cztRoll}
.czt.is-in .czt-vault{animation:cztRollOff var(--in) cubic-bezier(.5,0,.6,1) forwards;animation-delay:0s}
.czt.is-in .czt-wall{animation:cztGone calc(var(--in)*.5) ease-in forwards;animation-delay:0s}
.czt-vault-s.is-in .czt-plate,.czt-lift-s.is-in .czt-plate{animation:cztZoom var(--in) ease-in forwards;animation-delay:0s}
/* the bowl wipe */
.czt-bowl-s{--in:.32s;display:grid;place-content:center;justify-items:center;gap:.6rem;padding:1rem;text-align:center;animation:cztWipe .32s cubic-bezier(.3,0,.2,1) both;
  background:repeating-linear-gradient(90deg,transparent 0 calc(10vw - 2px),rgba(255,255,255,.16) calc(10vw - 2px) 10vw),linear-gradient(180deg,var(--a),var(--b))}
.czt-bowl-s .czt-sign{position:static}
.czt-bowl-s .czt-sign b{color:#fff}
.czt-bowl-s .czt-pk{position:static;width:150px;height:100px;animation:cztHop .5s cubic-bezier(.3,1.5,.5,1) .15s both}
.czt-bowl-s .czt-pk svg{width:100%;height:100%}
.czt-bowl-s p{margin:0;font:600 1.15rem/1.2 'Oswald',sans-serif;letter-spacing:.02em;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px rgba(0,0,0,.6)}
.czt-bowl-s.is-in{animation:cztWipeOff .32s cubic-bezier(.6,0,.7,1) forwards;animation-delay:0s}
.czt-bowl-s.is-in .czt-sign{animation:none}
@keyframes cztFade{from{opacity:0}}
@keyframes cztGone{to{opacity:0}}
@keyframes cztLate{from{opacity:0}}
@keyframes cztSign{from{opacity:0;transform:translateY(12px)}}
@keyframes cztZoom{to{transform:scale(1.22)}}
@keyframes cztPan{from{transform:scale(1.18) translateX(5%)}to{transform:scale(1.18) translateX(-5%)}}
@keyframes cztPanB{from{transform:scale(1.18) translateX(-5%)}to{transform:scale(1.18) translateX(5%)}}
@keyframes cztFly{from{transform:translate(-115vw,12vh) rotate(-7deg)}}
@keyframes cztFlyB{from{transform:translate(115vw,-6vh) rotate(-4deg)}}
@keyframes cztBob{50%{transform:translateY(-7px)}}
@keyframes cztAway{to{transform:translate(115vw,-14vh) rotate(-9deg)}}
@keyframes cztAwayB{to{transform:translate(-115vw,10vh) rotate(-5deg)}}
@keyframes cztCloud{from{transform:translateX(110vw)}to{transform:translateX(-80vw)}}
@keyframes cztShutL{from{transform:translateX(-102%)}}
@keyframes cztShutR{from{transform:translateX(102%)}}
@keyframes cztDrop{from{transform:translateY(-102%)}}
@keyframes cztLift{to{transform:translateY(-102%)}}
@keyframes cztPlaque{from{opacity:0;transform:translateX(-50%) translateY(12px)}}
@keyframes cztOpenL{to{transform:translateX(-102%)}}
@keyframes cztOpenR{to{transform:translateX(102%)}}
@keyframes cztFloors{from{transform:translateY(0)}to{transform:translateY(-15.6rem)}}
@keyframes cztSlam{from{transform:scale(1.7);opacity:0}}
@keyframes cztDial{0%{transform:rotate(0)}35%{transform:rotate(130deg)}65%{transform:rotate(40deg)}100%{transform:rotate(220deg)}}
@keyframes cztRoll{from{transform:translateX(-110vw) rotate(-320deg)}}
@keyframes cztRollOff{to{transform:translateX(-110vw) rotate(-320deg)}}
@keyframes cztWipe{from{transform:translateX(100%)}}
@keyframes cztWipeOff{to{transform:translateX(-100%)}}
@keyframes cztHop{from{transform:translateY(40px) scale(.7)}}
.czt.is-still *{animation:none!important}
.czt.is-still{animation:cztFade .2s ease-out both!important}
.czt.is-still.is-in{animation:cztGone .25s ease-in forwards!important}
`;

function addCss() {
  if (document.getElementById('czt-css')) return;
  const s = document.createElement('style');
  s.id = 'czt-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN) || '{}') || {}; } catch (e) { return {}; } };
function mark(k) { try { localStorage.setItem(SEEN, JSON.stringify({ ...seen(), [k]: 1 })); } catch (e) { /* private mode: the long one again */ } }

const cls = (kind, { back = false, full = false } = {}) =>
  `czt czt-${kind}-s ${back ? 'is-back' : ''} ${full ? 'is-full' : 'is-short'} ${reduced() ? 'is-still' : ''}`;

function overlay(html) {
  addCss();
  const w = document.createElement('div');
  w.innerHTML = html;
  const el = w.firstElementChild;
  document.body.appendChild(el);
  const end = () => el.remove();
  el.addEventListener('click', end);
  setTimeout(end, MAX_MS);
  return el;
}

function start(from, to, full = !seen()[`${from}>${to}`]) {
  const kind = SCENE_OF[to === 'main' ? from : to] || 'drapes', back = to === 'main';
  const html = `<div class="${cls(kind, { back, full })}" data-testid="casino-travel" data-to="${to}" role="status" aria-label="${esc(ROOMS[to].sign)}">${sceneHtml(kind, back, ROOMS[to])}</div>`;
  return { el: overlay(html), html, from, to, full, at: Date.now() };
}

// Hand the scene to the page that's about to load. Skipped (tapped away) or no storage: it just loads.
function carryOver({ el, html, from, to, full, at }) {
  mark(`${from}>${to}`);
  if (el.isConnected) {
    try { sessionStorage.setItem(KEY, JSON.stringify({ html, css: CSS, from, to, full, at, max: MAX_MS })); } catch (e) { /* no scene on the other side */ }
  }
  location.reload();
}

let going = false;
/** Change rooms: go() is the server call. Throws what it throws, with the scene taken down. */
export async function travel(from, to, go) {
  if (going) return;
  going = true;
  const t = start(from, to);
  try { await go(); } catch (e) { t.el.remove(); going = false; throw e; }
  if (t.el.isConnected) await wait(t.at + COVER_MS - Date.now());
  carryOver(t);
}

/** After a long scene of its own (the first trip to Vegas, the heist, the vault): straight to the room. */
export function land(from, to) {
  const t = start(from, to, false);
  t.at -= COVER_MS;   // no page to cover up first
  t.el.style.setProperty('--e', `${COVER_MS}ms`);
  carryOver(t);
}

/** The trip this page load is the end of, or null. */
export const arriving = () => window.__czTravel || null;

/** The room is up: end the scene. now: something else needs the screen. */
export async function arrive({ now = false } = {}) {
  const t = window.__czTravel;
  if (!t) return;
  window.__czTravel = null;
  history.scrollRestoration = 'auto';
  const beat = t.full ? FULL : SHORT, still = t.el.classList.contains('is-still');
  if (now) { t.el.remove(); return; }
  if (t.el.isConnected) await wait(t.at + beat.hold - Date.now());
  document.body.classList.add('czt-arrived');
  setTimeout(() => document.body.classList.remove('czt-arrived'), 3000);
  t.el.classList.add('is-in');
  setTimeout(() => t.el.remove(), still ? 260 : beat.in + 30);
}

/** A bowl room: same page, so just the wipe. paint() runs while the screen is covered. */
export async function bowlWipe({ key, a, b, picky, kick, sign: name, score }, go, paint) {
  if (going) return;
  going = true;
  const first = !seen()[key];
  const el = overlay(`<div class="${cls('bowl', { full: false })}" style="--a:${esc(a)};--b:${esc(b)}" data-testid="casino-travel" data-to="bowl" role="status" aria-label="${esc(name)}">
    <i class="czt-pk">${picky}</i>${sign({ sign: name }, kick)}${score ? `<p>${esc(score)}</p>` : ''}</div>`);
  const at = Date.now();
  try {
    await go();
    if (el.isConnected) await wait(at + 340 - Date.now());
    paint();
    mark(key);
    if (el.isConnected) await wait(at + (first ? 1250 : 750) - Date.now());
    el.classList.add('is-in');
    setTimeout(() => el.remove(), 340);
  } catch (e) { el.remove(); throw e; } finally { going = false; }
}

/** The pictures for a room the player can walk into, fetched while nothing is going on. */
const warmed = new Set();
export function warm(room) {
  if (reduced() || warmed.has(room) || navigator.connection?.saveData) return;
  warmed.add(room);
  setTimeout(() => (ART[SCENE_OF[room]] || []).forEach(f => { new Image().src = art(f).slice(5, -2); }), 4000);
}
