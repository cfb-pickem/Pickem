// tools/casino/e2e/pace.mjs: rounds reveal at a readable pace (Charlie,
// 2026-12-12: "it goes too fast when you bet, you don't get to see the result").
// LOCAL ONLY: stacks blackjack shoes through psql.
//
//   node tools/casino/e2e/pace.mjs [--base URL] [--team-base 3800]
//
//  - blackjack: the dealer's cards come one at a time, the result line and the
//    header balance wait for the last card, and 5 s later the result and every
//    card are still on the felt
//  - video poker: the draw flips one card at a time; result up after the flips,
//    still up 5 s later
//  - the bet box: bet 50,000, go broke, the reload brings 1,000 -> the box shows 1,000
//  - Rebet brings back the last bet, 2x doubles it, both fit the wallet
// Every user it creates is removed at the end.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3800));
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const balText = page => page.evaluate(() => Number((document.querySelector('[data-testid="casino-balance"]')?.textContent || '').replace(/\D/g, '')));

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  const bal = n => psql(`update casino_wallets set balance = ${n} where user_id = '${A.id}'`);
  const { ctx, page } = await newContext(browser, 'iphone');
  await signInFast(cfg, page, A);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  for (let i = 0; i < 2; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
  await page.getByTestId('casino-tab-blackjack').click();
  await page.getByTestId('bj-solo').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 15000 });
  const settle = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await step('blackjack: dealer draws one at a time, result + balance after the last card, still up 5 s later', async () => {
    bal(10000); await settle(); await sleep(600);
    const prev = await page.evaluate(() => document.querySelector('.cbj').dataset.hand);
    // you 10+8 = 18; dealer 6+5, then draws 2, 3, 4 = 20: three dealer draws after you stand
    psql(`select casino_bj_place('${A.id}', 1000, array[9, 5, 7, 4, 1, 2, 3])`);
    await page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 65000 });   // dealt behind the page's back: its next check-in
    await page.waitForFunction(() => !document.querySelector('[data-testid="bj-stand"]').disabled, null, { timeout: 8000 });
    const before = await balText(page);
    await page.getByTestId('bj-stand').click();
    // watch the felt: the result line must not show while a card is still landing
    const seen = await page.evaluate(() => new Promise(done => {
      const t0 = performance.now(); const log = [];
      const tick = () => {
        // a card counts once its deal / flip animation has landed
        const cards = [...document.querySelectorAll('.cbj-dcards .cbj-card')].filter(c => c.getAnimations().every(a => a.playState === 'finished')).length;
        const result = (document.querySelector('[data-testid="bj-result"]').textContent || '').trim();
        const flying = [...document.querySelectorAll('.cbj-dcards .cbj-card, .cbj-hands .cbj-card')]
          .some(c => c.getAnimations().some(a => a.playState === 'running' || a.currentTime < (a.effect.getComputedTiming().endTime || 0)));
        const bal = Number((document.querySelector('[data-testid="casino-balance"]')?.textContent || '').replace(/\D/g, ''));
        log.push({ t: Math.round(performance.now() - t0), cards, result, flying, bal });
        if (result && performance.now() - t0 > 1500) { done(log); return; }
        if (performance.now() - t0 > 12000) { done(log); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }));
    const firstResult = seen.find(x => x.result);
    must(firstResult, 'a result line came up');
    must(firstResult.cards === 5, `all five dealer cards down before the result (${firstResult.cards})`);
    must(!seen.some(x => x.result && x.flying), 'no result while a card was still landing');
    const counts = [...new Set(seen.map(x => x.cards))];
    must(counts.length >= 3, `the dealer's draws came one by one (${counts.join(' -> ')})`);
    must(firstResult.t >= 3 * 400, `the dealer's three draws took time (${firstResult.t} ms)`);
    must(firstResult.bal === before, `header balance unchanged when the result first shows (${firstResult.bal} vs ${before})`);
    must(/Dealer wins -1,000/.test(firstResult.result), `result line (${firstResult.result})`);
    await sleep(5000);
    const later = await page.evaluate(() => ({ result: document.querySelector('[data-testid="bj-result"]').textContent.trim(),
      d: document.querySelectorAll('.cbj-dcards .cbj-card').length, me: document.querySelectorAll('.cbj-hands .cbj-card').length }));
    must(/Dealer wins -1,000/.test(later.result) && later.d === 5 && later.me === 2, `still up 5 s later (${JSON.stringify(later)})`);
    must(await balText(page) === before, `balance after the reveal (${await balText(page)} vs ${before})`);
  });

  await step('the bet box: bet 50,000, go broke, the reload brings 1,000 -> the box shows 1,000', async () => {
    bal(50000); await settle(); await sleep(600);
    const box = page.getByTestId('bj-bet-amount');
    await box.fill('50000'); await box.dispatchEvent('change');
    must(await box.inputValue() === '50000', 'bet set to 50,000');
    const prev = await page.evaluate(() => document.querySelector('.cbj').dataset.hand);
    await page.getByTestId('bj-deal').click();
    await page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 8000 });
    // play it out: stand until the hand settles, whatever the shoe gave
    for (let i = 0; i < 6; i++) {
      const done = await page.evaluate(() => !!document.querySelector('[data-testid="bj-result"]').textContent.trim());
      if (done) break;
      const can = await page.evaluate(() => !document.querySelector('[data-testid="bj-stand"]').disabled);
      if (can) await page.getByTestId('bj-stand').click();
      await sleep(900);
    }
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 15000 });
    // broke (whatever happened at the table), then the reload
    bal(0); await settle(); await sleep(800);
    const broke = page.getByTestId('casino-broke');
    if (await broke.isVisible().catch(() => false)) await page.evaluate(() => { document.getElementById('cz-broke').hidden = true; });
    bal(1000); await settle();
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-bet-amount"]').value === '1000', null, { timeout: 5000 })
      .catch(async () => { throw new Error(`bet box shows ${await box.inputValue()}, want 1000`); });
    bal(30000); await settle();
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-bet-amount"]').value === '30000', null, { timeout: 5000 })
      .catch(async () => { throw new Error(`bet box shows ${await box.inputValue()} at 30,000, want 30000`); });
  });

  await step('Rebet and 2x: the last bet back, then doubled (fit to the wallet)', async () => {
    bal(20000); await settle(); await sleep(600);
    const box = page.getByTestId('bj-bet-amount');
    await box.fill('300'); await box.dispatchEvent('change');
    const prev = await page.evaluate(() => document.querySelector('.cbj').dataset.hand);
    await page.getByTestId('bj-deal').click();
    await page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 8000 });
    for (let i = 0; i < 8; i++) {
      if (await page.evaluate(() => !!document.querySelector('[data-testid="bj-result"]').textContent.trim())) break;
      if (await page.evaluate(() => !document.querySelector('[data-testid="bj-stand"]').disabled)) await page.getByTestId('bj-stand').click();
      await sleep(900);
    }
    await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 15000 });
    await box.fill('50'); await box.dispatchEvent('change');
    await page.getByTestId('bj-bet-rebet').click();
    must(await box.inputValue() === '300', `Rebet shows the last bet (${await box.inputValue()})`);
    await page.getByTestId('bj-bet-double').click();
    must(await box.inputValue() === '600', `2x doubles it (${await box.inputValue()})`);
    bal(450); await settle();
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-bet-amount"]').value === '450', null, { timeout: 5000 })
      .catch(async () => { throw new Error(`short wallet: box shows ${await box.inputValue()}, want 450`); });
    await page.getByTestId('bj-bet-double').click();
    must(await box.inputValue() === '450', `2x never past the wallet (${await box.inputValue()})`);
  });

  await step('video poker: the draw flips one card at a time, result after the flips, still up 5 s later', async () => {
    bal(10000); await settle();
    await page.getByTestId('casino-tab-poker').click();
    await page.locator('[data-sub="vp"]').click();
    const deal = page.getByTestId('vp-deal');
    await deal.waitFor({ timeout: 15000 });
    await deal.click();
    const draw = page.getByTestId('vp-draw');
    await draw.waitFor({ state: 'visible', timeout: 10000 });
    await sleep(2600);
    await draw.click();
    const seen = await page.evaluate(() => new Promise(done => {
      const t0 = performance.now(); const log = [];
      const tick = () => {
        const result = (document.querySelector('[data-testid="vp-result"]')?.textContent || '').trim();
        const flying = [...document.querySelectorAll('.cpk-card')].some(c => c.getAnimations().some(a => a.playState === 'running'));
        log.push({ t: Math.round(performance.now() - t0), result, flying });
        if ((result && performance.now() - t0 > 600) || performance.now() - t0 > 8000) { done(log); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }));
    const first = seen.find(x => x.result);
    must(first, 'a result came up');
    must(!seen.some(x => x.result && x.flying), 'no result while a card was still flipping');
    must(first.t >= 1500, `five fresh cards flip one at a time (${first.t} ms to the result)`);
    await sleep(5000);
    const later = await page.evaluate(() => ({ result: (document.querySelector('[data-testid="vp-result"]')?.textContent || '').trim(),
      cards: [...document.querySelectorAll('.cpk-card')].filter(c => c.offsetParent && c.textContent.trim()).length }));
    must(later.result === first.result && later.cards === 5, `still up 5 s later (${JSON.stringify(later)} vs ${first.result})`);
  });
  await ctx.close();
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (local)`);
process.exit(fails.length ? 1 : 0);
