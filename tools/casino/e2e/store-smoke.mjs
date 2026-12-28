// tools/casino/e2e/store-smoke.mjs: Picky's Store on the live site while it's open, as an ordinary league member on a phone (one throwaway
// player, removed at the end) and as a stranger.   node tools/casino/e2e/store-smoke.mjs prod|local [--shots DIR]
// It flips no switch, follows no Buy link (Printify's pages are not for programs) and leaves no tap that counts.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = target === 'local' ? 3600 : 9640;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch();
// newContext only listens on the casino's page: here every page's own errors count (the local copy has no season to load)
const phone = async () => { const { page } = await newContext(b, 'iphone'); page.threw = []; page.on('pageerror', e => { if (target === 'prod' || !/season load failed/.test(e)) page.threw.push(String(e)); }); return page; };
const shot = (page, n) => SHOTS && page.screenshot({ path: `${SHOTS}/${n}.png` });
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), st = await rpcAs(cfg, s, 'casino_status'), rows = (await rpcAs(cfg, s, 'casino_store'))?.items || [];
  ok(st.store === true && !st.lounge, `store ${st.store}, lounge ${st.lounge}`); ok(rows.length > 0, `${rows.length} items`);

  const stranger = async () => { const page = await phone(); await page.goto(`${cfg.base}store.html`); await page.waitForURL(x => !/store\.html/.test(x.href), { timeout: 20000 }); ok(true, 'a stranger is sent home'); await page.context().close(); };

  const shop = async () => {
    const page = await phone(); await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}index.html`); await page.locator('#nav-toggle').tap(); const link = page.locator('#nav-mobile-menu a[href*="store.html"]'); await link.waitFor({ timeout: 20000 }); await shot(page, 'menu');
    ok(/Picky's Store/i.test(await link.innerText()), 'the menu has the store'); await link.tap(); await page.waitForURL(/store\.html/);
    await page.getByTestId('store-featured').waitFor({ timeout: 20000 }); await page.waitForTimeout(1500); await shot(page, 'store');
    ok(!(await page.getByTestId('store-preview').count()), 'no word of a preview');
    const y = async l => (await l.first().boundingBox()).y; ok(await y(page.getByTestId('store-featured')) < await y(page.locator('#st-list')), 'Featured is on top');
    const want = JSON.stringify(rows.map(r => [r.id, r.url, r.price, r.img]).sort());
    const cards = () => page.locator('#st-list .st-item').evaluateAll(l => l.map(e => [e.dataset.testid.slice(6), e.querySelector('a').getAttribute('href'), e.querySelector('.st-price').textContent, e.querySelector('img').getAttribute('src')]).sort());
    ok(JSON.stringify(await cards()) === want, 'every item is there with its own link, price and picture');
    const deck = await page.locator('.st-card[data-id]').evaluateAll(l => l.map(e => [e.dataset.id, e.querySelector('.st-go')?.getAttribute('href')])); ok(deck.length > 2 && deck.every(([id, h]) => rows.find(r => r.id === id)?.url === h), `the deck's Buy links: ${deck.map(d => d[0])}`);
    ok(rows.every(r => /^https:\/\/pickys-store\.printify\.me\/product\/\d+(#|$)/.test(r.url)) || target === 'local', 'all of them to an item in the shop');
    for (const c of await page.locator('[data-testid^="store-chip-"]').all()) { await c.tap(); await page.waitForTimeout(250); const n = (await cards()).length; ok(n > 0 && !(await page.getByTestId('store-featured').isVisible()), `${await c.innerText()}: ${n}`); }
    const box = page.getByTestId('store-find');
    for (const [q, id] of [['genius', 'cap-genius'], ["picky's casino", 'casino-shirt'], ['quarter zip', 'zip'], ['turf', 'turf'], ['trinket', 'tk-magnet'], ['bumper sticker', 'tk-bumper'], ['Tampa', null], ['zzzz', undefined]]) { await box.fill(q); await page.waitForTimeout(150); const c = (await cards()).map(x => x[0]);
      ok(id === undefined ? await page.getByTestId('store-none').isVisible() : id ? c.includes(id) : c.length > 0, `search "${q}": ${c.length > 6 ? c.length : c}`); if (q === 'genius') await shot(page, 'search'); }
    await box.fill(''); await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'nothing hangs off the side'); ok(!/lounge|bonus|perk|unlock|picky bucks|\u2014/i.test(await page.locator('#store').innerText()), 'no word of a perk');
    await page.evaluate(() => document.querySelectorAll('#st-list img').forEach(i => { i.loading = 'eager'; }));
    const dead = await page.waitForFunction(() => [...document.querySelectorAll('#st-list img')].every(i => i.complete), null, { timeout: 40000 }).then(() => page.locator('#st-list img').evaluateAll(l => l.filter(i => !i.naturalWidth).map(i => i.src)), () => ['some still loading']); ok(!dead.length, `every picture loads ${dead}`);
    ok(!page.threw.length, `store page errors: ${page.threw.join(' | ') || 'none'}`); await page.context().close();
  };

  const rest = async () => {
    const page = await phone(); await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, u);
    for (const [p, sel] of [['index', '#site-nav nav'], ['picks', '#site-nav nav'], ['cfb-genius', '#site-nav nav'], ['stats', '#site-nav nav'], ['bowlmania', '#site-nav nav'], ['casino', '#cz-casino']]) {
      const r = await page.goto(`${cfg.base}${p}.html`); if (r.status() === 404) { ok(false, `${p}.html is a 404`); continue; } await page.locator(sel).first().waitFor({ state: 'visible', timeout: 25000 }); await page.waitForTimeout(700); await shot(page, p); const e = [...page.threw, ...page._errors]; ok(!e.length, `${p}: ${e.join(' | ') || 'fine'}`); page.threw.length = page._errors.length = 0; }
    const door = page.getByTestId('casino-store-door'); ok(await door.isVisible() && /store\.html$/.test(await door.getAttribute('href')), "the casino lobby has the store's row");
    ok(await page.locator('[data-panel="lounge"], #cz-lounge-door').count() === 0 && !/members' lounge|moonshot/i.test(await page.evaluate(() => document.body.innerText)), 'the casino says nothing of the lounge'); await page.context().close();
  };
  for (const r of await Promise.allSettled([stranger(), shop(), rest()])) if (r.status === 'rejected') ok(false, String(r.reason?.message || r.reason));
} catch (e) { ok(false, String(e?.message || e)); } finally {
  if (target === 'prod') try { execFileSync('bash', [new URL('../featured.sh', import.meta.url).pathname, 'forget', 'zz Casino Test 1'], { stdio: 'ignore' }); } catch (e) { console.log('its taps are still there (they never count)'); }
  console.log(await cleanup(cfg)); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'store smoke: all passed'); process.exit(bad ? 1 : 0);
