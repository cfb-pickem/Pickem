// js/casino/sportsLogic.js: the Sportsbook's arithmetic and words. Pure, no page.
// The server decides every payout; payout() mirrors casino_sports_payout() so the slip can show it first.

/** A ticket returns stake x the exact odds of its legs, rounded DOWN to a whole Picky Buck. Integers only. */
export function payout(stake, prices) {
  let num = BigInt(Math.max(0, Math.floor(Number(stake) || 0))), den = 1n;
  for (const p of prices) {
    const n = BigInt(p);
    if (n > 0n) { num *= 100n + n; den *= 100n; } else { num *= 100n - n; den *= -n; }
  }
  return Number(num / den);
}

/** The biggest whole stake whose payout stays within max. */
export function mostStake(max, prices) {
  let lo = 0, hi = Math.max(0, Math.floor(max));
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (payout(mid, prices) <= max) lo = mid; else hi = mid - 1; }
  return lo;
}

export const priceText = p => (p > 0 ? `+${p}` : String(p));
export const spreadText = n => (Number(n) === 0 ? 'PK' : Number(n) > 0 ? `+${Number(n)}` : String(Number(n)));

/** The game's current quote for one side ({line, price}), or null when it isn't offered. */
export function quote(g, market, pick) {
  const m = g && g[market];
  if (!m || m[pick] == null) return null;
  const line = market === 'ml' ? null : market === 'total' ? Number(m.line) : pick === 'home' ? Number(m.line) : -Number(m.line) || 0;
  return { line, price: m[pick] };
}

/** "Bears -3.5", "Packers to win", "Over 48.5" */
export function pickText(leg, g) {
  if (leg.market === 'total') return `${leg.pick === 'over' ? 'Over' : 'Under'} ${Number(leg.line)}`;
  const team = leg.pick === 'home' ? g.home : g.away;
  return leg.market === 'ml' ? `${team} to win` : `${team} ${spreadText(leg.line)}`;
}

/** The slip after a tap: one pick per game, the same tap takes it off, six at most (null: full). */
export function toggle(slip, leg, max = 6) {
  const had = slip.find(l => l.game === leg.game);
  if (had && had.market === leg.market && had.pick === leg.pick) return slip.filter(l => l !== had);
  if (had) return slip.map(l => (l === had ? leg : l));
  return slip.length >= max ? null : [...slip, leg];
}

/** The slip after a tap on any board. A live pick is always a bet of its own: it replaces the slip, and is replaced by the next tap. */
export function take(slip, leg) {
  if (!leg.live && !slip.some(l => l.live)) return toggle(slip, leg);
  const had = slip[0];
  return had && had.live === leg.live && had.game === leg.game && had.market === leg.market && had.pick === leg.pick ? [] : [leg];
}

/** The slip against fresh quotes (find(leg) -> {line, price} or null): a moved leg keeps what it was, a closed one is marked. */
export function requote(slip, find) {
  return slip.map(l => {
    const q = find(l);
    if (!q) return { ...l, closed: true };
    if (l.live && q.line === l.line) return { ...l, price: q.price, closed: false };   // a live price breathes: just show it
    if (q.price === l.price && q.line === l.line) return l.closed ? { ...l, closed: false } : l;
    return { ...l, line: q.line, price: q.price, closed: false, was: l.was || { line: l.line, price: l.price } };
  });
}

/** [{day, label, games}] in the viewer's own time zone. */
export function byDay(games, now = Date.now()) {
  const key = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  const today = key(now), tomorrow = key(now + 864e5), out = [];
  for (const g of games) {
    const k = key(g.start_at);
    let d = out.find(x => x.day === k);
    if (!d) {
      d = { day: k, games: [], label: k === today ? 'Today' : k === tomorrow ? 'Tomorrow'
        : new Date(g.start_at).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) };
      out.push(d);
    }
    d.games.push(g);
  }
  return out;
}

export const timeText = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const dayTimeText = t => `${new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeText(t)}`;

/** Where a leg's game stands: the score once it starts, the time before that. */
export function gameText(l) {
  const a = l.away_abbr || l.away, h = l.home_abbr || l.home;
  if (l.status === 'off') return `${a} at ${h}: called off`;
  if (l.away_score != null && l.home_score != null && l.status !== 'pre') {
    return `${a} ${l.away_score}, ${h} ${l.home_score} (${l.status === 'final' ? 'final' : l.detail || 'live'})`;
  }
  return `${a} at ${h}, ${dayTimeText(l.start_at)}`;
}

export const RESULT = { win: 'Won', lose: 'Lost', push: 'Push', void: 'Refunded' };

/** Where an unsettled leg stands on the score right now: {kind: win|lose|even, text}, or null before the game. The server decides for real. */
export function standing(l) {
  if (l.result || l.home_score == null || l.away_score == null || (l.status !== 'in' && l.status !== 'final')) return null;
  const h = l.home_score, a = l.away_score, line = Number(l.line) || 0, total = l.market === 'total';
  const d = total ? (l.pick === 'over' ? h + a - line : line - h - a) : (l.pick === 'home' ? h - a : a - h) + (l.market === 'spread' ? line : 0);
  const kind = d > 0 ? 'win' : d < 0 ? 'lose' : 'even';
  if (l.status === 'final') return { kind, text: { win: 'Won, paying soon', lose: 'Lost', even: 'Push' }[kind] };
  if (total && l.pick === 'over' && d <= 0) return { kind: 'even', text: `Needs ${Math.floor(-d) + 1} more` };   // not losing yet, just not there
  if (total && l.pick === 'under' && d >= 0) return { kind: d > 0 ? 'win' : 'even', text: `Winning, ${Math.ceil(d) - 1 < 0 ? 0 : Math.ceil(d) - 1} to spare` };
  return { kind, text: { win: 'Winning', lose: 'Losing', even: 'Tied with the line' }[kind] };
}

/** Why a live game can't be bet this second, for its card. '' when there's nothing to say (no live betting on it at all). */
export function pauseText(shut) {
  return !shut || shut === 'off' || shut === 'no price for this game' ? ''
    : { 'just scored': 'Paused: someone just scored', 'checking the score': 'Paused: someone just scored', 'almost over': 'Closed: almost over', overtime: 'Closed for overtime',
        'play is stopped': 'Paused: play is stopped' }[shut] || 'Paused: getting a fresh price';
}

/** "just now", "40 sec ago", "3 min ago", "2 hr ago" */
export function agoText(t, now) {
  const s = Math.max(0, Math.round((now - new Date(t).getTime()) / 1000));
  return s < 10 ? 'just now' : s < 90 ? `${Math.round(s / 10) * 10} sec ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} hr ago`;
}

/** Which buttons moved between two boards: Set of "game market pick". */
export function moved(before, after) {
  const out = new Set(), was = new Map(before.map(g => [g.id, g]));
  for (const g of after) {
    const o = was.get(g.id);
    if (!o) continue;
    for (const [m, picks] of [['spread', ['home', 'away']], ['ml', ['home', 'away']], ['total', ['over', 'under']]]) {
      for (const p of picks) {
        const a = quote(o, m, p), b = quote(g, m, p);
        if (a && b && (a.line !== b.line || a.price !== b.price)) out.add(`${g.id} ${m} ${p}`);
      }
    }
  }
  return out;
}
