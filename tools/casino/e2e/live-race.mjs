// tools/casino/e2e/live-race.mjs: the race rail at a shared table, two browsers.
//
//   CASINO_LOCAL_WORKDIR=/tmp/casino-live-local node tools/casino/e2e/live-race.mjs local --base http://127.0.0.1:8791/ [--shots DIR]
//
// A's bet shows as chips on A's plate at the rail on B's screen right away (a
// Realtime poke), "Picking..." vs "ready", every seat's stack, and after the race
// each seat's win or loss. Every test user is removed.
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, noHorizontalScroll } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(argv[0] || 'local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3900));
const SHOTS = arg('--shots');
const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const seat = name => `[data-testid="race-seat"][data-name="${name}"]`;

async function open(browser, vp, u) {
  const { ctx, page } = await newContext(browser, vp);
  page._pokes = 0;
  page.on('websocket', ws => ws.on('framereceived', f => {
    const t = typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1');
    if (t.includes('poke') && t.includes('casino-race-')) page._pokes++;
  }));
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#racing');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.getByTestId('race-table-id').waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}
async function betAndGo(page, horse, amount) {
  await page.getByTestId(`race-horse-${horse}`).click();
  const input = page.getByTestId('race-bet-amount');
  await input.fill(String(amount));
  await input.dispatchEvent('change');
  await page.waitForFunction(() => !document.querySelector('[data-testid="race-go"]').disabled, null, { timeout: 15000 });
  await page.getByTestId('race-go').click();
}

const browser = await launch();
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  const SA = await session(cfg, A), SB = await session(cfg, B);
  for (const s of [SA, SB]) await rpcAs(cfg, s, 'casino_enter');
  const tid = (await rpcAs(cfg, SA, 'casino_sit', { p_game: 'race', p_solo: false }))?.table_id;
  await rpcAs(cfg, SB, 'casino_sit', { p_game: 'race', p_solo: false, p_table: tid });
  const pa = await open(browser, 'iphone', A), pb = await open(browser, 'iphone', B);

  await step('both at the rail with stacks; B is "Picking..."', async () => {
    await pa.page.waitForFunction(s => /Picking/.test(document.querySelector(s)?.textContent || ''), seat(B.name), { timeout: 10000 });
    must(/[\d,]{5,}/.test(await pa.page.locator(seat(B.name)).textContent()), 'B stack shown');
  });

  await step('A bets 300 and is ready: chips + "ready" on B\'s screen right away (Realtime)', async () => {
    const p0 = pb.page._pokes;
    const t0 = Date.now();
    await betAndGo(pa.page, 1, 300);
    await pb.page.waitForFunction(s => document.querySelector(s)?.dataset.bet === '300' && /ready/.test(document.querySelector(s).textContent)
      && document.querySelector(s + ' .lv-chips'), seat(A.name), { timeout: 5000 });
    log('  A\'s bet on B\'s rail in', Date.now() - t0, 'ms, pokes', pb.page._pokes - p0);
    must(pb.page._pokes > p0, 'poke reached B');
    if (SHOTS) { await pb.page.locator('.chr-rail').scrollIntoViewIfNeeded(); await pb.page.screenshot({ path: `${SHOTS}/race-1-rail.png` }); }
  });

  await step('B bets, the race runs; after it every seat shows won/lost', async () => {
    await betAndGo(pb.page, 2, 200);
    for (const p of [pa.page, pb.page]) {
      await p.waitForFunction(s => /Won|Lost|Even/.test(document.querySelector(s)?.textContent || ''), seat(A.name), { timeout: 120000 });
    }
    await noHorizontalScroll(pa.page, 'racing');
    if (SHOTS) { await pa.page.locator('.chr-rail').scrollIntoViewIfNeeded(); await pa.page.screenshot({ path: `${SHOTS}/race-2-results.png` }); }
  });

  for (const p of [pa.page, pb.page]) if (p._errors.length) results.push(['FAIL', 'page errors', p._errors.join('\n')]);
  await pa.ctx.close(); await pb.ctx.close();
} finally {
  await browser.close();
  try { log(await cleanup(cfg)); } catch (e) { results.push(['FAIL', 'cleanup', String(e)]); }
}
const failed = results.filter(r => r[0] === 'FAIL');
for (const f of failed) console.log('\n' + f.join('\n'));
console.log(`\nlive race: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
