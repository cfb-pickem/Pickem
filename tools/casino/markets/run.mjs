#!/usr/bin/env node
// The big board's reader (docs/casino.md "The big board"). Runs on the Mac as LaunchAgent com.pickem.markets;
// tools/casino/markets/install.sh puts it there. No model, no account, reads only, a small part of the public API's limits.
//   run.mjs          the service
//   run.mjs --dry    one full read, prints what it would list and what it left out, touches no database
// Hands questions, order books and results to casino_mkt_push(), which decides everything about money. If this stops,
// the board empties itself within 15 minutes, nothing new can be bet, and open tickets wait for it to come back.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { read, rankAll, top, result, settling } from './logic.mjs';

const CATALOG_MS = 15 * 60000, BOOKS_MS = 5 * 60000, RESULTS_MS = 3 * 60000, LOOP_MS = 5000, NEAR_MS = 10000, IDLE_MS = 30000;   // looking at the board, on the Sports tab, nobody around. A bet waits 45 s at most, so no slower
const LIQUID = 5000;   // dollars: thinner questions than this have prices nobody is watching
const GAMMA = process.env.MARKETS_GAMMA || 'https://gamma-api.polymarket.com', CLOB = process.env.MARKETS_CLOB || 'https://clob.polymarket.com';
const dry = process.argv.includes('--dry');
// where the casino lives (tools/casino/home.sh writes the file; server/casino_db.py is the same for Python). Read at the start: a move restarts this.
const home = (() => { try { return JSON.parse(readFileSync(`${process.env.HOME}/cfb-pickem-private/casino_home.json`, 'utf8')); } catch { return null; } })()
  || { url: 'https://vopdioszofwdkwnujtiq.supabase.co', key: 'CFB_PICKEM__SUPABASE_SERVICE_KEY' };
const DB = process.env.MARKETS_URL || home.url;
const KEY = dry ? '' : process.env.MARKETS_KEY || execFileSync('/usr/bin/security', ['find-generic-password', '-s', home.key, '-w'], { encoding: 'utf8' }).trim();

// the same marks as the sportsbook's reader (tools/casino/sportslive/logic.mjs): calls that come together cost the database less
const toMark = (step, now = Date.now()) => step - (((now - 2000) % step) + step) % step;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const said = new Map();
/** One line per kind of trouble every 5 minutes: the log stays readable through a long outage. */
function log(kind, text) {
  if (Date.now() - (said.get(kind) || 0) < 300000) return;
  said.set(kind, Date.now()); console.log(new Date().toISOString(), kind, text);
}
async function get(url, { body, headers, ms = 10000 } = {}) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms), headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
async function each(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); })); }

let board = new Map();        // id -> question on the board
let held = [];                // questions somebody has an open ticket on: [{id, cond, token}]
let work = { on: true, watching: false, near: false, asks: [], hot: [] };
const sent = new Map();       // id -> what the database was last told about it

// ---------- the database
async function push(p) {
  if (dry) return null;
  const r = await get(`${DB}/rest/v1/rpc/casino_mkt_push`, { body: { p }, headers: { apikey: KEY, authorization: `Bearer ${KEY}` }, ms: 20000 });
  if (!r) throw new Error('no such function');
  if (r.busy) throw new Error('busy');
  if (r.error) log('push', r.error);
  if (p.want === 'held') held = r.held || [];
  work = r;
  return r;
}

