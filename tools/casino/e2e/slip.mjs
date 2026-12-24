// tools/casino/e2e/slip.mjs: the bet slip's money. Several singles at once, lost answers, prices that move. LOCAL lite stack only.
//   [PW_BROWSER=webkit] node tools/casino/e2e/slip.mjs local --base URL [--n 1] [--shots dir]   (betflow.mjs is the fingers, this is the chips)
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('slip.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8841/')), shots = arg('--shots'), n = Number(arg('--n', 1));
cfg.teamBase = 8900 + n * 10;
let fails = 0;
const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const G = 980000 + n * 100;
const game = (i, live) => `(${G + i}, 'nba', current_date, now() + interval '${live ? '-90 minutes' : `${20 + i} hours`}', '${live ? 'in' : 'pre'}', 'h${G + i}', 'a${G + i}', 'Home ${i}', 'Away ${i}', 'HM${i}', 'AW${i}',
  ${live ? '54, 50' : 'null, null'}, '${live ? '8:14 - 3rd' : 'x'}', now(), ${live ? 'null, null, null, null, null, null, null, null' : '-3.5, -110, -110, 210.5, -110, -110, -170, 150'}, now())`;
sql(`update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 3;
  insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at,
    spread_home, spread_home_px, spread_away_px, total, over_px, under_px, ml_home, ml_away, lines_at)
  values ${[game(0, true), ...[1, 2, 3, 4, 5, 6].map(i => game(i))].join(',')}`);
const feed = () => sql(`insert into casino_sports_live (game_id, at, home_score, away_score, ml_bid, ml_ask) values (${G}, now(), 54, 50, 0.55, 0.56)
    on conflict (game_id) do update set at = now();
  update casino_sports_games set read_at = now(), live_at = now(), lines_at = now() where id between ${G} and ${G + 6}; select casino_sports_live_decide()`);
