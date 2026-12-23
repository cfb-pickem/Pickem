// js/casino/coronation.js: A NEW LORD HAS RISEN (Charlie, 2026-12-12).
//
// The latest player to cross 1,000,000 Picky Bucks takes the crown (Postgres,
// casino_lord / casino_lord_reigns). Every player sees the coronation once per
// reign: the shell finds lord.seen === false in casino_status (polled, so the
// people in the casino at that moment see it within seconds) and calls show();
// closing it calls casino_lord_seen(reign).
//
// The biggest moment on the site, on purpose, played once: Picky crowned in the
// gold vault (a rendered clip behind it), the screen flashing (2 flashes a second,
// under the 3-per-second photosensitive limit, WCAG 2.3.1, and only for the first
// 4 seconds), JACKPOT slamming in, a crown dropping onto the name, coins raining,
// screen shake, a siren and bells (after any tap, or on the next tap if the
// browser blocked it), long phone buzzes. About 7 seconds, then the dismiss
// button. With prefers-reduced-motion: no flashing, no shake, no rain.
// No em dashes in any copy.

import { FX, celebrate, shake as fxShake } from './fx.js';
import { backdropClip } from './vegas.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US');

const CSS = `
.czl{position:fixed;inset:0;z-index:400;display:flex;align-items:center;justify-content:center;padding:1rem;overflow:hidden;
  background:var(--cz-bg,#0c0f0d);animation:czlIn .25s ease-out both}
.czl.is-leaving{animation:czlOut .45s ease-in forwards}
.czl-flash{position:absolute;inset:0;pointer-events:none;opacity:0;animation:czlFlash 1s steps(1,end) 0s 4}
.czl-stage{position:relative;width:100%;max-width:30rem;max-height:calc(100dvh - 2rem);overflow-y:auto;text-align:center}
.czl-jackpot{font:600 clamp(3rem,17vw,5.5rem)/.95 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;margin:0;
  color:var(--cz-brass-hi,#dfbd6e);text-shadow:0 1px 1px rgba(0,0,0,.8);animation:czlSlam .55s cubic-bezier(.2,1.6,.35,1) .15s both}
.czl-kicker{font:500 clamp(.95rem,4.6vw,1.25rem)/1.15 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6);
  margin:.5rem 0 2rem;text-shadow:0 1px 1px rgba(0,0,0,.8);animation:czlUp .45s ease-out .75s both}
.czl-plate{position:relative;display:inline-block;max-width:100%;padding:1rem 1.25rem .75rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  animation:czlPlate .8s 1s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes czlPlate{from{opacity:0;transform:perspective(700px) rotateX(38deg) translate3d(0,40px,0) scale(.86)}to{opacity:1;transform:none}}
.czl .cz-fx{z-index:3}
.czl-crown{position:absolute;left:50%;top:-1.9rem;width:3rem;height:2.1rem;color:var(--cz-brass,#c9a24a);transform:translateX(-50%);
  animation:czlCrown 1s 1.5s both;animation-timing-function:var(--cz-spring,cubic-bezier(.3,1.5,.5,1))}
.czl-crown svg{display:block;width:100%;height:100%}
.czl-name{font:600 clamp(1.5rem,7.4vw,2.25rem)/1.1 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);overflow-wrap:anywhere}
.czl-title{font:500 .72rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin-top:.5rem}
.czl-text{color:var(--cz-ivory,#efe8d6);font:400 1rem/1.45 'Roboto',sans-serif;margin:1rem .25rem 0;text-shadow:0 1px 1px rgba(0,0,0,.8);animation:czlUp .45s ease-out 2.4s both}
.czl-text b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.czl-ok{margin-top:1rem;width:100%;min-height:50px;border-radius:var(--cz-r-sm,6px);border:0;cursor:pointer;color:#17130a;
  font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;background:var(--cz-brass,#c9a24a);animation:czlUp .4s ease-out both}
.czl-ok:active{background:var(--cz-brass-lo,#a8863a)}
.czl-ok[hidden]{display:none}

/* the Lord's flair in the casino: a tag under the room name and a brass hairline on the header */
.czl-chip{display:none;align-items:center;gap:.25rem;margin-top:.25rem;padding:.1rem .35rem;border-radius:4px;width:max-content;max-width:100%;
  font:500 .62rem/1.4 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
body.cz-lord .czl-chip{display:inline-flex}
body.cz-lord .cz-hero{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
@media (max-width:480px){
  body.cz-lord .cz-hero{grid-template-areas:"picky title bal" "picky chip bal" "says says says";row-gap:.25rem}
  body.cz-lord .cz-title{align-self:end}
  .czl-chip{grid-area:chip;align-self:start;margin-top:0}
  body.cz-lord.cz-diamond .czd-title-chip{display:none}
}

@keyframes czlIn{from{opacity:0}to{opacity:1}}
@keyframes czlOut{to{opacity:0}}
@keyframes czlFlash{0%{opacity:.5;background:#8e2626}25%{opacity:0}50%{opacity:.45;background:#c9a24a}75%{opacity:0}100%{opacity:0}}
@keyframes czlSlam{0%{transform:scale(4) rotate(-6deg);opacity:0}100%{transform:scale(1) rotate(0);opacity:1}}
@keyframes czlUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@keyframes czlCrown{0%{transform:translate(-50%,-70vh) rotate(-30deg);opacity:0}60%{opacity:1}100%{transform:translate(-50%,0) rotate(0)}}
@media (prefers-reduced-motion:reduce){
  .czl,.czl-flash,.czl-jackpot,.czl-kicker,.czl-plate,.czl-crown,.czl-text,.czl-ok{animation:none!important}
  .czl-flash{display:none}
}
`;

