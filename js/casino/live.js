// js/casino/live.js: what makes a shared table feel like you're sitting at it.
//
// tableLink(game, tableId, onPoke): one Supabase Realtime broadcast channel per
//   table. After any move of mine, poke() tells everyone else at the table to
//   fetch the table now instead of on their next poll, so a bet or a hit shows
//   on the other phones right away. A poke carries no game data: the server is
//   still the only thing that says what happened, and a fake poke only costs a
//   refresh. The 1.2 s polls keep running underneath (they also run the clocks),
//   so a blocked socket just means the old feel. The same link opens the table
//   chat (chat.js): a 'chat' poke means "pull the chat", and any game poke pulls
//   it too (Picky's big-win line lands with the payout).
// chips(amount): a stack of casino chips for a betting circle.
// anim(seen, key, cls, ms): an animation that survives re-renders (a poll that
//   redraws the seat while the chips are still flying carries on, not restarts).
// face(name, opts): a seat's avatar, a colored disc with initials (same color for
//   the same player at every table).
// rollNums(root, store): stack numbers (data-roll="key") count up or down to the
//   new value instead of jumping; delta(...): the "+2,500" / "-1,000" that floats
//   off a seat when a hand settles. All of it is drawn from the state the table
//   already polls: no extra requests.
import { supabase } from '../supabaseClient.js';
import { openChat } from './chat.js';

export function tableLink(game, tableId, onPoke) {
  let ch = null, timer = null, last = 0, chat = null;
  try {
    ch = supabase.channel(`casino-${game}-${tableId}`, { config: { broadcast: { self: false, ack: false } } });
    ch.on('broadcast', { event: 'poke' }, () => {
      if (timer) return;                          // a burst of pokes = one refresh
      const wait = Math.max(0, 150 - (Date.now() - last));
      timer = setTimeout(() => { timer = null; last = Date.now(); onPoke(); if (chat) chat.pull(); }, wait);
    });
    ch.on('broadcast', { event: 'chat' }, () => { if (chat) chat.pull(); });
    ch.subscribe();
  } catch (_) { ch = null; }
  try {
    chat = openChat(tableId, () => { try { if (ch) ch.send({ type: 'broadcast', event: 'chat', payload: {} }); } catch (_) { /* polls catch up */ } }, game, () => !!ch && ch.state === 'joined');
  } catch (_) { chat = null; }
  return {
    poke() { try { if (ch) ch.send({ type: 'broadcast', event: 'poke', payload: {} }); } catch (_) { /* polls catch up */ } },
    close() {
      clearTimeout(timer); timer = null;
      try { if (ch) supabase.removeChannel(ch); } catch (_) { /* already gone */ }
      ch = null;
      if (chat) { chat.close(); chat = null; }
    },
  };
}

// Denominations, biggest first: [value, face, edge]
const DENOMS = [
  [100000, '#1e5a78', '#dcecf3'], [25000, '#7d2142', '#f3d9e2'], [5000, '#7a3a1a', '#f0d9bd'],
  [1000, '#b9892d', '#2a1f08'], [500, '#4f2c6e', '#e6dcf0'], [100, '#17181a', '#c9a24a'],
  [25, '#1f6b45', '#e9e2cc'], [5, '#9c2b2b', '#f1e4cf'], [1, '#ece6d6', '#5b5546'],
];
const MAX_DISCS = 9;

export function chipDiscs(amount) {
  let left = Math.max(0, Math.floor(Number(amount) || 0));
  const out = [];
  for (const d of DENOMS) {
    while (left >= d[0] && out.length < 60) { out.push(d); left -= d[0]; }
  }
  // a tall stack shows its biggest chips; the number under it says the rest
  return out.slice(0, MAX_DISCS).reverse();
}

export function chips(amount, { cls = '', testid = '', style = '' } = {}) {
  const ds = chipDiscs(amount);
  if (!ds.length) return '';
  const h = 10 + (ds.length - 1) * 3;
  return `<span class="lv-chips ${cls}" style="height:${h}px;${style}"${testid ? ` data-testid="${testid}"` : ''} data-amount="${Math.floor(amount)}" aria-hidden="true">`
    + ds.map((d, i) => `<i style="bottom:${i * 3}px;--f:${d[1]};--e:${d[2]}"></i>`).join('') + '</span>';
}

export function anim(seen, key, cls, ms, done = '') {
  let at = seen.get(key);
  if (at === undefined) { at = performance.now(); seen.set(key, at); }
  const age = performance.now() - at;
  if (age >= ms) return { cls: done, style: '' };
  const d = Math.round(-age / 10) / 100;
  return { cls, style: d ? `animation-delay:${d}s;` : '' };
}

