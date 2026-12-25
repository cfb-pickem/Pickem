#!/usr/bin/env node
// In-game prices and fast scores for the Sportsbook (docs/casino.md "The Sportsbook"). Runs on the Mac as LaunchAgent
// com.pickem.sports-live; tools/casino/sportslive/install.sh puts it there. No model, no account, reads only.
//   run.mjs             the service
//   run.mjs --dry [n]   n rounds, prints what it would send, touches no database
// SPORTS_LIVE_SHADOW=1: keep reading and sending prices while in-game betting is switched off (to look before switching on).
// Reads ESPN's scoreboard and Polymarket's public order books every few seconds while a game is on, and hands them to
// casino_sports_live_push(). It decides nothing about money. If it stops, in-game betting is off within 15 seconds.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { sameTeam, matchEvent, marketsOf, top, seen, mainLine, alive, pause, fair, take, nextRound, mark } from './logic.mjs';
import { pregame } from './pregame.mjs';
import { cash } from './cash.mjs';

const FAST = ['cfb', 'nfl', 'nba'], FAST_MAX = 10, FAST_MS = 15000;     // leagues and games read from ESPN's quicker feed, and how long that read counts
const ROUND_MS = 2500, PUSH_MS = 5000, AWAY_PUSH_MS = 30000, FIND_MS = 120000, IDLE_MS = 60000, BEAT_MS = 60000;
const LEAGUES = {
  cfb: { path: 'football/college-football', params: '&groups=80', core: 'football/leagues/college-football', tag: 'cfb', college: true },
  nfl: { path: 'football/nfl', params: '', core: 'football/leagues/nfl', tag: 'nfl' },
  nba: { path: 'basketball/nba', params: '', core: 'basketball/leagues/nba', tag: 'nba' },
  cbb: { path: 'basketball/mens-college-basketball', params: '&groups=50', core: 'basketball/leagues/mens-college-basketball', tag: 'ncaa-basketball', college: true },
};
const ON = new Set(['STATUS_IN_PROGRESS', 'STATUS_HALFTIME', 'STATUS_END_PERIOD', 'STATUS_END_OF_PERIOD']);
const dry = process.argv.includes('--dry'), rounds = dry ? Number(process.argv[process.argv.indexOf('--dry') + 1]) || 5 : Infinity;
// where the casino lives (tools/casino/home.sh writes the file; server/casino_db.py is the same for Python). Read at the start: a move restarts this.
const home = (() => { try { return JSON.parse(readFileSync(`${process.env.HOME}/cfb-pickem-private/casino_home.json`, 'utf8')); } catch { return null; } })()
  || { url: 'https://vopdioszofwdkwnujtiq.supabase.co', key: 'CFB_PICKEM__SUPABASE_SERVICE_KEY' };
const DB = process.env.SPORTS_LIVE_URL || home.url;
const KEY = dry ? '' : process.env.SPORTS_LIVE_KEY
  || execFileSync('/usr/bin/security', ['find-generic-password', '-s', home.key, '-w'], { encoding: 'utf8' }).trim();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const said = new Map();
/** One line per kind of trouble every 5 minutes: the log stays readable through a long outage. */
function log(kind, text) {
  if (Date.now() - (said.get(kind) || 0) < 300000) return;
  said.set(kind, Date.now()); console.log(new Date().toISOString(), kind, text);
}
async function get(url, { body, headers, ms = 4000 } = {}) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } });
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}
const quiet = (kind, p) => p.catch(e => { log(kind, e.message); return null; });

const games = new Map();      // ESPN id -> what we know of a game being played
const states = new Map();     // ESPN id -> {state: pre|in|post, at}, every game on a board we read
const next = {};              // league -> when its next game starts
let on = new Set(Object.keys(LEAGUES)), lastFind = 0, lastPush = 0, turn = 0, told = '';

