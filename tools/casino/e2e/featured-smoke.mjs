// tools/casino/e2e/featured-smoke.mjs: the store's Featured deck on the live site, with two throwaway players (removed at the end). One is
// an ordinary player and is sent home while the store is hidden; the other gets a preview pass, taps, and what the store wrote down is checked and then forgotten.
//   node tools/casino/e2e/featured-smoke.mjs prod [--shots DIR]      Buy is never followed: the shop isn't opened.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config(argv[0] === 'prod' ? 'prod' : 'local'), SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
cfg.teamBase = cfg.target === 'local' ? 3700 : 9700;
const env = { ...process.env, ...(cfg.target === 'local' && { LOUNGE_DB: process.env.CASINO_PG, FEATURED_DB: process.env.CASINO_PG }) };
const tool = (f, ...a) => execFileSync('bash', [new URL(`../${f}`, import.meta.url).pathname, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const counted = t => t.split('\n').filter(l => /not counted|liked/.test(l) && /│|\|/.test(l) && !/what/.test(l)).map(l => l.split(/[│|]/).map(s => s.trim()).filter(Boolean).slice(0, 2).join(': '));
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch();
try {
  const [N, P] = await Promise.all([makeUser(cfg, 71), makeUser(cfg, 72)]), n = await session(cfg, N), before = counted(tool('featured.sh', 'status'));
  const hidden = !(await rpcAs(cfg, n, 'casino_status')).store;
  if (!hidden) console.log('SKIP the hidden half: the store is open');
  else {
    ok(await rpcAs(cfg, n, 'casino_store_shown') === null && await rpcAs(cfg, n, 'casino_store') === null, 'an ordinary player: the store and its deck answer nothing');
    await rpcAs(cfg, n, 'casino_store_tap', { p_item: 'turf', p_kind: 'open' }); ok(counted(tool('featured.sh', 'status')).join() === before.join(), 'and a tap he makes up is not written down');
    const { page } = await newContext(b, 'iphone'); await signInFast(cfg, page, N); await page.goto(`${cfg.base}store.html`); await page.waitForURL(/index\.html/, { timeout: 15000 }); ok(true, 'the page sends him home'); await page.context().close();
    const { page: s } = await newContext(b, 'iphone'); await s.goto(`${cfg.base}store.html`); await s.waitForURL(u => !/store\.html/.test(u.href), { timeout: 15000 }); ok(true, 'and a stranger'); await s.context().close();
  }
  tool('lounge.sh', 'preview', P.name);
  const { page } = await newContext(b, 'iphone'), errors = [], told = []; page.on('pageerror', e => errors.push(e.message)); page.on('response', async r => { if (/casino_store_tap/.test(r.url()) && r.request().method() === 'POST') told.push(r.status()); });
  await signInFast(cfg, page, P); await page.goto(`${cfg.base}store.html`); await page.getByTestId('store-featured').waitFor({ timeout: 20000 }); await page.waitForTimeout(2500);
  const ids = await page.locator('.st-card[data-id]').evaluateAll(l => l.map(e => e.dataset.id)); ok(ids.length === 7, `the deck: ${ids}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-1.png` });
  const c = page.locator('.st-card').first(); await c.locator('.st-shot').tap(); await page.waitForTimeout(800); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-2.png` });
  await page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[target=_blank]')) e.preventDefault(); }));   // the shop stays out of it
  await c.locator('.st-go').tap(); await page.locator('.st-item a').first().evaluate(e => e.click()); await page.waitForTimeout(2500);
  const rows = counted(tool('featured.sh', 'status')).filter(r => !before.includes(r)); ok(told.length === 3 && told.every(s => s < 300) && rows.length >= 1 && rows.every(r => /^not counted/.test(r)), `three taps told (${told}); written down, not counted: ${rows}`);
  const links = await page.locator('.st-go, .st-item a').evaluateAll(l => l.map(e => e.href)); ok(links.every(h => /^https:\/\/pickys-store\.printify\.me\/product\/\d+/.test(h)) || cfg.target === 'local', `${links.length} links, all to an item's own page`);
  await page.locator('.st-deck').evaluate(r => r.scrollTo({ left: r.children[1].offsetLeft - r.children[0].offsetLeft, behavior: 'instant' })); await page.waitForTimeout(1000); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-3.png` });
  ok(!errors.length, `no page errors ${errors}`);
  tool('featured.sh', 'forget', P.name); ok(counted(tool('featured.sh', 'status')).join() === before.join(), 'forgotten again: only what was there before');
} catch (e) { ok(false, String(e?.stack || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'featured smoke: all passed'); process.exit(bad ? 1 : 0);
