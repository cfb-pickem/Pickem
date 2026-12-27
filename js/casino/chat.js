// js/casino/chat.js: table chat at a shared table (Charlie 2026-12-12, "add an
// easy chat too when you're sitting at the table with someone").
//
// openChat(tableId, poke, game): a small chat button (with an unread badge) in
// the game's own top bar, next to Leave, so it never floats over the cards or
// the bet controls. Scrolled away on a phone, a copy of it takes the place of Picky's
// face on the room bar, so the chat is always one tap away. On a phone it opens a full-width sheet from the bottom that
// follows visualViewport, so the message box sits on top of the iPhone keyboard;
// the page behind is held still, and a tap above the sheet, a swipe down on its
// header, X or Esc closes it. The header repeats the table's own clock line, and
// when it's your turn a bar over the message box says so: one tap on it and you're
// back at the buttons. On a wide screen it is a small drawer at the top right
// that leaves the table clickable. Every new message also pops as a speech bubble
// over the sender's seat for a few seconds, so you can watch the table without
// opening anything. live.js tableLink() opens it for every shared blackjack /
// hold'em / race table and closes it when you leave; solo tables have no chat.
//
// A line shows the moment you send it. Sends go out one at a time, SEND_GAP_MS
// apart (the server refuses two within 2 seconds); one that fails stays in the
// list with a retry button. Rows are kept and updated, never rebuilt, so reading
// back up the chat holds still while new lines land.
//
// The server (casino_chat / casino_chat_send) decides who may read or write and
// rate limits. After a send we poke the table's broadcast channel; a poke (or the
// 4 s poll underneath) makes everyone pull what's new. No text ever rides the
// broadcast, so only seated players can read the chat.
import { supabase } from '../supabaseClient.js';
import { afterReveal } from './hold.js';
import { face, injectLiveCss } from './live.js';

export const QUICK = ['Nice hand', 'Unreal', "Dealer's hot", 'Hit me', 'GG', '😂', '🔥'];
export const MAX = 140;
const POLL_MS = 4000, LIVE_POLL_MS = 30000;   // with the table's socket up, a poke brings every line at once: the poll is the backup
const BUBBLE_MS = 4000;
const KEEP = 200;
const SEND_GAP_MS = 2100;
const SEND_TIMEOUT_MS = 12000;
const TIME_GAP_MS = 10 * 60 * 1000;      // a quiet stretch this long gets a time line
const SHEET = '(max-width: 600px), (max-height: 500px) and (pointer: coarse)';

