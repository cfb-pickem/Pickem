// js/casino/margin.js: Margin Call (Charlie, 2026-12-26). Somebody who had 10,000,000 or more on this run and hits true zero gets one
// hand of blackjack. Win: exactly 10,000,000, back in the club. Push: deal again. Lose: still zero, nothing owed, and every
// refill from then on is 5,000 ("your rich friends bailed you out"). Postgres decides all of it (casino_margin_*): the page shows
// the offer, the odds and the cards. The hand survives a reload, a dropped signal or a second phone: it's the same row.
// Off: tools/casino/friends.sh off margin.
import { till } from './hold.js';
import { handTotal, isSoft, cardLabel, cardRank, cardSuit, isRed, RANKS, SUITS } from './blackjackLogic.js';

const fmt = n => Number(n || 0).toLocaleString('en-US');
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, still() ? ms / 2 : ms));
export const BAILED = 'Your rich friends bailed you out';
/** Pure: what the refill box says, by how much this player gets. */
export const refillLine = n => (n > 1000 ? `${BAILED}. They'll cover ${fmt(n)}` : `Picky will spot you ${fmt(n)}`);

const BALL = '<ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/><ellipse cx="42" cy="28" rx="18" ry="6" fill="#a7622a" opacity=".55"/><path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/><rect x="56" y="35" width="8" height="11" rx="1.5" fill="#f5efe4"/><path d="M52 38.500h16M52 42.500h16" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>';
const EYES = '<circle cx="48" cy="26" r="6.500" fill="#fff"/><circle cx="73" cy="26" r="6.500" fill="#fff"/><circle cx="49" cy="27" r="2.700" fill="#111"/><circle cx="74" cy="27" r="2.700" fill="#111"/>';
// Picky on the trading desk: sleeves up, a phone in each hand, the chart behind him going the way it went.
const DESK = `<svg viewBox="0 0 360 170" aria-hidden="true">
  <rect x="222" y="10" width="122" height="78" rx="5" fill="#0a0c0b" stroke="#2a332c" stroke-width="3"/><path d="M232 28h102M232 48h102M232 68h102" stroke="#1d2620" stroke-width="1.500"/>
  <path d="M232 62l12-9 10 5 13-22 11 7 12-19 8 9 9 46 9-3 18 3" fill="none" stroke="#e07b6e" stroke-width="3.500" stroke-linejoin="round" stroke-linecap="round"/>
  <g stroke-linecap="round" fill="none"><path d="M86 108Q58 116 66 74" stroke="#2a1708" stroke-width="14"/><path d="M86 108Q58 116 66 74" stroke="#efe8d6" stroke-width="9"/><path d="M196 108Q226 116 216 74" stroke="#2a1708" stroke-width="14"/><path d="M196 108Q226 116 216 74" stroke="#efe8d6" stroke-width="9"/></g>
  <g transform="translate(42 12) scale(1.650)">${BALL}${EYES}
    <path d="M38 15L55 22M84 15L66 22" stroke="#2a1708" stroke-width="3.400" stroke-linecap="round"/><ellipse cx="61" cy="55" rx="8" ry="6" fill="#3b0d0d" stroke="#2a1708" stroke-width="1.800"/><path d="M55 52.500q6-2.500 12 0v1.800q-6-1.800-12 0z" fill="#fff"/>
    <path d="M55 66l6 4 6-4-2 7 3 17-7 6-7-6 3-17z" fill="#8e2626" stroke="#0b0705" stroke-width="1.500" stroke-linejoin="round"/></g>
  <g fill="#14100c" stroke="#3a3f3b" stroke-width="2"><path d="M50 46q-9 24 0 48l11-3q-3-6-2-11h4V61h-4q-1-6 2-11z"/><path d="M232 46q9 24 0 48l-11-3q3-6 2-11h-4V61h4q1-6-2-11z"/></g>
  <path d="M0 146h360v24H0z" fill="#5d4326"/><path d="M0 146h360" stroke="#8a6b3f" stroke-width="3"/>
  <path d="M258 146l6-26 44 4-3 22zM300 146l12-19 34 13-3 6z" fill="#efe8d6" stroke="#6b6250" stroke-width="1.500"/><path d="M269 128l31 3M268 134l31 3" stroke="#a29d8e" stroke-width="2"/>
  <path d="M20 146v-18h20v18zM40 132h6v8h-6" fill="#efe8d6" stroke="#6b6250" stroke-width="2"/></svg>`;
