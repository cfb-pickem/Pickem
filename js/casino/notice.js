// js/casino/notice.js: the casino's one notification line. Every reward, promo and
// plain message goes through notify() (casino.toast(text) is notify(text)).
//
// Charlie, 2026-12-13 (twice): the pop-ups ate the iPhone screen, then the thin banner
// floated over the reels and the bet row. A notice never covers the game now:
//   * small routine rewards (notify({ routine: true, ... }): the Diamond bonus on a win)
//     never show a line at all. The balance pulses with a tiny "+$50" under it, at most
//     once every 2 minutes per kind; the rest fold in silently and add up in the
//     session total (routineTotals(), shown in each game's session stats line);
//   * everything else is one slim line (~30 px) that sits ON the room bar, over Picky's
//     quip row, when the bar is on screen (always, on a phone: it's sticky). It moves
//     with the bar and covers nothing but Picky's line, which comes back when it goes;
//   * with no bar on screen (a wide screen scrolled down) it docks at the very bottom,
//     above Safari's toolbar and the home bar, and the page gets that much room at its
//     end; if a control is right there it docks at the top instead;
//   * short text with the amount ("♠ Players Club +$1,000"), gone after ~2.5 s unless it
//     needs a tap; tap it to read the details (the timer waits), tap x or swipe it away;
//   * several at once queue behind it as "+2 more", never a stack;
//   * a notice that needs an answer (claim, accept, open) keeps one compact button;
//   * the bounce-back wagering clock (offers.js) folds into it as a small chip while a
//     notice is up.
// The celebration is the icon's little pop and a shine across the line, both off under
// prefers-reduced-motion.
//
//   notify('Pick a bet first')
//   notify({ icon: '💎', text: 'Diamond bonus', amount: 1245, routine: true, key: 'diamond-bonus' })
//   notify({ icon: '🎁', text: 'Daily chest', detail: '...', action: { label: 'Open', run: async n => { ... } } })
//
// Options: icon, text, amount (shown as +$X), detail (the tap-to-read text), action
// { label, testid, run(handle) } (run may be async; return false to keep the notice up),
// kind 'info' | 'reward' | 'offer' (default from the rest), ttl (ms), key (a newer notice
// with the same key replaces the older one; for routine ones, the kind that's rate
// limited and totalled), routine (see above; label = the name in the session total),
// testid (on the line while it shows), onClose(reason). Returns { update(opts), close() }
// (a routine one's handle has .ticked: did the balance show it).
// Plain messages ('info') answer a tap, so they show at once; a reward they interrupt
// goes back to the front of the line.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = n => `+$${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