feed(); const timer = setInterval(feed, 1000);
const browser = await launch();
try {
  const u = await makeUser(cfg, 1);
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  sql(`update casino_wallets set balance = 10000, lord_seen_reign = 99999 where user_id = '${u.id}'`);
  const { ctx, page } = await newContext(browser, 'iphone');
  page.setDefaultTimeout(40000); await page.setViewportSize({ width: 375, height: 667 });
  // the wire: 'lost' = the server did it, the answer never came back; count what was sent
  let lose = 0, sent = 0;
  await page.route(/rpc\/casino_sports_bet/, async r => { sent++; const a = await r.fetch(); if (lose && sent === lose) { lose = 0; return r.abort(); } return r.fulfill({ response: a }); });
  await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  await page.locator('.csb-o').first().waitFor({ timeout: 45000 });
  for (let i = 0; i < 3; i++) { await page.waitForTimeout(500); await page.evaluate(() => { const bs = [...document.querySelectorAll('.cv-modal button, .czd-card-wrap button, .czo-pop button, .cz-modal:not([hidden]) button')].filter(b => b.offsetWidth); (bs.find(b => /later|not now|close/i.test(b.innerText)) || bs[0])?.click(); }); }
  const t = id => page.getByTestId(id), go = t('sports-place'), shot = async x => { if (shots) await page.screenshot({ path: `${shots}/slip-${x}.png` }); };
  // straight to the button: these taps are about money, not reach (betflow.mjs taps for real)
  const odd = (i, m, p) => page.locator(`.csb-o[data-g="${G + i}"][data-m="${m}"][data-p="${p}"]`).evaluate(b => b.click());
  const press = () => go.evaluate(b => b.click());
  const bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
  const tk = () => sql(`select coalesce(string_agg(stake::text, ',' order by id), '') from casino_sports_tickets where user_id = '${u.id}'`);
  const free = () => page.waitForFunction(() => !/placing|checking/i.test(document.querySelector('[data-testid="sports-place"]').textContent));
  const done = async () => { await t('sports-done').waitFor({ timeout: 20000 }); await t('sports-done-ok').click(); };
  await t('sports-league-nba').click();

  // three singles, the second one's answer lost on the way back
  await odd(1, 'spread', 'home'); await odd(2, 'ml', 'away'); await odd(3, 'total', 'over');
  ok(/Parlay \+811/i.test(await t('sports-how-parlay').innerText()), await t('sports-how-parlay').innerText());
  await t('sports-how-singles').click();
  await t('sports-own').nth(1).fill('250'); await t('sports-own').nth(2).fill('40');
  ok(/place 3 bets: 390/i.test(await go.innerText()) && /390 in all/.test(await t('sports-slip').innerText()), 'the button adds them up');
  lose = 2; await press(); await free();
  ok(await t('sports-leg').count() === 1 && /2 of 3 are in. No answer/.test(await t('sports-msg').innerText()), `one answer lost: ${await t('sports-msg').innerText()}`);
  ok(/bet 250/i.test(await go.innerText()), 'the one left keeps its own amount');
  await shot('1-partial');
  ok(tk() === '100,250,40' && bal() === 9610, 'the server has all three, each paid for once');
  await press(); await done();
  ok(tk() === '100,250,40' && bal() === 9610, 'trying again finds the bet that was already in: no fourth ticket, no more chips');

  // a parlay whose answer is lost, tried again
  await odd(1, 'spread', 'home'); await odd(2, 'ml', 'away'); sent = 0; lose = 1;
  await press(); await free(); await press(); await done();
  ok(tk().split(',').length === 4 && bal() === 9510 && sent === 2, 'the same for a parlay');

  // a lost answer, then a second thought about the amount: still one ticket, and the receipt says what was really bet
  await odd(3, 'total', 'under'); sent = 0; lose = 1; await press(); await free();
  await t('sports-bet-amount').fill('300'); await press();
  await t('sports-done').waitFor(); ok(/100 to get 190/.test(await t('sports-done').innerText()) && bal() === 9410 && tk().split(',').length === 5, 'the amount changed after a lost answer: one ticket, and the receipt shows the 100 it took');
  await t('sports-done-ok').click();

  // the other side later, at a price that can't lose: refused in the server's words, and the pick beside it still goes in
  await odd(6, 'ml', 'away'); await t('sports-bet-amount').fill('100'); await press(); await done();
  sql(`update casino_sports_games set ml_home = 120, ml_away = -140 where id = ${G + 6}`);
  await t('sports-view-games').click(); await page.waitForFunction(g => /\+120/.test(document.querySelector(`.csb-o[data-g="${g}"][data-m="ml"][data-p="home"]`)?.innerText || ''), G + 6);
  await odd(6, 'ml', 'home'); await odd(5, 'spread', 'home'); await t('sports-how-singles').click(); await press(); await free();
  ok(await t('sports-leg').count() === 1 && /win no matter what/i.test(await t('sports-leg').innerText()) && bal() === 9210 && tk().split(',').length === 7, `a sure thing is refused, the other goes in: ${(await t('sports-leg').innerText()).replace(/\s+/g, ' ')}`);
  await page.locator('.csb-x').first().click();

  // one line gets worse, one gets better, unseen by the page
  await odd(4, 'spread', 'home'); await odd(5, 'ml', 'away'); await odd(6, 'total', 'under'); await t('sports-how-singles').click();
  sql(`update casino_sports_games set spread_home_px = -120 where id = ${G + 4}; update casino_sports_games set ml_away = 160, ml_home = -180 where id = ${G + 5}`);
  await press(); await free();
  ok(await t('sports-leg').count() === 1 && /Home 4 -3.5/.test(await t('sports-leg').innerText()) && tk().split(',').length === 9, 'worse: left on the slip. Better, and unchanged: in');
  ok(sql(`select l.price from casino_sports_legs l join casino_sports_tickets k on k.id = l.ticket_id where k.user_id = '${u.id}' and l.game_id = ${G + 5} and l.market = 'ml'`) === '160', 'at the better price');
  ok(/Take the new price: 100/i.test(await go.innerText()) && /Was -3.5 at -110/.test(await t('sports-leg').innerText()), `and the worse one asks: ${await go.innerText()}`);
  await shot('2-worse');
  await press(); await done();
  ok(tk().split(',').length === 10 && bal() === 8910, 'taken at the new price');

  // live and pregame on one slip: said plainly, both go in
  await odd(0, 'ml', 'home'); await odd(1, 'total', 'over');
  ok(/live bet always goes in alone/i.test(await t('sports-why').innerText()), await t('sports-why').innerText());
  await shot('3-live-and-not');
  await press(); await done();
  ok(tk().split(',').length === 12 && bal() === 8710, 'a live bet and a pregame one, one tap');

  // same game: why not, in words
  await odd(1, 'spread', 'home'); await odd(1, 'total', 'over');
  ok(/same game/.test(await t('sports-why').innerText()) && /place 2 bets/i.test(await go.innerText()), await t('sports-why').innerText());
  await t('sports-how-parlay').click(); ok(/place 2 bets/i.test(await go.innerText()), 'and Parlay stays off');
  await t('sports-bet-amount').fill('6000');
  ok(await go.isDisabled() && /12,000 in all and you have 8,710/.test(await t('sports-msg').innerText()), await t('sports-msg').innerText());
  await t('sports-bet-max').click(); ok(/place 2 bets: 8,710/i.test(await go.innerText()), `Max shares it out: ${await go.innerText()}`);
  await noHorizontalScroll(page, 'the slip');
  await page.locator('.csb-x').first().click(); await page.locator('.csb-x').first().click();

  // My bets folds the slip away; back on the games it is where it was
  await odd(1, 'spread', 'home'); await t('sports-view-bets').click(); ok(await t('sports-slip').isHidden(), 'My bets: the slip steps aside');
  await t('sports-view-games').click(); ok(await t('sports-slip').isVisible(), 'and comes back'); await page.locator('.csb-x').first().click();

  // Live now, and My bets
  await t('sports-league-live').click();
  ok(await t('sports-live').count() >= 1 && await t('sports-game').count() === 0, 'Live now: only what is on');
  await shot('4-live-now');
  await t('sports-view-bets').click();
  ok(await t('sports-ticket').count() === 12 && await page.locator('[data-cash]').count() === 12, 'twelve open tickets, each with room for its cash out');
  await t('sports-bets-live').click(); ok(await t('sports-ticket').count() === 1, 'one on now');
  await shot('5-mybets-live'); await t('sports-bets-open').click(); await page.evaluate(() => scrollTo(0, 700)); await shot('6-mybets');
  ok(Number(sql(`select sum(delta) from casino_ledger where user_id = '${u.id}' and game = 'sportsbook'`)) === -1290, 'the ledger agrees: 1,290 bet');
  const errs = page._errors.filter(e => !/bowlmania_status|Failed to load|ERR_FAILED|access control|due to/i.test(e));
  ok(!errs.length, `no page errors ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
} catch (e) { console.log('FAIL', e.message.slice(0, 700)); fails++; if (shots) for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: `${shots}/slip-fail.png` }).catch(() => {}); }
finally {
  clearInterval(timer);
  sql(`delete from casino_sports_asks where game_id between ${G} and ${G + 6}; delete from casino_sports_tickets where id in (select ticket_id from casino_sports_legs where game_id between ${G} and ${G + 6});
    delete from casino_sports_live where game_id = ${G}; delete from casino_sports_games where id between ${G} and ${G + 6}`);
  await browser.close(); console.log(await cleanup(cfg));
}
console.log(fails ? `${fails} FAILED` : 'all good');
process.exit(fails ? 1 : 0);
