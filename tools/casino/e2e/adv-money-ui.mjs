// UI money races on LOCAL: two tabs on one account, first visit in two tabs at
// once, rapid-click Spin / Deal, broke phrase submitted from two tabs, broke
// dialog while money rides. Checks the ledger invariants at the end.
import { execFileSync } from 'node:child_process';
import * as L from './lib.mjs';
const HERE = new URL('.', import.meta.url).pathname;

const cfg = L.config('local');
cfg.teamBase = Number(process.env.TEAM_BASE || 2000) + 50;
const PG = 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const sql = q => execFileSync('psql', [PG, '-qAtX', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
const SHOTS = '/tmp/casino-adv/money/shots';
execFileSync('mkdir', ['-p', SHOTS]);
let fails = 0;
const ok = (c, ...a) => { if (!c) { fails++; console.log('FAIL', ...a); } return c; };
const bal = u => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`) || -1);
const setBal = (u, n) => { const b = bal(u); if (b !== n) sql(`select casino_apply('${u.id}', 'test', ${n - b}, '{"adv":"money"}')`); };
const uiBal = async page => Number((await page.getByTestId('casino-balance').textContent()).replace(/[^0-9]/g, ''));

const browser = await L.launch();
try {
  for (const vp of ['desktop', 'iphone']) {
    const U = await L.makeUser(cfg, vp === 'desktop' ? 1 : 2);
    const { ctx, page: p1 } = await L.newContext(browser, vp);
    await L.signInFast(cfg, p1, U);
    const p2 = await ctx.newPage();
    p2._errors = [];
    p2.on('pageerror', e => p2._errors.push(String(e)));
    // first visit in two tabs at the same moment: one gift, welcome at most... in one tab
    await Promise.all([p1.goto(cfg.base + 'casino.html'), p2.goto(cfg.base + 'casino.html')]);
    await Promise.all([p1, p2].map(p => p.getByTestId('casino-balance').waitFor({ state: 'visible', timeout: 20000 })));
    await p1.waitForTimeout(1500);
    const w1 = await p1.getByTestId('casino-welcome').isVisible(), w2 = await p2.getByTestId('casino-welcome').isVisible();
    ok(Number(w1) + Number(w2) === 1, vp, 'welcome shown in', Number(w1) + Number(w2), 'tabs');
    ok(bal(U) === 10000, vp, 'balance after two first visits', bal(U));
    for (const p of [p1, p2]) if (await p.getByTestId('casino-welcome').isVisible()) await p.getByTestId('casino-welcome-ok').click();

    // slots: 300 left, bet 100, both tabs rapid-click spin 15 times at once
    setBal(U, 300);
    for (const p of [p1, p2]) {
      await p.reload();
      await p.getByTestId('casino-tab-slots').click();
      const inp = p.getByTestId('slots-bet-amount');
      await inp.waitFor({ state: 'visible', timeout: 15000 });
      await inp.fill('100'); await inp.dispatchEvent('change');
    }
    await Promise.all([p1, p2].map(async p => {
      for (let i = 0; i < 15; i++) {
        await p.evaluate(() => document.querySelector('[data-testid="slots-spin"]').click());
        await p.waitForTimeout(40);
      }
    }));
    await p1.waitForTimeout(6000);
    ok(bal(U) >= 0, vp, 'slots negative');
    await p1.screenshot({ path: `${SHOTS}/${vp}-slots-rapid.png` });
    // the screen agrees with the server once things settle
    await p1.reload(); await p1.getByTestId('casino-balance').waitFor();
    await p1.waitForTimeout(1500);
    ok(await uiBal(p1) === bal(U), vp, 'ui balance after reload', await uiBal(p1), bal(U));

    // blackjack solo in two tabs: both click Play solo, then Deal at once
    setBal(U, 500);
    for (const p of [p1, p2]) { await p.reload(); await p.getByTestId('casino-tab-blackjack').click(); }
    await Promise.all([p1, p2].map(p => p.getByTestId('bj-solo').click({ timeout: 15000 }).catch(() => {})));
    await p1.waitForTimeout(1500);
    const seats = sql(`select count(*) from casino_seats where user_id = '${U.id}' and game = 'blackjack' and left_at is null`);
    ok(seats === '1', vp, 'live blackjack seats after two Play solo', seats);
    for (const p of [p1, p2]) {
      const inp = p.getByTestId('bj-bet-amount');
      if (await inp.isVisible().catch(() => false)) { await inp.fill('100'); await inp.dispatchEvent('change'); }
    }
    await Promise.all([p1, p2].map(async p => {
      for (let i = 0; i < 8; i++) { await p.evaluate(() => document.querySelector('[data-testid="bj-deal"]')?.click()); await p.waitForTimeout(30); }
    }));
    await p1.waitForTimeout(1500);
    const bets = Number(sql(`select count(*) from casino_ledger where user_id = '${U.id}' and game = 'blackjack' and note->>'kind' = 'bet'`));
    const pays = Number(sql(`select count(*) from casino_ledger where user_id = '${U.id}' and game = 'blackjack' and note->>'kind' = 'payout'`));
    L.log(vp, 'bj bets landed from 16 clicks:', bets, 'settled:', pays);
    ok(bal(U) >= 0, vp, 'bj negative');
    // finish whatever is live by mashing stand in both tabs
    for (let i = 0; i < 20; i++) {
      await Promise.all([p1, p2].map(p => p.evaluate(() => document.querySelector('[data-testid="bj-stand"]:not([disabled])')?.click())));
      await p1.waitForTimeout(300);
      if (Number(sql(`select casino_riding('${U.id}')`)) === 0) break;
    }
    ok(Number(sql(`select casino_riding('${U.id}')`)) === 0, vp, 'bj riding stuck after stands');
    await p1.screenshot({ path: `${SHOTS}/${vp}-bj-2tabs.png` });
    await p1.getByTestId('bj-leave').click().catch(() => {});

    // broke: at zero, both tabs show the dialog; submit the phrase in both at once
    setBal(U, 0);
    await Promise.all([p1.reload(), p2.reload()]);
    for (const p of [p1, p2]) await p.getByTestId('casino-broke').waitFor({ state: 'visible', timeout: 15000 });
    for (const p of [p1, p2]) await p.getByTestId('casino-broke-input').fill(L.PHRASE);
    await Promise.all([p1, p2].map(p => p.getByTestId('casino-broke-submit').click()));
    await p1.waitForTimeout(2000);
    ok(bal(U) === 1000, vp, 'balance after two-tab phrase', bal(U));
    ok(sql(`select count(*) from casino_ledger where user_id = '${U.id}' and game = 'broke'`) === '1', vp, 'broke grants');
    await p2.screenshot({ path: `${SHOTS}/${vp}-broke-2tabs.png` });

    // broke dialog must not open while money rides (video poker hand open at zero)
    setBal(U, 50);
    await p1.reload();
    await p1.getByTestId('casino-tab-poker').click();
    await p1.getByTestId('poker-mode-vp').click();
    const vin = p1.getByTestId('vp-bet-amount');
    await vin.waitFor({ state: 'visible', timeout: 15000 });
    await vin.fill('50'); await vin.dispatchEvent('change');
    await p1.getByTestId('vp-deal').click();
    await p1.getByTestId('vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    await p1.reload();
    await p1.getByTestId('casino-balance').waitFor();
    await p1.waitForTimeout(2500);
    ok(!(await p1.getByTestId('casino-broke').isVisible()), vp, 'broke dialog opened with a hand riding');
    const ridingTxt = await p1.locator('#cz-riding').textContent().catch(() => '');
    L.log(vp, 'riding chip text with an open vp hand:', JSON.stringify(ridingTxt));
    await p1.screenshot({ path: `${SHOTS}/${vp}-riding.png` });

    for (const p of [p1, p2]) ok(!p._errors.length, vp, 'page errors', p._errors.slice(0, 3));
    await ctx.close();
  }
  const inv = execFileSync('psql', [PG, '-AtX', '-f', HERE + 'adv-money-invariants.sql'], { encoding: 'utf8' }).trim();
  ok(!inv, 'invariants:\n' + inv);
} catch (e) {
  ok(false, 'crashed', e.stack);
} finally {
  await browser.close();
  console.log(await L.cleanup(cfg).catch(e => 'CLEANUP FAILED ' + e.message));
  console.log(fails ? `${fails} FAIL` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
}
