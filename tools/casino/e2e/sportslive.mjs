// tools/casino/e2e/sportslive.mjs: in-game betting on a 375 px phone, LOCAL lite stack only (see sportsbook.mjs for how to run).
// A pretend feed pushes a made-up game every second, through the real casino_sports_live_push().
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('sportslive.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8841/'), shots = arg('--shots');
cfg.teamBase = 8470;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const errs = pg => pg._errors.filter(e => !/bowlmania_status/.test(e));
const g = { home: 21, away: 17, detail: '8:14 - 3rd', paused: null, ml: [0.60, 0.61], spread: [-3.5, 0.50, 0.52], total: [51.5, 0.48, 0.50] };
let feeding = true;
const push = () => sql(`select casino_sports_live_push($j$${JSON.stringify({ note: 'e2e', games: [{ id: '9801', age: 100, home_id: 'h', away_id: 'a', ...g }] })}$j$)`);
const timer = setInterval(() => { if (feeding) push(); }, 1000);

sql(`update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 4;
  insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at)
  values (9801, 'cfb', current_date, now() - interval '2 hours', 'in', 'h', 'a', 'New Mexico St', 'San Diego St', 'NMSU', 'SDSU', 21, 17, '8:20 - 3rd', now())`);
push();
const browser = await launch();
try {
  const p = await makeUser(cfg, 1);
  await rpcAs(cfg, await session(cfg, p), 'casino_enter');
  const { ctx, page } = await newContext(browser);
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, p);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  const t = id => page.getByTestId(id), odd = (m, pk) => page.locator(`.csb-o[data-live][data-g="9801"][data-m="${m}"][data-p="${pk}"]`);
  const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/sl-${n}.png` }); };
  const bal = async () => Number(await t('casino-balance').innerText().then(x => x.replace(/\D/g, '')));
  const msg = re => page.waitForFunction(r => new RegExp(r, 'i').test(document.querySelector('[data-testid="sports-msg"]').textContent), re, { timeout: 20000 });
  const tickets = () => sql(`select count(*) from casino_sports_tickets where user_id = '${p.id}'`);
  await odd('ml', 'home').waitFor({ timeout: 45000 });
  await noHorizontalScroll(page, 'a live game with prices');
  const bad = await page.locator('.csb-o:visible, .csb-tm:visible').evaluateAll(bs => bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.innerText));
  ok(!bad.length, `prices and scores fit ${bad.join(' | ')}`);
  ok(/-171/.test(await odd('ml', 'home').innerText()) && /-3.5/.test(await odd('spread', 'home').innerText()) && /U 51.5/.test(await odd('total', 'under').innerText()), 'live prices on the card');
  await shot('1-card');

  g.ml = [0.62, 0.63]; g.detail = '7:50 - 3rd';
  await page.waitForFunction(() => /-186/.test(document.querySelector('.csb-o[data-live][data-m="ml"][data-p="home"]')?.innerText || ''), null, { timeout: 9000 });
  ok(true, 'a new price shows within seconds, nobody touching the page');

  // a bet that holds
  await odd('ml', 'home').click(); await t('sports-slip-open').click(); await t('sports-bet-amount').fill('100');
  await t('sports-place').evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => /checking the price/i.test(document.querySelector('[data-testid="sports-place"]').textContent));
  ok(tickets() === '0' && sql(`select balance from casino_wallets where user_id = '${p.id}'`) === '9900', 'waiting: the stake is in, no ticket yet');
  await shot('2-waiting');
  await t('sports-bar').waitFor({ state: 'hidden', timeout: 20000 });
  await page.waitForTimeout(1200);
  ok(await bal() === 9900 && tickets() === '1', 'in, once, and paid for once');

  // the touchdown: the page still shows the old price when they tap
  await odd('ml', 'home').click(); await t('sports-slip-open').click(); await t('sports-bet-amount').fill('5000');
  await t('sports-place').click();
  await page.waitForTimeout(800);
  Object.assign(g, { home: 28, ml: [0.84, 0.85], paused: 'just scored' });
  await msg('nothing was bet');
  ok(await bal() === 9900 && tickets() === '1', `bet right after a touchdown: refused (${await t('sports-msg').innerText()})`);
  await t('sports-paused').waitFor();
  ok(/just scored/i.test(await t('sports-paused').innerText()) && await t('sports-place').isDisabled(), 'the card says paused and the button is off');
  await shot('3-scored');
  g.paused = null;
  await page.waitForFunction(() => !document.querySelector('[data-testid="sports-place"]').disabled, null, { timeout: 12000 });
  ok(true, 'and opens again by itself');
  await page.locator('.csb-leg .csb-x').click();

  // the feed dies: prices go, scores stay
  feeding = false;
  await page.waitForFunction(() => document.querySelector('[data-testid="sports-paused"]') && !document.querySelector('.csb-o[data-live]'), null, { timeout: 30000 });
  ok(/28/.test(await t('sports-live').innerText()), 'the feed stopped: no live prices, the score stays');
  feeding = true;
  await odd('ml', 'home').waitFor({ timeout: 12000 });
  ok(true, 'the feed is back, so are the prices');

  await t('sports-view-bets').click();
  await page.waitForFunction(() => /Placed at SDSU 17, NMSU 21/.test(document.querySelector('[data-testid="sports-bets"]').innerText), null, { timeout: 9000 });
  ok(/Live bet/.test(await t('sports-ticket').innerText()) && /Winning/.test(await t('sports-ticket').innerText()), 'the ticket says when it was made and how it stands');
  await noHorizontalScroll(page, 'my bets');
  await shot('4-ticket');
  ok(!errs(page).length, `no page errors ${errs(page).slice(0, 3).join(' | ')}`);
  await ctx.close();
} catch (e) { console.log('FAIL', e.message.slice(0, 700)); fails++; if (shots) for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: `${shots}/sl-fail.png` }).catch(() => {}); }
finally {
  clearInterval(timer);
  console.log(await cleanup(cfg)); await browser.close();
}
process.exit(fails ? 1 : 0);
