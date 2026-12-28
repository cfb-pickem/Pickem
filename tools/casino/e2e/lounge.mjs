// tools/casino/e2e/lounge.mjs: the Members' Lounge on a phone (docs/casino.md, "The Members' Lounge"). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/lounge.mjs local [door|drop|rocket|calm] [--shots DIR]   (parts can run side by side)
// Hidden: an ordinary player's page never hears of it and can't call it. A preview player plays both games: the money, the result
// line and the picture agree with the server; a reload mid-flight, a slow phone, a lost answer; a small iPhone; less motion. Then
// open: the door for somebody without a pass, a made-up order, and in.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
const PART = argv.find(a => ['door', 'drop', 'rocket', 'calm'].includes(a)), part = p => !PART || PART === p;
let bad = 0, n = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const fits = async page => !(await noHorizontalScroll(page));
const num = t => Number(String(t).replace(/[^0-9-]/g, ''));
const b = await launch(), us = [];
if (part('door')) sql("update casino_lounge_cfg set open = false, plinko = true, rocket = true, store = false; delete from casino_store_items; delete from casino_merch_orders where store = 'test'");
for (let i = 1; i <= 2; i++) { const u = await makeUser(cfg, 2000 + Math.floor(Math.random() * 90000)); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter'); us.push(u); }
const [A, B] = us;
const phone = async (u, size = { width: 390, height: 664 }, opts = {}) => {
  const { page } = await newContext(b); await page.setViewportSize(size);
  if (opts.calm) await page.emulateMedia({ reducedMotion: 'reduce' });
  page.errors = []; page.asked = [];
  page.on('pageerror', e => page.errors.push(String(e))); page.on('request', r => page.asked.push(r.url()));
  await signInFast(cfg, page, u);
  page.T = id => page.getByTestId(id);
  page.shot = async (name, full) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: !!full }); };
  page.open = async h => { await page.goto(`${cfg.base}casino.html?n=${++n}#${h}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); await page.waitForTimeout(700); if (await page.T('casino-welcome').isVisible()) await page.T('casino-welcome-ok').click(); };
  page.says = (id, re, ms = 15000) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.querySelector(`[data-testid="${i}"]`)?.textContent || ''), [id, re], { timeout: ms });
  page.onScreen = id => page.evaluate(i => { const r = document.querySelector(`[data-testid="${i}"]`).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, id);
  return page;
};
const bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`));
const crash = (u, x, ago) => sql(`update casino_rounds set state = state || jsonb_build_object('crash', ${x}${ago == null ? '' : `, 'lift', clock_timestamp() - interval '${ago} seconds'`}) where user_id = '${u.id}' and game = 'rocket' and status = 'open'`);
// what the button said at the instant it was tapped (Playwright's own tap takes a while to land)
const out = page => page.evaluate(() => { const b = document.querySelector('[data-testid="rocket-go"]'), t = b.textContent; b.click(); return Number(t.replace(/\D/g, '')); });
const settled = page => page.waitForFunction(() => /^Launch/.test(document.querySelector('[data-testid="rocket-go"]').textContent), null, { timeout: 20000 });

