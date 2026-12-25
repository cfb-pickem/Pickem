// js/casino/cashout.js: the "Cash out 540" row on every open ticket in My bets (docs/casino.md, "Cash out").
//
// casino_cash_state() says what each of my open tickets would pay right now, or why there's no price this second; asked
// every 5 seconds while My bets is showing. casino_cash_out() only asks: like a live bet it waits a few seconds, and the
// server pays exactly the amount shown, or nothing when the price dropped. A playoff bet is paid on the spot.
// My bets leaves <div data-cash="ticket id"></div> on each open ticket and calls paint() after it redraws.
import { fmt } from './ui.js';
import { toMark } from './pulse.js';

const POLL_MS = 5000, ASK_MS = 1500;
const CSS = `
.cco{margin-top:.6rem;padding-top:.6rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cco:empty{display:none}
.csb .cco button{width:100%;min-height:46px;border-radius:var(--cz-r-sm,6px);font:500 1rem/1.2 'Oswald',sans-serif;letter-spacing:.02em;font-variant-numeric:tabular-nums;touch-action:manipulation;
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6)}
.csb .cco button b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.csb .cco .cco-yes{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a);color:#15130c}
.csb .cco .cco-yes b{color:inherit}
.cco-two{display:grid;grid-template-columns:3fr 2fr;gap:.5rem}
.csb .cco button:focus-visible{outline:2px solid var(--cz-brass-hi,#dfbd6e);outline-offset:2px}
.cco p{margin:0;font:400 .84rem/1.35 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.cco p+*,.cco button+p,.cco-two+p{margin-top:.45rem}
.cco .cco-msg{color:var(--cz-brass-hi,#dfbd6e)}
`;

/** Why there's no cash out this second, in words. '' = say nothing (it's switched off). */
export function whyText(why, game) {
  const at = game ? ` in ${game}` : '';
  return !why || why === 'off' ? ''
    : { 'just scored': `Cash out paused: someone just scored${at}. Back in a few seconds.`, 'checking the score': `Cash out paused: checking the score${at}. Back in a moment.`,
        nothing: 'As good as lost. Nobody would pay for it right now.', 'no price for this game': `No cash out price${at} right now.`,
        final: game ? `${game} is over. Counting the result.` : 'All done. It settles in a moment.', lost: 'Settling now.', settled: 'Settling now.',
        postponed: `Cash out paused: ${game || 'the game'} was moved. If it isn't played within two days, that pick is refunded.`,
        kickoff: 'Cash out paused: a playoff game is about to start.', playing: 'Cash out paused while a playoff game is on.',
        updating: 'Cash out paused: something just changed. Back in about five minutes.', decided: 'This one is decided. It pays soon.' }[why]
      || `Cash out paused: getting a fresh price${at}.`;
}

/** What became of a cash out that didn't go in. */
export const missText = a => (a.outcome === 'settled' ? 'The game was over first, so the bet stands.'
  : a.outcome === 'paused' ? 'The price paused before it went in. Your bet is still on.'
  : a.outcome === 'late' ? 'It took too long. Your bet is still on.'
  : `${a.why === 'just scored' ? 'Someone scored' : 'The price dropped'} before it went in. Your bet is still on.`);

/** pane: My bets. steady: nothing under a finger is redrawn (sportsbook.js). showing(): is it on screen. onDone(): a ticket closed, read everything again.
 *  mark(id): what several-at-once (cashmany.js) puts there instead. fresh(): new amounts came in, or ran out. */
