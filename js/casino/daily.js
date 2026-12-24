// js/casino/daily.js: Picky's daily chest (the login bonus with a streak).
//
// The server decides everything (casino_daily / casino_daily_claim, migration
// 20261213071500): once per America/Chicago day, day n of a streak pays the
// ladder's rung n (day 7 and on hold at the top), a missed day starts over, and the
// house-wide giveaway budget can pause it ("tapped out": the day still counts). This
// file only shows it: a small streak tag in the header, and the chest
// card on the first visit of the day. The card waits until no other notice is up
// (welcome gift, Vegas invite, coronation...), so only one shows at a time.

import { fmt } from './ui.js';
import { till } from './hold.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const CSS = `
.czs-flame{display:inline-flex;align-items:center;margin-top:.25rem;padding:.1rem .35rem;border-radius:4px;
  border:1px solid var(--cz-line,rgba(233,222,193,.14));background:none;color:var(--cz-muted,#a29d8e);font:500 .62rem/1.3 'Oswald',sans-serif;
  letter-spacing:.08em;text-transform:uppercase;cursor:pointer;white-space:nowrap}
.czs-long{white-space:pre}
.czs-flame.is-ready{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e)}
.czs-card{max-width:22rem}
.czs-card h2{font:600 1.25rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:0 0 .25rem}
.czs-sub{font-size:.875rem;color:var(--cz-muted,#a29d8e);margin:0 0 .5rem}
.czs-ladder{display:grid;grid-template-columns:repeat(7,1fr);gap:.25rem;margin:.25rem 0 .75rem}
.czs-rung{border-radius:var(--cz-r-sm,6px);padding:.25rem 0;border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel-2,#1a201c);
  font:500 .62rem/1.15 'Oswald',sans-serif;color:var(--cz-muted,#a29d8e)}
.czs-rung b{display:block;font-size:.8rem;font-weight:500;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums}
.czs-rung.is-done{color:var(--cz-ivory,#efe8d6)}
.czs-rung.is-today{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e)}
.czs-rung.is-today b{color:var(--cz-brass-hi,#dfbd6e)}
.czs-chest{display:block;margin:0 auto;width:150px;height:120px;border:0;background:none;cursor:pointer;position:relative}
.czs-chest svg{width:100%;height:100%;overflow:visible}
.czs-lid{transform-origin:20px 52px;transition:transform .45s cubic-bezier(.2,1.6,.4,1)}
.czs-chest.is-open .czs-lid{transform:rotate(-38deg)}
.czs-coin{position:absolute;left:50%;top:40%;width:16px;height:16px;margin-left:-8px;border-radius:50%;
  background:radial-gradient(circle at 35% 35%,#fff6c8,#f0c75e 45%,#b8860b);animation:czs-pop .9s ease-out forwards}
@keyframes czs-pop{0%{transform:translate(0,0) scale(.4);opacity:1}100%{transform:translate(var(--dx),var(--dy)) scale(1);opacity:0}}
.czs-amt{font:600 2rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-win,#7cc48a);min-height:2rem;margin:.5rem 0 .25rem}
.czs-amt.is-paused{font-size:1.1rem;color:var(--cz-loss,#e07b6e);line-height:1.25}
.czs-msg{font-size:.85rem;color:var(--cz-ivory,#efe8d6);min-height:1.2em;margin:0 0 .75rem}
.czs-row{display:flex;gap:.5rem;justify-content:center}
.czs-later{background:none;border:0;color:var(--cz-muted,#a29d8e);font-size:.8rem;text-decoration:underline;cursor:pointer}
@media (prefers-reduced-motion:reduce){.czs-lid{transition:none}.czs-coin{display:none}}
`;

function addCss() {
  if (document.getElementById('czs-css')) return;
  const s = document.createElement('style');
  s.id = 'czs-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const CHEST = `<svg viewBox="0 0 150 120" aria-hidden="true">
  <ellipse cx="75" cy="112" rx="58" ry="6" fill="rgba(0,0,0,.35)"/>
  <rect x="20" y="52" width="110" height="56" rx="6" fill="#8b4a1c" stroke="#3b1d08" stroke-width="3"/>
  <rect x="20" y="70" width="110" height="9" fill="#d4a017" stroke="#3b1d08" stroke-width="2"/>
  <rect x="64" y="64" width="22" height="22" rx="3" fill="#f0c75e" stroke="#3b1d08" stroke-width="2"/>
  <circle cx="75" cy="75" r="3.5" fill="#3b1d08"/>
  <g class="czs-lid">
    <path d="M20 52 Q20 22 75 22 Q130 22 130 52 Z" fill="#a0592a" stroke="#3b1d08" stroke-width="3"/>
    <path d="M24 46 Q75 30 126 46" fill="none" stroke="#d4a017" stroke-width="6"/>
  </g>
</svg>`;

// Anything already asking for the player's attention? Then the chest waits.
function screenBusy() {   // .csb-bar: picks on the Sportsbook slip (the chest used to land on the Bet button)
  const shown = el => el.getClientRects().length > 0;
  return [...document.querySelectorAll('[aria-modal="true"], .cz-modal:not([hidden]), .csb-bar:not([hidden])')].some(shown);
}

let api = null;
let view = null;      // last casino_daily answer
let flame = null;
let modal = null;
let dismissedDay = null;
let entering = true;

// .czs-long: left out on a phone, where the tag shares one row with the room name and the balance.
function flameHtml(v) {
  return v.claimed ? `Day ${Number(v.streak)}<span class="czs-long"> streak</span>` : '<span class="czs-long">Daily </span>chest';
}

function paintFlame() {
  if (!view) return;
  if (!flame) {
    flame = document.createElement('button');
    flame.type = 'button';
    flame.className = 'czs-flame';
    flame.dataset.testid = 'casino-streak';
    flame.addEventListener('click', () => {
      if (view && !view.claimed) { openCard(true); return; }
      api.toast(`Day ${view.streak} streak. Tomorrow's chest: ${fmt(view.next_amount)}. Skip a day and it starts over.`);
    });
    const bal = document.querySelector('.cz-bal');
    if (!bal) return;
    bal.appendChild(flame);
  }
  flame.innerHTML = flameHtml(view);
  flame.dataset.streak = String(view.streak);
  flame.classList.toggle('is-ready', !view.claimed);
  flame.setAttribute('aria-label', view.claimed
    ? `${view.streak} day streak. Daily chest claimed.`
    : `Daily chest ready. Day ${view.next_streak} pays ${fmt(view.next_amount)}.`);
}

function ladderHtml(v, today) {
  const ladder = v.ladder || [];
  // the week the player is in: rungs 1..7, today's rung lit (7+ keeps lighting 7)
  const at = Math.min(today, 7);
  return ladder.map((amt, i) => {
    const n = i + 1;
    const cls = n < at ? 'is-done' : n === at ? 'is-today' : '';
    return `<div class="czs-rung ${cls}" data-testid="casino-daily-rung">Day ${n}${n === 7 ? '+' : ''}<b>${fmt(amt)}</b></div>`;
  }).join('');
}

function closeCard() {
  if (modal) { modal.remove(); modal = null; }
}

function burst(chest) {
  if (reduced()) return;
  for (let i = 0; i < 14; i++) {
    const c = document.createElement('i');
    c.className = 'czs-coin';
    const ang = -Math.PI / 2 + (Math.random() - .5) * 2.2;
    const r = 60 + Math.random() * 50;
    c.style.setProperty('--dx', `${Math.cos(ang) * r}px`);
    c.style.setProperty('--dy', `${Math.sin(ang) * r}px`);
    c.style.animationDelay = `${Math.random() * .2}s`;
    chest.appendChild(c);
    setTimeout(() => c.remove(), 1300);
  }
}

function countUp(el, to) {
  if (reduced()) { el.textContent = `+${fmt(to)}`; return; }
  const t0 = performance.now(), dur = 700;
  const step = t => {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = `+${fmt(Math.round(to * (1 - Math.pow(1 - k, 3))))}`;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// A phone: the chest is one thin banner line with an Open button (Charlie, 2026-12-13: the
// pop-ups ate the screen). Open claims it; the line turns into what it paid.
let banner = null;
function openBanner() {
  if (!view || view.claimed || banner?.open) return;
  const v = view;
  const ladder = (v.ladder || []).map((amt, i) => `Day ${i + 1}${i === 6 ? '+' : ''}: ${fmt(amt)}`).join(' · ');
  banner = api.notify({ kind: 'offer', ttl: 12000, testid: 'casino-daily', key: 'daily-chest',
    text: v.next_streak > 1 ? `Daily chest, day ${v.next_streak}: ${fmt(v.next_amount)}` : `Daily chest: ${fmt(v.next_amount)}`,
    detail: `${v.next_streak > 1 ? `Day ${v.next_streak} in a row. Keep it going.` : 'Come back every day and the chest gets bigger. Miss a day, back to day 1.'}\n${ladder}`,
    onClose: why => { if (why !== 'action' && view && !view.claimed) dismissedDay = v.day; },
    action: { label: 'Open', testid: 'casino-daily-open', run: async h => {
      let r;
      try { r = await api.rpc('casino_daily_claim'); } catch (e) { h.update({ detail: e.message, expanded: true }); return false; }
      view = r;
      paintFlame();
      api.setBalance(r.balance, { gain: r.already ? 0 : r.paid });
      if (r.paused) h.update({ text: 'Empty. Picky is tapped out.', action: null, kind: 'info', detail: r.message || '', ttl: 5000 });
      else {
        h.update({ text: `Day ${r.streak} streak`, amount: r.already ? r.amount : r.paid, action: null, kind: 'reward',
          detail: r.message || '', ttl: 4500, testid: 'casino-daily-amount' });
        if (!r.already) api.say(`Day ${r.streak} streak. Picky is paying you to come back. He'll get it back.`);
      }
    } } });
}

function openCard(byTap = false) {
  if (!view || view.claimed || modal) return;
  if (!byTap && screenBusy()) return;
  if (matchMedia('(max-width: 600px)').matches && api.notify) { openBanner(); return; }
  const v = view;
  modal = document.createElement('div');
  modal.className = 'cz-modal';
  modal.dataset.testid = 'casino-daily';
  modal.innerHTML = `<div class="cz-card czs-card" role="dialog" aria-modal="true" aria-labelledby="czs-h">
    <h2 id="czs-h">Picky's daily chest</h2>
    <p class="czs-sub" data-testid="casino-daily-sub">${v.next_streak > 1
      ? `Day ${v.next_streak} in a row. Keep it going.`
      : 'Come back every day and the chest gets bigger. Miss a day, back to day 1.'}</p>
    <div class="czs-ladder">${ladderHtml(v, v.next_streak)}</div>
    <button type="button" class="czs-chest" data-testid="casino-daily-open" aria-label="Open the chest">${CHEST}</button>
    <div class="czs-amt" data-testid="casino-daily-amount" aria-live="polite"></div>
    <p class="czs-msg" data-testid="casino-daily-msg">Tap the chest.</p>
    <div class="czs-row">
      <button type="button" class="cz-btn" data-testid="casino-daily-ok" hidden>Nice</button>
      <button type="button" class="czs-later" data-testid="casino-daily-later">Later</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const chest = modal.querySelector('.czs-chest');
  const amt = modal.querySelector('.czs-amt');
  const msg = modal.querySelector('.czs-msg');
  const ok = modal.querySelector('[data-testid="casino-daily-ok"]');
  const later = modal.querySelector('.czs-later');
  later.addEventListener('click', () => { dismissedDay = v.day; closeCard(); });
  ok.addEventListener('click', closeCard);
  chest.addEventListener('click', async () => {
    chest.disabled = true;
    later.hidden = true;
    msg.textContent = 'Picky is counting...';
    let r;
    try {
      r = await api.rpc('casino_daily_claim');
    } catch (e) {
      msg.textContent = e.message;
      chest.disabled = false;
      later.hidden = false;
      return;
    }
    view = r;
    paintFlame();
    chest.classList.add('is-open');
    if (r.paused) {
      amt.classList.add('is-paused');
      amt.textContent = 'Empty. Picky is tapped out.';
    } else if (r.already) {
      amt.textContent = r.amount ? `+${fmt(r.amount)}` : '';
    } else {
      burst(chest);
      countUp(amt, Number(r.paid || 0));
    }
    msg.textContent = r.message || '';
    const held = api.hold();   // the header moves after the count-up
    held.land(r.balance);
    setTimeout(held.release, r.paid && !r.already && !reduced() ? 700 : 0);
    if (!r.paused && !r.already) api.say(`Day ${r.streak} streak. Picky is paying you to come back. He'll get it back.`);
    ok.hidden = false;
    ok.focus();
  });
  chest.focus();
}

async function refresh() {
  try {
    view = await api.rpc('casino_daily');
  } catch (e) { return; }   // decoration: the casino works without it
  paintFlame();
  // on the way in, a race or a hand that's still running gets a moment to come back up first
  clearTimeout(waitTimer);
  waitTimer = setTimeout(maybeOffer, entering ? 2500 : 0);
  entering = false;
}

// Offer the chest once the screen is free (the welcome gift and other notices go first).
let waitTimer = null;
function maybeOffer() {
  clearTimeout(waitTimer);
  if (!view || view.claimed || modal || banner?.open || dismissedDay === view.day) return;
  // (nor over a race or a hand still in play)
  if (screenBusy() || till.busy() || document.hidden) { waitTimer = setTimeout(maybeOffer, 2000); return; }
  openCard();
}

export function startDaily(casinoApi) {
  api = casinoApi;
  addCss();
  refresh();
  // A new Chicago day while the page sits open (or back to the tab): ask again.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 10 * 60 * 1000);
}
