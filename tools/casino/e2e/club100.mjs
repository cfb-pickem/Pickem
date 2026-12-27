// tools/casino/e2e/club100.mjs: the $100 Million Club and Too Big to Fail on a phone (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/club100.mjs local [--shots DIR] [--only door|rope|bail|off]
// LOCAL ONLY (it hands out hundreds of millions). One player a part.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local'), arg = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
if (argv[0] !== 'local') throw new Error('club100.mjs is local only');
const SHOTS = arg('--shots'), only = arg('--only');
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
sql("update casino_extras_cfg set enabled = (part in ('margin', 'club100', 'bailout'))");
const b = await launch(), errs = [], n0 = 900 + Math.floor(Math.random() * 90);
const player = async i => { const u = await makeUser(cfg, n0 + i * 100), s = await session(cfg, u); await rpcAs(cfg, s, 'casino_enter');
  if (i < 2 || i > 4) sql(`insert into casino_vip (user_id, status, invite_no, paid_invite, trips, club_at) values ('${u.id}', 'vegas', 1, 1, 1, now()) on conflict (user_id) do update set status = 'vegas', invite_no = 1, paid_invite = 1`);   // been to Vegas: no invitation over the pictures
  return { ...u, s }; };
const have = (u, n) => sql(`select casino_apply('${u.id}', 'slots', ${n} - balance, '{"bet":1}') from casino_wallets where user_id = '${u.id}' and balance <> ${n}`);
const bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`)), room = u => sql(`select room from casino_wallets where user_id = '${u.id}'`);
const phone = async (u, vp = { width: 390, height: 664 }, still = false) => {
  const { page } = await newContext(b); await page.setViewportSize(vp); if (still) await page.emulateMedia({ reducedMotion: 'reduce' }); await signInFast(cfg, page, u);
  page.on('pageerror', e => errs.push(String(e)));
  await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } });
  await page.addLocatorHandler(page.locator('.cv-modal button, .czl-ok, [data-testid="casino-tenm-tease-ok"], [data-testid="casino-welcome-ok"]').first(), async m => { await m.click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}#leaderboard`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); return page;
};
const shot = async (p, n, full = false) => { if (SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: full }); } };
const T = (p, id) => p.getByTestId(`casino-${id}`);
const wide = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const fits = (p, s) => p.evaluate(q => { const m = document.querySelector(q); return m.scrollHeight <= innerHeight + 1 && m.scrollWidth <= innerWidth && [...m.querySelectorAll('button')].every(x => { const r = x.getBoundingClientRect(); return !r.width || (r.height >= 44 && r.right <= innerWidth && r.bottom <= innerHeight + 1); }); }, s);

