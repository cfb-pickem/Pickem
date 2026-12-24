// js/casino/slip.js: the one bet slip of the Sports tab. Games, live prices, our playoffs and anything else use it.
//
// A pick is { id, q, game, name(line), sub, price, line, dir, live, single, why, waits, max, quote(), place(stake, key, {line, price}) }:
//   id      this exact pick; q: the question it answers (another answer to the same question takes its place)
//   game    two picks with the same game can't be one parlay; single: never in a parlay, and why says so in plain words
//   dir     1 when a higher line is better for the player, -1 when a lower one is; waits: the server waits a few seconds and reads the price again
//   max     the most a ticket on it pays, top: the most it takes; both only when they're less than usual
//   quote() the price now ({line, price}), null when it's off. Leave it out for a pick whose price never moves by itself
//   place() answers { ok: true, ticket: {stake, pays}, balance } or { ok: false, now: {line, price} | null, why }; a throw
//           means "no answer or refused": the key is kept, so trying again can't place it twice. { unsure: true } the same
// Singles go to the server one at a time, each with its own key: one that fails neither undoes nor repeats another.
// A better price is taken as it comes, a worse one is asked about. Nothing is ever bet at a price that wasn't on the screen.
import { fmt } from './ui.js';
import { TENM_MIN } from './tenmItems.js';
import { payout, mostStake, priceText, combine, worse } from './sportsLogic.js';

export const MAX_PICKS = 6;
const NO_ANSWER = "No answer came back. Tap it again to make sure: it can't go in twice.";

