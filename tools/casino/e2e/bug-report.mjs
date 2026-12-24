// tools/casino/e2e/bug-report.mjs: the "Report a bug" sheet on a phone and a wide screen (js/bugReport.js).
//   node tools/casino/e2e/bug-report.mjs local --base $BASE --shots DIR [--engine webkit]     (LOCAL ONLY)
// The bug desk's answers are made with the same service calls the desk uses.
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { config, makeUser, cleanup, signInFast, newContext, noHorizontalScroll, log } from './lib.mjs';

const argv = process.argv.slice(2), arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
if ((argv[0] || 'local') !== 'local') throw new Error('LOCAL ONLY: it reports bugs and pays them');
const cfg = config('local', arg('--base')), shots = arg('--shots'), engine = arg('--engine', 'chromium');
cfg.teamBase = Number(arg('--team-base', engine === 'webkit' ? 5400 : 5300));
const must = (ok, msg) => { if (!ok) throw new Error(msg); log('ok', msg); };
const sql = s => execFileSync('psql', [process.env.CASINO_PG, '-qtA', '-v', 'ON_ERROR_STOP=1', '-c', s], { encoding: 'utf8' }).trim();
const browser = await (engine === 'webkit' ? webkit : chromium).launch();
let failed = null;
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  sql(`update casino_bug_reports set status = 'closed', reason = 'couldnt_check' where status in ('received', 'checking')`);
  const { page } = await newContext(browser, 'iphone');
  const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/${engine}-${n}.png` }); };
  await signInFast(cfg, page, A);
  await page.goto(cfg.base + 'casino.html#slots');
  await page.locator('#cz-casino').waitFor({ state: 'visible' });
  await page.getByTestId('casino-welcome-ok').click();
  // the button under the game, then the sheet
  await page.getByTestId('casino-bug').scrollIntoViewIfNeeded(); await shot('button');
  await page.evaluate(() => setTimeout(() => { throw new Error('test boom https://x.test/a.js?token=abc me@example.com'); }, 0));
  await page.getByTestId('casino-bug').click();
  await page.getByTestId('bug-text').waitFor({ state: 'visible' }); await shot('sheet');
  await noHorizontalScroll(page, 'sheet');
  const fits = await page.getByTestId('bug-send').evaluate(b => { const r = b.getBoundingClientRect(); return r.height >= 44 && r.bottom <= innerHeight && r.right <= innerWidth; });
  must(fits, 'Send is on screen and big enough to tap');
  await page.getByTestId('bug-text').fill('too short'); await page.getByTestId('bug-send').click();
  must(/little more/.test(await page.getByTestId('bug-msg').textContent()), 'too short is caught');
  await page.getByTestId('bug-text').fill('The classic slot shows <b>three cherries</b> but the paytable is blank after I spin twice');
  await page.getByTestId('bug-pic').setInputFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') });
  await page.waitForFunction(() => /isn't a picture/.test(document.querySelector('.bgr-err').textContent));
  await page.getByTestId('bug-pic').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: await page.screenshot() });
  await page.getByText('Screenshot added').waitFor();
  await page.getByTestId('bug-send').dblclick();
  await page.getByTestId('bug-row').waitFor(); await shot('sent');
  must(await page.getByTestId('bug-row').count() === 1 && /Received/.test(await page.getByTestId('bug-row').textContent()), 'one row, Received, after a double tap');
  must(await page.locator('.bgr-list b b').count() === 0 && /<b>three/.test(await page.getByTestId('bug-row').textContent()), 'the words are shown as words');
  const row = JSON.parse(sql(`select to_jsonb(r) from casino_bug_reports r where user_id = '${A.id}'`));
  const c = row.context;
  must(c.page === 'casino' && /^slots/.test(c.game) && c.version && c.browser && /^\d+x\d+/.test(c.screen), 'context: ' + JSON.stringify(c));
  must(c.errors.some(e => /test boom/.test(e)) && !/token|example\.com|x\.test/.test(JSON.stringify(c)), 'recent errors, without addresses or emails');
  must(row.shot.startsWith('data:image/jpeg;base64,') && row.shot.length < 700000, `picture made small (${Math.round(row.shot.length / 1024)} KB)`);
  must(row.evidence.some(x => x.game === 'welcome'), 'their own last plays go with it');
  // the desk confirms it: paid, shown on the next visit
  sql(`select casino_bug_next(); select casino_bug_confirm(${row.id}, 'Paytable is blank', 'slots', false)`);
  await page.reload();
  await page.getByTestId('bug-news').waitFor({ timeout: 15000 }); await shot('news');
  must(/Your bug was real/.test(await page.getByTestId('bug-news').textContent()) && /30,000/.test(await page.getByTestId('casino-balance').textContent()), 'the casino says so, and the balance has it');
  sql(`select casino_bug_set((select bug_id from casino_bug_reports where id = ${row.id}), 'fixed', 'abc')`);
  // the menu, on another page
  await page.goto(cfg.base + 'stats.html');
  await page.locator('#nav-toggle').click(); await page.getByTestId('nav-bug').waitFor({ state: 'visible' }); await page.waitForTimeout(300); await shot('menu');
  await page.getByTestId('nav-bug').click();
  await page.getByTestId('bug-row').waitFor(); await shot('fixed');
  must(/Fixed.*20,000 paid/s.test(await page.getByTestId('bug-row').textContent()), 'Fixed, from any page');
  await page.getByTestId('bug-close').click();
  must(!await page.getByTestId('bug-sheet').isVisible() && await page.evaluate(() => !document.body.style.overflow), 'closes, and the page scrolls again');
  // the other player: every answer that isn't a bug, and nobody else's reports
  sql(['works_as_designed', 'bad_luck', 'feature_request', 'couldnt_reproduce', 'needs_detail', 'duplicate', 'already_fixed', 'not_a_report', 'own_doing', 'couldnt_check'].map((r, i) =>
    `insert into casino_bug_reports (user_id, body, status, reason, created_at) values ('${B.id}', 'old report ${i}', 'closed', '${r}', now() - interval '3 days')`).join(';'));
  const wide = await newContext(browser, 'desktop');
  await signInFast(cfg, wide.page, B);
  await wide.page.goto(cfg.base + 'stats.html');
  await wide.page.getByTestId('nav-bug-wide').waitFor({ state: 'visible' });
  if (shots) await wide.page.screenshot({ path: `${shots}/${engine}-wide-nav.png` });
  await wide.page.getByTestId('nav-bug-wide').click();
  await wide.page.getByTestId('bug-row').first().waitFor();
  if (shots) await wide.page.screenshot({ path: `${shots}/${engine}-wide.png` });
  const texts = await wide.page.getByTestId('bug-row').allTextContents();
  must(texts.length === 10 && texts.every(t => t.length > 40 && !/undefined|\u2014/.test(t)) && !texts.join().includes('cherries'), 'every answer has words; only your own reports');
  sql('update casino_bug_cfg set enabled = false where id');
  await wide.page.reload(); await wide.page.getByTestId('nav-bug-wide').click();
  await wide.page.getByText('Bug reports are closed right now.').waitFor();
  must(!await wide.page.getByTestId('bug-text').isVisible(), 'switched off: no form');
  const bad = page._errors.filter(e => !/test boom/.test(e));
  must(!bad.length, 'no page errors ' + bad.join(' | '));
} catch (e) { failed = e; } finally {
  sql('update casino_bug_cfg set enabled = true where id');
  sql('update casino_bugs set report_id = null; delete from casino_bug_rewards');
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
if (failed) { console.error(failed); process.exit(1); }
log(`BUG REPORT PASSED (${engine})`);
