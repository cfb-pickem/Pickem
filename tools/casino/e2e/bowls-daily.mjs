// tools/casino/e2e/bowls-daily.mjs: the daily chest and Bowl Night on an iPhone, with the
// whole Supabase API mocked (no stack, no production): the page's own code runs against
// canned casino_* answers, and the live-game feed is whatever each step says
// (0, 1, then 3 live bowls). Money rules live in SQL and are tested there
// (tools/casino/run.sh daily / bowls); this checks what the player sees.
//   cd tools/casino/e2e && node bowls-daily.mjs            # serves the repo on a free port
//   CASINO_SITE=http://127.0.0.1:8791/ node bowls-daily.mjs
import { devices } from 'playwright';
import { launch } from './lib.mjs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const API = 'https://vopdioszofwdkwnujtiq.supabase.co';
const KEY = 'sb-vopdioszofwdkwnujtiq-auth-token';
const UID = '11111111-1111-1111-1111-111111111111';

let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// ---------- canned answers ----------
const DIAMOND = { at: 225, pct: null, vip: { at: 100000, club: false, gift: 50000, kick: { no: 0, curb: false, from: null, unseen: false, can_rob: false },
  name: 'Loser', paid: false, tenm: false, total: 10000, trips: 0, status: 'none', tenm_at: 10000000, evil_pct: -2, last_rob: null,
  rob_loot: 150000, tenm_min: 100000, club_name: "Picky's Players Club", evil_club: false, invite_no: 0, last_auto: null, last_name: 'Loser',
  vegas_pct: 2, club_reload: 1000, evil_club_name: "Evil Picky's Players Club" }, name: null, room: 'main', seen: false, tier: null,
  tiers: [{ at: 225, key: 'diamond', pct: 5, name: 'Diamond' }, { at: 500, key: 'black', pct: 10, name: 'Black Diamond' }],
  granted: false, high_ok: false, max_bet: 50000, min_bet: 1, reloads: 0, black_at: 500, room_pct: 0, unlocked: false, last_bonus: null, granted_why: null };
const LADDER = [500, 1000, 1500, 2500, 3500, 5000, 7500];
const BONUS = {
  mayo: { key: 'mayo', name: 'Mayo Dunk', line: 'Win and the dealer might get dunked in mayo (1 in 5 wins, +4%).', hit: 'Dealer got dunked in mayo.', chance_pct: 20, pct: 4, cap: 500 },
  potato: { key: 'potato', name: 'Hot Potato', line: 'The hot potato lands on a winner now and then (1 in 6 wins, +5%).', hit: 'Hot potato! It landed on you.', chance_pct: 16, pct: 5, cap: 500 },
  orange: { key: 'orange', name: 'Orange Squeeze', line: 'Picky squeezes the house for a winner (1 in 5 wins, +4%).', hit: 'Fresh squeezed.', chance_pct: 20, pct: 4, cap: 500 },
};
const game = (id, bowl, kind, a, h, bonus, featured) => ({ game_id: id, bowl, kind, away: 'Away U', home: 'Home St', away_pts: a, home_pts: h,
  status: 'in_progress', status_name: 'STATUS_IN_PROGRESS', possession: 'home', red_zone: false, away_abbr: 'AWY', home_abbr: 'HOM', age: 3,
  down: '3rd & 7 at HOM 38', last_play: '(07:20) Shotgun #20 M.Ford rush middle for 1 yard gain to the HOM38 (#59 T.Smith)', period: 2, clock: '7:12', featured, bonus: BONUS[bonus], mine: 0, player_cap: 2500 });
const MAYO = game(101, "Duke's Mayo Bowl", 'bowl', 14, 10, 'mayo', true);
const NEXT = { game_id: 201, bowl: 'Isleta New Mexico Bowl', kind: 'bowl', away: 'Wyoming', home: 'Tulane', status: 'scheduled',
  kickoff: `${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}T23:59` };
const DONE = { game_id: 202, bowl: 'AWM New Orleans Bowl', kind: 'bowl', away: 'Louisiana', home: 'Jacksonville State', away_pts: 24, home_pts: 27, period: 5, status: 'final' };
const POTATO = game(102, 'Famous Idaho Potato Bowl', 'bowl', 21, 20, 'potato', true);
const ORANGE = game(103, 'College Football Playoff Quarterfinal at the Capital One Orange Bowl', 'cfp', 7, 28, 'orange', false);