const CSS = `
.csb-bar{position:fixed;left:0;right:0;bottom:0;z-index:40;background:var(--cz-panel,#131815);border-top:1px solid var(--cz-line-strong,rgba(201,162,74,.6));padding:.3rem .75rem calc(.55rem + env(safe-area-inset-bottom))}
.csb-in{max-width:44rem;margin:0 auto}
.csb-open{display:flex;width:100%;min-height:44px;align-items:center;gap:.5rem;border:0;background:transparent;color:var(--cz-ivory,#efe8d6);font-size:1rem;font-weight:500;text-align:left}
.csb-open i{font-style:normal;min-width:1.6rem;height:1.6rem;border-radius:.8rem;background:var(--cz-brass,#c9a24a);color:#17130a;display:grid;place-items:center;font-size:.92rem;font-variant-numeric:tabular-nums}
.csb-open span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.csb-open b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.csb-top{display:flex;align-items:center;gap:.6rem}
.csb-top.is-two .csb-open{width:auto;order:2}.csb-top.is-two .csb-open i,.csb-top.is-two .csb-open span{display:none}
.csb-how{flex:1;display:grid;grid-template-columns:1fr 1fr;gap:.35rem;margin:.1rem 0}
.csb-how button{min-height:44px;padding:0 .4rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);font-weight:500;font-size:.92rem;font-variant-numeric:tabular-nums}
.csb-how button[aria-pressed="true"]{color:var(--cz-ivory,#efe8d6);border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.csb-how button.is-no{opacity:.5}
.csb-why{font-size:.8rem;line-height:1.35;color:var(--cz-muted,#a29d8e);margin:0 0 .3rem}
.csb-legs{max-height:max(5.6rem,min(14rem,calc(var(--csb-vh,100dvh) - 27rem)));overflow:hidden auto;overscroll-behavior:contain}
.csb-leg{display:flex;gap:.5rem;align-items:center;min-height:44px;padding:.2rem 0;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14))}
.csb-leg>div{flex:1;min-width:0}
.csb-leg p{font:500 .98rem/1.25 'Oswald',sans-serif;margin:0}
.csb-leg p+p{font:400 .76rem/1.3 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.csb-leg .csb-moved{color:var(--cz-brass-hi,#dfbd6e)}.csb-leg .csb-better{color:var(--cz-win,#7cc48a)}
.csb-leg.is-closed>div:first-child p:first-child{text-decoration:line-through;color:var(--cz-muted,#a29d8e)}
.csb-px{font:500 1rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-bar input[type=number]{-moz-appearance:textfield;appearance:textfield}.csb-bar input::-webkit-inner-spin-button,.csb-bar input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.csb-bar .is-many .cbet-label{display:inline-block;visibility:visible}
.csb-st{width:5.4rem;min-height:40px;padding:0 .4rem;text-align:right;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6);font:500 16px/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-x{flex:none;width:44px;text-align:right;padding:0 .15rem 0 0;height:44px;border:0;background:transparent;color:var(--cz-muted,#a29d8e);font-size:1.2rem}
.csb-bar [data-bet]{margin-top:.5rem}.csb-bar .cbet-cap{display:none}
.csb-sum{display:flex;justify-content:space-between;gap:.75rem;font-size:.92rem;margin:.5rem 0 .1rem}
.csb-sum b{font:500 1.1rem/1.2 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-msg{min-height:1.25em;font-size:.84rem;line-height:1.3;color:var(--cz-brass-hi,#dfbd6e)}
.csb-bar .cz-btn{margin-top:.3rem}
/* under the button: when Safari's toolbar is tucked away, a tap on the last 44 px of the screen opens the toolbar and never reaches the page */
.csb-foot{display:flex;justify-content:space-between;gap:.75rem;align-items:center;min-height:36px;font-size:.78rem;color:var(--cz-muted,#a29d8e)}
.csb-done{padding:.7rem 0 40px;text-align:center}
.csb-done svg{width:52px;height:52px;display:block;margin:0 auto .35rem;fill:none;stroke:var(--cz-win,#7cc48a);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.csb-done svg *{stroke-dasharray:150;animation:csb-ink .55s ease-out both}.csb-done svg path{animation-delay:.25s}
@keyframes csb-ink{from{stroke-dashoffset:150}to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){.csb-done svg *{animation:none}}
.csb-done h3{font:500 1.35rem/1.2 'Oswald',sans-serif;margin:0 0 .3rem}
.csb-done ul{list-style:none;margin:0 0 .7rem;padding:0;max-height:9.5rem;overflow-y:auto}
.csb-done li{font-size:.92rem;line-height:1.4;padding:.15rem 0}.csb-done li b{font-weight:500;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
.csb-two{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}
.csb-two button:not(.cz-btn){min-height:44px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-ivory,#efe8d6);font-size:.95rem;font-weight:500}
.csb-two .cz-btn{margin:0;grid-column:1/-1}
`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newKey = () => crypto.randomUUID();
const PLACED = ["It's in. Picky already spent it.", "Ticket's printed. Frame it, it won't be worth anything else.",
  'Bold. Your season says otherwise, but bold.', "Got it. I'll be watching. Laughing, but watching."];

/** Why these picks can't be one parlay, or '' when they can. */
export function noParlay(picks) {
  const s = picks.find(p => p.single);
  if (s) return `${s.why || "One of these can't go in a parlay."} So these are separate bets.`;
  return new Set(picks.map(p => p.game)).size === picks.length ? ''
    : 'Two picks from the same game rise and fall together, and there is no fair price for that. So these are separate bets.';
}

/** The picks after a tap: off if it was on, instead of another answer to the same question, else added. null: full. */
export function flip(picks, p) {
  const had = picks.find(x => x.q === p.q);
  if (had) return had.id === p.id ? picks.filter(x => x !== had) : picks.map(x => (x === had ? p : x));
  return picks.length >= MAX_PICKS ? null : [...picks, p];
}
/** A pick against its price now (null: off). A price that is read again after the bet (waits) breathes: just show it. Anything else that moved keeps what it was. */
export function meet(p, now) {
  if (!now) return { ...p, closed: true };
  const line = now.line ?? null, had = p.line ?? null;
  if (line === had && now.price === p.price) return p.closed ? { ...p, closed: false } : p;
  return { ...p, line, price: now.price, closed: false, note: '', was: p.waits && line === had ? p.was : p.was || { line: had, price: p.price } };
}
const isWorse = p => !!p.was && worse(p.was, p, p.dir);
const isNews = p => !!p.was && (p.was.price !== p.price || p.was.line !== (p.line ?? null));

