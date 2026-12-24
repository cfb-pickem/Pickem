// tools/casino/e2e/markets.mjs: the big board on a 375 px phone, LOCAL lite stack only (see sportsbook.mjs for how to run).
// A pretend feed pushes made-up questions, prices and results through the real casino_mkt_push().
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('markets.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8861/'), shots = arg('--shots');
cfg.teamBase = 8490;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const push = o => sql(`select public.casino_mkt_push($j$${JSON.stringify(o)}$j$)`);
const errs = pg => pg._errors.filter(e => !/bowlmania_status/.test(e));
const day = n => new Date(Date.now() + n * 864e5).toISOString();
const q = (id, event, title, x = {}) => ({ id, event, title, cat: 'screen', rank: 1e9, cond: `c${id}`, token: `t${id}`, question: `Will ${x.label || title} do it?`, label: '', side0: 'Yes', side1: 'No', rule: 'Pays if it is on the official list.', ends: day(80), starts: null, order: 0, one: true, ...x });
const Q = [q('zz1', 'zzE', 'zz Best Movie of the Year', { label: 'The Long Movie Title That Goes On and On' }), q('zz2', 'zzE', 'zz Best Movie of the Year', { label: 'Short One' }), q('zz3', 'zzF', 'zz Will the ball be round?', { cat: 'football', rank: 2e9, ends: day(2), one: false })];
const px = { zz1: [0.40, 0.41], zz2: [0.30, 0.31], zz3: [0.60, 0.61] };
let shut = null, feeding = true;
const prices = () => push({ note: 'e2e', prices: Object.entries(px).map(([id, [bid, ask]]) => ({ id, age: 50, bid, ask, listed: true, shut })) });
const timer = setInterval(() => { if (feeding) prices(); }, 1000);

