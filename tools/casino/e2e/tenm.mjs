// tools/casino/e2e/tenm.mjs: the live Lord and the $10 Million Club, in a real browser.
//
//   node tools/casino/e2e/tenm.mjs local [--team-base 3700] [--shots DIR]
//
// A crosses 1,000,000: the full coronation, then the $10M tease. B gets richer: the
// crown changes hands (the small moment) and the statement flips to B. A reaches
// 10,000,000: the Club door, Picky's snooty welcome, the Club room with the item
// bet ladder and the balance in Club terms; under 10M the door closes. LOCAL ONLY
// (it crowns a Lord; never run this against prod). The fixture users are removed
// and the local Lord is reset afterwards.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
if (target !== 'local') throw new Error('tenm.mjs is local-only: it crowns a Lord');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3700));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const resetLord = () => psql(`insert into casino_lord_reigns (kind, user_id, team_id, team_name, balance)
  select 'reset', user_id, team_id, team_name, balance_at_crowning from casino_lord where active;
  update casino_lord set active = false where active`);

const browser = await launch();
try {
  resetLord();
  // Nobody else on the local stack may out-rich the fixtures.
  must(Number(psql(`select coalesce(max(balance), 0) from casino_wallets`)) < 1000000, 'local wallets under 1M');
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  psql(`update teams set team_name = 'Club Vanderbilt' where team_id = ${A.team_id}; update teams set team_name = 'Club Astor' where team_id = ${B.team_id}`);
  const SA = await session(cfg, A), SB = await session(cfg, B);
  await rpcAs(cfg, SA, 'casino_enter'); await rpcAs(cfg, SB, 'casino_enter');
  const bal = (u, n) => psql(`update casino_wallets set balance = ${n} where user_id = '${u.id}'`);
  const { ctx, page } = await newContext(browser, 'iphone');
  await signInFast(cfg, page, A);
  const settle = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await step('A crosses 1,000,000: the full coronation, then the $10M tease', async () => {
    bal(A, 999000);
    bal(A, 1000000);
    must(psql(`select team_id || ':' || moved from casino_lord where active`) === `${A.team_id}:false`, 'A crowned, full coronation');
    await page.goto(cfg.base + 'casino.html');
    await page.locator('.czl-ok').waitFor({ state: 'visible', timeout: 45000 });
    await page.locator('.czl-ok').click();
    await page.getByTestId('casino-tenm-tease').waitFor({ timeout: 45000 });
    const t = await page.getByTestId('casino-tenm-tease-text').textContent();
    must(t === 'Congratulations... but our $10 Million Club plays with real diamonds instead of chips.', t);
    must(/Reach 10,000,000 to enter/.test(await page.getByTestId('casino-tenm-lock').textContent()), 'lock');
    await wait(600);
    await shot(page, 'tenm-01-tease');
    await page.getByTestId('casino-tenm-tease-ok').click();
  });

  await step('B is richer: the crown changes hands (small moment), the statement follows', async () => {
    bal(B, 1200000);
    must(psql(`select team_id || ':' || moved from casino_lord where active`) === `${B.team_id}:true`, 'B took the crown');
    await page.waitForFunction(() => /crown has changed hands/.test(document.querySelector('.cz-toast')?.textContent || ''), null, { timeout: 45000 });
    must(!(await page.locator('.czl-ok').count()), 'no second full coronation');
    await shot(page, 'tenm-02-changed-hands');
    const st = await rpcAs(cfg, SA, 'casino_status');
    must(st.phrase === 'Club Astor is the smartest CFB Genius I have ever met' && st.lord.name === 'Club Astor', st.phrase);
  });

  await step('A reaches 10,000,000: the Club door opens; Picky\'s snooty welcome', async () => {
    bal(A, 10000000);
    must(psql(`select team_id from casino_lord where active`) === String(A.team_id), 'A is richest again');
    await page.reload();
    await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await page.getByTestId('casino-tenm-door').waitFor({ timeout: 45000 });
    // Over 100,000 the Vegas invitation comes too: "Not now" for this test.
    await page.getByTestId('casino-vip-invite').waitFor({ timeout: 8000 }).then(() => page.getByTestId('casino-vip-later').click()).catch(() => {});
    await page.evaluate(() => { window.__czCineHold = 'tenm-greet'; });
    await page.getByTestId('casino-tenm-enter').click();
    await page.locator('[data-testid="casino-cine"][data-scene="tenm-vault"]').waitFor({ timeout: 45000 });
    await wait(1500); await shot(page, 'tenm-03-vault');
    await page.locator('[data-testid="casino-cine"][data-scene="tenm-greet"]').waitFor({ timeout: 45000 });
    await wait(3200);
    must(/Welcome to the \$10 Million Club, Mr\. Vanderbilt\./.test(await page.getByTestId('casino-cine-bubble').textContent()), 'snooty line');
    await shot(page, 'tenm-04-handshake');
    await page.evaluate(() => { window.__czCineHold = ''; window.__czCineNext(); });
    await page.getByTestId('casino-cine-picker').waitFor();
    await wait(600); await shot(page, 'tenm-05-table');
    await page.getByTestId('casino-cine-picker').getByRole('button', { name: 'Slots' }).click();
    await page.locator('body.cz-tenm').waitFor({ timeout: 45000 });
    await page.getByTestId('casino-vip-invite').waitFor({ timeout: 8000 }).then(() => page.getByTestId('casino-vip-later').click()).catch(() => {});
  });

  await step('inside: no chips, the item ladder, the balance in Club terms, no max, 100k minimum', async () => {
    await page.getByTestId('casino-tab-leaderboard').click();   // the room bar lives in the lobby on a phone (b289763)
    await page.getByTestId('casino-tenm-inside').waitFor();
    await page.getByTestId('casino-tab-slots').click();
    await page.locator('.cbet-items').first().waitFor({ timeout: 45000 });
    must((await page.locator('.cbet-items .cbet-item').count()) >= 6, 'six items');
    must(!(await page.locator('.cbet-chips').count()), 'no chips');
    must(/superyacht/.test(await page.getByTestId('casino-tenm-terms').textContent()), 'Club terms');
    const st = await rpcAs(cfg, SA, 'casino_status');
    must(st.diamond.room === 'tenm' && st.diamond.max_bet === null && st.diamond.min_bet === 100000, JSON.stringify(st.diamond).slice(0, 160));
    let e = ''; try { await rpcAs(cfg, SA, 'casino_slots_spin', { p_bet: 50000 }); } catch (x) { e = String(x); }
    must(/smallest bet is a diamond/.test(e), 'min bet: ' + e);
    await page.evaluate(() => document.querySelector('[data-testid="casino-tenm-inside"]')?.scrollIntoView());
    await wait(800);
    await shot(page, 'tenm-06-room');
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:balance', { detail: 99999999 })));
    await wait(1100);
    await shot(page, 'tenm-07-pour');
  });

  await step('leaderboard: $10M Club badge', async () => {
    const rows = await rpcAs(cfg, SA, 'casino_badges');
    must(rows.some(r => r.team_id === A.team_id && r.tenm), 'badge');
  });

  await step('under 10,000,000 the Club closes', async () => {
    bal(A, 9000000);
    await settle();
    await page.waitForFunction(() => /quietly revoked your membership/.test(document.querySelector('.cz-toast')?.textContent || ''), null, { timeout: 45000 });
    await page.waitForLoadState('load');
    await page.locator('body:not(.cz-tenm) #cz-casino').waitFor({ timeout: 45000 });
    await page.getByTestId('casino-tab-leaderboard').click();
    await page.getByTestId('casino-tenm-locked').waitFor({ timeout: 45000 });
    const st = await rpcAs(cfg, SA, 'casino_status');
    must(st.diamond.room === 'main' && st.diamond.max_bet === 50000, 'back to main with the cap');
    let e = ''; try { await rpcAs(cfg, SA, 'casino_room', { p_room: 'tenm' }); } catch (x) { e = String(x); }
    must(/10,000,000/.test(e), 'door shut: ' + e);
  });
  await ctx.close();
} finally {
  try { resetLord(); } catch (e) { log('lord reset failed', e.message); }
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${target})`);
process.exit(fails.length ? 1 : 0);