function injectOnce() {
  if (document.getElementById('casino-coronation-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-coronation-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---------------------------------------------------------------- sound: siren + bells
function playAlarm() {
  try {
    if (localStorage.getItem('cfb-slots-sound') === '0') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = new AC();
    if (c.state === 'suspended') c.resume().catch(() => {});
    const out = c.createGain();
    out.gain.value = 0.13;
    out.connect(c.destination);
    const t0 = c.currentTime + 0.05;
    // the siren: a two-tone wail for 3.6 s
    const sir = c.createOscillator(); const sg = c.createGain();
    sir.type = 'sawtooth';
    for (let i = 0; i < 9; i++) {
      sir.frequency.setValueAtTime(i % 2 ? 620 : 930, t0 + i * 0.4);
      sir.frequency.linearRampToValueAtTime(i % 2 ? 930 : 620, t0 + i * 0.4 + 0.38);
    }
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
    sg.gain.setValueAtTime(0.0001, t0); sg.gain.exponentialRampToValueAtTime(0.5, t0 + 0.05);
    sg.gain.setValueAtTime(0.5, t0 + 3.4); sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 3.7);
    sir.connect(lp).connect(sg).connect(out);
    sir.start(t0); sir.stop(t0 + 3.8);
    // the bells: a jackpot run, over and over
    const bell = (t, f, len, peak) => {
      const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
      o.type = 'triangle'; o2.type = 'sine'; o.frequency.value = f; o2.frequency.value = f * 2.76;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); o2.connect(g); g.connect(out);
      o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
    };
    for (let k = 0; k < 6; k++) [1046.5, 1318.5, 1568, 2093].forEach((f, i) => bell(t0 + 0.3 + k * 0.55 + i * 0.07, f, 0.35, 0.55));
    for (let i = 0; i < 40; i++) bell(t0 + 3.6 + i * 0.06 + Math.random() * 0.04, 1800 + Math.random() * 2600, 0.18, 0.3);
    [523.25, 659.25, 783.99, 1046.5].forEach(f => bell(t0 + 6.2, f, 1.8, 0.55));
    setTimeout(() => c.close().catch(() => {}), 9000);
  } catch (e) { /* silence */ }
}

function alarmSoon() {
  // Browsers only let audio start from a tap. Already tapped this page: now. Otherwise on the next tap.
  if (!navigator.userActivation || navigator.userActivation.hasBeenActive) { playAlarm(); return; }
  addEventListener('pointerdown', playAlarm, { once: true, capture: true });
}

function buzz(p) { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(p); } catch (e) { /* none */ } }

