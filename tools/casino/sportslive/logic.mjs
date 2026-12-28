// tools/casino/sportslive/logic.mjs: the in-game feed's decisions, pure (no network, no clock). Tests: tools/casino/sportslive.test.mjs
// The market prices are Polymarket's public order books; scores and clocks are ESPN's. Which side of a price the house
// takes, the margin and every bet decision are the database's (casino_sports_live_* in *_casino_sports_ingame.sql).

export const norm = s => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/\(fl\)/, '')
  .replace(/\bst\b\.?/g, 'state').replace(/[^a-z0-9]/g, '');

/** Is this market team this ESPN team? The whole name ("Idaho Vandals"), or the nickname and, for a college, also the school. */
export function sameTeam(pm, es, college) {
  const name = norm(pm && pm.name), alias = norm(pm && pm.alias), full = norm(es && es.displayName), nick = norm(es && es.name);
  if (!name || !nick) return false;
  if (name === full || alias + name === full) return true;
  const school = [es.location, es.shortDisplayName].map(norm).includes(alias) && alias !== '';
  if (college) return school && (name.endsWith(nick) || nick.endsWith(name));   // "Runnin' Rebels" and "Rebels"
  return name === nick;
}

/** Which of the event's two teams is ESPN's home team (0 or 1), or -1 when this isn't that game. Both teams have to match. In college one
 *  full match is enough when the other has the same nickname: the two pages spell a sixth of the schools differently ("NC State" and "North
 *  Carolina State", 12-28), and a team doesn't play twice within the 3 hours matchEvent allows. */
export function homeOf(event, game, college) {
  const [a, b] = event.teams || [], is = (t, g) => sameTeam(t, g, college), nick = (t, g) => norm(g?.name) !== '' && norm(t?.name).endsWith(norm(g.name));
  if (is(a, game.home) && is(b, game.away)) return 0;
  if (is(b, game.home) && is(a, game.away)) return 1;
  if (!college) return -1;
  const straight = (is(a, game.home) && nick(b, game.away)) || (is(b, game.away) && nick(a, game.home));
  const turned = (is(b, game.home) && nick(a, game.away)) || (is(a, game.away) && nick(b, game.home));
  return straight === turned ? -1 : straight ? 0 : 1;
}

/** The one market event for an ESPN game: both teams (homeOf), and a start within 3 hours. Two candidates: none. */
export function matchEvent(game, events, college) {
  const hits = events.filter(e => {
    if (!String(e.slug).startsWith(`${game.league}-`) || !e.gameId || !e.startTime || (e.teams || []).length !== 2) return false;
    if (Math.abs(new Date(e.startTime) - new Date(game.start)) > 3 * 36e5) return false;
    return homeOf(e, game, college) >= 0;
  }).filter(e => (e.markets || []).some(m => m.sportsMarketType === 'moneyline'));
  return hits.length === 1 ? hits[0] : null;
}

const list = x => { try { return Array.isArray(x) ? x : JSON.parse(x); } catch { return []; } };

/** The event's usable markets seen from the ESPN home side: [{kind: ml|spread|total, line, token, flip}]. flip: the token is the away side's. */
export function marketsOf(event, game, college) {
  const out = [], home = homeOf(event, game, college), side = label => {   // which team is this outcome? Exactly one must fit.
    const t = event.teams.filter(x => [x.name, x.alias, x.abbreviation].map(norm).includes(norm(label)));
    if (t.length !== 1) return null;
    return home < 0 ? null : t[0] === event.teams[home] ? 'home' : 'away';
  };
  for (const m of event.markets || []) {
    if (!m.acceptingOrders || m.closed) continue;
    const names = list(m.outcomes), ids = list(m.clobTokenIds);
    if (names.length !== 2 || ids.length !== 2) continue;
    if (m.sportsMarketType === 'moneyline') {
      const a = side(names[0]), b = side(names[1]);
      if (a && b && a !== b) out.push({ kind: 'ml', line: null, token: ids[0], flip: a === 'away' });
    } else if (m.sportsMarketType === 'spreads') {
      const a = side(names[0]), b = side(names[1]), line = Number(m.line);
      // the line belongs to the first outcome: ["Hawks", "Pistons"] at -4.5 is Hawks -4.5
      if (a && b && a !== b && halfPoint(line)) out.push({ kind: 'spread', line: a === 'home' ? line : -line, token: ids[0], flip: a === 'away' });
    } else if (m.sportsMarketType === 'totals') {
      if (norm(names[0]) === 'over' && norm(names[1]) === 'under' && halfPoint(Number(m.line)) && Number(m.line) > 0) out.push({ kind: 'total', line: Number(m.line), token: ids[0], flip: false });
    }
  }
  return out;
}
const halfPoint = n => Number.isFinite(n) && Math.abs(n * 2) % 2 === 1;   // -4.5 yes, -4 no: a half point can't push