const STYLE = `
.czc-btn{position:relative;float:right;flex:none;z-index:5;width:36px;height:36px;margin-left:.35rem;border-radius:50%;
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel,#131815);color:var(--cz-ivory,#efe8d6);line-height:1;display:flex;
  align-items:center;justify-content:center;cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.czc-btn svg{width:18px;height:18px}
.czc-btn.czc-float{position:fixed;float:none;right:max(.5rem,env(safe-area-inset-right));top:max(4rem,env(safe-area-inset-top));z-index:56;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.czc-btn.czc-peek{position:fixed;float:none;margin:0;z-index:56;transform:translate(-50%,-50%);border-color:transparent;background:none}
.czc-peek::before{content:"";position:absolute;inset:10px;z-index:-1;border-radius:50%;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel,#131815)}   /* 44px to tap, smaller to look at: in the balance's row, clear of Picky and his line */
.czc-peek svg{width:15px;height:15px}
.czc-peek .czc-badge{top:3px;right:3px}
.cz-hero.has-peek .cz-picky{margin-left:34px}   /* Picky moves over for it */
@media (max-width:350px){.cz-hero.has-peek .czs-flame{display:none!important}}
.chr-top .czc-btn{margin:0 .5rem 0 auto}                   /* next to Leave, not adrift mid-bar */
.czc-btn[aria-expanded="true"]{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a);color:#17130a}
.czc-badge{position:absolute;top:-5px;right:-5px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:var(--cz-brass,#c9a24a);color:#17130a;
  font:600 .7rem/18px 'Oswald',sans-serif;text-align:center;font-variant-numeric:tabular-nums}
.czc-badge.is-failed{background:var(--cz-loss,#e07b6e)}
.czc-badge[hidden],.czc-peek[hidden],.czc-panel[hidden],.czc-scrim[hidden],.czc-new[hidden],.czc-turn[hidden]{display:none}
.czc-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.czc-scrim{position:fixed;inset:0;z-index:210;background:rgba(0,0,0,.4);touch-action:none}
.czc-panel{position:fixed;right:max(.5rem,env(safe-area-inset-right));top:max(.5rem,env(safe-area-inset-top));z-index:211;box-sizing:border-box;
  width:22rem;height:min(24rem,50vh);display:flex;flex-direction:column;border-radius:var(--cz-r,10px);outline:0;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));color:var(--cz-ivory,#efe8d6)}
.czc-panel button{-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer}
.czc-head{flex:none;display:flex;align-items:center;gap:.75rem;padding-left:.75rem;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));
  font:500 .8rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6);user-select:none;-webkit-user-select:none}
.czc-clock{flex:1;min-width:0;text-align:right;color:var(--cz-brass-hi,#dfbd6e);letter-spacing:.03em;text-transform:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;line-height:1.3}
.czc-x{flex:none;display:flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;background:none;border:0;color:var(--cz-muted,#a29d8e)}
.czc-x svg{width:18px;height:18px}
.czc-body{position:relative;flex:1 1 0;min-height:0}
.czc-log{position:absolute;inset:0;box-sizing:border-box;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;overflow-anchor:none;-webkit-overflow-scrolling:touch;
  display:flex;flex-direction:column;padding:.5rem .75rem .75rem;font-size:.9rem;line-height:1.35;outline-offset:-2px;scrollbar-width:thin;scrollbar-color:var(--cz-line,rgba(233,222,193,.14)) transparent}
.czc-note{margin:auto;max-width:17rem;text-align:center;color:var(--cz-muted,#a29d8e)}
.czc-row{position:relative;flex:none;display:flex;flex-direction:column;align-items:flex-start;padding-left:36px;margin-top:3px}
.czc-row.is-first{margin-top:.75rem}
.czc-row:first-child{margin-top:auto}                     /* a short chat sits by the message box */
.czc-row.is-me{align-items:flex-end;padding-left:0}
.czc-time{align-self:center;margin:.25rem 0 .75rem;font-size:.75rem;line-height:1;color:var(--cz-muted,#a29d8e);font-variant-numeric:tabular-nums}
.czc-row:not(.is-me) .czc-time{margin-left:-36px}
.czc-name{margin:0 0 .2rem .1rem;font-size:.8rem;line-height:1.2;font-weight:500;color:var(--cz-muted,#a29d8e);max-width:100%;overflow-wrap:anywhere}
.czc-row .lv-face{display:none;position:absolute;left:0;bottom:0;width:28px;height:28px;box-sizing:border-box;font:600 .65rem/1 'Oswald',sans-serif}
.czc-row.is-last .lv-face{display:inline-flex}
.czc-text{box-sizing:border-box;max-width:88%;padding:.45rem .7rem;border-radius:var(--cz-r,10px);background:rgba(233,222,193,.1);color:var(--cz-ivory,#efe8d6);
  overflow-wrap:anywhere;white-space:pre-wrap;user-select:text;-webkit-user-select:text}
.czc-row.is-last .czc-text{border-bottom-left-radius:3px}
.czc-row.is-me .czc-text{background:#1b5a40;border-radius:var(--cz-r,10px)}
.czc-row.is-me.is-last .czc-text{border-bottom-right-radius:3px}
.czc-row.is-picky .czc-text{background:transparent;box-shadow:inset 0 0 0 1px var(--cz-line-strong,rgba(201,162,74,.6))}
.czc-row.is-picky .czc-name{color:var(--cz-brass-hi,#dfbd6e)}
.czc-row.is-picky .lv-face{background:var(--cz-brass,#c9a24a);color:#17130a}
.czc-row.is-sending .czc-text{opacity:.65}
.czc-row.is-failed .czc-text{background:transparent;box-shadow:inset 0 0 0 1px var(--cz-loss,#e07b6e)}
.czc-retry{min-height:44px;padding:0 .1rem;border:0;background:none;color:var(--cz-loss,#e07b6e);font:500 .85rem/1.2 'Roboto',sans-serif;text-align:right}
.czc-retry b{font-weight:600;text-decoration:underline;text-underline-offset:2px}
.czc-new{position:absolute;left:50%;bottom:.5rem;transform:translateX(-50%);display:flex;align-items:center;gap:.4rem;min-height:44px;padding:0 1rem;border:0;border-radius:var(--cz-r-sm,6px);
  background:var(--cz-brass,#c9a24a);color:#17130a;font:600 .85rem/1 'Oswald',sans-serif;letter-spacing:.03em;white-space:nowrap;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.czc-new svg{width:14px;height:14px}
.czc-turn{flex:none;display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-height:48px;padding:.25rem .75rem;border:0;text-align:left;
  background:var(--cz-brass,#c9a24a);color:#17130a;font:600 1.05rem/1.2 'Oswald',sans-serif;letter-spacing:.03em;font-variant-numeric:tabular-nums}
.czc-turn b{flex:none;font-weight:500;font-size:.9rem;text-decoration:underline;text-underline-offset:3px}
.czc-turn:active{background:var(--cz-brass-lo,#a8863a)}
.czc-quick{flex:none;display:flex;gap:.4rem;overflow-x:auto;overscroll-behavior-x:contain;padding:.5rem .75rem 0;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));scrollbar-width:none}
.czc-quick::-webkit-scrollbar{display:none}
.czc-q{flex:none;min-width:44px;min-height:36px;border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);border-radius:var(--cz-r-sm,6px);padding:0 .7rem;
  font:500 .85rem/1 'Roboto',sans-serif;white-space:nowrap}
.czc-form{flex:none;display:flex;align-items:flex-end;gap:.5rem;padding:.5rem .75rem}
.czc-form textarea{flex:1;min-width:0;box-sizing:border-box;display:block;height:44px;max-height:8.75rem;margin:0;resize:none;overflow-y:auto;font:400 16px/1.35 'Roboto',sans-serif;padding:.65rem .75rem;
  border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-input,#0a0c0b);color:var(--cz-ivory,#efe8d6)}
.czc-form textarea::placeholder{color:var(--cz-muted,#a29d8e);opacity:1}
.czc-form textarea:focus{outline:0;border-color:var(--cz-brass,#c9a24a)}
.czc-send{flex:none;display:flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:0;border-radius:var(--cz-r-sm,6px);background:var(--cz-brass,#c9a24a);color:#17130a}
.czc-send svg{width:20px;height:20px}
.czc-send:active,.czc-new:active{background:var(--cz-brass-lo,#a8863a)}
.czc-send[aria-disabled="true"]{background:var(--cz-panel-2,#1a201c);color:var(--cz-muted,#a29d8e)}
.czc-q:active,.czc-x:active{background:var(--cz-panel-2,#1a201c)}
@media ${SHEET}{
  .czc-btn{width:44px;height:44px;margin-left:0}
  .czc-badge{right:0}
  html.czc-lock,html.czc-lock body{overscroll-behavior:none}
  html.czc-lock{overflow:hidden}
  /* top and height come from layout(): the part of the screen the keyboard leaves */
  .czc-panel{left:0;right:0;width:auto;top:30%;height:70%;border-width:1px 0 0;border-radius:var(--cz-r,10px) var(--cz-r,10px) 0 0;animation:czc-up .24s cubic-bezier(.2,.8,.2,1);transition:transform .18s ease-out}
  .czc-panel::after{content:"";position:absolute;left:0;right:0;top:100%;height:60vh;background:inherit}   /* behind Safari's bar and the keyboard's corners */
  .czc-panel.is-drag{transition:none}
  .czc-panel.is-out{transform:translateY(100%)!important}     /* from wherever the finger let go */
  .czc-scrim{animation:czc-in .2s ease-out}
  .czc-head{position:relative;touch-action:none;min-height:52px;padding-top:8px;box-sizing:border-box;padding-left:max(.75rem,env(safe-area-inset-left))}
  .czc-head::before{content:"";position:absolute;left:50%;top:6px;width:36px;height:4px;margin-left:-18px;border-radius:2px;background:var(--cz-muted,#a29d8e);opacity:.6}   /* swipe me down */
  .czc-log{font-size:1rem}
  .czc-text{max-width:84%}
  .czc-q{min-height:44px;font-size:.95rem}
  .czc-form{padding-bottom:max(1.25rem,env(safe-area-inset-bottom))}
  .czc-panel.is-typing .czc-form{padding-bottom:.5rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
  .czc-panel.is-typing .czc-quick{display:none}
}
@keyframes czc-up{from{transform:translateY(100%)}}
@keyframes czc-in{from{opacity:0}}
.czc-say{position:fixed;z-index:56;width:max-content;max-width:min(13rem,60vw);transform:translate(-50%,-100%);pointer-events:none;padding:.25rem .5rem;border-radius:var(--cz-r,10px);
  background:var(--cz-ivory,#efe8d6);color:#17130a;font-size:.82rem;font-weight:500;line-height:1.2;box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));overflow-wrap:anywhere;
  animation:czc-say ${BUBBLE_MS}ms ease-out both}
.czc-say::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:var(--cz-ivory,#efe8d6)}
.czc-say.czc-picky{background:var(--cz-brass-hi,#dfbd6e)}
.czc-say.czc-picky::after{border-top-color:var(--cz-brass-hi,#dfbd6e)}
.czc-say.czc-side::after{left:-6px;top:50%;bottom:auto;margin:-6px 0 0;border:6px solid transparent;border-left:0;border-right-color:var(--cz-ivory,#efe8d6)}
.czc-say.czc-side.czc-picky::after{border-right-color:var(--cz-brass-hi,#dfbd6e)}
.czc-say.czc-side:not(.czc-picky)::before{content:attr(data-name) ": ";font-weight:600}
@keyframes czc-say{0%{opacity:0;margin-top:8px}8%{opacity:1;margin-top:0}85%{opacity:1}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.czc-say,.czc-panel,.czc-scrim{animation:none}.czc-panel{transition:none}}
`;

