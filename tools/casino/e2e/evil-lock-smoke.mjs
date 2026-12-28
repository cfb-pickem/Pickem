// tools/casino/e2e/evil-lock-smoke.mjs: the Evil Picky's lock on the live site, with one throwaway player (removed at the end, its lock too).
//   node tools/casino/e2e/evil-lock-smoke.mjs prod|local [--shots DIR]
// Armed through the real tool, caught at a spin on the page (refused: no chips move), scene, pop-up, room, refused everywhere else, out by kidnapping Mrs. Picky. 1 hour, no text.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config(argv[0] || 'local'); cfg.teamBase = 9860;
const shots = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null, root = new URL('../../..', import.meta.url).pathname;
const tool = (...a) => execFileSync('bash', [`${root}tools/casino/evil-lock.sh`, ...a], { encoding: 'utf8', env: { ...process.env, ...(cfg.target === 'local' ? { LOCK_DB: process.env.CASINO_PG } : {}), WHY: 'A test.', SAY: 'Only a test.' } });
const must = (ok, m) => { if (!ok) throw new Error(m); };
let ok = false; const browser = await launch();
try {
  const A = await makeUser(cfg, 1), S = await session(cfg, A); await rpcAs(cfg, S, 'casino_enter');
  tool('arm', A.name, `smoke-${Date.now()}`, '1'); tool('offer', A.name);
  must(!/evil_lock|"lock"/.test(JSON.stringify(await rpcAs(cfg, S, 'casino_status'))), 'armed: nothing to see');
  const { page } = await newContext(browser, 'iphone'); await signInFast(cfg, page, A);
  await page.goto(`${cfg.base}casino.html?n=${Date.now()}#slots`);
  await page.waitForFunction(() => { const b = document.querySelector('[data-testid="slots-spin"]'); return b && !b.disabled && b.offsetParent; }, null, { timeout: 60000 });
  await page.waitForTimeout(1500); await page.getByTestId('slots-spin').click();
  await page.locator('[data-cine="cz-cine-evil-lock"]').waitFor({ timeout: 20000 });
  await page.getByTestId('casino-evil-lock').waitFor({ timeout: 40000 }); await page.waitForTimeout(900); if (shots) await page.screenshot({ path: `${shots}/live-card.png` });
  log('PASS caught on the page:', (await page.locator('.cv-modal.is-lock .cv-card').innerText()).replace(/\s+/g, ' '));
  await page.getByTestId('casino-evil-lock-ok').click();
  await page.getByTestId('casino-kidnap').waitFor({ timeout: 30000 });
  const d = await rpcAs(cfg, S, 'casino_status'); must(d.balance === 10000 && d.diamond.room === 'evil' && d.diamond.vip.lock.seen, 'inside, 10,000 as before');
  let e = ''; try { await rpcAs(cfg, S, 'casino_room', { p_room: 'main' }); } catch (x) { e = String(x); } must(/can't leave/.test(e), 'the door: ' + e);
  await page.getByTestId('casino-kidnap-no').click(); await page.goto(`${cfg.base}casino.html?kidnap&n=${Date.now()}`);   // Picky's link
  await page.getByTestId('casino-kidnap-yes').click({ timeout: 60000 });
  await page.getByTestId('casino-kidnap-out').waitFor({ timeout: 30000 }); await page.waitForTimeout(1200); if (shots) await page.screenshot({ path: `${shots}/live-hideout.png` });
  await page.getByTestId('casino-kidnap-done').click();
  await page.waitForFunction(() => !document.body.classList.contains('cz-evil') && !document.querySelector('.cv-cine'), null, { timeout: 30000 });
  must((await rpcAs(cfg, S, 'casino_status')).balance === 10000, 'no chips moved');
  must((await rpcAs(cfg, S, 'casino_status')).diamond.room === 'main', 'let out'); await rpcAs(cfg, S, 'casino_room', { p_room: 'main' });
  ok = true; log('PASS evil lock smoke', cfg.target);
} catch (e) { log('FAIL evil lock smoke', String(e?.message || e)); } finally { await browser.close(); log('cleanup:', await cleanup(cfg)); }
process.exit(ok ? 0 : 1);
