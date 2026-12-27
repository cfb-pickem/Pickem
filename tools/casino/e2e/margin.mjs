// tools/casino/e2e/margin.mjs: Margin Call on a phone (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/margin.mjs local [--shots DIR]
// LOCAL ONLY (it hands out ten million). The offer and its odds; no thanks; a hand dealt from a known shoe, hit, reload in the middle,
// a second phone on the same hand, won back to ten million; a push; lost, "your rich friends bailed you out", 5,000 from then on.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
if (argv[0] !== 'local') throw new Error('margin.mjs is local only');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
sql("update casino_extras_cfg set enabled = (part = 'margin')");
const b = await launch(), errs = [];
const n0 = 700 + Math.floor(Math.random() * 90);
const player = async i => { const u = await makeUser(cfg, n0 + i * 100), s = await session(cfg, u); await rpcAs(cfg, s, 'casino_enter'); return { ...u, s }; };
const climb = (u, n) => { sql(`select casino_apply('${u.id}', 'slots', ${n} - balance, '{"bet":1}') from casino_wallets where user_id = '${u.id}'`); sql(`select casino_apply('${u.id}', 'slots', -${n}, '{"bet":1}')`); };
const deal = (u, shoe) => sql(`select casino_margin_start('${u.id}', array[${shoe}])`);
const bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const phone = async (u, vp = { width: 390, height: 664 }) => {
  const { page } = await newContext(b); await page.setViewportSize(vp); await signInFast(cfg, page, u);
  page.on('pageerror', e => errs.push(String(e)));
  await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } });
  await page.addLocatorHandler(page.locator('.cv-modal button, .czl-ok, [data-testid="casino-tenm-tease-ok"], [data-testid="casino-welcome-ok"]').first(), async m => { await m.click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); return page;
};
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(350); await p.screenshot({ path: `${SHOTS}/${n}.png` }); } };
const T = (p, id) => p.getByTestId(id);
const fits = p => p.evaluate(() => { const m = document.querySelector('.cmg'); return m.scrollHeight <= innerHeight + 1 && m.scrollWidth <= innerWidth && [...m.querySelectorAll('button')].every(x => { const r = x.getBoundingClientRect(); return r.height >= 44 && r.right <= innerWidth && r.bottom <= innerHeight; }); });

