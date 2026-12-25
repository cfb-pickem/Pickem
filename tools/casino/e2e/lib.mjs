// tools/casino/e2e/lib.mjs: fixtures for the casino Playwright run.
//
// Two targets:
//   local: the throwaway Supabase stack (supabase start in /tmp/casino-local)
//          and a copy of the site pointed at it (local-site.sh). The only place
//          a playoff user and a seeded commissioner can be staged, because on
//          production that would mean writing fake rows into the real seeds.
//   prod:  production Supabase. Test users get inactive "zz Casino Test" teams
//          (hidden from every board), hold no seed (any league member gets in),
//          and are removed afterwards through the auth admin API and REST.
import { execFileSync } from 'node:child_process';
import { chromium, webkit, devices } from 'playwright';

export const PHRASE = 'Chuck P is the smartest CFB Genius I have ever met';
export const BLOCKED = "Picky's casino is for league members. Claim a team and come lose some Picky Bucks.";
export const WELCOME = "Welcome to Picky's loser casino! Your lord and leader has gifted you $10,000 picky bucks to play!";
// Once a player is crowned the new Lord (first to 1,000,000), the gift names them.
export const isWelcome = t => t === WELCOME
  || /^Welcome to Picky's loser casino! Your lord and leader, .+, has gifted you \$10,000 picky bucks to play!$/.test(t);

