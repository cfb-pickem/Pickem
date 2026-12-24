// tools/casino/e2e/cashmany.mjs: cashing out several bets at once in My bets, with a real finger. LOCAL lite stack only.
//   [PW_BROWSER=webkit] node tools/casino/e2e/cashmany.mjs local --size se|14|mac --base URL [--shots dir]
// 21 open bets: 14 singles being played, 3 parlays, 3 on the big board, 1 on our playoffs. Pretend programs push new prices every second.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('cashmany.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8871/')), shots = arg('--shots'), size = arg('--size', 'se');
cfg.teamBase = 8760;
const [w, h] = { se: [375, 667], 14: [390, 844], mac: [1280, 800] }[size], phone = size !== 'mac', P = `${process.env.PW_BROWSER || 'chromium'} ${size}`;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${P}: ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const G = 985000, I = 6500000, N = 14, seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const win = seq(N, () => 0.6), why = seq(N, () => null), bid = [0.5, 0.5, 0.5];
let dead = false;
const feed = () => { if (dead) return;
  sql(`select casino_cash_push('${JSON.stringify({ rows: seq(N, g => ({ g: String(G + g), m: 'ml', p: 'home', l: null, age: 0, win: why[g] ? null : win[g], safe: why[g] ? null : win[g], why: why[g], home_id: `h${g}`, home: 14, away: 10 })) })}');
    select casino_mkt_push('${JSON.stringify({ prices: bid.map((b, i) => ({ id: `cm${i}`, age: 0, bid: b, ask: b + 0.01, listed: true })) })}'); update casino_sports_games set read_at = now() where id between ${G} and ${G + N}`); };