function scenario(over = {}) {
  return {
    balance: 10000, firstVisit: false,
    daily: { day: '2026-12-13', claimed: false, amount: null, paused: false, streak: 1, next_streak: 2, next_amount: 1000, ladder: LADDER },
    live: [], next: [], final: [], room: null, recent: [], calls: [],
    ...over,
  };
}
let S = scenario();

function bowlsView() {
  const live = S.live;
  const feat = live.find(g => g.featured);
  const pick = live.some(g => g.game_id === S.room) ? S.room : null;
  return { live, next: S.next, final: S.final, room: S.room, current: pick ?? feat?.game_id ?? null, recent: S.recent };
}

function rpc(fn, args) {
  S.calls.push({ fn, args });
  const enter = { lord: null, name: 'Loser', phrase: 'Chuck P is the smartest CFB Genius I have ever met', allowed: true,
    balance: S.balance, diamond: DIAMOND, standing: 'eliminated', first_visit: S.firstVisit };
  switch (fn) {
    case 'casino_enter': return enter;
    case 'casino_status': return { ...enter, riding: 0 };
    case 'casino_daily': return S.daily;
    case 'casino_daily_claim': {
      if (S.daily.claimed) return { ...S.daily, ok: true, already: true, balance: S.balance, message: 'Already claimed today.' };
      const amt = S.daily.next_amount;
      S.balance += amt;
      S.daily = { ...S.daily, claimed: true, amount: amt, streak: S.daily.next_streak, next_streak: S.daily.next_streak + 1,
        next_amount: LADDER[Math.min(S.daily.next_streak + 1, 7) - 1] };
      return { ...S.daily, ok: true, already: false, paid: amt, balance: S.balance, message: `Day ${S.daily.streak} streak: ${amt.toLocaleString()} Picky Bucks.` };
    }
    case 'casino_bowls': return bowlsView();
    case 'casino_bowl_enter': S.room = args.p_game_id; return bowlsView();
    case 'casino_feed': return [];
    case 'casino_offers': return { offers: [], opted_out: false, commissioner: false };
    case 'casino_leaderboard': return { lord: null, lord_at: 1000000, players: [], house: null };
    case 'casino_here': return { here: [], requests: [] };
    default: return null;
  }
}

async function mock(page) {
  await page.route(`${API}/**`, async route => {
    const req = route.request();
    const url = new URL(req.url());
    const m = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_0-9]+)/);
    if (m) {
      let args = {};
      try { args = JSON.parse(req.postData() || '{}'); } catch (_) { /* GET */ }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(m[1] === 'casino_pulse'   // several background reads in one (js/casino/pulse.js)
        ? Object.fromEntries(Object.entries(args.p).map(([f, x]) => [f, { data: rpc(f, x) }])) : rpc(m[1], args)) });
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.split('/').pop();
      const rows = table === 'teams' ? [{ team_id: 1, is_exhibition: false, team_name: 'Loser' }]
        : table === 'all_games' ? [{ cfb_season: 2026 }] : [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
    }
    if (url.pathname.startsWith('/auth/v1/user')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'loser@test' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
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

async function open(browser, base, { reduced = false } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], ...(process.env.VP ? { viewport: { width: +process.env.VP.split('x')[0], height: +process.env.VP.split('x')[1] } } : {}), reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (_) {} }, [KEY, session()]);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  pageerror:', e.message));
  await mock(page);
  await page.goto(base + 'casino.html#leaderboard');
  await page.waitForSelector('#cz-casino:not([hidden])', { timeout: 15000 });
  return { ctx, page };
}

const SHOTS = process.env.SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const fitsWidth = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const inView = async (page, sel) => {
  const b = await page.locator(sel).boundingBox();
  const vp = page.viewportSize();
  return !!b && b.y >= 0 && b.x >= 0 && b.y + b.height <= vp.height + 1 && b.x + b.width <= vp.width + 1;
};

async function serve() {
  if (process.env.CASINO_SITE) return { base: process.env.CASINO_SITE, stop() {} };
  const port = 8900 + Math.floor(Math.random() * 90);
  const p = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 800));
  return { base: `http://127.0.0.1:${port}/`, stop: () => p.kill() };
}

