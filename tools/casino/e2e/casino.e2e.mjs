// tools/casino/e2e/casino.e2e.mjs: Picky's Losers Casino, end to end, in a real browser.
//
//   node tools/casino/e2e/casino.e2e.mjs local [--only gate,solo,multi]
//   node tools/casino/e2e/casino.e2e.mjs prod  [--base https://cfb-pickem.github.io/Pickem/] [--only solo,multi]
//
// local needs `supabase start` in /tmp/casino-local, the casino migrations
// applied there, and /tmp/casino-site served on :8790 (local-site.sh).
// Every user and row it creates is removed at the end, pass or fail.
import { config, makeUser, cleanup, newContext, signInUI, signInFast, rpcAs, session,
         noHorizontalScroll, launch, log, PHRASE, isWelcome } from './lib.mjs';
import * as G from './games.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const base = argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined;
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : ['gate', 'solo', 'multi'];
const cfg = config(target, base);
G.setCfg(cfg);
const results = [];
const pass = (what) => { results.push(['PASS', what]); log('PASS', what); };
const fail = (what, e) => { results.push(['FAIL', what, String(e && e.stack || e)]); log('FAIL', what, String(e && e.message || e)); };

async function step(what, fn) {
  try { await fn(); pass(what); } catch (e) { fail(what, e); }
}

async function balanceOnPage(page) {
  const t = await page.getByTestId('casino-balance').textContent();
  return Number(t.replace(/[^0-9]/g, ''));
}

async function expectBalanceMatchesServer(page, sess, where) {
  const st = await rpcAs(cfg, sess, 'casino_status');
  await page.waitForFunction(b => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '')) === b,
    Number(st.balance), { timeout: 15000 }).catch(() => {});
  const shown = await balanceOnPage(page);
  if (shown !== Number(st.balance)) throw new Error(`${where}: page shows ${shown}, server has ${st.balance}`);
  return shown;
}

async function navHasCasino(page) {
  await page.waitForSelector('#site-nav nav', { timeout: 15000 });
  return page.locator('#site-nav a[href="./casino.html"]').count();
}

// ---------------------------------------------------------------- gate
async function gate(browser) {
  const playoff = await makeUser(cfg, 1, 'playoff');
  const commish = await makeUser(cfg, 2, 'commish');
  const loser = await makeUser(cfg, 3, 'loser');

  for (const vp of ['iphone', 'desktop']) {
    await step(`[${vp}] logged-out visitor is sent to sign-in`, async () => {
      const { ctx, page } = await newContext(browser, vp);
      await page.goto(cfg.base + 'casino.html');
      await page.waitForURL(/signin\.html/, { timeout: 15000 });
      await ctx.close();
    });

    // The whole league gets in (Charlie, 2026-12-12): a seeded, NOT eliminated member plays too.
    await step(`[${vp}] playoff user (not eliminated): nav link shown, the casino opens, can play`, async () => {
      const { ctx, page } = await newContext(browser, vp);
      await signInUI(cfg, page, playoff);
      if (!(await navHasCasino(page))) throw new Error('no casino link for a playoff user');
      await page.goto(cfg.base + 'casino.html');
      await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
      if (await page.getByTestId('casino-blocked').isVisible()) throw new Error('playoff user saw the blocked screen');
      if (vp === 'iphone') {
        await page.getByTestId('casino-welcome').waitFor({ state: 'visible' });
        const t = (await page.getByTestId('casino-welcome-text').textContent()).trim();
        if (!isWelcome(t)) throw new Error(`welcome text was: ${t}`);
        await page.getByTestId('casino-welcome-ok').click();
      }
      const s = await session(cfg, playoff);
      const st = await rpcAs(cfg, s, 'casino_status');
      if (!st.allowed || st.standing !== 'playoff' || st.balance === null) throw new Error('playoff user status: ' + JSON.stringify(st));
      const r = await rpcAs(cfg, s, 'casino_slots_spin', { p_bet: 10 });
      if (typeof r?.balance !== 'number') throw new Error('playoff user could not spin: ' + JSON.stringify(r));
      await ctx.close();
    });

    await step(`[${vp}] commissioner in the playoffs: nav link shown and the casino opens`, async () => {
      const { ctx, page } = await newContext(browser, vp);
      await signInUI(cfg, page, commish);
      if (!(await navHasCasino(page))) throw new Error('no casino link for the commissioner');
      await page.click('#site-nav a[href="./casino.html"] >> visible=true').catch(async () => { await page.goto(cfg.base + 'casino.html'); });
      await page.waitForURL(/casino\.html/);
      await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
      if (vp === 'iphone') {
        await page.getByTestId('casino-welcome').waitFor({ state: 'visible' });
        await page.getByTestId('casino-welcome-ok').click();
      }
      await ctx.close();
    });
  }

  await step('eliminated user sees the nav link (iphone menu and desktop bar)', async () => {
    for (const vp of ['iphone', 'desktop']) {
      const { ctx, page } = await newContext(browser, vp);
      await signInUI(cfg, page, loser);
      if (!(await navHasCasino(page))) throw new Error(`[${vp}] no casino link for a loser`);
      if (vp === 'iphone') {
        await page.click('#nav-toggle');
        await page.locator('#nav-mobile-menu a[href="./casino.html"]').waitFor({ state: 'visible' });
      } else {
        await page.locator('#nav-casino a').waitFor({ state: 'visible' });
      }
      await ctx.close();
    }
  });
}