const CSS = `
.czn{position:fixed;z-index:395;left:50%;bottom:calc(env(safe-area-inset-bottom) + var(--czn-bar,0px) + .4rem);
  transform:translateX(-50%);width:min(30rem,calc(100vw - 1rem));box-sizing:border-box;
  border-radius:.7rem;border:1px solid rgba(218,165,32,.6);background:#11141a;color:#f5f0e0;
  box-shadow:0 6px 20px rgba(0,0,0,.55);touch-action:none;user-select:none;-webkit-user-select:none;overflow:visible;
  transition:opacity .18s ease,transform .18s ease}
.czn[hidden]{display:none}
.czn.is-in{animation:czn-in .22s ease-out}
.czn.is-out{opacity:0;transform:translateX(-50%) translateY(8px)}
.czn.is-gone-l{opacity:0;transform:translateX(-150%)}
.czn.is-gone-r{opacity:0;transform:translateX(50%)}
@keyframes czn-in{from{opacity:0;transform:translateX(-50%) translateY(8px)}to{opacity:1;transform:translateX(-50%)}}
.czn[data-kind="reward"]{border-color:#f0c75e;background:linear-gradient(90deg,#3c2c08,#11141a 55%)}
.czn button{min-height:0;min-width:0;margin:0}
.czn[data-kind="offer"]{border-color:#f0c75e}
.czn-row{position:relative;display:flex;align-items:center;gap:.4rem;height:34px;padding:0 .1rem 0 .55rem;overflow:hidden;border-radius:.7rem}
.czn-ico{flex:none;font-size:1rem;line-height:1}
.czn-main{flex:1 1 auto;min-width:0;height:100%;display:flex;align-items:center;gap:.35rem;padding:0;border:0;background:none;color:inherit;
  font:500 .8rem/1.1 system-ui,-apple-system,sans-serif;text-align:left;cursor:pointer}
.czn-text{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;display:block}
.czn[data-kind="reward"] .czn-text,.czn[data-kind="offer"] .czn-text{font:600 .84rem/1.2 'Oswald',sans-serif;letter-spacing:.03em}
.czn-amt{flex:none;font:700 1rem/1 'Teko','Oswald',sans-serif;color:#4ade80;letter-spacing:.02em}
.czn-amt:empty{display:none}
.czn-more,.czn-clock{flex:none;height:22px;padding:0 .4rem;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);
  color:#e5e7eb;font:600 .66rem/20px 'Oswald',sans-serif;letter-spacing:.04em;white-space:nowrap;cursor:pointer}
.czn-clock{cursor:default;color:#F0C75E;font-variant-numeric:tabular-nums}
.czn-clock.is-low{color:#f87171}
.czn-act{flex:none;height:26px;padding:0 .7rem;border-radius:.45rem;border:0;cursor:pointer;
  background:linear-gradient(180deg,#F0C75E,#DAA520);color:#111;font:700 .74rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czn-act[disabled]{opacity:.55;cursor:default}
.czn-x{flex:none;width:30px;height:32px;padding:0;border:0;background:none;color:#9ca3af;font-size:1.1rem;line-height:1;cursor:pointer}
.czn-detail{position:absolute;left:0;right:0;bottom:calc(100% + 4px);max-height:40vh;overflow:auto;padding:.55rem .75rem;border-radius:.7rem;
  border:1px solid rgba(218,165,32,.5);background:rgba(17,20,26,.98);color:#e5e7eb;font-size:.84rem;line-height:1.35;box-shadow:0 6px 20px rgba(0,0,0,.5)}
.czn-detail[hidden]{display:none}
.czn-shine{position:absolute;inset:0;pointer-events:none;background:linear-gradient(100deg,transparent 30%,rgba(255,240,190,.35) 50%,transparent 70%);
  transform:translateX(-100%);animation:czn-shine 1.1s ease-out .15s 1 forwards}
@keyframes czn-shine{to{transform:translateX(100%)}}
.czn.is-in .czn-ico{animation:czn-pop .5s cubic-bezier(.2,1.8,.4,1)}
@keyframes czn-pop{0%{transform:scale(.4)}100%{transform:scale(1)}}
.czo-clock.czn-covered{display:none!important}
/* In the header (a phone: the sticky room bar): the line sits on Picky's quip row, inside the bar.
   It moves with the bar and is over nothing but Picky's line, which comes back when it goes. */
.czn.in-head{position:absolute;left:var(--czn-l,.4rem);width:var(--czn-w,calc(100% - .8rem));top:var(--czn-t,auto);bottom:auto;transform:none;
  z-index:5;box-shadow:none;border-radius:.5rem}
.czn.in-head .czn-row{height:var(--czn-h,30px);border-radius:.5rem}
.czn.in-head.is-in{animation:czn-fade .2s ease-out}
.czn.in-head.is-out,.czn.in-head.is-gone-l,.czn.in-head.is-gone-r{opacity:0;transform:none}
@keyframes czn-fade{from{opacity:0}to{opacity:1}}
.czn.in-head .czn-detail{bottom:auto;top:calc(100% + 4px)}
.cz-hero:has(> .czn .czn-detail:not([hidden])){overflow:visible}
/* Docked at the very bottom of the screen (no room bar on screen): a full-width strip on a phone,
   above Safari's toolbar and the home bar; the page gets the same room at its end. */
.czn.is-top{bottom:auto;top:calc(max(env(safe-area-inset-top), var(--czn-top,0px)) + .4rem)}
.czn.is-top .czn-detail{bottom:auto;top:calc(100% + 4px)}
.cz-bal{position:relative}
.czn-tick{position:absolute;right:0;top:100%;z-index:6;pointer-events:none;white-space:nowrap;padding:0 .3rem;border-radius:999px;
  background:#0b0d10;border:1px solid rgba(74,222,128,.45);font:700 .8rem/1.25 'Teko','Oswald',sans-serif;letter-spacing:.03em;color:#4ade80;animation:czn-tick 1.6s ease-out forwards}
@keyframes czn-tick{0%{opacity:0;transform:translateY(4px)}15%{opacity:1;transform:none}75%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}
.cz-bal-num.czn-pulse{animation:czn-pulse .6s ease-out}
@keyframes czn-pulse{40%{transform:scale(1.12);text-shadow:0 0 10px rgba(74,222,128,.7)}}
@media (max-width:600px){
  .czn:not(.in-head){width:calc(100vw - .5rem)}
}
@media (prefers-reduced-motion:reduce){.czn,.czn.is-in,.czn.is-in .czn-ico{animation:none;transition:none}.czn-shine{display:none}
  .czn-tick{animation:none;opacity:1}.cz-bal-num.czn-pulse{animation:none}}
`;