const part = { // two players side by side: each part has its own
  async wins() {
    const A = await player(0); climb(A, 13560295);
    const p = await phone(A);
    await T(p, 'casino-margin-deal').waitFor({ timeout: 20000 });
    const words = await T(p, 'casino-margin').innerText();
    ok(/margin call/i.test(words) && /puts you back at 10,000,000/.test(words) && /47 times in 100/.test(words) && /play money/.test(words) && /1,000 to 5,000/.test(words), 'the offer, the odds, the terms');
    ok(await fits(p), 'the offer fits a phone'); await shot(p, 'margin-offer');
    ok(!(await p.locator('#cz-broke').isVisible()), 'the refill box waits');
    deal(A, [9, 8, 2, 11, 6, 4, 4, 4]); await p.reload();   // 10 + 3 against a 9
    await p.waitForFunction(() => { const x = document.querySelector('[data-testid="casino-margin-hit"]'); return x && !x.disabled; }, null, { timeout: 30000 });
    ok(await T(p, 'casino-margin-me').innerText() === '13' && await p.locator('.cmg-card.is-back').count() === 1, 'the hand, one dealer card down'); ok(await fits(p), 'the table fits'); await shot(p, 'margin-hand');
    const p2 = await phone(A); await T(p2, 'casino-margin-hit').waitFor({ timeout: 20000 }); ok(await p2.getByTestId('casino-margin-me').innerText().then(async t => t === '13' || (await p2.waitForTimeout(1500), await T(p2, 'casino-margin-me').innerText()) === '13'), 'a second phone has the same hand');
    await T(p, 'casino-margin-hit').click(); await p.waitForFunction(() => document.querySelector('[data-testid="casino-margin-me"]').textContent === '20');
    await p.reload(); await p.waitForFunction(() => { const x = document.querySelector('[data-testid="casino-margin-stand"]'); return x && !x.disabled; }, null, { timeout: 30000 });
    ok(await T(p, 'casino-margin-me').innerText() === '20', 'a reload in the middle: still 20, still the one hand');
    await p2.waitForFunction(() => !document.querySelector('[data-testid="casino-margin-hit"]').disabled);
    await T(p2, 'casino-margin-hit').click(); await p2.waitForTimeout(1200); ok(await T(p2, 'casino-margin-me').innerText() === '20' && sql(`select state->'me' from casino_margin where user_id = '${A.id}'`) === '[9, 2, 6]', "the other phone's old tap draws nothing");
    await p2.context().close();
    await T(p, 'casino-margin-stand').click(); await T(p, 'casino-margin-back').waitFor({ timeout: 15000 });
    ok(bal(A) === 10000000 && await T(p, 'casino-margin-back').innerText() === '10,000,000', 'won: ten million, once'); ok(await fits(p), 'the win fits'); await shot(p, 'margin-won');
    await T(p, 'casino-margin-ok').click(); await p.waitForFunction(() => document.getElementById('cz-balance').textContent === '10,000,000', null, { timeout: 15000 });
    ok(!(await T(p, 'casino-margin').isVisible()), 'back on the floor with it');
    // broke again on the same run: only the refill box
    sql(`select casino_apply('${A.id}', 'slots', -balance, '{"bet":1}') from casino_wallets where user_id = '${A.id}'`);
    await p.reload(); await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 }); ok(/spot you 1,000/.test(await p.locator('#cz-broke-how').innerText()) && !(await T(p, 'casino-margin').isVisible()), 'broke again: no second hand, the usual 1,000');
    await p.context().close();
  },
  async loses() {
    const B = await player(1); climb(B, 10000000);
    sql(`insert into casino_vip (user_id, club_at) values ('${B.id}', now()) on conflict (user_id) do update set club_at = now()`);
    const p = await phone(B, { width: 320, height: 568 }); await p.emulateMedia({ reducedMotion: 'reduce' });
    await T(p, 'casino-margin-pass').waitFor({ timeout: 20000 }); ok(await fits(p), '320 px: the offer fits'); await shot(p, 'margin-offer-320');
    ok(bal(B) === 0, "the club's own reload waits");
    await T(p, 'casino-margin-pass').click(); await p.waitForFunction(() => document.getElementById('cz-balance').textContent === '1,000', null, { timeout: 15000 });
    ok(bal(B) === 1000 && !(await T(p, 'casino-margin').isVisible()), 'no thanks: 1,000 and back to it');
    climb(B, 24000000); deal(B, [9, 10, 11, 12, 9, 10, 5, 8, 12, 3]);   // 20 against 20, then 16 against a jack
    await p.setViewportSize({ width: 390, height: 664 }); await p.reload();
    await p.waitForFunction(() => { const x = document.querySelector('[data-testid="casino-margin-stand"]'); return x && !x.disabled; }, null, { timeout: 30000 });
    await T(p, 'casino-margin-stand').click(); await p.waitForFunction(() => /^Push at 20/.test(document.querySelector('.cmg-line').textContent), null, { timeout: 8000 }); ok(true, 'a push says so'); await shot(p, 'margin-push');
    await p.waitForFunction(() => document.querySelector('[data-testid="casino-margin-me"]').textContent === '16' && !document.querySelector('[data-testid="casino-margin-hit"]').disabled, null, { timeout: 8000 }); ok(true, 'and deals again');
    await T(p, 'casino-margin-hit').click(); await p.getByText('Your rich friends bailed you out').first().waitFor({ timeout: 15000 });
    await T(p, 'casino-margin-ok').waitFor(); ok(await fits(p), 'the bailout fits'); await shot(p, 'margin-lost');
    ok(bal(B) === 5000 && /5,000 instead of 1,000/.test((await T(p, 'casino-margin').innerText()).replace(/\s+/g, ' ')), 'lost: the friends cover 5,000');
    await T(p, 'casino-margin-ok').click(); await p.waitForFunction(() => document.getElementById('cz-balance').textContent === '5,000', null, { timeout: 15000 });
    sql(`update casino_vip set club_at = null, evil_club_at = null where user_id = '${B.id}'`); sql(`select casino_apply('${B.id}', 'slots', -balance, '{"bet":1}') from casino_wallets where user_id = '${B.id}'`);
    await p.reload(); await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 });
    ok(/rich friends bailed you out\. They'll cover 5,000/.test(await p.locator('#cz-broke-how').innerText()) && /5,000/.test(await p.locator('#cz-broke-go').innerText()), 'the refill box says so from then on'); await shot(p, 'margin-refill');
    await T(p, 'casino-broke-input').fill(sql('select casino_reload_phrase()')); await T(p, 'casino-broke-submit').click(); await p.waitForFunction(() => document.getElementById('cz-balance').textContent === '5,000', null, { timeout: 15000 }); ok(bal(B) === 5000, 'typed: 5,000');
    // from the button, whatever the shoe holds; then switched off
    climb(B, 10000000); await p.reload(); await T(p, 'casino-margin-deal').waitFor({ timeout: 20000 }); ok(/refills stay 5,000/.test(await T(p, 'casino-margin').innerText()), 'the terms know the refill is 5,000 already');
    await T(p, 'casino-margin-deal').click(); await p.locator('.cmg-card').first().waitFor({ timeout: 8000 });
    for (let i = 0; i < 40 && !(await T(p, 'casino-margin-ok').isVisible()); i++) { await T(p, 'casino-margin-stand').click({ timeout: 600 }).catch(() => {}); await p.waitForTimeout(400); }
    ok(await T(p, 'casino-margin-ok').isVisible(), 'a real shoe plays out: ' + sql(`select status from casino_margin where user_id = '${B.id}' order by id desc limit 1`));
  },
  async off() {   // last: it turns the switch
    const B = await player(2); climb(B, 20000000); const p = await phone(B); await T(p, 'casino-margin-pass').waitFor({ timeout: 20000 });
    sql("update casino_extras_cfg set enabled = false where part = 'margin'");
    await p.reload(); await p.locator('#cz-broke').waitFor({ state: 'visible', timeout: 45000 }); ok(!(await T(p, 'casino-margin').isVisible()), 'switched off: only the refill box');
  },
};
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
for (const k of only ? [only] : Object.keys(part)) await part[k]().catch(async e => { ok(false, `${k}: ${String(e).slice(0, 400)}`);
  for (const c of b.contexts()) for (const p of c.pages()) if (SHOTS) await p.screenshot({ path: `${SHOTS}/fail-${k}.png` }).catch(() => {}); });
ok(!errs.length, `no page errors ${errs.slice(0, 3)}`);
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
