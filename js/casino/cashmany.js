// js/casino/cashmany.js: cashing out several open bets at once, in My bets (docs/casino.md, "Cash out").
//
// "Cash out several" puts a tick box where each ticket's own button was, and a bar at the bottom with the total. All of
// them go to casino_cash_many() in one call, each with the amount on the screen and a key of its own. The server treats
// every one exactly as if it had been cashed out alone, so some can be paid while others stay on; the bar says which and why.
// It knows nothing about prices: cashout.js (games, playoffs) and markets.js (the big board) say what each ticket pays.
import { fmt } from './ui.js';
import { whyText, missText } from './cashout.js';
import { shutText, missText as boardMiss } from './marketsLogic.js';

const ASK_MS = 1500, ANSWER_MS = 8000, LOOK_MS = 4000;
const CSS = `
.csb .ccm-on{width:100%;min-height:46px;margin:0 0 .6rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-brass-hi,#dfbd6e);font-size:1rem;font-weight:500}
.csb .ccm-pick{display:flex;align-items:center;gap:.65rem;width:100%;min-height:48px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6);font:500 1rem/1.2 'Oswald',sans-serif;letter-spacing:.02em;font-variant-numeric:tabular-nums;text-align:left;touch-action:manipulation}
.ccm-pick span{flex:1}.csb .ccm-pick b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.ccm-pick i{flex:none;width:1.45rem;height:1.45rem;border-radius:4px;border:2px solid var(--cz-muted,#a29d8e);display:grid;place-items:center}
.ccm-pick svg{width:1rem;height:1rem;fill:none;stroke:#15130c;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;opacity:0}
.csb .ccm-pick[aria-checked="true"]{border-color:var(--cz-brass,#c9a24a);background:rgba(201,162,74,.16)}
.ccm-pick[aria-checked="true"] i{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a)}.ccm-pick[aria-checked="true"] svg{opacity:1}
.cmk .ccm-pick{margin-top:.5rem}
.ccm-row{margin:.5rem 0 0;font:400 .84rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}.cco .ccm-row{margin:0}
.ccm-bar{position:fixed;left:0;right:0;bottom:0;z-index:41;background:var(--cz-panel,#131815);border-top:1px solid var(--cz-line-strong,rgba(201,162,74,.6));padding:.5rem .75rem calc(44px + env(safe-area-inset-bottom))}
.ccm-bar>div{max-width:44rem;margin:0 auto}
.ccm-top{display:flex;align-items:center;justify-content:space-between;gap:.6rem;font:500 1rem/1.25 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.ccm-top span{flex:1;min-width:0}
.ccm-top button,.ccm-two button:not(.cz-btn){min-height:44px;padding:0 .85rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-ivory,#efe8d6);font-size:.95rem;font-weight:500}
.ccm-bar .cz-btn{margin:.45rem 0 0;font-variant-numeric:tabular-nums}
.ccm-two{display:grid;grid-template-columns:3fr 2fr;gap:.5rem;margin-top:.45rem}.ccm-two .cz-btn{margin:0}
.ccm-bar p{margin:.35rem 0 0;font:400 .84rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.ccm-bar ul{list-style:none;margin:.4rem 0 .2rem;padding:0;max-height:min(16rem,40dvh);overflow-y:auto;overscroll-behavior:contain}
.ccm-bar li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.1rem .75rem;padding:.4rem 0;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));font:500 .95rem/1.3 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.ccm-bar li b{font-weight:500;font-variant-numeric:tabular-nums;color:var(--cz-muted,#a29d8e)}.ccm-bar li.is-paid b{color:var(--cz-win,#7cc48a)}
.ccm-bar li small{grid-column:1/-1;font:400 .8rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.csb.is-ccm{padding-bottom:15rem}
`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bets = n => `${n} ${n === 1 ? 'bet' : 'bets'}`;
const sum = xs => xs.reduce((n, x) => n + x.amount, 0);

/** Why one of them stayed on, in words. row: its line of the answer, when it was never asked; ask: what the server decided. */
export function stayText(board, row, ask) {
  if (ask && ask.outcome) return board ? boardMiss({ ...ask, kind: 'sell' }) : missText(ask);
  if (ask || !row) return "No answer yet. If it's still in My bets, it's still on.";
  if (row.error) return `${row.error} Your bet is still on.`;
  if (row.why === 'off') return 'Cash out is switched off right now. Your bet is still on.';
  if (row.why === 'settled') return 'It was being settled already.';
  if (row.why === 'moved' || row.value) return `The price ${row.value ? 'moved' : 'dropped'} before it went in. Your bet is still on.`;
  return row.shut ? `${shutText(row.shut)}. Your bet is still on.` : `${whyText(row.why, row.game)} Your bet is still on.`.trim();
}

/**
 * host: the Sports tab. list(): the open tickets on the screen, [{id, ticket, board, name, amount | null, why}]. on(): is cash out on.
 * repaint(): draw the tickets again. onDone(paid): it's over, read everything again.
 */
