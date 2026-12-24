// tools/casino/e2e/betflow.mjs: can a person actually place a bet? LOCAL lite stack only (see sportsbook.mjs for how to run).
//   [PW_BROWSER=webkit] node tools/casino/e2e/betflow.mjs local --size se|14|mac --rooms vegas,main --base URL [--n 1] [--shots dir]
// 2026-12-23: every sportsbook test passed while Charlie couldn't bet. They used Playwright's click(), which scrolls the
// button into view, waits until nothing covers it, and never gets caught by a redraw. Here a tap is a finger: it lands on
// a point, whatever is there gets it, and prices keep moving meanwhile. The player is his: commissioner, 1,010,869.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('betflow.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8841/')), shots = arg('--shots'), size = arg('--size', 'se'), n0 = Number(arg('--n', 1));
cfg.teamBase = 8600 + n0 * 10;
const [w, h] = { se: [375, 667], 14: [390, 844], mac: [1280, 800] }[size], phone = size !== 'mac';
let fails = 0;
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const G = 970000 + n0 * 100;   // this run's own games: several runs share a stack
const game = (i, live) => `(${G + i}, 'nfl', current_date, now() + interval '${live ? '-90 minutes' : `${20 + i} hours`}', '${live ? 'in' : 'pre'}', 'h${G + i}', 'a${G + i}', 'Home ${i}', 'Away ${i}', 'HM${i}', 'AW${i}',
  ${live ? '14, 10' : 'null, null'}, '${live ? '8:14 - 3rd' : 'x'}', now(), ${live ? 'null, null, null, null, null, null, null, null' : '-3.5, -110, -110, 48.5, -110, -110, -170, 150'}, now())`;
sql(`update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 3;
  insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at,
    spread_home, spread_home_px, spread_away_px, total, over_px, under_px, ml_home, ml_away, lines_at)
  values ${[game(0, true), ...[1, 2, 3, 4].map(i => game(i))].join(',')}`);
// the market: a new live price every second, a new pregame price on game 4 (nobody bets it) as often
let k = 0, wide = 0;
const feed = () => { k++; sql(`insert into casino_sports_live (game_id, at, home_score, away_score, ml_bid, ml_ask, spread, spread_bid, spread_ask, total, total_bid, total_ask)
    values (${G}, now(), 14, 10, ${0.55 + (k % 2) / 100}, ${0.56 + (k % 2) / 100}, -3.5, 0.50, 0.51, 51.5, ${wide ? 0.3 : 0.49}, 0.50)
    on conflict (game_id) do update set at = now(), ml_bid = excluded.ml_bid, ml_ask = excluded.ml_ask, total_bid = excluded.total_bid;
  update casino_sports_games set read_at = now(), live_at = now(), lines_at = now(), over_px = case when id = ${G + 4} then ${-105 - (k % 9)} else over_px end where id between ${G} and ${G + 4};
  select casino_sports_live_decide()`); };
feed(); const timer = setInterval(feed, 1000);

