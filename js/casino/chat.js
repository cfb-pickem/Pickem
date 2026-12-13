// js/casino/chat.js: table chat at a shared table (Charlie 2026-12-12, "add an
// easy chat too when you're sitting at the table with someone").
//
// openChat(tableId, poke, game): a small chat button (with an unread badge) in
// the game's own top bar, next to Leave, so it never floats over the cards or
// the bet controls. It opens a compact drawer at the top of the screen (one-tap
// quick lines and free text, 140 max) that closes on any tap outside it or after
// a quick line, so the bottom controls stay free while it's open. Every new message also pops as a speech bubble over the sender's
// seat for a few seconds, so you can watch the table without opening anything.
// live.js tableLink() opens it for every shared blackjack / hold'em / race table
// and closes it when you leave; solo tables have no chat.
//
// The server (casino_chat / casino_chat_send) decides who may read or write and
// rate limits. After a send we poke the table's broadcast channel; a poke (or the
// 4 s poll underneath) makes everyone pull what's new. No text ever rides the
// broadcast, so only seated players can read the chat.
import { supabase } from '../supabaseClient.js';

export const QUICK = ['Nice hand', 'Unreal', "Dealer's hot", 'Hit me', 'GG', '😂', '🔥'];
export const MAX = 140;
const POLL_MS = 4000;
const BUBBLE_MS = 4000;
const KEEP = 50;

const STYLE = `
.czc-btn{position:relative;float:right;flex:none;z-index:5;width:36px;height:36px;margin-left:.35rem;border-radius:50%;
  border:2px solid var(--cfp-gold-2,#F0C75E);background:rgba(10,20,14,.88);color:#fff;font-size:1rem;line-height:1;display:flex;
  align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.45);cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.czc-btn.czc-float{position:fixed;float:none;right:max(.5rem,env(safe-area-inset-right));top:max(4rem,env(safe-area-inset-top));z-index:60}
.czc-btn[aria-expanded="true"]{background:var(--cfp-gold-2,#F0C75E);color:#111}
.czc-badge{position:absolute;top:-5px;right:-5px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:#ef4444;color:#fff;
  font:700 .7rem/18px system-ui,sans-serif;text-align:center}
.czc-badge[hidden]{display:none}
.czc-panel{position:fixed;right:max(.5rem,env(safe-area-inset-right));top:max(.5rem,env(safe-area-inset-top));z-index:61;
  width:min(20rem,calc(100vw - 1rem));max-height:min(18rem,36vh);display:flex;flex-direction:column;border-radius:14px;
  background:rgba(12,22,16,.96);border:1px solid rgba(240,199,94,.55);box-shadow:0 10px 30px rgba(0,0,0,.6);color:#f3f4f6;overflow:hidden}
.czc-panel[hidden]{display:none}
.czc-head{display:flex;align-items:center;justify-content:space-between;padding:.35rem .4rem .35rem .7rem;font:600 .8rem/1 'Oswald',sans-serif;
  letter-spacing:.06em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E)}
.czc-x{background:none;border:0;color:#d1d5db;font-size:1.25rem;line-height:1;width:32px;height:28px;cursor:pointer;touch-action:manipulation}
.czc-log{flex:1 1 auto;min-height:3rem;overflow-y:auto;overscroll-behavior:contain;padding:.1rem .7rem .3rem;font-size:.85rem;line-height:1.3}
.czc-log p{margin:.18rem 0;word-wrap:break-word;overflow-wrap:anywhere}
.czc-log b{color:#fde68a;font-weight:700}
.czc-log .czc-me b{color:#93c5fd}
.czc-log .czc-picky b{color:var(--cfp-gold-2,#F0C75E)}
.czc-log .czc-picky span{font-style:italic}
.czc-empty{color:#9ca3af;font-style:italic}
.czc-quick{display:flex;gap:.3rem;overflow-x:auto;padding:.35rem .5rem;border-top:1px solid rgba(255,255,255,.08);scrollbar-width:none}
.czc-quick::-webkit-scrollbar{display:none}
.czc-q{flex:none;border:1px solid rgba(240,199,94,.5);background:rgba(240,199,94,.12);color:#fef3c7;border-radius:999px;padding:.3rem .6rem;
  font:600 .8rem/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;white-space:nowrap}
.czc-form{display:flex;gap:.3rem;padding:0 .5rem .5rem}
.czc-form input{flex:1;min-width:0;font-size:16px;padding:.35rem .5rem;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:#0b0f0c;color:#fff}
.czc-form button{border:0;border-radius:8px;background:var(--cfp-gold-2,#F0C75E);color:#111;font:700 .8rem/1 system-ui,sans-serif;padding:0 .7rem;cursor:pointer;touch-action:manipulation}
.czc-err{color:#fca5a5;font-size:.75rem;padding:0 .7rem .35rem}
.czc-err:empty{display:none}
.czc-say{position:fixed;z-index:59;max-width:min(13rem,60vw);transform:translate(-50%,-100%);pointer-events:none;padding:.3rem .6rem;border-radius:12px;
  background:#fff;color:#111;font:600 .82rem/1.2 system-ui,sans-serif;box-shadow:0 3px 12px rgba(0,0,0,.45);overflow-wrap:anywhere;
  animation:czc-say ${BUBBLE_MS}ms ease-out both}
.czc-say::after{content:"";position:absolute;left:50%;bottom:-6px;margin-left:-6px;border:6px solid transparent;border-bottom:0;border-top-color:#fff}
.czc-say.czc-picky{background:#fde68a}
@keyframes czc-say{0%{opacity:0;margin-top:8px}8%{opacity:1;margin-top:0}85%{opacity:1}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.czc-say{animation:none}}
`;

