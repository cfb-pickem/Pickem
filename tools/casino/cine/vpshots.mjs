// tools/casino/cine/vpshots.mjs: phone screenshots of one full video poker round on the LOCAL stack
// (idle machine, the deal, holds, the draw mid-flip, the result, the win rollup, the double-up flip),
// for eyeballing the machine before and after a change.
//   node tools/casino/cine/vpshots.mjs <outdir> [--base http://127.0.0.1:8817/] [--n 917]
// Needs the local stack + a site copy from tools/casino/e2e/local-site.sh. Never point it at production.
// PW_WS runs the browser on the PC (see e2e/lib.mjs).
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';

const args = process.argv.slice(2);
const out = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
if (!out) { console.error('usage: vpshots.mjs <outdir> [--base url] [--n 917]'); process.exit(2); }
mkdirSync(out, { recursive: true });
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cfg = config('local', opt('--base', 'http://127.0.0.1:8817/'));
const browser = await launch();
const tid = (page, id) => page.getByTestId(id);
try {
  const u = await makeUser(cfg, Number(opt('--n', 917)));
  const { page } = await newContext(browser, 'iphone');
  page.on('pageerror', e => log('pageerror', e.message));
  await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); localStorage.setItem('cz-vp-double', '1'); });
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#poker/vp');
  await page.getByTestId('casino-balance').waitFor({ timeout: 20000 });
  psql(`update casino_wallets set balance = 50000 where user_id = '${u.id}'`);
  for (let i = 0; i < 3; i++) { const w = tid(page, 'casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(300); }
  await page.evaluate(() => document.querySelectorAll('.cv-modal').forEach(m => m.remove()));
  await page.reload();
  await tid(page, 'vp-deal').waitFor({ timeout: 20000 });
  await sleep(1200);
  // the player's view: the game tabs at the top of the screen, the machine under them
  const shot = async name => {
    await page.evaluate(() => {
      const tabs = document.querySelector('.cz-tabs').getBoundingClientRect().bottom;
      scrollBy(0, document.querySelector('.cpk').getBoundingClientRect().top - tabs - 4);
    });
    await page.screenshot({ path: `${out}/${name}.png` });
  };
  await shot('01-idle');
  // play rounds until one wins (to see the rollup and the double up), max 25
  for (let r = 0; r < 25; r++) {
    await tid(page, 'vp-deal').click();
    await sleep(700); if (r === 0) await shot('02-dealing');
    await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    await sleep(2600);
    if (r === 0) await shot('03-dealt');
    // hold any pair or better the cheap way: hold cards whose rank shows twice
    const holds = await page.evaluate(() => {
      const rk = [...document.querySelectorAll('.cpk-slot')].map(s => (s.getAttribute('aria-label') || '').split(' of ')[0]);
      return rk.map((x, i) => (rk.filter(y => y === x).length > 1 ? i : -1)).filter(i => i >= 0);
    });
    for (const i of holds) await tid(page, `vp-card-${i}`).click();
    if (r === 0) await shot('04-held');
    await tid(page, 'vp-draw').click();
    await sleep(900); if (r === 0) await shot('05-drawing');
    await page.waitForFunction(() => {
      const d = document.querySelector('[data-testid="vp-deal"]'), c = document.querySelector('[data-testid="vp-collect"]');
      return (d && !d.hidden && d.offsetParent) || (c && c.offsetParent);
    }, null, { timeout: 20000 });
    if (r === 0) { await sleep(300); await shot('06-result'); }
    if (await tid(page, 'vp-collect').isVisible()) {
      await sleep(400); await shot('07-win');
      await sleep(1500); await shot('08-win-later');
      await tid(page, 'vp-double').click();
      await tid(page, 'vp-double-msg').filter({ hasText: /pick/i }).waitFor({ timeout: 10000 });
      await sleep(2600); await shot('09-double');
      await tid(page, 'vp-card-2').click();
      await sleep(700); await shot('10-double-flip');
      await sleep(1800); await shot('11-double-result');
      if (await tid(page, 'vp-collect').isVisible()) { await tid(page, 'vp-collect').click(); await sleep(2500); await shot('12-collected'); }
      break;
    }
    await sleep(500);
  }
  log('shots in', out);
} finally {
  await cleanup(cfg).catch(() => {});
  await browser.close();
}
