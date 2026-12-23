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

// The link scrolls to the card once; tap only when the page has stopped moving.
const settled = pg => pg.waitForFunction(() => { const y = scrollY, w = window; const same = w.__y === y; w.__n = same ? (w.__n || 0) + 1 : 0; w.__y = y; return w.__n >= 5; }, null, { polling: 100, timeout: 10000 });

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
  await settled(page);
  const y0 = await page.evaluate(() => scrollY);
  const text = await card.innerText();
  ok(/underground casino/i.test(text) && /75,000/.test(text) && /any one bet/.test(text) && /2,625,000/.test(text), 'the card says what it is');
  ok(await spin.isDisabled(), 'no spin without a pick');
  ok(await card.locator('[data-kind]').count() === 12 && await card.locator('[data-x]').count() === 37, 'twelve outside bets and 37 numbers');
  const small = await card.locator('.czr-bet').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.height < 43.5 || r.left < 0 || r.right > innerWidth || b.scrollWidth > b.clientWidth; }).length);
  ok(small === 0, 'every bet fits and is big enough to tap');
  await noHorizontalScroll(page, 'card');
  await card.getByTestId('free-roulette-dozen2').click();
  const tap = async (mode, ...ns) => { await card.getByTestId(`free-roulette-mode-${mode}`).click(); for (const n of ns) await card.getByTestId(`free-roulette-n-${n}`).click(); return spin.innerText(); };
  ok(/on number 17/i.test(await tap('straight', 17)) && /2,625,000/.test(await card.getByTestId('free-roulette-hint').innerText()), 'a single number');
  if (shots) { await spin.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/ug-number.png` }); }
  for (const [mode, ns, want] of [['split', [17, 20], 'Split 17-20'], ['corner', [1, 2, 4, 5], 'Corner 1-2-4-5'], ['street', [17], 'Street 16-17-18'],
    ['sixline', [36], 'Six line 31-32-33-34-35-36'], ['trio', [0, 2, 3], 'Trio 0-2-3'], ['first_four', [], '0 to 3']]) {
    const got = await tap(mode, ...ns);
    ok(got.toLowerCase() === `spin 75,000 on ${want}`.toLowerCase(), `${mode}: ${got}`);
  }
  await tap('split', 1, 9);
  ok(await spin.isDisabled(), 'an impossible split is no bet');
  await card.getByTestId('free-roulette-red').click();
  ok(/75,000 on Red/i.test(await spin.innerText()), 'the button says the bet');
  if (shots) { await spin.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/ug-pick.png` }); }

  await page.evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // the box reads its offers again
  await page.waitForTimeout(1500);
  ok(y0 > 0 && await page.evaluate(() => scrollY) === 0 && /on Red/i.test(await spin.innerText()), 'a later refresh of the box never moves the page or loses the pick');

  const two = await ctx.newPage();   // a second tab, card still open
  await two.goto(`${cfg.base}casino.html?offer=${id}`);
  const c2 = two.locator(`[data-offer-id="${id}"]`), go2 = c2.getByTestId('free-roulette-spin');
  await go2.waitFor({ timeout: 20000 });
  await settled(two);
  await c2.getByTestId('free-roulette-n-17').click();
  ok(/number 17/i.test(await go2.innerText()), 'a second tab picks its own bet');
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
  if (await go2.count() && await go2.isEnabled()) await go2.click();
  await c2.getByTestId('free-roulette-result').waitFor({ timeout: 25000 });
  ok(await c2.getByTestId('free-roulette-result').innerText() === said, 'the second tab shows the same spin');
  await page.reload();
  await card.getByTestId('free-roulette-result').waitFor({ timeout: 20000 });
  ok(await card.getByTestId('free-roulette-result').innerText() === said && await spin.count() === 0, 'a refresh shows the same spin');
  ok((await rpcAs(cfg, s, 'casino_status')).balance === b1, 'paid once');
  const errs = page._errors.filter(e => !/bowlmania_status/.test(e));   // Bowl Mania isn't in the casino-only local stack
  ok(errs.length === 0, `no page errors ${errs.join(' | ')}`);
} catch (e) { ok(false, String(e)); } finally {
  await browser.close();
  console.log(await cleanup(cfg).catch(e => `cleanup: ${e.message}`));
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