function injectCss() {
  if (document.getElementById('casino-chat-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-chat-css';
  s.textContent = STYLE;
  document.head.appendChild(s);
}

const clean = e => String((e && e.message) || e || 'Chat is down').replace(/^casino:\s*/i, '').replace(/^./, c => c.toUpperCase());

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

export function openChat(tableId, poke = () => {}, game = '') {
  injectCss();
  let msgs = [], last = 0, loaded = false, unread = 0, dead = false, pulling = false, again = false, timer = null;
  const bubbles = new Set();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'czc-btn';
  btn.dataset.testid = 'chat-open';
  btn.setAttribute('aria-label', 'Table chat');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '💬<span class="czc-badge" data-testid="chat-unread" hidden></span>';
  const badge = btn.querySelector('.czc-badge');

  const panel = document.createElement('div');
  panel.className = 'czc-panel';
  panel.dataset.testid = 'chat-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="czc-head"><span>Table chat</span><button type="button" class="czc-x" aria-label="Close chat" data-testid="chat-close">×</button></div>
    <div class="czc-log" data-testid="chat-log" aria-live="polite"></div>
    <div class="czc-err" data-testid="chat-error"></div>
    <div class="czc-quick">${QUICK.map(q => `<button type="button" class="czc-q" data-testid="chat-quick" data-q="${q.replace(/"/g, '&quot;')}">${q}</button>`).join('')}</div>
    <form class="czc-form"><input type="text" maxlength="${MAX}" placeholder="Say something" enterkeyhint="send" autocomplete="off" data-testid="chat-input" aria-label="Chat message"><button type="submit" data-testid="chat-send">Send</button></form>`;
  const log = panel.querySelector('.czc-log'), err = panel.querySelector('.czc-err');
  const input = panel.querySelector('input'), form = panel.querySelector('form');
  document.body.append(panel);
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
  }
  mount();

  const isOpen = () => !panel.hidden;
  function setOpen(on) {
    panel.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    if (on) { unread = 0; paintBadge(); paintLog(); log.scrollTop = log.scrollHeight; }
    else { err.textContent = ''; input.blur(); }
  }
  function paintBadge() {
    badge.hidden = !unread;
    badge.textContent = unread > 9 ? '9+' : String(unread);
  }
  function paintLog() {
    log.replaceChildren();
    if (!msgs.length) {
      const p = document.createElement('p');
      p.className = 'czc-empty';
      p.textContent = 'Nobody has said anything. Be the first loser to talk.';
      log.append(p);
      return;
    }
    for (const m of msgs) {
      const p = document.createElement('p');
      p.dataset.testid = 'chat-msg';
      if (m.me) p.className = 'czc-me';
      if (m.picky) p.className = 'czc-picky';
      const b = document.createElement('b'), s = document.createElement('span');
      b.textContent = (m.me ? 'You' : m.name) + ': ';
      s.textContent = m.body;
      p.append(b, s);
      log.append(p);
    }
  }

  function bubble(m) {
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
    const r = a.getBoundingClientRect();
    const half = Math.min(b.el.offsetWidth / 2, window.innerWidth / 2 - 4);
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

  async function pull() {
    if (dead) return;
    if (pulling) { again = true; return; }
    pulling = true;
    try {
      const { data, error } = await supabase.rpc('casino_chat', { p_table: tableId, p_after: last });
      if (error) throw error;
      const fresh = (data || []).filter(m => m.id > last);
      if (fresh.length) {
        msgs = mergeMessages(msgs, fresh);
        last = msgs[msgs.length - 1].id;
        if (loaded) {
          for (const m of fresh) {
            if (!m.me) bubble(m);
            if (!m.me && !isOpen()) unread++;
          }
          paintBadge();
        }
        if (isOpen()) { const end = log.scrollHeight - log.scrollTop - log.clientHeight < 24; paintLog(); if (end) log.scrollTop = log.scrollHeight; }
      }
      loaded = true;
    } catch (_) { /* the next poll tries again */ }
    pulling = false;
    if (again) { again = false; pull(); }
  }

  async function send(text) {
    const body = String(text || '').trim();
    if (!body) return false;
    err.textContent = '';
    const { data, error } = await supabase.rpc('casino_chat_send', { p_table: tableId, p_body: body.slice(0, MAX) });
    if (error) { err.textContent = clean(error); log.scrollTop = log.scrollHeight; return false; }
    if (data && data.id) {
      msgs = mergeMessages(msgs, [data]);
      if (data.id > last && loaded) {
        // anything others said in between still gets pulled (p_after stays put)
        bubble(data);
      }
      paintLog();
      log.scrollTop = log.scrollHeight;
    }
    poke();
    pull();
    return true;
  }

  btn.addEventListener('click', () => setOpen(!isOpen()));
  panel.querySelector('.czc-x').addEventListener('click', () => setOpen(false));
  panel.querySelectorAll('.czc-q').forEach(q => q.addEventListener('click', async () => {
    if (await send(q.dataset.q)) setOpen(false);      // one tap and back to the game
  }));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (await send(input.value)) input.value = '';
  });
  // a tap anywhere outside the drawer closes it, and the tap still lands on the game
  const outside = e => { if (isOpen() && !panel.contains(e.target) && !btn.contains(e.target)) setOpen(false); };
  document.addEventListener('pointerdown', outside, true);

  pull();
  timer = setInterval(() => { if (document.visibilityState === 'visible') pull(); }, POLL_MS);
  const mounter = setInterval(mount, 500);

  return {
    pull,
    close() {
      dead = true;
      clearInterval(timer);
      clearInterval(mounter);
      cancelAnimationFrame(raf);
      document.removeEventListener('pointerdown', outside, true);
      bubbles.forEach(b => b.el.remove());
      bubbles.clear();
      btn.remove();
      panel.remove();
    },
  };
}