sql('update casino_mkt_cfg set enabled = true, delay = 3; update casino_mkt_prices set at = at - interval \'1 day\', ref = null, hold_until = null; update casino_mkt_markets set result = null, result_since = null, result_ok_at = null, state = null');
push({ catalog: Q, done: { catalog: 'e2e' } }); prices();
const browser = await launch();
try {
  const p = await makeUser(cfg, 1);
  await rpcAs(cfg, await session(cfg, p), 'casino_enter');
  const { ctx, page } = await newContext(browser);
  page.setDefaultTimeout(40000);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, p);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  const t = id => page.getByTestId(id), side = (m, s) => page.locator(`.cmk-p[data-m="${m}"][data-s="${s}"]`);
  const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/mk-${n}.png` }); };
  const bal = async () => Number(await t('casino-balance').innerText().then(x => x.replace(/\D/g, '')));
  const told = re => page.waitForFunction(r => new RegExp(r, 'i').test(document.querySelector('[data-testid="sports-msg"]')?.textContent || ''), re, { timeout: 25000 });
  const tickets = () => sql(`select count(*) from casino_mkt_tickets where user_id = '${p.id}'`);
  await t('sports-view-markets').click({ timeout: 45000 });
  await t('mkt-event').filter({ hasText: 'zz Will the ball' }).first().waitFor();
  await noHorizontalScroll(page, 'the board');
  ok(/61%|60%/.test(await t('mkt-event').filter({ hasText: 'zz Will the ball' }).first().innerText()), 'football first, with its chance');
  await page.waitForTimeout(1500);      // the board redraws once more as it loads: measure what stays
  const small = await page.locator('[data-testid="sports-markets"] button:visible, [data-testid="sports-markets"] input:visible').evaluateAll(bs => bs.filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.innerText));
  ok(!small.length, `everything is big enough to tap ${small.join(' | ')}`);
  ok(!/polymarket/i.test(await page.locator('body').innerText()), "nobody else's name on it");
  await shot('1-board');

  await t('mkt-search').fill('long movie');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mkt-event"]').length === 1);
  ok(/zz Best Movie/.test(await t('mkt-event').innerText()), 'search finds it by an answer');
  await t('mkt-event').click(); await side('zz1', 0).waitFor();
  await noHorizontalScroll(page, 'one event');
  const under = await page.evaluate(() => document.querySelector('[data-testid="mkt-back"]').getBoundingClientRect().top >= document.querySelector('.cz-tabs').getBoundingClientRect().bottom - 1);
  ok(under, 'it opens at its top, not under the tabs');
  await shot('2-event');

  // the slip: the rule and the date are there before the button, and typing survives new prices
  await side('zz1', 0).click(); await t('mkt-slip').waitFor();
  ok(/Pays if it is on the official list/.test(await t('mkt-rule').innerText()) && /Expected to end/.test(await t('mkt-slip').innerText()), 'the rule and the date before betting');
  await t('sports-bet-amount').click(); await t('sports-bet-amount').fill('25');
  px.zz1 = [0.41, 0.42];
  await page.waitForFunction(() => /\+127/.test(document.querySelector('.cmk-p[data-m="zz1"][data-s="0"]').innerText), null, { timeout: 15000 });
  ok(await page.evaluate(() => document.activeElement?.dataset.testid === 'sports-bet-amount') && await t('sports-bet-amount').inputValue() === '25', 'a new price comes in and the keyboard stays up');
  await page.keyboard.type('0');
  ok(await t('sports-bet-amount').inputValue() === '250' && await t('sports-pays').innerText() === '567', 'and the payout follows the bet and the price');
  await noHorizontalScroll(page, 'the slip'); await shot('3-slip');
  await t('sports-place').evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => /checking the price/i.test(document.querySelector('[data-testid="sports-place"]').textContent)); await page.waitForTimeout(700); await shot('4-waiting');
  ok(sql(`select balance from casino_wallets where user_id = '${p.id}'`) === '9750' && tickets() === '0', 'waiting: the stake is out, no ticket yet');
  await t('sports-done-ok').click({ timeout: 25000 }); await page.waitForTimeout(700);
  ok(tickets() === '1' && await bal() === 9750, 'in, once, and paid for once');

  // the news: price jumps while it waits
  await side('zz1', 0).click(); await t('sports-bet-amount').fill('5000'); await page.waitForTimeout(300);
  await t('sports-place').click(); await page.waitForTimeout(700); px.zz1 = [0.80, 0.81]; px.zz2 = [0.15, 0.16];
  await told('back in your wallet'); await page.waitForTimeout(500);
  ok(tickets() === '1' && await bal() === 9750, `news while it waited: ${await t('sports-msg').innerText()}`);
  await page.waitForFunction(() => document.querySelector('.cmk-p[data-m="zz1"][data-s="0"]').disabled && document.querySelector('[data-testid="sports-place"]').disabled); await shot('5-jump');
  ok(/just jumped/i.test(await t('mkt-outcome').filter({ hasText: 'Long Movie' }).innerText()), 'and it says why it is closed');
  sql('update casino_mkt_prices set hold_until = null, ref = null');
  await page.waitForFunction(() => !document.querySelector('.cmk-p[data-m="zz1"][data-s="0"]').disabled, null, { timeout: 30000 });
  ok(/take the new price/i.test(await t('sports-place').innerText()) && /Was \+127/.test(await t('sports-leg').innerText()), 'open again at a far worse price: it asks');
  await side('zz1', 1).click(); await t('sports-bet-amount').fill('100'); await t('sports-place').click(); await told('other side');
  ok(await bal() === 9750, 'the other side of your own bet: refused, nothing taken'); await page.locator('.csb-x').click();

  // my bets: what it's worth now, and cashing out
  await t('sports-view-bets').click(); await t('mkt-ticket').waitFor(); await noHorizontalScroll(page, 'my bets');
  ok(/My bets \(1\)/.test(await t('sports-view-bets').innerText().then(x => x.replace(/\s+/g, ' ')).then(x => x.replace(/my bets/i, 'My bets'))), 'the count is on the button');
  ok(!/No bets yet/.test(await page.locator('[data-testid="sports-bets"]').innerText()), 'and it does not say there are none');
  await shot('6-ticket');
  await t('mkt-cash').click(); await page.waitForFunction(() => /tap again/i.test(document.querySelector('[data-testid="mkt-cash"]').textContent));
  await t('mkt-cash').click(); await page.waitForFunction(() => document.querySelector('[data-testid="mkt-ticket"]')?.dataset.status === 'sold', null, { timeout: 30000 }); await page.waitForTimeout(600);
  const got = Number(sql(`select payout from casino_mkt_tickets where user_id = '${p.id}'`));
  ok(got === Math.floor(567 * 0.78) && await bal() === 9750 + got, `cashed out ${got} on two taps`); await shot('7-sold');

  // a bet that ends: final twice, paid by itself, and one that ends split
  await t('sports-view-markets').click(); await t('mkt-back').click(); await t('mkt-cat-top').click(); await t('mkt-event').filter({ hasText: 'zz Will the ball' }).first().click();
  await side('zz3', 0).click(); await t('sports-bet-amount').fill('1000'); await t('sports-place').click(); await t('sports-done-ok').click({ timeout: 25000 });
  const was = await bal(), final = { id: 'zz3', cond: 'czz3', token: 'tzz3', state: 'final', value: 1 };
  delete px.zz3; push({ results: [{ ...final, state: 'disputed', value: null }] });
  await t('sports-view-bets').click(); await page.waitForFunction(() => /disputed/i.test(document.querySelector('[data-testid="mkt-bets"]').innerText), null, { timeout: 15000 }); ok(true, 'a disputed result says so and pays nothing');
  ok(!(await t('mkt-cash').count()), 'and can no longer be cashed out');
  push({ results: [final] }); sql("update casino_mkt_markets set result_since = now() - interval '11 minutes' where id = 'zz3'"); push({ results: [final] });
  await t('sports-bets-settled').click();
  await page.waitForFunction(() => /Won 1,584/.test(document.querySelector('[data-testid="mkt-bets"]').innerText), null, { timeout: 15000 });
  ok(await bal() === was + 1584, 'won, and paid while they watched'); await shot('8-won');

  // the reader dies: no betting on old prices, and it says so
  await t('sports-view-markets').click(); await t('mkt-back').click(); await t('mkt-search').fill('zz Best'); await t('mkt-event').filter({ hasText: 'zz Best Movie' }).first().click(); await side('zz2', 0).waitFor();
  feeding = false; await page.waitForTimeout(1200); sql("update casino_mkt_prices set at = at - interval '2 minutes'");
  await side('zz2', 0).click(); await t('sports-bet-amount').fill('100'); await t('sports-place').click(); await told('fresh price');
  ok(true, `old price: ${await t('sports-msg').innerText()}`);
  sql('update casino_mkt_cfg set enabled = false'); await t('mkt-back').click(); await page.reload(); await t('sports-view-markets').click(); await t('mkt-closed').waitFor(); ok(true, 'switched off: says closed'); await shot('9-closed');
  ok(!errs(page).length, `no page errors ${errs(page).slice(0, 3).join(' | ')}`);
  await ctx.close();
} catch (e) { console.log('FAIL', e.message.slice(0, 700)); fails++; if (shots) for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: `${shots}/mk-fail.png` }).catch(() => {}); }
finally { clearInterval(timer); console.log(await cleanup(cfg)); await browser.close(); }
process.exit(fails ? 1 : 0);
