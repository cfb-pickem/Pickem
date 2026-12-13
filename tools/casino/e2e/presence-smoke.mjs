// tools/casino/e2e/presence-smoke.mjs: who's here now over Realtime presence, on prod.
//   node tools/casino/e2e/presence-smoke.mjs prod|local [--shots DIR]
// B (iPhone) waits in the lobby; A walks in and sits at a solo blackjack table. B sees
// "A just walked in", A in the header list (by Realtime: data-live=1), taps Join;
// A's banner shows up within seconds (the join broadcast, not the 20 s check-in);
// A lets B in and B lands seated at A's table. Local has no Realtime: only the
// fallback parts run there. Every test user and table is removed.
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = target === 'local' ? 3900 : 9900;
const SHOTS = arg('--shots');
// screenshots only after the join: shooting one page briefly hides the other, and a hidden page leaves the floor
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
async function open(browser, u, hash = '') {
  const { ctx, page } = await newContext(browser, 'iphone');
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  return { ctx, page };
}

const browser = await launch();
const live = target !== 'local';
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  const S = { 1: await session(cfg, A), 2: await session(cfg, B) };
  for (const n of [1, 2]) await rpcAs(cfg, S[n], 'casino_enter');
  const pb = await open(browser, B);
  if (live) {
    await step('B is on the floor channel (Realtime presence up)', async () => {
      await pb.page.waitForFunction(() => document.querySelector('[data-testid="casino-here"]')?.dataset.live === '1', null, { timeout: 15000 });
    });
  }
  await rpcAs(cfg, S[1], 'casino_sit', { p_game: 'blackjack', p_solo: true });
  const pa = await open(browser, A, '#blackjack');
  if (live) {
    await step('B gets "A just walked in"', async () => {
      await pb.page.waitForFunction(n => [...document.querySelectorAll('.cz-notice, [data-testid^="casino-notice"], .cz-toast')]
        .some(x => x.textContent.includes(`${n} just walked in`)), A.name, { timeout: 15000 });
    });
  }
  await step('B sees A in the header list: Blackjack solo, with Join', async () => {
    await pb.page.getByTestId('casino-here').waitFor({ state: 'visible', timeout: live ? 10000 : 20000 });
    // the walk-in line can shift the bar under the tap: tap again until the list is open
    for (let i = 0; i < 4 && await pb.page.getByTestId('casino-here-list').isHidden(); i++) {
      await pb.page.getByTestId('casino-here').click();
      await pb.page.waitForTimeout(400);
    }
    const row = pb.page.locator(`[data-testid="casino-here-list"] [data-testid="casino-playing-row"][data-name="${A.name}"]`);
    const t0 = Date.now();
    await row.getByTestId('casino-join').waitFor({ state: 'visible', timeout: 25000 });
    log(`  Join showed ${Date.now() - t0} ms after the list opened`);
    must(/Blackjack solo/.test(await row.textContent()), await row.textContent());
    // (no screenshot here: headless Chrome hides the other page while it shoots one)
  });
  await step('B taps Join: A\'s banner within 6 s, B\'s screen already on blackjack', async () => {
    const t0 = Date.now();
    await pb.page.locator(`[data-testid="casino-here-list"] [data-testid="casino-playing-row"][data-name="${A.name}"]`).getByTestId('casino-join').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: live ? 6000 : 25000 });
    log(`  banner after ${Date.now() - t0} ms`);
    must(await pb.page.evaluate(() => location.hash) === '#blackjack', 'B on blackjack');
  });
  await step('A lets B in: B lands seated at A\'s table', async () => {
    await pa.page.getByTestId('casino-join-accept').click();
    const ta = await rpcAs(cfg, S[1], 'casino_bj_state');
    await pb.page.waitForFunction(id => document.querySelector('[data-testid="bj-table-id"]')?.textContent.trim() === String(id)
      && !!document.querySelector('[data-testid="bj-me"]'), ta.table_id, { timeout: 15000 });
    await shot(pb.page, 'presence-seated');
  });
  for (const n of [1, 2]) { try { await rpcAs(cfg, S[n], 'casino_leave', { p_game: 'blackjack' }); } catch (_) { /* cleanup removes it */ } }
  for (const p of [pa, pb]) await p.ctx.close();
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${target})`);
process.exit(fails.length ? 1 : 0);
