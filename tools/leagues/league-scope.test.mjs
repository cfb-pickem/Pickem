// tools/leagues/league-scope.test.mjs: the site's league filter (js/league.js), on the real supabase-js bundle.
//
//   node tools/leagues/league-scope.test.mjs
//
// No network: the client's fetch is a stub that records each request. Pins:
//  * OFF (as committed): scopeClient hands back the client untouched, so no request changes; no header.
//  * ON, on league B's page: every request carries x-league-id: <B> (the database answers for B: casino,
//    playoffs, progress ...); every league-scoped read also carries league_id=eq.<B>; shared tables don't; the
//    league lookup and my_leagues go out without the header.
//  * ON, no ?league= (an old link): league 1 for a league-1 member, their own league for someone who isn't.
//  * ON, signed out on a league page: sent to sign-in (every league is members-only); the sign-in page isn't.

import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { createClient } = await import(pathToFileURL(join(root, 'js/vendor/supabase.js')));

let failed = 0;
const ok = (cond, what) => { if (!cond) { failed++; console.error('FAIL: ' + what); } };

// ---- a browser, just enough of one ----
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)),
                            removeItem: k => store.delete(k) };
const classes = new Set();
globalThis.document = {
  documentElement: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) }, dataset: {} },
  head: { appendChild() {} }, createElement: () => ({}),
};
let redirected = null;
const setPage = url => { redirected = null; globalThis.location = Object.assign(new URL(url), { replace: u => { redirected = u; } }); };
const tick = () => new Promise(r => setTimeout(r, 20));

// ---- a server: records every request ----
let seen = [];
const BOTH = [{ league_id: 2, slug: 'bravo', name: 'League B', role: 'member', team_id: 30, team_name: 'Hawks' },
              { league_id: 1, slug: 'main', name: "CFB Pick'em", role: 'member', team_id: 10, team_name: 'Caller' }];
let myRows = BOTH;
async function fakeFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const body = init.body ? JSON.parse(init.body) : null;
  seen.push({ path: url.pathname.replace(/^\/rest\/v1\//, ''), q: url.searchParams, body,
              league: new Headers(init.headers).get('x-league-id') });
  const accept = new Headers(init.headers).get('Accept') || '';
  let rows = [];
  if (url.pathname.endsWith('/leagues') && url.searchParams.get('slug') === 'eq.bravo')
    rows = [{ id: 2, slug: 'bravo', name: 'League B', settings: { features: { picky_player: true } } }];
  if (url.pathname.endsWith('/rpc/my_leagues'))
    rows = myRows;
  const one = accept.includes('vnd.pgrst.object');
  return new Response(JSON.stringify(one ? (rows[0] ?? null) : rows),
                      { status: 200, headers: { 'Content-Type': 'application/json' } });
}
const client = (L = null) => createClient('https://example.test', 'anon-key', {
  global: { fetch: L ? L.leagueFetch(fakeFetch) : fakeFetch }, auth: { persistSession: false, autoRefreshToken: false },
});

// js/league.js as committed, and the same file switched on (a fresh module each, so no state carries over)
const src = readFileSync(join(root, 'js/league.js'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'league-scope-'));
let n = 0;
async function leagueModule(on) {
  const text = on ? src.replace('export const LEAGUES_ON = false;', 'export const LEAGUES_ON = true;') : src;
  ok(!on || text !== src, 'LEAGUES_ON switch line found');
  const f = join(dir, `league${n++}.mjs`);
  writeFileSync(f, text);
  return import(pathToFileURL(f));
}
const last = path => seen.filter(r => r.path === path).at(-1);

// ---- OFF: nothing changes ----
{
  setPage('https://example.test/Pickem/index.html?league=bravo');
  const L = await leagueModule(false);
  const c = client();
  ok(L.scopeClient(c) === c, 'off: same client back');
  seen = [];
  await c.from('teams').select('team_id').eq('user_id', 'u1');
  await c.rpc('pick_progress', { p_season: 2026, p_week: 3 });
  const t = last('teams');
  ok(t && !t.q.has('league_id') && t.q.get('user_id') === 'eq.u1' && t.league === null, 'off: teams query untouched, no header');
  ok(last('rpc/pick_progress'), 'off: pick_progress is still pick_progress');
  ok(!seen.some(r => r.path === 'leagues' || r.path === 'rpc/my_leagues'), 'off: no extra requests');
  ok((await L.currentLeague()).id === 1, 'off: league 1');
  const c2 = createClient('https://example.test', 'anon-key', { global: { fetch: L.leagueFetch(fakeFetch) },
                                                                auth: { persistSession: false, autoRefreshToken: false } });
  seen = [];
  await c2.from('picks').select('id');
  ok(last('picks').league === null, 'off: leagueFetch adds nothing');
  await tick();
  ok(redirected === null, 'off: no members-only redirect');
}

