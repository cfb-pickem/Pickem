// tools/casino/e2e/promos.mjs: Picky's promo desk, end to end on the LOCAL stack.
//   node tools/casino/e2e/promos.mjs local [--base http://127.0.0.1:8791/]
// Per offer kind: issue (service key, as the runner does) -> the runner's own pre-send check and DM in dry run
// (server/casino_promos.py dm-test) -> redeem as the player through REST with their JWT -> the exact credit (armed
// kinds: the real game event through the real public RPCs: a statement reload, slots spins, blackjack hands) ->
// a second redeem refused -> an expired one refused. Then the page: the DM's deep link opens the Offers box on the
// offer, Claim pays it on screen, Spin works; and the commissioner's Promo desk + kill switch.
// Local only: it writes wallets and offers.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInUI, launch, PHRASE } from './lib.mjs';

const target = process.argv[2] || 'local';
if (target !== 'local') { console.error('promos.mjs is local only'); process.exit(2); }
const bi = process.argv.indexOf('--base');
const cfg = config('local', bi > 0 ? process.argv[bi + 1] : 'http://127.0.0.1:8791/');
cfg.teamBase = 7700;
const ROOT = new URL('../../../', import.meta.url).pathname;

let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };

async function svc(fn, args) {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
async function rest(method, path, body) {
  const r = await fetch(`${cfg.api}/rest/v1/${path}`, { method,
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const refused = async (p, re) => { try { await p; return 'paid'; } catch (e) { return re.test(e.message) ? true : e.message; } };
const bal = async s => (await rpcAs(cfg, s, 'casino_status')).balance;
const issue = (u, kind, params, hours = 72) => svc('casino_promo_issue', { p_uid: u.id, p_kind: kind, p_params: params,
  p_segment: 'e2e', p_why: 'e2e', p_pick: null, p_hours: hours, p_source: 'promo' });

const PRIV = mkdtempSync('/tmp/promo-e2e-');   // new each run: a fresh stack reuses offer ids, and the outbox remembers sent keys
function dmTest(id) {
  const out = execFileSync(`${ROOT}server/.venv/bin/python3`, ['-I', `${ROOT}server/casino_promos.py`, 'dm-test', String(id)], {
    encoding: 'utf8', cwd: `${ROOT}server`,
    env: { ...process.env, PICKY_PROMO_REST: `${cfg.api}/rest/v1`, PICKY_PROMO_KEY: cfg.service,
           PICKY_PRIVATE_DIR: PRIV, PICKY_PROMO_URL: cfg.base + 'casino.html' } });
  return JSON.parse(out);
}

async function redeemChecks(u, s, kind, params, id) {
  const again = await refused(rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id }), /already used/);
  ok(again === true, `${kind}: second redeem refused (${again})`);
  const old = await issue(u, kind, params, 1);
  await rest('PATCH', `casino_promo_offers?id=eq.${old}`, { expires_at: new Date(Date.now() - 1000).toISOString() });
  const exp = await refused(rpcAs(cfg, s, 'casino_offer_redeem', { p_id: old }), /expired/);
  ok(exp === true, `${kind}: expired offer refused (${exp})`);
}

async function main() {
  const p = await makeUser(cfg, 1);
  const s = await session(cfg, p);
  await rpcAs(cfg, s, 'casino_enter');
  const setBal = n => rest('PATCH', `casino_wallets?user_id=eq.${p.id}`, { balance: n });

  // ---- chips kinds
  for (const [kind, amt] of [['free_chips', 2500], ['comeback', 5000], ['streak', 3000]]) {
    const id = await issue(p, kind, { amount: amt });
    const dm = dmTest(id);
    ok(dm.ok && dm.outbox === 'dry-run' && dm.text.includes(`casino.html?offer=${id}`) && dm.text.length <= 280,
      `${kind}: pre-send check passed, DM rendered in dry run: ${dm.text}`);
    const b0 = await bal(s);
    const r = await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id });
    ok(r.balance === b0 + amt && (await bal(s)) === b0 + amt, `${kind}: credited exactly ${amt}`);
    await redeemChecks(p, s, kind, { amount: amt }, id);
  }
  const other = await makeUser(cfg, 2);
  const so = await session(cfg, other);
  await rpcAs(cfg, so, 'casino_enter');
  const mine = await issue(p, 'free_chips', { amount: 500 });
  ok((await refused(rpcAs(cfg, so, 'casino_offer_redeem', { p_id: mine }), /no such offer/)) === true, 'someone else can\'t redeem my offer');
  ok((await refused(rpcAs(cfg, so, 'casino_promo_issue', { p_uid: other.id, p_kind: 'free_chips', p_params: { amount: 25000 }, p_segment: 'x', p_why: 'x' }), /permission denied|not find|404/)) === true, 'a player can\'t issue offers');

  // ---- reload match + tier push: the real statement reload
  for (const [kind, params, extra] of [['reload_match', { mult: 2, cap: 1000 }, 1000], ['tier_push', { mult: 3, cap: 2000 }, 2000]]) {
    const id = await issue(p, kind, params);
    ok(dmTest(id).ok, `${kind}: pre-send check passed`);
    const r = await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id });
    ok(r.offer.status === 'armed', `${kind}: armed`);
    await setBal(0);
    const br = await rpcAs(cfg, s, 'casino_broke', { p_phrase: PHRASE });
    ok(br.ok && (await bal(s)) === 1000 + extra, `${kind}: reload paid 1,000 + ${extra} (${await bal(s)})`);
    await redeemChecks(p, s, kind, params, id);
  }
  await setBal(20000);

  // ---- free spins: the public spin RPC
  {
    const id = await issue(p, 'free_spins', { spins: 3, bet: 200 });
    ok(dmTest(id).ok, 'free_spins: pre-send check passed');
    await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id });
    let won = 0, b0 = await bal(s);
    for (let i = 0; i < 3; i++) { const r = await rpcAs(cfg, s, 'casino_promo_spin', { p_id: id }); won += r.won; ok(r.won >= 0 && r.spins_left === 2 - i, `free spin ${i + 1}: no cost, ${r.spins_left} left`); }
    ok((await bal(s)) === b0 + won, `free spins moved exactly what they won (${won})`);
    ok((await refused(rpcAs(cfg, s, 'casino_promo_spin', { p_id: id }), /no free spins left/)) === true, 'free_spins: a 4th spin refused');
    await redeemChecks(p, s, 'free_spins', { spins: 3, bet: 200 }, id);
  }

  // ---- win boost: real slots spins until one wins
  {
    const id = await issue(p, 'vegas_teaser', { pct: 25, cap: 10000 });
    ok(dmTest(id).ok, 'vegas_teaser: pre-send check passed');
    await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id });
    let r, b0;
    for (let i = 0; i < 300; i++) { b0 = await bal(s); r = await rpcAs(cfg, s, 'casino_slots_spin', { p_bet: 10 }); if (r.payout > 0) break; }
    const offers = (await rpcAs(cfg, s, 'casino_offers')).offers;
    const o = offers.find(x => x.id === id);
    const net = r.payout - 10;
    const want = net > 0 ? Math.max(1, Math.min(10000, Math.floor(net * 25 / 100))) : 0;
    ok(net <= 0 ? o.status === 'armed' : (o.status === 'used' && o.paid === want && (await bal(s)) === b0 - 10 + r.payout + want),
      `vegas_teaser: first winning spin (net ${net}) boosted by exactly ${want}`);
    await redeemChecks(p, s, 'vegas_teaser', { pct: 25, cap: 10000 }, id);
  }

  // ---- insurance: real blackjack hands (always stand) until one loses
  {
    await setBal(20000);
    const id = await issue(p, 'insurance', { cap: 150 });
    ok(dmTest(id).ok, 'insurance: pre-send check passed');
    await rpcAs(cfg, s, 'casino_offer_redeem', { p_id: id });
    await rpcAs(cfg, s, 'casino_sit', { p_game: 'blackjack', p_solo: true });
    let o;
    for (let i = 0; i < 40; i++) {
      await rpcAs(cfg, s, 'casino_bj_bet', { p_bet: 400 });
      try { await rpcAs(cfg, s, 'casino_bj_act', { p_action: 'no_insurance' }); } catch (e) { /* no ace up */ }
      for (let k = 0; k < 4; k++) { try { await rpcAs(cfg, s, 'casino_bj_act', { p_action: 'stand' }); } catch (e) { break; } }
      o = (await rpcAs(cfg, s, 'casino_offers')).offers.find(x => x.id === id);
      if (o.status === 'used') break;
    }
    await rpcAs(cfg, s, 'casino_leave', { p_game: 'blackjack' });
    const lost = o.result && Number(o.result.lost);
    const led = await rest('GET', `casino_ledger?select=delta&user_id=eq.${p.id}&game=eq.blackjack&note->>table=eq.${o.result?.table}&note->>hand=eq.${o.result?.hand}`);
    const net = led.reduce((a, x) => a + Number(x.delta), 0);
    ok(o.status === 'used' && net === -lost && o.paid === Math.min(150, lost), `insurance: losing hand (lost ${lost}) refunded ${o.paid}`);
    await redeemChecks(p, s, 'insurance', { cap: 150 }, id);
  }

  // ---- the canary on this stack: every kind the desk can send (bounce_back came with the bounce-back offers)
  const KINDS = 'bounce_back,comeback,free_chips,free_spins,insurance,reload_match,streak,tier_push,vegas_teaser';
  const can = await svc('casino_promo_canary');
  ok(can.ok && Object.keys(can.kinds).sort().join() === KINDS, `canary: all 9 kinds pass ${JSON.stringify(can.kinds)}`);

  // ---- the page: deep link -> Offers box -> Claim; free spins; opt-out; the commissioner's Promo desk
  const browser = await launch();
  try {
    await setBal(1000);
    const id = await issue(p, 'comeback', { amount: 5000 });
    const sp = await issue(p, 'free_spins', { spins: 2, bet: 100 });
    const { ctx, page } = await newContext(browser, 'iphone');
    await signInUI(cfg, page, p);
    await page.goto(cfg.base + `casino.html?offer=${id}`);
    const card = page.locator(`[data-testid="offer-card"][data-offer-id="${id}"]`);
    await card.waitFor({ timeout: 15000 });
    ok(await card.evaluate(el => el.classList.contains('is-hot')), 'deep link highlights the offer');
    ok(!/offer=/.test(page.url()), 'the offer id leaves the address bar');
    // claim-anytime (Charlie 2026-12-13): no countdown on an open offer; the bet clock starts at claim
    const meta = (await card.getByTestId('offer-meta').textContent()).trim();
    ok(meta === 'Claim anytime; 10 min to bet once you claim', `open chips offer says when the clock starts: "${meta}"`);
    const spMeta = (await page.locator(`[data-testid="offer-card"][data-offer-id="${sp}"] [data-testid="offer-meta"]`).textContent()).trim();
    ok(spMeta === 'Claim anytime', `open free spins say claim anytime: "${spMeta}"`);
    await card.getByTestId('offer-claim').click();
    await page.waitForFunction(() => document.getElementById('cz-balance').textContent.replace(/\D/g, '') === '6000', null, { timeout: 10000 });
    ok(true, 'Claim pays 5,000 on screen (1,000 -> 6,000)');
    const opened = await rest('GET', `casino_promo_offers?select=opened_at,status&id=eq.${id}`);
    ok(opened[0].opened_at && opened[0].status === 'used', 'opened + used recorded');
    const spc = page.locator(`[data-testid="offer-card"][data-offer-id="${sp}"]`);
    await spc.getByTestId('offer-claim').click();
    await spc.getByTestId('offer-spin').waitFor();
    await spc.getByTestId('offer-spin').click();
    await page.waitForFunction(i => document.querySelector(`[data-offer-id="${i}"] [data-testid="offer-spin"]`)?.textContent.includes('(1)'), sp, { timeout: 10000 });
    ok(true, 'Spin button spins and counts down');
    await page.getByTestId('offers-optout').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="offers-optout"]')?.textContent.includes('back on'), null, { timeout: 10000 });
    const stats = await svc('casino_promo_stats');
    ok(stats.find(x => x.user_id === p.id).optout === true, 'page opt-out reaches the runner\'s stats');
    ok((await page.getByTestId('promo-dash-toggle').count()) === 0, 'a player sees no promo desk');
    ok(page._errors.length === 0, `no page errors (${page._errors.join(' | ')})`);
    await page.screenshot({ path: '/tmp/promo-e2e-offers.png', fullPage: false });
    await ctx.close();

    const c = await makeUser(cfg, 3, 'commish');
    const sc = await session(cfg, c);
    await rpcAs(cfg, sc, 'casino_enter');
    const cc = await newContext(browser, 'iphone');
    await signInUI(cfg, cc.page, c);
    await cc.page.goto(cfg.base + 'casino.html');
    await cc.page.getByTestId('offers-toggle').click();
    await cc.page.getByTestId('promo-dash-toggle').click();
    await cc.page.getByTestId('promo-dash').locator('[data-testid="promo-kind-row"]').first().waitFor({ timeout: 10000 });
    const kinds = await cc.page.getByTestId('promo-kind-row').evaluateAll(rs => rs.map(x => x.dataset.kind).sort().join());
    ok(kinds === KINDS, `promo desk lists the 9 offer types (${kinds})`);
    ok(/passed/.test(await cc.page.getByTestId('promo-canary').textContent()), 'promo desk shows the canary passed');
    cc.page.once('dialog', d => d.accept());
    await cc.page.getByTestId('promo-kill').click();
    await cc.page.waitForFunction(() => /ON/.test(document.querySelector('[data-testid="promo-killed"]')?.textContent || ''), null, { timeout: 10000 });
    ok((await svc('casino_promo_sweep')).killed === true, 'kill switch reaches the runner');
    await cc.page.getByTestId('promo-kill').click();
    await cc.page.waitForFunction(() => /off/.test(document.querySelector('[data-testid="promo-killed"]')?.textContent || ''), null, { timeout: 10000 });
    await cc.page.locator('[data-kind="insurance"] [data-testid="promo-pause"]').click();
    await cc.page.waitForFunction(() => /Insurance/i.test(document.querySelector('[data-testid="promo-paused"]')?.textContent || ''), null, { timeout: 10000 });
    ok(((await svc('casino_promo_sweep')).paused || []).includes('insurance'), 'pause reaches the runner');
    await cc.page.locator('[data-kind="insurance"] [data-testid="promo-pause"]').click();
    await cc.page.waitForFunction(() => /none/.test(document.querySelector('[data-testid="promo-paused"]')?.textContent || ''), null, { timeout: 10000 });
    await cc.page.screenshot({ path: '/tmp/promo-e2e-desk.png', fullPage: true });
    ok(cc.page._errors.length === 0, `no page errors on the desk (${cc.page._errors.join(' | ')})`);
    await cc.ctx.close();
  } finally {
    await browser.close();
  }
}

try {
  await main();
} catch (e) {
  console.log('FAIL crashed:', e.stack || e);
  fails++;
} finally {
  // offers cascade with the users; seats/tables are cleaned by lib.cleanup
  try { console.log('cleanup:', await cleanup(cfg)); } catch (e) { console.log('FAIL cleanup', e.message); fails++; }
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
