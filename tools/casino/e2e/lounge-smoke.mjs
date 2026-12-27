// tools/casino/e2e/lounge-smoke.mjs: the hidden Members' Lounge and Picky's Store on the live site, with two throwaway players
// (removed at the end). One is an ordinary player and must see and reach nothing; the other gets a preview pass and plays both games.
//   node tools/casino/e2e/lounge-smoke.mjs prod|local [--shots DIR]
// It never opens anything: with the lounge or the store already open it checks the games and says which parts it left out.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target);
cfg.teamBase = target === 'local' ? 3800 : 9800;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const lounge = (...a) => execFileSync('bash', [new URL('../lounge.sh', import.meta.url).pathname, ...a], { encoding: 'utf8', env: { ...process.env, ...(target === 'local' && { LOUNGE_DB: process.env.CASINO_PG }) }, stdio: ['ignore', 'pipe', 'pipe'] });
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const no = (p, re) => p.then(r => r === null, e => re.test(String(e?.message || e)));
const b = await launch();
try {
  const [N, P] = [await makeUser(cfg, 61), await makeUser(cfg, 62)], [n, p] = [await session(cfg, N), await session(cfg, P)];
  await rpcAs(cfg, n, 'casino_enter'); await rpcAs(cfg, p, 'casino_enter');
  const open = async (u, h = '') => { const { page } = await newContext(b, 'iphone'); page.asked = []; page.on('request', r => page.asked.push(r.url())); await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}casino.html${h}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 }); await page.waitForTimeout(1500);
    if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click(); return page; };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 8000 }).catch(() => console.log(`(no picture of ${name})`)); };

  const st = await rpcAs(cfg, n, 'casino_status');
  if (st.lounge || st.store) console.log('SKIP the hidden half: the lounge or the store is open');
  else {
    const page = await open(N, '#lounge/drop'); await page.waitForTimeout(7000);
    ok(await page.locator('[data-panel="lounge"], #cz-lounge-door, a[href*="store.html"]').count() === 0, 'an ordinary player: no room, no door, no link');
    ok(!page.asked.some(u => /lounge|\/drop|rocket/i.test(u.replace(/#.*/, ''))) && !/lounge|moonshot|the drop|merch/i.test(await page.evaluate(() => document.body.innerText)), 'the page loads nothing of it and says nothing of it');
    for (const [fn, a] of [['casino_plinko_bet', { p_bet: 10, p_balls: 1, p_risk: 'low' }], ['casino_rocket_bet', { p_bet: 10 }], ['casino_lounge_claim', { p_code: 'a', p_email: 'b' }]]) ok(await no(rpcAs(cfg, n, fn, a), /no such game/), `${fn}: no such game`);
    ok(await no(rpcAs(cfg, n, 'casino_store'), /x^/), 'casino_store: nothing');
    for (const [fn, a] of [['casino_merch_hook', { p_body: '{}', p_sig: 'x' }], ['casino_lounge_set', { p_team: 'x', p_kind: 'gift' }], ['casino_store_put', { p_items: [], p_open: true }], ['casino_store_shop', { p_id: 'x' }], ['casino_merch_get', { p_path: '/x' }]]) ok(await no(rpcAs(cfg, n, fn, a), /permission denied|not find|PGRST202|42501|403|404/), `${fn}: not theirs to call`);
    await page.goto(`${cfg.base}store.html`); await page.waitForURL(/index\.html/, { timeout: 15000 }); ok(true, 'the store page sends them home');
    await page.context().close();
  }
  console.log(lounge('preview', P.name).trim().split('\n').slice(-2).join(' '));
  const page = await open(P, '#lounge/drop'), T = id => page.getByTestId(id), text = id => T(id).textContent(), bal = async () => (await rpcAs(cfg, p, 'casino_status')).balance;
  await T('drop-go').waitFor({ timeout: 20000 }); let b0 = await bal();
  await T('drop-balls-5').tap(); await T('drop-go').tap(); await page.waitForTimeout(1500); await shot(page, 'live-drop');
  await page.waitForFunction(() => /Paid/.test(document.querySelector('[data-testid="drop-msg"]').textContent), null, { timeout: 20000 });
  const [, paid, on] = (await text('drop-msg')).match(/Paid ([\d,]+) on ([\d,]+)/).map(x => Number(x.replace?.(/,/g, '')));
  ok(await bal() === b0 + paid - on, `The Drop: ${await text('drop-msg')}`);
  if (await T('slot-bigwin').isVisible()) await T('slot-bigwin').tap().catch(() => {});
  await T('lounge-mode-rocket').tap(); await T('rocket-go').waitFor();
  for (let i = 0, out = 0; i < 6 && !out; i++) {   // about 85 in 100 flights get to 1.10x
    b0 = await bal(); await T('rocket-go').tap();
    await page.waitForFunction(() => !/^(Out at|Blew up)/.test(document.querySelector('[data-testid="rocket-msg"]').textContent), null, { timeout: 15000 });   // the last flight's line is gone
    await page.waitForFunction(() => /^1\.[1-9]/.test(document.querySelector('[data-testid="rocket-x"]').textContent) || /^Blew/.test(document.querySelector('[data-testid="rocket-msg"]').textContent), null, { timeout: 15000 });
    if (!/^Blew/.test(await text('rocket-msg'))) await T('rocket-go').tap();
    await page.waitForFunction(() => /^(Out at|Blew up)/.test(document.querySelector('[data-testid="rocket-msg"]').textContent), null, { timeout: 15000 });
    const m = await text('rocket-msg'), got = Number((m.match(/Paid ([\d,]+)/)?.[1] || '0').replace(/,/g, '')); out = got;
    ok(await bal() === b0 - 100 + got, `Moonshot: ${m}`); await shot(page, 'live-rocket');
    await page.waitForFunction(() => /^Launch/.test(document.querySelector('[data-testid="rocket-go"]').textContent), null, { timeout: 20000 });
  }
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
  if (!st.lounge) { const f = JSON.stringify(await rpcAs(cfg, n, 'casino_feed')); ok(!/plinko|rocket/.test(f), 'and nobody else hears of it'); }
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'lounge smoke: all passed'); process.exit(bad ? 1 : 0);