// ---------- ESPN: scores and clocks
const etDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replaceAll('-', '');
async function board(key) {
  const L = LEAGUES[key], t = Date.now(), days = [...new Set([etDay(t - 8 * 36e5), etDay(t)])];   // a late game stays on yesterday's board
  for (const day of days) {
    if (days.length > 1 && day === days[0] && ![...games.values()].some(g => g.league === key && g.day === day) && turn % 20) continue;
    const b = await quiet(`espn ${key}`, get(`https://site.api.espn.com/apis/site/v2/sports/${L.path}/scoreboard?limit=400${L.params}&dates=${day}`));
    if (!Array.isArray(b?.events)) continue;
    const starts = b.events.filter(e => e.status?.type?.state === 'pre').map(e => +new Date(e.date)).filter(x => x > t - 36e5);
    if (day === days.at(-1)) next[key] = starts.length ? Math.min(...starts) : null;
    for (const e of b.events) {
      const c = e.competitions?.[0], side = s => c?.competitors?.find(x => x.homeAway === s), h = side('home'), a = side('away');
      states.set(e.id, { state: e.status?.type?.state, at: t });
      if (e.status?.type?.state !== 'in' || !h || !a) { games.delete(e.id); continue; }
      const g = games.get(e.id) || { id: e.id, league: key, day, start: e.date, homeTeam: h.team, awayTeam: a.team, last: {}, q: {} };
      const home = Number(h.score), away = Number(a.score);
      if (!Number.isInteger(home) || !Number.isInteger(away)) continue;
      const quick = g.fastAt > t - FAST_MS;            // the quicker feed has this one: the board only has to agree
      g.board = quick ? [home, away] : null;
      if (!quick) take(g, { home, away, period: e.status.period, clock: e.status.displayClock, status: e.status.type.name, detail: e.status.type.shortDetail }, t);
      games.set(e.id, g);
    }
  }
}

// The same scores and clock straight from ESPN's game feed, 4 to 15 seconds before the scoreboard has them (measured 2026-12-24).
// Three small reads a game, so only a few games. When it fails, the scoreboard takes over by itself.
async function fast() {
  const list = FAST.flatMap(k => [...games.values()].filter(g => g.league === k)).slice(0, FAST_MAX);
  await Promise.all(list.map(async g => {
    const t = Date.now(), at = `https://sports.core.api.espn.com/v2/sports/${LEAGUES[g.league].core}/events/${g.id}/competitions/${g.id}`;
    const r = await quiet('espn game', Promise.all([`status`, `competitors/${g.homeTeam.id}/score`, `competitors/${g.awayTeam.id}/score`].map(x => get(`${at}/${x}?_=${t}`, { ms: 2500 }))));
    if (!r || r[0].type?.state !== 'in') return;                                                 // over: the board and the minute tick say so
    const [s, home, away] = [r[0], Number(r[1].value), Number(r[2].value)];
    if (!Number.isInteger(home) || !Number.isInteger(away) || !s.type.shortDetail) return;
    g.fastAt = t; take(g, { home, away, period: s.period, clock: s.displayClock, status: s.type.name, detail: s.type.shortDetail }, t);
  }));
}

