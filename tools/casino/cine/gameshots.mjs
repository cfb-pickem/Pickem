// tools/casino/cine/gameshots.mjs: phone frames of the table-game animations (slots reels, roulette ball,
// craps throw, blackjack deal, jackpot party) on the LOCAL stack, for eyeballing motion quality.
//   node tools/casino/cine/gameshots.mjs <outdir> [--base http://127.0.0.1:8797/] [--only slots,roulette,...]
// Needs the local stack + a site copy from tools/casino/e2e/local-site.sh. Never point it at production.
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';

const args = process.argv.slice(2);
const out = args[0];
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const only = (opt('--only') || 'slots,roulette,craps,blackjack,jackpot').split(',');
if (!out) { console.error('usage: gameshots.mjs <outdir> [--base url] [--only a,b]'); process.exit(2); }
mkdirSync(out, { recursive: true });

const cfg = config('local', opt('--base') || 'http://127.0.0.1:8797/');
const browser = await launch();
// Virtual clock: every CSS/WAAPI animation is paused and seeked to t, so a slow box still gets evenly spaced
// frames (canvas particles run on rAF in real time and are not seekable; they show as they are).
async function film(page, name, sel, ms, every = 50) {
  const target = sel ? page.locator(sel).first() : page;
  if (sel) await target.scrollIntoViewIfNeeded();
  await page.evaluate(() => { window.__vc = { t: 0, m: new Map() }; });
  for (let t = 0, i = 0; t <= ms; t += every, i++) {
    await page.evaluate(t => {
      const vc = window.__vc; vc.t = t;
      for (const a of document.getAnimations()) {
        if (!vc.m.has(a)) { a.pause(); vc.m.set(a, { c0: Number(a.currentTime) || 0, born: t }); }
        const r = vc.m.get(a); a.currentTime = r.c0 + (t - r.born);
      }
    }, t);
    await target.screenshot({ path: `${out}/${name}-${String(i).padStart(3, '0')}.png`, scale: 'css', animations: 'allow' });
  }
  await page.evaluate(() => { for (const a of document.getAnimations()) { try { a.finish(); } catch { a.play(); } } });
}
const click = (page, id) => page.evaluate(id => document.querySelector(`[data-testid="${id}"]`).click(), id);
try {
  const u = await makeUser(cfg, 71);
  const { page } = await newContext(browser, 'iphone');
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html');
  await page.getByTestId('casino-balance').waitFor({ timeout: 20000 });
  const ok = page.getByTestId('jackpot-win-ok');
  const dismiss = async () => { if (await ok.isVisible().catch(() => false)) await ok.click(); };
  const welcome = page.getByTestId('casino-welcome-ok');
  await welcome.waitFor({ timeout: 6000 }).then(() => welcome.click()).catch(() => {});
  if (only.includes('slots')) {
    await page.getByTestId('casino-tab-slots').click();
    await page.getByTestId('slots-bet-amount').fill('50'); await page.getByTestId('slots-bet-amount').dispatchEvent('change');
    await page.waitForFunction(() => !document.querySelector('[data-testid="slots-spin"]').disabled);
    await click(page, 'slots-spin');
    await page.waitForFunction(() => document.getAnimations().length > 2);
    await film(page, 'slots', '.csl-window', 2800, 60);
    await dismiss();
  }
  if (only.includes('roulette')) {
    await page.getByTestId('casino-tab-tables').click();
    await page.locator('.crl-c[data-x="17"]').first().click();
    await click(page, 'roulette-spin');
    await page.waitForFunction(() => document.querySelector('.crl.cam-on'));   // the close-up (rAF-driven, shot in real time)
    await film(page, 'roulette', '.crl-view', 6000, 110);
  }
  if (only.includes('craps')) {
    await page.getByTestId('casino-tab-tables').click();
    await page.getByTestId('tables-mode-craps').click();
    await page.getByTestId('craps-pass').waitFor({ timeout: 15000 });
    await click(page, 'craps-pass');
    await click(page, 'craps-roll');
    await page.waitForFunction(() => document.querySelector('.ccr-stick').getAnimations().length);
    await film(page, 'craps', '.ccr-pit', 3200, 80);
  }
  if (only.includes('blackjack')) {
    await page.getByTestId('casino-tab-blackjack').click();
    await page.getByTestId('bj-solo').click();
    await page.waitForFunction(() => { const d = document.querySelector('[data-testid="bj-deal"]'); return d && !d.disabled && d.offsetParent; }, null, { timeout: 30000 });
    await page.getByTestId('bj-bet-amount').fill('20'); await page.getByTestId('bj-bet-amount').dispatchEvent('change');
    await click(page, 'bj-deal');
    await page.waitForSelector('.cbj-card');
    await film(page, 'blackjack', '.cbj-area', 900, 45);
  }
  if (only.includes('jackpot')) {
    await page.evaluate(async () => {
      const m = await import(new URL('js/casino/jackpot.js', location.href).href);
      m.celebrate([{ tier: 'grand', name: 'Grand', amount: 250000, how: 'line' }]);
    });
    await film(page, 'jackpot', null, 1200, 100);
    await page.waitForTimeout(400); await page.screenshot({ path: `${out}/jackpot-live.png`, scale: 'css' });
    await dismiss();
  }
  if (page._errors.length) log('page errors:', page._errors.slice(0, 5).join(' | '));
  log('frames in', out);
} finally {
  await cleanup(cfg).catch(() => {});
  await browser.close();
}