export function config(target, base) {
  if (target === 'local') {
    // CASINO_LOCAL_WORKDIR: a second local stack (two jobs testing at once). BASE: the lite stack's env.sh sets it.
    const st = JSON.parse(execFileSync('supabase', ['status', '-o', 'json', '--workdir', process.env.CASINO_LOCAL_WORKDIR || '/tmp/casino-local'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    return { target, api: st.API_URL, anon: st.ANON_KEY, service: st.SERVICE_ROLE_KEY,
      base: base || process.env.BASE || 'http://127.0.0.1:8790/', teamBase: 100, storageKey: 'sb-127-auth-token' };
  }
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const keys = JSON.parse(execFileSync('supabase', ['projects', 'api-keys', '--project-ref', 'vopdioszofwdkwnujtiq', '-o', 'json'],
    { encoding: 'utf8', env: { ...process.env, SUPABASE_ACCESS_TOKEN: token }, stdio: ['ignore', 'pipe', 'ignore'] }));
  const k = n => keys.find(x => x.name === n && x.type === 'legacy').api_key;
  return { target, api: 'https://vopdioszofwdkwnujtiq.supabase.co', anon: k('anon'), service: k('service_role'),
    base: base || 'https://cfb-pickem.github.io/Pickem/', teamBase: 9100, storageKey: 'sb-vopdioszofwdkwnujtiq-auth-token' };
}

async function http(cfg, method, path, body, { key = cfg.service, headers = {} } = {}) {
  const r = await fetch(cfg.api + path, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const RUN = Date.now().toString(36) + process.pid.toString(36);   // two runs can start in the same millisecond
export const created = { users: [], teams: [], playoffs: [], tables: new Set() };

// kind: 'loser' | 'playoff' | 'commish'
export async function makeUser(cfg, n, kind = 'loser') {
  const email = `casino-e2e-${RUN}-${n}@example.com`;
  const password = `Cz!${RUN}${n}xYz9`;
  const u = await http(cfg, 'POST', '/auth/v1/admin/users', { email, password, email_confirm: true });
  created.users.push(u.id);
  const team_id = cfg.teamBase + n;
  await http(cfg, 'POST', '/rest/v1/teams', [{ team_id, team_name: `zz Casino Test ${n}`, user_id: u.id,
    active: false, commissioner: kind === 'commish', is_exhibition: false }], { headers: { Prefer: 'return=minimal' } });
  created.teams.push(team_id);
  // Production has the door on: mark the throwaway player as a test account (casino_door lets it play for a day).
  if (cfg.target === 'prod') await http(cfg, 'POST', '/rest/v1/casino_human', [{ user_id: u.id, session_id: '*', agent: '', how: 'test' }], { headers: { Prefer: 'return=minimal' } });
  if (kind !== 'loser') {
    if (cfg.target !== 'local') throw new Error('playoff/commish fixtures are local-only');
    await http(cfg, 'POST', '/rest/v1/playoffs', [{ season: 2026, team_id, seed: team_id, source: 'e2e' }],
      { headers: { Prefer: 'return=minimal' } });
    created.playoffs.push(team_id);
  }
  return { id: u.id, email, password, n, kind, team_id, name: `zz Casino Test ${n}` };
}

export async function session(cfg, user) {
  return http(cfg, 'POST', '/auth/v1/token?grant_type=password', { email: user.email, password: user.password }, { key: cfg.anon });
}

// Call an RPC as the user (for checking the UI against the server).
export async function rpcAs(cfg, sess, fn, args = {}) {
  return http(cfg, 'POST', `/rest/v1/rpc/${fn}`, args, { key: cfg.anon, headers: { Authorization: `Bearer ${sess.access_token}` } });
}

export async function cleanup(cfg) {
  const out = [];
  const ids = created.users;
  if (ids.length) {
    // Tables these users sat at (seats cascade with the users; the tables don't).
    const seats = await http(cfg, 'GET', `/rest/v1/casino_seats?select=table_id&user_id=in.(${ids.join(',')})`);
    for (const s of seats) created.tables.add(s.table_id);
  }
  for (const t of created.playoffs) await http(cfg, 'DELETE', `/rest/v1/playoffs?season=eq.2026&team_id=eq.${t}`);
  if (created.teams.length) await http(cfg, 'DELETE', `/rest/v1/teams?team_id=in.(${created.teams.join(',')})`);
  for (const id of ids) await http(cfg, 'DELETE', `/auth/v1/admin/users/${id}`);
  if (created.tables.size) {
    const tids = [...created.tables].join(',');
    // Only tables nobody else is sitting at.
    const others = await http(cfg, 'GET', `/rest/v1/casino_seats?select=table_id&table_id=in.(${tids})`);
    const busy = new Set(others.map(o => o.table_id));
    const free = [...created.tables].filter(t => !busy.has(t));
    if (free.length) await http(cfg, 'DELETE', `/rest/v1/casino_tables?id=in.(${free.join(',')})`);
    out.push(`tables removed: ${free.length}`);
  }
  // Verify nothing is left.
  if (ids.length) {
    const w = await http(cfg, 'GET', `/rest/v1/casino_wallets?select=user_id&user_id=in.(${ids.join(',')})`);
    const l = await http(cfg, 'GET', `/rest/v1/casino_ledger?select=id&user_id=in.(${ids.join(',')})`);
    const tm = await http(cfg, 'GET', `/rest/v1/teams?select=team_id&team_id=in.(${created.teams.join(',') || 0})`);
    out.push(`left over: wallets ${w.length}, ledger ${l.length}, teams ${tm.length}`);
    if (w.length || l.length || tm.length) throw new Error('cleanup incomplete: ' + out.join('; '));
  }
  out.push(`users removed: ${ids.length}, teams removed: ${created.teams.length}`);
  return out.join('; ');
}

export const VIEWPORTS = {
  iphone: { ...devices['iPhone 14'] },
  // a real Chrome's name: the door (casino_door) turns HeadlessChrome away
  desktop: { viewport: { width: 1280, height: 800 }, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36' },
};

export async function newContext(browser, vp = 'iphone') {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp] });
  const page = await ctx.newPage();
  // The daily chest (once a day, a new player gets one) sits over the floor; a
  // game test taps Later whenever it is in the way. bowls-daily.mjs tests the chest
  // and makes its own pages.
  // Another notice on top of it (the Vegas invitation) goes first: the test handles that one.
  // On a phone the chest is the thin banner (js/casino/notice.js): its x closes it.
  await page.addLocatorHandler(page.getByTestId('casino-daily'),
    async m => { await m.locator('[data-testid="casino-daily-later"], .czn-x').first().click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
  page._errors = [];
  // Only the casino page's errors count: the local mirror has none of the
  // leaderboard's tables, so the sign-in landing page logs noise there.
  const onCasino = () => /casino\.html/.test(page.url());
  page.on('pageerror', e => { if (onCasino()) page._errors.push(String(e)); });
  page.on('console', m => {
    if (m.type() !== 'error' || !onCasino()) return;
    const loc = m.location()?.url || '';
    // A move the server refuses (a click landing as the turn timer moves on)
    // is a 400 from the RPC and a toast on screen, not a page bug. Logged, not failed.
    if (/status of 400/.test(m.text()) && /\/rest\/v1\/rpc\/casino_/.test(loc)) { page._refused = (page._refused || 0) + 1; return; }
    page._errors.push(m.text() + (loc ? ` (${loc})` : ''));
  });
  return { ctx, page };
}

// Sign in through the real sign-in form.
export async function signInUI(cfg, page, user) {
  await page.goto(cfg.base + 'signin.html');
  await page.fill('#email_pw', user.email);
  await page.fill('#password', user.password);
  await page.click('#pw-submit');
  await page.waitForURL(/index\.html|claim-team\.html/, { timeout: 20000 });
}

// Sign in by planting the session supabase-js would have stored (bulk users).
export async function signInFast(cfg, page, user) {
  const s = await session(cfg, user);
  await page.goto(cfg.base + '404.html');
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [cfg.storageKey, JSON.stringify(s)]);
  if (cfg.target === 'prod') {   // the arrest scene plays once per player, over the whole page: this one has seen it
    const ar = await rpcAs(cfg, s, 'casino_arrest').catch(() => null);
    if (ar && !ar.seen) await rpcAs(cfg, s, 'casino_arrest_seen', { p_id: ar.id }).catch(() => {});
  }
  return s;
}

export async function noHorizontalScroll(page, where) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
  if (sw > iw + 1) throw new Error(`${where}: horizontal overflow ${sw} > ${iw}`);
}

// PW_WS=ws://127.0.0.1:3999/ runs the browser on another machine (`npx playwright
// run-server` there, ssh -L for it and -R for the local stack + site ports), so a
// busy Mac only runs the test logic.
export function launch() {
  if (process.env.PW_WS) return chromium.connect(process.env.PW_WS);
  return (process.env.PW_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });   // webkit = the iPhone's engine
}

export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