function injectCss() {
  if (document.getElementById('casino-chat-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-chat-css';
  s.textContent = STYLE;
  document.head.appendChild(s);
}

/** Pure: the newest KEEP messages after merging new ones in, oldest first, no repeats. */
export function mergeMessages(have, add) {
  const by = new Map(have.map(m => [m.id, m]));
  for (const m of add || []) by.set(m.id, m);
  return [...by.values()].sort((a, b) => a.id - b.id).slice(-KEEP);
}

/** Where a message's bubble goes: the sender's seat on any game's felt. */
export function seatFor(m, doc = document) {
  if (m.picky) return null;
  if (m.me) {
    const mine = doc.querySelector('[data-testid="bj-me"]');
    if (mine && mine.offsetParent !== null) return mine;
  }
  const name = globalThis.CSS && CSS.escape ? CSS.escape(m.name) : String(m.name).replace(/["\\]/g, '\\$&');
  for (const el of doc.querySelectorAll(`[data-testid$="-seat"][data-name="${name}"]`)) {
    if (el.offsetParent !== null) return el;
  }
  return null;
}

// Where the button lives in each game's top bar: [bar, insert before this child].
const HOSTS = {
  bj: ['.cbj-top', '[data-testid="bj-leave"]'],
  race: ['.chr-top', '[data-testid="race-leave"]'],
  holdem: ['[data-r="top"]', null],      // hold'em redraws its bar: float right just before it
};
// The table's own clock line, repeated in the chat's header so a turn can't slip by.
const CLOCKS = {
  bj: () => document.querySelector('.cbj-clock')?.textContent,
  race: () => document.querySelector('.chr-status')?.textContent,
  holdem: () => (TURNS.holdem() ? (document.querySelector('.che-seat.turn .che-ring.low') ? 'Your turn, clock is running out' : 'Your turn') : ''),
};
// The button the table is waiting on me to press, if it is.
const enabled = ids => () => ids.map(t => document.querySelector(`[data-testid="${t}"]:not(:disabled)`)).find(b => b && b.offsetParent);
const TURNS = { bj: enabled(['bj-hit', 'bj-stand', 'bj-insurance', 'bj-even-money']), holdem: enabled(['holdem-fold']) };

const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const timeOf = m => Date.parse(m.at) || 0;
function timeLabel(ms) {
  const d = new Date(ms), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { weekday: 'short' })} ${t}`;
}

export function openChat(tableId, poke = () => {}, game = '', live = () => false) {
  injectCss();
  injectLiveCss();
  let msgs = [], last = 0, loaded = false, down = false, unread = 0, dead = false, pulling = false, again = false, timer = null;
  let pend = [], sends = 0, line = Promise.resolve(), nextSend = 0;      // my lines the server hasn't confirmed
  let shown = false, stick = true, below = 0, full = 0, fullW = 0, pageY = 0, logH = 0, outTimer = 0;
  const bubbles = new Set(), rows = new Map();
  const sheet = matchMedia(SHEET), calm = matchMedia('(prefers-reduced-motion: reduce)'), vv = window.visualViewport;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'czc-btn';
  btn.dataset.testid = 'chat-open';
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H10l-4 4v-4H4z"/></svg>'
    + '<span class="czc-badge" data-testid="chat-unread" aria-hidden="true" hidden></span>';
  const badge = btn.querySelector('.czc-badge');
  const peek = btn.cloneNode(true);
  peek.className = 'czc-btn czc-peek';
  peek.dataset.testid = 'chat-peek';
  peek.hidden = true;
  delete peek.lastElementChild.dataset.testid;

  const scrim = document.createElement('div');
  scrim.className = 'czc-scrim';
  scrim.dataset.testid = 'chat-scrim';
  scrim.hidden = true;

  const panel = document.createElement('div');
  panel.className = 'czc-panel';
  panel.dataset.testid = 'chat-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Table chat');
  panel.tabIndex = -1;
  panel.hidden = true;
  panel.innerHTML = `
    <div class="czc-head"><span>Table chat</span><span class="czc-clock" data-testid="chat-clock"></span><button type="button" class="czc-x" aria-label="Close chat" data-testid="chat-close">${icon('M5 5l14 14M19 5L5 19')}</button></div>
    <div class="czc-body">
      <div class="czc-log" data-testid="chat-log" role="log" aria-label="Messages" tabindex="0"></div>
      <button type="button" class="czc-new" data-testid="chat-new" hidden><span></span>${icon('M12 5v14M6 13l6 6 6-6')}</button>
    </div>
    <div class="czc-sr" role="alert"></div>
    <button type="button" class="czc-turn" data-testid="chat-turn" hidden><span></span><b>Back to the table</b></button>
    <div class="czc-quick" role="group" aria-label="Quick lines">${QUICK.map(q => `<button type="button" class="czc-q" data-testid="chat-quick" data-q="${q.replace(/"/g, '&quot;')}">${q}</button>`).join('')}</div>
    <form class="czc-form"><textarea rows="1" maxlength="${MAX}" placeholder="Say something" enterkeyhint="send" autocomplete="off" data-testid="chat-input" aria-label="Chat message"></textarea><button type="submit" class="czc-send" aria-label="Send" aria-disabled="true" data-testid="chat-send">${icon('M12 20V5M5 12l7-7 7 7')}</button></form>`;
  const $ = s => panel.querySelector(s);
  const head = $('.czc-head'), clock = $('.czc-clock'), log = $('.czc-log'), more = $('.czc-new'), turn = $('.czc-turn'), alertEl = $('[role="alert"]');
  const input = $('textarea'), form = $('form'), sendBtn = $('.czc-send');
  document.body.append(peek, scrim, panel);
  // (re)attach the button to the game's top bar; games redraw, so this runs on a timer
  function mount() {
    const [barSel, beforeSel] = HOSTS[game] || [];
    const bar = barSel && document.querySelector(barSel);
    if (bar && game === 'holdem') {
      if (btn.nextElementSibling !== bar) bar.before(btn);
    } else if (bar) {
      const before = beforeSel && bar.querySelector(beforeSel);
      if (btn.parentNode !== bar) bar.insertBefore(btn, before || null);
    } else if (!btn.isConnected) {
      document.body.append(btn);
    }
    btn.classList.toggle('czc-float', btn.parentNode === document.body);
    paintClock();
    paintPeek();
  }
  // the button itself is under the sticky tabs: a copy where nothing is tapped
  function paintPeek() {
    const hero = document.querySelector('.cz-hero'), face = hero?.querySelector('.cz-picky'), home = btn.getBoundingClientRect(), at = hero?.getBoundingClientRect();
    const under = document.querySelector('.cz-tabs')?.getBoundingClientRect().bottom || 0;
    peek.hidden = shown || !sheet.matches || !home.width || !face?.offsetWidth || at.top < -2 || home.top + home.height / 2 > under;
    hero?.classList.toggle('has-peek', !peek.hidden);
    if (peek.hidden) return;
    peek.style.left = `${at.left + hero.clientLeft + face.offsetLeft - 20}px`;   // offsets, not his box: he bobs when he talks
    peek.style.top = `${at.top + hero.clientTop + face.offsetTop + face.offsetHeight / 2}px`;
  }
  function paintClock() {
    const t = (shown && CLOCKS[game]?.()) || '', mine = !!(shown && TURNS[game]?.());
    const set = (el, v) => { if (el.textContent !== v) el.textContent = v; };
    set(clock, mine ? '' : t);
    set(turn.firstElementChild, mine ? t || 'Your turn' : '');
    if (turn.hidden === mine) { turn.hidden = !mine; alertEl.textContent = mine ? 'Your turn at the table.' : ''; settle(); }
  }
  mount();
  paintBadge();

  // ---------- open, close, and where the sheet sits
  const put = () => { panel.hidden = true; panel.classList.remove('is-out'); panel.style.transform = ''; };
  const isSheet = () => shown && sheet.matches;
  function setOpen(on) {
    if (on === shown) return;
    shown = on;
    btn.setAttribute('aria-expanded', String(on));
    clearTimeout(outTimer);
    panel.classList.remove('is-out', 'is-drag');
    if (on) {
      panel.style.transform = '';
      unread = 0; below = 0; stick = true; full = 0;
      pageY = window.scrollY;
      panel.hidden = false;
      if (sheet.matches) {
        panel.focus({ preventScroll: true });                      // puts away a bet box's keyboard too
        bubbles.forEach(b => b.el.remove());
        bubbles.clear();
      }
      layout(); paintBadge(); paintClock(); paintLog();
    } else {
      const wasSheet = !scrim.hidden, mine = panel.contains(document.activeElement);
      input.blur();
      paintBadge();
      layout();
      if (wasSheet) window.scrollTo(0, pageY);                     // Safari may have moved it for the keyboard
      if (mine) btn.focus({ preventScroll: true });
      if (wasSheet && !calm.matches) {
        panel.classList.add('is-out');
        outTimer = setTimeout(put, 180);
      } else put();
    }
  }
  // On a phone the sheet is exactly the bottom of what can be seen: visualViewport shrinks
  // (and slides) when the keyboard comes up, and the message box rides on its edge.
  function layout() {
    const on = isSheet();
    document.documentElement.classList.toggle('czc-lock', on);
    scrim.hidden = !on;
    if (on) panel.setAttribute('aria-modal', 'true'); else panel.removeAttribute('aria-modal');
    if (!on) {
      if (shown) { panel.style.top = panel.style.height = ''; panel.classList.remove('is-typing'); }
      return;
    }
    const zoomed = !!vv && vv.scale > 1.01;
    const h = vv ? vv.height * vv.scale : window.innerHeight, y = vv && !zoomed ? vv.offsetTop : 0;
    if (fullW !== window.innerWidth) { fullW = window.innerWidth; full = 0; }
    full = Math.max(full, h);
    const typing = document.activeElement === input && full - h > 120;
    const gap = typing || h < 480 ? 6 : Math.round(h * 0.3);       // the dealer and the table's clock stay in sight
    panel.classList.toggle('is-typing', typing);
    panel.style.top = `${Math.round(y + gap)}px`;
    panel.style.height = `${Math.round(h - gap)}px`;
    settle();
  }
  const toEnd = (smooth = false) => log.scrollTo({ top: log.scrollHeight, behavior: smooth && !calm.matches ? 'smooth' : 'instant' });
  // the keyboard or a taller message box takes room away: still at the newest line if we were
  function settle() { logH = log.clientHeight; if (shown && stick) toEnd(); }
  const sized = new ResizeObserver(settle);
  sized.observe(log);

  function paintBadge() {
    const failed = !shown && pend.some(p => p.state === 'failed');
    badge.hidden = shown || !(unread || failed);
    badge.classList.toggle('is-failed', failed);
    badge.textContent = failed ? '!' : unread > 9 ? '9+' : String(unread);
    btn.setAttribute('aria-label', failed ? 'Table chat, message not sent' : unread ? `Table chat, ${unread} unread` : 'Table chat');
    peek.setAttribute('aria-label', btn.getAttribute('aria-label'));
    const copy = peek.lastElementChild;
    copy.hidden = badge.hidden;
    copy.className = badge.className;
    copy.textContent = badge.textContent;
    paintPeek();
  }
  function paintNew() {
    more.hidden = !below;
    more.firstElementChild.textContent = below === 1 ? '1 new message' : `${below} new messages`;
  }

  // ---------- the messages: one row each, kept between paints
  function makeRow(m) {
    const row = document.createElement('div');
    row.dataset.testid = 'chat-msg';
    row.dataset.name = m.me ? 'You' : m.name;
    const who = document.createElement('span'), text = document.createElement('div');
    who.className = 'czc-sr';
    who.textContent = (m.me ? 'You' : m.name) + ': ';
    text.className = 'czc-text';
    text.append(who, m.body);
    if (!m.me) row.innerHTML = face(m.name, { attrs: ' aria-hidden="true"' });
    row.append(text);
    return row;
  }
  // an optional line of a row (time, name, retry): made, updated or removed
  function part(row, cls, text, make) {
    let el = row.querySelector(`.${cls}`);
    if (!text) { el?.remove(); return; }
    if (!el) { el = make(); el.classList.add(cls); }
    if (el.dataset.v !== text) { el.dataset.v = text; el.textContent = text; }
  }
  function retryButton(row, p) {
    const el = document.createElement('button');
    el.type = 'button';
    el.dataset.testid = 'chat-retry';
    el.addEventListener('click', () => retry(p));
    row.append(el);
    return el;
  }
  function paintLog() {
    if (!shown) return;
    const items = [...msgs.map(m => ({ key: `m${m.id}`, m })), ...pend.map(m => ({ key: m.key, m }))];
    if (!items.length) {
      const text = loaded ? 'Nobody has said anything. Be the first loser to talk.' : down ? "Can't reach the chat. Still trying." : 'Opening the chat...';
      rows.clear();
      const p = document.createElement('p');
      p.className = 'czc-note';
      p.dataset.testid = 'chat-note';
      p.textContent = text;
      log.replaceChildren(p);
      return;
    }
    // reading back: hold on to the first row in sight, whatever is trimmed above it
    const hold = stick ? null : [...log.children].find(el => el.offsetTop + el.offsetHeight > log.scrollTop);
    const holdTop = hold ? hold.offsetTop : 0;
    log.querySelector('.czc-note')?.remove();
    const keep = new Set(items.map(i => i.key));
    for (const [k, el] of rows) if (!keep.has(k)) { el.remove(); rows.delete(k); }
    const who = m => (m.me ? 'me' : m.picky ? 'picky' : `n:${m.name}`);
    const gap = (a, b) => !a || timeOf(b) - timeOf(a) > TIME_GAP_MS;
    items.forEach(({ key, m }, i) => {
      const prev = items[i - 1]?.m, next = items[i + 1]?.m;
      let row = rows.get(key);
      if (!row) rows.set(key, row = makeRow(m));
      const first = gap(prev, m) || who(prev) !== who(m), end = !next || gap(m, next) || who(next) !== who(m);
      row.className = ['czc-row', first && 'is-first', end && 'is-last', m.me && 'is-me', m.picky && 'is-picky', m.state && `is-${m.state}`].filter(Boolean).join(' ');
      const text = row.querySelector('.czc-text');
      const above = () => { const el = document.createElement('span'); el.setAttribute('aria-hidden', 'true'); text.before(el); return el; };
      part(row, 'czc-time', gap(prev, m) && timeOf(m) ? timeLabel(timeOf(m)) : '', above);
      part(row, 'czc-name', first && !m.me ? m.name : '', above);
      part(row, 'czc-retry', m.state === 'failed' ? `${m.why} Tap to retry` : '', () => retryButton(row, m));
      if (log.children[i] !== row) log.insertBefore(row, log.children[i] || null);
    });
    if (stick) toEnd();
    else if (hold?.isConnected) { const d = hold.offsetTop - holdTop; if (d) log.scrollTop += d; }
    paintNew();
  }

  function bubble(m) {
    if (isSheet()) return;                                 // it's right there in the sheet
    const anchor = seatFor(m) || btn;
    const el = document.createElement('div');
    el.className = 'czc-say' + (m.picky ? ' czc-picky' : '');
    el.dataset.testid = 'chat-bubble';
    el.dataset.name = m.name;
    el.textContent = m.picky ? `Picky: ${m.body}` : m.body;
    document.body.append(el);
    const born = performance.now();
    const b = { el, anchor, born };
    bubbles.add(b);
    place(b);
    setTimeout(() => { el.remove(); bubbles.delete(b); }, BUBBLE_MS);
  }
  // seats get redrawn by the games' polls: find the seat again and follow it
  function place(b) {
    let a = b.anchor;
    if (!a.isConnected || a.offsetParent === null) {
      const m = { name: b.el.dataset.name, me: false, picky: b.el.classList.contains('czc-picky') };
      a = b.anchor = seatFor(m) || btn;
    }
    let r = a.getBoundingClientRect();
    // nobody to point at in sight (Picky, or a seat scrolled under the tabs): beside the button on the room bar, with a name
    const under = peek.hidden ? 0 : document.querySelector('.cz-tabs')?.getBoundingClientRect().bottom || 0;
    const side = r.top < under;
    b.el.classList.toggle('czc-side', side);
    if (side) r = peek.getBoundingClientRect();
    const half = Math.min(b.el.offsetWidth / 2, window.innerWidth / 2 - 4);
    if (side) {
      b.el.style.left = `${r.right + 6 + half}px`;
      b.el.style.top = `${Math.max(4, r.top + (r.height - b.el.offsetHeight) / 2) + b.el.offsetHeight}px`;
      return;
    }
    const x = Math.max(half + 4, Math.min(window.innerWidth - half - 4, r.left + r.width / 2));
    b.el.style.left = `${x}px`;
    b.el.style.top = `${Math.max(b.el.offsetHeight + 4, r.top - 4)}px`;
  }
  let raf = 0;
  (function follow() {
    if (dead) return;
    bubbles.forEach(place);
    raf = requestAnimationFrame(follow);
  })();

  let pulledAt = 0;
  async function pull() {
    if (dead) return;
    if (pulling) { again = true; return; }
    pulling = true; pulledAt = Date.now();
    try {
      const { data, error } = await supabase.rpc('casino_chat', { p_table: tableId, p_after: last });
      if (error) throw error;
      afterReveal(`chat:${tableId}`, () => take(data));   // Picky calls a big win the moment it's paid
    } catch (_) {                                         // the next poll tries again
      if (!loaded && !down && !dead) { down = true; paintLog(); }
    }
    pulling = false;
    if (again) { again = false; pull(); }
  }
  function take(data) {
    if (dead) return;
    const fresh = (data || []).filter(m => m.id > last);
    const wasLoaded = loaded;
    loaded = true;
    if (fresh.length) {
      // a line of mine the poll brings back before (or instead of) the send's own answer
      for (const m of fresh) if (m.me && !msgs.some(x => x.id === m.id)) confirm(pend.find(p => p.body === m.body), m);
      msgs = mergeMessages(msgs, fresh);
      last = msgs[msgs.length - 1].id;
      if (wasLoaded) {
        for (const m of fresh) {
          if (m.me) continue;
          bubble(m);
          if (!shown) unread++;
          else if (!stick) below++;
        }
        paintBadge();
      }
    }
    if (fresh.length || !wasLoaded) paintLog();
  }

  // ---------- sending
  /** The server has this line: its row stays put and stops being pending. */
  function confirm(p, m) {
    if (!p || !pend.includes(p)) return;
    pend = pend.filter(x => x !== p);
    const row = rows.get(p.key);
    if (row) { rows.delete(p.key); rows.set(`m${m.id}`, row); }
  }
  function send(text) {
    const body = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX);
    if (!body) return;
    queue({ key: `p${++sends}`, me: true, body });
  }
  function retry(p) {
    if (p.state !== 'failed') return;
    pend = pend.filter(x => x !== p);
    queue(p);
  }
  function queue(p) {
    p.state = 'sending';
    p.at = new Date().toISOString();
    pend.push(p);
    stick = true; below = 0;
    paintLog();
    line = line.then(() => deliver(p));
  }
  async function deliver(p) {
    const wait = nextSend - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    if (dead) return;
    let data = null, error = null;
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), SEND_TIMEOUT_MS);
    try {
      ({ data, error } = await supabase.rpc('casino_chat_send', { p_table: tableId, p_body: p.body }).abortSignal(stop.signal));
    } catch (e) { error = e; }
    clearTimeout(late);
    if (dead) return;
    nextSend = Date.now() + SEND_GAP_MS;
    if (!error && data && data.id) {
      confirm(p, data);
      msgs = mergeMessages(msgs, [data]);                  // anything others said in between still gets pulled (p_after stays put)
      bubble(data);
      poke();
      pull();
    } else if (pend.includes(p)) {                         // (a poll may have shown it landed after all)
      const said = String(error?.message || '');
      p.state = 'failed';
      p.why = /^casino:/i.test(said) ? `Not sent: ${said.replace(/^casino:\s*/i, '')}.` : 'Not sent.';
      alertEl.textContent = '';
      alertEl.textContent = `Message not sent: ${p.body}`;
    }
    paintBadge();
    paintLog();
  }

  // ---------- controls
  function grow() {
    input.style.overflowY = 'hidden';                      // a scrollbar would narrow the text while it's measured
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight + 2}px`;
    input.style.overflowY = '';
    sendBtn.setAttribute('aria-disabled', String(!input.value.trim()));
  }
  btn.addEventListener('click', () => setOpen(!shown));
  peek.addEventListener('click', () => setOpen(true));
  // no button here takes the focus: the keyboard stays up for the next line, and the
  // sheet can't drop out from under the finger halfway through a tap
  panel.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('.czc-x').addEventListener('click', () => setOpen(false));
  scrim.addEventListener('click', () => setOpen(false));
  turn.addEventListener('click', () => { setOpen(false); TURNS[game]?.()?.scrollIntoView({ block: 'nearest' }); });
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } });
  panel.querySelectorAll('.czc-q').forEach(q => q.addEventListener('click', () => {
    send(q.dataset.q);
    setOpen(false);                                        // one tap and back to the game
  }));
  function submit(e) {
    e.preventDefault();
    send(input.value);
    input.value = '';
    grow();
    input.focus({ preventScroll: true });
  }
  form.addEventListener('submit', submit);
  // Return on any keyboard, on screen or not (a half-typed Japanese word's Return doesn't count)
  input.addEventListener('beforeinput', e => { if (/^insert(LineBreak|Paragraph)$/.test(e.inputType)) submit(e); });
  input.addEventListener('input', grow);
  input.addEventListener('focus', layout);
  input.addEventListener('blur', layout);
  log.addEventListener('scroll', () => {
    if (log.clientHeight !== logH) return;                 // resized, not scrolled: settle() sees to it
    stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    if (stick && below) { below = 0; paintNew(); }
  }, { passive: true });
  more.addEventListener('click', () => toEnd(true));
  // the page behind the sheet stays where it is: only the messages and the quick lines scroll
  const hold = e => {
    if (!isSheet() || e.touches.length > 1) return;
    const own = e.target.closest?.('.czc-log, .czc-quick, textarea');
    if (!own || (own.scrollHeight <= own.clientHeight && own.scrollWidth <= own.clientWidth)) e.preventDefault();
  };
  for (const el of [panel, scrim]) el.addEventListener('touchmove', hold, { passive: false });
  // swipe the header down to close
  let from = null, since = 0;
  head.addEventListener('pointerdown', e => {
    if (!isSheet() || e.target.closest('button')) return;
    from = e.clientY; since = e.timeStamp;
    panel.classList.add('is-drag');
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', e => { if (from !== null) panel.style.transform = `translateY(${Math.max(0, e.clientY - from)}px)`; });
  const drop = e => {
    if (from === null) return;
    const dy = e.clientY - from, flick = dy > 24 && dy / (e.timeStamp - since) > 0.5;
    from = null;
    panel.classList.remove('is-drag');
    if (e.type === 'pointerup' && (dy > 70 || flick)) setOpen(false);
    else panel.style.transform = '';
  };
  head.addEventListener('pointerup', drop);
  head.addEventListener('pointercancel', drop);
  // wide screens: a click anywhere outside the drawer closes it, and still lands on the game
  const outside = e => { if (shown && !sheet.matches && !panel.contains(e.target) && !btn.contains(e.target)) setOpen(false); };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('scroll', paintPeek, { passive: true });
  window.addEventListener('resize', layout);
  vv?.addEventListener('resize', layout);
  vv?.addEventListener('scroll', layout);

  pull();
  timer = setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - pulledAt >= (live() ? LIVE_POLL_MS : POLL_MS) - 100) pull(); }, 2000);
  const mounter = setInterval(mount, 500);

  return {
    pull,
    close() {
      setOpen(false);
      dead = true;
      clearInterval(timer);
      clearInterval(mounter);
      clearTimeout(outTimer);
      cancelAnimationFrame(raf);
      sized.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', paintPeek);
      window.removeEventListener('resize', layout);
      vv?.removeEventListener('resize', layout);
      vv?.removeEventListener('scroll', layout);
      bubbles.forEach(b => b.el.remove());
      bubbles.clear();
      btn.remove();
      peek.remove();
      document.querySelector('.cz-hero')?.classList.remove('has-peek');
      scrim.remove();
      panel.remove();
    },
  };
}
