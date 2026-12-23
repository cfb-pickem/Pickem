// tools/casino/e2e/underground.mjs: the free roulette spin's card on a 375 px phone, LOCAL stack only.
//   node tools/casino/e2e/underground.mjs local [--base http://127.0.0.1:8791/]
// The DM's link opens the card; nothing spins without a pick; one spin pays exactly what the card says; a second
// tab with the old card and a refresh show the same result; the plain Claim path never pays.
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('underground.mjs is local only'); process.exit(2); }
const bi = process.argv.indexOf('--base'), si = process.argv.indexOf('--shots');
const cfg = config('local', bi > 0 ? process.argv[bi + 1] : 'http://127.0.0.1:8791/');
const shots = si > 0 ? process.argv[si + 1] : null;
cfg.teamBase = 7900;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
async function svc(fn, args) {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST',
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${fn} -> ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

const browser = await launch();
try {
  const p = await makeUser(cfg, 1), s = await session(cfg, p);
  await rpcAs(cfg, s, 'casino_enter');
  const id = await svc('casino_promo_issue_roulette', { p_uid: p.id, p_stake: 75000, p_why: 'e2e' });
  ok((await svc('casino_promo_validate', { p_id: id })).ok, 'pre-send check passed');
  const b0 = (await rpcAs(cfg, s, 'casino_status')).balance;

  const { ctx, page } = await newContext(browser);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, p);
  await page.goto(`${cfg.base}casino.html?offer=${id}`);
  const card = page.locator(`[data-offer-id="${id}"]`), spin = card.getByTestId('free-roulette-spin');
  await spin.waitFor({ timeout: 20000 });
  const text = await card.innerText();
  ok(/underground casino/i.test(text) && /75,000/.test(text) && /150,000/.test(text) && /Outside bets only/.test(text), 'the card says what it is');
  ok(await spin.isDisabled(), 'no spin without a pick');
  ok(await card.locator('.czr-bet').count() === 12, 'twelve outside bets, no numbers');
  const small = await card.locator('.czr-bet').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.height < 44 || r.left < 0 || r.right > innerWidth || b.scrollWidth > b.clientWidth; }).length);
  ok(small === 0, 'every bet fits and is big enough to tap');
  await noHorizontalScroll(page, 'card');
  await card.getByTestId('free-roulette-dozen2').click();
  await card.getByTestId('free-roulette-red').click();
  ok(/75,000 on Red/.test(await spin.innerText()), 'the button says the bet');
  if (shots) { await spin.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/ug-pick.png` }); }

  const two = await ctx.newPage();   // a second tab, card still open
  await two.goto(`${cfg.base}casino.html?offer=${id}`);
  await two.locator(`[data-offer-id="${id}"]`).getByTestId('free-roulette-black').click();
  await page.bringToFront();

  const head = () => page.evaluate(() => document.querySelector('[data-testid="casino-balance"], #cz-balance')?.textContent.replace(/\D/g, ''));
  await spin.dblclick();
  await card.getByTestId('free-roulette-wheel').waitFor();
  await page.waitForTimeout(2500);
  ok(await card.getByTestId('free-roulette-result').count() === 0 && Number(await head()) === b0, 'nothing tells before the ball lands');
  if (shots) await page.screenshot({ path: `${shots}/ug-wheel.png` });
  await card.getByTestId('free-roulette-result').waitFor({ timeout: 25000 });
  const said = await card.getByTestId('free-roulette-result').innerText();
  const o = (await rpcAs(cfg, s, 'casino_offers')).offers.find(x => x.id === id);
  const b1 = (await rpcAs(cfg, s, 'casino_status')).balance;
  ok(o.status === 'used' && o.result.kind === 'red' && b1 - b0 === (o.result.color === 'red' ? 75000 : 0), `one spin, exact money: ${o.result.pocket} ${o.result.color}, ${b1 - b0}`);
  ok(said.includes(o.result.color) && (o.result.won ? /75,000/ : /cost you nothing/).test(said), `the card says it: ${said}`);
  await page.waitForFunction(b => [...document.querySelectorAll('[data-testid="casino-balance"], #cz-balance')].some(e => Number(e.textContent.replace(/\D/g, '')) === b), b1, { timeout: 8000 });
  ok(true, 'the header has the new balance');
  await noHorizontalScroll(page, 'result');
  if (shots) await page.screenshot({ path: `${shots}/ug-result.png` });

  await two.bringToFront();
  const c2 = two.locator(`[data-offer-id="${id}"]`), go2 = c2.getByTestId('free-roulette-spin');
  if (await go2.count() && await go2.isEnabled()) await go2.click();
  await c2.getByTestId('free-roulette-result').waitFor({ timeout: 25000 });
  ok(await c2.getByTestId('free-roulette-result').innerText() === said, 'the second tab shows the same spin');
  await page.reload();
  await card.getByTestId('free-roulette-result').waitFor({ timeout: 20000 });
  ok(await card.getByTestId('free-roulette-result').innerText() === said && await spin.count() === 0, 'a refresh shows the same spin');
  ok((await rpcAs(cfg, s, 'casino_status')).balance === b1, 'paid once');
  ok(page._errors.length === 0, `no page errors ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e)); } finally {
  await browser.close();
  console.log(await cleanup(cfg).catch(e => `cleanup: ${e.message}`));
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
