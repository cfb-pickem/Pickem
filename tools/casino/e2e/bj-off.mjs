// tools/casino/e2e/bj-off.mjs: the tiebreaker blackjack pit is off during the playoffs.
//   node tools/casino/e2e/bj-off.mjs prod [--base URL]
// Server: bj_enabled() false, bj_live_week() empty, bj_deal refused.
// Pages: no felt on the leaderboard's Tiebreakers board, no nudge on Make Picks.
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, launch, log } from './lib.mjs';
const argv = process.argv.slice(2);
const cfg = config(argv[0] || 'prod', argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined);
const fails = [];
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };
const anon = async (fn, args = {}) => {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: cfg.anon, Authorization: `Bearer ${cfg.anon}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  return r.json();
};
const b = await launch();
try {
  check((await anon('bj_enabled')) === false, 'bj_enabled() is false during the playoffs');
  const wk = await anon('bj_live_week');
  check(Array.isArray(wk) && wk.length === 0, `bj_live_week() has no open week (${JSON.stringify(wk)})`);
  const u = await makeUser(cfg, 80);
  const s = await session(cfg, u);
  let err = '';
  try { await rpcAs(cfg, s, 'bj_deal', { p_bet: 25 }); } catch (e) { err = String(e); }
  check(!!err, `bj_deal refused (${err.slice(0, 140)})`);
  for (const vp of ['iphone', 'desktop']) {
    const { ctx, page } = await newContext(b, vp);
    await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'index.html#tiebreakers');
    await page.locator('#week-select option[value="tiebreakers"]').waitFor({ state: 'attached', timeout: 20000 }).catch(() => {});
    const hasTb = await page.locator('option[value="tiebreakers"]').count();
    if (hasTb) { await page.selectOption('#week-select', 'tiebreakers').catch(() => {}); }
    await page.waitForTimeout(4000);
    const pit = await page.evaluate(() => { const p = document.getElementById('pit'); return p ? { hidden: p.hidden, html: p.innerHTML.length } : null; });
    check(pit && pit.hidden && pit.html === 0, `[${vp}] no blackjack felt on the Tiebreakers board (${JSON.stringify(pit)}, tiebreakers option: ${hasTb})`);
    await page.goto(cfg.base + 'picks.html');
    await page.waitForTimeout(3500);
    check((await page.locator('#bj-nudge, .bj-nudge').count()) === 0, `[${vp}] no "Your hand this week" nudge on Make Picks`);
    await ctx.close();
  }
} finally {
  await b.close();
  log('cleanup:', await cleanup(cfg));
}
console.log(fails.length ? `FAIL bj-off (${fails.length})` : 'PASS bj-off');
process.exit(fails.length ? 1 : 0);
