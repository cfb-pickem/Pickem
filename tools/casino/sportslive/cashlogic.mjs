// tools/casino/sportslive/cashlogic.mjs: what the market would pay for one side of one line, pure (no network, no clock).
// Used by cash.mjs for the Sportsbook's cash out (docs/casino.md, "Cash out"). Tests: tools/casino/cashout.test.mjs

// One ladder, one direction: a bigger x is an easier bet for the home side (more points) or the over (a lower total).
const x_ = (kind, line) => (kind === 'total' ? -line : line);

/** Every book that says something about this kind of bet, as [x, book]. The winner is a spread of half a point either way. */
function points(rows, kind, oldest) {
  const out = [];
  for (const r of rows) {
    if (!r.q || (r.q.at || 0) < oldest || (r.q.bid == null && r.q.ask == null) || (kind === 'total') !== (r.kind === 'total')) continue;
    if (r.kind === 'ml') out.push([-0.5, r.q], [0.5, r.q]); else out.push([x_(r.kind, r.line), r.q]);
  }
  return out;
}

/**
 * The market's bid and ask for "home covers line" / "over line", from the whole ladder: whoever pays 40 cents for -4.5 also
 * pays 40 for -3.5. A missing side of a book counts as 0 or 1. rows: [{kind: ml|spread|total, line, q: {bid, ask, at}}]
 */
export function ladder(rows, kind, line, oldest = 0) {
  const x = x_(kind, line), pts = points(rows, kind, oldest);
  let bid = 0, ask = 1;
  for (const [px, q] of pts) {
    if (px <= x && q.bid != null) bid = Math.max(bid, q.bid);
    if (px >= x && q.ask != null) ask = Math.min(ask, q.ask);
  }
  return pts.length ? { bid, ask } : null;
}

const cdf = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - d : d; };
const probit = p => { let a = -5, b = 5; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (cdf(m) < p) a = m; else b = m; } return (a + b) / 2; };

/** Read between the nearest properly quoted lines on each side, at most `apart` points from each other: the middle price there, or null. */
export function between(rows, kind, line, oldest = 0, apart = 5) {
  const x = x_(kind, line), ok = points(rows, kind, oldest).filter(([, q]) => q.bid != null && q.ask != null && q.ask > q.bid && q.ask - q.bid <= 0.04).map(([px, q]) => [px, (q.bid + q.ask) / 2]);
  const lo = ok.filter(p => p[0] <= x).sort((a, b) => b[0] - a[0])[0], hi = ok.filter(p => p[0] >= x).sort((a, b) => a[0] - b[0])[0];
  if (!lo || !hi || hi[0] - lo[0] > apart || hi[1] < lo[1]) return null;
  if (hi[0] === lo[0]) return lo[1];
  const a = probit(lo[1]), b = probit(hi[1]);
  return cdf(a + (b - a) * (x - lo[0]) / (hi[0] - lo[0]));
}

/**
 * What one side of our line would fetch: {win, safe} = the chance paid for winning outright, and for winning or getting the
 * stake back. Null: no fair price. wide: the biggest gap between buyers and sellers we trust; err: how far reading between
 * lines can be off (measured, docs/casino.md), taken off on top of a cent for the gap; null: this line's own book or nothing.
 */
export function worth(rows, { market, pick, line }, { wide, err, oldest = 0 }) {
  const kind = market === 'total' ? 'total' : 'spread', up = pick === 'home' || pick === 'over';
  const mine = l => {
    const q = ladder(rows, kind, l, oldest);
    if (!q || q.bid > q.ask + 0.005) return null;           // crossed: one of the books is left over from before a play
    const bid = up ? q.bid : 1 - q.ask, ask = up ? q.ask : 1 - q.bid;
    if (ask - bid <= Math.max(wide, bid * 0.1)) return bid;
    const m = err == null ? null : between(rows, kind, l, oldest);
    return m == null ? null : Math.max(bid, Math.min(ask, up ? m : 1 - m) - 0.01 - err);
  };
  // lines are kept from the picked side: -3.5 for the favorite, +3.5 for the other
  const L = market === 'ml' ? (up ? -0.5 : 0.5) : market === 'spread' && !up ? -line : line;
  if (market === 'ml' || Math.abs(L * 2) % 2 === 1) { const p = mine(L); return p == null ? null : { win: r4(p), safe: r4(p) }; }
  const harder = (pick === 'home' || pick === 'under') ? -0.5 : 0.5;       // a whole number can push: half a point either way
  const win = mine(L + harder), safe = mine(L - harder);
  return win == null || safe == null ? null : { win: r4(Math.min(win, safe)), safe: r4(safe) };
}
const r4 = v => Math.floor(Math.max(0, v) * 1e4 + 1e-6) / 1e4;
