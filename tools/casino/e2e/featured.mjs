// tools/casino/e2e/featured.mjs: the Featured deck at the top of Picky's Store (docs/casino.md, "The Featured deck"). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/featured.mjs local [--shots DIR] [--items list.json]   (casino_store_items as JSON: the real list)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { config, makeUser, cleanup, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), opt = k => argv.includes(k) ? argv[argv.indexOf(k) + 1] : null, cfg = config('local'), SHOTS = opt('--shots');
if (!/127\.0\.0\.1/.test(process.env.CASINO_PG) || !/127\.0\.0\.1/.test(cfg.api)) throw new Error('local only');
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-v', 'ON_ERROR_STOP=1', '-qAtc', q], { encoding: 'utf8' }).trim();
const tool = (...a) => execFileSync('bash', [new URL('../featured.sh', import.meta.url).pathname, ...a], { encoding: 'utf8', env: { ...process.env, FEATURED_DB: process.env.CASINO_PG } });
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const made = [['turf', 'Fake Turf Rug'], ['zip', 'Quarter-Zip'], ['tax-shirt', 'Tax Shirt'], ['cap-genius', 'Genius Cap'], ['other-team-sticker', 'Other Sticker'], ['never-quiet-crewneck', 'Quiet Crewneck'], ['lock-mug', 'Lock Mug'], ['shirt', 'Lord Shirt'], ['mug', 'A Mug'], ['picky-hat', 'Picky Hat'], ...[1, 2, 3, 4, 5].map(n => [`cap-0${n}`, `Cap ${n}`])]
  .map(([id, name]) => ({ id, name, blurb: 'Printed on both sides, sober on neither.', price: '$15', url: `https://shop.example.test/${id}${/shirt|crew/.test(id) ? '#:~:text=Size%20guide' : ''}`, img: `https://img.example.test/${id}.svg`, find: id === 'cap-02' ? 'peach town' : null }));
const list = (opt('--items') ? JSON.parse(readFileSync(opt('--items'), 'utf8')) : made).map((i, sort) => ({ ...i, sort }));
const pic = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#fff"/><circle cx="4.5" cy="4.5" r="2.5" fill="#14432f"/></svg>';
sql(`truncate casino_store_taps; update casino_store_show set pins = '{}', hide = '{}', learn = true; delete from casino_store_items; update casino_lounge_cfg set open = false, store = true;
  select casino_store_put('${JSON.stringify(list).replace(/'/g, "''")}'::jsonb, false); update casino_store_items set since = null`);