/** An order book -> {bid, ask, at}: the best prices with at least 50 shares behind them. */
export function top(book, need = 50) {
  const side = (rows, better) => {
    const r = (rows || []).map(x => [Number(x.price), Number(x.size)]).filter(([p, s]) => p > 0 && p < 1 && s > 0).sort((x, y) => better * (x[0] - y[0]));
    let sum = 0;
    for (const [p, s] of r) { sum += s; if (sum >= need) return p; }
    return null;
  };
  const bid = side(book.bids, -1), ask = side(book.asks, 1);
  return { bid, ask, at: Number(book.timestamp) || 0 };
}

/** From the home side / the over. */
export const seen = (q, flip) => (q.bid == null || q.ask == null ? null : flip ? { bid: 1 - q.ask, ask: 1 - q.bid, at: q.at } : q);

/** The main line of a ladder: the nearest to even. The last one stays while no other is clearly nearer (4 cents), so it doesn't flap. */
export function mainLine(rows, last) {
  const ok = rows.filter(r => r.q && r.q.ask > r.q.bid && r.q.ask - r.q.bid <= 0.05).map(r => ({ ...r, off: Math.abs((r.q.bid + r.q.ask) / 2 - 0.5) }));
  const same = ok.find(r => r.line === last);
  const best = ok.sort((a, b) => a.off - b.off)[0] || null;
  return same && same.off <= Math.min(0.1, best.off + 0.04) ? same : best;
}

/** Too late to bet? Final two minutes and overtime in football, the last minute and overtime in basketball. */
export function closing(league, period, clock) {
  const sec = secs(clock), last = league === 'cbb' ? 2 : 4;
  if (!(period >= 1)) return 'waiting for the clock';
  if (period > last) return 'overtime';
  if (period < last) return null;
  if (sec == null) return 'waiting for the clock';
  return sec <= (league === 'nfl' || league === 'cfb' ? 120 : 60) ? 'almost over' : null;
}
export const secs = c => { const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(String(c ?? '').trim()); return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null; };

const DOWN_MS = 8000, BACK_MS = 30000, RUN_S = 30;
/**
 * One ESPN reading ({home, away, period, clock, status, detail}) into a game. g.period and g.clock are always the reading itself
 * (closing() goes by them); g.detail is what people see. A score goes up at once. One that drops waits until it has stayed down
 * 8 seconds, and g.doubt pauses betting meanwhile. The clock shown doesn't go back (a correction that stays: 30 seconds, or 8 for a
 * big one) and doesn't run faster than time.
 */
export function take(g, r, now) {
  g.period = r.period; g.clock = r.clock; g.status = r.status; g.espnAt = now;
  const drop = g.home !== undefined && (r.home < g.home || r.away < g.away), key = `${r.home}-${r.away}`;
  if (!drop) g.down = null; else if (g.down?.key !== key) g.down = { key, at: now };
  g.doubt = drop && now - g.down.at < DOWN_MS;
  if (!g.doubt) {
    if (g.home !== undefined && (g.home !== r.home || g.away !== r.away)) g.scoreAt = now;
    g.home = r.home; g.away = r.away; g.down = null;
  }
  const s = g.shown, sec = secs(r.clock), left = s && s.period === r.period && s.sec != null && sec != null ? s.sec - sec : 0;
  const odd = !s || r.status !== 'STATUS_IN_PROGRESS' ? 0 : r.period < s.period ? DOWN_MS : left < 0 ? (left < -15 ? DOWN_MS : BACK_MS)
    : left > (now - s.at) / 1000 + RUN_S ? Infinity : 0;           // Infinity: until that much time really has gone by
  g.oddAt = odd ? g.oddAt || now : null;
  if (odd && now - g.oddAt < odd) return g;
  if (!s || s.period !== r.period || s.sec !== sec) g.shown = { period: r.period, sec, at: now };
  g.detail = r.detail; g.oddAt = null;
  return g;
}