// ---------- the questions: every open one with real money behind it, a page at a time
async function catalog() {
  const all = [], why = new Map(), bad = [];
  let cur = null, pages = 0;
  do {
    const d = await get(`${GAMMA}/markets/keyset?closed=false&limit=100&liquidity_num_min=${LIQUID}&volume_num_min=${LIQUID}&include_tag=true${cur ? `&after_cursor=${encodeURIComponent(cur)}` : ''}`, { ms: 20000 });
    if (!Array.isArray(d?.markets)) throw new Error('no list of markets');
    for (const m of d.markets) {
      let q; try { q = read(m, Date.now()); } catch (e) { q = { skip: `unreadable: ${e.message}` }; }
      if (q.skip) { why.set(q.bad ? 'not for us' : q.skip, (why.get(q.bad ? 'not for us' : q.skip) || 0) + 1); if (q.bad) bad.push(`${q.skip} | ${m.question}`); }
      else all.push(q);
    }
    cur = d.next_cursor; pages++;
  } while (cur && pages < 300);
  if (all.length < 100) throw new Error(`only ${all.length} usable questions: the feed changed, keeping the last board`);
  // a rule that rules out one answer of a question we'd otherwise show hides that answer only; fine for a race, and it says so on the page
  board = new Map(rankAll(all).map(q => [q.id, q]));
  if (dry) return { why, bad };
  const news = [];
  for (const q of board.values()) {
    const row = { id: q.id, event: q.event, title: q.title, cat: q.cat, rank: q.rank, cond: q.cond, token: q.tokens[0], question: q.question, label: q.label, side0: q.sides[0], side1: q.sides[1], rule: q.rule, ends: q.ends, starts: q.starts, order: q.order, one: q.one };
    const s = JSON.stringify(row);
    if (sent.get(q.id) !== s) news.push([q.id, s, row]);
  }
  for (const part of chunks(news, 150)) { await push({ catalog: part.map(x => x[2]) }); for (const [id, s] of part) sent.set(id, s); }
  for (const id of sent.keys()) if (!board.has(id)) sent.delete(id);
  await push({ done: { catalog: `${board.size} questions, ${news.length} new or changed` } });
}

// ---------- the prices
async function books(list) {      // [{id, token}] -> [{id, bid, ask}] with how old each read is
  const out = [];
  await each(chunks(list, 150), 3, async part => {
    const t = Date.now(), b = await get(`${CLOB}/books`, { body: part.map(x => ({ token_id: x.token })) });
    if (!Array.isArray(b)) throw new Error('no books');
    const by = new Map(b.map(x => [String(x.asset_id), top(x)]));
    for (const x of part) out.push({ id: x.id, t, ...(by.get(x.token) || { bid: null, ask: null }) });
  });
  return out;
}
const quiet = p => p.catch(e => { log('hot', e.message); return []; });   // no books: still say hello and hear about bets
const priced = (rows, shut = new Map()) => rows.map(r => ({ id: r.id, age: Date.now() - r.t, bid: r.bid, ask: r.ask, listed: board.has(r.id), shut: shut.get(r.id) ?? null }));
const tok = id => ({ id, token: board.get(id).tokens[0] });
async function allBooks() {
  const list = [...[...board.keys()].map(tok), ...held.filter(h => !board.has(h.id))], rows = await books(list), open = rows.filter(r => r.bid != null && r.ask != null && r.ask - r.bid <= 0.04).length;
  for (const part of chunks(priced(rows), 700)) await push({ prices: part, note: `${board.size} questions, ${open} with a tight price` });
}

// ---------- somebody is betting: read those books again after the wait, and ask whether the question is still open
async function decide() {
  const asks = work.asks;
  await sleep(Math.max(...asks.map(a => a.wait)) + 50);
  const ids = [...new Set(asks.map(a => a.id))], t = Date.now();
  const [rows, state] = await Promise.all([books(asks), Promise.all(chunks(ids, 50).map(x => get(`${GAMMA}/markets/keyset?closed=any&limit=100&${x.map(i => `id=${i}`).join('&')}`)))]);
  const now = new Map(state.flatMap(d => d?.markets || []).map(m => [String(m.id), m]));
  for (const r of rows) r.t = Math.min(r.t, t);
  await push({ prices: priced(rows, new Map(ids.map(i => [i, settling(now.get(i))]))) });
}

