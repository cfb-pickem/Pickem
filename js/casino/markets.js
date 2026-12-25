// js/casino/markets.js: the big board (docs/casino.md "The big board"): play-money bets on questions about everything else.
//
// mount(el, casino, {tickets}) fills el with the board and keeps `tickets` (a place in My bets) up to date.
// casino_mkt_board() is the front, _find() a shelf or a search, _event() one event with its prices and rules (asked again
// every few seconds while it's open), _state() my tickets. casino_mkt_bet() and _sell() only ask: the server waits, reads
// the price again and then decides. The stake is out of the wallet while it waits and comes back if the bet doesn't go in.
import { fmt } from './ui.js';
import { every, toMark } from './pulse.js';
import { priceText } from './sportsLogic.js';
import { whenText, fullDate, pickName, pctText, shutText, missText, ticketNote } from './marketsLogic.js';

const CSS = `
.cmk [hidden]{display:none!important}
.cmk-find{display:flex;gap:.4rem;margin:0 0 .5rem}
.cmk-find input{flex:1;min-width:0;min-height:44px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-input,#0a0c0b);color:var(--cz-ivory,#efe8d6);padding:0 .75rem;font:400 1rem/1 'Roboto',sans-serif}
.cmk-find input:focus{outline:2px solid var(--cz-brass,#c9a24a);outline-offset:1px}
.cmk-cats{display:flex;gap:.35rem;overflow-x:auto;scrollbar-width:none;margin:0 -.1rem .3rem;padding:.1rem}
.cmk-cats::-webkit-scrollbar{display:none}
.cmk button{font-family:'Oswald',sans-serif;cursor:pointer}
.cmk-cats button{flex:0 0 auto;min-height:44px;padding:0 .8rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);font-weight:500;font-size:.84rem;letter-spacing:.02em}
.cmk-cats button[aria-pressed="true"]{color:var(--cz-ivory,#efe8d6);border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.cmk h3{font:500 .8rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:1rem .1rem .45rem}
.cmk-e{display:block;width:100%;text-align:left;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.65rem .75rem .7rem;margin-bottom:.5rem;color:var(--cz-ivory,#efe8d6)}
.cmk-e b{display:block;font-weight:500;font-size:1.02rem;line-height:1.25}
.cmk-e small,.cmk-sub{display:block;font:400 .78rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e);margin:.15rem 0 .3rem}
.cmk-r{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.6rem;font:400 .92rem/1.55 'Roboto',sans-serif}
.cmk-r span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cmk-r i{font:500 .95rem/1.55 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cmk-more,.cmk-back{min-height:44px;border:0;background:transparent;color:var(--cz-brass-hi,#dfbd6e);font-weight:500;font-size:.92rem;padding:0 .1rem}
.cmk-more{width:100%}
.cmk-t{font:500 1.25rem/1.25 'Oswald',sans-serif;margin:.1rem 0 .1rem;text-wrap:balance}
.cmk-o{border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));padding:.5rem 0}
.cmk-ol{display:grid;grid-template-columns:minmax(0,1fr) 5rem 5rem;gap:.4rem;align-items:center}
.cmk-ol p{margin:0;font:500 .98rem/1.25 'Oswald',sans-serif;overflow-wrap:anywhere}
.cmk-ol p small{display:block;font:400 .78rem/1.3 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.cmk-p{min-height:48px;padding:.15rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6);font-size:.95rem;font-weight:500;line-height:1.2;font-variant-numeric:tabular-nums}
.cmk-p small{display:block;font-size:.74rem;font-weight:400;color:var(--cz-muted,#a29d8e);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cmk-p[aria-pressed="true"]{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a);color:#17130a}
.cmk-p[aria-pressed="true"] small{color:#3a2f12}
.cmk-p:disabled{opacity:.35;cursor:default}
.cmk-w{font-size:.8rem;line-height:1.4;color:var(--cz-muted,#a29d8e);margin:.3rem 0 0}
.cmk-slip{background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r,10px);padding:.7rem .75rem .75rem;margin:.5rem 0 .3rem}
.cmk-q{font-size:.86rem;line-height:1.4;margin:.25rem 0 .1rem}
.cmk-rule{font-size:.82rem;line-height:1.5;color:var(--cz-muted,#a29d8e);margin:.2rem 0 .6rem;max-height:8.6em;overflow-y:auto;white-space:pre-line;overflow-wrap:anywhere}
.cmk-msg{min-height:1.3em;font-size:.86rem;line-height:1.35;color:var(--cz-brass-hi,#dfbd6e)}
.cmk-cash{width:100%;min-height:44px;margin-top:.5rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-brass-hi,#dfbd6e);font-size:.95rem;font-weight:500}
.cmk-cash:disabled{opacity:.5}
.cmk-none{text-align:center;color:var(--cz-muted,#a29d8e);padding:2rem 1rem;font-size:.92rem;line-height:1.45}
.cmk-k{background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.6rem .7rem;margin-bottom:.5rem}
.cmk-k header{display:flex;justify-content:space-between;gap:.6rem;font:500 .98rem/1.3 'Oswald',sans-serif}
.cmk-k header b{font-weight:500;white-space:nowrap}
.cmk-k .won{color:var(--cz-win,#7cc48a)}.cmk-k .lost{color:var(--cz-loss,#e07b6e)}.cmk-k .refunded,.cmk-k .sold{color:var(--cz-muted,#a29d8e)}
.cmk-k p{margin:.15rem 0 0;font-size:.86rem;line-height:1.4}
[data-testid="mkt-bets"]:not([data-show="open"]) [data-part="open"],[data-testid="mkt-bets"]:not([data-show="settled"]) [data-part="settled"]{display:none}
[data-testid="sports-bets"]:has(+[data-show="open"] [data-part="open"]) .csb-none,[data-testid="sports-bets"]:has(+[data-show="settled"] [data-part="settled"]) .csb-none{display:none}
.cmk-how{color:var(--cz-muted,#a29d8e);font-size:.8rem;line-height:1.5;margin:1rem .1rem 0}
.cmk-how summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--cz-ivory,#efe8d6)}
.cmk-how li{margin:.25rem 0 .25rem 1rem;list-style:disc}
`;