// --- hidden
let pb, b0;
if (part('door')) {
pb = await phone(B);
await pb.open('lounge/drop');
ok(await pb.locator('[data-panel="lounge"], #cz-lounge-door').count() === 0 && await pb.evaluate(() => document.body.dataset.czTab) === 'leaderboard', 'hidden: no room, no door, the address goes to the lobby');
await pb.waitForTimeout(7000);   // past the page's quiet preloads
const asked = pb.asked.map(u => u.replace(/#.*/, '')).filter(u => /lounge|drop\.js|dropLogic|rocket/i.test(u)), word = (await pb.evaluate(() => document.body.innerText)).match(/.*(lounge|moonshot|the drop).*/i);
ok(!asked.length && !word, `hidden: the page never asks for it or says a word ${asked.join(' ')} ${word?.[0] || ''}`);
for (const [fn, a] of [['casino_plinko_bet', { p_bet: 10, p_balls: 1, p_risk: 'low' }], ['casino_rocket_bet', { p_bet: 10 }], ['casino_lounge_claim', { p_code: 'a', p_email: 'b' }]]) ok(await rpcAs(cfg, B.s, fn, a).then(() => false, e => (fn === 'casino_lounge_claim' ? /permission denied/ : /no such game/).test(String(e))), `hidden: ${fn} is refused`);
ok(await rpcAs(cfg, B.s, 'casino_merch_hook', { p_body: '{}', p_sig: 'x' }).then(() => false, () => true) && await rpcAs(cfg, B.s, 'casino_lounge_set', { p_team: 'x', p_kind: 'gift' }).then(() => false, () => true), "and the store's door and Picky's list aren't his to call");

}

// --- a preview player
sql(`insert into casino_lounge_passes (user_id, kind) values ('${A.id}', 'preview'); select casino_apply('${A.id}', 'test', 20000, null)`);
if (part('drop') || part('rocket')) {
const p = await phone(A), { T } = p;
if (part('drop')) {
await p.open('leaderboard'); await T('lounge-door').waitFor(); await T('lounge-door').scrollIntoViewIfNeeded(); await p.shot('1-door');
await T('lounge-go').tap(); await T('drop-go').waitFor(); await p.waitForTimeout(900); await p.shot('2-drop');
ok(await p.onScreen('drop-go') && await p.onScreen('drop-board') && await fits(p), 'The Drop fits a phone');
for (const [risk, balls] of [['low', 1], ['high', 5], ['medium', 10]]) {
  await T(`drop-risk-${risk}`).tap(); await T(`drop-balls-${balls}`).tap();
  const b0 = bal(A), hb = num(await T('casino-balance').textContent());
  await T('drop-go').tap();
  if (balls === 10) { await p.waitForTimeout(2000); await p.shot('3-falling'); }
  if (balls === 5) { await p.waitForTimeout(600); ok(num(await T('casino-balance').textContent()) < hb, 'the bet leaves the header, the result waits'); }
  await p.says('drop-msg', '^Paid|^[0-9.]+x\\. Paid', 20000);
  const [, paid, on] = (await T('drop-msg').textContent()).match(/Paid ([\d,]+) on ([\d,]+)/);
  ok(num(on) === 100 && bal(A) - b0 === num(paid) - 100, `${risk}, ${balls}: ${await T('drop-msg').textContent()}`);
  if (balls === 10) await p.shot('4-landed');
  await p.waitForFunction(b => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/\D/g, '')) === b, bal(A), { timeout: 9000 });
  if (await T('slot-bigwin').isVisible()) { await T('slot-bigwin').tap({ timeout: 4000 }).catch(() => {}); await T('slot-bigwin').waitFor({ state: 'detached' }); }
}
await T('drop-history').locator('.chi-pill').nth(2).waitFor({ timeout: 5000 }).catch(() => {});   // the last one lands a moment after the balance
ok(await T('drop-history').locator('.chi-pill').count() === 3, 'three drops in the history');
// one after another without waiting
await T('drop-balls-3').tap(); const r0 = Number(sql(`select count(*) from casino_results where user_id = '${A.id}' and game = 'plinko'`));
for (let i = 0; i < 3; i++) { await p.waitForFunction(() => !document.querySelector('[data-testid="drop-go"]').disabled); await T('drop-go').tap(); }
await p.waitForFunction(b => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/\D/g, '')) === b, bal(A), { timeout: 15000 }).catch(() => {});
await p.waitForTimeout(3500);
ok(Number(sql(`select count(*) from casino_results where user_id = '${A.id}' and game = 'plinko'`)) === r0 + 3 && num(await T('casino-balance').textContent()) === bal(A), 'drop on drop: three rounds, and the header lands on the real balance');
await T('drop-odds').locator('summary').tap(); await p.shot('5-odds', true);
}
if (part('rocket')) {
await p.open('lounge/drop'); await T('lounge-mode-rocket').tap(); await T('rocket-go').waitFor(); await p.waitForTimeout(900); await p.shot('6-pad');
ok(await p.onScreen('rocket-go') && await p.onScreen('rocket-sky') && await fits(p), 'Moonshot fits a phone');
// out in time
b0 = bal(A); await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 5000);
await p.waitForTimeout(6200); await p.shot('7-flying');
const shown = await out(p); await p.says('rocket-msg', '^Out at'); await p.waitForTimeout(500); await p.shot('8-out');
let m = await T('rocket-msg').textContent(), got = num(m.match(/Paid ([\d,]+)/)[1]);
ok(got >= shown && bal(A) - b0 === got - 100, `out: the button said ${shown}, ${m} (behind by the trip there and back)`);
await settled(p); ok(num(await T('casino-balance').textContent()) === bal(A), 'and the header agrees');
// blown up
b0 = bal(A); await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 130); await p.says('rocket-msg', '^Blew up at 1.30x'); await p.waitForTimeout(350); await p.shot('9-gone');
ok(bal(A) === b0 - 100 && num(await T('rocket-x').textContent().then(t => t.split('x')[0])) === 130, 'gone at 1.30x');
await settled(p);
// by itself
await T('rocket-auto').fill('1.2'); await T('rocket-auto').blur(); await T('rocket-auto-on').check(); ok(/80\.0%/.test(await T('rocket-chance').textContent()), 'the chance of 1.20x is on the screen');
b0 = bal(A); await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 900); await p.says('rocket-msg', '^Out at 1.20x'); ok(bal(A) === b0 + 20, 'out by itself at 1.20x'); await settled(p);
await T('rocket-auto-on').uncheck();
// a reload up there
b0 = bal(A); await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 9000);
await p.waitForTimeout(2500); await p.open('lounge/rocket'); await p.says('rocket-go', 'Get out with'); await p.waitForTimeout(600); await T('rocket-go').tap(); await p.says('rocket-msg', '^Out at');
ok(bal(A) > b0, `a reload lands back in the same flight: ${await T('rocket-msg').textContent()}`); await settled(p);
// the moon
await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 10000, 34); await p.open('lounge/rocket'); await p.waitForTimeout(700); await p.shot('10-near-the-moon'); await p.says('rocket-msg', '^On the moon'); await p.waitForTimeout(1500); await p.shot('11-moon');
ok(/100x\. Paid 10,000 on 100/.test(await T('rocket-msg').textContent()), 'the moon pays by itself');
if (await T('slot-bigwin').isVisible()) { await T('slot-bigwin').tap({ timeout: 4000 }).catch(() => {}); await T('slot-bigwin').waitFor({ state: 'detached' }); } await settled(p);
// a slow phone: every call to the server takes 900 ms longer to get there. Too late is too late, and it says so
await p.route('**/rpc/casino_rocket_cash', async r => { await new Promise(x => setTimeout(x, 900)); await r.continue(); });
b0 = bal(A); await T('rocket-go').tap(); await p.says('rocket-go', 'Lifting off'); crash(A, 125); await p.waitForFunction(() => /^1\.1[5-9]/.test(document.querySelector('[data-testid="rocket-x"]').textContent), null, { timeout: 9000 });
await out(p); await p.says('rocket-msg', '^Blew up'); ok(bal(A) === b0 - 100, 'a tap that got there after the end pays nothing'); await settled(p);
await p.unroute('**/rpc/casino_rocket_cash');
// the launch went in, its answer got lost
let lost = 0; await p.route('**/rpc/casino_rocket_bet', async r => { if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
const flights = () => Number(sql(`select count(*) from casino_rounds where user_id = '${A.id}' and game = 'rocket'`)), f0 = flights();
await T('rocket-go').tap(); await p.waitForTimeout(300); crash(A, 9000); await p.says('rocket-go', 'Get out with'); await p.waitForTimeout(500); await T('rocket-go').tap(); await p.says('rocket-msg', '^Out at');
ok(flights() === f0 + 1, 'a lost answer: the page finds the flight, and there is one'); await settled(p); await p.unroute('**/rpc/casino_rocket_bet');
}
ok(!p.errors.length, `no page errors ${p.errors.join(' | ')}`);
}