// ---------- the results of everything somebody holds
async function results() {
  await push({ want: 'held' });
  const rows = new Map(), out = [];
  for (const part of chunks(held, 50)) {
    const d = await get(`${GAMMA}/markets/keyset?closed=any&limit=100&${part.map(x => `id=${x.id}`).join('&')}`);
    if (!Array.isArray(d?.markets)) throw new Error('no list of markets');
    for (const m of d.markets) rows.set(String(m.id), m);
  }
  // every one of them missing at once is a broken read, not news
  if (held.length > 2 && !rows.size) throw new Error('none of the held questions came back');
  await each(held, 4, async h => {
    const g = rows.get(h.id), c = g && g.closed ? await get(`${CLOB}/markets/${h.cond}`) : null, r = result(g, c, h.cond, h.token);
    out.push({ id: h.id, cond: h.cond, token: h.token, state: r.state, value: r.value ?? null, ends: g?.endDate || null });
  });
  for (const part of chunks(out, 200)) await push({ results: part });
  await push({ done: { results: `${held.length} held, ${out.filter(x => x.state === 'final').length} decided` } });
}

if (dry) {
  const t = Date.now(), { why, bad } = await catalog(), t1 = Date.now(), rows = await books([...board.keys()].map(tok));
  const ok = rows.filter(r => r.bid != null && r.ask != null && r.ask - r.bid <= 0.04 && ((r.ask >= 0.03 && r.ask <= 0.95) || (1 - r.bid >= 0.03 && 1 - r.bid <= 0.95)));
  const by = {}; for (const r of ok) { const c = board.get(r.id).cat; by[c] = (by[c] || 0) + 1; }
  console.log(`questions read in ${t1 - t} ms, books in ${Date.now() - t1} ms`);
  console.log(`${board.size} questions, ${ok.length} with a tight price, ${new Set(ok.map(r => board.get(r.id).event)).size} events`, by);
  console.log('left out:', Object.fromEntries([...why].sort((a, b) => b[1] - a[1])));
  if (process.argv.includes('--bad')) console.log(bad.join('\n'));
  if (process.argv.includes('--list')) { const seen = new Set(); for (const q of [...board.values()].sort((a, b) => b.rank - a.rank)) if (!seen.has(q.event)) { seen.add(q.event); console.log(q.cat, q.rank, q.title); } }
  process.exit(0);
}

// ---------- the loop: one thing at a time, bets first
process.on('unhandledRejection', e => { console.log('stopping:', e); process.exit(1); });   // launchd starts it again
const next = { catalog: 0, books: 0, results: 0 }, fails = { catalog: 0, books: 0, results: 0 };
async function part(name, every, fn) {
  if (Date.now() < next[name]) return;
  try { await fn(); fails[name] = 0; next[name] = Date.now() + every; }
  catch (e) { fails[name]++; next[name] = Date.now() + Math.min(every, 15000 * 2 ** Math.min(fails[name], 6)); log(name, e.message); }
}
for (;;) {
  const t = Date.now();
  let failed = false, looked = work.hot.length > 0;
  try {
    // every push answers with the bets waiting, so one call a round does both: the prices somebody is looking at, or a hello
    if (!work.asks.length) await push(work.hot.length ? { prices: priced(await quiet(books(work.hot))) } : {});
    if (work.asks.length) await decide();
    else {
      await part('results', RESULTS_MS, results);
      if (work.on) { await part('catalog', CATALOG_MS, async () => { await catalog(); next.books = 0; }); if (board.size) await part('books', BOOKS_MS, allBooks); }
      else if (held.length) await part('books', BOOKS_MS, allBooks);
    }
  } catch (e) { log('loop', e.message); failed = true; work = { ...work, asks: [] }; }   // ask again what's waiting
  if (failed) await sleep(LOOP_MS);
  else if (!work.asks?.length && (looked || !work.hot?.length))   // somebody just opened a question: its prices now
    await sleep(work.watching || work.hot?.length ? Math.max(200, toMark(LOOP_MS)) : toMark(work.near ? NEAR_MS : IDLE_MS));
}
