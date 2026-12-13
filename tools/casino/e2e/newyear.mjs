// tools/casino/e2e/newyear.mjs: Picky's New Year's on the site (js/newyear.js), desktop + phone.
//
// PROD-SAFE. The casino runs on a fully mocked API (canned casino_* answers, the Midnight in
// Aruba claim included). The leaderboard, picks and Bowl Mania pages read real public data as
// the anon role (GET requests and a short list of STABLE read-only RPCs, the Authorization
// header swapped for the anon key); every other request, every write and every other RPC is
// answered locally and never reaches Supabase. The "signed-in" visitor is a fake local session.
//
//   cd tools/casino/e2e && node newyear.mjs          # checks + screenshots to /tmp/ny-site-shots
//   NY_SHOTS=0 node newyear.mjs                       # checks only
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const API = 'https://vopdioszofwdkwnujtiq.supabase.co';
const ANON = readFileSync(join(root, 'js/supabaseClient.js'), 'utf8').match(/'(eyJ[^']+)'/)[1];
const KEY = 'sb-vopdioszofwdkwnujtiq-auth-token';
const UID = '11111111-1111-1111-1111-111111111111';
const OUT = '/tmp/ny-site-shots';
const SHOTS = process.env.NY_SHOTS !== '0';
const READ_RPCS = new Set(['bowlmania_board', 'bowlmania_status', 'bowlmania_locked', 'bj_enabled', 'pick_progress', 'submission_status']);

let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const VIEWS = {
  desktop: { viewport: { width: 1280, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
};
const STATES = {
  countdown: '?holiday=nye',                                   // 12-31 14:36:15 CT: "7:23:45"
  celebration: '?ny_now=2026-12-31T22:01:00-06:00',            // 12-31 22:01 CT: bonus open
  hangover: '?holiday=hangover',                               // 1-1 10:30 CT
  normal: '',                                                  // the real clock (not 12-31 / 1-1)
};

// ---------- casino mock ----------
const DIAMOND = { at: 225, pct: null, vip: { at: 100000, club: false, gift: 50000, kick: { no: 0, curb: false, from: null, unseen: false, can_rob: false },
  name: 'Loser', paid: false, tenm: false, total: 10000, trips: 0, status: 'none', tenm_at: 10000000, evil_pct: -2, last_rob: null,
  rob_loot: 150000, tenm_min: 100000, club_name: "Picky's Players Club", evil_club: false, invite_no: 0, last_auto: null, last_name: 'Loser',
  vegas_pct: 2, club_reload: 1000, evil_club_name: "Evil Picky's Players Club" }, name: null, room: 'main', seen: false, tier: null,
  tiers: [{ at: 225, key: 'diamond', pct: 5, name: 'Diamond' }, { at: 500, key: 'black', pct: 10, name: 'Black Diamond' }],
  granted: false, high_ok: false, max_bet: 50000, min_bet: 1, reloads: 0, black_at: 500, room_pct: 0, unlocked: false, last_bonus: null, granted_why: null };
const LADDER = [500, 1000, 1500, 2500, 3500, 5000, 7500];

function casinoState(over = {}) {
  return { balance: 12450, claimed: false, tapped: false, feed: [], calls: [], ...over };
}

function casinoRpc(S, fn) {
  S.calls.push(fn);
  const enter = { lord: null, name: 'Loser', phrase: 'Chuck P is the smartest CFB Genius I have ever met', allowed: true,
    balance: S.balance, diamond: DIAMOND, standing: 'eliminated', first_visit: false };
  const nye = () => ({ year: 2026, opens_at: '2027-01-01T04:00:00+00:00', closes_at: '2027-01-01T04:30:00+00:00', open: true,
    claimed: S.claimed, paid: S.claimed ? 2027 : null, amount: 2027 });
  switch (fn) {
    case 'casino_enter': return enter;
    case 'casino_status': return { ...enter, riding: 0 };
    case 'casino_daily': return { day: '2026-12-31', claimed: true, amount: 1000, paused: false, streak: 2, next_streak: 3, next_amount: 1500, ladder: LADDER };
    case 'casino_bowls': return { live: [], room: null, current: null, recent: [] };
    case 'casino_feed': return S.feed;
    case 'casino_offers': return { offers: [], opted_out: false, commissioner: false };
    case 'casino_leaderboard': return { lord: null, lord_at: 1000000, players: [
      { name: 'Loser', balance: S.balance, is_me: true, rank: 1 }], house: null };
    case 'casino_here': return { here: [], requests: [] };
    case 'casino_jackpots_view': return [];
    case 'casino_nye': return nye();
    case 'casino_nye_claim': {
      if (S.tapped) return { ...nye(), ok: false, reason: 'tapped_out', balance: S.balance, message: "Picky's tapped out on free chips today. They're back tomorrow." };
      if (S.claimed) return { ...nye(), ok: true, already: true, balance: S.balance, message: 'You already popped yours. One pop per loser.' };
      S.claimed = true;
      S.balance += 2027;
      S.feed = [{ name: 'Loser', game: 'promo', kind: 'nye', delta: 2027, at: new Date().toISOString() }];
      return { ...nye(), ok: true, already: false, paid: 2027, balance: S.balance, message: 'Happy New Year from Aruba! 2,027 Picky Bucks.' };
    }
    default: return null;
  }
}

// ---------- routing ----------
async function route(page, { casino } = {}) {
  await page.route(`${API}/**`, async r => {
    const req = r.request();
    const url = new URL(req.url());
    const json = body => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'loser@test' });
    const m = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_0-9]+)/);
    if (casino) {
      if (m) return json(casinoRpc(casino, m[1]));
      const table = url.pathname.split('/').pop();
      return json(table === 'teams' ? [{ team_id: 1, is_exhibition: false, team_name: 'Loser', commissioner: false }]
        : table === 'all_games' ? [{ cfb_season: 2026 }] : []);
    }
    // read-only passthrough as anon: GETs and a few STABLE readers. Nothing else leaves the machine.
    const readOnly = (req.method() === 'GET' && url.pathname.startsWith('/rest/v1/') && !m) || (m && READ_RPCS.has(m[1]));
    if (readOnly) {
      const headers = { ...req.headers(), authorization: `Bearer ${ANON}`, apikey: ANON };
      try {
        const res = await r.fetch({ headers });
        return r.fulfill({ response: res });
      } catch (e) { return json([]); }
    }
    if (m) return json(m[1] === 'casino_status' ? { allowed: true, standing: 'eliminated' } : null);
    return json(req.method() === 'GET' ? [] : {});
  });
  await page.routeWebSocket(/realtime/, ws => { ws.onMessage(() => {}); });
}