// ---- ON, league B's page ----
{
  myRows = BOTH;
  setPage('https://example.test/Pickem/index.html?league=bravo');
  const L = await leagueModule(true);
  const c = L.scopeClient(client(L));
  seen = [];
  const lg = await L.currentLeague();
  ok(lg.id === 2 && lg.slug === 'bravo', 'on: ?league=bravo resolves to league 2');
  ok(lg.features.picky_player === true && lg.features.slots === false, 'on: features from settings, rest off');
  ok(classes.has('lg-other') && classes.has('lg-no-slots') && !classes.has('lg-no-picky-player'), 'on: html classes');
  ok(localStorage.getItem('pickem.league') === 'bravo', 'on: remembered for the next page');
  ok(last('leagues') && last('leagues').league === null, 'on: the league lookup itself carries no header');

  await c.from('picks').select('team_id, pick').in('game_id', [1, 2]).order('id');
  ok(last('picks')?.q.get('league_id') === 'eq.2' && last('picks').league === '2', 'on: picks read filtered to league 2, header 2');
  await c.from('all_games').select('GameId').eq('week', 3);
  ok(!last('all_games')?.q.has('league_id') && last('all_games').league === '2', 'on: the shared slate is not filtered (header still sent)');
  await c.from('playoffs').update({ seed: 1 }).eq('team_id', 30);
  ok(last('playoffs')?.q.get('league_id') === 'eq.2', 'on: updates filtered too');

  await c.from('teams').select('team_id, team_name').eq('user_id', 'u1').order('team_name');
  const t = last('teams');
  ok(t.q.get('league_id') === 'eq.2' && t.q.get('user_id') === 'eq.u1', `on: my team in B is teams.user_id in B (${t.q.toString()})`);

  await c.rpc('submission_status', { p_season: 2026, p_week: 3 });
  ok(last('rpc/submission_status')?.league === '2', 'on: RPCs keep their names and carry the league header');
  await c.rpc('casino_status');
  ok(last('rpc/casino_status')?.league === '2', 'on: the casino is asked for league B');
  seen = [];
  await L.myLeagues();
  ok(!seen.length || seen.every(r => r.league === null), 'on: my_leagues carries no header');
}

// ---- ON, an old link (no ?league=, nothing remembered): league 1, as before ----
{
  store.clear();
  setPage('https://example.test/Pickem/picks.html');
  const L = await leagueModule(true);
  const c = L.scopeClient(client(L));
  seen = [];
  ok((await L.currentLeague()).id === 1, 'on: no ?league= is league 1');
  ok(!seen.some(r => r.path === 'leagues'), 'on: league 1 needs no lookup');
  await c.from('teams').select('team_id').eq('user_id', 'u1');
  const t = last('teams');
  ok(t.q.get('league_id') === 'eq.1' && t.q.get('user_id') === 'eq.u1' && t.league === '1', 'on: league 1 teams by user_id, filtered to 1');
  await c.rpc('pick_progress', { p_season: 2026, p_week: 3 });
  ok(last('rpc/pick_progress')?.league === '1', 'on: league 1 keeps pick_progress, header 1');
}

// ---- ON, no ?league=, someone who isn't in league 1: their own league ----
{
  store.clear();
  myRows = [BOTH[0]];
  setPage('https://example.test/Pickem/index.html');
  const L = await leagueModule(true);
  L.scopeClient(client(L));
  ok((await L.currentLeague()).id === 2, 'on: not in league 1 -> lands in their own league');
  myRows = BOTH;
}

// ---- ON, signed out: league pages go to sign-in; the sign-in and league pages don't ----
{
  store.clear();
  setPage('https://example.test/Pickem/stats.html?league=bravo');
  const L = await leagueModule(true);
  L.scopeClient(client(L));
  await tick();
  ok(redirected === './signin.html?members=1&next=' + encodeURIComponent('stats.html?league=bravo'),
     `on: signed out on a league page -> sign in (${redirected})`);
  for (const page of ['signin.html', 'league.html?code=abc', 'reset.html']) {
    setPage('https://example.test/Pickem/' + page);
    const L2 = await leagueModule(true);
    L2.scopeClient(client(L2));
    await tick();
    ok(redirected === null, `on: ${page} stays open signed out`);
  }
}

// ---- ON, a private league this visitor can't read: league 1 plus a note, never B's data ----
{
  store.clear();
  setPage('https://example.test/Pickem/index.html?league=secret-league');
  const L = await leagueModule(true);
  L.scopeClient(client(L));
  const lg = await L.currentLeague();
  ok(lg.id === 1 && lg.missing === 'secret-league', 'on: unreadable league falls back to league 1 with a note');
}

console.log(failed ? `${failed} FAILED` : 'ALL GREEN');
process.exit(failed ? 1 : 0);
