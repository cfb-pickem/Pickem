// The picks page and the playoff board around Texas-Wake Forest's kickoff, in a real browser with a pretend clock, a
// pretend member and pretend picks. Reads the public schedule from the live site; nothing is ever sent to it.
//   node tools/real-kick/page.mjs http://localhost:8899 /tmp/shots [path to a playwright install]
import { createRequire } from 'node:module';
const [base, shots, pw = '/opt/homebrew/lib/node_modules/playwright'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const WF = 401874321, BYU = 401874342, START = Date.parse('2027-01-02T15:00:00-06:00');
const UID = '00000000-0000-0000-0000-00000000000a';
const feed = { status: 'scheduled', open: true }, saves = [];
let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what); };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(START / 1000) + 86400 * 5;
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@example.com' };
const session = { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', exp })}.x`, refresh_token: 'x', token_type: 'bearer', expires_in: 432000, expires_at: exp, user };

const browser = await chromium.launch();
async function open(path, at) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: at });
  await page.addInitScript(s => localStorage.setItem('sb-vopdioszofwdkwnujtiq-auth-token', s), JSON.stringify(session));
  let seeds = [];
  await page.routeWebSocket(/supabase\.co/, () => {});
  await page.route(/supabase\.co/, async route => {
    const q = route.request(), u = new URL(q.url()), json = b => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(b) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (u.pathname.includes('/auth/')) return json(user);
    if (u.pathname.endsWith('/rpc/picks_open_for_game')) return feed.open === 'down' ? route.abort() : json(q.postDataJSON().p_game_id === WF && feed.open);
    if (u.pathname.endsWith('/picks')) {
      if (q.method() === 'POST') { saves.push(...[].concat(q.postDataJSON())); return json([]); }
      if (q.method() !== 'GET') return json([]);
      const rows = [];
      for (const t of seeds) for (const g of [WF, BYU]) if (t === seeds[0] || g === BYU || feed.status !== 'scheduled')
        rows.push({ id: t * 10 + (g === WF ? 1 : 0), team_id: t, game_id: g, week: 18, pick: g === WF ? 'Texas' : 'Georgia', by_slots: false, jackpot: false, slots_resolved_at: null });
      const only = /eq\.(\d+)/.exec(u.searchParams.get('team_id') || '');
      return json(rows.filter(r => !only || r.team_id === +only[1]));
    }
    if (q.method() !== 'GET') return json(null);
    const headers = { ...q.headers() }; headers.authorization = 'Bearer ' + headers.apikey;
    if (!seeds.length) seeds = (await (await fetch(`${u.origin}/rest/v1/playoffs?select=team_id,seed&season=eq.2026&order=seed`, { headers: { apikey: headers.apikey } })).json()).map(r => r.team_id);
    const one = (headers.accept || '').includes('vnd.pgrst.object');
    if (u.pathname.endsWith('/teams') && u.searchParams.get('user_id')) return json([{ team_id: seeds[0], team_name: 'Pretend Member' }]);
    const res = await fetch(u, { headers }); let body = await res.json();
    if (u.pathname.endsWith('/all_games')) for (const g of [].concat(body)) {
      if (g?.GameId === WF && 'Status' in g) Object.assign(g, { Status: feed.status, status_name: feed.status === 'scheduled' ? 'STATUS_SCHEDULED' : 'STATUS_IN_PROGRESS', Period: feed.status === 'scheduled' ? 0 : 1, Clock: feed.status === 'scheduled' ? '0:00' : '14:52' });
    }
    return route.fulfill({ status: res.status, contentType: one ? 'application/vnd.pgrst.object+json' : 'application/json', headers: { 'access-control-allow-origin': '*', 'content-range': res.headers.get('content-range') || '' }, body: JSON.stringify(body) });
  });
  await page.goto(base + path);
  return { page, errors, ctx };
}
const settle = async (page, ms) => { await page.clock.runFor(ms); await page.waitForTimeout(1200); };

// 1. the picks page, open from before the scheduled start until after the real kickoff
{
  const { page, errors, ctx } = await open('/picks.html', START - 3 * 60_000);
  const card = page.locator(`[data-game-id="${WF}"]`);
  await card.waitFor({ timeout: 30000 });
  const enabled = () => card.locator('input[type=radio]:not([disabled])').count();
  check(await enabled() > 0, 'picks page: open 3 minutes before the scheduled start');
  await settle(page, 4 * 60_000); await settle(page, 11_000);
  check(await enabled() > 0, 'picks page: still open a minute past it, game not started');
  console.log('     "' + (await page.locator('#pick-clock').textContent()).trim() + '"');
  await card.locator('label', { has: page.locator('input[value="Wake Forest"]') }).click();
  await settle(page, 5000);
  if (!saves.length) { await page.locator('button:has-text("Save")').first().click({ timeout: 3000 }).catch(() => {}); await settle(page, 3000); }
  check(saves.some(r => r.game_id === WF && r.pick === 'Wake Forest'), 'picks page: a changed pick is sent after the scheduled start');
  await page.screenshot({ path: `${shots}/picks-held.png` });
  feed.open = false; feed.status = 'in_progress'; await settle(page, 11_000);
  check(await enabled() === 0, 'picks page: locked within 10 seconds of the database closing it');
  await page.screenshot({ path: `${shots}/picks-locked.png` });
  check(!errors.length, 'picks page: no errors ' + errors.join(' | '));
  await ctx.close();
}
// 2. opened fresh after the scheduled start: waiting, and with no answer from the database
for (const [answer, want] of [[true, true], ['down', false]]) {
  feed.status = 'scheduled'; feed.open = answer;
  const { page, ctx } = await open('/picks.html', START + 5 * 60_000);
  const card = page.locator(`[data-game-id="${WF}"]`); await card.waitFor({ timeout: 30000 }); await settle(page, 2000);
  check((await card.locator('input[type=radio]:not([disabled])').count() > 0) === want, `picks page opened 5 minutes late: ${want ? 'open' : 'locked'} (database ${answer === 'down' ? 'not answering' : 'says open'})`);
  await ctx.close();
}
// 3. the playoff board: nobody's pick before the real kickoff, everybody's after
{
  feed.status = 'scheduled'; feed.open = true;
  const { page, errors, ctx } = await open('/index.html', START + 5 * 60_000);
  const cells = page.locator(`td[data-game="${WF}"]`); await cells.first().waitFor({ timeout: 30000 }); await settle(page, 3000);
  const shown = async g => page.locator(`td[data-game="${g}"]`).evaluateAll(t => t.filter(x => x.querySelector('img') || !/^—?$/.test(x.textContent.trim())).length);
  check(await shown(WF) === 0, 'board: no picks for the game while it is still open');
  check(await shown(BYU) === 4, 'board: the other game\'s picks show as usual');
  await page.screenshot({ path: `${shots}/board-held.png` });
  feed.status = 'in_progress'; feed.open = false;
  for (let i = 0; i < 8; i++) await settle(page, 15_000);
  check(await shown(WF) === 4, 'board: all four picks show once it kicks off, without a reload');
  await page.screenshot({ path: `${shots}/board-live.png` });
  check(!errors.length, 'board: no errors ' + errors.join(' | '));
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