function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, role: 'authenticated', aud: 'authenticated', exp })}.sig`;
  return JSON.stringify({ access_token: jwt, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r',
    user: { id: UID, aud: 'authenticated', role: 'authenticated', email: 'loser@test' } });
}

async function serve() {
  if (process.env.CASINO_SITE) return { base: process.env.CASINO_SITE, stop() {} };
  const port = 8900 + Math.floor(Math.random() * 90);
  const p = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  await new Promise(res => setTimeout(res, 800));
  return { base: `http://127.0.0.1:${port}/`, stop: () => p.kill() };
}

const READY = {
  index: '#leaderboard-wrap, #board, table, #status',
  casino: '#cz-casino:not([hidden])',
  bowlmania: '#bm-app:not([hidden]), #bm-loading',
  picks: '#status',
};

async function open(browser, base, name, view, query, { reduced = false, casino = null, signedIn = true } = {}) {
  const ctx = await browser.newContext({ ...VIEWS[view], reducedMotion: reduced ? 'reduce' : 'no-preference' });
  if (signedIn) await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) {} }, [KEY, session()]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'warning' && /newyear/.test(m.text())) errors.push(m.text()); });
  await route(page, { casino });
  await page.goto(`${base}${name}.html${query}${name === 'casino' ? '#leaderboard' : ''}`, { waitUntil: 'commit', timeout: 90000 });
  await page.waitForLoadState('domcontentloaded', { timeout: 90000 }).catch(() => {});
  await page.waitForSelector(READY[name], { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(name === 'casino' ? 1800 : 2500);
  return { ctx, page, errors };
}

const fitsWidth = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
async function shot(page, file) {
  if (!SHOTS) return;
  await page.screenshot({ path: join(OUT, file) });
}

// No strip, decoration or style when it's not New Year's.
async function untouched(page) {
  return page.evaluate(() => !document.querySelector('.ny-strip, .ny-hero-deco, #ny-css, .ny-bit')
    && !document.documentElement.className.split(/\s+/).some(c => c.startsWith('ny-')));
}

async function extras(browser, srv) {
    // reduced motion: no confetti, no burst
  {
    const S = casinoState();
    const { ctx, page } = await open(browser, srv.base, 'casino', 'phone', STATES.celebration, { reduced: true, casino: S });
    ok(await page.locator('.ny-c').count() === 0, 'reduced motion: no confetti in the strip');
    await page.getByTestId('ny-bonus-claim').click();
    await page.getByTestId('ny-bonus-done').waitFor({ timeout: 5000 });
    ok(await page.locator('.ny-bit').count() === 0, 'reduced motion: no confetti burst on the claim');
    const anim = await page.evaluate(() => getComputedStyle(document.querySelector('.ny-fw')).animationName);
    ok(anim === 'none', 'reduced motion: fireworks hold still');
    await ctx.close();
  }
  // tapped out: the casino's normal line, button stays
  {
    const S = casinoState({ tapped: true });
    const { ctx, page } = await open(browser, srv.base, 'casino', 'phone', STATES.celebration, { casino: S });
    await page.getByTestId('ny-bonus-claim').click();
    await page.waitForTimeout(600);
    ok(/tapped out on free chips/.test(await page.getByTestId('ny-bonus-msg').textContent()), 'tapped out: friendly line');
    ok(await page.getByTestId('ny-bonus-claim').count() === 1, 'tapped out: nothing used up, button still there');
    await shot(page, 'casino-celebration-tappedout-phone.png');
    await ctx.close();
  }
  // the live flip: 9:59:58 PM -> 10:00 PM switches to the celebration and the bonus by itself
  {
    const S = casinoState();
    const { ctx, page } = await open(browser, srv.base, 'casino', 'desktop', '?ny_now=2026-12-31T21:59:15-06:00', { casino: S });
    ok(await page.getByTestId('ny-title').textContent() === 'Live from Aruba', 'flip: countdown first');
    const flipped = await page.waitForFunction(() => document.querySelector('[data-testid="ny-title"]')?.textContent === 'Happy New Year from Aruba!',
      null, { timeout: 90000 }).then(() => true, () => false);
    ok(flipped, 'flip: 10:00 PM turns it over');
    await page.getByTestId('ny-bonus-claim').waitFor({ timeout: 15000 });
    ok(true, 'flip: the bonus button shows up');
    ok(!S.calls.includes('casino_nye_claim'), 'flip: nothing claimed by itself');
    await ctx.close();
  }
  // the bonus half hour ends: button goes, the x comes back
  {
    const S = casinoState();
    const { ctx, page } = await open(browser, srv.base, 'casino', 'phone', '?ny_now=2026-12-31T22:29:57-06:00', { casino: S });
    ok(await page.getByTestId('ny-bonus-claim').count() === 1, 'end: button at 10:29:57');
    await page.waitForTimeout(4000);
    ok(await page.getByTestId('ny-bonus-claim').count() === 0, 'end: gone at 10:30');
    ok(await page.getByTestId('ny-close').isVisible(), 'end: x back');
    await ctx.close();
  }
  // the real clock, no parameter: Playwright's clock on 12-31 at 3 PM CT
  {
    const ctx = await browser.newContext(VIEWS.desktop);
    const page = await ctx.newPage();
    await page.clock.install({ time: new Date('2026-12-31T15:00:00-06:00') });
    await page.clock.resume();
    await route(page, {});
    await page.goto(srv.base + 'index.html', { waitUntil: 'commit', timeout: 90000 });
    await page.waitForLoadState('domcontentloaded', { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(2500);
    ok(await page.getByTestId('ny-strip').count() === 1, 'real clock 12-31 15:00: strip without any parameter');
    await page.clock.setSystemTime(new Date('2027-01-02T00:00:05-06:00'));
    await page.reload({ waitUntil: 'commit', timeout: 90000 });
    await page.waitForLoadState('domcontentloaded', { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(2000);
    ok(await untouched(page), 'real clock 1-2 00:00: gone by itself');
    await ctx.close();
  }
  // the casino feed line
  {
    const S = casinoState({ feed: [{ name: 'Loser', game: 'promo', kind: 'nye', delta: 2027, at: new Date().toISOString() }] });
    const { ctx, page } = await open(browser, srv.base, 'casino', 'desktop', '', { casino: S });
    ok(/popped the bubbly at midnight in Aruba: 2,027/.test(await page.getByTestId('casino-feed').textContent()), 'feed line for the bonus');
    await ctx.close();
  }
}

async function main() {
  if (SHOTS) mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const browser = await chromium.launch();
  try {
    const pick = (env, all) => (process.env[env] ? process.env[env].split(',') : all);
    for (const view of pick('NY_VIEWS', ['desktop', 'phone'])) {
      for (const name of pick('NY_PAGES', ['index', 'casino', 'bowlmania', 'picks'])) {
        for (const [state, query] of Object.entries(STATES).filter(([k]) => pick('NY_STATES', Object.keys(STATES)).includes(k))) {
          const S = name === 'casino' ? casinoState() : null;
          const { ctx, page, errors } = await open(browser, srv.base, name, view, query, { casino: S });
          const tag = `${name} ${state} ${view}`;
          ok(await fitsWidth(page), `${tag}: no sideways scroll`);
          ok(errors.length === 0, `${tag}: no page errors ${errors.join(' | ')}`);
          if (state === 'normal') {
            ok(await untouched(page), `${tag}: a normal day is unchanged`);
            await shot(page, `${name}-${state}-${view}.png`);
            await ctx.close();
            continue;
          }
          const strip = page.getByTestId('ny-strip');
          ok(await strip.count() === 1, `${tag}: one strip`);
          const pos = await strip.evaluate(el => getComputedStyle(el).position);
          ok(pos === 'relative', `${tag}: strip is inline, not fixed (${pos})`);
          const pe = await page.evaluate(() => [...document.querySelectorAll('.ny-art, .ny-sky, .ny-hero-deco, .ny-bit')]
            .every(el => getComputedStyle(el).pointerEvents === 'none'));
          ok(pe, `${tag}: decorations are pointer-events:none`);
          const title = await page.getByTestId('ny-title').textContent();
          if (state === 'countdown') {
            ok(title === 'Live from Aruba', `${tag}: title`);
            const c = await page.locator('[data-ny-count]').textContent();
            ok(/^7:[0-2]\d:\d\d$/.test(c), `${tag}: countdown ${c}`);
          }
          if (state === 'celebration') ok(title === 'Happy New Year from Aruba!', `${tag}: celebration title`);
          if (state === 'hangover') ok(title === 'Picky is... recovering.', `${tag}: hangover title`);
          if (name === 'casino') {
            ok(await page.locator('.cz-hero .ny-hero-deco').count() === 1, `${tag}: hero decorated`);
            const hat = await page.evaluate(() => getComputedStyle(document.getElementById('cz-picky-head'), '::before').backgroundImage);
            ok(/^url\("data:image\/svg\+xml/.test(hat), `${tag}: header Picky wears the hat`);
          }
          if (name === 'casino' && state === 'celebration') {
            const btn = page.getByTestId('ny-bonus-claim');
            ok(await btn.count() === 1 && /2,027/.test(await btn.textContent()), `${tag}: bonus button`);
            ok(await page.getByTestId('ny-close').isHidden(), `${tag}: no x while the bonus is up`);
            await shot(page, `${name}-${state}-${view}.png`);
            await btn.click();
            await page.getByTestId('ny-bonus-done').waitFor({ timeout: 5000 });
            ok(/\+2,027/.test(await page.getByTestId('ny-bonus-done').textContent()), `${tag}: claimed`);
            await page.waitForTimeout(700);
            ok((await page.getByTestId('casino-balance').textContent()).replace(/\D/g, '') === '14477', `${tag}: header balance re-read after the claim`);
            ok(S.calls.filter(f => f === 'casino_nye_claim').length === 1, `${tag}: one claim call`);
            await shot(page, `${name}-${state}-claimed-${view}.png`);
            await page.waitForTimeout(3500);
          } else {
            await shot(page, `${name}-${state}-${view}.png`);
          }
          // the x hides it for the session (not while the bonus is up)
          if (!(name === 'casino' && state === 'celebration')) {
            await page.getByTestId('ny-close').click();
            ok(await strip.count() === 0, `${tag}: x hides the strip`);
            await page.reload({ waitUntil: 'commit', timeout: 90000 });
            await page.waitForLoadState('domcontentloaded', { timeout: 90000 }).catch(() => {});
            await page.waitForTimeout(2000);
            ok(await page.getByTestId('ny-strip').count() === 0, `${tag}: still hidden after a reload`);
          }
          await ctx.close();
        }
      }
    }

    if (process.env.NY_EXTRAS !== '0') await extras(browser, srv);
  } finally {
    await browser.close();
    srv.stop();
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL NEW YEAR CHECKS PASSED');
  process.exit(fails ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
