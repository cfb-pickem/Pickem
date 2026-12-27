// tools/casino/e2e/fun.mjs: Picky's Ten and the House Records on a phone (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/fun.mjs local [--shots DIR]
// Off = nothing drawn. Three players play the same ten hands: same cards, no early look at each other's scores, a reload mid-hand,
// no balance ever moves, the board and the hand-by-hand after; then the records wall and the one line when a mark is mine.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0, n = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch(), us = [];
sql("update casino_fun_cfg set enabled = false; delete from casino_ten_runs; delete from casino_ten_days; delete from casino_records; delete from casino_streaks");
for (let i = 1; i <= 3; i++) { const u = await makeUser(cfg, 700 + i + Math.floor(Math.random() * 90) * 3); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter'); us.push(u); }
const [A, B, C] = us;
const { page } = await newContext(b); await page.setViewportSize({ width: 390, height: 664 });
const T = id => page.getByTestId(id), shot = async (n, full) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: !!full }); };
const open = async h => { await page.goto(`${cfg.base}casino.html?n=${++n}#${h}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); };
await signInFast(cfg, page, A);
await open('leaderboard'); await page.waitForTimeout(1500);
if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click();
ok(!(await T('casino-ten').isVisible()) && !(await T('casino-records').isVisible()), 'switched off: neither is in the lobby');
sql("update casino_fun_cfg set enabled = true");
// yesterday had a winner
sql(`insert into casino_ten_days values (casino_ten_day() - 1, '[]'); insert into casino_ten_runs (day, user_id, stack, hand_no, finished_at) values (casino_ten_day() - 1, '${B.id}', 1850, 10, now() - interval '1 day')`);
// today's cards, stacked: hand 1 splits, hand 2 blackjack, hand 3 doubles
await rpcAs(cfg, C.s, 'casino_ten_bet', { p_bet: 100 });
sql(`update casino_ten_days set shoes = jsonb_set(jsonb_set(jsonb_set(shoes, '{0}', '{"p": [7, 20, 2, 9, 9, 10, 1, 1, 1, 1], "d": [5, 9, 22, 1, 1]}'), '{1}', '{"p": [0, 9, 2, 9, 9], "d": [5, 9, 22, 1, 1]}'), '{2}', '{"p": [4, 5, 9, 9, 9], "d": [9, 7, 22, 1, 1]}') where day = casino_ten_day()`);
sql(`delete from casino_ten_runs where user_id = '${C.id}'`);
const bal0 = sql(`select sum(balance) || ' ' || (select count(*) from casino_ledger) from casino_wallets`);
await open('leaderboard'); await T('ten-line').waitFor();
ok(/same cards for everybody/.test(await T('ten-line').textContent()) && /Yesterday's winner: .*1,850/.test(await T('ten-last').textContent()), `lobby: ${await T('ten-last').textContent()}`);
await shot('1-lobby', true);
await T('ten-open').tap(); await T('ten-deal').waitFor(); await page.waitForTimeout(700); await shot('2-start');
ok(await page.evaluate(() => { const r = document.querySelector('[data-testid="ten-deal"]').getBoundingClientRect(); return r.bottom <= innerHeight; }), 'Deal is on the first screen');
const say = re => page.waitForFunction(r => new RegExp(r).test(document.querySelector('[data-testid="ten-say"]')?.textContent || ''), re, { timeout: 15000 });
await T('ten-bet-200').tap(); await T('ten-deal').tap(); await T('ten-split').waitFor(); await shot('3-hand');
ok(await T('ten-stack').textContent() === '800' && await T('ten-split').isEnabled() && /Hand 1 of 10/i.test(await T('ten').textContent()), 'the bet leaves the points; split is offered');
await T('ten-split').tap(); await T('ten-hand').nth(1).waitFor(); await page.waitForTimeout(1800); await shot('4-split');
await open('ten'); await T('ten-hit').waitFor();
ok(await T('ten-hand').count() === 2 && await T('ten-stack').textContent() === '600', 'a reload lands back on the same split hand');
await T('ten-stand').tap(); await page.waitForTimeout(400); await T('ten-stand').tap(); await say('.'); await T('ten-deal').waitFor(); await shot('5-result');
ok(/Dealer busts\. \+400/.test(await T('ten-say').textContent()) && !(await T('ten-board').count()), `result: ${await T('ten-say').textContent()}`);
await T('ten-bet-500').tap(); await T('ten-deal').tap(); await say('Blackjack'); await page.waitForTimeout(700);
ok(await T('ten-stack').textContent() === '2,150', 'blackjack pays 3 to 2 in points');
const finish = async (u, bet) => { let v; for (;;) { v = (await rpcAs(cfg, u.s, 'casino_wall')).ten; if (v.me?.done) return v;
  if (v.me?.live) { const h = v.me.live.hands[v.me.live.active]; await rpcAs(cfg, u.s, 'casino_ten_act', { p_action: h.total < 17 ? 'hit' : 'stand' }); }
  else await rpcAs(cfg, u.s, 'casino_ten_bet', { p_bet: Math.min(bet, v.me?.stack ?? 1000) }); } };
await finish(B, 100);
ok(!JSON.stringify((await rpcAs(cfg, A.s, 'casino_wall')).ten).includes('"board"'), 'B is done: A, still playing, hears only that somebody finished');
// A's last hands: all but one through the API, the last one on the page
for (let v; ;) { v = (await rpcAs(cfg, A.s, 'casino_wall')).ten; if (v.me.live) await rpcAs(cfg, A.s, 'casino_ten_act', { p_action: 'stand' }); else if (v.me.hand_no === 9) break; else await rpcAs(cfg, A.s, 'casino_ten_bet', { p_bet: 50 }); }
await open('ten'); await T('ten-deal').tap();
await page.waitForFunction(() => { const s = document.querySelector('[data-testid="ten-stand"]'); if (s && !s.disabled) s.click(); return !!document.querySelector('[data-testid="ten-land"]'); }, null, { timeout: 20000, polling: 300 });
await shot('6-last'); ok(!(await T('ten-board').count()), 'the place is behind one more tap');
await T('ten-land').tap(); await T('ten-board').waitFor(); await page.waitForTimeout(400); await shot('7-board');
ok(await T('ten-board-row').count() === 2, 'the board: everybody who finished');
await page.locator('.ct-board summary').first().tap(); await page.waitForTimeout(200); await shot('8-compare', true);
ok(await page.locator('.ct-cmp tbody tr').count() === 10, 'hand by hand');
ok(await rpcAs(cfg, A.s, 'casino_ten_bet', { p_bet: 50 }).then(() => false, e => /played today/.test(String(e))), 'one try a day');
ok(sql(`select sum(balance) || ' ' || (select count(*) from casino_ledger) from casino_wallets`) === bal0, 'no wallet or ledger row moved');
// records: B holds the week's best slot hit; I beat it
const res = (u, game, kind, bet, pay, sum) => sql(`select casino_result_log('${u.id}', '${game}', '${kind}', ${bet}, ${pay}, '${JSON.stringify(sum)}')`);
res(B, 'slots', 'tailgate', 200, 4000, { pay: 4000, machine: 'tailgate' });
for (let i = 0; i < 4; i++) res(B, 'blackjack', 'hand', 100, 200, { hands: [{ cards: [1, 2, 3, 4, 1, 14], result: 'win' }] });
await open('leaderboard'); await T('record-slot_x').waitFor(); await page.waitForTimeout(500); await shot('9-records', true);
ok(/20x the bet.*Tailgate Inferno/.test(await T('record-slot_x').textContent()) && /^.*4/.test(await T('record-bj_streak').textContent()), `wall: ${await T('record-slot_x').textContent()}`);
await page.locator('[data-tab="slots"]').tap(); await page.waitForTimeout(1500);
res(A, 'slots', 'classic', 100, 4200, { pay: 4200, machine: 'classic' });
const rows = await rpcAs(cfg, A.s, 'casino_history', { p_game: 'slots' });
await page.evaluate(rows => document.dispatchEvent(new CustomEvent('casino:history', { detail: { game: 'slots', testid: 'x', rows, tally: { rounds: 1, wagered: 0, paid: 0, best: 0, lastId: 0 }, round: true } })), rows);
await page.waitForFunction(() => /All-time record: 42x the bet/.test(document.body.innerText), null, { timeout: 5000 }).then(() => ok(true, 'my new mark is said once'), () => ok(false, 'my new mark is said once')); await shot('10-notice');
await page.evaluate(() => scrollTo(0, 0)); await page.locator('[data-tab="leaderboard"]').tap(); await page.waitForTimeout(600);
ok(/You/.test(await T('record-slot_x').textContent()), 'and my name is on the wall');
await T('leaderboard-more').first().tap(); await page.waitForTimeout(200); await shot('11-lobby-open', true);
ok(await page.getByTestId('leaderboard-peak').first().isVisible(), 'a tap opens a player');
for (const w of [320, 375, 1280]) { await page.setViewportSize({ width: w, height: 667 }); await page.waitForTimeout(150); ok(await noHorizontalScroll(page, w).then(() => true, () => false), `no sideways scroll at ${w}`); if (w === 1280) await shot('12-desktop', true); }
ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
await b.close(); process.exit(bad ? 1 : 0);
