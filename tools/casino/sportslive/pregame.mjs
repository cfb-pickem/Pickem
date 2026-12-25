// tools/casino/sportslive/pregame.mjs: checks the Sportsbook's pregame prices against the market (docs/casino.md, "Fair prices").
// Runs inside run.mjs, on its own loop. The database says which games and lines are on the board; this answers with the
// market's own chance for exactly those (casino_sports_refs_push). Whether a price may be offered is the database's call.
// If it stops, nothing pregame is offered after 3 minutes (75 seconds close to a start); the watchdog restarts it.
import { matchEvent, marketsOf, top, seen, chanceAt, toMark } from './logic.mjs';

const NEAR_MS = 20000, FAR_MS = 60000, FIND_MS = 600000, SOON = 6 * 36e5;
const tick = ms => new Promise(r => setTimeout(r, ms));
const espnDay = d => String(d).replaceAll('-', '');

/** What the market says about one game on the board: {id, home_id, age, ml, spread: [line, chance], total: [line, chance]}. */
export function reading(game, books, age) {
  const q = m => { const b = books.get(m.token); return b ? seen(b, m.flip) : null; };
  const rows = kind => (game.markets || []).filter(m => m.kind === kind).map(m => ({ line: m.line, q: q(m) }));
  const at = (kind, line) => { const p = line == null ? null : chanceAt(rows(kind), kind, Number(line)); return p == null ? null : [Number(line), p]; };
  return { id: game.id, home_id: game.home_id, age, ml: chanceAt(rows('ml'), 'ml', null), spread: at('spread', game.spread), total: at('total', game.total) };
}

// found: ESPN id -> {home_id, markets}, shared with the cash out reads; extra(): more games to find, those with open tickets on them.
// near(): somebody is on the Sports tab. Nobody: once a minute keeps every price good (they run out after 75 seconds close to a start).
export async function pregame({ get, quiet, log, push, leagues, found = new Map(), extra = () => [], near: here = () => true, rounds = Infinity }) {
  const teams = new Map();                        // ESPN id -> {start, home, away}
  let want = [], lastFind = 0, lastFar = 0, fails = 0;
  for (let n = 0; n < rounds; n++) {
    const t = Date.now();
    try {
      const all = [...want, ...extra().filter(x => !want.some(g => g.id === x.id))], fresh = all.filter(g => !found.has(g.id));
      if (all.length && (t - lastFind > FIND_MS || (fresh.length && t - lastFind > 60000))) {
        lastFind = t;
        const days = [...new Map(all.map(g => [`${g.league} ${g.day}`, g])).values()];
        for (let i = 0; i < days.length; i += 5) await Promise.all(days.slice(i, i + 5).map(async d => {
          const L = leagues[d.league], b = L && await quiet(`espn teams ${d.league}`, get(`https://site.api.espn.com/apis/site/v2/sports/${L.path}/scoreboard?limit=400${L.params}&dates=${espnDay(d.day)}`, { ms: 10000 }));
          for (const e of b?.events || []) {
            const s = w => e.competitions?.[0]?.competitors?.find(x => x.homeAway === w)?.team;
            if (s('home') && s('away')) teams.set(e.id, { start: e.date, home: s('home'), away: s('away') });
          }
        }));
        await Promise.all([...new Set(all.map(g => g.league))].map(async key => {
          const L = leagues[key], evs = []; if (!L) return;
          for (let off = 0; off < 1000; off += 100) {
            const e = await quiet(`market list ${key}`, get(`https://gamma-api.polymarket.com/events?tag_slug=${L.tag}&closed=false&limit=100&offset=${off}&end_date_min=${new Date(t - 432e5).toISOString()}&order=endDate&ascending=true`, { ms: 10000 }));
            if (!Array.isArray(e)) return;        // keep what we had
            evs.push(...e.filter(x => x.gameId));
            if (e.length < 100) break;
          }
          for (const g of all) {
            const w = g.league === key && teams.get(g.id); if (!w) continue;
            const game = { league: key, start: w.start, home: w.home, away: w.away }, ev = matchEvent(game, evs, L.college);
            found.set(g.id, { home_id: w.home.id, markets: ev ? marketsOf(ev, game, L.college) : [] });
          }
        }));
      }
      const far = t - lastFar >= FAR_MS - 5000;
      if (far && want.length) lastFar = t;
      const list = want.filter(g => found.get(g.id)?.markets.length && (far || new Date(g.start) - t < SOON)).map(g => ({ ...g, ...found.get(g.id) }));
      // the moneyline, and the lines next to ours
      const near = g => g.markets.filter(m => m.kind === 'ml' || (g[m.kind] != null && Math.abs(m.line - g[m.kind]) <= 2));
      const ids = list.flatMap(g => near(g).map(m => m.token)), books = new Map(), at = Date.now();
      await Promise.all(Array.from({ length: Math.ceil(ids.length / 300) }, (_, i) => ids.slice(i * 300, i * 300 + 300)).map(async part => {
        const b = await quiet('pregame books', get('https://clob.polymarket.com/books', { body: part.map(token_id => ({ token_id })), ms: 8000 }));
        if (Array.isArray(b)) for (const x of b) books.set(x.asset_id, top(x));
      }));
      const games = list.map(g => reading(g, books, Date.now() - at)).filter(r => r.ml != null || r.spread || r.total);
      if (far || games.length || !want.length) {
        const r = await push({ games });
        fails = r ? 0 : fails + 1;
        if (r?.want) want = r.want;
        if (r?.bad) log('pregame push', `${r.bad} games refused`);
      }
    } catch (e) { log('pregame check', e.message); }
    await tick(!lastFind ? NEAR_MS : toMark(here() && want.some(g => new Date(g.start) - t < SOON) ? NEAR_MS : FAR_MS));
  }
}
