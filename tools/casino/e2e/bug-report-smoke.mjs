// tools/casino/e2e/bug-report-smoke.mjs: the live "Report a bug", from a phone to the bug desk and back.
//   node tools/casino/e2e/bug-report-smoke.mjs prod [--shots DIR] [--look]     (--look only opens the form)
// One throwaway "zz" player sends a wish (not a bug, so nothing is paid or fixed) in WebKit and waits for the desk's answer
// on the page. Chromium opens the same sheet. Uses one of the day's checks.
import { chromium, webkit } from 'playwright';
import { config, makeUser, cleanup, signInFast, newContext, noHorizontalScroll, log } from './lib.mjs';

const argv = process.argv.slice(2), arg = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const cfg = config(argv[0], arg('--base')), shots = arg('--shots');
cfg.teamBase = argv[0] === 'prod' ? 9700 : 7700;
const must = (ok, msg) => { if (!ok) throw new Error(msg); log('ok', msg); };
const browsers = [await webkit.launch(), await chromium.launch()];
let failed = null;
try {
  const u = await makeUser(cfg, 1);
  for (const [i, name] of ['webkit', 'chromium'].entries()) {
    const { page } = await newContext(browsers[i], 'iphone');
    await page.addLocatorHandler(page.getByTestId('casino-cine'), o => o.evaluate(e => e.remove()));    // the news plays over everything
    await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'casino.html?r=' + Date.now().toString(36));
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 });
    if (!i) await page.getByTestId('casino-welcome-ok').click();
    await page.getByTestId('casino-bug').click();
    await page.getByTestId('bug-text').waitFor({ state: 'visible' });
    await noHorizontalScroll(page, 'sheet');
    must(await page.getByTestId('bug-send').evaluate(b => { const r = b.getBoundingClientRect(); return r.height >= 44 && r.bottom <= innerHeight; }), `${name}: the form fits a phone`);
    if (!i && !argv.includes('--look')) {
      await page.getByTestId('bug-text').fill('It would be great if the casino had a bingo room some day. Nothing is broken, just an idea.');
      await page.getByTestId('bug-send').click();
      await page.getByText(/Received|Checking/).first().waitFor();
      if (shots) await page.screenshot({ path: `${shots}/live-sent.png` });
      const t0 = Date.now(); let said = '';
      while (!/fair idea/.test(said) && Date.now() - t0 < 240000) {
        await page.waitForTimeout(5000);
        await page.getByTestId('bug-close').click(); await page.getByTestId('casino-bug').click();
        await page.getByTestId('bug-row').waitFor(); said = await page.getByTestId('bug-row').textContent();
      }
      must(/fair idea/.test(said), `the desk answered in ${Math.round((Date.now() - t0) / 1000)} s: ${said}`);
      must(/10,000/.test(await page.getByTestId('casino-balance').textContent()), 'and paid nothing');
    }
    if (shots) await page.screenshot({ path: `${shots}/live-${name}.png` });
    must(!page._errors.length, `${name}: no page errors ${page._errors.join(' | ')}`);
  }
} catch (e) { failed = e; } finally {
  for (const b of browsers) await b.close();
  log('cleanup:', await cleanup(cfg));
}
if (failed) { console.error(failed); process.exit(1); }
log('BUG REPORT SMOKE PASSED');