const browser = await launch();
async function room(name, no) {
  const P = `${process.env.PW_BROWSER || 'chromium'} ${size} ${name}`;
  const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${P}: ${what}`); if (!cond) fails++; };
  const u = await makeUser(cfg, no, 'commish');
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  const start = name === 'tenm' ? 12000000 : 1010869, st = { vegas: 'vegas', evil: 'evil' }[name] || 'none';
  sql(`update casino_wallets set balance = ${start}, room = '${name}', diamond_seen_at = now(), black_seen_at = now(), lord_seen_reign = 99999 where user_id = '${u.id}';
    insert into casino_vip (user_id, status) values ('${u.id}', '${st}') on conflict (user_id) do update set status = excluded.status`);
  const { ctx, page } = await newContext(browser, phone ? 'iphone' : 'desktop');
  await page.setViewportSize({ width: w, height: h });
  await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  await page.locator('.csb-o').first().waitFor({ timeout: 45000 });
  // the pop-ups that greet him, closed the way he would
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(700);
    await page.evaluate(() => { const q = '.czl button, .cv-modal button, .tm-modal button, .czd-card-wrap button, .czo-pop button, .cz-modal:not([hidden]) button';
      const bs = [...document.querySelectorAll(q)].filter(b => b.offsetWidth); (bs.find(b => /later|not now|stay|no thanks|close/i.test(b.innerText)) || bs[0])?.click(); });
  }
  const shot = async x => { if (shots) await page.screenshot({ path: `${shots}/bf-${P.replace(/ /g, '-')}-${x}.png` }); };
  // A finger: find it on screen, lift it 90 ms later, whatever happened in between.
  const tap = async (sel, { redraw = false } = {}) => {
    const p = await page.evaluate(s => {
      const e = document.querySelector(s); if (!e) return null;
      const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
      return { x, y, bottom: r.bottom, free: e.contains(hit), by: hit ? hit.className || hit.tagName : 'nothing' };
    }, sel);
    if (!p || !p.free || p.y > h || p.y < 0) { ok(false, `${sel} can be tapped (${p ? `covered by ${p.by}` : 'not there'})`); return null; }
    if (phone && !redraw) await page.touchscreen.tap(p.x, p.y);
    else { await page.mouse.move(p.x, p.y); await page.mouse.down(); if (redraw) await page.waitForTimeout(4600); else await page.waitForTimeout(90); await page.mouse.up(); }
    await page.waitForTimeout(150);
    return p;
  };
  // people scroll to a game before they tap it
  const see = i => page.evaluate(g => { const e = document.querySelector(`.csb-g[data-id="${g}"]`), r = e.getBoundingClientRect(); scrollBy({ top: r.top - 170, behavior: 'instant' }); }, G + i);
  const odd = (i, m, p) => `.csb-o[data-g="${G + i}"][data-m="${m}"][data-p="${p}"]`;
  const go = '[data-testid="sports-place"]', text = s => page.locator(s).innerText();
  const tickets = () => Number(sql(`select count(*) from casino_sports_tickets where user_id = '${u.id}'`));
  let seen = 0;
  const gone = async () => {   // the receipt, then Done
    const up = await page.locator('[data-testid="sports-done"]').waitFor({ timeout: 15000 }).then(() => true, () => false);
    if (up) { if (!seen++) { await page.waitForTimeout(700); await shot('6-receipt'); } await tap('[data-testid="sports-done-ok"]'); }
    return up && page.locator('.csb-bar').isHidden();
  };
  const min = { vegas: 5000, evil: 5000, tenm: 100000 }[name] || 100;
  await page.locator('[data-testid="sports-league-nfl"]').click();
  await page.locator(odd(1, 'spread', 'home')).waitFor();

  // a single: price, button, done
  await see(1); await tap(odd(1, 'spread', 'home'));
  ok(await page.locator('[data-testid="sports-bet-amount"]').isVisible() && new RegExp(`^bet ${min.toLocaleString('en-US')}$`, 'i').test((await text(go)).trim()), `one tap on a price: the slip is up, "${(await text(go)).trim()}"`);
  await shot('1-single');
  await noHorizontalScroll(page, P);
  const p = await tap(go);
  if (phone) ok(p && p.bottom <= h - 44, `the button is clear of Safari's toolbar strip (${p && Math.round(h - p.bottom)} px)`);
  ok(await gone() && tickets() === 1, 'a single is in: two taps');

  // a parlay, the slip staying up while the second and third picks are made
  await see(1); await tap(odd(1, 'ml', 'away')); await see(2); await tap(odd(2, 'total', 'over')); await see(3); await tap(odd(3, 'spread', 'away'));
  ok(await page.locator('[data-testid="sports-leg"]').count() === 3, 'three picks from three games, the slip never in the way');
  await shot('2-parlay');
  await tap(go);
  ok(await gone() && tickets() === 2, 'a parlay is in');

  // the same three as separate bets, one with its own amount
  await see(1); await tap(odd(1, 'ml', 'away')); await see(2); await tap(odd(2, 'total', 'over')); await see(3); await tap(odd(3, 'spread', 'away'));
  await tap('[data-testid="sports-how-singles"]');
  await page.locator('[data-testid="sports-own"]').nth(1).fill(String(min * 2));
  ok(new RegExp(`place 3 bets: ${(min * 4).toLocaleString('en-US')}`, 'i').test(await text(go)), `singles: ${await text(go)}`);
  await page.locator('[data-testid="sports-own"]').nth(1).blur(); await page.waitForTimeout(400);
  await shot('2b-singles');
  await tap(go);
  ok(await gone() && tickets() === 5, 'three singles are in, one tap');

  // Max with a million: the most one ticket may pay, said out loud, and it goes in
  if (name !== 'main') {
    await see(2); await tap(odd(2, 'ml', 'home')); await tap('[data-testid="sports-bet-max"]');
    ok(/629,630/.test(await text(go)) || sql(`select balance < 629630 from casino_wallets where user_id = '${u.id}'`) === 't', `Max is a bet that can win: ${await text(go)}`);
    await page.locator('[data-testid="sports-bet-amount"]').fill(String(Math.min(start - min * 2, 900000)));
    ok(/make it/i.test(await text(go)) && /more than 1,000,000/.test(await text('[data-testid="sports-msg"]')), 'typed too big: the slip says why and the button fixes it');
    await shot('3-toobig');
    await page.locator('[data-testid="sports-bet-amount"]').fill(String(min)); await page.locator('[data-testid="sports-bet-amount"]').blur();
    await page.locator('.csb-x').first().click();
  }

  // live, with the price moving every second; pressed long enough for a refresh to land under the finger
  await see(0); await tap(odd(0, 'spread', 'home'), { redraw: true });
  ok(await page.locator(go).isVisible(), 'a slow press on a live price still counts');
  await tap('.csb-open', { redraw: true });
  ok(!(await page.locator(go).isVisible()), 'a slow press on the slip bar still counts');
  await tap('.csb-open'); await tap(go, { redraw: true });
  await page.waitForTimeout(300);
  ok(/checking the price|placing/i.test(await text(go).catch(() => '')) || tickets() === 6, 'and on the Bet button');
  await shot('4-live');
  ok(await gone() && tickets() === 6, 'a live bet is in');

  // a side that isn't offered answers a tap
  wide++;
  await page.waitForFunction(g => document.querySelector(`.csb-g[data-id="${g}"] .is-off`), G, { timeout: 12000 });
  await see(0); await tap(`.csb-g[data-id="${G}"] .is-off`);
  ok(await page.waitForFunction(() => /isn't offered right now/.test(document.body.innerText), null, { timeout: 4000 }).then(() => true, () => false), 'a price that is off says so');
  wide--;

  // the keyboard: the button stays above it
  if (phone) {
    await see(1); await tap(odd(1, 'spread', 'home'));
    await page.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { value: innerHeight - 291, configurable: true }); vv.dispatchEvent(new Event('resize')); });
    const b = await page.locator(go).boundingBox(), a = await page.locator('[data-testid="sports-bet-amount"]').boundingBox();
    ok(b.y + b.height <= h - 291 && a.y > 100, 'keyboard up: the amount and the button are both in sight');
    await shot('5-keyboard');
  }
  const errs = page._errors.filter(e => !/bowlmania_status/.test(e));
  ok(!errs.length, `no page errors ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
}
try {
  let no = 0;
  await Promise.all(arg('--rooms', 'vegas').split(',').map(r => room(r, ++no).catch(e => { console.log(`FAIL ${size} ${r}: ${e.message.slice(0, 400)}`); fails++; })));
} finally {
  clearInterval(timer);
  sql(`delete from casino_sports_asks where game_id between ${G} and ${G + 4}; delete from casino_sports_tickets where id in (select ticket_id from casino_sports_legs where game_id between ${G} and ${G + 4});
    delete from casino_sports_live where game_id = ${G}; delete from casino_sports_games where id between ${G} and ${G + 4}`);
  await browser.close(); console.log(await cleanup(cfg));
}
process.exit(fails ? 1 : 0);