// The money: a canvas particle system (fx.js), not a pile of DOM nodes.
function party(el, stage) {
  if (reduced()) return null;
  const fx = new FX(el, { z: 3, size: { width: innerWidth, height: innerHeight } });
  const W = innerWidth, H = innerHeight;
  const at = (sel, dy = 0.5) => { const r = stage.querySelector(sel)?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height * dy] : [W / 2, H * 0.4]; };
  setTimeout(() => { const [x, y] = at('.czl-jackpot'); celebrate(fx, x, y, { coins: 34, confetti: 90, sparks: 60 }); }, 620);
  setTimeout(() => {
    const [x, y] = at('.czl-crown', 0.6);
    fx.burst('ring', x, y, 1, { r1: Math.max(W, H) * 0.6, width: 10 });
    fx.burst('spark', x, y, 46, { speed: 900, spread: Math.PI * 2 });
    fx.burst('glint', x, y, 8, { scale: 2.4, life: .9 });
  }, 2300);
  fx.emit('coin', { x: -20, y: -40, w: W + 40, h: 1 }, { rate: 34, ms: 4600, delay: 700, rain: true, ground: H - 18, life: 3.4 });
  fx.emit('confetti', { x: -20, y: -30, w: W + 40, h: 1 }, { rate: 26, ms: 5200, delay: 900, rain: true, colors: ['#facc15', '#fde68a', '#ffffff', '#ef4444', '#f59e0b'] });
  setTimeout(() => { const [x, y] = at('.czl-plate'); const r = stage.querySelector('.czl-plate')?.getBoundingClientRect(); fx.emit('glint', { x: x - (r?.width || 200) / 2, y: y - (r?.height || 80) / 2, w: r?.width || 200, h: r?.height || 80 }, { rate: 6, color: '#fff7c2', scale: 1.3 }); }, 2000);
  return fx;
}

export function coronationHtml(lord) {
  const me = !!(lord && lord.is_me);
  const back = !!lord && lord.name === 'Chuck P';   // the old king himself: he's back, nobody has fallen
  return `<div class="czl" role="dialog" aria-modal="true" aria-labelledby="czl-h" data-testid="casino-coronation">
    <div class="czl-flash" aria-hidden="true"></div>
    <div class="czl-stage">
      <h2 class="czl-jackpot" id="czl-h">Jackpot</h2>
      <div class="czl-kicker" data-testid="casino-coronation-kicker">${back ? (me ? 'You are the Lord again' : 'The king is back') : me ? 'You are the new Lord' : 'A new Lord has risen'}</div>
      <div class="czl-plate">
        <div class="czl-crown" aria-hidden="true"><svg viewBox="0 0 48 34"><path d="M3 9l10 10L24 3l11 16 10-10-4 21H7z" fill="currentColor"/></svg></div>
        <div class="czl-name" data-testid="casino-coronation-name">${esc(lord && lord.name)}</div>
        <div class="czl-title">Lord of the Losers Casino</div>
      </div>
      <p class="czl-text">${me
        ? `You hit <b>${fmt(lord.balance)}</b> Picky Bucks${back ? ' and took your crown back. Picky serves you again,' : '. Chuck P has fallen. Picky serves you now,'} and every broke loser in here has to certify that <b>you</b> are the smartest CFB Genius they have ever met.`
        : `<b>${esc(lord && lord.name)}</b> hit <b>${fmt(lord && lord.balance)}</b> Picky Bucks and took ${back ? 'his crown back. The king has returned, and the reload statement is about him again.' : 'the crown. Chuck P is a fallen king. From now on the reload statement is about the new Lord.'}`}</p>
      <button type="button" class="czl-ok" data-testid="casino-coronation-ok" hidden>${me ? 'Take the throne' : 'Long live the Lord'}</button>
    </div>
  </div>`;
}

let open = false;
// Show the coronation; onDone runs when they close it.
export function showCoronation(lord, onDone) {
  if (open || !lord) return;
  open = true;
  injectOnce();
  const wrap = document.createElement('div');
  wrap.innerHTML = coronationHtml(lord);
  const el = wrap.firstElementChild;
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  backdropClip(el, 'crown');   // Picky crowned in the gold vault (pre-rendered)
  const stage = el.querySelector('.czl-stage');
  const ok = el.querySelector('.czl-ok');
  const calm = reduced();
  const shake = () => { if (!calm) fxShake(stage, { px: 12, ms: 560, rot: 1.4 }); };
  let fx = null;
  if (!calm) {
    setTimeout(shake, 600);     // JACKPOT lands
    setTimeout(shake, 2250);    // the crown lands
    fx = party(el, stage);
  }
  buzz(calm ? 300 : [500, 150, 500, 150, 900, 250, 1400]);
  alarmSoon();
  setTimeout(() => { ok.hidden = false; ok.focus({ preventScroll: true }); }, calm ? 1500 : 7000);
  ok.addEventListener('click', () => {
    el.classList.add('is-leaving');
    setTimeout(() => { fx?.destroy(); el.remove(); document.body.style.overflow = ''; open = false; }, calm ? 0 : 420);
    if (onDone) onDone();
  }, { once: true });
}

// The Lord's own flair (crown chip, gold frame) while they hold the crown.
export function setLordFlair(on) {
  injectOnce();
  document.body.classList.toggle('cz-lord', !!on);
}
