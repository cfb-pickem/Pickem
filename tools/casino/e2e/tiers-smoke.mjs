// tools/casino/e2e/tiers-smoke.mjs: the tower, the prize windows and no tax for somebody who isn't rich, on the live site,
// with one throwaway player who never bets (removed at the end).
//   node tools/casino/e2e/tiers-smoke.mjs prod|local [--shots DIR]
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target);
cfg.teamBase = target === 'local' ? 3800 : 9800;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u);
  await rpcAs(cfg, s, 'casino_enter');
  const v = await rpcAs(cfg, s, 'casino_prizes');
  ok(v.tower && v.prizes && v.ladder && v.odds === 1500 && v.shelf.length === 8, 'on: tower, prizes, ladder');
  ok(!v.tax?.notice && !v.tax?.bill, 'no tax on somebody with 10,000');
  const { page } = await newContext(b, 'iphone'); await signInFast(cfg, page, u);
  const T = id => page.getByTestId(id), shot = async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); };
  await page.goto(cfg.base + 'casino.html'); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(1500); if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click();
  await T('tower-line').waitFor({ timeout: 20000 }); await page.waitForTimeout(2500); await page.evaluate(() => scrollTo(0, 0)); await shot('live-tower');
  await T('tower-line').tap(); ok(/1 in 1,500/.test(await T('prize-odds').textContent()), 'the odds on the window'); await page.waitForTimeout(1500); await shot('live-prize'); await T('prize-close').tap();
  await T('tower-club100').tap({ position: { x: 60, y: 8 } }); ok(/100,000,000/.test(await T('tower-far').textContent()), 'how far away the top floor is'); await shot('live-floor'); await T('tower-close').tap();
  ok(!(await T('tax-paper').count()), 'no tax pop-up');
  await noHorizontalScroll(page, 'lobby'); ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.message || e).slice(0, 400)); } finally { console.log(await cleanup(cfg)); await b.close(); }
process.exit(bad ? 1 : 0);