let root = null;
let cur = null;
const queue = [];
let seq = 0;
let tick = null;
let lastTick = 0;
let hover = false;
let drag = null;
let swiped = false;

function addCss() {
  if (document.getElementById('czn-css')) return;
  const s = document.createElement('style');
  s.id = 'czn-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function build() {
  if (root) return root;
  addCss();
  root = document.createElement('div');
  root.className = 'czn cz-toast';
  root.hidden = true;
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.innerHTML = `<div class="czn-detail" data-testid="casino-notice-detail" hidden></div>
    <div class="czn-row"><span class="czn-ico" aria-hidden="true"></span>
      <button type="button" class="czn-main" data-testid="casino-notice-main" aria-expanded="false"><span class="czn-text" data-testid="casino-notice-text"></span><b class="czn-amt" data-testid="casino-notice-amount"></b></button>
      <span class="czn-clock" data-testid="casino-notice-clock" hidden></span>
      <button type="button" class="czn-more" data-testid="casino-notice-more" hidden></button>
      <button type="button" class="czn-act" hidden></button>
      <button type="button" class="czn-x" data-testid="casino-notice-close" aria-label="Dismiss">&times;</button></div>`;
  root.querySelector('.czn-main').addEventListener('click', () => {
    if (swiped || !cur) return;
    if (cur.detail) setExpanded(!cur.expanded);
    else close(cur, 'tap');
  });
  root.querySelector('.czn-x').addEventListener('click', () => { if (!swiped && cur) close(cur, 'dismiss'); });
  root.querySelector('.czn-more').addEventListener('click', () => { if (!swiped && cur) close(cur, 'next'); });
  root.querySelector('.czn-act').addEventListener('click', () => { if (!swiped && cur) runAction(cur); });
  root.addEventListener('mouseenter', () => { hover = true; });
  root.addEventListener('mouseleave', () => { hover = false; });
  root.addEventListener('pointerdown', down);
  document.body.appendChild(root);
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true });
  window.visualViewport?.addEventListener('resize', place);
  return root;
}

// ---- swipe away (sideways, or down)
function down(e) {
  if (!cur || (e.pointerType === 'mouse' && e.button !== 0)) return;
  swiped = false;
  drag = { x: e.clientX, y: e.clientY, id: e.pointerId, dx: 0, dy: 0 };
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
}
function move(e) {
  if (!drag || e.pointerId !== drag.id) return;
  drag.dx = e.clientX - drag.x;
  drag.dy = Math.max(0, e.clientY - drag.y);
  if (Math.abs(drag.dx) > 8 || drag.dy > 8) {
    swiped = true;
    try { root.setPointerCapture(drag.id); } catch (err) { /* already released */ }
    root.style.transition = 'none';
    root.style.transform = `translateX(calc(${root.classList.contains('in-head') ? '' : '-50% + '}${drag.dx}px)) translateY(${drag.dy}px)`;
    root.style.opacity = String(Math.max(.25, 1 - Math.abs(drag.dx) / 260 - drag.dy / 120));
  }
}
function up() {
  if (!drag) return;
  const { dx, dy } = drag;
  drag = null;
  root.removeEventListener('pointermove', move);
  root.removeEventListener('pointerup', up);
  root.removeEventListener('pointercancel', up);
  root.style.transition = '';
  root.style.transform = '';
  root.style.opacity = '';
  if (swiped && cur && (Math.abs(dx) > 56 || dy > 28)) close(cur, 'swipe', dx < 0 ? 'l' : dy > Math.abs(dx) ? 'd' : 'r');
  setTimeout(() => { swiped = false; }, 0);   // the click that ends a drag is not a tap
}

// ---- the queue
function defaultTtl(n) {
  if (n.action) return 10000;
  if (n.kind === 'reward') return 2600;
  return Math.min(5000, Math.max(2600, 1600 + 40 * String(n.text || '').length));
}

function kindOf(n) {
  if (n.kind) return n.kind;
  if (n.action) return 'offer';
  if (n.amount != null) return 'reward';
  return 'info';
}

