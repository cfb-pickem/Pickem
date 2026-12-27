// js/casino/margin.js: the last way out before the refill box (Charlie, 2026-12-26). Every balance the page reads says if there is one:
//   margin  Margin Call: ten million or more on this run, now true zero. One hand of blackjack for exactly 10,000,000 (marginTable.js).
//   bail    Too Big to Fail: a hundred million or more on this run, and the hand is gone. One pick, a 1 in 5 shot at 1,000,000 (bailout.js).
// Postgres decides all of it (casino_margin_*, casino_bailout_*), so a reload, a dropped signal or a second phone changes nothing.
// Almost nobody is ever here: the screens load when they're needed. Off: tools/casino/friends.sh off margin, off bailout.
import { till } from './hold.js';

const fmt = n => Number(n || 0).toLocaleString('en-US');
export const BAILED = 'Your rich friends bailed you out';
/** Pure: what the refill box says, by how much this player gets. */
export const refillLine = n => (n > 1000 ? `${BAILED}. They'll cover ${fmt(n)}` : `Picky will spot you ${fmt(n)}`);

let due = null, bail = null, running = false, quiet = 0;
/** Offered, or in the middle of it: the refill box waits (shell.js). */
export const marginDue = () => running || !!(due && (due.offer || due.hand)) || !!bail;
/** What this player's refills pay. */
export const refill = () => Number(due?.refill) || 1000;

const BUSY = '.cv-cine,.cv-modal,.cv-hold,.cpu,.cz-modal:not([hidden])';   // the throw-out scene goes first
/** Every diamond view (shell.js): null for almost everybody. */
export async function marginUpdate(d, casino) {
  if (!d || !('margin' in d) || running || Date.now() < quiet) return;
  due = d.margin; bail = d.bail || null;
  if (!marginDue()) return;
  running = true;
  while (document.hidden || till.busy() || document.querySelector(BUSY)) await new Promise(r => setTimeout(r, 400));
  try {   // each one asks for the latest first: another phone may have answered
    if (due?.offer || due?.hand) { const v = await casino.rpc('casino_margin_state'); if (v?.offer || v?.hand) await (await import('./marginTable.js')).marginTable(v, casino); }
    const b = await casino.rpc('casino_bailout_state');
    if (b) await (await import('./bailout.js')).bailout(b, casino);
    due = { refill: refill() }; bail = null;
  } catch (e) { quiet = Date.now() + 14000; }   // no signal: the refill box still waits, and it asks again in a bit, not in a loop
  running = false;
  if (quiet > Date.now()) setTimeout(casino.sync, 15000); else casino.sync();
}