/**
 * host: where the slip goes (once). steady: { held(fn), release(), lift() } keeps a finger's target still.
 * parlay(picks, stake, key) places one ticket and answers like place(), with nows (one per pick) instead of now.
 * onChange(): the picks changed, relight the boards. after(placed): a try is over. toBets(): show My bets.
 */
export function mountSlip(host, casino, { steady, parlay, onChange, after, toBets }) {
  if (!document.getElementById('casino-slip-css')) {
    const s = document.createElement('style');
    s.id = 'casino-slip-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  const bar = document.createElement('div');
  bar.className = 'csb-bar'; bar.hidden = true; bar.dataset.testid = 'sports-bar';
  bar.innerHTML = `<div class="csb-in">
    <div class="csb-top"><button type="button" class="csb-open" data-testid="sports-slip-open" aria-expanded="false"></button>
      <div class="csb-how" role="group" aria-label="How to bet these picks"><button type="button" data-how="parlay" data-testid="sports-how-parlay"></button><button type="button" data-how="singles" data-testid="sports-how-singles"></button></div></div>
    <div class="csb-slip" hidden data-testid="sports-slip">
      <p class="csb-why" data-testid="sports-why"></p>
      <div class="csb-legs" data-legs></div><div data-bet></div>
      <div class="csb-sum"><span data-odds></span><span><span data-if></span> <b data-pays data-testid="sports-pays"></b></span></div>
      <div class="csb-msg" data-msg aria-live="polite" data-testid="sports-msg"></div>
      <button type="button" class="cz-btn" data-go data-testid="sports-place">Bet</button>
      <div class="csb-foot"><span data-least></span><span data-have></span></div></div>
    <div class="csb-done" hidden data-testid="sports-done" role="status"></div></div>`;
  host.appendChild(bar);
  const $ = q => bar.querySelector(q);
  const bet = casino.betInput($('[data-bet]'), { testid: 'sports-bet' });
  const rows = new Map();               // pick id -> its row, kept so a stake being typed never loses its box
  let folded = false, wasOpen = false;
  let picks = [], how = '', key = newKey(), open = false, busy = '', msg = '', done = null, cap = 1000000, drawn = '';

  // ---------- what would be bet
  const blocked = () => (picks.length > 1 ? noParlay(picks) : '');
  const single = () => picks.length < 2 || !!blocked() || how === 'singles';
  const stakeOf = p => (picks.length > 1 && p.own != null ? p.own : bet.value);
  const tickets = () => (!picks.length ? [] : !single() ? [{ picks, stake: bet.value }] : picks.filter(p => picks.length < 2 || (!p.closed && stakeOf(p) > 0)).map(p => ({ picks: [p], stake: stakeOf(p) })))
    .map(t => { const prices = t.picks.map(p => p.price), max = Math.min(cap, ...t.picks.map(p => p.max || cap)), top = Math.min(...t.picks.map(p => p.top || Infinity)); return { ...t, max, top, most: Math.min(top, mostStake(max, prices)), pays: payout(t.stake, prices) }; });
  const least = () => Math.min(Math.max(casino.minBet(), casino.room() === 'tenm' ? TENM_MIN : 1), casino.balance() || Infinity);   // all in is always fine
  const total = ts => ts.reduce((n, t) => n + t.stake, 0);
  const state = () => JSON.stringify([picks.map(p => [p.id, p.line, p.waits ? 0 : p.price, !!p.closed]), tickets().map(t => t.stake)]);

  /** The one thing in the way, in words; stop: the button can't fix it. */
  function trouble(ts) {
    const lo = least(), top = casino.maxBet(), n = ts.length;
    if (ts.some(t => t.picks.some(p => p.closed)) || picks.every(p => p.closed)) return { say: '', stop: true };
    if (!n) return { say: 'Put an amount on at least one pick.', stop: true };
    if (ts.some(t => t.most < lo)) return { say: `Even this room's smallest bet would pay more than ${fmt(ts.find(t => t.most < lo).max)}, the most one ticket can. Take a pick off.`, stop: true };
    const big = ts.find(t => t.pays > t.max);
    if (big) return { say: `${n > 1 ? 'One of these' : 'That'} would pay more than ${fmt(big.max)}, the most one ticket can.`, fix: true };
    const deep = ts.find(t => t.stake > t.top);
    if (deep) return { say: `${fmt(deep.top)} is the most on one of these.`, fix: true };
    if (ts.some(t => t.stake < lo)) return { say: `Bets in this room start at ${fmt(lo)}.`, fix: true };
    if (ts.some(t => t.stake > top)) return { say: `${fmt(top)} is the most on one bet in this room.`, fix: true };
    if (n > 1 && total(ts) > casino.balance()) return { say: `That's ${fmt(total(ts))} in all and you have ${fmt(casino.balance())}.`, stop: true };
    return { say: '' };
  }
  const fitted = t => Math.max(least(), Math.min(t.stake, t.most, casino.maxBet()));

  // ---------- drawing
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const lineOf = (p, at) => (at.line == null ? '' : `${p.lineText ? p.lineText(at.line) : at.line} at `) + priceText(at.price);
  function row(p, many) {
    let r = rows.get(p.id);
    if (!r) {
      r = document.createElement('div');
      r.dataset.testid = 'sports-leg';
      r.innerHTML = `<div><p></p><p><span></span></p></div><span class="csb-px"></span><input class="csb-st" type="number" inputmode="numeric" min="0" step="1" data-own="${esc(p.id)}" data-testid="sports-own">
        <button type="button" class="csb-x" data-off="${esc(p.id)}">&times;</button>`;
      rows.set(p.id, r);
    }
    const [name, sub] = r.querySelectorAll('p'), note = sub.firstChild, box = r.querySelector('input'), stake = stakeOf(p);
    r.className = `csb-leg${p.closed ? ' is-closed' : ''}`;
    put(name, p.name(p.line));
    note.className = p.closed || isWorse(p) || p.note ? 'csb-moved' : isNews(p) ? 'csb-better' : '';
    put(note, p.closed ? p.shut?.() || (p.live ? 'No price right now' : 'Closed. Take it off to go on.')
      : p.note || (isNews(p) ? `${isWorse(p) ? 'Was' : 'Better than'} ${lineOf(p, p.was)}` : many ? (stake > 0 ? `Pays ${fmt(payout(stake, [p.price]))}` : 'No bet on this one') : p.sub));
    put(r.querySelector('.csb-px'), priceText(p.price));
    box.hidden = !many; box.disabled = !!busy; box.setAttribute('aria-label', `Bet on ${p.name(p.line)}`);
    if (document.activeElement !== box) box.value = stake || '';
    r.querySelector('.csb-x').setAttribute('aria-label', `Take off ${p.name(p.line)}`);
    return r;
  }
  function draw() {
    if (steady.held(draw)) return;
    const n = picks.length;
    bar.hidden = !n && !done;
    if (bar.hidden) { open = false; host.style.paddingBottom = ''; return; }
    $('.csb-done').hidden = !done; $('.csb-top').hidden = !!done; $('.csb-slip').hidden = !!done || !open;
    if (done) { fitScreen(); return; }
    const one = single(), many = one && n > 1, why = blocked(), ts = tickets(), t = trouble(ts), gone = !many && picks.some(p => p.closed);
    const odds = n > 1 && !why ? priceText(combine(picks.map(p => p.price))) : '';
    const bad = ts.some(x => x.picks.some(isWorse));
    $('.csb-open').innerHTML = `<i>${n}</i><span>${many ? `${n} single bets` : n > 1 ? `${n}-pick parlay ${odds}` : open ? (picks[0].live ? 'Live bet' : 'Bet slip') : esc(picks[0].name(picks[0].line))}</span><b>${open ? 'Hide' : 'Bet slip'}</b>`;
    $('.csb-open').setAttribute('aria-expanded', String(open));
    $('.csb-how').hidden = n < 2 || !open; $('.csb-top').classList.toggle('is-two', n > 1 && open); $('[data-bet]').classList.toggle('is-many', many);
    if (n > 1) {
      const p = $('[data-how="parlay"]'), s = $('[data-how="singles"]');
      put(p, why ? 'Parlay' : `Parlay ${odds}`); put(s, `Singles (${n})`);
      p.setAttribute('aria-pressed', String(!one)); s.setAttribute('aria-pressed', String(one)); p.classList.toggle('is-no', !!why);
    }
    $('.csb-why').hidden = !why; put($('.csb-why'), why);
    const legs = $('[data-legs]'), want = picks.map(p => row(p, many));
    if (want.length !== legs.children.length || want.some((r, i) => legs.children[i] !== r)) legs.replaceChildren(...want);
    for (const id of [...rows.keys()]) if (!picks.some(p => p.id === id)) rows.delete(id);
    put($('.cbet-label'), many ? 'Each' : 'Bet');
    put($('[data-odds]'), many ? `${ts.length} ${ts.length === 1 ? 'bet' : 'bets'}, ${fmt(total(ts))} in all` : n > 1 ? 'All must win' : picks[0].live ? 'Counts the whole game' : 'Single');
    put($('[data-if]'), many && ts.length > 1 ? 'All win:' : 'Pays');
    put($('[data-pays]'), gone ? '-' : fmt(ts.reduce((a, x) => a + x.pays, 0)));
    put($('[data-msg]'), msg || t.say);
    put($('[data-least]'), least() > 1 ? `Smallest bet here: ${fmt(least())}` : ''); put($('[data-have]'), `You have ${fmt(casino.balance())}`);
    const go = $('[data-go]'), sum = fmt(total(ts));
    go.disabled = !!busy || !!t.stop;
    put(go, busy || (t.stop ? "Can't bet this right now" : t.fix ? `Make it ${fmt(ts.reduce((a, x) => a + fitted(x), 0))}` : bad ? `Take the new price: ${sum}` : ts.length > 1 ? `Place ${ts.length} bets: ${sum}` : `Bet ${sum}`));
    drawn = state();
    fitScreen();
  }
  // The slip sits on what the player can see: above the keyboard, and the board can scroll clear of it.
  function fitScreen() {
    if (bar.hidden || steady.held(fitScreen)) return;
    const vv = window.visualViewport, zoomed = vv && vv.scale > 1.02;
    bar.style.bottom = vv && !zoomed ? `${Math.max(0, Math.round(innerHeight - vv.offsetTop - vv.height))}px` : '';
    bar.style.setProperty('--csb-vh', vv && !zoomed ? `${Math.round(vv.height)}px` : '100dvh');
    host.style.paddingBottom = `${bar.offsetHeight + 24}px`;
  }

  // ---------- picks on and off
  // the last one left brings its own stake, and takes it along when it goes
  let usual = null;
  const alone = () => {
    if (!picks.length && usual != null) { bet.value = usual; usual = null; }
    const p = picks[0];
    if (picks.length === 1 && p.own != null) { if (p.own > 0) { usual = usual ?? bet.value; bet.value = p.own; } p.own = null; }
  };
  const changed = () => { key = newKey(); msg = ''; if (!picks.length) how = ''; alone(); draw(); onChange(); };
  const putAway = () => { if (done) { picks = done.left; done = null; } };      // the receipt goes, what didn't go in stays
  /** On, off, or instead of the other answer to the same question. */
  function toggle(p) {
    if (busy) { casino.toast('One moment, your bet is going in.'); return; }
    putAway();
    const next = flip(picks, { ...p, key: newKey() });
    if (!next) { casino.toast(`${MAX_PICKS} picks is the most on one slip.`); return; }
    if (!picks.length) open = true;                            // the first pick opens it; hidden, it stays hidden until it's empty
    picks = next; changed();
  }
  /** Look at every price again. Never under a finger, never while a bet is on its way. */
  function requote() {
    if (busy || !picks.length || steady.held(requote)) return;
    picks = picks.map(p => (p.quote ? meet(p, p.quote()) : p));
    draw();
  }

  // ---------- betting
  async function send(t) {
    const p = t.picks[0], one = t.picks.length === 1, now = () => t.picks.map(({ line, price }) => ({ line, price }));
    const ask = () => (one && p.place ? p.place(t.stake, p.key, now()[0]) : parlay(t.picks, t.stake, one ? p.key : key));
    let r = await ask();
    // the price got better while they tapped: that's a yes. Asked once more, at the price the server just named.
    const nows = r.ok || r.unsure ? null : r.nows || ('now' in r ? [r.now] : null);
    if (nows && !p.waits && nows.every((x, i) => x && !worse(t.picks[i], x, t.picks[i].dir))) {
      t.picks = t.picks.map((x, i) => ({ ...x, line: nows[i].line ?? null, price: nows[i].price }));
      const again = await ask();
      if (again.ok || again.nows || 'now' in again) r = again;
    }
    return r;
  }
  async function place() {
    if (busy || bet.held || !picks.length) return;
    if (state() !== drawn) { draw(); return; }                 // something moved since it was drawn: look first
    const ts = tickets(), t = trouble(ts);
    if (t.stop) return;
    if (t.fix) {
      if (!single() || picks.length === 1) bet.value = fitted(ts[0]);
      else for (const x of ts) x.picks[0].own = fitted(x);
      msg = ''; draw(); return;
    }
    const inn = [], each = bet.value; let why = '', lost = false;
    for (const p of picks) { p.note = ''; p.was = null; }      // the button said the new price: that's a yes
    busy = 'Placing...'; msg = ''; bet.disable(true); draw();
    for (const [i, x] of ts.entries()) {
      const p = x.picks[0];
      busy = p.waits ? 'Checking the price...' : 'Placing...';
      if (ts.length > 1) busy = `${busy.slice(0, -3)} (${i + 1} of ${ts.length})...`;
      msg = p.waits ? 'A few seconds: the price has to hold.' : ''; draw();
      let r;
      try { r = await send(x); } catch (e) { r = 'raw' in e && !e.code ? { unsure: true, why: NO_ANSWER } : { failed: e.message }; }
      if (r.ok) {
        inn.push({ picks: x.picks, ticket: r.ticket });
        if (r.balance != null) casino.setBalance(r.balance);
        picks = picks.filter(q => !x.picks.some(y => y.id === q.id));
      } else {                                                 // nothing was taken, or we can't tell: then the key stays, and trying again can't place it twice
        const say = r.failed || r.why || (r.now === null || r.nows?.includes(null) ? 'Betting closed on that one. Nothing was bet.' : 'The price moved. Nothing was bet yet.');
        const nows = r.nows || ('now' in r ? [r.now] : []);
        picks = picks.map(q => {
          const k = x.picks.findIndex(y => y.id === q.id);
          if (k < 0) return q;
          // refused after the wait: whatever the price is next is measured against the one they asked for
          const m = k < nows.length ? meet({ ...q, waits: false }, nows[k]) : p.waits && !r.failed && !r.unsure ? { ...q, was: { line: q.line ?? null, price: q.price } } : q;
          return { ...m, waits: q.waits, note: ts.length > 1 && !isWorse(m) ? say : '', key: r.failed || r.unsure ? q.key : newKey() };
        });
        why = say; lost = lost || !!r.unsure;
      }
    }
    busy = ''; bet.disable(false);
    if (inn.length) bet.placed(each);
    if (!picks.length || (inn.length && !why)) {               // all of it is in
      const left = picks; picks = []; key = newKey(); how = '';
      done = { inn, again: inn.flatMap(x => x.picks), left };
      receipt();
      casino.say(PLACED[Math.floor(Math.random() * PLACED.length)]);
    } else msg = !inn.length ? why : `${inn.length} of ${ts.length} ${inn.length === 1 ? 'is' : 'are'} in. ${lost ? 'No answer on the rest.' : picks.length === 1 ? "This one isn't." : "These aren't."}`;
    alone(); draw(); onChange();
    after(inn.length > 0);
  }
  function receipt() {
    const { inn, left } = done, n = inn.length;
    $('.csb-done').innerHTML = `<svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27l8 8 15-17"/></svg>
      <h3>${n > 1 ? `${n} bets are in` : 'Your bet is in'}</h3><ul>${inn.map(x => `<li>${x.picks.length > 1 ? `${x.picks.length}-pick parlay` : esc(x.picks[0].name(x.picks[0].line))}<br><b>${fmt(x.ticket.stake)} to get ${fmt(x.ticket.pays)}</b></li>`).join('')}</ul>
      <div class="csb-two"><button type="button" class="cz-btn" data-ok data-testid="sports-done-ok">${left.length ? 'Back to the slip' : 'Done'}</button>
      <button type="button" data-same data-testid="sports-done-same">Same ${done.again.length > 1 ? 'picks' : 'pick'} again</button><button type="button" data-mine data-testid="sports-done-bets">My bets</button></div>`;
  }

  bar.addEventListener('click', e => {
    const b = e.target.closest('button'), go = b && b === $('[data-go]');
    if (go) steady.release(); else steady.lift();              // "Bet" answers what was on the screen, before anything is redrawn
    if (!b) return;
    if (go) place();
    else if (busy) return;
    else if (b.dataset.off) { picks = picks.filter(p => p.id !== b.dataset.off); changed();
    } else if (b.dataset.how) {
      if (b.dataset.how === 'singles' || !blocked()) { how = b.dataset.how; msg = ''; draw(); }   // else the line above the picks says why not
    } else if (b.classList.contains('csb-open')) { open = !open; draw();
    } else if ('ok' in b.dataset || 'mine' in b.dataset || 'same' in b.dataset) {
      const { again, left } = done; done = null;
      picks = 'same' in b.dataset ? again.map(p => ({ ...p, key: newKey(), note: '', was: null })) : left;
      open = picks.length > 0; key = newKey(); requote(); draw(); onChange();
      if ('mine' in b.dataset) toBets();
    } else if (b.closest('[data-bet]')) {
      msg = '';
      if (b.dataset.act === 'max') {
        const many = single() && picks.length > 1, own = many ? picks.filter(p => p.own != null) : [], rest = picks.length - own.length;
        const pay = Math.min(...tickets().filter(t => !own.includes(t.picks[0])).map(t => t.most));
        const share = many ? Math.floor((casino.balance() - own.reduce((n, p) => n + p.own, 0)) / Math.max(1, rest)) : Infinity;
        if (pay < Math.min(bet.value, share)) msg = tickets().some(t => t.top === pay) ? `${fmt(pay)} is the most on one of these.` : `${fmt(pay)} is the most you can bet here: one ticket pays ${fmt(cap)} at most.`;
        bet.value = Math.max(0, Math.min(bet.value, pay, share));
      }
      draw();
    }
  });
  bar.addEventListener('input', e => {
    msg = '';
    if (e.target.dataset.own) { const p = picks.find(x => x.id === e.target.dataset.own); if (p) p.own = Math.max(0, Math.floor(Number(e.target.value) || 0)); }
    draw();
  });
  bar.addEventListener('change', () => draw());
  document.addEventListener('casino:balance', () => { if (open && !busy) draw(); });
  document.addEventListener('casino:room', () => draw());
  if (window.visualViewport) for (const k of ['resize', 'scroll']) window.visualViewport.addEventListener(k, fitScreen);

  return { toggle, requote, has: id => picks.some(p => p.id === id), /** Out of the way on My bets, and back as it was after. */
    fold(on) { if (busy || on === folded) return; putAway(); if (on) wasOpen = open; open = on ? false : wasOpen && picks.length > 0; folded = on; draw(); },
    get busy() { return !!busy; }, get top() { return bar.hidden ? innerHeight : bar.getBoundingClientRect().top; }, limits(max) { cap = max; } };
}