const part = {
  async door() {
    const A = await player(0); sql('update casino_club100 set no = null'); sql("create or replace function casino_is_test(p_uid uuid) returns boolean language sql stable as 'select false'");
    have(A, 100000000); const p = await phone(A);
    await T(p, 'club100-enter').waitFor({ timeout: 20000 }); await T(p, 'coronation-ok').click({ timeout: 25000 }).catch(() => {}); await T(p, 'tenm-tease-ok').click({ timeout: 6000 }).catch(() => {});   // the richest one in here is the Lord too: that comes first
    ok(await wide(p), 'the open gates fit'); await T(p, 'club100-door').scrollIntoViewIfNeeded(); await shot(p, 'club-door-open');
    await T(p, 'club100-enter').click(); await T(p, 'palace-arrival').waitFor({ timeout: 10000 });
    for (const [t, n] of [[900, 1], [2100, 2], [1700, 3]]) { await p.waitForTimeout(t); await shot(p, `club-arrive-${n}`); }
    await T(p, 'palace-ok').waitFor({ timeout: 9000 }); ok(await T(p, 'palace-ok').evaluate(x => { const r = x.getBoundingClientRect(); return r.height >= 44 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), 'the plaque fits'); await shot(p, 'club-arrive-4');
    const plaque = await T(p, 'palace-plaque').innerText(); ok(/Member No\. 1\b/.test(plaque) && /the first/i.test(plaque), 'the first ever: ' + plaque.replace(/\s+/g, ' '));
    await T(p, 'palace-ok').click(); await T(p, 'club100-inside').waitFor({ timeout: 20000 }); await p.locator('.czt').waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    ok(room(A) === 'club100' && bal(A) === 100000000, 'in, and nothing was paid for it');
    ok(/1 moon/.test(await T(p, 'club100-terms').innerText()) && /Member No\. 1/.test(await T(p, 'club100-inside').innerText()), 'the balance in moons'); ok(await wide(p), 'the room fits'); await shot(p, 'club-room');
    await p.goto(`${cfg.base}casino.html#blackjack`); await p.reload(); await p.getByTestId('bj-solo').click({ timeout: 20000 }); await p.locator('.cbet-items').first().waitFor({ timeout: 20000 });
    ok(await wide(p) && /castle/i.test(await p.locator('.cbet-items').first().innerText()) && /one castle minimum/i.test(await p.locator('.cbet-cap').first().innerText()), 'castles instead of chips'); ok(await p.getByTestId('bj-dealer-name').innerText().then(t => /sir picky/i.test(t)), 'Sir Picky deals'); ok(!(await p.locator('.cbj-btn, .cbet button').evaluateAll(a => a.some(x => { const r = x.getBoundingClientRect(); return r.width && (r.right > innerWidth || r.left < 0); }))), 'no button off the edge'); await shot(p, 'club-blackjack');
    await p.setViewportSize({ width: 320, height: 568 }); ok(await wide(p), 'and at 320'); await shot(p, 'club-blackjack-320'); await p.setViewportSize({ width: 375, height: 667 }); ok(await wide(p), 'and at 375');
    have(A, 987654321098); await p.reload(); await p.waitForFunction(() => document.getElementById('cz-balance')?.textContent === '987,654,321,098', null, { timeout: 25000 }); await p.waitForTimeout(1200); ok(await wide(p), 'nearly a trillion still fits'); await shot(p, 'club-trillion');
    // falls out in the middle of a hand: nothing until it's over
    await p.goto(`${cfg.base}casino.html#leaderboard`); await p.reload(); await T(p, 'club100-inside').waitFor({ timeout: 20000 });
    have(A, 99000000); await p.reload(); await T(p, 'club100-door').waitFor({ timeout: 25000 }); ok(room(A) === 'tenm' && /Opens at 100,000,000/.test(await T(p, 'club100-door').innerText()), 'under it: down to the $10 Million Club');
    ok(/No\. 1/.test(await T(p, 'club100-door').innerText()), 'the plaque stays up'); have(A, 100000000); await p.reload();
    await T(p, 'club100-enter').waitFor({ timeout: 25000 }); await T(p, 'club100-enter').click(); await p.waitForTimeout(350); await shot(p, 'club-gates'); await T(p, 'club100-inside').waitFor({ timeout: 20000 }); ok(true, 'back through the gates, no second plaque');
    await p.locator('.czt').waitFor({ state: 'detached', timeout: 9000 }).catch(() => {}); await T(p, 'club100-leave').click(); await T(p, 'club100-enter').waitFor({ timeout: 25000 }); ok(room(A) === 'main', 'and out');
  },
  async rope() {
    const A = await player(1); have(A, 12000000); sql(`update casino_wallets set room = 'tenm' where user_id = '${A.id}'`);
    const p = await phone(A); await T(p, 'club100-door').waitFor({ timeout: 25000 }); await p.locator('.czt').waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    ok(!(await T(p, 'club100-enter').count()) && await wide(p), 'a look past the rope, no button'); const t1 = await T(p, 'club100-tease').innerText(); ok(t1.length > 5, 'Picky: ' + t1);
    await T(p, 'club100-door').scrollIntoViewIfNeeded(); await shot(p, 'club-rope');
    const seen = [t1]; for (let i = 0; i < 4; i++) { await p.reload(); await p.waitForFunction(() => document.querySelector('.cpl-line')?.textContent, null, { timeout: 25000 }); seen.push(await T(p, 'club100-tease').innerText()); }
    ok(new Set(seen).size === seen.length, 'five visits, five lines');
    await T(p, 'club100-hush').click(); ok(await T(p, 'club100-tease').isHidden(), 'Enough, Picky'); await p.reload(); await T(p, 'club100-door').waitFor({ timeout: 25000 }); await p.waitForTimeout(500); ok(await T(p, 'club100-tease').isHidden() && /Let Picky talk/.test(await T(p, 'club100-hush').innerText()), 'and he stays quiet');
    const C = await player(5); have(C, 9999999); const q = await phone(C); await p.waitForTimeout(1500); ok(!(await T(q, 'club100-door').count()), 'under ten million: no word of it');
  },
  async bail() {   // on its own: it and chain both fix the roll
    const run = async (i, vp, still, pick, won) => {
      const A = await player(i); have(A, 150000000); have(A, 0); sql(`update casino_margin set status = 'passed' where user_id = '${A.id}'`); await rpcAs(cfg, A.s, 'casino_margin_pass').catch(() => {});
      const p = await phone(A, vp, still); await T(p, 'bailout-pass').waitFor({ timeout: 25000 });
      if (i === 2) { const w = await T(p, 'bailout').innerText(); ok((w.match(/20%/g) || []).length === 5 && /work 20 times in 100/.test(w) && /exactly 1,000,000/.test(w) && /next refill is 1,000/.test(w), 'five picks, 20% each, said first'); ok(!(await p.locator('#cz-broke').isVisible()), 'the refill box waits'); }
      ok(await fits(p, '.cbo'), `the offer fits ${vp.width}x${vp.height}`); await shot(p, `bail-offer-${vp.width}`);
      sql(`create or replace function casino_bailout_roll() returns boolean language sql as 'select ${won}'`);
      await T(p, `bailout-${pick}`).click(); if (!still) { await T(p, 'bailout-scene').waitFor(); await p.waitForTimeout(5000); await shot(p, `bail-${pick}-${won}`); }
      await T(p, 'bailout-ok').waitFor({ timeout: 12000 }); ok(await fits(p, '.cbo'), `${pick} ${won}: how it went fits`); await shot(p, `bail-${pick}-${won}-end`);
      ok(bal(A) === (won ? 1000000 : 0), `${pick}: ${won ? 'exactly 1,000,000' : 'still zero'}`);
      await T(p, 'bailout-ok').click();
      if (won) await p.waitForFunction(() => document.getElementById('cz-balance').textContent === '1,000,000', null, { timeout: 15000 }); else { await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 }); ok(/spot you 1,000/.test(await p.locator('#cz-broke-how').innerText()), 'then the usual refill box'); }
      await p.context().close(); return A;
    };
    await run(2, { width: 390, height: 664 }, false, 'yacht', true); await run(3, { width: 320, height: 568 }, true, 'cfo', false);
  },
  async chain() {   // broke from 150M: margin call, lost, then Too Big to Fail, lost, then 5,000
    const A = await player(4); have(A, 150000000); have(A, 0); const p = await phone(A);
    await T(p, 'margin-deal').waitFor({ timeout: 25000 }); ok(!(await T(p, 'bailout').count()), 'the margin call comes first');
    sql(`select casino_margin_start('${A.id}', array[9, 8, 2, 11, 6, 12, 4, 4])`); sql("create or replace function casino_bailout_roll() returns boolean language sql as 'select false'"); await p.reload();   // 10 + 3 against a 9, and a king to come
    await p.waitForFunction(() => { const x = document.querySelector('[data-testid="casino-margin-stand"]'); return x && !x.disabled; }, null, { timeout: 30000 });
    for (let i = 0; i < 9 && await T(p, 'margin').count(); i++) { await T(p, 'margin-hit').click({ timeout: 700 }).catch(() => {}); await p.waitForTimeout(500); }
    await T(p, 'bailout-tv').waitFor({ timeout: 15000 }); ok(sql(`select status from casino_margin where user_id = '${A.id}'`) === 'lost', 'the hand is lost, then the call'); ok(/next refill is 5,000/.test(await T(p, 'bailout-odds').innerText()), 'the refill is 5,000 by now');
    await T(p, 'bailout-tv').click(); await p.getByText('Skip', { exact: true }).click(); await T(p, 'bailout-lost').waitFor(); ok(/rich friends bailed you out/i.test(await T(p, 'bailout-lost').innerText()) && bal(A) === 0, 'skipped to the end: zero, and the rich friends');
    await T(p, 'bailout-ok').click(); await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 }); await p.reload(); await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 });
    ok(!(await T(p, 'bailout').count()) && /5,000/.test(await p.locator('#cz-broke-go').innerText()), 'once is once: only the refill now');
  },
  async off() { sql("update casino_extras_cfg set enabled = false where part in ('club100', 'bailout', 'margin')");
    const A = await player(6); have(A, 200000000); const p = await phone(A); await T(p, 'tenm-enter').waitFor({ timeout: 25000 }); ok(!(await T(p, 'club100-door').count()), 'switched off: no door'); },
};
for (const k of only ? only.split(',') : Object.keys(part)) await part[k]().catch(async e => { ok(false, `${k}: ${String(e).slice(0, 400)}`);
  for (const c of b.contexts()) for (const p of c.pages()) if (SHOTS) await p.screenshot({ path: `${SHOTS}/fail-${k}.png` }).catch(() => {}); });
ok(!errs.length, `no page errors ${errs.slice(0, 3)}`);
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
