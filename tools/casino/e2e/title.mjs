// tools/casino/e2e/title.mjs: betting on our own playoffs on a 375 px phone, LOCAL lite stack only (see sportsbook.mjs for how to run).
// Four throwaway contenders; the games, picks and results are made up.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('title.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8841/'), shots = arg('--shots');
cfg.teamBase = 8510;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const errs = pg => pg._errors.filter(e => !/bowlmania_status/.test(e));
const ct = i => `to_char((now() + interval '${i}') at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS')`;
const settle = () => sql(`select casino_title_tick(); update casino_title set facts_at = facts_at - interval '6 minutes', champs_at = champs_at - interval '40 minutes'; select casino_title_tick()`);

const browser = await launch();
try {
  const [fan, alive] = [await makeUser(cfg, 1), await makeUser(cfg, 2)];
  for (const u of [fan, alive]) await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  const team = sql(`select team_id from teams where user_id = '${alive.id}'`);
  sql(`insert into teams (team_id, team_name) values (8591, 'Blinkstradamus Longname'), (8592, 'DaddyFreeman'), (8593, 'Ackbar') on conflict do nothing;
    delete from playoffs where season >= 2026; insert into playoffs values (2026, ${team}, 1, 'auto'), (2026, 8591, 2, 'auto'), (2026, 8592, 3, 'auto'), (2026, 8593, 4, 'auto');
    delete from picks; delete from casino_title;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, winner, "Status") select 97000 + i, 2026, 17, true, ${ct('-3 days')}, 'H' || i, 'A' || i, -3.5, 'H' || i, 'final' from generate_series(1, 4) i;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, "Status") select 97000 + i, 2026, 18, true, ${ct('6 days')}, 'H' || i, 'A' || i, -3.5, '' from generate_series(5, 7) i;
    insert into picks (team_id, game_id, pick) select t, 97000 + i, case when t = 8591 and i > 1 then 'A' else 'H' end || i from unnest(array[${team}, 8591, 8592, 8593]) t, generate_series(1, 4) i;
    update casino_sports_cfg set enabled = true; update casino_title_cfg set enabled = true`);
  settle();
  const { ctx, page } = await newContext(browser);
  page.setDefaultTimeout(25000);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, fan);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  const t = id => page.getByTestId(id), row = id => page.locator(`[data-testid="title-row"][data-team="${id}"]`);
  const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/title-${n}.png` }); };
  const bal = async () => Number(await t('casino-balance').innerText().then(x => x.replace(/\D/g, '')));
  await t('sports-view-title').click();
  await row(team).waitFor({ timeout: 30000 });
  ok(await page.getByTestId('title-row').count() === 4, 'four contenders');
  ok(/7 playoff games left/.test(await t('title-status').innerText()), await t('title-status').innerText());
  const chances = await page.locator('[data-testid="title-row"] > b').allInnerTexts();
  ok(Math.abs(chances.reduce((a, c) => a + parseInt(c, 10), 0) - 100) <= 2, `chances add up: ${chances.join(' ')}`);
  await noHorizontalScroll(page, 'the odds');
  const clipped = await page.locator('.cz-sub button:visible, .ctt-r .csb-o:visible, .ctt-r > b:visible').evaluateAll(bs => bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.innerText));
  ok(!clipped.length, `nothing cut off ${clipped.join(' | ')}`);
  const small = await page.locator('.ctt-r .csb-o:visible').evaluateAll(bs => bs.filter(b => b.getBoundingClientRect().height < 44).length);
  ok(small === 0, 'price buttons are 44 px tall');
  await shot('1-board');

  // a bet: once, however hard they tap
  await row(8592).locator('button').click();
  await t('title-bet-amount').fill('250');
  await noHorizontalScroll(page, 'the bet box');
  await t('title-place').scrollIntoViewIfNeeded();
  await shot('2-slip');
  await t('title-place').evaluate(b => { b.click(); b.click(); });
  await t('title-place').waitFor({ state: 'detached' });
  await page.waitForTimeout(800);
  ok(await bal() === 9750 && sql(`select count(*) from casino_future_bets b join casino_sports_tickets k on k.id = b.ticket_id where k.user_id = '${fan.id}'`) === '1', 'in, and paid for once');

  // the price moves while the box is open
  await row(8593).locator('button').click();
  await t('title-bet-amount').fill('100');
  sql(`update casino_title_cfg set margin = 0.05`);
  await t('title-place').click();
  await page.waitForFunction(() => /price just moved/i.test(document.querySelector('[data-testid="title-msg"]')?.textContent || ''));
  ok(await bal() === 9750, 'the price moved: nothing taken, and it says so');
  sql(`update casino_title_cfg set margin = 0.025`);

  // kickoff: shut, picks show, the chance moves with the score
  sql(`insert into picks (team_id, game_id, pick) values (${team}, 97005, 'A5'), (8591, 97005, 'A5'), (8592, 97005, 'H5'), (8593, 97005, 'A5');
    update all_games set "Start (CT)" = ${ct('-1 hour')}, "Status" = 'in_progress', "Period" = 3, "Clock" = '4:00', "HomePts" = 30, "AwayPts" = 3 where "GameId" = 97005`);
  const before = chances[0];
  await t('sports-view-games').click(); await t('sports-view-title').click();
  await page.waitForFunction(() => /game is on/i.test(document.querySelector('[data-testid="title-status"]').textContent));
  ok(await page.locator('.ctt-r .csb-o:not([disabled])').count() === 0 && await page.locator('[data-testid="title-place"]').count() === 0, 'a game is on: no betting');
  ok((await row(8592).locator('> b').innerText()) !== before, `the chance moved with the score: ${await row(8592).locator('> b').innerText()}`);
  await shot('3-playing');

  // still in it: only on yourself
  const two = await newContext(browser), pg2 = two.page;
  pg2.setDefaultTimeout(40000); await pg2.setViewportSize({ width: 375, height: 667 });
  sql(`update all_games set "Status" = 'final', winner = 'H5' where "GameId" = 97005`); settle();
  await signInFast(cfg, pg2, alive); await pg2.goto(`${cfg.base}casino.html#sportsbook`);
  await pg2.getByTestId('sports-view-title').click();
  await pg2.locator(`[data-testid="title-row"][data-team="${team}"]`).waitFor({ timeout: 30000 });
  ok(await pg2.locator('.ctt-r .csb-o:not([disabled])').count() === 1 && await pg2.locator(`[data-team="${team}"] .csb-o:not([disabled])`).count() === 1, 'a contender can only tap their own price');
  ok(/only bet on yourself/.test(await pg2.getByTestId('title-status').innerText()), 'and is told why');
  if (shots) await pg2.screenshot({ path: `${shots}/title-4-mine.png` });

  // the end: paid by itself, and it shows under My bets
  sql(`update all_games set "Status" = 'final', winner = "Home", "Start (CT)" = ${ct('-5 hours')} where "GameId" in (97006, 97007);
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, winner, "Status") select 97000 + i, 2026, 19, true, ${ct('-5 hours')}, 'H' || i, 'A' || i, -3.5, 'H' || i, 'final' from generate_series(8, 11) i`);
  settle(); 
  await t('sports-view-bets').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="sports-future"]')?.dataset.status === 'won');
  ok(/DaddyFreeman/.test(await t('sports-future').innerText()) && await bal() > 9750, `paid: ${(await t('sports-future').innerText()).replace(/\s+/g, ' ')}`);
  await shot('5-paid');
  await t('sports-view-title').click();
  await page.waitForFunction(() => /DaddyFreeman won it/.test(document.querySelector('[data-testid="title-status"]').textContent));
  ok(true, 'the board says who won');
  sql(`update casino_title_cfg set enabled = false`);
  await t('sports-view-games').click(); await t('sports-view-title').click();
  await page.waitForFunction(() => /closed right now/.test(document.querySelector('[data-testid="title-status"]').textContent));
  ok(true, 'the off switch');
  ok(errs(page).length + errs(pg2).length === 0, `no page errors ${[...errs(page), ...errs(pg2)].join(' | ')}`);
  await ctx.close(); await two.ctx.close();
} catch (e) { ok(false, e.message); } finally { await browser.close(); sql(`delete from playoffs where season = 2026; delete from picks; delete from all_games where "GameId" between 97001 and 97011`); await cleanup(cfg); }
console.log(fails ? `${fails} FAILED` : 'all good');
process.exit(fails ? 1 : 0);
