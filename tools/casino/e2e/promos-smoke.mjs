// tools/casino/e2e/promos-smoke.mjs: Picky's promo desk on PRODUCTION, one round trip.
//   node tools/casino/e2e/promos-smoke.mjs prod
// A throwaway "zz Casino Test" player (inactive team, removed afterwards with its wallet, ledger and offers):
// the runner's validator passes an offer, the DM's deep link opens the live page on it, Claim pays exactly,
// a second redeem is refused. Never touches a real player.
import { chromium } from 'playwright';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInUI } from './lib.mjs';

const cfg = config(process.argv[2] || 'prod');
cfg.teamBase = 9770;
let fails = 0;
const ok = (c, w) => { console.log(`${c ? 'PASS' : 'FAIL'} ${w}`); if (!c) fails++; };
const svc = async (fn, args) => {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args || {}),
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json' } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
};

try {
  const p = await makeUser(cfg, 1);
  const s = await session(cfg, p);
  await rpcAs(cfg, s, 'casino_enter');
  const id = await svc('casino_promo_issue', { p_uid: p.id, p_kind: 'free_chips', p_params: { amount: 500 },
    p_segment: 'smoke', p_why: 'prod smoke', p_pick: null, p_hours: 72, p_source: 'promo' });
  const v = await svc('casino_promo_validate', { p_id: id });
  ok(v.ok && v.got === 500, `validator passes it (${JSON.stringify(v)})`);
  const b0 = (await rpcAs(cfg, s, 'casino_status')).balance;
  const browser = await chromium.launch();
  try {
    const { page } = await newContext(browser, 'iphone');
    await signInUI(cfg, page, p);
    await page.goto(cfg.base + `casino.html?offer=${id}`);
    const card = page.locator(`[data-testid="offer-card"][data-offer-id="${id}"]`);
    await card.waitFor({ timeout: 20000 });
    await card.getByTestId('offer-claim').click();
    await page.waitForFunction(w => document.getElementById('cz-balance').textContent.replace(/\D/g, '') === String(w), b0 + 500, { timeout: 15000 });
    ok(true, `Claim on the live page pays 500 (${b0} -> ${b0 + 500})`);
    ok(page._errors.length === 0, `no page errors (${page._errors.join(' | ')})`);
  } finally { await browser.close(); }
  let e = null;
  try { await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id }); } catch (x) { e = x.message; }
  ok(/already used/.test(e || ''), 'second redeem refused');
} catch (e) {
  console.log('FAIL crashed:', e.stack || e); fails++;
} finally {
  try { console.log('cleanup:', await cleanup(cfg)); } catch (e) { console.log('FAIL cleanup', e.message); fails++; }
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