export function notify(opts) {
  const o = typeof opts === 'string' ? { text: opts } : { ...opts };
  if (o.routine) { const ticked = routine(o); return { update() {}, close() {}, open: false, ticked }; }
  const n = { ...o, id: ++seq, expanded: false, busy: false };
  n.kind = kindOf(n);
  n.left = n.ttl || defaultTtl(n);
  build();
  if (n.key) {
    const i = queue.findIndex(x => x.key === n.key);
    if (i >= 0) queue.splice(i, 1);
    if (cur && cur.key === n.key) { show(n); return handle(n); }
  }
  if (!cur) show(n);
  else if (n.kind === 'info' && !cur.busy) {
    // a plain message answers the player's tap: now. A reward it interrupts waits at the front.
    if (cur.kind !== 'info') { cur.expanded = false; cur.left = Math.max(cur.left, 3000); queue.unshift(cur); }
    show(n);
  } else if (n.kind === 'info') queue.unshift(n);
  else queue.push(n);
  paintMore();
  return handle(n);
}

function handle(n) {
  return {
    update(o) {
      Object.assign(n, o);
      n.touched = true;
      if (o.kind === undefined) n.kind = kindOf({ ...n, kind: undefined });
      if (o.ttl !== undefined) n.left = o.ttl;
      else if (o.action !== undefined || o.amount !== undefined || o.text !== undefined) n.left = Math.max(n.left, defaultTtl(n));
      if (cur === n) paint(true);
    },
    close() { close(n, 'code'); },
    get open() { return cur === n || queue.includes(n); },
  };
}

function show(n) {
  cur = n;
  paint(false);
  root.hidden = false;
  root.classList.remove('is-out', 'is-gone-l', 'is-gone-r', 'is-in');
  void root.offsetWidth;
  if (!reduced()) root.classList.add('is-in');
  root.querySelector('.czn-shine')?.remove();
  if (n.kind === 'reward' && n.celebrate !== false && !reduced()) {
    const s = document.createElement('i');
    s.className = 'czn-shine';
    root.querySelector('.czn-row').appendChild(s);
    setTimeout(() => s.remove(), 1400);
  }
  place();
  lastTick = performance.now();
  clearInterval(tick);
  tick = setInterval(step, 200);
}

function paint(again) {
  const n = cur;
  root.dataset.kind = n.kind;
  if (n.testid) root.dataset.testid = n.testid; else root.dataset.testid = 'casino-notice';
  root.querySelector('.czn-ico').textContent = n.icon || '';
  root.querySelector('.czn-ico').hidden = !n.icon;
  root.querySelector('.czn-text').textContent = n.text || '';
  root.querySelector('.czn-amt').textContent = n.amount != null ? money(n.amount) : '';
  const main = root.querySelector('.czn-main');
  main.setAttribute('aria-expanded', String(!!n.expanded));
  main.setAttribute('aria-label', [n.text, n.amount != null ? money(n.amount) : '', n.detail ? '(tap for details)' : ''].filter(Boolean).join(' '));
  const det = root.querySelector('.czn-detail');
  det.innerHTML = n.detail ? esc(n.detail).replace(/\n/g, '<br>') : '';
  det.hidden = !(n.detail && n.expanded);
  const act = root.querySelector('.czn-act');
  act.hidden = !n.action;
  if (n.action) {
    act.textContent = n.action.label || 'OK';
    act.disabled = !!n.busy;
    if (n.action.testid) act.dataset.testid = n.action.testid; else act.dataset.testid = 'casino-notice-action';
  }
  paintMore();
  paintClock();
  if (again) place();
}

function paintMore() {
  if (!root) return;
  const m = root.querySelector('.czn-more');
  m.hidden = !queue.length;
  m.textContent = `+${queue.length} more`;
  m.setAttribute('aria-label', `${queue.length} more: show the next one`);
}

// The bounce-back wagering clock (offers.js .czo-clock) folds into the banner while one shows.
function paintClock() {
  const clock = document.querySelector('.czo-clock');
  const chip = root.querySelector('.czn-clock');
  const t = clock?.querySelector('.czo-clock-t')?.textContent || '';
  const on = !!(cur && clock && t);
  chip.hidden = !on;
  if (on) { chip.textContent = `⏱ ${t}`; chip.classList.toggle('is-low', clock.classList.contains('is-low')); }
  document.querySelectorAll('.czo-clock').forEach(c => c.classList.toggle('czn-covered', !!cur));
}

