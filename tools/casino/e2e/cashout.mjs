// tools/casino/e2e/cashout.mjs: cashing out in My bets with a real finger. LOCAL lite stack only (see sportsbook.mjs for how to run).
//   [PW_BROWSER=webkit] node tools/casino/e2e/cashout.mjs local --size se|14|mac --base URL [--n 1] [--shots dir]
// A pretend program pushes a new price every second. Tickets are written straight into the database: an in-game single, a
// parlay with a won leg, one being played and one not started, a bet before its game, and one on our own playoffs.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('cashout.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8871/')), shots = arg('--shots'), size = arg('--size', 'se'), n0 = Number(arg('--n', 1));
cfg.teamBase = 8700 + n0 * 10;
const [w, h] = { se: [375, 667], 14: [390, 844], mac: [1280, 800] }[size], phone = size !== 'mac', P = `${process.env.PW_BROWSER || 'chromium'} ${size}`;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${P}: ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const G = 980000 + n0 * 100, I = 6000000 + n0 * 100;      // this run's own games and tickets
const F = { p: 0.6, why: null, dead: false, wob: true };
let k = 0;
const row = (g, p, why, live) => JSON.stringify({ g: String(G + g), m: 'ml', p: 'home', l: null, age: 0, win: why ? null : p, safe: why ? null : p, why, home_id: `h${G + g}`, home: live ? 14 : null, away: live ? 10 : null });
const feed = () => { if (F.dead) return; k++; const j = F.wob ? (k % 2) / 200 : 0;
  sql(`select casino_cash_push('{"rows": [${row(0, F.p + j, F.why, true)}, ${row(1, F.p2 ?? 0.5 + j, null, true)}, ${row(2, 0.4, null, false)}]}');
    update casino_sports_games set read_at = now() where id between ${G} and ${G + 3}`); };
