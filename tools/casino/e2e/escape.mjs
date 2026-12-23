// tools/casino/e2e/escape.mjs: the daily escape spin's card on a 375 px phone, LOCAL stack only.
//   CASINO_LOCAL_WORKDIR=/tmp/door-local node tools/casino/e2e/escape.mjs local [--base http://127.0.0.1:8804/] [--shots dir]
// Only the arrested player has the card; one tap spins once; a second tab, a double tap and a refresh show the same
// answer; no balance moves; a hit (staged: days of spins until one lands) ends "Evil Picky only".
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('escape.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8804/'), shots = arg('--shots');
cfg.teamBase = 7950;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const H = { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function svc(method, path, body) {
  const r = await fetch(`${cfg.api}/rest/v1/${path}`, { method, headers: H, body: body && JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

const browser = await launch();
try {
  const [p, q] = [await makeUser(cfg, 1), await makeUser(cfg, 2)];
  const s = await session(cfg, p), sq = await session(cfg, q);
  await rpcAs(cfg, s, 'casino_enter'); await rpcAs(cfg, sq, 'casino_enter');
  const key = `e2e-${Date.now()}`;
  const a = await svc('POST', 'rpc/casino_arrest_seize', { p_key: key, p_uid: p.id, p_charges: {} });
  await svc('POST', 'casino_arrest_views', [{ arrest_id: a.id, user_id: p.id }, { arrest_id: a.id, user_id: q.id }]);   // the scene is door.mjs's job
  await rpcAs(cfg, s, 'casino_broke', { p_phrase: 'Chuck P is the smartest CFB Genius I have ever met' }).catch(() => {});
  await svc('PATCH', `casino_arrests?id=eq.${a.id}`, { escape_on: true });
  const bal = async () => (await rpcAs(cfg, s, 'casino_status')).balance;
  const b0 = await bal();

  const other = await newContext(browser);
  await signInFast(cfg, other.page, q);
  await other.page.goto(`${cfg.base}casino.html`);
  await other.page.locator('#cz-casino').waitFor();
  await other.page.waitForTimeout(1500);
  ok(await other.page.getByTestId('escape-card').count() === 0, 'nobody else sees a card');
  await other.ctx.close();

  const { ctx, page } = await newContext(browser);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, p);
  await page.goto(`${cfg.base}casino.html?escape`);
  const card = page.getByTestId('escape-card'), red = card.getByTestId('escape-red');
  await red.waitFor({ timeout: 45000 });
  ok(/red or black/i.test(await card.innerText()) && /18 in 37/.test(await card.innerText()) && /separate/.test(await card.innerText()), 'the card says what it is, and that the 75,000 spin is another one');
  const small = await card.locator('button').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.height < 44 || r.left < 0 || r.right > innerWidth; }).length);
  ok(small === 0, 'both buttons fit');
  await page.waitForFunction(() => { const r = document.querySelector('[data-testid="escape-card"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, null, { timeout: 8000 });
  ok(true, 'the link in the text lands on the card');
  await noHorizontalScroll(page, 'card');
  if (shots) { await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/esc-card.png` }); }
  const two = await ctx.newPage();
  await two.goto(`${cfg.base}casino.html`);
  await two.locator('#cz-casino').waitFor({ timeout: 45000 });
  const t0 = Date.now();
  await two.getByTestId('escape-black').waitFor({ timeout: 45000 });
  console.log(`     card up ${Date.now() - t0} ms after the floor`);
  await page.bringToFront();

  // timed in the page, so a slow machine can't blur it
  await page.evaluate(() => { const seen = window._esc = {}; new MutationObserver(() => {
    for (const k of ['wheel', 'result']) if (!seen[k] && document.querySelector(`[data-testid="escape-${k}"]`)) seen[k] = performance.now();
  }).observe(document.getElementById('cz-escape'), { childList: true, subtree: true }); });
  await red.dblclick();
  await card.getByTestId('escape-wheel').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/esc-wheel.png` });
  await card.getByTestId('escape-result').waitFor({ timeout: 25000 });
  const said = await card.getByTestId('escape-result').innerText();
  const gap = await page.evaluate(() => window._esc.result - window._esc.wheel);
  ok(gap > 3000, `nothing tells before the ball lands (${Math.round(gap)} ms of wheel)`);
  const rows = await svc('GET', `casino_escape_spins?user_id=eq.${p.id}&select=*`);
  const hit = rows[0].hit;
  ok(rows.length === 1 && rows[0].pick === 'red' && said.includes('You called red'), `one spin: ${said}`);
  ok((await rpcAs(cfg, s, 'casino_status')).diamond.vip.evil_only === !hit, `Evil Picky only: ${!hit}`);
  if (shots) { await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/esc-result.png` }); }

  await two.bringToFront();
  const b2 = two.getByTestId('escape-black');
  if (await b2.count() && await b2.isEnabled()) await b2.click().catch(() => {});
  await two.getByTestId('escape-result').waitFor({ timeout: 25000 });
  ok(await two.getByTestId('escape-result').innerText() === said, 'the second tab gets the same answer');
  await two.close();
  await page.reload();
  await card.getByTestId('escape-result').waitFor({ timeout: 45000 });
  ok(await card.getByTestId('escape-result').innerText() === said && await red.count() === 0, 'a refresh too');

  // The other outcome, staged on the row: the card has to say both.
  await svc('PATCH', `casino_escape_spins?id=eq.${rows[0].id}`, { pocket: hit ? 2 : 1, hit: !hit });
  await svc('PATCH', `casino_arrests?id=eq.${a.id}`, { evil_only: hit });
  await page.reload();
  await card.getByTestId('escape-result').waitFor({ timeout: 45000 });
  const flip = await card.innerText();
  ok(hit ? /Not today/.test(flip) && /midnight Central/.test(flip) : /You're out of Evil Picky's/.test(flip), `the other outcome: ${flip.replace(/\n/g, ' | ')}`);
  await noHorizontalScroll(page, 'result');
  if (shots) { await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/esc-flip.png` }); }
  ok(await bal() === b0, 'no money moved');
  const errs = page._errors.filter(e => !/:57621\/|bowlmania_status/.test(e));   // the small local stack has no realtime, playoffs or bowls
  ok(errs.length === 0, `no page errors ${errs.join(' | ')}`);
} catch (e) { ok(false, String(e)); } finally {
  await browser.close();
  console.log(await cleanup(cfg).catch(e => `cleanup: ${e.message}`));
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
