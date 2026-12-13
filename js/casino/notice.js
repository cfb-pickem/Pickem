// js/casino/notice.js: the casino's one notification banner. Every reward, promo and
// plain message goes through notify() (casino.toast(text) is notify(text)).
//
// Charlie, 2026-12-13: the Players Club +1,000 and Diamond bonus pop-ups ate the
// iPhone screen. Now it's one thin line pinned to the bottom (a centered pill of the
// same height on a wide screen):
//   * short text with the amount ("💎 Diamond bonus +$1,245"), gone after a few seconds;
//   * tap it to read the details (the timer waits), tap x or swipe it away;
//   * several at once queue behind it as "+2 more", never a stack;
//   * a notice that needs an answer (claim, accept, open) keeps one compact button;
//   * it never sits on a control: if the game's buttons (or the table chat) are at the
//     bottom of the screen it rides just above them;
//   * the bounce-back wagering clock (offers.js) folds into it as a small chip while a
//     notice is up, so the bottom of the screen holds one line, not two.
// The celebration is the icon's little pop and a shine across the line, both off under
// prefers-reduced-motion.
//
//   notify('Pick a bet first')
//   notify({ icon: '💎', text: 'Diamond bonus', amount: 1245, detail: 'On that win.' })
//   notify({ icon: '🎁', text: 'Daily chest', detail: '...', action: { label: 'Open', run: async n => { ... } } })
//
// Options: icon, text, amount (shown as +$X), detail (the tap-to-read text), action
// { label, testid, run(handle) } (run may be async; return false to keep the notice up),
// kind 'info' | 'reward' | 'offer' (default from the rest), ttl (ms), key (a newer notice
// with the same key replaces the older one), testid (on the banner while it shows),
// onClose(reason). Returns { update(opts), close() }.
// Plain messages ('info') answer a tap, so they show at once; a reward they interrupt
// goes back to the front of the line.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = n => `+$${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