// ---------- the market: which event and order books belong to each game
async function find() {
  lastFind = Date.now();
  const need = [...new Set([...games.values()].map(g => g.league))];
  await Promise.all(need.map(async key => {
    const L = LEAGUES[key], evs = [], from = new Date(Date.now() - 12 * 36e5).toISOString();
    for (let off = 0; off < 300; off += 100) {
      const e = await quiet(`market list ${key}`, get(`https://gamma-api.polymarket.com/events?tag_slug=${L.tag}&closed=false&limit=100&offset=${off}&end_date_min=${from}&order=endDate&ascending=true`, { ms: 10000 }));
      if (!Array.isArray(e)) return;       // keep what we had
      evs.push(...e);
      if (e.length < 100 || new Date(e.at(-1).endDate) > Date.now() + 36e5) break;
    }
    for (const g of games.values()) {
      if (g.league !== key) continue;
      const game = { league: key, start: g.start, home: g.homeTeam, away: g.awayTeam }, ev = matchEvent(game, evs, L.college);
      if (!ev) { g.markets = null; log(`no market ${g.id}`, `${g.league} ${g.awayTeam.displayName} at ${g.homeTeam.displayName}`); continue; }
      g.markets = marketsOf(ev, game, L.college); g.pmId = String(ev.gameId);
      g.pmFlip = sameTeam(ev.teams.find(x => x.ordering === 'home'), game.away, L.college);   // their score reads away-home, by their own idea of home
      g.wide = true;                        // look at the whole ladder once
    }
  }));
}
// The books worth asking for: the moneyline, and the lines around the main one (the whole ladder when we don't know it).
function wanted(g) {
  if (!g.markets) return [];
  const out = g.markets.filter(m => m.kind === 'ml');
  for (const kind of ['spread', 'total']) {
    const rows = g.markets.filter(m => m.kind === kind).sort((a, b) => a.line - b.line), i = rows.findIndex(r => r.line === g.last[kind]);
    out.push(...(g.wide || i < 0 ? rows : rows.slice(Math.max(0, i - 2), i + 3)));
  }
  return out;
}
async function books() {
  const ask = [...games.values()].flatMap(g => wanted(g).map(m => m.token)), got = new Map();
  await Promise.all(Array.from({ length: Math.ceil(ask.length / 150) }, (_, i) => ask.slice(i * 150, i * 150 + 150)).map(async ids => {
    const b = await quiet('market books', get('https://clob.polymarket.com/books', { body: ids.map(token_id => ({ token_id })) }));
    if (Array.isArray(b)) for (const x of b) got.set(x.asset_id, top(x));
  }));
  for (const g of games.values()) {
    const ask = wanted(g); g.wide = false; g.q = {};
    if (!ask.length || !got.size) continue;
    const q = m => { const b = got.get(m.token); return b ? seen(b, m.flip) : null; };
    const ml = ask.find(m => m.kind === 'ml');
    g.q.ml = ml ? q(ml) : null;
    for (const kind of ['spread', 'total']) {
      const best = mainLine(ask.filter(m => m.kind === kind).map(m => ({ line: m.line, q: q(m) })), g.last[kind]);
      g.last[kind] = best?.line; g.q[kind] = best && best.off <= 0.25 ? best : null;   // too lopsided: walk on toward the even line, show nothing meanwhile
    }
  }
}

// ---------- the market's own scores, pushed to us: a second opinion on which game this is and what the score is
const pmScores = new Map();
let sock = null;
function scores() {
  if (sock || !games.size) return;
  sock = new WebSocket('wss://sports-api.polymarket.com/ws');
  sock.onmessage = e => {
    if (e.data === 'ping') { sock?.send('pong'); return; }
    try { const d = JSON.parse(e.data), m = /^(\d+)-(\d+)$/.exec(d.score || ''); if (m) pmScores.set(String(d.gameId), { a: Number(m[1]), h: Number(m[2]), at: Date.now() }); } catch { /* not a score */ }
  };
  sock.onclose = () => { sock = null; }; sock.onerror = () => { sock = null; };
}

// ---------- a third opinion: the DraftKings live moneyline ESPN shows, a few games a round
async function refs() {
  const list = [...games.values()].filter(g => g.markets).sort((a, b) => (a.refAsk || 0) - (b.refAsk || 0)).slice(0, 3);
  await Promise.all(list.map(async g => {
    if (Date.now() - (g.refAsk || 0) < 12000) return;
    g.refAsk = Date.now();
    const b = await quiet('espn live odds', get(`https://sports.core.api.espn.com/v2/sports/${LEAGUES[g.league].core}/events/${g.id}/competitions/${g.id}/odds?limit=50&_=${Date.now()}`));
    const o = b?.items?.find(x => x.provider?.id === '200'), px = s => o?.[s]?.current?.moneyLine?.american, f = fair(px('homeTeamOdds'), px('awayTeamOdds'));
    if (f != null) { g.refP = f; g.refAt = g.refAsk; }
  }));
}