// --- a small iPhone, less motion
if (part('calm')) {
const q = await phone(A, { width: 375, height: 629 }, { calm: true });
await q.open('lounge/drop'); await q.T('drop-go').waitFor(); await q.waitForTimeout(600);
ok(await q.onScreen('drop-go') && await fits(q), 'a small iPhone: Drop is on the screen');
const ans = q.waitForResponse(/casino_plinko_bet/); await q.T('drop-go').tap(); await ans; const t0 = Date.now(); await q.says('drop-msg', 'Paid'); ok(Date.now() - t0 < 1000, 'less motion: straight to the result'); await q.shot('12-small-calm');
await q.T('lounge-mode-rocket').tap(); await q.T('rocket-go').waitFor(); await q.waitForTimeout(600); ok(await q.onScreen('rocket-go'), 'and Launch');
await q.T('rocket-go').tap(); await q.says('rocket-go', 'Lifting off'); crash(A, 3000); await q.waitForTimeout(4000); await q.shot('13-small-calm-flight'); await q.T('rocket-go').tap(); await q.says('rocket-msg', '^Out at'); await q.shot('14-small-calm-out');
ok(!q.errors.length, `no page errors ${q.errors.join(' | ')}`);
}

// --- open
if (part('door')) {
sql(`select casino_plinko_resolve('${A.id}', 100, 'high', array[0])`);
ok((await rpcAs(cfg, B.s, 'casino_feed')).every(r => !/plinko|rocket/.test(r.game)), 'still hidden: what a preview wins is not on the floor feed');
// Picky's Store: nothing, then a preview, then open
const item = (id, i) => ({ id, sort: i, name: `Made-up ${id}`, blurb: 'Printed on both sides, sober on neither.', price: '$15', url: `https://shop.example.test/${id}${id === 'shirt' ? '#:~:text=Size%20guide' : ''}`, img: `${cfg.base.replace('http:', 'https:')}x.png`, find: id === 'cap-02' ? 'peach town' : null });
const link = page => page.locator('a[href*="store.html"]'), pic = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#e9e2d0"/><circle cx="4.5" cy="4.5" r="2" fill="#14432f"/></svg>`;
await b.contexts().forEach(c => c.route('https://127.0.0.1:*/x.png', r => r.fulfill({ contentType: 'image/svg+xml', body: pic })));
const toStore = page => page.goto(`${cfg.base}store.html?n=${++n}`);
await toStore(pb); await pb.waitForURL(/index\.html/); ok(await link(pb).count() === 0, 'no store yet: the page sends you home, and no link to it');
sql(`select casino_store_put('${JSON.stringify(['shirt', 'mug', 'hat', 'sticker'].map(item))}'::jsonb, false)`);
await toStore(pb); await pb.waitForURL(/index\.html/); await pb.waitForTimeout(2500); ok(await link(pb).count() === 0, 'stocked but shut: the same');
const pa = await phone(A); await pa.context().route('https://127.0.0.1:*/x.png', r => r.fulfill({ contentType: 'image/svg+xml', body: pic }));
await toStore(pa); await pa.T('store-preview').waitFor(); ok(true, 'a preview sees it early, and that nobody else does'); await pa.context().close();
sql('update casino_lounge_cfg set open = true, store = true');
sql(`select casino_store_put('${JSON.stringify(['shirt', 'cap-01', 'mug', 'hat', 'sticker', 'cap-02', 'cap-03'].map(item))}'::jsonb, false)`);
pb.errors.length = 0;   // the lite stack's leaderboard has no season to load
await toStore(pb); await pb.T('store-mug').waitFor(); await pb.waitForTimeout(800); await pb.shot('17-store', true);
const shown = async () => (await pb.locator('.st-item').evaluateAll(l => l.map(e => e.dataset.testid.slice(6)))).join(' ');
ok(await shown() === 'shirt hat mug sticker cap-01 cap-02 cap-03' && await pb.locator('[data-testid=store-shelf-bowl] .st-item').count() === 3, `a shelf each, the bowl hats last: ${await shown()}`);
ok(await pb.T('store-mug').locator('a').getAttribute('href') === 'https://shop.example.test/mug' && await pb.T('store-preview').count() === 0 && !/lounge|casino|unlock|play money/i.test(await pb.textContent('main')) && /helps cover the AI and server bill/.test(await pb.T('store-costs').innerText()) && await fits(pb), 'open: each opens its own page to buy it, with a line on what sales pay for and not a word about the casino');
ok(await pb.T('store-shirt').locator('a').getAttribute('href') === 'https://shop.example.test/shirt#:~:text=Size%20guide' && await pb.locator('.st-buy').allInnerTexts().then(t => t.filter(x => x === 'Pick size').length === 1 && t.filter(x => x === 'Buy').length === t.length - 1), 'the one with sizes says so and opens at them');
await pb.evaluate(() => scrollTo({ top: 9999, behavior: 'instant' })); await pb.T('store-chip-mugs').tap(); await pb.waitForTimeout(300);
ok(await shown() === 'mug' && await pb.T('store-mug').evaluate(e => e.getBoundingClientRect().top > 0 && e.getBoundingClientRect().top < innerHeight / 2), `one tap from the bottom of the page: the mugs, on screen ${await pb.evaluate(() => [document.querySelector('[data-testid=store-mug]').getBoundingClientRect().top, innerHeight, scrollY, document.documentElement.scrollHeight].map(Math.round).join(' '))}`);
await pb.T('store-find').fill('peach'); ok(await shown() === 'cap-02', `a search looks everywhere, not only on that shelf: ${await shown()}`); await pb.shot('17-store-found');
await pb.T('store-find').fill('zebra'); ok(await pb.T('store-none').isVisible() && await shown() === '', 'nothing like it: it says so');
await pb.T('store-chip-mugs').tap(); ok(await shown() === 'mug' && await pb.T('store-find').inputValue() === '', 'a button clears the search');
ok(!/\u2014/.test(await pb.textContent('main')) && !pb.errors.length, `no em dash, no page errors ${pb.errors.join(' | ')}`);
await link(pb).first().waitFor({ state: 'attached' }); ok(true, 'and a link in the menu');
await pb.open('leaderboard'); await pb.T('lounge-door').waitFor(); await pb.T('lounge-go').tap(); await pb.T('lounge-locked').waitFor(); await pb.waitForTimeout(500); await pb.shot('15-locked', true);
ok(await pb.T('drop-go').count() === 0 && await pb.locator('[data-testid=lounge-locked] a, [data-testid=lounge-locked] form').count() === 0 && !/merch|buy|order/i.test(await pb.T('lounge-locked').innerText()) && await fits(pb), 'open, no pass: what it is, by invitation, nothing to buy and no games');
sql("select casino_merch_order('test', 'order1001', array['PK-1001'], (select email from auth.users where id = '" + B.id + "'), 'paid')");
await pb.reload(); await pb.T('lounge-locked').waitFor(); ok(await pb.T('drop-go').count() === 0, 'a paid order with his own login: still outside');
sql(`insert into casino_lounge_passes (user_id, kind) values ('${B.id}', 'gift')`);
await pb.reload(); await pb.T('drop-go').waitFor({ timeout: 15000 }); ok(true, 'a gift: in');
b0 = bal(B); ok(b0 === 10000, 'and not one chip came with it');
await pb.T('drop-go').tap(); await pb.says('drop-msg', 'Paid'); await pb.shot('16-member');
sql(`update casino_lounge_passes set ended_at = now(), ended_why = 'by hand' where user_id = '${B.id}'`);
await pb.waitForTimeout(1500); if (await pb.T('slot-bigwin').isVisible()) await pb.T('slot-bigwin').tap(); await pb.waitForTimeout(900); await pb.T('drop-go').tap(); await pb.locator('text=/for the Members/').first().waitFor({ timeout: 5000 }); ok(true, 'the gift taken back: the next drop is refused');
sql("update casino_lounge_cfg set open = false, store = false"); await toStore(pb); await pb.waitForURL(/index\.html/); await pb.open('leaderboard'); ok(await pb.locator('#cz-lounge-door').count() === 0, 'closed: the door is gone');
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'lounge: all passed'); process.exit(bad ? 1 : 0);