const CSS = `
.czn{position:fixed;z-index:395;left:50%;bottom:calc(max(.75rem,env(safe-area-inset-bottom)) + var(--czn-lift,0px));
  transform:translateX(-50%);width:min(30rem,calc(100vw - 1rem));box-sizing:border-box;
  border-radius:.8rem;border:1px solid rgba(218,165,32,.6);background:#11141a;color:#f5f0e0;
  box-shadow:0 6px 20px rgba(0,0,0,.55);touch-action:none;user-select:none;-webkit-user-select:none;overflow:visible;
  transition:opacity .18s ease,transform .18s ease}
.czn[hidden]{display:none}
.czn.is-top{bottom:auto}
.czn.is-in{animation:czn-in .22s ease-out}
.czn.is-out{opacity:0;transform:translateX(-50%) translateY(12px)}
.czn.is-gone-l{opacity:0;transform:translateX(-150%)}
.czn.is-gone-r{opacity:0;transform:translateX(50%)}
@keyframes czn-in{from{opacity:0;transform:translateX(-50%) translateY(14px)}to{opacity:1;transform:translateX(-50%)}}
.czn[data-kind="reward"]{border-color:#f0c75e;background:linear-gradient(90deg,#3c2c08,#11141a 55%)}
.czn button{min-height:0;min-width:0;margin:0}
.czn[data-kind="offer"]{border-color:#f0c75e}
.czn-row{position:relative;display:flex;align-items:center;gap:.4rem;height:44px;padding:0 .2rem 0 .6rem;overflow:hidden;border-radius:.8rem}
.czn-ico{flex:none;font-size:1.15rem;line-height:1}
.czn-main{flex:1 1 auto;min-width:0;height:100%;display:flex;align-items:center;gap:.35rem;padding:0;border:0;background:none;color:inherit;
  font:500 .86rem/1.15 system-ui,-apple-system,sans-serif;text-align:left;cursor:pointer}
.czn-text{min-width:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.czn[data-kind="reward"] .czn-text,.czn[data-kind="offer"] .czn-text{-webkit-line-clamp:1;white-space:nowrap;text-overflow:ellipsis;display:block;
  font:600 .9rem/1.2 'Oswald',sans-serif;letter-spacing:.03em}
.czn-amt{flex:none;font:700 1.05rem/1 'Teko','Oswald',sans-serif;color:#4ade80;letter-spacing:.02em}
.czn-amt:empty{display:none}
.czn-more,.czn-clock{flex:none;height:26px;padding:0 .45rem;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);
  color:#e5e7eb;font:600 .7rem/24px 'Oswald',sans-serif;letter-spacing:.04em;white-space:nowrap;cursor:pointer}
.czn-clock{cursor:default;color:#F0C75E;font-variant-numeric:tabular-nums}
.czn-clock.is-low{color:#f87171}
.czn-act{flex:none;height:34px;padding:0 .8rem;border-radius:.5rem;border:0;cursor:pointer;
  background:linear-gradient(180deg,#F0C75E,#DAA520);color:#111;font:700 .78rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czn-act[disabled]{opacity:.55;cursor:default}
.czn-x{flex:none;width:34px;height:40px;padding:0;border:0;background:none;color:#9ca3af;font-size:1.2rem;line-height:1;cursor:pointer}
.czn-detail{position:absolute;left:0;right:0;bottom:calc(100% + 4px);max-height:40vh;overflow:auto;padding:.55rem .75rem;border-radius:.7rem;
  border:1px solid rgba(218,165,32,.5);background:rgba(17,20,26,.98);color:#e5e7eb;font-size:.84rem;line-height:1.35;box-shadow:0 6px 20px rgba(0,0,0,.5)}
.czn-detail[hidden]{display:none}
.czn.is-top .czn-detail{bottom:auto;top:calc(100% + 4px)}
.czn-shine{position:absolute;inset:0;pointer-events:none;background:linear-gradient(100deg,transparent 30%,rgba(255,240,190,.35) 50%,transparent 70%);
  transform:translateX(-100%);animation:czn-shine 1.1s ease-out .15s 1 forwards}
@keyframes czn-shine{to{transform:translateX(100%)}}
.czn.is-in .czn-ico{animation:czn-pop .5s cubic-bezier(.2,1.8,.4,1)}
@keyframes czn-pop{0%{transform:scale(.4)}100%{transform:scale(1)}}
.czo-clock.czn-covered{display:none}
@media (max-width:600px){
  .czn{width:calc(100vw - .75rem);bottom:calc(max(.35rem,env(safe-area-inset-bottom)) + var(--czn-lift,0px))}
}
@media (prefers-reduced-motion:reduce){.czn,.czn.is-in,.czn.is-in .czn-ico{animation:none;transition:none}.czn-shine{display:none}}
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
    root.style.transform = `translateX(calc(-50% + ${drag.dx}px)) translateY(${drag.dy}px)`;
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
  if (n.kind === 'reward') return 4500;
  return Math.min(6500, Math.max(3200, 1800 + 45 * String(n.text || '').length));
}

function kindOf(n) {
  if (n.kind) return n.kind;
  if (n.action) return 'offer';
  if (n.amount != null) return 'reward';
  return 'info';
}

export function notify(opts) {
  const o = typeof opts === 'string' ? { text: opts } : { ...opts };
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
  const paused = cur.expanded || cur.busy || hover || drag || document.hidden;
  if (paused) return;
  // something is waiting: this one makes room sooner
  const limit = queue.length ? 2600 : Infinity;
  cur.left = Math.min(cur.left, limit) - dt;
  if (cur.left <= 0) close(cur, 'timeout');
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
    else { root.hidden = true; root.dataset.testid = 'casino-notice'; root.classList.remove('is-out', 'is-gone-l', 'is-gone-r'); paintClock(); }
  };
  if (reduced()) { next(); return; }
  root.classList.add(dir === 'l' ? 'is-gone-l' : dir === 'r' ? 'is-gone-r' : 'is-out');
  setTimeout(next, 180);
}

// ---- never on top of a control
// The game's buttons, the bet box, the table chat: if any sit where the banner would, it
// rides up just above them. If that would put it past the middle of the screen (a game whose
// controls fill the bottom half), it goes to the top, under the sticky header, instead.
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

function place() {
  if (!root || root.hidden || !cur) return;
  root.classList.remove('is-top');
  root.style.top = '';
  root.style.setProperty('--czn-lift', '0px');
  const r0 = root.querySelector('.czn-row').getBoundingClientRect();
  if (!r0.height) return;
  const obs = obstacles();
  let bottom = r0.bottom;
  for (let i = 0; i < 10; i++) {
    const top = bottom - r0.height;
    const hits = obs.filter(r => r.bottom > top - 3 && r.top < bottom + 3 && r.right > r0.left && r.left < r0.right);
    if (!hits.length) break;
    bottom = Math.min(...hits.map(r => r.top)) - 6;
  }
  if (bottom - r0.height < innerHeight * 0.45) {
    let under = 6;
    for (const el of document.querySelectorAll('.cz-hero, .cz-tabs')) {
      const r = el.getBoundingClientRect();
      if (r.height && r.top < 140 && getComputedStyle(el).position === 'sticky') under = Math.max(under, r.bottom + 6);
    }
    // and down past any controls up there (a game's mode switch)
    let top = under;
    for (let i = 0; i < 10; i++) {
      const hits = obs.filter(r => r.bottom > top - 3 && r.top < top + r0.height + 3 && r.right > r0.left && r.left < r0.right);
      if (!hits.length) break;
      top = Math.max(...hits.map(r => r.bottom)) + 6;
    }
    root.classList.add('is-top');
    root.style.top = `${Math.round(top)}px`;
    return;
  }
  root.style.setProperty('--czn-lift', `${Math.max(0, Math.round(r0.bottom - bottom))}px`);
}

// for tests and other modules: is a notice up?
export const noticeOpen = () => !!cur;