// The rich friends: same football, better hats.
const RICH = `<svg viewBox="0 0 360 170" aria-hidden="true"><path d="M0 146h360v24H0z" fill="#14432f"/><path d="M0 146h360" stroke="#0d3022" stroke-width="3"/>
  ${[[14, 44, .95, '#a92f22'], [232, 44, .95, '#2f5d8a'], [110, 20, 1.180, '#14100c']].map(([x, y, s, band]) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M44 74v26M76 74v26" stroke="#2a1708" stroke-width="7" stroke-linecap="round"/>${BALL}${EYES}
    <circle cx="73" cy="26" r="9" fill="none" stroke="#dfbd6e" stroke-width="2"/><path d="M80 32q8 12 4 24" fill="none" stroke="#dfbd6e" stroke-width="1.300"/><path d="M50 52Q62 60 74 49" fill="none" stroke="#2a1708" stroke-width="2.600" stroke-linecap="round"/>
    <path d="M36 14h50v-34H36z" fill="#14100c" stroke="#0b0705" stroke-width="2"/><path d="M36 4h50v8H36z" fill="${band === '#14100c' ? '#c9a24a' : band}"/><path d="M26 13h70v5H26z" fill="#14100c" stroke="#0b0705" stroke-width="2" stroke-linejoin="round"/></g>`).join('')}
  <path d="M150 154q-10-32 16-38l-6-9h40l-6 9q26 6 16 38z" fill="#c9a24a" stroke="#6f5520" stroke-width="3" stroke-linejoin="round"/><text x="180" y="143" text-anchor="middle" font-family="Oswald,sans-serif" font-size="16" font-weight="700" fill="#17130a">5,000</text></svg>`;
const TAPE = ['CHIP 0.00', 'PICKY 1,000,000.00', 'LUCK 0.00', 'EGO 3.12', 'HOPE 47.00', 'WIFE ON LINE 2'];

const CSS = `
.cmg{position:fixed;inset:0;z-index:394;display:flex;flex-direction:column;align-items:center;overflow:hidden auto;overscroll-behavior:contain;background:#101613;color:var(--cz-ivory,#efe8d6);
  padding:env(safe-area-inset-top) 0 calc(env(safe-area-inset-bottom) + .9rem);text-align:center}