const HOW = `<details class="cmk-how" data-testid="mkt-rules"><summary>How it works</summary><ul>
<li>These are single bets on what happens out in the world. The percentage is what people with real money think the chance is. The price is that, less a little for the house, and it locks when your bet goes in.</li>
<li>Every bet waits a few seconds and the price is read again. If it moved, or betting stopped, your bet comes straight back.</li>
<li>Read the rule before you bet. The rule decides, not the headline.</li>
<li>It pays by itself once the result is final, usually within a few hours of the answer, sometimes a day or two. A result somebody disputes takes longer.</li>
<li>A result split down the middle pays half the ticket, at most your bet. If the question disappears for a week, or has no result two months after it should have, you get your bet back.</li>
<li>Don't want to wait? Cash a ticket out for what it's worth now, less a little for the house. Not in the last hour, and not once a result is in review.</li>
<li>An open bet counts toward your total at what you put in, less if its chances drop.</li>
<li>One pick at a time on most questions. Where only one can win you can back a few, but not so that you win whatever happens.</li></ul></details>`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export default function mount(el, casino, { slip, clear, tickets: mine, onCount = () => {}, mark = () => '', fresh = () => {} }) {
  if (!document.getElementById('casino-mkt-css')) {
    const s = document.createElement('style'); s.id = 'casino-mkt-css'; s.textContent = CSS; document.head.appendChild(s);
  }
  el.classList.add('cmk'); mine.classList.add('cmk');
  el.innerHTML = `<div data-list><form class="cmk-find" role="search"><input type="search" enterkeyhint="search" maxlength="60" placeholder="Search anything" aria-label="Search the board" data-testid="mkt-search"></form>
    <div class="cmk-cats" role="group" aria-label="Shelves"></div><div data-body><div class="cz-loading">Getting the board...</div></div>${HOW}</div>
    <div data-event hidden></div>`;
  const $ = q => el.querySelector(q), body = $('[data-body]'), one = $('[data-event]'), search = $('input[type="search"]');
  let board = null, cat = '', found = null, ev = null, sel = null, rules = {}, st = null, busy = false, asked = 0, top = 0;

  // nothing is redrawn under a finger: Safari drops the tap
  let finger = false, later = new Set();
  const free = fn => { if (finger) later.add(fn); else fn(); };
  const showing = () => !document.hidden && el.offsetParent !== null;
  const showingMine = () => !document.hidden && mine.offsetParent !== null;

  // ---------- the board
  const card = e => {
    const solo = e.n === 1 ? e.top[0] : null;
    const rows = solo ? (/^yes$/i.test(solo.side0) ? [['Yes', solo.pct]] : [[solo.side0, solo.pct], [solo.side1, 100 - solo.pct]]) : e.top.map(o => [o.label || o.side0, o.pct]);
    return `<button type="button" class="cmk-e" data-e="${esc(e.id)}" data-testid="mkt-event"><b>${esc(e.title)}</b><small>${whenText(e)}${e.n > 3 ? `, ${e.n} to pick from` : ''}</small>
      ${rows.map(([l, p]) => `<span class="cmk-r"><span>${esc(l)}</span><i>${pctText(p)}</i></span>`).join('')}</button>`;
  };
  function draw() {
    if (!board) return;
    $('.cmk-cats').innerHTML = !board.on ? '' : [{ key: '', label: 'Top' }, ...board.cats].map(c => `<button type="button" data-cat="${c.key}" aria-pressed="${!search.value.trim() && c.key === cat}" data-testid="mkt-cat-${c.key || 'top'}">${esc(c.label)}</button>`).join('');
    if (!board.on) body.innerHTML = '<p class="cmk-none" data-testid="mkt-closed">The big board is closed right now. Bets already placed still pay.</p>';
    else if (found) body.innerHTML = found.events.length ? found.events.map(card).join('') + (found.more ? '<button type="button" class="cmk-more" data-more>Show more</button>' : '')
      : `<p class="cmk-none">${search.value.trim() ? 'Nothing on the board for that. Try one word.' : 'Nothing here right now.'}</p>`;
    else {
      const f = board.front.filter(s => s.events.length);
      body.innerHTML = f.length ? f.map(s => `<h3>${esc(s.title)}</h3>${s.events.map(card).join('')}`).join('') : '<p class="cmk-none">Prices are being read. Give it a minute.</p>';
    }
  }
  async function load() {
    try { board = await casino.rpc('casino_mkt_board'); casino.setBalance(board.balance, { bg: true }); if (!found) free(draw); }
    catch (e) { if (!board) body.innerHTML = `<p class="cmk-none">${esc(e.message)}</p>`; }
  }
  async function find(more) {
    const n = ++asked, q = search.value.trim();
    if (!q && !cat) { found = null; draw(); return; }
    try {
      const r = await casino.rpc('casino_mkt_find', { p_cat: q ? null : cat, p_q: q || null, p_skip: more ? found.events.length : 0 });
      if (n !== asked) return;      // a later search is on its way
      const had = more ? new Set(found.events.map(e => e.id)) : null;
      found = more ? { events: [...found.events, ...r.events.filter(e => !had.has(e.id))], more: r.more } : r; draw();
    } catch (e) { casino.toast(e.message); }
  }

  // ---------- one event
  const outcome = () => ev && sel && ev.outcomes.find(o => o.m === sel.m);
  const idOf = (m, side) => `mkt:${m}:${side}`;
  const eventOf = new Map(), mineOf = id => [...eventOf].filter(([, e]) => e === id).map(([m]) => m);
  const known = new Map();             // outcome -> as last read, for a pick whose event isn't open any more
  const priceNow = (m, side) => { const o = known.get(m), p = o && (side ? o.p1 : o.p0); return !o || p == null || (o.shut && o.shut !== 'stale') ? null : { price: p }; };
  function drawEvent() {
    if (!ev) return;
    const solo = ev.outcomes.length === 1;
    const btn = (o, side) => { const p = side ? o.p1 : o.p0, off = p == null || (o.shut && o.shut !== 'stale'), on = slip.has(idOf(o.m, side));
      return `<button type="button" class="cmk-p" data-m="${esc(o.m)}" data-s="${side}" aria-pressed="${!!on}" ${off ? 'disabled' : ''} aria-label="${esc(pickName(o, side))} at ${p == null ? 'no price' : priceText(p)}"><small>${esc(side ? o.side1 : o.side0)}</small>${p == null ? '-' : priceText(p)}</button>`; };
    let host = one.querySelector('[data-rows]');
    if (!host) {
      one.innerHTML = '<button type="button" class="cmk-back" data-back data-testid="mkt-back">Back to the board</button><p class="cmk-t" data-t></p><p class="cmk-sub" data-when></p><div data-rows></div>';
      host = one.querySelector('[data-rows]');
    }
    one.querySelector('[data-t]').textContent = ev.title || '';
    const ends = ev.outcomes.length ? ev.outcomes.reduce((a, o) => (o.ends > a.ends ? o : a)) : null;
    one.querySelector('[data-when]').textContent = ends ? whenText(ends) : '';
    if (!ev.outcomes.length) { host.innerHTML = `<p class="cmk-none" data-testid="mkt-gone">Betting is over on this one, or it has no fair price right now.</p>`; sel = null; return; }
    // rows are changed in place and keep their order: the open slip must not lose the keyboard, nor a finger its button
    if (host.querySelector('.cmk-none')) host.innerHTML = '';
    for (const x of [...host.children]) if (!ev.outcomes.some(o => o.m === x.dataset.o)) { if (sel && sel.m === x.dataset.o) sel = null; x.remove(); }
    for (const o of ev.outcomes) {
      let x = [...host.children].find(y => y.dataset.o === o.m);
      if (!x) { x = document.createElement('div'); x.className = 'cmk-o'; x.dataset.o = o.m; x.dataset.testid = 'mkt-outcome'; x.innerHTML = '<div></div>'; host.appendChild(x); }
      const html = `<div class="cmk-ol"><p>${esc(o.label || (solo ? 'Chance' : o.question))}<small>${pctText(o.pct)}</small></p>${btn(o, 0)}${btn(o, 1)}</div>${o.shut && o.shut !== 'stale' ? `<p class="cmk-w">${shutText(o.shut)}</p>` : ''}`;
      if (x.dataset.html !== html) { x.firstElementChild.innerHTML = html; x.dataset.html = html; }
    }
    drawSlip();
  }
  // the question, the date and the rule, under the answer they picked; the bet itself is on the tab's slip
  function openSlip() {
    one.querySelector('.cmk-slip')?.remove();
    const o = outcome(); if (!o) return;
    const s = document.createElement('section'); s.className = 'cmk-slip'; s.dataset.testid = 'mkt-slip';
    s.innerHTML = '<p class="cmk-q"></p><p class="cmk-w"><b>The rule.</b> <span data-ends></span></p><div class="cmk-rule" tabindex="0" data-testid="mkt-rule"></div>';
    [...one.querySelectorAll('.cmk-o')].find(x => x.dataset.o === sel.m).appendChild(s);
    drawSlip();
  }
  function drawSlip() {
    const s = one.querySelector('.cmk-slip'), o = outcome();
    if (!s) return;
    if (!o || !slip.has(idOf(sel.m, sel.side))) { s.remove(); return; }      // off the slip, or bet: the rule goes with it
    s.querySelector('.cmk-q').textContent = o.question;
    s.querySelector('[data-ends]').textContent = `${o.starts ? `${whenText(o)}.` : `Expected to end ${fullDate(o.ends)}.`} It can run later.`;
    const r = s.querySelector('.cmk-rule'); if (r.textContent !== (rules[o.m] || '')) r.textContent = rules[o.m] || '';
  }
  let opened = 0;
  async function openEvent(id, full = true) {
    const n = full ? ++opened : opened;
    try {
      const r = await casino.rpc('casino_mkt_event', { p_id: id, p_full: full });
      if (n !== opened || (!full && !ev)) return;      // closed or moved on meanwhile
      if (full) { rules = {}; sel = null; one.innerHTML = ''; top = window.scrollY; $('[data-list]').hidden = true; one.hidden = false; }
      const fresh = r.outcomes.some(o => rules[o.m] === undefined && o.rule === undefined);
      for (const o of r.outcomes) if (o.rule !== undefined) rules[o.m] = o.rule;
      ev = r; casino.setBalance(r.balance, { bg: true });
      for (const o of r.outcomes) known.set(o.m, o);
      for (const m of mineOf(r.id)) if (!r.outcomes.some(o => o.m === m)) known.delete(m);
      for (const o of r.outcomes) eventOf.set(o.m, r.id);
      if (full) drawEvent(); else free(drawEvent);
      slip.requote();
      if (full) toTop();
      else if (fresh) openRules(id);
    } catch (e) { if (full) casino.toast(e.message); }
  }
  async function openRules(id) { try { const r = await casino.rpc('casino_mkt_event', { p_id: id, p_full: true }); for (const o of r.outcomes) rules[o.m] = o.rule; drawSlip(); } catch { /* the next look */ } }
  // under the sticky header, not behind it
  const toTop = () => { const bar = document.querySelector('.cz-tabs')?.getBoundingClientRect().bottom || 0; window.scrollBy({ top: el.getBoundingClientRect().top - bar - 8, behavior: 'instant' }); };
  function closeEvent() { opened++; ev = null; sel = null; one.hidden = true; one.innerHTML = ''; $('[data-list]').hidden = false; window.scrollTo({ top, behavior: 'instant' }); }

  // ---------- betting and cashing out: ask, wait, hear what the server decided
  async function settleAsk(a) {
    for (let i = 0; !a.outcome && i < 25; i++) {
      await sleep(i ? 1500 : Math.max(1, a.wait) * 1000);
      try { const s = await casino.rpc('casino_mkt_state', { p_ticket: null }); casino.setBalance(s.balance, { bg: true }); if (s.ask && s.ask.key === a.key) a = s.ask; st = shape(s); drawMine(); } catch { /* ask again */ }
    }
    return a;
  }
  async function placeOne(m, side, stake, key, price) {
    const r = await casino.rpc('casino_mkt_bet', { p_market: m, p_side: side, p_price: price, p_stake: stake, p_key: key });
    if (!r.ok) return { ok: false, now: r.shut ? null : { price: r.price }, why: r.shut ? `${shutText(r.shut)}. Nothing was bet.` : 'The price moved. Nothing was bet yet.' };
    const a = await settleAsk(r.ask);
    if (a.outcome === 'done') { state(); return { ok: true, ticket: a.ticket }; }
    return a.outcome ? { ok: false, why: missText(a) } : { unsure: true, why: 'Lost the connection. Look in My bets before you try again.' };
  }
  const pick = (o, side) => ({ id: idOf(o.m, side), q: `mkt:${o.m}`, single: true, waits: true, why: 'A bet from the big board always goes in alone.', max: ev.max_payout, top: ev.max_stake,
    name: () => pickName(o, side), sub: ev.title, price: side ? o.p1 : o.p0, quote: () => priceNow(o.m, side),
    shut: () => { const x = known.get(o.m); return x && x.shut && x.shut !== 'stale' ? `${shutText(x.shut)}.` : 'No price right now.'; },
    place: (stake, key, { price }) => placeOne(o.m, side, stake, key, price) });

  // ---------- my tickets
  const DID = { won: t => `Won ${fmt(t.payout)}`, lost: t => `Lost ${fmt(t.stake)}`, refunded: t => `${fmt(t.payout)} back`, sold: t => `Cashed out ${fmt(t.payout)}` };
  let sure = null, sold = {};      // the ticket whose cash-out was tapped once; what became of the last try
  const ticket = t => `<article class="cmk-k" data-testid="mkt-ticket" data-status="${t.status}"><header><span>${esc(pickName(t, t.side))} (${priceText(t.price)})</span><b class="${t.status}">${
    t.status === 'open' ? `${fmt(t.stake)} to get ${fmt(t.pays)}` : DID[t.status](t)}</b></header><p>${esc(t.title)}</p>
    ${t.status === 'open' ? `<p class="cmk-w">${esc(ticketNote(t))}</p>${sold[t.id] ? `<p class="cmk-msg" role="status">${esc(sold[t.id])}</p>` : ''}${mark(t.id) || (t.cash ? `<button type="button" class="cmk-cash" data-cash="${t.id}" ${busy ? 'disabled' : ''} data-testid="mkt-cash">${
      sure && sure.id === t.id ? (busy ? 'Checking the price...' : `Take ${fmt(t.cash)}? Tap again`) : `Cash out ${fmt(t.cash)}`}</button>` : '')}` : t.why ? `<p class="cmk-w">${esc(t.why)}</p>` : ''}</article>`;
  function drawMine() {
    if (!st) return;
    onCount(st.open.length);
    const part = (k, list) => (list.length ? `<div data-part="${k}"><h3>From the big board</h3>${list.map(ticket).join('')}</div>` : '');
    const html = part('open', st.open) + part('settled', st.settled);      // My bets shows one of them at a time
    if (mine.dataset.shown !== html) { mine.innerHTML = html; mine.dataset.shown = html; }
    fresh();
  }
  // side names live on the ticket under other names than on the board
  // For cashing out several (cashmany.js): what each open ticket pays, only while its price is fresh enough for the server to take.
  let seen = 0, lag = 0;
  const offer = t => {
    if (Date.now() - seen > 15000) return { amount: null, why: 'Cash out paused: no connection.' };
    if (!t.cash) return { amount: null, why: ticketNote(t).startsWith('Ends') || ticketNote(t).startsWith('Starts') ? 'No cash out price right now.' : ticketNote(t) };
    return !t.cash_at || Date.now() + lag - new Date(t.cash_at) > 40000 ? { amount: null, why: 'Getting a fresh price...' } : { amount: t.cash, why: '' };
  };
  const offers = () => (st ? st.open.map(t => ({ ticket: t.id, name: `${pickName(t, t.side)}, ${t.title}`, ...offer(t) })) : []);
  const shape = s => { seen = Date.now(); lag = new Date(s.now) - seen; for (const t of [...s.open, ...s.settled]) { t.side0 = t.side1 = t.side_name; } return s; };
  async function state() {
    try { const s = await casino.rpc('casino_mkt_state', { p_ticket: sure ? sure.id : null }); casino.setBalance(s.balance, { bg: true }); st = shape(s); free(drawMine); } catch { /* the next look */ }
  }
  async function cash(id) {
    const t = st.open.find(x => x.id === id);
    if (busy || !t) return;
    if (!sure || sure.id !== id) { sure = { id }; delete sold[id]; drawMine(); await state(); return; }     // the second look is a fresh price
    busy = true; drawMine();
    try {
      const r = await casino.rpc('casino_mkt_sell', { p_ticket: id, p_value: t.cash, p_key: crypto.randomUUID() });
      if (!r.ok) sold[id] = r.shut ? `${shutText(r.shut)}.` : 'The offer changed. Here is the new one.';
      else { const a = await settleAsk(r.ask);
        if (a.outcome === 'done') { casino.toast(`Cashed out ${fmt(a.value)}.`); casino.roundOver(); }
        else sold[id] = a.outcome ? missText(a) : 'Lost the connection. Give it a minute and look again.'; }
    } catch (e) { sold[id] = e.message; }
    busy = false; sure = null; await state();
  }

  // ---------- taps
  let typed = 0;
  for (const p of [el, mine]) p.addEventListener('pointerdown', () => { finger = true; });
  const lifted = () => { finger = false; const fs = [...later]; later.clear(); for (const f of fs) f(); };
  for (const up of ['pointerup', 'pointercancel']) document.addEventListener(up, () => { if (finger) setTimeout(lifted, 60); });
  el.addEventListener('click', e => {
    finger = false;
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cat !== undefined) { cat = b.dataset.cat; search.value = ''; found = null; draw(); find(); }
    else if (b.dataset.e) openEvent(b.dataset.e);
    else if (b.hasAttribute('data-more')) find(true);
    else if (busy) return;
    else if (b.hasAttribute('data-back')) closeEvent();
    else if (b.dataset.m) {
      const m = b.dataset.m, side = Number(b.dataset.s), o = ev.outcomes.find(x => x.m === m);
      if (!o || !priceNow(m, side)) return;
      slip.toggle(pick(o, side));
      if (slip.has(idOf(m, side))) { sel = { m, side }; openSlip(); clear(b.closest('.cmk-ol')); }
    }
  });
  mine.addEventListener('click', e => { finger = false; const b = e.target.closest('[data-cash]'); if (b) cash(Number(b.dataset.cash)); });
  $('form').addEventListener('submit', e => { e.preventDefault(); search.blur(); find(); });
  search.addEventListener('input', () => { clearTimeout(typed); typed = setTimeout(() => { if (!search.value.trim()) found = null; find(); }, 350); });

  // ---------- one slow timer for the lists, one quick one while an event is open
  every(60000, () => { if (busy) return; if (showing() && !ev) load(); if (showing() || showingMine()) state(); });
  const quick = () => setTimeout(() => { quick(); if (busy || slip.busy) return; if (ev && showing()) openEvent(ev.id, false); else if (showingMine() && st && st.open.length && !busy) state(); }, Math.max(500, toMark(5000)));
  quick();
  load(); state();
  return { light: () => { if (ev) free(drawEvent); }, show() { if (!ev) load(); }, mine: state, offers, redraw: drawMine };
}
