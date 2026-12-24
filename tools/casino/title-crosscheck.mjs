#!/usr/bin/env node
// The playoff odds in SQL (casino_title_input/_odds) against the leaderboard's own "Chance to Win" (js/playoffWinOdds.js),
// on made-up seasons, in one throwaway local Postgres. The page simulates, the database works it out exactly, so they
// have to agree to within the simulation's noise.
//   node tools/casino/title-crosscheck.mjs [seasons=25]        needs CASINO_PG_URL (tools/casino/e2e/lite-stack.mjs env.sh)
//   --file <json>   replay real seasons kept outside the repo: [{name, field: [ids], games: [...], picks: [...], army_used}]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { simulateTitleOdds, buildTitleInput } from '../../js/playoffWinOdds.js';

const url = process.env.CASINO_PG_URL;
if (!/127\.0\.0\.1|localhost/.test(url || '')) { console.error('needs CASINO_PG_URL of a local stack'); process.exit(2); }
const psql = s => execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-q', '-tA'], { encoding: 'utf8', input: s, maxBuffer: 1e8 }).trim();
const lit = v => (v == null ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const SIMS = 60000, S = 2077;
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, int = n => Math.floor(rnd() * n), any = a => a[int(a.length)];
const ct = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`; };

function made() {
  const now = Date.now(), field = [901, 902, 903, 904], games = [], picks = [], H = 36e5;
  const add = (week, tiebreaker, at, st, x = {}) => {
    const id = 900000 + games.length, g = { GameId: id, week, tiebreaker, 'Start (CT)': ct(at), Home: `Home ${id}`, Away: `Away ${id}`, line: int(30) - 14.5, Status: st, ...x };
    if (st === 'final') g.winner ??= any([g.Home, g.Away]);
    if (st === 'in_progress') Object.assign(g, { Period: 1 + int(5), Clock: `${int(15)}:${String(int(60)).padStart(2, '0')}`, HomePts: int(35), AwayPts: int(35) });
    if (st === 'scheduled' && at < now) Object.assign(g, { line_live: g.line + int(9) - 4, line_live_kind: 'market' });
    games.push(g);
    const popular = any([g.Home, g.Away]);
    for (const t of field) if (rnd() < 0.95) picks.push({ team_id: t, game_id: id, pick: rnd() < 0.75 ? popular : popular === g.Home ? g.Away : g.Home, jackpot: rnd() < 0.02 });
  };
  for (let i = 0; i < 44; i++) add(1 + (i % 14), false, now - (40 * 24 - i) * H, 'final');
  add(15, true, now - 300 * H, 'final', { Home: 'Navy', Away: 'Army', winner: any(['Army', 'Navy']) });
  const n = int(12), live = n < 11 ? int(4) : 0;                          // graded, on now, later, some not on the board
  for (let i = 0; i < 11 - int(3); i++) add(17, false, now + (i < n ? -100 + i : i < n + live ? -2 : 50 + i) * H, i < n ? 'final' : i < n + live ? any(['in_progress', 'in_progress', 'scheduled']) : 'scheduled');
  for (let i = 0; i < int(4); i++) { const k = int(3); add(17, true, now + [-90, -1, 60][k] * H, ['final', 'in_progress', 'scheduled'][k]); }
  return { name: `made ${games.length}`, field, games, picks, army_used: rnd() < 0.3 };
}
const i = process.argv.indexOf('--file'), list = i > 0 ? JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8')) : Array.from({ length: Number(process.argv[2]) || 25 }, made);
let worst = 0, bad = 0;
for (const c of list) {
  const cols = ['GameId', 'week', 'tiebreaker', 'Start (CT)', 'Home', 'Away', 'line', 'winner', 'Status', 'HomePts', 'AwayPts', 'Period', 'Clock', 'line_live', 'line_live_kind'];
  const out = psql(`begin; delete from picks; delete from playoffs where season = ${S}; delete from all_games where cfb_season = ${S};
    insert into teams (team_id, team_name) select x, 'T' || x from unnest(array[${c.field}]) x on conflict do nothing;
    insert into playoffs select ${S}, x, o, 'auto' from unnest(array[${c.field}]) with ordinality u(x, o);
    insert into playoff_autopilot values (${S}, ${!!c.army_used}) on conflict (season) do update set army_navy_used = excluded.army_navy_used;
    insert into all_games (cfb_season, picked, ${cols.map(x => `"${x}"`).join(', ')}) values ${c.games.map(g => `(${S}, ${!g.tiebreaker}, ${cols.map(k => lit(g[k])).join(', ')})`).join(',\n')}
      on conflict ("GameId") do nothing;
    insert into picks (team_id, game_id, pick, jackpot) values ${c.picks.map(p => `(${p.team_id}, ${p.game_id}, ${lit(p.pick)}, ${!!p.jackpot})`).join(',')} on conflict do nothing;
    select x::text || '|' || casino_title_odds(x)::text from (select casino_title_input(${S}) x) q; rollback;`);
  const [inp, odds] = out.split('|').map(x => JSON.parse(x));
  const o = { games: c.games.filter(g => !g.tiebreaker), tbGames: c.games.filter(g => g.tiebreaker), picks: c.picks, seeds: c.field.map((t, k) => ({ team_id: t, team_name: `T${t}`, seed: k + 1 })), armyNavyUsed: !!c.army_used, now: Date.now() };
  const js = simulateTitleOdds(buildTitleInput(o), SIMS), off = Math.max(...c.field.map(t => Math.abs(js.get(t) - (odds.p[t] || 0)))), sum = c.field.reduce((a, t) => a + odds.p[t], 0);
  worst = Math.max(worst, off);
  const won = c.expect && JSON.stringify(odds.champs) !== JSON.stringify(c.expect);
  if (off > 0.0095 || Math.abs(sum - 1) > 1e-9 || won) { bad++; console.log('DIFFERS', c.name, off, sum, won ? odds.champs : '', JSON.stringify(inp.teams), odds.p, [...js]); }
  if (i > 0) console.log(c.name.padEnd(34), 'left', inp.coins + inp.games.length, c.field.map(t => `${t}: ${(odds.p[t] * 100).toFixed(1)} (site ${(js.get(t) * 100).toFixed(1)})`).join('  '), odds.champs || '');
}
console.log(`${bad ? 'FAIL' : 'PASS'} ${list.length} seasons, worst gap ${(worst * 100).toFixed(2)} points, 4.6 sigma of the simulation is 0.95`);
process.exit(bad ? 1 : 0);
