// tools/casino/e2e/real-smoke.mjs: prod-safe smoke of the real-casino build.
//
//   node tools/casino/e2e/real-smoke.mjs local|prod [--base URL] [--team-base 9600]
//
// One fixture user plays one small round of each new game over the API (video slot,
// classic slot, roulette, craps, video poker), checks the progressive meters and the
// history, then loads the page on a phone viewport: lobby meters, the Tables tab, no
// page errors. Never forces a jackpot. The user and its rows are removed afterwards.
import { config, makeUser, cleanup, session, rpcAs, signInFast, newContext, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', target === 'prod' ? 9600 : 3700));
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const del = (path) => fetch(`${cfg.api}/rest/v1/${path}`, {
  method: 'DELETE', headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, Prefer: 'return=minimal' } });

let ok = false, A;
try {
  A = await makeUser(cfg, 1);
  const S = await session(cfg, A);
  must((await rpcAs(cfg, S, 'casino_enter')).balance === 10000, 'welcome 10,000');
  let bal = 10000;

  const jp = await rpcAs(cfg, S, 'casino_jackpots_view');
  const tiers = (jp.tiers || []).map(t => t.tier).join(',');
  must(tiers === 'mini,minor,major,grand', 'four meters: ' + tiers);
  log('meters', (jp.tiers || []).map(t => `${t.tier} ${Math.floor(t.amount)}`).join(' | '));

  const v = await rpcAs(cfg, S, 'casino_slot_spin', { p_machine: 'tailgate', p_bet: 20 });
  must(v.machine === 'tailgate' && Array.isArray(v.window) && Number(v.balance) === bal - 20 + Number(v.paid), 'video slot: ' + JSON.stringify(v).slice(0, 160));
  bal = Number(v.balance);
  const c = await rpcAs(cfg, S, 'casino_slot_spin', { p_machine: 'classic', p_bet: 10 });
  must(c.machine === 'classic' && Number(c.balance) === bal - 10 + Number(c.paid), 'classic slot');
  bal = Number(c.balance);

  const r = await rpcAs(cfg, S, 'casino_roulette_spin', { p_wheel: 'european', p_bets: [{ kind: 'red', amount: 10 }] });
  must(r.pocket !== undefined && Number(r.balance) === bal - 10 + Number(r.payout), 'roulette: ' + JSON.stringify(r).slice(0, 160));
  bal = Number(r.balance);

  const cr = await rpcAs(cfg, S, 'casino_craps_roll', { p_bets: [{ kind: 'field', amount: 10 }] });
  must(cr.last && cr.last.dice && cr.last.dice.length === 2, 'craps: ' + JSON.stringify(cr).slice(0, 160));
  bal = Number(cr.balance);

  const d = await rpcAs(cfg, S, 'casino_vpx_deal', { p_game: 'deuces', p_coins: 1, p_coin: 5 });
  must(d.phase === 'deal' || d.phase === 'done' || d.phase === 'won', 'vp deal: ' + JSON.stringify(d).slice(0, 160));
  let f = d.phase === 'deal' ? await rpcAs(cfg, S, 'casino_vpx_draw', { p_holds: [0, 1, 2, 3, 4] }) : d;
  if (f.phase === 'won') f = await rpcAs(cfg, S, 'casino_vpx_collect');
  must(f.phase === 'done', 'vp settles: ' + JSON.stringify(f).slice(0, 160));

  const h = await rpcAs(cfg, S, 'casino_history', { p_game: 'slots' });
  must(Array.isArray(h) && h.length >= 2, 'slots history rows: ' + JSON.stringify(h).slice(0, 120));
  const st = await rpcAs(cfg, S, 'casino_status');
  must(Number(st.balance) >= 0 && Number(st.riding) === 0, 'settled: ' + JSON.stringify(st).slice(0, 120));

  // forged outcome fields are refused (server authority)
  let forged = '';
  try { await rpcAs(cfg, S, 'casino_roulette_spin', { p_wheel: 'european', p_bets: [{ kind: 'red', amount: 10, pocket: 1, payout: 999 }] }); }
  catch (e) { forged = String(e); }
  must(forged, 'a bet carrying a pocket / payout is refused');
  log('API: every new game settled, history and meters OK, forged bet refused');

  const browser = await launch();
  try {
    const { page } = await newContext(browser, 'iphone');
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await signInFast(cfg, page, A);
    await page.goto(cfg.base + 'casino.html');
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
    await page.getByTestId('casino-jackpots-grand').waitFor({ state: 'visible', timeout: 20000 });
    await page.getByTestId('casino-tab-tables').click();
    await page.getByTestId('roulette-spin').waitFor({ state: 'visible', timeout: 20000 });
    await page.getByTestId('tables-mode-craps').click();
    await page.getByTestId('craps-roll').waitFor({ state: 'visible', timeout: 20000 });
    await page.getByTestId('casino-tab-slots').click();
    await page.getByTestId('slots-mode-video').click();
    await page.getByTestId('vslot-spin').waitFor({ state: 'visible', timeout: 20000 });
    must(!errors.length, 'page errors: ' + errors.join(' | '));
    log('page: lobby meters, Tables (roulette, craps) and video slots render, no page errors');
  } finally { await browser.close(); }
  ok = true;
} catch (e) {
  log('FAIL', e.message);
} finally {
  if (A) {
    await del(`casino_results?user_id=eq.${A.id}`);
  }
  log('cleanup:', await cleanup(cfg).catch(e => 'FAILED ' + e.message));
}
log(ok ? 'REAL SMOKE PASSED' : 'REAL SMOKE FAILED');
process.exit(ok ? 0 : 1);
