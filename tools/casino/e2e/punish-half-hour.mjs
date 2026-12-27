// tools/casino/e2e/punish-half-hour.mjs: Picky Punishment after half an hour straight, on a phone (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/punish-half-hour.mjs local [--shots DIR]
// Real spins and a real hand; only the clock's start is moved back. 29 minutes: nothing. 30: after the reels stop, not before. A hand that's
// open is played out first. A second phone, a reload and the next bet after it are quiet. The bet pays the same.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch(), u = await makeUser(cfg, 700 + Math.floor(Math.random() * 90)), s = await session(cfg, u);
await rpcAs(cfg, s, 'casino_enter');
sql("update casino_extras_cfg set enabled = (part = 'punish')");
// been at it this long, last bet just now
const began = min => sql(`update casino_play_streaks set started_at = now() - interval '${min} minutes', last_at = now() where user_id = '${u.id}'`);
const due = async () => (await rpcAs(cfg, s, 'casino_status')).diamond.punish;
const phone = async hash => { const { page } = await newContext(b); await page.setViewportSize({ width: 390, height: 664 }); await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}${hash}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); await page.waitForTimeout(800);
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click(); return page; };
const page = await phone('#slots/classic'), T = id => page.getByTestId(id), up = p => p.getByTestId('casino-punish').isVisible();
const shot = async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); };
const rest = () => page.waitForFunction(() => !document.querySelector('[data-testid="slots-spin"]').disabled, null, { timeout: 20000 });
const spin = async () => { await rest(); await T('slots-spin').click(); };
await T('slots-spin').waitFor({ timeout: 20000 });
await spin(); await rest(); ok(sql(`select count(*) from casino_play_streaks where user_id = '${u.id}' and last_at > now() - interval '1 minute'`) === '1', 'a spin starts the clock');
began(28); await spin(); await rest(); await page.waitForTimeout(1500); ok(!(await up(page)) && !(await due()), '28 minutes: nothing');
began(31); await spin();
const early = await page.evaluate(async () => { for (;;) { const spinning = document.querySelector('[data-testid="slots-spin"]').disabled, seen = !!document.querySelector('.cpu'); if (seen) return spinning; if (!spinning) return false; await new Promise(r => setTimeout(r, 20)); } });
ok(!early, 'never over a spin');
await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
ok(await T('casino-punish').waitFor({ timeout: 70000 }).then(() => true, () => false), '31 minutes: Picky Punishment, once the reels stop');
const words = (await T('casino-punish').innerText()).replace(/\s+/g, ' ');
ok(/You've been at it for half an hour straight\. Go talk to your wife for 3 minutes\./.test(words) && /Nah, I'm good/i.test(words) && /[23]:\d\d/.test(words), words);
ok(await page.evaluate(() => { const r = document.querySelector('[data-testid="casino-punish-skip"]').getBoundingClientRect(); return r.bottom <= innerHeight && r.height >= 44 && document.querySelector('.cpu').scrollHeight <= innerHeight; }), 'all of it on one screen');
await page.waitForTimeout(400); await shot('half-hour-390');
const other = await phone('#slots/classic'); await other.waitForTimeout(2000); ok(!(await up(other)), 'a second phone: not again'); await other.context().close();
const bal = (await rpcAs(cfg, s, 'casino_status')).balance;
await T('casino-punish-skip').click(); await page.waitForTimeout(300); ok(!(await up(page)) && Number((await page.locator('#cz-balance').textContent()).replace(/\D/g, '')) === bal, 'gone in one tap, the balance is the same');
await spin(); await rest(); await page.waitForTimeout(1500); ok(!(await up(page)) && !(await due()), 'the next spin works and is quiet');
began(31); await spin(); await rest(); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(3000); ok(!(await up(page)) && !(await due()), 'another half hour the same day: nothing');
await page.goto('about:blank');
sql(`update casino_play_streaks set shown_at = shown_at - interval '1 day', started_at = now() where user_id = '${u.id}'`);   // the next day, from zero
// a hand that's open is played out first
const bj = await phone('#blackjack'), B = id => bj.getByTestId(id);
await B('bj-solo').click(); await B('bj-deal').waitFor({ timeout: 20000 });
let open = false;
for (let i = 0; i < 6 && !open; i++) {   // a natural ends by itself: deal again
  await bj.waitForFunction(() => { const d = document.querySelector('[data-testid="bj-deal"]'); return d && d.offsetWidth && !d.disabled; }, null, { timeout: 40000 }); began(20); await B('bj-deal').click();
  open = await bj.waitForFunction(() => { const n = document.querySelector('[data-testid="bj-no-insurance"]'); if (n?.offsetWidth && !n.disabled) n.click(); const x = document.querySelector('[data-testid="bj-stand"]'); return x && x.offsetWidth && !x.disabled; }, null, { timeout: 12000, polling: 200 }).then(() => true, () => false);
}
ok(open, 'a blackjack hand is open'); began(31);
await bj.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await bj.waitForTimeout(3000);
ok(!(await up(bj)) && !(await due()) && (await rpcAs(cfg, s, 'casino_punish_take')) === null, 'in the middle of a hand: nothing, and nobody can ask for it');
if (SHOTS) await bj.screenshot({ path: `${SHOTS}/half-hour-hand.png` });
await B('bj-stand').click();
ok(await B('casino-punish').waitFor({ timeout: 90000 }).then(() => true, () => false), 'the hand is over: now it comes');
if (SHOTS) await bj.screenshot({ path: `${SHOTS}/half-hour-after-hand.png` });
await bj.evaluate(() => { const n = Date.now; Date.now = () => n() + 181000; }); await B('casino-punish').waitFor({ state: 'detached', timeout: 5000 });
ok(!(await due()), 'served: not due again'); await bj.reload(); await bj.waitForTimeout(3000); ok(!(await up(bj)), 'a reload: not again');
ok(!page._errors.length && !bj._errors.length, `page errors: ${[...page._errors, ...bj._errors].join(' | ')}`);
await b.close(); process.exit(bad ? 1 : 0);