function setExpanded(on) {
  if (!cur) return;
  cur.expanded = on;
  if (on) cur.left = Math.max(cur.left, 2500);   // after reading, a moment before it goes
  paint(true);
}

async function runAction(n) {
  if (n.busy || !n.action?.run) return;
  n.busy = true;
  n.touched = false;
  paint(true);
  let keep = false;
  try { keep = (await n.action.run(handle(n))) === false; } catch (e) { keep = true; }
  n.busy = false;
  if (cur !== n) return;
  // run() can turn the notice into its result (handle.update inside run): that one shows out its time
  if (keep || n.touched) { lastTick = performance.now(); paint(true); return; }
  close(n, 'action');
}

function step() {
  if (!cur) { clearInterval(tick); tick = null; return; }
  const now = performance.now();
  const dt = now - lastTick;
  lastTick = now;
  paintClock();
  place();
  const paused = cur.expanded || cur.busy || hover || drag || document.hidden || underChat();
  if (paused) return;
  // something is waiting: this one makes room sooner
  const limit = queue.length ? 2600 : Infinity;
  cur.left = Math.min(cur.left, limit) - dt;
  if (cur.left <= 0) close(cur, 'timeout');
}

// The table chat opens over the room bar: a notice under it waits until it closes.
function underChat() {
  if (!root.classList.contains('in-head')) return false;
  const a = root.getBoundingClientRect();
  return [...document.querySelectorAll('.czc-panel:not([hidden])')].some(p => {
    const r = p.getBoundingClientRect();
    return r.width && r.bottom > a.top && r.top < a.bottom && r.right > a.left && r.left < a.right;
  });
}

function close(n, reason, dir) {
  const qi = queue.indexOf(n);
  if (qi >= 0) { queue.splice(qi, 1); paintMore(); n.onClose?.(reason); return; }
  if (cur !== n) return;
  cur = null;
  clearInterval(tick);
  tick = null;
  try { n.onClose?.(reason); } catch (e) { /* a callback can't break the line */ }
  const next = () => {
    if (cur) return;
    const nx = queue.shift();
    if (nx) show(nx);
    else { root.hidden = true; root.dataset.testid = 'casino-notice'; root.classList.remove('is-out', 'is-gone-l', 'is-gone-r'); padPage(false); paintClock(); }
  };
  if (reduced()) { next(); return; }
  root.classList.add(dir === 'l' ? 'is-gone-l' : dir === 'r' ? 'is-gone-r' : 'is-out');
  setTimeout(next, 180);
}

// ---- small routine rewards: a tick on the balance, not a line
const ROUTINE_GAP = 120000;   // at most one tick per kind every 2 minutes
const RKEY = 'czn-routine';
function readRoutine() { try { return JSON.parse(sessionStorage.getItem(RKEY) || '{}') || {}; } catch { return {}; } }

function routine(o) {
  const key = o.key || o.text || 'routine';
  const all = readRoutine();
  const t = all[key] || { icon: '', label: '', total: 0, at: 0 };
  t.icon = o.icon || t.icon;
  t.label = o.label || o.text || t.label;
  t.total += Math.max(0, Math.round(Number(o.amount) || 0));
  const now = Date.now();
  const show = now - (Number(t.at) || 0) >= ROUTINE_GAP;
  if (show) t.at = now;
  all[key] = t;
  try { sessionStorage.setItem(RKEY, JSON.stringify(all)); } catch { /* private mode: no total */ }
  document.dispatchEvent(new CustomEvent('casino:routine', { detail: { key, ...t } }));
  if (show) tickBalance(o);
  return show;
}

// this tab's running totals: [{ key, icon, label, total }]
export function routineTotals() {
  return Object.entries(readRoutine()).map(([key, t]) => ({ key, icon: t.icon, label: t.label, total: t.total })).filter(t => t.total > 0);
}

function tickBalance(o) {
  addCss();
  const bal = document.querySelector('#cz-casino:not([hidden]) .cz-bal');
  if (!bal) return;
  bal.querySelector('.czn-tick')?.remove();
  const t = document.createElement('span');
  t.className = 'czn-tick';
  t.dataset.testid = 'casino-balance-tick';
  t.textContent = `${o.icon ? o.icon + ' ' : ''}${money(o.amount)}`;
  bal.appendChild(t);
  setTimeout(() => t.remove(), 1700);
  const num = bal.querySelector('.cz-bal-num');
  if (num && !reduced()) { num.classList.remove('czn-pulse'); void num.offsetWidth; num.classList.add('czn-pulse'); setTimeout(() => num.classList.remove('czn-pulse'), 700); }
}

