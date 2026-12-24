// js/casino/marketsLogic.js: the big board's words. Pure, no page. Prices, limits and money are the server's.
const DAY = 86400000;
const date = (t, o) => new Date(t).toLocaleDateString('en-US', o);

/** When it's over, in a few words: "Today", "Tomorrow", "Sat, Jan 3", "Mar 2027". A match says when it starts. */
export function whenText(x, now = Date.now()) {
  const t = x.starts || x.ends, d = new Date(t), far = d - now;
  const nights = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate())) / DAY);
  const day = nights <= 0 ? 'today' : nights === 1 ? 'tomorrow' : far < 6 * DAY ? date(t, { weekday: 'long' }) : far < 300 * DAY ? date(t, { month: 'short', day: 'numeric' }) : date(t, { month: 'short', year: 'numeric' });
  return `${x.starts ? 'Starts' : 'Ends'} ${day}${x.starts ? `, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}`;
}
export const fullDate = t => date(t, { month: 'long', day: 'numeric', year: 'numeric' });

/** What you'd be betting on, in one line: "Lions", "No on Lions", "Yes", "Over 5". */
export function pickName(o, side) {
  const s = side ? o.side1 : o.side0;
  if (!/^(yes|no)$/i.test(s)) return s;                       // two named sides: the name is the bet
  if (!o.label) return s;
  return side ? `No on ${o.label}` : o.label;
}
export const pctText = n => (n == null ? '' : n < 1 ? 'under 1%' : n > 99 ? 'over 99%' : `${n}%`);

const SHUT = { off: 'Closed right now', closing: 'Betting is over on this one', started: 'Under way, betting is over', result: 'Waiting on the result', gone: 'Pulled from the market',
  stale: 'Getting a fresh price', paused: 'Paused at the market', moving: 'The price just jumped. Betting is off for a few minutes', price: 'No fair price right now' };
export const shutText = k => (k ? SHUT[k] || 'Closed right now' : '');

/** What became of a bet or cash-out that didn't go in. */
export function missText(a) {
  const back = a.kind === 'sell' ? 'Your ticket is still open.' : 'Your bet is back in your wallet.';
  if (a.outcome === 'refused') return `${a.why || 'That one was refused.'} ${back}`;
  return `${a.outcome === 'moved' ? 'The price moved.' : a.outcome === 'late' ? 'It took too long.' : 'Betting closed on that one.'} ${back}`;
}
/** Where an open ticket stands. */
export function ticketNote(t, now = Date.now()) {
  if (t.state === 'final') return 'Result is in. It pays once it has been read twice.';
  if (t.state === 'disputed') return 'The result is disputed. It pays when that is settled.';
  if (t.state === 'proposed') return 'A result is in review.';
  if (t.gone) return 'Pulled from the market. If it stays gone for a week you get your bet back.';
  if (new Date(t.ends) < now) return 'Over. Waiting for the official result.';
  return `${whenText(t, now)}${t.pct != null ? `. Chance now ${pctText(t.pct)}` : ''}`;
}
