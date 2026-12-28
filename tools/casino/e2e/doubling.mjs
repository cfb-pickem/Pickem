// tools/casino/e2e/doubling.mjs: doubling after every loss, on a phone (docs/casino.md, "Picky's security desk"). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/doubling.mjs local [--shots DIR]
// The warning stops the next bet (no chips), one button, and that bet is his to make again. Then the time-out: why, the clock, no tag.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const n = 500 + Math.floor(Math.random() * 90), b = await launch(), u = await makeUser(cfg, n), s = await session(cfg, u);
await rpcAs(cfg, s, 'casino_enter');
sql("update casino_security_cfg set detect = true, punish = true, punish_since = now() - interval '1 minute', doubling = true, doubling_since = now() - interval '1 minute'");
const WARN = { why: 'Picky saw that. You lose, you double the bet. You lose again, you double it again. Knock it off and play a normal bet. Keep it up and security walks you out.' };
const OUT = { eye: 'Upstairs, Picky is watching TV. Lose, double. Lose, double. "We talked about this. Fellas."', board: 'I will not double when I lose.', why: 'You were warned about doubling your bet every time you lose, and you kept going. Sit this one out.' };
const put = (key, x) => sql(`select casino_case_open('${JSON.stringify({ key: `${key}-${n}`, uid: u.id, rule: 'double', want: 'auto', test: true, evidence: { test: true }, happened_at: new Date().toISOString(), ...x }).replace(/'/g, "''")}'::jsonb)`);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const col = (key, c) => sql(`select ${c} from casino_cases where key = '${key}-${n}'`), rounds = () => Number(sql(`select count(*) from casino_results where user_id = '${u.id}'`)), bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const fits = (p, id) => p.evaluate(i => { const r = document.querySelector(`[data-testid="${i}"]`).getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0 && r.height >= 44 && document.documentElement.scrollWidth <= innerWidth; }, id);
const { page } = await newContext(b); await page.setViewportSize({ width: 390, height: 664 }); await page.addInitScript(() => { window.__czCineSpeed = 1.5; }); await signInFast(cfg, page, u);
const T = id => page.getByTestId(id), visit = async () => { await page.goto(`${cfg.base}casino.html?r=${Math.random()}#slots`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); await page.waitForTimeout(500);
  if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click(); };
const spin = async () => { const x = page.locator('[data-testid="slots-spin"]:visible, [data-testid="slot-spin"]:visible').first(); await x.waitFor({ timeout: 20000 }); await page.waitForTimeout(500); await x.click(); };
await visit(); await spin(); await page.waitForTimeout(4500); ok(rounds() === 1 && !(await page.locator('.cv-cine').count()), 'an ordinary spin');
// the warning
ok(/"live"/.test(put('w', { scene: 'warn', told: WARN })), 'a warning'); let was = bal();
await spin(); await T('warning').waitFor({ timeout: 20000 }); await page.waitForTimeout(700); await shot(page, 'warning-390');
ok((await T('warning-why').innerText()) === WARN.why && bal() === was && rounds() === 1, 'the next bet waits for it: what he did, no chips moved');
ok(await fits(page, 'warning-ok') && await page.locator('.cv-skip').isHidden(), 'one button, on the screen, nothing to skip past');
ok(col('w', 'seen_at is null') === 't', 'on the screen is not read yet');
await T('warning-ok').tap(); await page.locator('.cv-cine').waitFor({ state: 'detached', timeout: 8000 }); await page.waitForTimeout(400); const said = await page.locator('body').innerText(); await shot(page, 'after-warning-390');
ok(col('w', 'seen_at is not null') === 't' && rounds() === 1 && bal() === was && /That bet didn't go in/.test(said), 'tapped: read, and the bet did not go in by itself');
await spin(); await page.waitForTimeout(4500); ok(rounds() === 2 && !(await page.locator('.cv-cine').count()), 'he plays on');
// the time-out
ok(/"live"/.test(put('o', { scene: 'double', minutes: 15, badge_hours: 0, told: OUT })), 'he carried on'); was = bal();
await spin(); await page.locator('.cv-cine[data-scene="eye"]').waitFor({ timeout: 20000 }); await page.waitForTimeout(700); await shot(page, 'out-eye-390');
await T('backroom').waitFor({ timeout: 20000 }); await page.waitForTimeout(800); await shot(page, 'out-390');
ok((await T('backroom-why').innerText()) === OUT.why && /^(14:5\d|15:00)$/.test(await T('backroom-clock').innerText()) && bal() === was, `out: why, ${await T('backroom-clock').innerText()}, no chips`);
ok(await fits(page, 'backroom-out'), 'the way out is on the screen'); await T('backroom-out').tap(); await page.waitForTimeout(400); const back = await page.locator('body').innerText(); await shot(page, 'out-lobby-390');
ok(/Back at the tables in 15 min/.test(back), 'and when he can play again');
ok((await rpcAs(cfg, s, 'casino_backroom')).watched.length === 0, 'no tag on the Leaderboard');
sql(`select casino_case_undo(${col('o', 'id')})`); await spin(); await page.waitForTimeout(4500); ok(rounds() === 3, 'undone: he plays');
// between bets it comes by itself; a small phone and a wide screen
put('x', { scene: 'warn', told: WARN }); await page.setViewportSize({ width: 320, height: 548 }); await page.emulateMedia({ reducedMotion: 'reduce' }); await visit();
await T('warning').waitFor({ timeout: 75000 }); await page.waitForTimeout(500); await shot(page, 'warning-320'); ok(await fits(page, 'warning-ok'), 'by itself inside a minute, 320 px: fits');
await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400); await shot(page, 'warning-1280');
sql('update casino_security_cfg set doubling = false'); await visit(); await page.waitForTimeout(9500); ok(!(await page.locator('.cv-cine').count()), 'switched off: nothing');
ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
sql('update casino_security_cfg set punish = false');
await b.close(); process.exit(bad ? 1 : 0);
