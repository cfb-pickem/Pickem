// tools/casino/e2e/taxshare.mjs: half of Tax the Rich goes to everybody under 10,000,000 in bonus bets, on phones (docs/casino.md). Its own fresh lite stack, once.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/taxshare.mjs local [--shots DIR]
// The bets themselves: bonus.mjs. Off: the paper says nobody gets it. On: the morning's note with my cut (on a page that was open, without a reload), what the payer is told, what the paper says.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atqc', q], { encoding: 'utf8' }).trim();
let bad = 0, n = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const usd = x => x.toLocaleString('en-US');
const b = await launch(), us = [], pages = [];
// names without zz: a zz name is a test player, who gets no share
for (const [i, [name, bal]] of [['Moneybags', 150000000], ['On The Line', 10000000], ['Small Fry', 4410], ['Flat Broke', 0]].entries()) {
  const u = await makeUser(cfg, (Date.now() % 1e8) * 4 + i); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter');
  sql(`update teams set team_name = '${name}' where user_id = '${u.id}'; update casino_wallets set balance = ${bal} where user_id = '${u.id}'`);
  if (bal >= 1e7) sql(`insert into casino_vip (user_id, status, club_at) values ('${u.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now()`);
  us.push({ ...u, name });
}
const [R, L, S, Z] = us, left = u => Number(sql(`select remaining from casino_bonus where user_id = '${u.id}'`)), bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const who = async (u, w = 390, h = 740) => {
  const { page } = await newContext(b); await page.setViewportSize({ width: w, height: h }); await signInFast(cfg, page, u); page.T = id => page.getByTestId(id); pages.push(page);
  await page.addInitScript(() => { localStorage.setItem('cz-cine-tenm', '1'); }); return page; };
const open = async p => { await p.goto(`${cfg.base}casino.html?n=${++n}#leaderboard`); await p.locator('#cz-casino').waitFor({ state: 'visible' }); await p.waitForTimeout(700);
  for (const c of await p.locator('.czl-ok').all()) await c.click({ timeout: 20000 }).catch(() => {});
  if (await p.T('casino-welcome').isVisible()) await p.T('casino-welcome-ok').click(); };
const shot = async (p, f) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${f}.png` }); };
const text = p => p.T('tax-paper').waitFor({ timeout: 15000 }).then(() => p.T('tax-paper').innerText(), () => '');
const detail = async p => { await p.T('casino-notice-main').tap(); await p.waitForTimeout(300); return p.T('casino-notice-detail').innerText(); };
const [pr, pl, ps] = await Promise.all([who(R), who(L), who(S)]);

sql(`update casino_tier_cfg set enabled = true where part in ('tax', 'tower', 'prizes', 'ladder'); update casino_extras_cfg set enabled = true where part = 'club100'`);
await open(pl); ok(/Nobody\. That's the equality/.test(await text(pl)), 'not shared: the paper still tells the truth');
sql(`update casino_tier_cfg set enabled = true where part in ('share', 'bonus'); insert into casino_tax_notices (user_id, tier, show_once) values ('${S.id}', 'tenm', true)`);
await Promise.all([open(pl), open(ps), open(pr)]);
let t = await text(pr); ok(/50% me\. 50% everybody under 10,000,000, in bonus bets/.test(t) && !/You too/.test(t), 'the paper in the big club says who gets it: ten million, not a hundred'); await pr.waitForTimeout(1100); await shot(pr, 's1-paper-100');
t = await text(ps); ok(/everybody under 10,000,000, in bonus bets\. You too/.test(t), 'and under the line, that I do'); await ps.waitForTimeout(1100); await shot(ps, 's2-paper-under');
for (const p of [pr, ps]) await p.T('tax-ok').tap();
sql(`update casino_tax_notices set seen_at = now() - interval '3 days' where user_id = '${R.id}'`);

// ---- 5 AM, with my page open and the payer's closed
await pr.goto('about:blank');
const five = () => sql(`select casino_tax_run((casino_chicago_day() + time '05:00') at time zone 'America/Chicago')`), had = bal(S), said = five();
ok(said === '1 paid, 0 later; 1 split between 2, 500000 in bonus bets' && five() === '0 paid, 0 later', `the split, once: ${said}`);
ok(bal(R) === 149000000 && bal(L) === 10000000 && bal(S) === had && left(S) === 250000 && left(Z) === 250000 && !left(R) && !left(L), 'a quarter of it each for the two under the line, in bonus bets and not a chip, nothing at exactly 10,000,000, nothing for the payer');
await ps.T('tax-cut').waitFor({ timeout: 90000 }).catch(() => {});
t = await ps.T('tax-cut').textContent().catch(() => ''); ok(t.includes('Your bonus bets') && t.includes('+$250,000') && t.includes('Bet them'), `the note comes by itself: ${t.trim().slice(0, 60)}`); await shot(ps, 's3-cut');
ok(/I took 1,000,000 off the rich this morning, kept 500,000 and split the rest evenly between everybody under 10,000,000, in bonus bets\. That's how government works/.test(await detail(ps)), 'tap it: where it came from'); await shot(ps, 's4-cut-open');
ok((await ps.locator('#cz-balance').innerText()).includes(usd(had)), 'the balance didn\'t move: these aren\'t chips'); ok(await noHorizontalScroll(ps, 'page').then(() => true, () => false), 'fits');
await open(ps); await ps.waitForTimeout(3000); ok(!(await ps.T('tax-cut').count()), 'said once'); ok(/250,000 in bonus bets/.test(await ps.T('casino-bonus').innerText()), 'and the lobby keeps saying what I have'); await shot(ps, 's4-lobby');
const pz = await who(Z, 360, 640); await open(pz); ok(!(await pz.getByRole('button', { name: 'Not now' }).count()), 'a bonus isn\'t 100,000 chips: no Vegas invitation'); await pz.T('tax-cut').waitFor({ timeout: 15000 }).catch(() => {}); await shot(pz, 's5-cut-small');
ok(await pz.evaluate(() => { const e = document.querySelector('[data-testid="casino-notice-text"]'); return e && e.scrollWidth <= e.clientWidth + 1; }), 'the whole line fits a small phone, for somebody who was at 0');
await open(pr); await pr.T('tax-bill').waitFor({ timeout: 15000 }).catch(() => {});
ok(/I kept 500,000\. The other 500,000 went out as bonus bets to the 2 players under ten million, 250,000 each\. That's how government works/.test(await detail(pr)), 'the payer hears where it went'); await shot(pr, 's6-bill-open');
await pr.waitForTimeout(300); await open(pr); await pr.T('tower-club100').tap({ position: { x: 60, y: 8 } }); ok(/keeps 50% and splits the rest between everybody under 10,000,000, in bonus bets/.test(await pr.T('tower-costs').innerText()), 'and so does the floor');
ok(pages.every(p => !p._errors?.length), `no page errors ${JSON.stringify(pages.map(p => p._errors).filter(x => x?.length))}`);
await b.close(); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
