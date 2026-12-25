// tools/casino/sportslive/cash.mjs: what the lines on open tickets would fetch right now (docs/casino.md, "Cash out").
// Runs inside run.mjs on its own loop, for the database's list of exactly the lines people hold. It reads the market's
// books and says what each side could be sold for, or why there's no price. Every decision about money is the
// database's (casino_cash_push). If it stops, cashing out pauses by itself within a minute; bets go on.
import { top, agree, split, toMark, nextRound } from './logic.mjs';
import { worth } from './cashlogic.mjs';

const ASKED_MS = 3000, LIVE_MS = 5000, AWAY_LIVE_MS = 10000, PRE_MS = 10000, NONE_MS = 20000, AWAY_MS = 30000, HOLD_MS = 20000, ALIVE_MS = 90000, BREAK_MS = 600000;
const football = l => l === 'nfl' || l === 'cfb';
const BREAKS = new Set(['STATUS_HALFTIME', 'STATUS_END_PERIOD', 'STATUS_END_OF_PERIOD', 'STATUS_DELAYED', 'STATUS_RAIN_DELAY']);

/** Why a game being played has no price this second, or null. Unlike a new bet, cashing out stays open in the last minutes and overtime. */
export function held_(g, pm, now) {
  if (now - g.espnAt > 30000) return 'score feed is behind';
  if (football(g.league) && g.scoreAt && now - g.scoreAt < HOLD_MS) return 'just scored';
  if (g.doubt || split(g) || pm && !agree({ ...g, pmScore: g.pmFlip ? [pm.a, pm.h] : [pm.h, pm.a] })) return 'checking the score';
  const ml = g.q && g.q.ml, ref = g.refAt > now - 60000 ? g.refP : null;
  return ref != null && ml && ml.bid != null && ml.ask != null && Math.abs((ml.bid + ml.ask) / 2 - ref) > 0.15 ? 'two feeds disagree' : null;
}

/** The lines of a ladder that can say something about this one: itself, ten points either way, and the winner for spreads. */
export function near(markets, want, flip) {
  const total = want.m === 'total', L = want.m === 'ml' ? 0 : (want.m === 'spread' && (want.p === 'away') !== flip ? -1 : 1) * Number(want.l);
  return markets.filter(m => (total ? m.kind === 'total' && Math.abs(m.line - L) <= 10.5
    : m.kind === 'ml' || (m.kind === 'spread' && Math.abs(m.line - L) <= (want.m === 'ml' ? 4.5 : 10.5))));
}

/** One line on the list -> the row for the database. g: the game being played, or null before it starts (started: it should have by now). now: when the books were read. */
export function price(want, { g, markets, home_id, state, pm, started }, books, now) {
  const flip = home_id !== want.home_id;                    // the feed's home side is our away side
  const row = { g: want.g, m: want.m, p: want.p, l: want.l, home_id: want.home_id, home: g ? (flip ? g.away : g.home) : null, away: g ? (flip ? g.home : g.away) : null };
  const no = why => ({ ...row, why });
  if (state === 'post') return no('final');
  if (!markets || !markets.length) return no('no price for this game');
  const why = g ? held_(g, pm, now) : null;
  if (why) return no(why);
  const side = { home: 'away', away: 'home' }, leg = { market: want.m, pick: flip && side[want.p] ? side[want.p] : want.p, line: want.l == null ? null : Number(want.l) };
  const rows = near(markets, want, flip).map(m => ({ kind: m.kind, line: m.line, q: books.get(m.token) && seen1(books.get(m.token), m.flip) }));
  // in play a book has to have moved lately, and since the last football score; before a game an order may rest for hours
  const oldest = !g ? (started ? now - ALIVE_MS : 0) : Math.max(now - (BREAKS.has(g.status) ? BREAK_MS : ALIVE_MS), football(g.league) && !BREAKS.has(g.status) ? g.scoreAt || 0 : 0);
  // football in play moves in jumps, one line before the next: never read between lines there
  const w = worth(rows, leg, { wide: g || started ? 0.05 : 0.08, err: !football(want.league) ? 0.01 : g || started ? null : 0.02, oldest });
  return w ? { ...row, ...w } : no('no price');
}
// one-sided books count too: a sure thing often has only buyers left
const seen1 = (b, flip) => (flip ? { bid: b.ask == null ? null : 1 - b.ask, ask: b.bid == null ? null : 1 - b.bid, at: b.at } : b);

export async function cash({ get, quiet, log, games, states, found, held, pmScores, push, rounds = Infinity }) {
  let want = [], asks = 0;
  for (let n = 0; n < rounds; n++) {
    const t = Date.now();
    let busy = asks > 0;
    try {
      const list = want.map(w => {
        const live = games.get(w.g), s = states.get(w.g), f = found.get(w.g);
        const markets = live?.markets || f?.markets, home_id = live ? live.homeTeam.id : f?.home_id;
        const started = !!live || new Date(w.start) <= t;
        if (started) busy = true;
        return { w, x: { g: live || null, markets, home_id: home_id ?? w.home_id, state: s?.state, started, pm: live?.pmId && pmScores.get(live.pmId) } };
      });
      const ids = [...new Set(list.flatMap(({ w, x }) => near(x.markets || [], w, x.home_id !== w.home_id).map(m => m.token)))], books = new Map(), at = Date.now();
      await Promise.all(Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => ids.slice(i * 150, i * 150 + 150)).map(async part => {
        const b = await quiet('cash books', get('https://clob.polymarket.com/books', { body: part.map(token_id => ({ token_id })), ms: 5000 }));
        if (Array.isArray(b)) for (const x of b) books.set(x.asset_id, top(x));
      }));
      // a book we didn't get this time is no reading at all: say nothing, and the last price runs out by itself
      const rows = list.filter(({ x }) => !x.markets?.length || x.state === 'post' || x.markets.some(m => books.has(m.token)))
        .map(({ w, x }) => ({ ...price(w, x, books, at), age: Date.now() - Math.min(at, x.g ? Math.max(x.g.espnAt, at - 30000) : at) }));
      const r = await push({ rows });
      if (r) {
        want = (r.want || []).map(w => ({ ...w, l: w.l == null ? null : Number(w.l) })); asks = r.asks || 0; held.near = r.near !== false;
        held.games = [...new Map(want.map(w => [w.g, { id: w.g, league: w.league, day: w.day, start: w.start }])).values()];
        if (r.error) log('cash row', r.error);
      }
    } catch (e) { log('cash out', e.message); }
    // nobody on the Sports tab: often enough that a cash out asked for the moment somebody opens it still makes its 45 seconds
    const near = held.near !== false, fast = busy && (asks > 0 ? ASKED_MS : near && LIVE_MS);
    await new Promise(r => setTimeout(r, fast ? nextRound(fast, t) : toMark(busy ? AWAY_LIVE_MS : !near ? AWAY_MS : want.length ? PRE_MS : NONE_MS)));
  }
}
