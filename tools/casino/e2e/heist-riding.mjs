// tools/casino/e2e/heist-riding.mjs: thrown out of Vegas with a sports bet still open (Charlie, 2026-12-24: "It's not
// letting me try to rob the casino"). The heist wants nothing riding: the curb has to say so where it can be read, going
// back to settle up must not cost the try, and once the bet is cashed out the curb comes back and the heist goes in.
// LOCAL lite stack only, with a real finger:
//   source /tmp/czlite/8871/env.sh; [PW_BROWSER=webkit] node tools/casino/e2e/heist-riding.mjs local --base $BASE [--size se|14] [--n 1] [--shots dir]
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('heist-riding.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8871/')), shots = arg('--shots'), size = arg('--size', 'se'), n = Number(arg('--n', 1));
cfg.teamBase = 9200 + n * 10;
const [w, h] = { se: [375, 667], 14: [390, 844] }[size], P = `${process.env.PW_BROWSER || 'chromium'} ${size}`;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${P}: ${what}`); if (!cond) fails++; return cond; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const G = 990000 + n, T = 7000000 + n;
const price = JSON.stringify({ g: String(G), m: 'ml', p: 'home', l: null, age: 0, win: 0.5, safe: 0.5, why: null, home_id: `h${G}`, home: null, away: null });
const feed = () => sql(`select casino_cash_push('{"rows": [${price}]}'); update casino_sports_games set read_at = now() where id = ${G}`);
const browser = await launch(); let timer;
try {
  const u = await makeUser(cfg, 1);
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  // Vegas with 80,000 on a game tomorrow, then the wallet is gone: security throws him out
  sql(`update casino_sports_cfg set enabled = true; update casino_cash_cfg set enabled = true;
    insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, detail, read_at)
      values (${G}, 'nfl', current_date, now() + interval '1 day', 'pre', 'h${G}', 'a${G}', 'Home', 'Away', 'HM', 'AW', '', now());
    insert into casino_vip (user_id, status, club_at) values ('${u.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now();
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (${T}, '${u.id}', gen_random_uuid(), 80000, 160000, now() - interval '2 hours');
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id) values (${T}, ${G}, 'ml', 'home', 100, now() + interval '1 day', 'h${G}', 'a${G}')`);
  sql(`update casino_wallets set balance = 0, room = 'vegas', diamond_seen_at = now(), black_seen_at = now(), lord_seen_reign = 99999 where user_id = '${u.id}'`);
  const vip = () => JSON.parse(sql(`select row_to_json(v) from casino_vip v where user_id = '${u.id}'`)), tries = () => Number(sql(`select count(*) from casino_rob_log where user_id = '${u.id}'`));
  ok(vip().status === 'out' && vip().kick_no === 1, 'thrown out with 0 in the wallet and 80,000 on an open bet');
  feed(); timer = setInterval(feed, 1000);

  const { page } = await newContext(browser, 'iphone');
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.setViewportSize({ width: w, height: h });
  await signInFast(cfg, page, u);
  await page.addInitScript(() => { window.__czCineSpeed = 25; });
  await page.goto(`${cfg.base}casino.html`);
  const shot = async x => { if (shots) await page.screenshot({ path: `${shots}/hr-${P.replace(/ /g, '-')}-${x}.png` }); };
  const curb = page.getByTestId('casino-curb'), rob = page.getByTestId('casino-curb-rob');
  await rob.waitFor({ timeout: 45000 }); await page.waitForTimeout(600); await shot('1-curb');
  // what a person can read: some text about the open bets, with nothing on top of it
  const reads = () => page.evaluate(() => [...document.querySelectorAll('.cv-choices p, .czn-text')].some(e => {
    const r = e.getBoundingClientRect(), hit = r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return /bets?\b/i.test(e.textContent) && hit && (e.contains(hit) || hit.contains(e)) && r.top >= 0 && r.bottom <= innerHeight; }));
  ok(await reads(), 'the curb says the open bet has to settle first');
  await rob.tap(); await page.waitForTimeout(1200); await shot('2-tapped');
  ok(tries() === 0 && vip().robbed_kick === 0, 'the server turns it down and the try is not used');
  ok(await reads(), 'after the tap the reason is on screen, not behind the scene');
  ok(await rob.isEnabled(), 'the button works again');
  await page.getByTestId('casino-curb-back').tap(); await curb.waitFor({ state: 'detached', timeout: 5000 });
  ok(vip().curb_done_no === 0, 'going back to settle up keeps the try');
  await page.waitForTimeout(1500); ok(!(await curb.count()), 'no curb while the bet is open');

  await page.getByTestId('casino-tab-sportsbook').tap({ timeout: 10000 });
  await page.locator('[data-view="bets"]').first().waitFor({ timeout: 15000 }); await page.locator('[data-view="bets"]').first().tap();
  await page.getByTestId('cash-ask').first().tap({ timeout: 20000 }); await page.getByTestId('cash-yes').tap(); await shot('3-cashing');
  const back = await rob.waitFor({ timeout: 40000 }).then(() => true, () => false); await page.waitForTimeout(600); await shot('4-curb-again');
  const bal = Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
  ok(bal > 70000 && bal < 80000, `cashed out for ${bal}`);
  if (ok(back, 'nothing riding: the curb is back with the robbery')) {
    ok(!(await reads()), 'and no longer talks about open bets');
    await page.evaluate(() => { window.__czCineHold = 'undercover'; });
    await rob.tap(); await page.locator('[data-testid="casino-cine"][data-cine="cz-cine-heist"]').waitFor({ timeout: 15000 }); await page.waitForTimeout(900); await shot('5-heist');
    ok(tries() === 1 && vip().robbed_kick === 1, 'the heist goes in, once');
  }
  ok(!errs.length, `no page errors ${errs.join(' | ')}`);
} finally {
  clearInterval(timer);
  sql(`delete from casino_sports_tickets where id = ${T}; delete from casino_cash_prices where game_id = ${G}; delete from casino_sports_games where id = ${G}`);
  await cleanup(cfg); await browser.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
