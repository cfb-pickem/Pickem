// tools/casino/e2e/travel.mjs: every room change, there and back, with its real page reload.
//
//   node tools/casino/e2e/travel.mjs local [--team-base 7100] [--vp 390x844] [--rooms high,vegas,evil,tenm]
//
// For each room: the scene comes up on the tap, the server moves the room, the scene is
// still there after the reload, it ends by itself, the room is right. Then once each: the
// second trip is shorter, a tap ends it at once, a refused move takes it down and says why,
// reduced motion gets a still card, and pictures that don't load don't matter. LOCAL ONLY.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, signInFast, session, rpcAs, launch, log, VIEWPORTS } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') throw new Error('travel.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 7100));
const [W, H] = arg('--vp', '390x844').split('x').map(Number);
const ROOMS = arg('--rooms', 'high,vegas,evil,tenm').split(',');
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const results = [];
let pages = [];
async function step(what, fn) {
  try { const x = await fn(); results.push(['PASS', what]); log('PASS', what, x || ''); }
  catch (e) { if (SHOTS) for (const [i, p] of pages.entries()) await p.screenshot({ path: `${SHOTS}/${what.replace(/\W+/g, '-')}-${i}.png` }).catch(() => {}); results.push(['FAIL', what]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

const BAL = { high: 640000, vegas: 345000, evil: 210000, tenm: 14250000 };
const IN = { high: 'casino-room-enter', vegas: 'casino-vip-enter', evil: 'casino-vip-enter', tenm: 'casino-tenm-enter' };
const OUT = { high: 'casino-room-leave', vegas: 'casino-vip-leave', evil: 'casino-vip-leave', tenm: 'casino-tenm-leave' };
const phone = W < 700;

const browser = await launch();
try {
  await Promise.all(ROOMS.map(async (room, i) => {
    const u = await makeUser(cfg, i + 1);
    await rpcAs(cfg, await session(cfg, u), 'casino_enter');
    psql(`update casino_wallets set balance = ${BAL[room]}${room === 'high' ? ', broke_grants = 500, diamond_seen_at = now(), black_seen_at = now()' : ''} where user_id = '${u.id}'`);
    // everyone else has had the Vegas invitation and said yes, so nothing pops up over the doors
    psql(`update casino_vip set status = '${room === 'evil' ? 'evil' : 'vegas'}' where user_id = '${u.id}'`);
    const roomOf = () => psql(`select room from casino_wallets where user_id = '${u.id}'`);
    const open = async (extra = {}) => {
      const ctx = await browser.newContext({ ...(phone ? VIEWPORTS.iphone : VIEWPORTS.desktop), viewport: { width: W, height: H }, ...extra });
      const page = await ctx.newPage();
      page._errors = [];
      pages.push(page);
      page.on('pageerror', e => page._errors.push(String(e)));
      // which pages the scene was seen on, and when it went
      await page.addInitScript(() => {
        const log = (m, c) => { const a = JSON.parse(sessionStorage.getItem('t-log') || '[]'); a.push([m, Date.now(), document.readyState, c || '']); sessionStorage.setItem('t-log', JSON.stringify(a)); };
        let up = false;
        const look = () => { const on = !!document.querySelector('.czt'); if (on !== up) { up = on; log(on ? 'up' : 'down', document.querySelector('.czt')?.className); } };
        new MutationObserver(look).observe(document, { childList: true, subtree: true });
      });
      await page.addLocatorHandler(page.locator('[data-testid="casino-daily"]'), async m => { await m.locator('[data-testid="casino-daily-later"], .czn-x').first().click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
      await page.addLocatorHandler(page.locator('.czl-ok, [data-testid="casino-tenm-tease-ok"]').first(), async m => { await m.click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
      await signInFast(cfg, page, u);
      await page.evaluate(() => ['vegas', 'evil', 'tenm'].forEach(k => localStorage.setItem(`cz-cine-${k}`, '1')));
      await page.goto(cfg.base + 'casino.html');
      await page.locator('#cz-casino:not([hidden])').waitFor({ timeout: 30000 });
      return { ctx, page };
    };
    const go = async (page, to) => {
      const btn = page.getByTestId(to === 'main' ? OUT[room] : IN[room]);
      await btn.waitFor({ timeout: 20000 });
      await page.evaluate(() => sessionStorage.setItem('t-log', '[]'));
      const t0 = Date.now();
      await btn.click();
      return t0;
    };
    const landed = async (page, to) => {
      await page.waitForFunction(() => { const a = JSON.parse(sessionStorage.getItem('t-log') || '[]'); return a.length >= 3 && a.at(-1)[0] === 'down'; }, null, { timeout: 15000 });
      await page.getByTestId(to === 'main' ? IN[room] : OUT[room]).waitFor({ timeout: 15000 });
      must(roomOf() === to, `room is ${roomOf()}, wanted ${to}`);
      const a = JSON.parse(await page.evaluate(() => sessionStorage.getItem('t-log')));
      must(a.map(x => x[0]).join() === 'up,up,down', `scene: ${a.map(x => x[0]).join()}`);   // up on this page, up on the next one, then gone
      must(a[1][2] === 'loading', 'the scene is back before the page is drawn');
      return a;
    };
    const { ctx, page } = await open();
    for (const to of [room, 'main']) await step(`${to === 'main' ? `${room} > main` : `main > ${room}`}: covers the reload, ends by itself`, async () => {
      const t0 = await go(page, to), a = await landed(page, to);
      const ms = a[2][1] - t0;
      must(/is-full/.test(a[1][3]), 'the first trip is the long one');
      must(!page._errors.length, page._errors.join(' | '));
      return `${ms} ms (gap at the reload ${a[1][1] - a[0][1]} ms after the tap)`;
    });
    await step(`main > ${room} again: shorter`, async () => {
      const t0 = await go(page, room), a = await landed(page, room);
      const ms = a[2][1] - t0;
      must(/is-short/.test(a[1][3]), a[1][3]);
      return `${ms} ms`;
    });
    if (room === 'vegas') await step('a tap ends the scene, the room still changes', async () => {
      await go(page, 'main');
      await page.waitForFunction(() => window.__czTravel, null, { timeout: 15000 });
      await page.mouse.click(W / 2, H / 2);
      must(await page.locator('.czt').count() === 0, 'still up');
      await page.getByTestId(IN[room]).waitFor({ timeout: 15000 });
      must(roomOf() === 'main', roomOf());
    });
    if (room === 'evil') await step('the server says no: scene down, a word why, same room', async () => {
      await page.route('**/rpc/casino_room', r => r.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"Finish your hand first.","code":"P0001"}' }));
      await page.getByTestId(OUT[room]).click();
      await page.getByText(/finish your hand/i).first().waitFor({ timeout: 5000 });
      must(await page.locator('.czt').count() === 0, 'scene stuck');
      must(await page.getByTestId(OUT[room]).isEnabled(), 'button stuck');
      must(roomOf() === room, roomOf());
      await page.unroute('**/rpc/casino_room');
    });
    await ctx.close();
    if (room === 'high') await step('reduced motion: a still card', async () => {
      const r = await open({ reducedMotion: 'reduce' });
      await r.page.evaluate(() => 0);
      await go(r.page, 'main');
      await r.page.locator('.czt.is-still').waitFor({ timeout: 5000 });
      await landed(r.page, 'main');
      await r.ctx.close();
    });
    if (room === 'tenm') await step('no pictures: the trip still works', async () => {
      const r = await open();
      await r.ctx.route('**/img/cine/**', x => x.abort());
      await go(r.page, 'main'); await landed(r.page, 'main');
      await r.ctx.close();
    });
  }));
} finally {
  await browser.close();
  log(await cleanup(cfg).catch(e => 'cleanup: ' + e.message));
}
const bad = results.filter(r => r[0] === 'FAIL').length;
console.log(`${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