export function mountMany(host, casino, { steady, list, on, repaint, onDone }) {
  if (!document.getElementById('casino-many-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'casino-many-css', textContent: CSS }));
  const bar = Object.assign(document.createElement('div'), { className: 'ccm-bar', hidden: true });
  bar.dataset.testid = 'many-bar'; bar.innerHTML = '<div></div>';
  host.appendChild(bar);
  // step: '' | 'pick' | 'sure' | 'run' | 'done'. chosen: what's ticked. go: exactly what the button on the screen would send. run: what was sent.
  let step = '', chosen = new Set(), go = [], run = [], here = false, shown = null, looked = 0;

  const picked = () => list().filter(x => chosen.has(x.id));
  /** What goes where a ticket's own cash out button would be, or '' to leave it alone. */
  function mark(id) {
    if (step === 'run') {
      const r = run.find(x => x.id === id);
      return !r ? '' : `<p class="ccm-row" data-testid="many-row">${r.done ? (r.paid ? `Cashed out ${fmt(r.got)}.` : esc(r.why)) : `Cashing out ${fmt(r.got)}. Checking the price, this takes a few seconds...`}</p>`;
    }
    if (step !== 'pick' && step !== 'sure') return '';
    const x = list().find(y => y.id === id);
    if (!x) return '';
    if (!x.amount) return `<p class="ccm-row" data-testid="many-none">${esc(x.why)}${chosen.has(id) ? ' Ticked, but it stays on unless a price comes back.' : ''}</p>`;
    return `<button type="button" class="ccm-pick" role="checkbox" aria-checked="${chosen.has(id)}" data-pick="${id}" data-testid="many-pick"><i aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 5"/></svg></i><span>Cash out</span><b>${fmt(x.amount)}</b></button>`;
  }

  function body() {
    const all = list(), can = all.filter(x => x.amount), mine = picked(); go = mine.filter(x => x.amount);
    const none = mine.length - go.length;
    if (step === 'sure' && !go.length) step = 'pick';
    if (step === 'pick') return `<div class="ccm-top"><span data-testid="many-count" aria-live="polite">${mine.length ? `${bets(mine.length)} ticked` : 'Tick the bets to cash out'}</span>${
      can.length ? `<button type="button" data-all data-testid="many-all">${can.every(x => chosen.has(x.id)) ? 'Untick all' : `All ${can.length}`}</button>` : ''}<button type="button" data-stop data-testid="many-stop">Cancel</button></div>
      <button type="button" class="cz-btn" data-next data-testid="many-next" ${go.length ? '' : 'disabled'}>${go.length ? `Cash out ${bets(go.length)}: ${fmt(sum(go))}` : mine.length ? 'No price right now' : 'Cash out'}</button>${
      none ? `<p data-testid="many-note">${none === 1 ? 'One you ticked has' : `${none} you ticked have`} no price right now and ${none === 1 ? 'stays' : 'stay'} on.</p>` : ''}`;
    if (step === 'sure') return `<div class="ccm-top"><span>Cash out ${bets(go.length)} for good?</span></div>
      <div class="ccm-two"><button type="button" class="cz-btn" data-go data-testid="many-yes">Take ${fmt(sum(go))}</button><button type="button" data-no data-testid="many-no">Keep ${go.length === 1 ? 'it' : 'them'}</button></div>
      <p>Each one is checked by itself. If a price drops first, that bet stays on and the rest still pay.${none ? ` ${none === 1 ? 'One' : none} with no price ${none === 1 ? 'stays' : 'stay'} on.` : ''}</p>`;
    if (step === 'run') { const left = run.filter(r => !r.done).length;
      return `<div class="ccm-top"><span data-testid="many-wait" role="status">Cashing out ${bets(run.length)}. ${left === run.length ? 'Checking each price, this takes a few seconds...' : `${run.length - left} done, ${left} to go...`}</span></div>`; }
    const paid = run.filter(r => r.paid), n = run.length;
    return `<div class="ccm-top"><span data-testid="many-result" role="status">${!paid.length ? 'Nothing was cashed out' : `${paid.length === n ? bets(n) : `${paid.length} of ${bets(n)}`} cashed out for ${fmt(paid.reduce((s, r) => s + r.got, 0))}`}</span></div>
      <ul tabindex="0" data-testid="many-list">${[...run].sort((a, b) => !!a.paid - !!b.paid).map(r => `<li class="${r.paid ? 'is-paid' : ''}"><span>${esc(r.name)}</span><b>${r.paid ? fmt(r.got) : r.sure ? 'Not paid' : 'No answer'}</b>${r.paid ? '' : `<small>${esc(r.why)}</small>`}</li>`).join('')}</ul>
      <button type="button" class="cz-btn" data-ok data-testid="many-ok">Done</button>`;
  }
  function draw() {
    if (steady.held(draw)) return;
    const door = host.querySelector('[data-many]');
    if (door) { const h = !step && on() && list().length > 1 ? '<button type="button" class="ccm-on" data-many-on data-testid="many-on">Cash out several at once</button>' : ''; if (door._many !== h) { door.innerHTML = h; door._many = h; } }
    if ((step === 'pick' || step === 'sure') && (!on() || !list().length)) { stop(); return; }
    bar.hidden = !step || !here;
    host.classList.toggle('is-ccm', !bar.hidden);
    const h = step ? body() : '';
    if (h !== shown) { const f = bar.contains(document.activeElement) && document.activeElement.dataset.testid; bar.firstElementChild.innerHTML = shown = h; if (f) bar.querySelector(`[data-testid="${f}"]`)?.focus({ preventScroll: true }); }
  }
  const all = () => { repaint(); draw(); };
  function stop() { step = ''; chosen = new Set(); all(); }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // a phone that lost its signal can hang for a minute: that counts as no answer
  const call = (fn, args) => Promise.race([casino.rpc(fn, args), sleep(ANSWER_MS).then(() => { throw new Error('no connection'); })]);
  // the big board's prices are read every few seconds only while somebody is looking at them
  async function look() {
    const ids = list().filter(x => x.board).map(x => x.ticket);
    if (!ids.length || Date.now() - looked < LOOK_MS) return;
    looked = Date.now();
    try { await call('casino_cash_many_state', { p_keys: [], p_look: ids }); } catch { /* the next look */ }
  }

  const heard = (r, a) => { r.ask = a; r.got = a.amount ?? a.value ?? r.got; if (!a.outcome) return; r.done = r.sure = true; r.paid = a.outcome === 'paid' || a.outcome === 'done'; if (!r.paid) r.why = stayText(r.board, null, a); };
  async function take() {
    run = go.map(x => ({ id: x.id, ticket: x.ticket, board: x.board, name: x.name, amount: x.amount, got: x.amount, key: crypto.randomUUID() }));
    step = 'run'; all();
    let ans = null, said = '';
    // the same keys until there's an answer: a lost connection can't cash anything out twice, and can't lose track of it
    const p = run.map(r => ({ ticket: r.ticket, amount: r.amount, key: r.key, board: r.board }));
    for (let i = 0; i < 6 && !ans; i++) {
      try { ans = await call('casino_cash_many', { p }); }
      catch (e) { if (i === 5 || !/connection|network|fetch|load|time|deadlock/i.test(e.message)) { said = e.message; break; } await sleep(ASK_MS); }
    }
    for (const r of run) {
      const x = ans && ans.rows.find(y => y.key === r.key);
      if (x && x.ok) heard(r, x.ask); else { r.done = true; r.sure = !!x; r.why = said && !/connection|network|fetch|load|time/i.test(said) ? said : stayText(r.board, x, null); }
    }
    all();
    const wait = Math.max(1, ...run.filter(r => !r.done).map(r => r.ask.wait));
    for (let i = 0; run.some(r => !r.done) && i < 35; i++) {
      await sleep(i ? ASK_MS : wait * 1000);
      try {
        const s = await call('casino_cash_many_state', { p_keys: run.filter(r => !r.done).map(r => r.ask.key) });
        for (const r of run) { const a = !r.done && s.asks.find(y => y.key === r.ask.key); if (a) heard(r, a); }
        casino.setBalance(s.balance, { bg: true });
      } catch { /* ask again */ }
      all();
    }
    for (const r of run) if (!r.done) { r.done = true; r.why = stayText(r.board, null, null); }
    const paid = run.some(r => r.paid);
    if (paid) casino.say('Everybody out. Finally, a plan.');
    step = 'done'; chosen = new Set(); all();
    await onDone(paid);
    draw();
  }

  host.addEventListener('click', e => {
    const b = e.target.closest('button'), d = b ? b.dataset : {}, tick = step === 'pick' || step === 'sure';
    if ('go' in d && bar.contains(b)) { steady.release(); if (step === 'sure' && go.length) take(); return; }      // sends what was on the button, before anything is redrawn
    // while ticking, anywhere on the ticket will do
    const id = d.pick || (tick && !b && e.target.closest('article')?.querySelector('[data-pick]')?.dataset.pick);
    if (id) { steady.release(); if (chosen.has(id)) chosen.delete(id); else chosen.add(id); step = 'pick'; all(); return; }
    if (!b || !(bar.contains(b) || 'manyOn' in d)) return;
    steady.release();
    if ('manyOn' in d) { step = 'pick'; chosen = new Set(); looked = 0; look(); }
    else if ('all' in d) { const can = list().filter(x => x.amount), full = can.every(x => chosen.has(x.id)); chosen = new Set(full ? [] : can.map(x => x.id)); }
    else if ('next' in d) step = 'sure';
    else if ('no' in d) step = 'pick';
    else if ('stop' in d || 'ok' in d) { stop(); return; }
    all();
  });

  return {
    mark, draw,
    /** Every few seconds while My bets is on the screen. */
    look: () => (step === 'pick' || step === 'sure' ? look() : null),
    /** My bets came up, or went away; only: the tickets left on the screen. Nothing out of sight stays ticked. */
    show(v) {
      here = v;
      if (!v && step !== 'run') step = '';
      else if (step === 'sure') step = 'pick';
      const ids = new Set(list().map(x => x.id)); chosen = new Set([...chosen].filter(x => v && ids.has(x)));
      all();
    },
  };
}