const b = await launch();
const open = async (u, { vp = 'iphone', size, calm, block, hash = '' } = {}) => {
  const { page } = await newContext(b, vp); if (size) await page.setViewportSize(size); if (calm) await page.emulateMedia({ reducedMotion: 'reduce' });
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message)); page.told = [];
  page.on('request', r => { if (/casino_store_tap/.test(r.url())) page.told.push(Object.values(r.postDataJSON()).join(' ')); });
  await page.context().route('https://img.example.test/**', r => r.fulfill({ contentType: 'image/svg+xml', body: pic }));
  await page.context().route(/shop\.example\.test|pickys-store\.printify\.me/, r => r.fulfill({ contentType: 'text/html', body: 'the shop' }));   // nobody's shop is asked anything
  if (block) await page.route(/casino_store_(shown|tap)/, block);
  await signInFast(cfg, page, u);
  await page.addInitScript(() => { window.moved = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
  page.go = async (h = hash) => { await page.goto(`${cfg.base}store.html?n=${Math.random()}${h}`); await page.locator('.st-item').first().waitFor(); };
  page.ids = () => page.locator('.st-card[data-id]').evaluateAll(l => l.map(e => e.dataset.id)); page.why = id => page.getByTestId(`deck-${id}`).locator('.st-why').textContent({ timeout: 1000 }).catch(() => '');
  page.shot = async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); };
  await page.go(); return page;
};
const seen = (page, l) => page.evaluate(s => s.every(q => { const r = document.querySelector(q).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }), l);
const first = l => l.slice(0, 5).join(' '), STARTERS = 'turf zip tax-shirt cap-genius other-team-sticker';
try {
  const U = []; for (let i = 0; i < 5; i++) { const u = await makeUser(cfg, 400 + i); sql(`update teams set team_name = 'Buyer ${i}' where user_id = '${u.id}'`); U.push(u); }   // real players' names: test players don't count
  const [A, B, C, D, BOSS] = U; sql(`update teams set commissioner = true where user_id = '${BOSS.id}'`);

  await Promise.all([
    (async () => { // a phone, nobody has touched anything
      const p = await open(A); await p.waitForTimeout(900); await p.shot('phone');
      ok(first(await p.ids()) === STARTERS && await p.why('turf') === "Picky's pick", `nothing known: the starters lead: ${await p.ids()}`);
      ok(await seen(p, ['.st-find', '[data-testid=store-chip-shirts]', '[data-testid=store-chip-hats]', '.st-card .st-shot', '.st-card .st-go']), 'first screen of a phone: search, Shirts, Hats, the first item and its Buy');
      ok(await p.evaluate(() => window.moved) < .04, `nothing jumps while it loads (${await p.evaluate(() => window.moved.toFixed(3))})`);
      const c = p.getByTestId('deck-turf'), line = () => c.locator('.st-says').textContent(), l0 = await line(), h0 = await p.locator('.st-deck').evaluate(e => e.offsetHeight);
      await c.locator('.st-shot').tap(); await p.waitForTimeout(700); await p.shot('phone-closer');
      ok(await c.locator('.st-shot').getAttribute('aria-pressed') === 'true' && await line() !== l0 && await c.locator('img').evaluate(e => /matrix\(1\.7/.test(getComputedStyle(e).transform)), 'a tap: closer, and he says something else');
      for (let i = 0; i < 9; i++) await c.locator('.st-shot').tap();
      ok(await p.locator('.st-deck').evaluate(e => e.offsetHeight) === h0 && p.told.join() === 'turf look', `ten taps: told once, nothing moved (${p.told})`);
      const [tab] = await Promise.all([p.waitForEvent('popup'), c.locator('.st-go').tap()]); ok(tab.url() === list.find(i => i.id === 'turf').url, `Buy opens that item: ${tab.url()}`); await tab.close();
      const [tab2] = await Promise.all([p.waitForEvent('popup'), p.locator('[data-testid=store-mug] a').tap()]); ok(tab2.url() === list.find(i => i.id === 'mug').url, 'and so does a card on a shelf'); await tab2.close();
      await p.locator('.st-find').fill(opt('--items') ? 'taco' : 'peach'); await p.waitForTimeout(1900); ok(await p.locator('#st-front').isHidden() && await p.locator('.st-item').count() < 4, 'a search puts the deck away');
      ok(p.told.length === 4 + (await p.locator('.st-item').count()) - 1 && p.told.includes('turf deck') && p.told.includes('mug open'), `told: ${p.told}`);
      await p.getByTestId('store-chip-mugs').tap(); await p.waitForFunction(() => location.hash === '#mugs' && !document.querySelector('.st-find').value, null, { timeout: 3000 }).catch(() => {}); ok(await p.locator('#st-front').isHidden() && await p.locator('.st-find').inputValue() === '', 'so does a shelf'); await p.locator('.st-chips a').first().tap(); ok(await p.locator('#st-front').waitFor({ timeout: 3000 }).then(() => true, () => false), 'All brings it back');
      ok(!await noHorizontalScroll(p) && !p.errors.length, `the page doesn't slide sideways, no errors ${p.errors}`);
      ok(sql(`select string_agg(item || ' ' || round(heat::numeric) || counts, ', ' order by item) from casino_store_taps where who = casino_store_who('${A.id}', item) and item in ('mug', 'turf')`) === 'mug 3true, turf 3true', 'and the store wrote it down');
    })(),
    ...[[375, 667], [430, 932]].map(async ([width, height]) => { // every item, every line, in one height, all the way to the end
      const p = await open(B, { size: { width, height }, calm: true }), h0 = await p.locator('.st-deck').evaluate(e => e.offsetHeight), lines = await p.evaluate(async () => {
        const row = document.querySelector('.st-deck'), over = []; let n = 0;
        for (let b; (b = document.querySelector('[data-testid=deck-more]')) && n++ < 40;) b.click();
        for (const c of row.querySelectorAll('.st-card[data-id]')) { const w = c.querySelector('.st-says'), h = w.offsetHeight, s = c.querySelector('.st-shot'); for (let i = 0; i < 11; i++) { s.click(); if (w.offsetHeight !== h) { over.push(`${c.dataset.id}: ${w.textContent}`); } } }
        for (const h of row.querySelectorAll('h3')) if (h.offsetHeight > 34) over.push(`a long name: ${h.textContent}`);
        return over; });
      const ids = await p.ids(); ok(ids.length === list.length && new Set(ids).size === ids.length, `${width}: "more" goes on until it has shown all ${ids.length} once`);
      ok(!lines.length, `${width}: no line makes a card taller ${lines.slice(0, 3)}`); ok(await p.locator('.st-deck').evaluate(e => e.offsetHeight) - h0 < 60 && !await noHorizontalScroll(p), `${width}: one deck, about one height`);
      await p.getByTestId('deck-back').click(); await p.waitForTimeout(100); ok(await p.locator('.st-deck').evaluate(e => e.scrollLeft) === 0, `${width}: and back to the first`);
      ok(await p.locator('.st-shot img').first().evaluate(e => parseFloat(getComputedStyle(e).transitionDuration) === 0) && await p.locator('.st-picky svg').first().evaluate(e => getComputedStyle(e).animationName === 'none'), `${width}: less motion asked for, none given`); await p.context().close();
    }),
    (async () => { // the counting is down, or never answers
      const p = await open(C, { block: r => r.fulfill({ status: 500, body: '{}' }) }), t = Date.now(), q = await open(D, { block: () => {} });
      ok(first(await p.ids()) === STARTERS && first(await q.ids()) === STARTERS, 'counting broken, or no answer at all: the starters, and the store');
      await q.locator('.st-shot').first().tap(); await p.locator('.st-shot').first().tap(); ok(!p.errors.length && !q.errors.length, 'and nothing complains'); await p.context().close(); await q.context().close();
    })(),
    (async () => { // a computer
      const p = await open(C, { vp: 'desktop' }); await p.waitForTimeout(800); await p.shot('desk'); ok(await seen(p, ['.st-find', '[data-testid=store-chip-bowl]', '.st-card .st-go']), 'a computer: all of it on the first screen');
      const back = p.locator('[data-step="-1"]'), on = p.locator('[data-step="1"]'); ok(await back.isDisabled(), 'nothing before the first'); await on.click(); await p.waitForTimeout(900); const x = await p.locator('.st-deck').evaluate(e => e.scrollLeft); ok(x > 300 && await back.isEnabled(), 'an arrow goes one along');
      for (let i = 0; i < 9 && await on.isEnabled(); i++) { await on.click(); await p.waitForTimeout(700); } ok(await on.isDisabled(), 'to the end'); await p.shot('desk-end'); await p.context().close();
    })()]);

  // it learns: others go for things, and the deck follows
  sql('truncate casino_store_taps');
  const go = async (u, id) => { const p = await open(u); await p.evaluate(i => document.querySelector(`[data-testid=store-${i}] a`).addEventListener('click', e => e.preventDefault()), id); for (let i = 0; i < 3; i++) await p.locator(`[data-testid=store-${id}] a`).evaluate(e => e.click()); await p.waitForTimeout(400); await p.context().close(); };
  await go(BOSS, 'shirt'); await Promise.all([go(A, 'picky-hat'), go(B, 'mug'), go(C, 'mug')]);
  let p = await open(D); ok((await p.ids()).slice(0, 2).join() === 'mug,picky-hat' && await p.why('mug') === '' && !(await p.ids()).slice(0, 3).includes('shirt'), `two went for the mug, one for the hat; the boss doesn't count: ${await p.ids()}`);
  await go(D, 'mug'); await p.go(); ok(await p.why('mug') === 'Popular', 'a third: it says Popular'); await p.waitForTimeout(600); await p.shot('popular');
  sql(`update casino_store_taps set at = at - interval '60 days'`); await p.go(); ok(first(await p.ids()) === STARTERS, 'two months later: the starters again');
  tool('pin', 'cap-03', 'mug', 'nope'); tool('hide', 'turf'); await p.go(); let l = await p.ids(); ok(l.slice(0, 2).join() === 'cap-03,mug' && !l.includes('turf') && await p.locator('[data-testid=store-turf]').count() === 1, `pinned and hidden by hand, still for sale: ${l}`);
  tool('pin'); tool('show', 'turf'); await p.go(); ok(first(await p.ids()) === STARTERS, 'and undone');
  sql(`update casino_store_items set since = now() where id = 'shirt'`); await p.go(); ok(await p.why('shirt') === 'New', 'a new item is in by itself');
  ok(/3/.test(tool('forget', 'Buyer 0').replace(/\D+/, '')) || sql(`select count(*) from casino_store_taps`) === '4', `one team's taps forgotten: ${sql('select count(*) from casino_store_taps')} left`); ok(/mug/.test(tool('status')), 'status answers');
} catch (e) { ok(false, String(e?.stack || e)); } finally { await cleanup(cfg); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'featured: all passed'); process.exit(bad ? 1 : 0);
