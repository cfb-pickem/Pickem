// tools/casino/e2e/sports-smoke.mjs: the Sports tab on the real site, prod-safe. A throwaway "zz" player taps a price and
// looks at the slip. It never presses Bet, and any bet call fails the run. The player is removed afterwards.
//   [PW_BROWSER=webkit] node tools/casino/e2e/sports-smoke.mjs prod [--n 1] [--shots dir]
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, launch } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config(process.argv[2] || 'local', arg('--base')), shots = arg('--shots'), n = Number(arg('--n', 1));
cfg.teamBase = 9700 + n * 10;
let fails = 0;
const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) fails++; };
const browser = await launch();
try {
  const u = await makeUser(cfg, 1);
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  for (const [vp, w, h] of [['iphone', 390, 844], ['desktop', 1280, 800]]) {
    const { ctx, page } = await newContext(browser, vp);
    let bets = 0;
    await page.route(/casino_(sports|title|mkt)\w*_bet/, r => { bets++; return r.abort(); });
    await page.setViewportSize({ width: w, height: h });
    await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}casino.html#sportsbook`);
    // whatever greets a new player (the arrest scene plays once for everybody, the welcome card): skipped like a person would
    for (let i = 0; i < 25 && !(await page.locator('.csb-o').count() && !(await page.locator('.cv-cine, .cz-modal:not([hidden])').count())); i++) {
      await page.evaluate(() => { const b = [...document.querySelectorAll('.cv-cine button, .cz-modal:not([hidden]) button')].filter(x => x.offsetWidth); (b.find(x => /skip|later/i.test(x.innerText)) || b[0])?.click(); });
      await page.waitForTimeout(500);
    }
    const price = page.locator('[data-testid="sports-game"] .csb-o:not(.is-off)').first();
    await price.click({ timeout: 12000 });
    const go = page.getByTestId('sports-place');
    await go.waitFor({ timeout: 5000 });
    const free = await go.evaluate(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && innerHeight - r.bottom; });
    ok(free !== false && !(await go.isDisabled()) && /bet 100/i.test(await go.innerText()), `${vp}: one tap on a price, and "${await go.innerText()}" is ready (${free} px from the bottom)`);
    if (shots) await page.screenshot({ path: `${shots}/smoke-${process.env.PW_BROWSER || 'chromium'}-${vp}.png` });
    // a second game: one parlay or two singles, never sent
    const card = await page.locator('.csb-o[aria-pressed="true"]').first().getAttribute('data-g');
    await page.locator(`[data-testid="sports-game"] .csb-o:not(.is-off):not([data-g="${card}"])`).first().evaluate(b => b.click());
    ok(/^parlay [+-]\d/i.test(await page.getByTestId('sports-how-parlay').innerText()), `${vp}: two games: ${await page.getByTestId('sports-how-parlay').innerText()}`);
    await page.getByTestId('sports-how-singles').click();
    ok(/place 2 bets: 200/i.test(await go.innerText()), `${vp}: or ${await go.innerText()}`);
    if (shots) await page.screenshot({ path: `${shots}/smoke-${process.env.PW_BROWSER || 'chromium'}-${vp}-two.png` });
    const live = page.locator('.csb-o[data-live]');
    console.log(`${vp}: ${await live.count()} live prices on this board, ${await page.locator('.csb-o:not(.is-off)').count()} prices in all`);
    ok(!bets && !page._errors.length, `${vp}: no bet sent, no page errors ${page._errors.slice(0, 2).join(' | ')}`);
    await ctx.close();
  }
  const cash = await rpcAs(cfg, await session(cfg, u), 'casino_cash_state');   // only looks: a new player has nothing to cash out
  ok(cash.on === true && Array.isArray(cash.tickets) && !cash.tickets.length, `cash out is ${cash.on ? 'on' : 'off'}`);
} catch (e) { console.log('FAIL', e.message.slice(0, 500)); fails++; }
finally { await browser.close(); console.log(await cleanup(cfg)); }
process.exit(fails ? 1 : 0);
