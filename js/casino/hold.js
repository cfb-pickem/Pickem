// js/casino/hold.js: what the player is shown never runs ahead of the round.
//
// The server settles a bet before the page animates it, so every balance it sends
// mid-round already has the result in it (and the Diamond, room, promo and bowl
// bonuses, which are not in `payout`: "balance minus payout" gave them away;
// Charlie, 2026-12-16). So a game opens a hold when the bet goes in and releases it
// when the result is up:
//
//   const h = casino.hold(stake);   // the stake leaves the header now
//   h.land(res.balance);            // the server's answer, kept back
//   h.release();                    // the header shows the server's latest number
//
// While a hold is open nothing else can move the header (a poll, a tab focus, the
// offer clock), and afterReveal() keeps back anything else that would tell (the feed,
// the jackpot meters, the history, the bowl pop-up). Display only: no money here.
//
// soft: a hand still being played out (a live table can settle it on its own clock).
// The table keeps the header current; only the shell's background reads (and afterReveal
// with hand: true) wait for it.

const MAX_MS = 10 * 60 * 1000;   // a reveal that died: let go of it anyway

export function makeTill({ show = () => {}, onClear = () => {}, maxMs = MAX_MS } = {}) {
  const holds = new Set();
  const later = new Map();       // key -> { fn, hand }, the latest one wins
  let server = 0, shown = 0, epoch = 0;
  const hard = () => [...holds].some(h => !h.soft);
  const waits = hand => (hand ? holds.size > 0 : hard());
  const put = n => { shown = Math.max(0, n); show(shown); };
  function flush() {
    for (const [k, l] of [...later]) if (!waits(l.hand)) { later.delete(k); l.fn(); }
    if (!holds.size) onClear();
  }
  return {
    wire(o) { ({ show = show, onClear = onClear } = o); },
    /** The server's balance. Shown now, or when the last round on screen is over.
     *  gain: money that has nothing to do with that round (a chest, an offer): shown now. */
    set(n, { gain = 0 } = {}) {
      server = n;
      if (!hard()) put(n);
      else if (gain) put(shown + gain);
    },
    /** What's on screen, never more than the server has (bets are checked against it). */
    balance: () => Math.min(shown, server),
    revealing: hard,
    busy: () => holds.size > 0,
    /** Goes up with every hold: a read that started under an older one may be stale. */
    epoch: () => epoch,
    hold(stake = 0, { soft = false } = {}) {
      const base = server - stake;
      let back = stake;          // refused, or no answer: the stake comes back
      let timer = 0;
      const h = {
        soft,
        land(n) {
          if (n == null || !Number.isFinite(Number(n))) return;
          server = Number(n); back = server - base;
        },
        release() {
          if (!holds.delete(h)) return;
          clearTimeout(timer);
          if (!soft) put(hard() ? shown + back : server);
          flush();
        },
      };
      holds.add(h);
      epoch++;
      const late = () => { if (globalThis.document?.hidden) timer = setTimeout(late, maxMs); else h.release(); };
      timer = setTimeout(late, maxMs);
      timer.unref?.();
      if (!soft && stake) put(shown - stake);
      return h;
    },
    /** Run fn now, or once the round on screen is over. hand: also wait for a hand still
     *  in play, for the things that would tell me how it ended before the table does. */
    afterReveal(key, fn, { hand = false } = {}) {
      if (waits(hand)) later.set(key, { fn, hand }); else fn();
    },
  };
}

// the page's one till (shell.js wires it to the header)
export const till = makeTill();
export const afterReveal = (key, fn, opts) => till.afterReveal(key, fn, opts);
