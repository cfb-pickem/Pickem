// tools/casino/e2e/lord-commish.mjs: the commissioner as the Lord (Charlie, 2026-12-23). LOCAL ONLY.
//   node tools/casino/e2e/lite-stack.mjs --port 8804 &   source /tmp/czlite/8804/env.sh
//   node tools/casino/e2e/lord-commish.mjs local --shots DIR
// Coronation, hand-over away and back, for him and for a member watching: no "fallen" line while he reigns.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, launch } from './lib.mjs';

const argv = process.argv.slice(2), arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
if ((argv[0] || 'local') !== 'local') { console.error('local only: a crowning on production is real'); process.exit(2); }
const cfg = config('local', arg('--base')); cfg.teamBase = 2800;
const psql = s => execFileSync('psql', [process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres', '-Atc', s], { encoding: 'utf8' }).trim();
const setBal = (u, v) => psql(`select casino_apply('${u.id}','test',${v}-(select balance from casino_wallets where user_id='${u.id}'),null)`);
const must = (ok, m) => { if (!ok) throw new Error(m); console.log('ok', m); };
const t = (p, id) => p.getByTestId(id);
const BAD = /fallen|a new Lord|new master|Chuck P who|can't be crowned/i;
const shot = (p, n) => arg('--shots') && p.screenshot({ path: `${arg('--shots')}/${n}.png` });
const errors = [];
async function open(browser, vp, u) {
  const { page } = await newContext(browser, vp);
  page.on('pageerror', e => errors.push(String(e)));
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#leaderboard');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 60000 });
  if (await t(page, 'casino-welcome').isVisible()) await t(page, 'casino-welcome-ok').click();
  return page;
}
const reload = async p => { await p.reload(); await p.locator('#cz-casino').waitFor({ state: 'visible', timeout: 60000 }); };
const said = p => p.evaluate(() => document.querySelector('#cz-casino').innerText + ' ' + [...document.querySelectorAll('[class*=toast]')].map(x => x.innerText).join(' '));
// A new era on the LOCAL stack, so an earlier run's Lord doesn't turn the coronation into a hand-over.
psql("insert into casino_lord_reigns (kind, team_name, balance) values ('reset', 'e2e', 0)");
psql('update casino_lord set active = false where active');
const browser = await launch();
let bad = 0;
try {
  const C = await makeUser(cfg, 1, 'commish'), B = await makeUser(cfg, 2);
  psql(`update teams set team_name='Chuck P' where team_id=${C.team_id}`);
  const c = await open(browser, 'iphone', C), b = await open(browser, 'desktop', B);
  setBal(C, 427619);
  await reload(c);
  await c.waitForFunction(id => /42\.7% to the crown/i.test(document.querySelector(`[data-testid="leaderboard-row"][data-team-id="${id}"]`)?.textContent || ''), C.team_id, { timeout: 60000 });
  must(true, 'his row shows progress to the crown');
  setBal(C, 1000500);
  for (const [p, who, want] of [[c, 'him', 'You are the Lord again'], [b, 'a member', 'The king is back']]) {
    await reload(p);
    await t(p, 'casino-coronation-ok').waitFor({ state: 'visible', timeout: 60000 });
    must((await t(p, 'casino-coronation-kicker').textContent()).trim() === want, `coronation for ${who}: ${want}`);
    must(!BAD.test(await t(p, 'casino-coronation').innerText()), `no fallen-king line for ${who}`);
    await shot(p, `coronation-${who.replace(' ', '-')}`);
    await t(p, 'casino-coronation-ok').click();
    await p.waitForTimeout(800);
    must(!BAD.test(await said(p)), `page is clean for ${who}`);
  }
  must((await b.locator('#cz-broke-phrase').textContent()).trim() === 'Chuck P is the smartest CFB Genius I have ever met', 'the statement carries his name');
  setBal(B, 2000000);
  must(psql('select team_id from casino_lord') === String(B.team_id), 'passed: he loses it');
  setBal(B, 1000);
  must(psql('select team_id, moved from casino_lord') === `${C.team_id}|t`, 'richest again: he has it back');
  await reload(b);
  await b.waitForFunction(() => /back on the throne/i.test(document.body.textContent), null, { timeout: 60000 });
  await shot(b, 'handover-member');
  must(!BAD.test(await said(b)), 'the hand-over toast says he is back');
  // Broke and still the Lord until somebody has 1,000,000 (Charlie 2026-12-24).
  setBal(C, 0); setBal(B, 999999);
  must(psql('select team_id from casino_lord where active') === String(C.team_id), 'he is broke, the runner-up has 999,999: he keeps it');
  await reload(b);
  await b.waitForFunction(() => document.querySelector('#cz-lord-text')?.textContent === 'Chuck P is the Lord with 0 Picky Bucks. 1 more takes the crown.', null, { timeout: 60000 });
  must(/Hit 1,000,000 and pass the Lord to take the crown/.test(await said(b)), 'the board says what it takes');
  await shot(b, 'broke-lord-member');
  await reload(c);
  await c.waitForFunction(() => /You are the Lord with 0 Picky Bucks\. The crown is yours until somebody richer has 1,000,000\./.test(document.querySelector('#cz-lord-text')?.textContent || ''), null, { timeout: 60000 });
  await shot(c, 'broke-lord-him');
  setBal(B, 1000000);
  must(psql('select team_id from casino_lord where active') === String(B.team_id), 'the runner-up reaches 1,000,000: the crown moves');
  must(!errors.length, `no page errors ${errors.join(' | ')}`);
} catch (e) { bad = 1; console.log('FAIL', String(e.stack).split('\n').filter(l => /Error|commish/.test(l) || !/^ +at /.test(l)).join(' ').slice(0, 500), errors.join('|')); } finally {
  await browser.close();
  console.log('cleanup:', JSON.stringify(await cleanup(cfg)));
}
console.log(bad ? 'FAIL lord-commish' : 'PASS lord-commish');
process.exit(bad);