.cmg-tape{flex:none;width:100%;overflow:hidden;background:#0a0c0b;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));white-space:nowrap;font:500 .74rem/28px 'Oswald',sans-serif;letter-spacing:.08em;color:var(--cz-muted,#a29d8e)}
.cmg-tape div{display:inline-block;animation:cmg-tape 26s linear infinite}.cmg-tape b{margin-right:1.6rem;font-weight:500}.cmg-tape b::after{content:" \\25BC";color:var(--cz-loss,#e07b6e)}
.cmg-in{flex:1 0 auto;width:min(100%,27rem);display:flex;flex-direction:column;justify-content:center;gap:.65rem;padding:.6rem 1rem 0}
.cmg-art svg{display:block;width:100%;max-height:26vh;margin:0 auto}
.cmg h2{margin:0;font:700 clamp(1.8rem,9vw,2.4rem)/1.05 'Oswald',sans-serif;letter-spacing:.03em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cmg h2.is-long{font-size:clamp(1.45rem,7vw,1.9rem)}
.cmg p{margin:0;font:400 1rem/1.4 'Roboto',sans-serif}.cmg p.cmg-fine{font-size:.82rem;color:var(--cz-muted,#a29d8e)}
.cmg dl{margin:0;display:grid;grid-template-columns:auto 1fr;text-align:left;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815)}
.cmg dt,.cmg dd{margin:0;padding:.55rem .8rem;font:400 .95rem/1.3 'Roboto',sans-serif}.cmg dt{font:600 .95rem/1.3 'Oswald',sans-serif;letter-spacing:.05em}
.cmg dl>*:nth-child(n+3){border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cmg-odds{font:600 1.05rem/1.3 'Oswald',sans-serif!important;letter-spacing:.02em}
.cmg-btns{display:flex;gap:.6rem;width:100%}
.cmg button{flex:1 1 0;min-height:52px;padding:.3rem .8rem;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px);background:transparent;color:var(--cz-ivory,#efe8d6);font:600 1rem/1.15 'Oswald',sans-serif;letter-spacing:.05em;cursor:pointer}
.cmg button.is-main{border:0;background:var(--cz-brass,#c9a24a);color:#17130a}.cmg button:disabled{opacity:.5;cursor:wait}.cmg button:focus-visible{outline:3px solid #fffdf5;outline-offset:2px}
.cmg-felt{border-radius:var(--cz-r,10px);background:var(--cz-felt,#14432f);border:1px solid #0b2319;padding:.8rem .6rem .9rem;display:grid;gap:.35rem}
.cmg-who{display:flex;justify-content:center;gap:.5rem;align-items:baseline;font:500 .82rem/1.2 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#d8cfb6}.cmg-who b{font-size:1.25rem;letter-spacing:0;color:#fff;min-width:1.4em;text-align:left}
.cmg-cards{display:flex;justify-content:center;min-height:100px;--w:70px}.cmg-cards.is-many{--w:56px}
.cmg-card{position:relative;width:var(--w);height:calc(var(--w)*1.42);border-radius:7px;background:#fffdf7;color:#14100c;box-shadow:0 2px 5px rgba(0,0,0,.45);animation:cmg-deal .28s cubic-bezier(.2,.8,.3,1) both}
.cmg-card+.cmg-card{margin-left:calc(var(--w)*-.34)}.cmg-card.is-red{color:#b3191f}
.cmg-card b{position:absolute;left:6px;top:4px;font:700 calc(var(--w)*.34)/1 'Oswald',sans-serif;letter-spacing:-.04em}.cmg-card i{position:absolute;left:6px;top:calc(var(--w)*.4);font:400 calc(var(--w)*.26)/1 serif}
.cmg-card u{position:absolute;right:6px;bottom:4px;font:400 calc(var(--w)*.6)/1 serif;text-decoration:none}
.cmg-card.is-back{background:repeating-linear-gradient(45deg,#7a1f1f 0 5px,#8e2626 5px 10px);border:3px solid #fffdf7}
.cmg-line{min-height:1.4em;font:600 1.05rem/1.35 'Oswald',sans-serif!important;letter-spacing:.02em}
.cmg-sum{font:700 clamp(2rem,11vw,3rem)/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-win,#7cc48a)}
@keyframes cmg-tape{to{transform:translateX(-50%)}}@keyframes cmg-deal{from{opacity:0;transform:translate(60px,-50px) rotate(8deg)}}
@media (max-height:600px){.cmg-art svg{max-height:17vh}.cmg-in{gap:.45rem}.cmg dt,.cmg dd{padding:.35rem .7rem}}
@media (orientation:landscape) and (max-height:480px){.cmg-art{display:none}}
@media (prefers-reduced-motion:reduce){.cmg *{animation:none!important}}`;

const NAMES = ['ace', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king'], SUIT = ['spades', 'hearts', 'diamonds', 'clubs'];
const card = c => (c == null ? '<span class="cmg-card is-back" role="img" aria-label="face down"></span>'
  : `<span class="cmg-card${isRed(c) ? ' is-red' : ''}" role="img" aria-label="${NAMES[cardRank(c)]} of ${SUIT[cardSuit(c)]}" data-card="${cardLabel(c)}"><b>${RANKS[cardRank(c)]}</b><i>${SUITS[cardSuit(c)]}</i><u>${SUITS[cardSuit(c)]}</u></span>`);
const total = cards => { const n = handTotal(cards); return isSoft(cards) && n < 21 ? `${n - 10}/${n}` : String(n); };

let el = null, due = null, running = false, quiet = 0;
/** Offered, or in the middle of the hand: the refill box waits (shell.js). */
export const marginDue = () => running || !!(due && (due.offer || due.hand));
/** What this player's refills pay. */
export const refill = () => Number(due?.refill) || 1000;

const BUSY = '.cv-cine,.cv-modal,.cv-hold,.cpu,.cz-modal:not([hidden])';   // the throw-out scene goes first
/** Every balance the page reads carries it (diamond view, `margin`): null for almost everybody. */
export async function marginUpdate(d, casino) {
  if (!d || !('margin' in d)) return;
  if (running || Date.now() < quiet) return;
  due = d.margin;
  if (!due || !(due.offer || due.hand)) return;
  running = true;
  while (document.hidden || till.busy() || document.querySelector(BUSY)) await new Promise(r => setTimeout(r, 400));
  try {
    const v = await casino.rpc('casino_margin_state');   // the latest: another phone may have answered
    due = v;
    if (v?.offer || v?.hand) await run(v, casino);
    due = { refill: due?.refill };
  } catch (e) { quiet = Date.now() + 14000; }   // no signal: the refill box still waits, and it asks again in a bit, not in a loop
  el?.remove(); el = null; running = false;
  if (quiet > Date.now()) setTimeout(casino.sync, 15000); else casino.sync();
}

function open() {
  if (!document.getElementById('cmg-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'cmg-css', textContent: CSS }));
  el = document.createElement('div');
  el.className = 'cmg'; el.dataset.testid = 'casino-margin';
  for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'cmg-h']]) el.setAttribute(k, v);
  const tape = TAPE.map(t => `<b>${t}</b>`).join('');
  el.innerHTML = `<div class="cmg-tape" aria-hidden="true"><div>${tape.repeat(4)}</div></div><div class="cmg-in"></div>`;
  el.addEventListener('keydown', e => {   // Tab stays in here
    if (e.key !== 'Tab') return;
    const b = [...el.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement);
    e.preventDefault(); b[(i + (e.shiftKey ? b.length - 1 : 1)) % b.length]?.focus();
  });
  document.body.appendChild(el);
}
/** Draws a screen and waits for one of its buttons. */
function ask(html) {
  const box = el.querySelector('.cmg-in');
  if (html) { box.innerHTML = html; el.scrollTop = 0; box.querySelector('button')?.focus({ preventScroll: true }); }
  return new Promise(res => box.querySelectorAll('button').forEach(b => { b.onclick = () => { box.querySelectorAll('button').forEach(x => { x.disabled = true; }); res(b.dataset.do); }; }));
}

async function run(v, casino) {
  open();
  const h = till.hold(0);
  try {
    let fresh = false;
    if (!v.hand) {
      const now = Number(v.refill) || 1000;
      for (;;) {
        const a = await ask(`<div class="cmg-art">${DESK}</div><h2 id="cmg-h">Margin call</h2>
          <p>You were a $10 Million Club member. You have zero. One hand of blackjack puts you back at <b>${fmt(v.offer)}</b>.</p>
          <dl data-testid="casino-margin-terms"><dt>Win</dt><dd>${fmt(v.offer)}, back in the club</dd><dt>Push</dt><dd>Deal again</dd>
            <dt>Lose</dt><dd>${now > 1000 ? 'Still zero, nothing owed. Your refills stay 5,000' : 'Still zero, nothing owed. Your refills go from 1,000 to 5,000 for good'}</dd></dl>
          <p class="cmg-odds" data-testid="casino-margin-odds">You win it about ${Number(v.odds)} times in 100, played right</p>
          <p class="cmg-fine">Regular deck, regular dealer. Hit or stand only, no doubles or splits. One hand per climb to ten million, no clock on it, and it's all play money.</p>
          <div class="cmg-btns"><button type="button" class="is-main" data-do="deal" data-testid="casino-margin-deal">Deal the hand</button>
          <button type="button" data-do="pass" data-testid="casino-margin-pass">No thanks, take the ${fmt(now)}</button></div>`);
        try {
          v = await casino.rpc(a === 'deal' ? 'casino_margin_deal' : 'casino_margin_pass');
          due = v || { refill: now };
          if (a === 'pass' || !v?.hand) return;
          fresh = true;
          break;
        } catch (e) { casino.toast(e.message); }   // no signal, or the door: ask again
      }
    }
    await play(v, casino, fresh);
  } finally { h.release(); }
}

async function play(v, casino, fresh) {
  el.querySelector('.cmg-in').innerHTML = `<h2 id="cmg-h" class="is-long">One hand for ${fmt(v.hand.back)}</h2>
    <div class="cmg-felt"><div class="cmg-who">Dealer <b data-testid="casino-margin-dealer"></b></div><div class="cmg-cards" data-side="dealer"></div>
      <p class="cmg-line" data-testid="casino-margin-line" aria-live="polite"></p>
      <div class="cmg-cards" data-side="me"></div><div class="cmg-who">You <b data-testid="casino-margin-me"></b></div></div>
    <div class="cmg-btns"><button type="button" class="is-main" data-do="hit" data-testid="casino-margin-hit" disabled>Hit</button><button type="button" class="is-main" data-do="stand" data-testid="casino-margin-stand" disabled>Stand</button></div>
    <p class="cmg-fine">Dealer stands on 17. A push deals again.</p>`;
  const q = s => el.querySelector(s), row = { me: q('[data-side="me"]'), dealer: q('[data-side="dealer"]') }, line = q('.cmg-line');
  let on = { me: [], dealer: [] };
  const paint = () => { q('[data-testid="casino-margin-me"]').textContent = on.me.length ? total(on.me) : ''; const up = on.dealer.filter(c => c != null); q('[data-testid="casino-margin-dealer"]').textContent = up.length ? total(up) : ''; };
  const put = async (side, c, ms = 300) => { on[side].push(c); row[side].classList.toggle('is-many', on[side].length > 4); row[side].insertAdjacentHTML('beforeend', card(c)); paint(); await wait(ms); };
  const clear = () => { on = { me: [], dealer: [] }; row.me.innerHTML = row.dealer.innerHTML = ''; paint(); };
  // brings the felt to these cards, one at a time; done: the hole card turns and the dealer draws
  const show = async (me, dealer, done) => {
    if (!on.me.length) { await put('me', me[0]); await put('dealer', dealer[0]); await put('me', me[1]); await put('dealer', null, 420); }
    for (const c of me.slice(on.me.length)) await put('me', c, 420);
    if (!done) return;
    on.dealer[1] = dealer[1]; row.dealer.children[1].outerHTML = card(dealer[1]); paint(); await wait(650);
    for (const c of dealer.slice(2)) await put('dealer', c, 700);
  };
  let pushes = fresh ? 0 : v.hand.pushes.length;   // back after a reload: the old ones aren't dealt again
  for (;;) {
    for (const p of v.hand.pushes.slice(pushes)) {
      line.textContent = '';
      await show(p.me, p.dealer, true);
      line.textContent = `Push at ${total(p.me).split('/').pop()}. Deal it again.`; pushes++;
      await wait(1700); clear(); line.textContent = '';
    }
    const over = v.hand.status !== 'playing';
    await show(v.hand.me, v.hand.dealer, over);
    if (over) break;
    line.textContent = 'Your move';
    q('[data-do="hit"]').disabled = q('[data-do="stand"]').disabled = false;
    const move = await ask();
    line.textContent = '';
    try { const n = await casino.rpc('casino_margin_act', { p_move: move, p_step: v.hand.step }); if (n?.hand) { v = n; due = n; } }
    catch (e) { casino.toast(e.message); try { const n = await casino.rpc('casino_margin_state'); if (n?.hand) { v = n; due = n; } } catch (x) { /* the next tap asks again */ } }
  }
  const won = v.hand.status === 'won', mine = handTotal(v.hand.me);
  line.textContent = won ? (v.hand.me.length === 2 && mine === 21 ? 'Blackjack' : 'You win') : mine > 21 ? `Bust with ${mine}` : `Dealer has ${handTotal(v.hand.dealer)}`;
  await wait(1300);
  casino.rpc('casino_margin_seen').catch(() => { /* shows once more */ });
  casino.say(won ? 'Ten million on one hand. I need to sit down.' : `${BAILED}. Must be nice.`);
  await ask(won
    ? `<div class="cmg-art">${DESK.replace('M232 62l12-9 10 5 13-22 11 7 12-19 8 9 9 46 9-3 18 3', 'M232 78l12-3 10 2 13-3 11 2 12-2 8 1 9-50 9 3 18-6').replace('stroke="#e07b6e"', 'stroke="#7cc48a"')}</div><h2 id="cmg-h" class="is-long">You're back in the club</h2>
       <div class="cmg-sum" data-testid="casino-margin-back">${fmt(v.hand.back)}</div><p>That was your one hand. Get ahead of ten million again and you've earned another.</p>
       <div class="cmg-btns"><button type="button" class="is-main" data-do="ok" data-testid="casino-margin-ok">Back to the floor</button></div>`
    : `<div class="cmg-art">${RICH}</div><h2 id="cmg-h" class="is-long">${BAILED}</h2>
       <p>The hand's gone and you're at zero, but nobody's asking for anything back. From now on, every time you go broke they cover <b>${fmt(v.refill)}</b> instead of 1,000.</p>
       <div class="cmg-btns"><button type="button" class="is-main" data-do="ok" data-testid="casino-margin-ok">Thank them</button></div>`);
}