// ---- where the line goes: never over the game
// 1. On the room bar, over Picky's quip row, when the bar is on screen.
// 2. Else docked at the very bottom (page padded to match), or the top if a control is there.
const CONTROLS = 'button,a[href],input,select,textarea,[role="button"],[tabindex]:not([tabindex="-1"]),label';

function obstacles() {
  const out = [];
  const scopes = [...document.querySelectorAll('.cz-panel:not([hidden]):not([data-panel="leaderboard"]), .czc-btn, .czc-panel, .cv-hold')];
  for (const s of scopes) {
    const els = s.matches(CONTROLS) ? [s] : [];
    els.push(...s.querySelectorAll(CONTROLS));
    if (s.classList.contains('czc-panel') || s.classList.contains('cv-hold')) els.push(s);
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height && r.bottom > 0 && r.top < innerHeight) out.push(r);
    }
  }
  return out;
}

// The room bar, if it's on screen with Picky's quip row showing.
export function headSlot() {
  const hero = document.querySelector('#cz-casino:not([hidden]) .cz-hero');
  if (!hero) return null;
  const r = hero.getBoundingClientRect();
  if (!r.height || r.top < -2 || r.bottom > innerHeight * 0.5) return null;
  const says = hero.querySelector('.cz-says');
  if (!says || getComputedStyle(says).display === 'none') return null;
  const sr = says.getBoundingClientRect();
  if (!sr.width || !sr.height) return null;
  return { hero, r, sr };
}

// Put el on the room bar's quip row (sets --czn-l/-w/-t/-h and class in-head). False if no bar.
// The bonus wagering clock (offers.js) docks the same way.
export function dockInHead(el) {
  const slot = headSlot();
  if (!slot) {
    el.classList.remove('in-head');
    if (el.parentNode !== document.body) document.body.appendChild(el);
    return false;
  }
  const { hero, r, sr } = slot;
  if (el.parentNode !== hero) {
    if (getComputedStyle(hero).position === 'static') hero.style.position = 'relative';
    hero.appendChild(el);
  }
  el.classList.add('in-head');
  const h = Math.round(Math.max(28, Math.min(34, sr.height + 4)));
  const top = sr.top + (sr.height - h) / 2;
  const bl = hero.clientLeft || 0, bt = hero.clientTop || 0;
  el.style.setProperty('--czn-l', `${Math.round(sr.left - r.left - bl - 4)}px`);
  el.style.setProperty('--czn-w', `${Math.round(sr.width + 8)}px`);
  el.style.setProperty('--czn-t', `${Math.round(top - r.top - bt)}px`);
  el.style.setProperty('--czn-h', `${h}px`);
  return true;
}

let padded = false;
function padPage(on, h = 0) {
  if (on === padded && !on) return;
  padded = on;
  document.body.style.paddingBottom = on ? `${h}px` : '';
}

function place() {
  if (!root || root.hidden || !cur) return;
  root.classList.remove('is-top');
  if (dockInHead(root)) { padPage(false); return; }
  // Safari's toolbar: the part of the layout viewport it hides
  const vv = window.visualViewport;
  const bar = vv ? Math.max(0, Math.round(innerHeight - (vv.offsetTop + vv.height))) : 0;
  root.style.setProperty('--czn-bar', `${bar}px`);
  const r0 = root.getBoundingClientRect();
  if (!r0.height) return;
  padPage(true, Math.round(innerHeight - r0.top + 4));
  const hit = (top, bottom) => obstacles().some(c => c.bottom > top + 1 && c.top < bottom - 1 && c.right > r0.left && c.left < r0.right);
  if (!hit(r0.top, r0.bottom)) return;
  // a control is down there: the top of the screen, under any sticky tabs
  let under = 0;
  for (const el of document.querySelectorAll('.cz-hero, .cz-tabs')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.top < 140 && r.bottom > 0 && getComputedStyle(el).position === 'sticky') under = Math.max(under, r.bottom);
  }
  root.style.setProperty('--czn-top', `${Math.round(under)}px`);
  root.classList.add('is-top');
  padPage(false);
}

// for tests and other modules: is a notice up?
export const noticeOpen = () => !!cur;