// ---------------------------------------------------------------- solo
async function solo(browser, vp, n) {
  const user = await makeUser(cfg, n, 'loser');
  const { ctx, page } = await newContext(browser, vp);
  let sess;
  await step(`[${vp}] sign in, follow the nav link, welcome gift shown once with the exact text`, async () => {
    await signInUI(cfg, page, user);
    sess = await session(cfg, user);
    if (!(await navHasCasino(page))) throw new Error('no casino link');
    if (vp === 'iphone') { await page.click('#nav-toggle'); await page.click('#nav-mobile-menu a[href="./casino.html"]'); }
    else await page.click('#nav-casino a');
    await page.waitForURL(/casino\.html/);
    await page.getByTestId('casino-welcome').waitFor({ state: 'visible', timeout: 15000 });
    const t = (await page.getByTestId('casino-welcome-text').textContent()).trim();
    if (!isWelcome(t)) throw new Error(`welcome text was: ${t}`);
    await noHorizontalScroll(page, 'welcome');
    await page.getByTestId('casino-welcome-ok').click();
    if ((await balanceOnPage(page)) !== 10000) throw new Error('balance not 10,000');
    await page.reload();
    await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    if (await page.getByTestId('casino-welcome').isVisible()) throw new Error('welcome shown twice');
    if ((await balanceOnPage(page)) !== 10000) throw new Error('balance changed on reload');
    const st = await rpcAs(cfg, sess, 'casino_enter');
    if (st.first_visit || Number(st.balance) !== 10000) throw new Error('second enter credited again: ' + JSON.stringify(st));
  });

  for (const [name, play] of [
    ['slots', G.playSlots], ['video poker', G.playVideoPoker], ['blackjack (solo, incl. double and split)', G.playBlackjackSolo],
    ['horse racing (solo)', G.playRacingSolo],
  ]) {
    await step(`[${vp}] ${name}: played to completion, balance matches the server`, async () => {
      await play(page, { vp });
      await noHorizontalScroll(page, name);
      await expectBalanceMatchesServer(page, sess, name);
    });
  }

  await step(`[${vp}] balance persists after a reload`, async () => {
    const before = await expectBalanceMatchesServer(page, sess, 'before reload');
    await page.reload();
    await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await page.waitForFunction(b => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '')) === b, before, { timeout: 10000 });
  });

  await step(`[${vp}] going broke: the phrase is required, wrong phrase refused, right one grants exactly 1,000`, async () => {
    await G.goBroke(page, sess, cfg);
    await page.getByTestId('casino-broke').waitFor({ state: 'visible', timeout: 20000 });
    await noHorizontalScroll(page, 'broke screen');
    await page.getByTestId('casino-broke-input').fill('Chuck P is pretty smart I guess');
    await page.getByTestId('casino-broke-submit').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="casino-broke-error"]').textContent.trim().length > 0);
    if ((await balanceOnPage(page)) !== 0) throw new Error('wrong phrase changed the balance');
    await page.getByTestId('casino-broke-input').fill('  ' + PHRASE.toUpperCase() + ' ');
    await page.getByTestId('casino-broke-submit').click();
    await page.getByTestId('casino-broke').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '') === '1000');
    const r = await rpcAs(cfg, sess, 'casino_broke', { p_phrase: PHRASE });
    if (r.ok) throw new Error('second grant at 1,000 was allowed');
    await page.reload();
    await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '') === '1000', null, { timeout: 10000 });
  });

  if (page._errors.length) fail(`[${vp}] console errors`, page._errors.join('\n'));
  else pass(`[${vp}] no console errors in the solo run`);
  await ctx.close();
}

// ---------------------------------------------------------------- multi
async function multi(browser) {
  const users = [];
  for (let i = 0; i < 7; i++) users.push(await makeUser(cfg, 20 + i, 'loser'));
  const seats = [];
  for (const [i, u] of users.entries()) {
    const { ctx, page } = await newContext(browser, i % 2 ? 'desktop' : 'iphone');
    await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'casino.html');
    await page.getByTestId('casino-welcome-ok').click({ timeout: 20000 });
    seats.push({ ctx, page, user: u, sess: await session(cfg, u) });
  }
  await step('blackjack: six players share one table, all bet and play a hand together, everyone settles', async () => {
    await G.blackjackTable(seats.slice(0, 6), cfg);
  });
  await step('blackjack: a seventh player gets a new table', async () => {
    await G.blackjackSeventh(seats.slice(0, 6), seats[6], cfg);
  });
  await step('racing: three players bet the same race and see the same result', async () => {
    await G.racingTogether(seats.slice(0, 3), cfg);
  });
  await step("hold'em: three real players play hands to completion at one table", async () => {
    await G.holdemTogether(seats.slice(3, 6), cfg);
  });
  for (const s of seats) {
    await step(`[${s.user.name}] balance matches the server after multiplayer`, () =>
      expectBalanceMatchesServer(s.page, s.sess, 'after multiplayer'));
    if (s.page._errors.length) fail(`[${s.user.name}] console errors`, s.page._errors.join('\n'));
    await s.ctx.close();
  }
}

const browser = await launch();
try {
  if (only.includes('gate')) {
    if (cfg.target === 'local') await gate(browser);
    else log('SKIP gate on prod (needs fake playoff seeds); covered locally');
  }
  if (only.includes('solo')) { await solo(browser, 'iphone', 10); await solo(browser, 'desktop', 11); }
  if (only.includes('multi')) await multi(browser);
} catch (e) {
  fail('harness', e);
} finally {
  await browser.close();
  try { log('cleanup:', await cleanup(cfg)); pass('cleanup: every test user and row removed'); }
  catch (e) { fail('cleanup', e); }
  const bad = results.filter(r => r[0] === 'FAIL');
  console.log(`\n${results.length - bad.length} passed, ${bad.length} failed (${target})`);
  for (const b of bad) console.log('FAIL', b[1], '\n   ', (b[2] || '').split('\n').slice(0, 6).join('\n    '));
  process.exit(bad.length ? 1 : 0);
}