// A player's color: hashed from the name, so it's the same everywhere.
const HUES = [4, 28, 45, 95, 150, 175, 200, 225, 265, 290, 320, 345];
export function hueOf(name) {
  let h = 0;
  for (const c of String(name || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}
export const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const escAttr = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// cls: the game's own avatar class (its size); inner: e.g. the countdown ring
export function face(name, { cls = 'lv-face', attrs = '', inner = '' } = {}) {
  return `<span class="${cls} lv-face" style="--hue:${hueOf(name)}"${attrs}>${escAttr(initials(name))}${inner}</span>`;
}

// Chip counts that roll to the new number. data-roll is the key, data-v the value.
// The markup always carries the real number (data-v); the roll only draws the
// in-between frames. First sight of a key never rolls.
const fmtN = n => Math.round(n).toLocaleString('en-US');
export function rollNums(root, store) {
  const reduce = !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  root.querySelectorAll('[data-roll]').forEach(el => {
    const k = el.dataset.roll, v = Number(el.dataset.v);
    if (!Number.isFinite(v)) return;
    const st = store.get(k);
    if (!st) { store.set(k, { to: v }); return; }
    if (st.to === v) { if (st.raf) paint(el, st); return; }
    const from = st.raf ? st.cur : st.to;
    if (reduce || Math.abs(v - from) < 1) { cancelAnimationFrame(st.raf); store.set(k, { to: v }); return; }
    cancelAnimationFrame(st.raf);
    const n = { to: v, from, cur: from, t0: performance.now(), ms: Math.min(900, 450 + Math.log10(Math.abs(v - from) + 1) * 90), dir: v > from ? 'up' : 'down' };
    store.set(k, n);
    const step = () => {
      const t = Math.min(1, (performance.now() - n.t0) / n.ms);
      n.cur = n.from + (n.to - n.from) * (1 - Math.pow(1 - t, 3));
      const node = root.querySelector(`[data-roll="${k}"]`);
      if (node) paint(node, n, t >= 1);
      if (t < 1) n.raf = requestAnimationFrame(step);
      else n.raf = 0;
    };
    n.raf = requestAnimationFrame(step);
  });
}
function paint(el, st, done = false) {
  el.textContent = fmtN(done ? st.to : st.cur);
  el.classList.toggle('lv-roll-up', !done && st.dir === 'up');
  el.classList.toggle('lv-roll-down', !done && st.dir === 'down');
}

// The "+2,500" that floats off a seat once per settled hand (key), then is gone.
export function delta(seen, key, net, { testid = '' } = {}) {
  if (!net) return '';
  const a = anim(seen, key, 'lv-delta', 1700);
  if (!a.cls) return '';
  return `<span class="lv-delta ${net > 0 ? 'lv-plus' : 'lv-minus'}" style="${a.style}"${testid ? ` data-testid="${testid}"` : ''}>${net > 0 ? '+' : '-'}${fmtN(Math.abs(net))}</span>`;
}

// A countdown ring around a seat's avatar. The avatar carries data-ends (when
// the clock runs out, local ms) and data-total (seconds); ringTick() runs it down.
export const RING = '<svg class="lv-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" pathLength="100"/></svg>';
export function ringTick(root, nowMs) {
  root.querySelectorAll('.lv-ring').forEach(svg => {
    const host = svg.closest('[data-ends]');
    const ends = Number(host && host.dataset.ends);
    const total = Number(host && host.dataset.total);
    if (!ends || !total) return;
    const left = Math.max(0, ends - nowMs);
    const frac = Math.min(1, left / (total * 1000));
    svg.querySelector('circle').style.strokeDashoffset = String(100 * (1 - frac));
    svg.classList.toggle('lv-low', left < 6000);
  });
}

const CSS = `
.lv-chips{position:relative;display:inline-block;width:24px;vertical-align:bottom;flex:none}
.lv-chips i{position:absolute;left:0;width:24px;height:10px;border-radius:50%;background:var(--f);
  border:2px dashed var(--e);box-shadow:0 1px 0 rgba(0,0,0,.55)}
.lv-ring{position:absolute;inset:-5px;width:calc(100% + 10px);height:calc(100% + 10px);transform:rotate(-90deg);pointer-events:none;overflow:visible}
.lv-ring circle{fill:none;stroke:var(--cz-brass-hi,#dfbd6e);stroke-width:3.2;stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:0;transition:stroke-dashoffset .25s linear}
.lv-ring.lv-low circle{stroke:var(--cz-loss,#e07b6e)}
.lv-say{position:absolute;left:50%;top:-6px;z-index:5;transform:translate(-50%,-100%);pointer-events:none;white-space:nowrap;
  padding:.2rem .55rem;border-radius:var(--cz-r-sm,6px);background:var(--cz-ivory,#efe8d6);color:#17130a;font:500 .78rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;
  text-transform:uppercase;box-shadow:0 3px 10px rgba(0,0,0,.45);animation:lv-say 1.8s ease-out both}
.lv-say::after{content:"";position:absolute;left:50%;bottom:-5px;margin-left:-5px;border:5px solid transparent;border-bottom:0;border-top-color:var(--cz-ivory,#efe8d6)}
.lv-say.lv-up{background:var(--cz-brass-hi,#dfbd6e)}.lv-say.lv-bad{background:#e9c3bd}
.lv-say.lv-up::after{border-top-color:var(--cz-brass-hi,#dfbd6e)}.lv-say.lv-bad::after{border-top-color:#e9c3bd}
@keyframes lv-say{0%{opacity:0;transform:translate(-50%,-60%) scale(.6)}12%{opacity:1;transform:translate(-50%,-100%) scale(1.08)}
  22%{transform:translate(-50%,-100%) scale(1)}82%{opacity:1}100%{opacity:0;transform:translate(-50%,-125%)}}
.lv-drop{animation:lv-drop .45s linear both;will-change:transform}
@keyframes lv-drop{0%{opacity:0;transform:translateY(-34px) scale(1.3) rotate(-14deg);animation-timing-function:cubic-bezier(.5,0,.9,.6)}
  20%{opacity:1}55%{transform:translateY(0) scale(1.08,.9);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
  75%{transform:translateY(-6px) scale(.98,1.02) rotate(2deg);animation-timing-function:cubic-bezier(.5,0,.9,.6)}
  90%{transform:translateY(0) scale(1.02,.98)}100%{opacity:1;transform:none}}
.lv-pay{animation:lv-pay .8s linear both;will-change:transform}
@keyframes lv-pay{0%{opacity:0;transform:translate(-24px,-96px) scale(.6) rotate(-40deg);animation-timing-function:cubic-bezier(.2,.7,.4,1)}
  15%{opacity:1}55%{transform:translate(-4px,-30px) scale(1.06) rotate(-6deg);animation-timing-function:cubic-bezier(.5,0,.9,.6)}
  75%{transform:translateY(0) scale(1.06,.92);animation-timing-function:cubic-bezier(.2,.6,.5,1)}
  88%{transform:translateY(-4px) scale(.98,1.02)}100%{opacity:1;transform:none}}
.lv-take{animation:lv-take .8s linear both;will-change:transform}
@keyframes lv-take{0%{opacity:1;transform:none;animation-timing-function:ease-out}
  18%{transform:translateY(3px) scale(1.06,.92);animation-timing-function:cubic-bezier(.4,0,.8,.5)}
  100%{opacity:0;transform:translate(22px,-100px) scale(.55) rotate(30deg)}}
.lv-gone{visibility:hidden}
.lv-face{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;
  background:hsl(var(--hue,200) 32% 30%);border:1px solid rgba(255,255,255,.18);
  color:var(--cz-ivory,#efe8d6);font-weight:600;letter-spacing:.02em}
.lv-roll-up{color:var(--cz-win,#7cc48a)!important}.lv-roll-down{color:var(--cz-loss,#e07b6e)!important}
.lv-delta{position:absolute;left:50%;top:30%;z-index:6;pointer-events:none;white-space:nowrap;
  font:600 .9rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.02em;padding:.15rem .45rem;border-radius:var(--cz-r-sm,6px);
  background:rgba(10,12,11,.85);animation:lv-delta 1.7s cubic-bezier(.2,.7,.3,1) both}
.lv-delta.lv-plus{color:var(--cz-win,#7cc48a)}.lv-delta.lv-minus{color:var(--cz-loss,#e07b6e)}
@keyframes lv-delta{0%{opacity:0;transform:translate(-50%,6px) scale(.7)}14%{opacity:1;transform:translate(-50%,-6px) scale(1.12)}
  26%{transform:translate(-50%,-10px) scale(1)}78%{opacity:1}100%{opacity:0;transform:translate(-50%,-34px)}}
.lv-dots::after{content:"";display:inline-block;width:1.1em;text-align:left;animation:lv-dots 1.2s steps(4) infinite}
@keyframes lv-fade{0%,85%{opacity:1}100%{opacity:0}}
@keyframes lv-dots{0%{content:""}25%{content:"."}50%{content:".."}75%{content:"..."}}
@media (prefers-reduced-motion:reduce){.lv-say,.lv-drop,.lv-pay,.lv-take{animation-duration:.01s}.lv-delta{animation:lv-fade 1.7s linear both}.lv-dots::after{animation:none;content:"..."}}
`;

export function injectLiveCss() {
  if (document.getElementById('casino-live-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-live-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}