const site = await serve();
const browser = await launch();   // PW_WS runs it on another machine
try {
  // ---------- 0 live bowls + the daily chest ----------
  {
    S = scenario();
    const { ctx, page } = await open(browser, site.base);
    // a phone: the chest is the one thin banner at the bottom (js/casino/notice.js), not a card
    await page.waitForSelector('.czn[data-testid="casino-daily"]', { timeout: 8000 });
    await page.waitForFunction(() => !document.querySelector('.czn').getAnimations().length);   // the slide-in is done
    ok(await inView(page, '.czn-row') && (await page.locator('.czn-row').boundingBox()).height <= 52, 'chest is one thin line on the iPhone screen');
    ok(await page.locator('.cz-modal[data-testid="casino-daily"]').count() === 0, 'no chest card on a phone');
    ok(/day 2: 1,000/.test(await page.textContent('.czn-text')), 'day 2 pays 1,000');
    ok((await page.textContent('.czn-detail')).includes('Day 2: 1,000'), 'the ladder is behind a tap');
    await page.click('[data-testid="casino-daily-open"]');
    await page.waitForFunction(() => /\+\$1,000/.test(document.querySelector('.czn-amt')?.textContent || ''));
    ok(true, 'chest opened: +$1,000');
    ok((await page.textContent('[data-testid="casino-balance"]')).trim() === '11,000', 'header balance 11,000');
    ok((await page.textContent('[data-testid="casino-streak"]')).includes('Day 2 streak'), 'header shows a 2-day streak');
    ok(S.calls.filter(c => c.fn === 'casino_daily_claim').length === 1, 'one claim call');
    await page.click('.czn-x');
    await page.waitForTimeout(400);
    ok(await page.locator('[data-testid="casino-daily"]').count() === 0, 'chest closed');
    ok(await page.locator('[data-testid="casino-bowl-night"]').isHidden(), '0 live: no Bowl Night strip');
    ok(!(await page.locator('#cz-casino').getAttribute('class') || '').includes('cz-bowl'), '0 live: casino not reskinned');
    ok(await fitsWidth(page), '0 live: no sideways scroll');
    await ctx.close();
  }
  // ---------- already claimed: no chest; first visit: the welcome goes first ----------
  {
    S = scenario({ daily: { day: '2026-12-13', claimed: true, amount: 1500, paused: false, streak: 3, next_streak: 4, next_amount: 2500, ladder: LADDER } });
    const { ctx, page } = await open(browser, site.base);
    await page.waitForSelector('[data-testid="casino-streak"]');
    await page.waitForTimeout(1500);
    ok(await page.locator('[data-testid="casino-daily"]').count() === 0, 'claimed today: no chest');
    ok((await page.textContent('[data-testid="casino-streak"]')).includes('Day 3 streak'), 'claimed: Day 3 streak');
    await ctx.close();
    S = scenario({ firstVisit: true });
    const b = await open(browser, site.base);
    await b.page.waitForSelector('[data-testid="casino-welcome"]:not([hidden])');
    await b.page.waitForTimeout(2500);
    ok(await b.page.locator('[data-testid="casino-daily"]').count() === 0, 'one notice at a time: chest waits for the welcome');
    await b.page.click('#cz-welcome-ok');
    await b.page.waitForSelector('[data-testid="casino-daily"]', { timeout: 6000 });
    ok(true, 'chest shows after the welcome is closed');
    await b.ctx.close();
  }
  // ---------- 1 live bowl ----------
  {
    S = scenario({ daily: { ...scenario().daily, claimed: true, amount: 500, streak: 1 }, live: [MAYO] });
    const { ctx, page } = await open(browser, site.base);
    await page.waitForSelector('[data-testid="casino-bowl-night"]:not([hidden])', { timeout: 8000 });
    ok(await page.locator('[data-testid="casino-bowl-room"]').count() === 1, '1 live: one room chip');
    ok(await page.locator('[data-testid="casino-bowl-main"]').isHidden(), '1 live: nothing to choose');
    ok(await page.locator('#cz-casino').getAttribute('data-bowl') === 'mayo', '1 live: dressed for the Mayo Bowl');
    ok(await page.locator('#cz-picky-head .bm-picky-svg').count() === 1, 'header Picky in costume');
    ok((await page.textContent('[data-testid="casino-bowl-bonus"]')).includes('Mayo Dunk'), 'bonus line: Mayo Dunk');
    ok(await page.locator('.czb-drift').count() === 0, 'no looping drift over the header');
    const h = (await page.locator('[data-testid="casino-bowl-night"]').boundingBox()).height;
    ok(h <= 260, `strip is compact (${Math.round(h)}px)`);
    await page.locator('[data-testid="casino-bowl-night"]').scrollIntoViewIfNeeded();
    await shot(page, 'one');
    // the score at a glance
    const card = () => page.locator('[data-testid="casino-bowl-room"]').innerText();
    let t = await card();
    ok(/Away U\s+14\s+Home St\s+10/.test(t) && /Q2 7:12/i.test(t), 'teams, score, quarter and clock');
    ok(/3rd & 7 at HOM 38/.test(t) && /M\. Ford rush middle for 1 yard gain to the HOM 38$/m.test(t), 'down and distance, the last play in plain words');
    ok(await page.locator('.csb-t:nth-of-type(3) .csb-ball').count() === 1 && await page.locator('.csb-ball').count() === 1, 'the ball is with the home team');
    // somebody scores: it shows with the next check, 30 to 40 s, with a flash
    S.live = [{ ...MAYO, home_pts: 17, clock: '6:50' }];
    const t0 = Date.now();
    await page.locator('.csb-plus').waitFor({ timeout: 45000 });
    ok(true, `a touchdown is on screen ${((Date.now() - t0) / 1000).toFixed(1)} s later`);
    ok(await page.locator('.csb-t.is-new', { hasText: 'Home St' }).count() === 1 && await page.textContent('.csb-plus') === '+7', 'the side that scored is marked +7');
    await shot(page, 'one-scored');
    // a game is open: the score is in the bar, the strip is not
    await page.click('.cz-tab[data-tab="slots"]');
    await page.waitForSelector('[data-testid="casino-bowl-mini"]', { timeout: 3000 });
    ok(/AWY 14 · HOM 17\s*Q2 6:50/i.test(await page.innerText('[data-testid="casino-bowl-mini"]')), 'the score rides in the bar during a game');
    ok(await page.locator('[data-testid="casino-bowl-night"]').isHidden(), 'phone: no strip over a game');
    // somebody else is on the floor (presence.js): the score and "1 here" share the bar without touching (12-23)
    const bar = await page.evaluate(() => {
      document.querySelector('.cz-hero').classList.add('has-here');
      const pill = document.querySelector('.cz-here'), was = pill.innerHTML;
      pill.innerHTML = '<i class="czh-dot"></i><span class="czh-avs"><span class="lv-face">BH</span></span><span>1 here</span>';
      const box = q => { const r = document.querySelector(q).getBoundingClientRect(); return { t: r.top, b: r.bottom }; };
      const o = { score: box('.czb-mini'), here: box('.cz-here'), says: box('.cz-says') };
      pill.innerHTML = was; document.querySelector('.cz-hero').classList.remove('has-here');
      return o;
    });
    ok(bar.here.b > bar.here.t && bar.score.b <= bar.here.t && bar.here.b <= bar.says.t + 1, `the score, "1 here" and Picky's line don't overlap: ${JSON.stringify(bar)}`);
    await page.waitForTimeout(700);
    await shot(page, 'one-mini');
    await page.click('[data-testid="casino-bowl-mini"]');
    ok(await page.locator('[data-testid="casino-bowl-night"]').isVisible(), 'tapping it opens the scores');
    // nobody has looked at the score for five minutes
    S.live = [{ ...MAYO, home_pts: 17, age: 300 }];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => /Updated 5 min ago/.test(document.querySelector('.czb-rooms').innerText), null, { timeout: 4000 });
    t = await card();
    ok(!/3rd|M\. Ford/.test(t) && await page.locator('.csb-ball').count() === 0, 'an old score says how old it is and drops the down and the ball');
    await shot(page, 'one-stale');
    S.live = [{ ...MAYO, status_name: 'STATUS_HALFTIME', clock: '0:00', down: null, last_play: 'End of Half.' }];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => /Halftime/i.test(document.querySelector('.czb-rooms').innerText), null, { timeout: 4000 });
    ok(await page.locator('.csb-ball').count() === 0, 'halftime: nobody has the ball');
    ok(await fitsWidth(page), '1 live: no sideways scroll');
    // a bonus a settle landed shows with the next look at the bowls
    S.recent = [{ id: 501, amount: 36, bonus: 'mayo', name: 'Mayo Dunk', game_id: 101, at: new Date().toISOString() }];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // the next look
    // a phone: one thin banner line, no pop-up or rain over the game (Charlie, 2026-12-13)
    await page.waitForSelector('[data-testid="casino-bowl-pop"]', { timeout: 5000 });
    const pop = await page.textContent('.czn-row');
    ok(/Mayo Dunk/.test(pop) && pop.includes('+$36'), 'bonus banner: Mayo Dunk +$36');
    ok((await page.locator('.czn-row').boundingBox()).height <= 52, 'one thin line');
    ok(await page.locator('.czb-pop').count() === 0 && await page.locator('.czb-rain').count() === 0, 'no pop-up or rain on a phone');
    await ctx.close();
  }
  // ---------- 3 live bowls: rooms ----------
  {
    S = scenario({ daily: { ...scenario().daily, claimed: true }, live: [POTATO, { ...MAYO, featured: false }, ORANGE], final: [DONE], next: [NEXT] });
    const { ctx, page } = await open(browser, site.base, { reduced: true });
    await page.waitForSelector('[data-testid="casino-bowl-night"]:not([hidden])', { timeout: 8000 });
    ok(await page.locator('[data-testid="casino-bowl-room"]').count() === 3, '3 live: three room chips');
    ok(await page.locator('[data-testid="casino-bowl-main"][aria-pressed="true"]').count() === 1, 'main floor selected');
    ok(await page.locator('#cz-casino').getAttribute('data-bowl') === 'potato', 'main floor = closest score (Potato)');
    ok(/Final\/OT/i.test(await page.innerText('[data-testid="casino-bowl-final"]')) && /11:59 PM CT/i.test(await page.innerText('[data-testid="casino-bowl-next"]')), 'what just finished and what is next');
    await page.locator('[data-testid="casino-bowl-night"]').scrollIntoViewIfNeeded();
    await shot(page, 'three');
    ok((await page.textContent('[data-testid="casino-bowl-bonus"]')).includes('Hot Potato'), 'Hot Potato on the main floor');
    await page.click('[data-testid="casino-bowl-room"][data-room="101"]');
    await page.waitForFunction(() => document.getElementById('cz-casino').dataset.bowl === 'mayo');
    ok(S.calls.some(c => c.fn === 'casino_bowl_enter' && c.args.p_game_id === 101), 'picked the Mayo room (server told)');
    ok(await page.locator('[data-testid="casino-bowl-room"][data-room="101"][aria-pressed="true"]').count() === 1, 'Mayo chip pressed');
    await page.click('[data-testid="casino-bowl-room"][data-room="103"]');
    await page.waitForFunction(() => document.getElementById('cz-casino').dataset.bowl === 'orange');
    ok(true, 'CFP Orange Bowl room dresses as the Orange Bowl');
    await page.click('[data-testid="casino-bowl-main"]');
    await page.waitForFunction(() => document.getElementById('cz-casino').dataset.bowl === 'potato');
    ok(S.calls.some(c => c.fn === 'casino_bowl_enter' && c.args.p_game_id === null), 'back to the main floor');
    ok(await page.locator('.czb-drift').count() === 0, 'reduced motion: no drift');
    S.recent = [{ id: 777, amount: 25, bonus: 'potato', name: 'Hot Potato', game_id: 102, at: new Date().toISOString() }];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // the next look
    await page.waitForSelector('[data-testid="casino-bowl-pop"]', { timeout: 5000 });
    ok(await page.locator('.czb-rain').count() === 0, 'reduced motion: no rain, just the pop');
    ok(await fitsWidth(page), '3 live: no sideways scroll on iPhone');
    // the bowl ends: back to normal clothes
    S.live = []; S.room = null; S.final = [];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="casino-bowl-room"]').length === 0, null, { timeout: 5000 });
    ok(await page.locator('[data-testid="casino-bowl-next"]').isVisible() && !await page.textContent('[data-testid="casino-bowl-bonus"]'), 'none live: just the next kickoff');
    await shot(page, 'next');
    await page.waitForTimeout(1600);   // the look the last bonus asked for
    const asked = () => S.calls.filter(c => c.fn === 'casino_bowls').length, n = asked();
    await page.evaluate(() => { for (const d of [7, 8]) document.dispatchEvent(new CustomEvent('casino:balance', { detail: d })); });
    await page.waitForTimeout(1600);
    ok(asked() === n, 'none live: a hand asks nothing about bowls');
    S.next = [];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForSelector('[data-testid="casino-bowl-night"]', { state: 'hidden', timeout: 5000 });
    ok(!(await page.locator('#cz-casino').getAttribute('data-bowl')), 'all final: undressed');
    ok(await page.locator('#cz-picky-head .bm-picky-svg').count() === 0, 'header Picky back to himself');
    await ctx.close();
  }
} finally {
  await browser.close();
  site.stop();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
