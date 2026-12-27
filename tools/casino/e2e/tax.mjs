// tools/casino/e2e/tax.mjs: Tax the Rich, the $10 Million Club from the inside, and the ladder, on phones (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/tax.mjs local [--shots DIR]
// The pop-up: once, before any bill, at exactly 10,000,000, under the line, at 100,000,000, back after falling out. The bill and its note, on two
// phones. Then the penthouse with my name on the desk, and the dealer's rule on the felt at my own table and not at a shared one.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atqc', q], { encoding: 'utf8' }).trim();
let bad = 0, n = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sw = (on, ...parts) => sql(`update casino_tier_cfg set enabled = ${on} where part in (${parts.map(p => `'${p}'`)})`);
sw(false, 'tax', 'prizes', 'tower', 'ladder'); sql(`delete from casino_tax; delete from casino_tax_days; delete from casino_tax_notices; update casino_extras_cfg set enabled = true where part = 'club100'`);
const b = await launch(), us = [];
for (const [i, [name, bal]] of [['zzChuck', 10000000], ['zzAckbar', 9600000], ['zzClam', 150000000]].entries()) {
  sql(`delete from teams where team_name = '${name}'`);
  const u = await makeUser(cfg, (Date.now() % 1e8) * 4 + i); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter');
  sql(`update teams set team_name = '${name}' where user_id = '${u.id}'; update casino_wallets set balance = ${bal} where user_id = '${u.id}';
    insert into casino_vip (user_id, status, club_at) values ('${u.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now()`); us.push({ ...u, name });
}
const [A, B, C] = us, bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const pages = [], wide = p => noHorizontalScroll(p, 'page').then(() => true, () => false);
const who = async (u, o = {}) => { const { page } = await newContext(b); if (o.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' }); await page.setViewportSize({ width: o.w || 390, height: o.h || 740 }); await signInFast(cfg, page, u); page.T = id => page.getByTestId(id); pages.push(page);
  await page.addInitScript(() => { localStorage.setItem('cz-cine-tenm', '1'); }); return page; };
const open = async (p, h = 'leaderboard') => { await p.goto(`${cfg.base}casino.html?n=${++n}#${h}`); await p.locator('#cz-casino').waitFor({ state: 'visible' }); await p.waitForTimeout(700); for (const c of await p.locator('.czl-ok').all()) await c.click({ timeout: 20000 }).catch(() => {});   // crowned on a fresh stack
  if (await p.T('casino-welcome').isVisible()) await p.T('casino-welcome-ok').click(); };
const shot = async (p, f) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${f}.png` }); };
const paper = async p => p.T('tax-paper').waitFor({ timeout: 12000 }).then(() => true, () => false);
const none = async (p, m) => { await p.waitForTimeout(2500); ok(!(await p.T('tax-paper').count()), m); };
const [pa, pb, pc] = await Promise.all([who(A), who(B), who(C)]);
await open(pa); await none(pa, 'off: nothing pops up');

// ---- the pop-up
sw(true, 'tax', 'ladder', 'prizes', 'tower'); sql(`insert into casino_tax_notices (user_id, tier, show_once) values ('${B.id}', 'tenm', true)`);
await Promise.all([open(pa), open(pb), open(pc)]);
ok(await paper(pa), 'exactly 10,000,000: the pop-up'); await pa.waitForTimeout(1100); await shot(pa, 't1-tax');
let t = await pa.T('tax-paper').innerText();
ok(/500,000/.test(t) && /worth 10,000,000 or more, I'm taking 500,000 Picky Bucks out of your balance every day/i.test(t) && /income equality/i.test(t) && /First bill/i.test(t) && /5 AM Central/.test(t) && /smallest bet is 100,000/i.test(t), 'the amount, every day, until when, from when');
ok(await pa.evaluate(() => { const r = document.querySelector('[data-testid="tax-ok"]').getBoundingClientRect(); return r.bottom <= innerHeight; }), 'the button is on the screen');
await pa.setViewportSize({ width: 390, height: 664 }); await pa.waitForTimeout(300); await shot(pa, 't1-tax-short'); ok(await pa.evaluate(() => document.querySelector('.tx-p').getBoundingClientRect().top >= 0 && /House edge 0\.54%, not 0\.34%/.test(document.querySelector('.tx-p').textContent)), 'a short phone: from the top, and the dealer rule is on it'); await pa.setViewportSize({ width: 390, height: 740 });
await pa.waitForTimeout(400); ok(sql(`select count(*) from casino_tax_notices where user_id = '${A.id}' and seen_at is not null`) === '1', 'the server knows it was shown'); ok(bal(A) === 10000000, 'and took nothing');
await pa.T('tax-ok').tap(); ok(!(await pa.T('tax-paper').count()), 'it goes away'); await open(pa); await none(pa, 'once');
ok(await paper(pb), 'under the line, once'); await pb.waitForTimeout(1100); await shot(pb, 't2-under'); t = await pb.T('tax-paper').innerText();
ok(/Nothing is being taken/.test(t) && !/First bill/i.test(t) && !/taking/.test(t), 'and it says so'); await pb.T('tax-ok').tap(); await open(pb); await none(pb, 'once for them too');
ok(await paper(pc), '100 million'); await pc.waitForTimeout(1100); await shot(pc, 't3-club100'); t = await pc.T('tax-paper').innerText();
ok(/1,000,000 Picky Bucks out of your balance every day/i.test(t) && /replaces the 500,000/.test(t), 'its own rate, not on top'); await pc.T('tax-ok').tap();

// ---- the bill
const five = (d = 0) => sql(`select casino_tax_run((casino_chicago_day() + ${d} + time '05:00') at time zone 'America/Chicago')`);
five(); ok(bal(A) === 10000000 && bal(C) === 150000000, 'nobody pays within a day of the pop-up');
sql(`delete from casino_tax_days; update casino_tax_notices set seen_at = now() - interval '3 days' where seen_at is not null`);
const pa2 = await who(A, { reducedMotion: 'reduce', w: 360, h: 640 });
ok(five() === '2 paid, 0 later', 'the taxman'); five(); five();
ok(bal(A) === 9500000 && bal(C) === 149000000 && bal(B) === 9600000, 'once each: 500,000, 1,000,000, nothing');
await open(pa); await pa.T('tax-bill').waitFor({ timeout: 12000 }).catch(() => {});
ok(/Picky collected 500,000/.test(await pa.T('tax-bill').textContent().catch(() => '')), 'the note'); await shot(pa, 't4-bill');
await open(pa); await pa.waitForTimeout(3000); ok(!(await pa.T('tax-bill').count()), 'said once');
ok(/9,500,000/.test(await pa.locator('#cz-balance').innerText()), 'the balance');
sql(`update casino_wallets set balance = 13560295 where user_id = '${A.id}'; update casino_tax_notices set lapsed = true where user_id = '${A.id}'`);
await open(pa2); ok(await paper(pa2), 'back over the line: again, a small phone, no motion'); await pa2.waitForTimeout(300); await shot(pa2, 't5-back-small');
ok(/Back in/i.test(await pa2.T('tax-paper').innerText()) && await wide(pa2), 'back in'); await pa2.T('tax-ok').tap();

// ---- started by hand, before anybody saw the paper (tiers.sh tax-start)
sql(`delete from casino_tax; delete from casino_tax_days; delete from casino_tax_notices; insert into casino_tax_days (day) values (casino_chicago_day()); insert into casino_tax_notices (user_id, tier, show_once) values ('${A.id}', 'tenm', true), ('${B.id}', 'tenm', true);
  update casino_wallets set balance = 15233327 where user_id = '${A.id}'; update casino_wallets set balance = 10049655 where user_id = '${B.id}'; update casino_wallets set balance = 1000 where user_id = '${C.id}'`);
const start = () => sql(`select casino_tax_start((casino_chicago_day() + time '08:00') at time zone 'America/Chicago')`);
ok(start() === '2 paid, 0 later' && start() === '0 paid, 0 later' && bal(A) === 14733327 && bal(B) === 9549655, 'started by hand: today, once');
await Promise.all([open(pa), open(pb)]); ok(await paper(pa) && await paper(pb), 'and both still get the paper'); await pa.waitForTimeout(1100); await shot(pa, 't11-started'); await shot(pb, 't12-started-under');
t = await pa.T('tax-paper').innerText(); ok(/I already took 500,000 today/.test(t) && /Next bill/i.test(t) && !/First bill/i.test(t), 'what went, and when the next one is');
t = await pb.T('tax-paper').innerText(); ok(/I took 500,000 today/.test(t) && !/Nothing is being taken/.test(t), 'under the line because of it: it says so');
await pa.T('tax-ok').tap(); await pb.T('tax-ok').tap(); sql(`update casino_wallets set balance = 13560295 where user_id = '${A.id}'; update casino_wallets set balance = 150000000 where user_id = '${C.id}'; insert into casino_tax_notices (user_id, tier, seen_at) values ('${C.id}', 'tenm', now()), ('${C.id}', 'club100', now())`);

// ---- the penthouse
sw(true, 'prizes', 'tower', 'ladder'); sql(`update casino_wallets set room = 'tenm' where user_id = '${A.id}'; update casino_wallets set room = 'club100' where user_id = '${C.id}'`);
await open(pa); await pa.T('casino-tenm-plate').waitFor(); await pa.waitForTimeout(3500);
await pa.evaluate(() => scrollTo(0, 0)); await shot(pa, 't6-penthouse'); ok(await pa.T('casino-tenm-plate').innerText().then(x => /zzchuck/i.test(x)), 'my name on the desk');
ok(await pa.evaluate(() => { const e = document.querySelector('.tm-name'); return e.scrollWidth <= e.clientWidth + 1; }), 'and it fits');
ok(/hits soft 17/.test(await pa.T('casino-tenm-inside').innerText()) && await wide(pa), 'the rule at the door');
await pa.T('casino-tenm-inside').evaluate(e => e.scrollIntoView()); await pa.waitForTimeout(400); await shot(pa, 't7-penthouse-close');
await pa.T('tower-tenm').tap({ position: { x: 60, y: 8 } }); t = await pa.T('tower-costs').innerText(); ok(/500,000 a day/.test(t) && /House edge 0\.54%, not 0\.34%/.test(t), 'the floor says what it costs'); await shot(pa, 't8-floor'); await pa.T('tower-close').tap();

// ---- the dealer
const inside = p => p.evaluate(() => [...document.querySelectorAll('.cbj-ctrl > .cbj-row:first-child > .cbj-btn')].filter(x => x.offsetWidth).every(x => { const r = x.getBoundingClientRect(), q = document.querySelector('.cbj').getBoundingClientRect(); return r.right <= q.right + 1; }));
for (const u of [A, C]) await rpcAs(cfg, u.s, 'casino_sit', { p_game: 'blackjack', p_solo: true });
await Promise.all([open(pa, 'blackjack'), open(pc, 'blackjack')]);
for (const [p, re, sur, f] of [[pa, /Dealer hits soft 17\. House edge 0\.54% \(main floor 0\.34%\)/, true, 't9-table'], [pc, /Dealer hits soft 17, no surrender\. House edge 0\.63%/, false, 't10-table100']]) {
  await p.T('bj-club-rules').waitFor({ timeout: 15000 }).catch(() => {}); await p.waitForTimeout(1500);
  ok(re.test(await p.T('bj-club-rules').innerText()), `before the bet: ${await p.T('bj-club-rules').innerText()}`); ok(/DEALER HITS SOFT 17/.test(await p.locator('.cbj-p3').textContent()), 'and on the felt');
  ok(await p.T('bj-surrender').isVisible() === sur, sur ? 'surrender is there' : 'nobody surrenders'); await shot(p, f); ok(await inside(p), 'every button inside the table');
}
await open(pc); await pc.T('casino-club100-inside').waitFor(); await pc.waitForTimeout(2500); await shot(pc, 't11-palace'); ok(/1 moon/.test(await pc.T('casino-club100-terms').innerText()) && /zzclam/i.test(await pc.T('casino-club100-plate').innerText()), 'the hall, my name on it');
await rpcAs(cfg, A.s, 'casino_leave', { p_game: 'blackjack' }); await rpcAs(cfg, A.s, 'casino_sit', { p_game: 'blackjack', p_solo: false }); await open(pa, 'blackjack'); await pa.T('bj-deal').waitFor(); await pa.waitForTimeout(1500);
ok(!(await pa.T('bj-club-rules').isVisible()) && /STAND ON ALL 17s/.test(await pa.locator('.cbj-p3').textContent()), 'a shared table plays the main floor\'s rules');
ok(pages.every(p => !p._errors?.length), `no page errors ${JSON.stringify(pages.map(p => p._errors).filter(x => x?.length))}`);
await b.close(); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
