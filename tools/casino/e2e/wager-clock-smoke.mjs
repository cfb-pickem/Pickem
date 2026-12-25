// tools/casino/e2e/wager-clock-smoke.mjs: the bounce-back wagering clock on PRODUCTION, one round trip.
//   node tools/casino/e2e/wager-clock-smoke.mjs prod
//   (or CZ_CFG / CZ_CFG_FILE = '{"api":..,"anon":..,"service":..,"base":..}' on a box without the
//    supabase CLI; CZ_OFFERS_JS=<file> serves that offers.js instead of the live one, to try it before a push)
// A throwaway "zz Casino Test" player (inactive team, removed afterwards with its wallet, ledger and offers) gets a
// pop-up bounce-back: it pops up on the visit, Accept pays 20,000 and pins the clock bar (countdown + "Wagered 0 of
// 20,000"), a 5,000 spin moves the bar, the buzzer (forced through the service key) claws back the other 15,000.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInUI } from './lib.mjs';

const given = process.env.CZ_CFG_FILE ? readFileSync(process.env.CZ_CFG_FILE, 'utf8') : process.env.CZ_CFG;
const cfg = given ? { target: 'prod', teamBase: 9100, storageKey: 'sb-vopdioszofwdkwnujtiq-auth-token', ...JSON.parse(given) }
  : config(process.argv[2] || 'prod');
cfg.teamBase = 9780;
let fails = 0;
const ok = (c, w) => { console.log(`${c ? 'PASS' : 'FAIL'} ${w}`); if (!c) fails++; };
const svc = async (method, path, body) => {
  const r = await fetch(cfg.api + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
};
const num = s => Number(String(s).replace(/\D/g, ''));

try {
  const p = await makeUser(cfg, 1);
  const s = await session(cfg, p);
  await rpcAs(cfg, s, 'casino_enter');
  const id = await svc('POST', '/rest/v1/rpc/casino_promo_issue', { p_uid: p.id, p_kind: 'bounce_back',
    p_params: { amount: 20000, loss: 80000, wager: 20000, wager_min: 10, pop: true }, p_segment: 'smoke', p_why: 'wager clock smoke',
    p_pick: null, p_hours: 72, p_source: 'promo' });
  const b0 = (await rpcAs(cfg, s, 'casino_status')).balance;
  const browser = await chromium.launch();
  try {
    const { page } = await newContext(browser, 'iphone');
    if (process.env.CZ_OFFERS_JS) {
      const body = readFileSync(process.env.CZ_OFFERS_JS, 'utf8');
      await page.route(u => u.pathname.endsWith('/js/casino/offers.js'), r => r.fulfill({ status: 200, contentType: 'text/javascript', body }));
    }
    await signInUI(cfg, page, p);
    await page.goto(cfg.base + 'casino.html');
    const pop = page.getByTestId('offer-pop');
    await pop.waitFor({ timeout: 25000 });
    ok(/10 minutes to put all of it in play/.test(await pop.textContent()), 'the offer pops up on the visit, with the catch');
    await page.getByTestId('offer-pop-accept').click();
    await page.waitForFunction(w => document.getElementById('cz-balance').textContent.replace(/\D/g, '') === String(w), b0 + 20000, { timeout: 15000 });
    ok(true, `Accept pays 20,000 (${b0} -> ${b0 + 20000})`);
    const bar = page.getByTestId('wager-clock');
    await bar.waitFor({ timeout: 10000 });
    const t = await page.getByTestId('wager-clock-time').textContent();
    ok(/^(9:[0-5]\d|10:00)$/.test(t.trim()), `clock bar counts down from 10:00 (${t})`);
    ok(/Wagered 0 of 20,000/.test(await page.getByTestId('wager-clock-progress').textContent()), 'bar: Wagered 0 of 20,000');
    await page.waitForTimeout(2200);
    ok((await page.getByTestId('wager-clock-time').textContent()).trim() !== t.trim(), 'the countdown ticks');
    ok(!(await page.getByTestId('offer-pop').count()), 'claimed: no pop-up any more');

    await rpcAs(cfg, s, 'casino_slot_spin', { p_machine: 'classic', p_bet: 5000 });
    await page.waitForFunction(() => /Wagered 5,000 of 20,000/.test(document.querySelector('[data-testid="wager-clock-progress"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, 'a 5,000 spin moves the bar to 5,000 of 20,000');

    await svc('PATCH', `/rest/v1/casino_promo_offers?id=eq.${id}`, { wager_until: new Date().toISOString() });
    await page.waitForFunction(() => /Picky took back 15,000/.test(document.querySelector('[data-testid="wager-clock-progress"]')?.textContent || ''), null, { timeout: 75000 });
    // the page asks about offers once a minute (BACKGROUND_MS)
    ok(true, 'at the buzzer the bar says Picky took back 15,000');
    const o = (await svc('GET', `/rest/v1/casino_promo_offers?id=eq.${id}&select=wagered,clawed,settled_at`))[0];
    ok(o.wagered === 5000 && o.clawed === 15000 && o.settled_at, `server settled it (${JSON.stringify(o)})`);
    const bal = (await rpcAs(cfg, s, 'casino_status')).balance;
    await page.waitForTimeout(1000);
    ok(num(await page.locator('#cz-balance').textContent()) === bal, `page balance matches the server (${bal})`);
    await page.screenshot({ path: process.env.CZ_SHOT || 'wager-clock-smoke.png' });
    ok(page._errors.length === 0, `no page errors (${page._errors.join(' | ')})`);
  } finally {
    await browser.close();
  }
} catch (e) {
  ok(false, String(e && e.stack || e));
} finally {
  console.log(await cleanup(cfg));
}
process.exit(fails ? 1 : 0);
