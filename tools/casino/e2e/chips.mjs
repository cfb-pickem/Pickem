// High-roller chips: the bet box chip row follows the room. Main floor keeps
// +10 .. +1K; Vegas gets +1K .. +100K; Evil Picky's goes bigger still. After
// Clear (the 5,000 table minimum) the next chip starts the stack from zero.
// Local stack only (psql sets the room):
//   node tools/casino/e2e/chips.mjs [--base URL] [--team-base 4800] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, session, rpcAs, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4800));
const SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, detail = '') => { if (!ok) fails++; log(ok ? 'PASS' : 'FAIL', what, detail); };

const WANT = {
  main: ['+10', '+50', '+100', '+500', '+1K'],
  vegas: ['+1K', '+5K', '+10K', '+25K', '+100K'],
  evil: ['+5K', '+10K', '+25K', '+100K', '+250K'],
};
// [tab path, bet box selector, amount testid]
const BOXES = [
  [['blackjack'], '.cbj-bet', 'bj-bet-amount', 'bj-solo'],
  [['slots', 'classic'], '.csl-bet', 'slots-bet-amount'],
  [['racing'], '.chr-bet', 'race-bet-amount', 'race-solo'],
];

const browser = await launch();
try {
  for (const [n, room] of [[1, 'main'], [2, 'vegas'], [3, 'evil']]) {
    const A = await makeUser(cfg, n);
    const S = await session(cfg, A);
    await rpcAs(cfg, S, 'casino_enter');
    psql(`update casino_wallets set balance = ${room === 'main' ? 20000 : 400000} where user_id = '${A.id}'`);
    if (room === 'vegas') await rpcAs(cfg, S, 'casino_vip_accept');
    if (room === 'evil') {
      await rpcAs(cfg, S, 'casino_vip_accept');
      psql(`update casino_vip set status = 'evil' where user_id = '${A.id}'`);
      psql(`update casino_wallets set room = 'evil' where user_id = '${A.id}'`);
    }
    const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick', 'cz-cine-evil']) localStorage.setItem(k, '1'); });
    await signInFast(cfg, page, A);
    await page.goto(cfg.base + 'casino.html#leaderboard');
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
    for (let i = 0; i < 3; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
    await page.evaluate(() => document.querySelectorAll('.cv-modal').forEach(m => m.remove()));
    await sleep(800);
    for (const [path, box, amount, sit] of BOXES) {
      await page.getByTestId(`casino-tab-${path[0]}`).click();
      if (path[1]) await page.locator(`[data-panel="${path[0]}"] [data-sub="${path[1]}"]`).click();
      await sleep(900);
      if (sit) { const b = page.getByTestId(sit); if (await b.isVisible().catch(() => false)) { await b.click(); await sleep(1500); } }
      if (path[0] === 'racing') await page.getByTestId('race-horse-1').click();   // the bet panel opens when a horse is picked
      const input = page.getByTestId(amount);
      await input.waitFor({ state: 'visible', timeout: 20000 });
      await sleep(1500);   // the room status poll lands and swaps the chips
      const row = page.locator(`${box} .cbet-chips .cbet-chip`);
      const labels = (await row.allTextContents()).map(t => t.replace(/[^+0-9K]/g, ''));
      check(JSON.stringify(labels) === JSON.stringify(WANT[room]), `[${room}] ${path[0]} chips`, labels.join(' '));
      if (room !== 'main') {
        const clear = page.locator(`${box} [data-act="clear"]`);
        await clear.click();
        check(await input.inputValue() === '5000', `[${room}] ${path[0]} Clear = table minimum`, await input.inputValue());
        await row.filter({ hasText: '25K' }).click();
        check(await input.inputValue() === '25000', `[${room}] ${path[0]} Clear, +25K = 25,000`, await input.inputValue());
        await row.filter({ hasText: '25K' }).click();
        check(await input.inputValue() === '50000', `[${room}] ${path[0]} +25K again = 50,000`, await input.inputValue());
        const w = await page.locator(`${box} .cbet-chips`).evaluate(e => [e.scrollWidth, e.clientWidth]);
        check(w[0] <= w[1], `[${room}] ${path[0]} chip row fits 375px`, `${w[0]} of ${w[1]}px`);
        if (SHOTS && path[0] === 'blackjack') await page.screenshot({ path: `${SHOTS}/chips-${room}-375.png` });
      } else {
        await page.locator(`${box} [data-act="clear"]`).click();
        await row.filter({ hasText: /^\+?100$/ }).first().click().catch(() => row.nth(2).click());
        check(await input.inputValue() === '100', `[main] ${path[0]} Clear, +100 = 100`, await input.inputValue());
      }
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