const browser = await launch(); let timer;
try {
  const u = await makeUser(cfg, 1, 'commish');
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  const team = 8900 + n0 * 10;
  sql(`update casino_wallets set balance = 1000000, room = 'vegas', diamond_seen_at = now(), black_seen_at = now(), lord_seen_reign = 99999 where user_id = '${u.id}';
    insert into casino_vip (user_id, status) values ('${u.id}', 'vegas') on conflict (user_id) do update set status = excluded.status;
    update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 3; update casino_cash_cfg set enabled = true;
    insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at)
      select ${G} + i, 'nfl', current_date, now() + case when i = 2 then interval '1 day' else interval '-90 minutes' end, case when i = 2 then 'pre' when i = 3 then 'final' else 'in' end, 'h' || ${G} + i, 'a' || ${G} + i, 'Home ' || i, 'Away ' || i, 'HM' || i, 'AW' || i,
             case when i = 2 then null else 14 end, case when i = 2 then null else 10 end, '8:14 - 3rd', now() from generate_series(0, 3) i;
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select i, '${u.id}', gen_random_uuid(), s, p, now() - interval '100 minutes' + (i || ' milliseconds')::interval
      from (values (${I}, 10000, 20000), (${I + 1}, 5000, 50000), (${I + 2}, 7000, 17500)) v(i, s, p);
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id, result, home_score, away_score)
      select t, ${G} + g, 'ml', 'home', px, now() - interval '90 minutes' + case when g = 2 then interval '26 hours' else interval '0' end, 'h' || ${G} + g, 'a' || ${G} + g, r, 14, 10
      from (values (${I}, 0, 100, null), (${I + 1}, 3, 100, 'win'), (${I + 1}, 1, 100, null), (${I + 1}, 2, 150, null), (${I + 2}, 2, 150, null)) v(t, g, px, r);
    insert into casino_ledger (user_id, game, delta, balance_after) select '${u.id}', 'test', 0, 1000000 where false`);
  if (n0 === 1) sql(`insert into teams (team_id, team_name) select ${team} + i, 'Contender ' || i from generate_series(1, 4) i on conflict do nothing;
    delete from playoffs where season >= 2026; insert into playoffs select 2026, ${team} + i, i, 'auto' from generate_series(1, 4) i; delete from casino_title;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, winner, "Status") select 98000 + i, 2026, 17, true, to_char((now() - interval '3 days') at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS'), 'H' || i, 'A' || i, -3.5, 'H' || i, 'final' from generate_series(1, 4) i on conflict do nothing;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, "Status") select 98000 + i, 2026, 18, true, to_char((now() + interval '6 days') at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS'), 'H' || i, 'A' || i, -3.5, '' from generate_series(5, 7) i on conflict do nothing;
    insert into picks (team_id, game_id, pick) select ${team} + t, 98000 + i, case when t = 1 and i > 1 then 'A' else 'H' end || i from generate_series(1, 4) t, generate_series(1, 4) i on conflict do nothing;
    update casino_title_cfg set enabled = true; select casino_title_tick(); update casino_title set facts_at = facts_at - interval '6 minutes'; select casino_title_tick();
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (${I + 3}, '${u.id}', gen_random_uuid(), 3000, 9000, now() - interval '2 hours')`);
  if (n0 === 1) { const cols = sql(`select string_agg(column_name || ':' || is_nullable || ':' || coalesce(column_default, ''), ' ' order by ordinal_position) from information_schema.columns where table_name = 'casino_future_bets'`);
    try { sql(`insert into casino_future_bets (ticket_id, source, market, pick, price, label, title) values (${I + 3}, 'title', '2026', '${team + 2}', 200, 'Who wins our playoffs', 'Contender 2')`); } catch (e) { console.log(cols); throw e; } }
  feed(); timer = setInterval(feed, 1000);

  const { ctx, page } = await newContext(browser, phone ? 'iphone' : 'desktop');
  await page.setViewportSize({ width: w, height: h });
  await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  await page.locator('[data-testid="sports-view-bets"], [data-view="bets"]').first().waitFor({ timeout: 45000 });
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(700); await page.evaluate(() => { const q = '.czl button, .cv-modal button, .tm-modal button, .czd-card-wrap button, .czo-pop button, .cz-modal:not([hidden]) button';
    const bs = [...document.querySelectorAll(q)].filter(b => b.offsetWidth); (bs.find(b => /later|not now|stay|no thanks|close/i.test(b.innerText)) || bs[0])?.click(); }); }
  const shot = async x => { if (shots) await page.screenshot({ path: `${shots}/co-${P.replace(/ /g, '-')}-${x}.png` }); };
  // a finger lands on a point; whatever is there gets it
  const tap = async (sel, { slow = 90 } = {}) => {
    await page.evaluate(s => { const e = document.querySelector(s); if (e) { const r = e.getBoundingClientRect(); if (r.top < 150 || r.bottom > innerHeight - 90) scrollBy({ top: r.top - innerHeight / 2, behavior: 'instant' }); } }, sel);
    await page.waitForTimeout(60);
    const p = await page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y); return { x, y, hh: r.height, free: e.contains(hit), by: hit && (hit.className || hit.tagName) }; }, sel);
    if (!p || !p.free) { ok(false, `${sel} can be tapped (${p ? `covered by ${p.by}` : 'not there'})`); return null; }
    if (phone && slow === 90) await page.touchscreen.tap(p.x, p.y); else { await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(slow); await page.mouse.up(); }
    await page.waitForTimeout(150); return p;
  };
  const box = i => `[data-cash="${I + i}"]`, txt = i => page.locator(box(i)).innerText(), num = s => Number((/([\d,]+)/.exec(s) || [0, '0'])[1].replace(/,/g, ''));
  const until = (i, re, ms = 15000) => page.waitForFunction(([s, r]) => new RegExp(r, 'i').test(document.querySelector(s)?.innerText || ''), [box(i), re.source], { timeout: ms }).then(() => true, () => false);
  const st = i => sql(`select status || ' ' || payout from casino_sports_tickets where id = ${I + i}`), bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
  const asks = []; page.on('requestfinished', q => { if (/casino_cash_state/.test(q.url())) asks.push(Date.now()); });
  await tap('[data-view="bets"]');
  const all = n0 === 1 ? 4 : 3;
  for (let i = 0; i < all; i++) ok(await until(i, /cash out/), `${['an in-game single', 'a parlay: one won, one playing, one tomorrow', 'a bet before its game', 'a bet on our playoffs'][i]}: "${(await txt(i)).replace(/\s+/g, ' ')}"`);
  ok(num(await txt(0)) > 11400 && num(await txt(0)) < 12000, 'worth about 12,000, less the cut');
  await noHorizontalScroll(page, P); await shot('1-bets');
  const a0 = await txt(0); F.p = 0.66; ok(await page.waitForFunction(([s, a]) => { const t = document.querySelector(s).innerText; return t !== a && /1[23],\d/.test(t); }, [box(0), a0], { timeout: 12000 }).then(() => true, () => false), `it moves with the game: ${a0} -> ${await txt(0)}`);
  F.wob = false; await page.waitForTimeout(5500);

  // look, change your mind
  const p = await tap(`${box(0)} button`); if (phone) ok(p && p.hh >= 44, `the button is ${p && Math.round(p.hh)} px tall`);
  ok(/take/i.test(await txt(0)) && /keep the bet/i.test(await txt(0)), 'one tap asks'); await shot('2-sure');
  await tap(`${box(0)} [data-testid="cash-no"]`); ok(/cash out/i.test(await txt(0)) && st(0) === 'open 0', 'Keep the bet keeps it');
  // a slow finger, with refreshes landing under it
  await tap(`${box(0)} button`, { slow: 5200 }); ok(await page.locator(`${box(0)} [data-testid="cash-yes"]`).isVisible(), 'a slow press still counts');
  // the price falls while it waits: nothing happens
  let b0 = bal(); F.dead = true; await tap(`${box(0)} [data-testid="cash-yes"]`); ok(/checking the price/i.test(await txt(0)), 'then it checks the price'); F.p = 0.5; F.dead = false; await shot('3-wait');
  ok(await until(0, /still on/), `the price dropped: "${(await txt(0)).replace(/\s+/g, ' ')}"`); await shot('4-moved'); ok(st(0) === 'open 0' && bal() === b0, 'the bet is on, no money moved');
  // someone scores: no number, and why
  F.why = 'just scored'; ok((await until(0, /paused: someone just scored/) || (console.log('last looks', asks.slice(-6).map(x => ((Date.now() - x) / 1000).toFixed(1)).join(' '), sql(`select offer, why from casino_cash_value(${I}, clock_timestamp())`)), false)) && !/[\d,]{4,}/.test(await txt(0)) , `"${await txt(0)}"`); ok(await until(1, /cash out [\d,]/), 'the other tickets keep theirs'); await shot('5-paused');
  F.why = null; ok(await until(0, /cash out [\d,]/), 'and it comes back by itself');
  // twice as fast as a thumb can: once
  await tap(`${box(0)} button`); let want = num(await txt(0)); b0 = bal();
  await page.evaluate(s => { const b = document.querySelector(s); b.click(); b.click(); }, `${box(0)} [data-testid="cash-yes"]`);
  await page.waitForFunction(s => !document.querySelector(s), box(0), { timeout: 20000 }).catch(() => {});
  ok(st(0) === `cashed ${want}` && bal() === b0 + want, `in: ${want}, the amount shown, once`);
  ok(await page.waitForFunction(b => document.querySelector('[data-testid="casino-balance"]').innerText.replace(/\D/g, '') === String(b), bal(), { timeout: 8000 }).then(() => true, () => false), 'and the balance on the page is right');
  await tap('[data-bets="settled"]'); ok(/Cashed out/i.test(await page.locator('[data-testid="sports-bets"]').innerText()), 'it is under Settled as "Cashed out"'); await page.waitForTimeout(500); await shot('6-done'); await tap('[data-bets="open"]');
  // the answer gets lost on the way: the same ask again, paid once
  await until(1, /cash out/); await tap(`${box(1)} button`); want = num(await txt(1)); b0 = bal(); let lost = 0;
  await page.route('**/rpc/casino_cash_out', async r => { if (lost++) { await r.continue(); return; } await r.fetch(); await r.abort('connectionreset'); });
  await tap(`${box(1)} [data-testid="cash-yes"]`); await page.waitForFunction(s => !document.querySelector(s), box(1), { timeout: 30000 }).catch(() => {});
  ok(lost >= 2 && st(1) === `cashed ${want}` && bal() === b0 + want && sql(`select count(*) from casino_cash_asks where ticket_id = ${I + 1}`) === '1', `a lost answer: the parlay is paid once, ${want}`);
  await page.unroute('**/rpc/casino_cash_out');
  // our own playoffs: on the spot
  if (n0 === 1) { await until(3, /cash out/); await tap(`${box(3)} button`); want = num(await txt(3)); b0 = bal(); const t0 = Date.now(); await tap(`${box(3)} [data-testid="cash-yes"]`);
    await page.waitForFunction(s => !document.querySelector(s), box(3), { timeout: 20000 }).catch(() => {}); ok(st(3) === `cashed ${want}` && bal() === b0 + want, `playoff bet: ${want}, after ${((Date.now() - t0) / 1000).toFixed(1)} s`); }
  // no signal: never an old number
  await page.route('**/rpc/casino_cash_state', r => r.abort('internetdisconnected')); ok(await until(2, /paused: no connection/, 32000), 'no signal for 20 s: the number goes away'); await page.unroute('**/rpc/casino_cash_state');
  ok(await until(2, /cash out [\d,]/), 'signal back: so is the number');
  // the program dies: the price runs out by itself (a minute, before a game)
  sql('update casino_cash_cfg set enabled = false'); ok(await page.waitForFunction(s => !document.querySelector(s)?.innerText.trim(), box(2), { timeout: 12000 }).then(() => true, () => false), 'switched off: the row is gone, the bet stays'); ok(st(2) === 'open 0', 'still open');
  sql('update casino_cash_cfg set enabled = true');
  const errs = page._errors.filter(e => !/bowlmania_status|ERR_|Failed to load|Load failed|Failed to fetch|connection/i.test(e)); ok(!errs.length, `no page errors ${errs.slice(0, 3).join(' | ')}`);
  ok(sql(`select casino_cash_health()->>'wrong'`) === '0', 'the books add up');
} catch (e) { console.log(`FAIL ${P}: ${e.message.slice(0, 600)}`); fails++; } finally {
  clearInterval(timer);
  sql(`delete from casino_sports_tickets where id between ${I} and ${I + 9}; delete from casino_cash_prices where game_id between ${G} and ${G + 3}; delete from casino_sports_games where id between ${G} and ${G + 3}`);
  await browser.close(); console.log(await cleanup(cfg));
}
process.exit(fails ? 1 : 0);