const browser = await launch(); let timer;
try {
  const u = await makeUser(cfg, 1, 'commish'), team = 8960;
  await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  sql(`update casino_wallets set balance = 1000000, room = 'vegas', diamond_seen_at = now(), black_seen_at = now(), lord_seen_reign = 99999 where user_id = '${u.id}';
    insert into casino_vip (user_id, status) values ('${u.id}', 'vegas') on conflict (user_id) do update set status = excluded.status;
    update casino_sports_cfg set enabled = true, live_enabled = true, live_delay = 3; update casino_cash_cfg set enabled = true; update casino_mkt_cfg set enabled = true, delay = 3;
    insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at)
      select ${G} + i, 'nba', current_date, now() - interval '90 minutes', 'in', 'h' || i, 'a' || i, 'Home ' || i, 'Away ' || i, 'HM' || i, 'AW' || i, 14, 10, '8:14 - 3rd', now() from generate_series(0, ${N - 1}) i;
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select ${I} + i, '${u.id}', gen_random_uuid(), 1000 * (i + 1), 1000 * (i + 1) * case when i < ${N} then 2 else 4 end, now() - interval '80 minutes' + (i || ' seconds')::interval from generate_series(0, ${N + 2}) i;
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id)
      select ${I} + i, ${G} + g, 'ml', 'home', 100, now() - interval '90 minutes', 'h' || g, 'a' || g from generate_series(0, ${N + 2}) i, lateral unnest(case when i < ${N} then array[i] else array[i - ${N} + 5, i - ${N} + 8] end) g;
    delete from casino_mkt_prices where market_id like 'cm_'; delete from casino_ledger where game = 'sportsbook' and ltrim(note->>'ticket', 'm')::bigint between ${I} and ${I + 99};
    insert into casino_mkt_cats (key, label, sort, active) values ('zz', 'zz', 99, true) on conflict do nothing;
    select casino_mkt_push('${JSON.stringify({ catalog: seq(3, i => ({ id: `cm${i}`, event: `CM${i}`, title: `Best Movie of ${2030 + i}`, cat: 'zz', rank: 1, cond: `c${i}`, token: `t${i}`, question: 'Q', label: `Film ${i}`, side0: 'Yes', side1: 'No', rule: 'r', ends: new Date(Date.now() + 9e9).toISOString(), starts: null, order: 1, one: false })) })}');
    insert into casino_mkt_tickets (id, user_id, key, event_id, market_id, side, price, mid, stake, pays, worth, placed_at, title, question, label, side_name, rule, ends, cond, token)
      select ${I} + i, '${u.id}', gen_random_uuid(), 'CM' || i, 'cm' || i, 0, 100, .5, 5000, 10000, 5000, now(), 'Best Movie of ' || 2030 + i, 'Q', 'Film ' || i, 'Yes', 'r', now() + interval '40 days', 'c' || i, 't' || i from generate_series(0, 2) i;
    insert into teams (team_id, team_name) select ${team} + i, 'Contender ' || i from generate_series(1, 4) i on conflict do nothing;
    delete from playoffs where season >= 2026; insert into playoffs select 2026, ${team} + i, i, 'auto' from generate_series(1, 4) i; delete from casino_title;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, winner, "Status") select 98000 + i, 2026, 17, true, to_char((now() - interval '3 days') at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS'), 'H' || i, 'A' || i, -3.5, 'H' || i, 'final' from generate_series(1, 4) i on conflict do nothing;
    insert into all_games ("GameId", cfb_season, week, picked, "Start (CT)", "Home", "Away", line, "Status") select 98000 + i, 2026, 18, true, to_char((now() + interval '6 days') at time zone 'America/Chicago', 'YYYY-MM-DD"T"HH24:MI:SS'), 'H' || i, 'A' || i, -3.5, '' from generate_series(5, 7) i on conflict do nothing;
    insert into picks (team_id, game_id, pick) select ${team} + t, 98000 + i, case when t = 1 and i > 1 then 'A' else 'H' end || i from generate_series(1, 4) t, generate_series(1, 4) i on conflict do nothing;
    update casino_title_cfg set enabled = true; select casino_title_tick(); update casino_title set facts_at = facts_at - interval '6 minutes'; select casino_title_tick();
    insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) values (${I + 17}, '${u.id}', gen_random_uuid(), 3000, 9000, now() - interval '2 hours');
    insert into casino_future_bets (ticket_id, source, market, pick, price, label, title) values (${I + 17}, 'title', '2026', '${team + 2}', 200, 'Who wins our playoffs', 'Contender 2')`);
  feed(); timer = setInterval(feed, 1000);

  const { page } = await newContext(browser, phone ? 'iphone' : 'desktop');
  await page.setViewportSize({ width: w, height: h });
  await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  await page.locator('[data-view="bets"]').first().waitFor({ timeout: 45000 });
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(600); await page.evaluate(() => { const q = '.czl button, .cv-modal button, .tm-modal button, .czd-card-wrap button, .czo-pop button, .cz-modal:not([hidden]) button';
    const bs = [...document.querySelectorAll(q)].filter(b => b.offsetWidth); (bs.find(b => /later|not now|stay|no thanks|close/i.test(b.innerText)) || bs[0])?.click(); }); }
  const shot = async x => { if (shots) await page.screenshot({ path: `${shots}/cm-${P.replace(/ /g, '-')}-${x}.png` }); };
  // a finger lands on a point; whatever is there gets it
  const tap = async (sel, { at = 0.5 } = {}) => {
    await page.evaluate(s => { const e = document.querySelector(s); if (!e || e.closest('.ccm-bar')) return; const r = e.getBoundingClientRect(), b = document.querySelector('.ccm-bar'), low = b && !b.hidden ? b.getBoundingClientRect().top : innerHeight - 90;
      if (r.top < 150 || r.bottom > low - 10) scrollBy({ top: r.top - 170, behavior: 'instant' }); }, sel);
    await page.waitForTimeout(60);
    const p = await page.evaluate(([s, f]) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height * f, hit = document.elementFromPoint(x, y); return { x, y, free: e.contains(hit), by: hit && (hit.className || hit.tagName) }; }, [sel, at]);
    if (!p || !p.free) { ok(false, `${sel} can be tapped (${p ? `covered by ${p.by}` : 'not there'})`); return; }
    if (phone) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(150);
  };
  const T = id => `[data-testid="${id}"]`, text = id => page.locator(T(id)).innerText(), pick = id => `[data-pick="${id}"]`;
  const num = s => Number((/([\d,]+)\D*$/.exec(s) || [0, '0'])[1].replace(/,/g, '')), bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
  const until = (f, a, ms = 15000) => page.waitForFunction(f, a, { timeout: ms }).then(() => true, () => false);
  const says = (id, re, ms) => until(([s, r]) => new RegExp(r, 'i').test(document.querySelector(s)?.innerText || ''), [T(id), re.source], ms);
  const shownSum = ids => page.evaluate(ids_ => ids_.reduce((n, i) => n + Number(document.querySelector(`[data-pick="${i}"] b`)?.innerText.replace(/\D/g, '') || 0), 0), ids);
  const st = i => sql(`select status || ' ' || payout from casino_sports_tickets where id = ${I + i}`), mk = i => sql(`select status || ' ' || payout from casino_mkt_tickets where id = ${I + i}`);

  await tap('[data-view="bets"]');
  ok(await says('many-on', /several/), 'the way in is there'); await page.waitForTimeout(400); await shot('1-bets');
  await tap(T('many-on'));
  ok(await until(n => document.querySelectorAll('[data-pick]').length === n, 21), `every one of the 21 bets can be ticked (${await page.locator('[data-pick]').count()})`);
  ok(await page.locator(T('many-next')).isDisabled() && !(await page.locator('[data-cash-ask], [data-testid="mkt-cash"]').count()), 'nothing ticked: no button to press, and no single ones in the way');
  await noHorizontalScroll(page, P);

  // three with a finger: a parlay, a single by its card, one from the big board
  await tap(pick(`s${I + 15}`)); await tap(`[data-testid="sports-ticket"][data-id="${I + 3}"]`, { at: 0.12 }); await tap(pick(`m${I + 1}`));
  const three = [`s${I + 15}`, `s${I + 3}`, `m${I + 1}`];
  ok(/^3 bets/.test(await text('many-count')) && num(await text('many-next')) === await shownSum(three), `three ticked, the total is theirs: "${await text('many-next')}"`); await shot('2-three');
  const small = await page.locator('.ccm-bar button:visible, [data-pick]').evaluateAll(bs => bs.filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.innerText)); ok(!small.length, `everything is big enough to tap ${small.join(' | ')}`);
  // prices move while choosing: the total follows, the ticks stay
  const t0 = await text('many-next'); win[3] = 0.7; bid[1] = 0.53;
  ok(await until(([s, t]) => document.querySelector(s).innerText !== t, [T('many-next'), t0]) && await page.locator('[data-pick][aria-checked="true"]').count() === 3, `prices move while choosing: ${t0} -> ${await text('many-next')}`);
  await page.waitForTimeout(4500); ok(num(await text('many-next')) === await shownSum(three), 'and the total still adds up');
  // one of them loses its price
  why[3] = 'just scored'; ok(await says('many-note', /no price right now/) && /2 bets/i.test(await text('many-next')), `one paused: "${await text('many-next')}", "${await text('many-note')}"`); await shot('3-paused');
  why[3] = null; ok(await says('many-next', /3 bets/), 'back by itself, still ticked');
  await tap(pick(three[0])); ok(/2 bets/i.test(await text('many-next')), 'untick one');
  await tap(T('many-stop')); ok(!(await page.locator('[data-pick]').count()) && await page.locator(T('many-bar')).isHidden() && st(3) === 'open 0', 'Cancel: back as it was');
  ok(await page.locator(`[data-cash="${I + 3}"] [data-testid="cash-ask"]`).count() === 1, 'with the single buttons');
  // Live now shows fewer: only those count
  await tap(T('many-on')); await tap(T('many-all')); await tap('[data-bets="live"]'); ok(/^17 bets/.test(await text('many-count')), `Live now: only what's on the screen stays ticked ("${await text('many-count')}")`);
  await tap('[data-bets="open"]');

  // all of them; it asks first
  await tap(T('many-all')); ok(/All 21/.test(await text('many-all')) || /Untick/.test(await text('many-all')), 'All'); if (/All/.test(await text('many-all'))) await tap(T('many-all'));
  ok(/^21 bets/.test(await text('many-count')), 'All ticks all 21'); await shot('4-all');
  const last = await page.evaluate(() => { scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }); const p = [...document.querySelectorAll('[data-pick]')].pop().getBoundingClientRect(); return p.bottom <= document.querySelector('.ccm-bar').getBoundingClientRect().top; }); ok(last, 'the last bet is not stuck under the bar');
  await tap(T('many-next')); ok(/for good/.test(await page.locator(T('many-bar')).innerText()), 'it asks first'); await shot('5-sure');
  await tap(T('many-no')); ok(st(0) === 'open 0', 'Keep them keeps them'); await tap(T('many-next'));
  await page.waitForTimeout(4500);                                                          // whatever is on the button now is what goes
  // two drop, one is paused, one on the board falls while they wait; and a thumb that taps twice
  const b0 = bal(), want = num(await page.locator(T('many-yes')).innerText()); dead = true;
  await page.evaluate(s => { const b = document.querySelector(s); b.click(); b.click(); }, T('many-yes'));
  ok(await says('many-wait', /21 bets/), `then it checks: "${await text('many-wait')}"`); await page.waitForTimeout(500); await shot('6-wait');
  ok(st(17).startsWith('cashed'), 'the playoff bet is paid on the spot');
  win[1] = 0.4; win[2] = 0.5; why[4] = 'just scored'; bid[2] = 0.4; dead = false;
  ok(await says('many-result', /cashed out for/, 30000), `"${await text('many-result')}"`); await page.waitForTimeout(700); await shot('7-result');
  const paid = Number(sql(`select (select coalesce(sum(payout), 0) from casino_sports_tickets where user_id = '${u.id}' and status = 'cashed') + (select coalesce(sum(payout), 0) from casino_mkt_tickets where user_id = '${u.id}' and status = 'sold')`));
  ok([1, 2, 4].every(i => st(i) === 'open 0') && mk(2) === 'open 0' && [0, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].every(i => st(i).startsWith('cashed')) && mk(0).startsWith('sold') && mk(1).startsWith('sold'), 'only the four that moved are still on');
  ok(/17 of 21 bets/.test(await text('many-result')) && num(await text('many-result')) === paid && bal() === b0 + paid && paid < want, `17 paid ${paid}, to the Buck, in the wallet and on the screen`);
  const rows = await page.locator(`${T('many-list')} li`).allInnerTexts();
  ok(rows.length === 21 && rows.slice(0, 4).every(r => /Not paid/.test(r) && /still on|still open/i.test(r)) && rows.slice(4).every(r => /\d$/.test(r.trim())), `the ones that didn't come first, with why: ${rows.slice(0, 4).map(r => r.replace(/\s+/g, ' ')).join(' | ')}`);
  ok(await until(b => document.querySelector('[data-testid="casino-balance"]').innerText.replace(/\D/g, '') === String(b), bal(), 8000), 'the balance on the page is right');
  ok(sql(`select count(*) from casino_cash_asks where user_id = '${u.id}'`) === '18' && sql(`select count(*) from casino_mkt_asks where user_id = '${u.id}'`) === '3', 'a double tap asked once');
  await tap(T('many-ok')); ok(await page.locator('[data-pane="bets"] article:visible').count() === 4 && await page.locator(T('many-bar')).isHidden(), 'four bets left'); await shot('8-after');

  // the answer gets lost on the way: the same list again, paid once
  why[4] = null; win[1] = win[2] = 0.6; bid[2] = 0.41; sql('update casino_mkt_prices set hold_until = null, ref = null'); await page.waitForTimeout(5000);
  await tap(T('many-on')); await tap(T('many-all')); await until(() => document.querySelectorAll('[data-pick]').length === 4, null); if (!/^4/.test(await text('many-count'))) { await tap(T('many-all')); if (!/^4/.test(await text('many-count'))) await tap(T('many-all')); }
  await tap(T('many-next')); const b1 = bal(), n1 = Number(sql('select count(*) from casino_cash_asks')); let lost = 0;
  await page.route('**/rpc/casino_cash_many', async r => { if (lost++) { await r.continue(); return; } await r.fetch(); await r.abort('connectionreset'); });
  await tap(T('many-yes')); ok(await says('many-result', /4 bets cashed out/, 40000), `a lost answer: "${await text('many-result')}"`);
  ok(lost >= 2 && Number(sql('select count(*) from casino_cash_asks')) === n1 + 3 && bal() === b1 + num(await text('many-result')), 'asked again with the same keys, paid once'); await shot('9-lost');
  await page.unroute('**/rpc/casino_cash_many'); await tap(T('many-ok'));
  ok(!(await page.locator(T('many-on')).count()), 'no open bets: nothing to cash out');
  await tap('[data-bets="settled"]'); ok(!(await page.locator(T('many-on')).count()) && /Cashed out/.test(await page.locator('[data-testid="sports-bets"]').innerText()), 'all under Settled');

  // the switch
  sql(`insert into casino_sports_tickets (id, user_id, key, stake, pays, placed_at) select ${I} + 30 + i, '${u.id}', gen_random_uuid(), 1000, 2000, now() - interval '80 minutes' from generate_series(0, 1) i;
    insert into casino_sports_legs (ticket_id, game_id, market, pick, price, kickoff, home_id, away_id) select ${I} + 30 + i, ${G} + i, 'ml', 'home', 100, now() - interval '90 minutes', 'h' || i, 'a' || i from generate_series(0, 1) i`);
  await tap('[data-view="games"]'); await tap('[data-view="bets"]'); await tap('[data-bets="open"]'); ok(await says('many-on', /several/), 'two more bets: the way in is back');
  await tap(T('many-on')); sql('update casino_cash_cfg set enabled = false'); ok(await until(() => !document.querySelector('[data-testid="many-on"]') && document.querySelector('[data-testid="many-bar"]').hidden, null, 12000), 'switched off: it goes away'); ok(st(30) === 'open 0', 'the bets stay on');
  sql('update casino_cash_cfg set enabled = true');
  const errs = page._errors.filter(e => !/bowlmania_status|ERR_|Failed to load|Load failed|Failed to fetch|connection/i.test(e)); ok(!errs.length, `no page errors ${errs.slice(0, 3).join(' | ')}`);
  ok(sql(`select casino_cash_health()->>'wrong'`) === '0' && sql(`select count(*) from casino_wallets w where w.user_id = '${u.id}' and exists (select 1 from casino_ledger where user_id = w.user_id and game = 'sportsbook' and delta > 0 group by note->>'ticket' having count(*) > 1)`) === '0', 'the books add up');
} catch (e) { console.log(`FAIL ${P}: ${e.message.slice(0, 700)}`); fails++; } finally {
  clearInterval(timer);
  sql(`delete from casino_sports_tickets where id between ${I} and ${I + 99}; delete from casino_mkt_asks where market_id like 'cm_'; delete from casino_mkt_tickets where id between ${I} and ${I + 9}; delete from casino_cash_prices where game_id between ${G} and ${G + N}; delete from casino_sports_games where id between ${G} and ${G + N}`);
  await browser.close(); console.log(await cleanup(cfg));
}
process.exit(fails ? 1 : 0);
