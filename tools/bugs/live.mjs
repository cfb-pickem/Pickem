// tools/bugs/live.mjs: is the live site healthy? Before and after every automatic fix (tools/bugs/desk.py).
//   node live.mjs prod | local --base URL
// Signed out: every public page draws with no page error. Then one throwaway "zz" player opens every casino tab. No bets.
import { config, makeUser, cleanup, signInFast, newContext, launch } from './lib.mjs';
const target = process.argv[2], at = process.argv.indexOf('--base');
const cfg = config(target, at > 0 ? process.argv[at + 1] : undefined);
cfg.teamBase = target === 'prod' ? 9800 : 7800;
const bad = [], fresh = `?r=${Date.now().toString(36)}`;
const browser = await launch();
try {
  const { page } = await newContext(browser, 'iphone');
  await page.addLocatorHandler(page.getByTestId('casino-cine'), o => o.evaluate(e => e.remove()));    // the casino's news is not a fault
  const errs = []; let where = '';
  page.on('pageerror', e => errs.push(`${where}: ${String(e).slice(0, 160)}`));
  if (target === 'prod') for (const p of ['index.html', 'stats.html', 'cfb-genius.html', 'bowlmania.html']) {
    where = p;
    const r = await page.goto(cfg.base + p + fresh, { timeout: 30000 });
    if (!r.ok()) bad.push(`${p}: ${r.status()}`);
    await page.locator('#site-nav nav').waitFor({ timeout: 20000 }).catch(() => bad.push(`${p}: no menu`));
    await page.waitForTimeout(1500);
  }
  const u = await makeUser(cfg, 1);
  where = 'sign in'; await signInFast(cfg, page, u);
  where = 'casino'; await page.goto(cfg.base + 'casino.html' + fresh, { timeout: 30000 });
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByTestId('casino-welcome-ok').click({ timeout: 15000 });
  if (!/10,000/.test(await page.getByTestId('casino-balance').textContent())) bad.push('casino: wrong welcome balance');
  for (const t of ['blackjack', 'slots', 'tables', 'poker', 'racing', 'sportsbook', 'leaderboard']) {
    where = t;
    await page.getByTestId(`casino-tab-${t}`).click({ timeout: 10000 });
    const panel = page.locator(`[data-panel="${t}"]`);
    await page.waitForFunction(k => { const x = document.querySelector(`[data-panel="${k}"]`); return x && !x.hidden && x.innerText.trim().length > 40 && !/Dealing you in/.test(x.innerText); }, t, { timeout: 20000 }).catch(() => bad.push(`${t}: empty`));
    if (/closed for repairs/i.test(await panel.innerText())) bad.push(`${t}: closed for repairs`);
  }
  bad.push(...errs);
} catch (e) { bad.push(String(e.message || e).split('\n')[0]); } finally {
  await browser.close();
  await cleanup(cfg).catch(e => console.log('cleanup:', String(e).slice(0, 200)));
}
console.log(bad.length ? 'UNHEALTHY ' + bad.join(' | ') : 'HEALTHY');
process.exit(bad.length ? 1 : 0);
