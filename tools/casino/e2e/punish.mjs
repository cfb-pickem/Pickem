// tools/casino/e2e/punish.mjs: Picky Punishment on a phone (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/punish.mjs local [--shots DIR]
// Five refills: nothing. The sixth: the screen, over a page that already has its 1,000. "Nah, I'm good" closes it and play goes on; a
// reload, a second phone and the next refills stay quiet; three minutes served closes it with a line; the next night it can come back.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, PHRASE } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch(), u = await makeUser(cfg, 800 + Math.floor(Math.random() * 90)), s = await session(cfg, u);
await rpcAs(cfg, s, 'casino_enter');
sql("update casino_extras_cfg set enabled = (part = 'punish')");
const zero = () => sql(`select casino_apply('${u.id}', 'slots', -balance, '{"bet":1}') from casino_wallets where user_id = '${u.id}' and balance > 0`);
const refill = () => { zero(); return rpcAs(cfg, s, 'casino_broke', { p_phrase: phrase }); };
const phrase = sql('select casino_reload_phrase()') || PHRASE;
const phone = async (vp = { width: 390, height: 664 }) => { const { page } = await newContext(b); await page.setViewportSize(vp); await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); return page; };
const up = p => p.getByTestId('casino-punish').isVisible();
const page = await phone(), T = id => page.getByTestId(id), shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
await page.waitForTimeout(800); if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click();
for (let i = 0; i < 4; i++) await refill();
// the 5th and the 6th by hand, on the page
const byHand = async () => { zero(); await page.reload(); await T('casino-broke-input').waitFor({ timeout: 90000 }); await T('casino-broke-input').fill(phrase); await T('casino-broke-submit').click();
  await page.waitForFunction(() => document.getElementById('cz-broke').hidden && document.getElementById('cz-balance').textContent === '1,000'); await page.waitForTimeout(900); };
// a page that loads at zero asks for the statement on its next minute; nudge it
await page.addInitScript(() => addEventListener('load', () => setTimeout(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, 1200)));
await byHand(); ok(!(await up(page)), 'the 5th refill: nothing');
await byHand(); ok(await T('casino-punish').waitFor({ timeout: 15000 }).then(() => true, () => false), 'the 6th: Picky Punishment');
const words = await T('casino-punish').innerText();
ok(/picky punishment/i.test(words) && /Go talk to your wife for 3 minutes before you try again\./.test(words) && /Nah, I'm good/i.test(words), words.replace(/\s+/g, ' '));
ok(/^2:5\d$|^3:00$/.test(await T('casino-punish-clock').innerText()), `the clock: ${await T('casino-punish-clock').innerText()}`);
ok(await page.evaluate(() => { const r = document.querySelector('[data-testid="casino-punish-skip"]').getBoundingClientRect(), p = document.querySelector('.cpu-say').getBoundingClientRect();
  return r.bottom <= innerHeight && r.height >= 44 && p.top >= 0 && document.querySelector('.cpu').scrollHeight <= innerHeight; }), 'all of it on one screen, the button too');
await shot(page, 'punish-390');
const other = await phone(); await other.waitForTimeout(1500); ok(!(await up(other)), 'a second phone: not again'); await other.context().close();
await T('casino-punish-skip').tap(); await page.waitForTimeout(300);
ok(!(await up(page)) && (await page.locator('#cz-balance').textContent()) === '1,000', 'one tap and it is gone, the 1,000 is there');
const r7 = await refill(); ok(r7.ok && r7.balance === 1000 && !r7.diamond.punish, 'the 7th refill works and is quiet');
await page.reload(); await page.waitForTimeout(2500); ok(!(await up(page)), 'a reload: not again');
for (let i = 8; i <= 12; i++) await refill();
await page.reload(); await page.waitForTimeout(2500); ok(!(await up(page)), 'the 12th: not again');
// the next night, and this time they go
sql(`update casino_broke_nights set night = night - 1 where user_id = '${u.id}'`);
for (let i = 0; i < 6; i++) await refill();
await page.reload(); await T('casino-punish').waitFor({ timeout: 8000 }); ok(true, 'the next night it can show again, after a reload too');
// 2 min 58 s pass (the page reads the wall clock, as after a locked phone)
await page.evaluate(() => { const n = Date.now; Date.now = () => n() + 178000; });
await page.waitForTimeout(700); ok(/^0:0[0-3]$/.test(await T('casino-punish-clock').innerText()), `near the end: ${await T('casino-punish-clock').innerText()}`); await shot(page, 'punish-end');
await page.waitForFunction(() => !document.querySelector('[data-testid="casino-punish"]'), null, { timeout: 6000 }); await page.waitForTimeout(300);
ok(/owe her a dinner/.test(await page.locator('#cz-says').textContent()), `served: ${await page.locator('#cz-says').textContent()}`); await shot(page, 'punish-served');
await page.goto('about:blank');   // or this page takes the next one
// small and wide, still picture for reduced motion
sql(`update casino_broke_nights set shown_at = null where user_id = '${u.id}'`);
const small = await phone({ width: 320, height: 548 }); await small.emulateMedia({ reducedMotion: 'reduce' }); await small.getByTestId('casino-punish').waitFor({ timeout: 8000 }); await shot(small, 'punish-320');
ok(await small.evaluate(() => { const r = document.querySelector('[data-testid="casino-punish-skip"]').getBoundingClientRect(); return r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth && getComputedStyle(document.querySelector('.cpu-wag')).animationName === 'none'; }), '320 px: the button is on screen, nothing moves');
await small.setViewportSize({ width: 1280, height: 800 }); await shot(small, 'punish-1280');
sql("update casino_extras_cfg set enabled = false where part = 'punish'"); sql(`update casino_broke_nights set shown_at = null where user_id = '${u.id}'`);
await small.reload(); await small.waitForTimeout(2000); ok(!(await up(small)), 'switched off: never');
ok(!page._errors.length && !small._errors.length, `page errors: ${[...page._errors, ...small._errors].join(' | ')}`);
await b.close(); process.exit(bad ? 1 : 0);
