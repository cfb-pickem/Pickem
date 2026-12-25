// js/casino/pulse.js: a casino page's background reads, together (docs/casino.md, "What a call costs").
// The database is tiny and every request costs it, whatever it asks. So the page has one clock, not one per box:
// what comes due on the same beat goes out as one casino_pulse() request.
export const BEAT_MS = 10000;
export const TOGETHER = new Set(['casino_status', 'casino_history', 'casino_jackpots_view', 'casino_feed', 'casino_table_diamonds', 'casino_bowls', 'casino_offers', 'casino_here']);

/** send(fn, args) -> {data, error}, one request. Returns the same call, where reads asked for in the same moment share one. */
export function together(send) {
  let batch = null;
  return function call(fn, args = {}) {
    if (!TOGETHER.has(fn)) return send(fn, args);
    if (!batch) {
      const b = batch = { p: {}, res: null };
      b.res = new Promise(r => setTimeout(r, 0)).then(() => {
        if (batch === b) batch = null;
        const names = Object.keys(b.p);
        if (names.length === 1) return send(names[0], b.p[names[0]]).then(r => ({ one: r }));
        return send('casino_pulse', { p: b.p });
      });
    }
    batch.p[fn] = args;
    return batch.res.then(r => r.one || (r.error ? r : r.data?.[fn] ? { data: r.data[fn].data, error: r.data[fn].error || null }
      : { data: null, error: { message: `${fn} got no answer` } }));
  };
}

const jobs = [];
let timer = null;
/** Run fn about every ms, on the page's one clock (so on a multiple of BEAT_MS). Not from a hidden tab. */
export function every(ms, fn) {
  const n = Math.max(1, Math.round(ms / BEAT_MS));
  jobs.push({ n, fn });
  if (!timer) {
    let beat = 0;
    timer = setInterval(() => {
      if (document.hidden) return;
      beat++;
      for (const j of jobs) if (beat % j.n === 0) { try { j.fn(); } catch (e) { console.warn('casino beat:', e); } }
    }, BEAT_MS);
  }
}
