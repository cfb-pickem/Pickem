// tools/casino/e2e/backroom.mjs: Picky's security desk on a phone (docs/casino.md). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/backroom.mjs local [--shots DIR]
// A case comes in while he's on the floor: the scene, the chair, ten minutes on the server's clock. He can walk out and look around, a bet
// brings him back, somebody else sees one small tag and no reason, and when time's up the same bet goes in.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const n = 500 + Math.floor(Math.random() * 90), b = await launch(), u = await makeUser(cfg, n), v = await makeUser(cfg, n + 100), s = await session(cfg, u);
await rpcAs(cfg, s, 'casino_enter'); await rpcAs(cfg, await session(cfg, v), 'casino_enter');
sql("update casino_security_cfg set detect = true, punish = true, punish_since = now() - interval '1 minute'");
const told = { eye: 'Upstairs, Picky is watching TV. One of these players has no elbows. "Fellas. That one."', board: 'I will push my own buttons.', why: 'A script was placing your bets. In here you lose by hand, like everybody else.' };
const put = (key, x = {}) => sql(`select casino_case_open('${JSON.stringify({ key: `${key}-${n}`, uid: u.id, rule: 'e2e', want: 'auto', minutes: 10, badge_hours: 24, told, test: true, ...x }).replace(/'/g, "''")}'::jsonb)`);
const phone = async (who, vp = { width: 390, height: 664 }) => { const { page } = await newContext(b); await page.setViewportSize(vp); await page.addInitScript(() => { window.__czCineSpeed = 1.5; }); await signInFast(cfg, page, who);
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); await page.waitForTimeout(500);
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click(); return page; };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const page = await phone(u), T = id => page.getByTestId(id);
await page.waitForTimeout(9000); ok(!(await page.locator('.cv-cine').count()), 'no case: nothing');
put('a');
await page.locator('.cv-cine[data-scene="eye"]').waitFor({ timeout: 75000 }); ok(true, 'it comes by itself, inside a minute');
await page.waitForTimeout(500); await shot(page, 'eye-390');
await T('backroom').waitFor({ timeout: 20000 }); await page.waitForTimeout(700); await shot(page, 'corner-390');
ok((await T('backroom-why').innerText()) === told.why, 'he is told why');
ok(/^(9:5\d|10:00)$/.test(await T('backroom-clock').innerText()), `the clock: ${await T('backroom-clock').innerText()}`);
ok(await page.evaluate(() => { const r = document.querySelector('[data-testid="backroom-out"]').getBoundingClientRect(); return r.bottom <= innerHeight && r.height >= 44 && document.documentElement.scrollWidth <= innerWidth; }), 'the way out is on the screen');
await T('backroom-out').tap(); await page.waitForTimeout(300); ok(!(await page.locator('.cv-cine').count()), 'he can walk out to the lobby');
// somebody else: a small tag, no reason, no scene
const other = await phone(v); await other.waitForTimeout(9000);
const tag = await other.evaluate(id => getComputedStyle(document.querySelector(`[data-testid="leaderboard-row"][data-team-id="${id}"] .clb-name`), '::after').content, sql(`select team_id from teams where user_id = '${u.id}'`));
ok(/Supervised/.test(tag) && !(await other.locator('.cv-cine').count()) && !/script|bets\. In here/.test(await other.locator('body').innerText()), `another player sees ${tag} and nothing else`);
await other.locator(`[data-testid="leaderboard-row"][data-team-id="${sql(`select team_id from teams where user_id = '${u.id}'`)}"]`).scrollIntoViewIfNeeded(); await shot(other, 'tag-390');
ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tag fits'); await other.context().close();
// a bet brings him back to the chair, straight to it, with the clock still running; time's up and that same bet goes in
const bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`)), before = bal();
const spin = page.evaluate(() => import('./js/casino/shell.js').then(() => 0));
await spin; await page.evaluate(() => { location.hash = 'slots'; }); await page.reload(); await page.locator('#cz-casino').waitFor({ state: 'visible' });
const btn = page.locator('[data-testid="slots-spin"]:visible, [data-testid="slot-spin"]:visible').first(); await btn.waitFor({ timeout: 20000 }); await page.waitForTimeout(600); await btn.click();
await T('backroom').waitFor({ timeout: 20000 }); ok(bal() === before, 'no chips on the table meanwhile'); ok(!(await page.locator('.cv-s-eye').count()), 'the walk is shown once');
await page.evaluate(() => { const d = Date.now; Date.now = () => d() + 590000; }); await page.waitForTimeout(1300); await shot(page, 'board-full');
sql(`update casino_cases set until = now() where key = 'a-${n}'`); await page.evaluate(() => { const d = Date.now; Date.now = () => d() + 20000; }); await page.waitForTimeout(1300);
ok((await T('backroom-clock').innerText()) === 'Class dismissed' && (await page.locator('.cbr-line.is-on').count()) === 7, 'the bell'); await shot(page, 'bell');
await T('backroom-out').tap(); await page.waitForTimeout(2500); ok(Number(sql(`select count(*) from casino_results where user_id = '${u.id}'`)) === 1, 'the same bet goes in');
// nothing to sit out: one line, no scene
put('b', { minutes: 0, badge_hours: 0, told: { why: 'You move your lips when you count. New shoe for everybody.' } });
await page.reload(); for (let i = 0; i < 70 && sql(`select seen_at is null from casino_cases where key = 'b-${n}'`) === 't'; i++) await page.waitForTimeout(1000);
ok(!(await page.locator('.cv-cine').count()) && sql(`select seen_at is not null from casino_cases where key = 'b-${n}'`) === 't', 'a talking-to is one line');
// small, wide, and a still picture for reduced motion
sql(`update casino_cases set until = now() - interval '13 hours' where user_id = '${u.id}'`); put('c');
const small = await phone(u, { width: 320, height: 548 }); await small.emulateMedia({ reducedMotion: 'reduce' }); await small.reload(); await small.locator('.cv-cine').waitFor({ timeout: 20000 });
await small.getByTestId('backroom').waitFor({ timeout: 20000 }); await small.waitForTimeout(400); await shot(small, 'corner-320');
ok(await small.evaluate(() => { const r = document.querySelector('[data-testid="backroom-out"]').getBoundingClientRect(); return r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth && getComputedStyle(document.querySelector('.cbr-sulk')).animationName === 'none'; }), '320 px: fits, nothing moves');
await small.setViewportSize({ width: 1280, height: 800 }); await small.waitForTimeout(300); await shot(small, 'corner-1280');
sql('update casino_security_cfg set punish = false'); await small.reload(); await small.waitForTimeout(9500); ok(!(await small.locator('.cv-cine').count()), 'switched off: nothing');
ok(!page._errors.length && !small._errors.length, `page errors: ${[...page._errors, ...small._errors].join(' | ')}`);
await b.close(); process.exit(bad ? 1 : 0);
