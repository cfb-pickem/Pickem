// Regression (2026-12-10 bug hunt): sign-in honors ?next=<page>.html (casino sends
// logged-out members there and they come back), ignores anything else, and a
// non-commissioner on commissioner.html can still use the site nav (menu, Sign out).
//   node tools/casino/e2e/signin-next.mjs local|prod
import { config, makeUser, cleanup, newContext, launch, log } from './lib.mjs';
const cfg = config(process.argv[2] || 'local');
cfg.teamBase = cfg.target === 'local' ? 2950 : 9850;
const browser = await launch();
let bad = 0;
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) bad++; };
try {
  const u = await makeUser(cfg, 1);
  for (const [next, want] of [['casino.html', /\/casino\.html$/], ['https://evil.example/x.html', /\/index\.html$/], ['../x.html', /\/index\.html$/]]) {
    const { ctx, page } = await newContext(browser, 'iphone');
    await page.goto(cfg.base + 'signin.html?next=' + encodeURIComponent(next));
    await page.fill('#email_pw', u.email); await page.fill('#password', u.password);
    await page.click('#pw-submit');
    let landed = '';
    try { await page.waitForURL(u => !/signin\.html/.test(String(u)), { timeout: 20000 }); } catch {}
    landed = page.url();
    if (!want.test(new URL(page.url()).pathname)) landed += ' :: ' + (await page.locator('body').innerText().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ');
    check(want.test(new URL(page.url()).pathname), `next=${next} -> ${landed}`);
    if (next === 'casino.html') {
      await page.goto(cfg.base + 'commissioner.html');
      await page.waitForTimeout(3000);
      const dis = await page.evaluate(() => [...document.querySelectorAll('#site-nav button')].filter(b => b.disabled).length);
      const n = await page.evaluate(() => document.querySelectorAll('#site-nav button').length);
      check(n > 0 && dis === 0, `commissioner.html nav buttons usable for a non-commissioner (${n} buttons, ${dis} disabled)`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  log(await cleanup(cfg));
}
process.exit(bad ? 1 : 0);