// ---------- to the database
const r4 = x => Math.round(x * 1e4) / 1e4;
function payload(now) {
  for (const g of games.values()) if (g.espnAt < now - 600000) games.delete(g.id);        // gone from the board without a word
  return [...games.values()].filter(g => g.espnAt > now - 60000).map(g => {
    const s = g.pmId && pmScores.get(g.pmId), ml = alive(g.q.ml, g.scoreAt, now), sp = alive(g.q.spread?.q, g.scoreAt, now), tot = alive(g.q.total?.q, g.scoreAt, now);
    const why = !ON.has(g.status) ? 'play is stopped' : !g.markets ? 'no price for this game' : pause({ ...g, ml, prices: [ml, sp, tot].filter(Boolean).length,
      pmScore: s ? (g.pmFlip ? [s.a, s.h] : [s.h, s.a]) : null, ref: g.refAt > now - 60000 ? g.refP : null }, now);
    return { id: g.id, age: now - Math.min(g.espnAt, g.booksAt || g.espnAt), home_id: g.homeTeam.id, away_id: g.awayTeam.id, home: g.home, away: g.away, detail: g.detail,
      paused: why, ml: ml && [r4(ml.bid), r4(ml.ask)], spread: sp && [g.q.spread.line, r4(sp.bid), r4(sp.ask)], total: tot && [g.q.total.line, r4(tot.bid), r4(tot.ask)] };
  });
}
const news = list => JSON.stringify(list.map(g => [g.id, g.home, g.away, g.paused]));
async function push(list) {
  lastPush = Date.now(); told = news(list);
  const note = `${list.length} live, ${list.filter(g => !g.paused).length} priced`;
  if (dry) {
    for (const g of list) { const x = games.get(g.id); console.log(`${x.awayTeam.abbreviation} ${x.away} at ${x.homeTeam.abbreviation} ${x.home} ${g.detail} | ${g.paused || 'open'} | ml ${g.ml} | sp ${g.spread} | tot ${g.total} | dk ${x.refP?.toFixed(3)} | age ${g.age}`); }
    console.log(note, '\n'); return;
  }
  const r = await quiet('push', get(`${DB}/rest/v1/rpc/casino_sports_live_push`, { body: { p: { note, games: list } }, headers: { apikey: KEY, authorization: `Bearer ${KEY}` }, ms: 6000 }));
  if (!r) return;
  if (r.error) log('push game', r.error);
  on = new Set(r.on || process.env.SPORTS_LIVE_SHADOW ? r.leagues || [] : []);
}

// ---------- the loop
process.on('unhandledRejection', e => { console.log('stopping:', e); process.exit(1); });   // launchd starts it again
const rpc = (kind, fn, p) => quiet(kind, get(`${DB}/rest/v1/rpc/${fn}`, { body: { p }, headers: { apikey: KEY, authorization: `Bearer ${KEY}` }, ms: 8000 }));
const found = new Map(), held = { games: [] };   // markets of games not started yet; games with open tickets on them, and whether anybody is on the Sports tab (cash.mjs)
if (!dry) {
  pregame({ get, quiet, log, leagues: LEAGUES, found, extra: () => held.games, near: () => held.near !== false, push: p => rpc('refs push', 'casino_sports_refs_push', p) });   // pregame prices against the market, on its own clock
  cash({ get, quiet, log, games, states, found, held, pmScores, push: p => rpc('cash push', 'casino_cash_push', p) });                      // what open tickets are worth, on its own clock too
}
for (let n = 0; n < rounds; n++, turn++) {
  const t = Date.now(), playing = [...games.values()], soon = Object.values(next).some(x => x && x < t + 90000);
  const keys = Object.keys(LEAGUES).filter(k => playing.some(g => g.league === k) || turn % 20 === 0 || (next[k] && next[k] < t + 90000));
  const busy = playing.length > 0;
  if (busy) { for (const g of playing) if (g.markets === undefined) lastFind = 0; if (t - lastFind > FIND_MS && playing.length) await find(); scores(); }
  const t1 = Date.now();
  await Promise.all([...keys.map(board), busy ? fast() : null, busy && on.size ? books() : null, busy && on.size ? refs() : null]);
  for (const g of games.values()) g.booksAt = g.markets && on.has(g.league) ? t1 : null;
  // Somebody on the Sports tab: every 5 seconds, a score or a pause at once. Nobody: every 30, with the hello, so the first look at the tab waits up to that long for live prices.
  const now = Date.now(), list = payload(now), step = held.near === false ? AWAY_PUSH_MS : PUSH_MS;
  if (!games.size ? now - lastPush > BEAT_MS : mark(step, now) !== mark(step, lastPush) || (step === PUSH_MS && news(list) !== told)) await push(list);
  if (!games.size && sock) { sock.close(); sock = null; pmScores.clear(); }
  // nothing on: look again in a minute, or a minute and a half before the next start
  if (!games.size && !soon) turn = turn - (turn % 20) + 19;
  await sleep(nextRound(games.size || soon ? ROUND_MS : IDLE_MS, t));   // with the cash out loop: two calls together cost the database about one
}
process.exit(0);