export function mountCashout(pane, casino, { steady, showing, onDone, mark, fresh }) {
  if (!document.getElementById('casino-cash-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'casino-cash-css', textContent: CSS }));
  let st = null, sure = 0, ask = null, busy = false, seen = Date.now();
  const old = () => Date.now() - seen > 15000;
  const msgs = new Map(), of = id => st && st.tickets.find(t => t.id === id);

  function row(id) {
    const t = of(id), msg = msgs.get(id), m = msg ? `<p class="cco-msg" data-testid="cash-msg">${msg}</p>` : '';
    const many = mark(id); if (many) return many;
    if (!st || !st.on || !t) return '';
    if ((ask && ask.ticket === id) || t.waiting) return `<p data-testid="cash-wait" aria-live="polite">Cashing out ${fmt((ask && ask.ticket === id ? ask : t.waiting).amount)}. Checking the price, this takes a few seconds...</p>`;
    if (old()) return '<p data-testid="cash-paused">Cash out paused: no connection.</p>';       // never an old number
    if (!t.offer) { const w = whyText(t.why, t.game); return w ? `${m}<p data-testid="cash-paused">${w}</p>` : m; }
    if (sure === id) return `<div class="cco-two"><button type="button" class="cco-yes" data-cash-go="${id}" data-amount="${t.offer}" data-testid="cash-yes">Take <b>${fmt(t.offer)}</b></button>
      <button type="button" data-cash-no="${id}" data-testid="cash-no">Keep the bet</button></div><p>This closes the bet for good.</p>`;
    return `<button type="button" data-cash-ask="${id}" data-testid="cash-ask">Cash out <b>${fmt(t.offer)}</b></button>${m}`;
  }
  // Only what changed, and never under a finger: a tap must not lose its button, or land on another number than it saw.
  function paint() {
    if (steady.held(paint)) return;
    for (const d of pane.querySelectorAll('[data-cash]')) {
      const h = row(Number(d.dataset.cash));
      d.classList.add('cco');
      if (d._cash !== h) { const f = d.contains(document.activeElement) && document.activeElement.dataset.testid; d.innerHTML = h; d._cash = h; if (f) d.querySelector(`[data-testid="${f}"]`)?.focus({ preventScroll: true }); }
    }
    fresh();
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function read() {
    // a phone that lost its signal can hang for a minute: that counts as no answer
    st = await Promise.race([casino.rpc('casino_cash_state'), sleep(6000).then(() => { throw new Error('no connection'); })]); seen = Date.now();
    if (sure && !(of(sure) || {}).offer) sure = 0;
    if (!ask) casino.setBalance(st.balance, { bg: true });
    paint();
    return st;
  }

  async function take(id, amount) {
    if (busy) return;
    const key = crypto.randomUUID(); let a = null, r = null;
    busy = true; sure = 0; msgs.delete(id); ask = { ticket: id, amount }; paint();
    // the same key until there's an answer: a lost connection can't cash it out twice, and can't lose track of it
    for (let i = 0; i < 6 && !r; i++) {
      try { r = await casino.rpc('casino_cash_out', { p_ticket: id, p_amount: amount, p_key: key }); }
      catch (e) { if (i === 5 || !/connection|network|fetch|load|time/i.test(e.message)) { msgs.set(id, e.message); break; } await sleep(1500); }
    }
    if (r && r.ok) {
      a = r.ask; ask = { ticket: id, amount: a.amount }; paint();
      for (let i = 0; !a.outcome && i < 35; i++) {
        await sleep(i ? ASK_MS : Math.max(1, a.wait) * 1000);
        try { const s = await read(); if (s.ask && s.ask.key === a.key) a = s.ask; } catch { /* ask again */ }
      }
    }
    ask = null; busy = false;
    if (a && a.outcome === 'paid') {
      casino.toast(`Cashed out ${fmt(a.amount)}.`);
      casino.say('Leaving early. Smartest thing you did all season.');
    } else if (a) msgs.set(id, a.outcome ? missText(a) : 'Lost the connection. The bet shows here if it is still on.');
    else if (r) msgs.set(id, r.why === 'moved' ? 'It moved before it went in. This is the new amount.' : 'The price paused before it went in. Your bet is still on.');
    try { await read(); } catch { paint(); }
    await onDone(!!(a && a.outcome === 'paid'));
  }

  pane.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    steady.release();
    if (b.dataset.cashAsk) { sure = Number(b.dataset.cashAsk); msgs.delete(sure); paint(); } else if (b.dataset.cashNo) { sure = 0; paint(); } else if (b.dataset.cashGo) take(Number(b.dataset.cashGo), Number(b.dataset.amount));
  });
  const again = () => setTimeout(async () => { try { if (!busy && showing() && pane.querySelector('[data-cash]')) await read(); } catch { paint(); } finally { again(); } }, Math.max(500, toMark(POLL_MS)));
  again();
  /** What a ticket pays this second, for cashing out several: the same number its own button shows, and why when there's none. */
  function offer(id) {
    const t = of(id);
    if (!st || !t || old()) return { amount: null, why: st ? 'Cash out paused: no connection.' : 'Getting a price.' };
    if (t.waiting || (ask && ask.ticket === id)) return { amount: null, why: 'Already being cashed out.' };
    return t.offer ? { amount: t.offer, why: '' } : { amount: null, why: whyText(t.why, t.game) || 'No price right now.' };
  }
  return { paint, offer, get on() { return !!(st && st.on); }, refresh: () => (busy || !pane.querySelector('[data-cash]') ? null : read().catch(paint)) };
}