const HOLD_MS = { nfl: 20000, cfb: 20000, nba: 0, cbb: 0 };
/** A price may be shown only if its book moved in the last minute and a half, and since the last score we know of. */
export const alive = (q, scoreAt, now) => (q && q.bid != null && q.ask != null && q.at >= Math.max(now - 90000, scoreAt || 0) ? q : null);

/** Why a game's prices are off right now, or null. g.prices: how many markets are alive. All times in ms. */
export function pause(g, now) {
  const late = closing(g.league, g.period, g.clock);
  if (late) return late;
  if (now - g.espnAt > 30000) return 'score feed is behind';
  if (g.scoreAt && now - g.scoreAt < HOLD_MS[g.league]) return 'just scored';
  if (g.doubt || split(g) || (g.pmScore && !agree(g))) return 'checking the score';
  if (!g.prices) return 'no price';
  if (g.ref != null && g.ml && Math.abs((g.ml.bid + g.ml.ask) / 2 - g.ref) > 0.15) return 'two feeds disagree';
  return null;
}
/** ESPN's scoreboard (g.board) is some seconds behind its game feed. Until it says the same, a score isn't settled. */
export const split = g => !!g.board && !agree({ ...g, pmScore: g.board });
/** The market's own score against ESPN's. Football: the same. Basketball moves too fast for that: within 4 points a side. */
export function agree(g) {
  const [h, a] = g.pmScore, slack = g.league === 'nfl' || g.league === 'cfb' ? 0 : 4;
  return Math.abs(h - g.home) <= slack && Math.abs(a - g.away) <= slack;
}

/** Two American prices -> the first side's fair chance. */
export function fair(a, b) {
  const p = x => { const n = Number(x); return !Number.isFinite(n) || Math.abs(n) < 100 ? null : n > 0 ? 100 / (100 + n) : -n / (100 - n); };
  const x = p(a), y = p(b);
  return x == null || y == null ? null : x / (x + y);
}

/**
 * The market's own chance for exactly our line, from the home side / the over: a book on that line, or read between the lines
 * around it. A whole number can push, so there it's the chance to win when it doesn't. Too wide or too far apart: null.
 * rows: [{line, q: {bid, ask}}]
 */
export function chanceAt(rows, kind, line) {
  const ok = rows.filter(r => r.q && r.q.bid != null && r.q.ask != null && r.q.ask > r.q.bid && r.q.ask - r.q.bid <= 0.08).map(r => ({ line: r.line, p: (r.q.bid + r.q.ask) / 2 }));
  if (kind === 'ml') return ok.length ? r4(ok[0].p) : null;
  const at = x => {
    const same = ok.find(r => r.line === x); if (same) return same.p;
    const lo = ok.filter(r => r.line < x).sort((a, b) => b.line - a.line)[0], hi = ok.filter(r => r.line > x).sort((a, b) => a.line - b.line)[0];
    return lo && hi && hi.line - lo.line <= 3 ? lo.p + (hi.p - lo.p) * (x - lo.line) / (hi.line - lo.line) : null;
  };
  if (Math.abs(line * 2) % 2 === 1) { const p = at(line); return p == null ? null : r4(p); }
  // spread: laying half a point more is harder; total: the over needs half a point more
  const hard = at(line + (kind === 'spread' ? -0.5 : 0.5)), easy = at(line + (kind === 'spread' ? 0.5 : -0.5));
  return hard == null || easy == null || easy < hard - 0.02 ? null : r4(hard / (1 - Math.max(0, easy - hard)));
}
const r4 = x => Math.round(x * 1e4) / 1e4;

/**
 * How long to sleep so a loop runs on the shared mark: every `step` ms, 2 seconds past the minute. Football's score job runs on the minute and every 10 s from there, so it always goes first. The database swaps to disk,
 * so calls that come together cost about what one costs (docs/casino.md, "What a call costs"). The markets reader uses the same marks.
 */
export const toMark = (step, now = Date.now()) => step - (((now - 2000) % step) + step) % step;
/** The same for a quick loop that began at t: on the mark, but a round that ran long goes again at once instead of missing a turn. */
export const nextRound = (step, t, now = Date.now()) => (now - t >= step - 200 ? 200 : Math.max(200, toMark(step, now)));
/** Which mark we're past: a different number than last time means it's time again. */
export const mark = (step, now = Date.now()) => Math.floor((now - 2000) / step);
