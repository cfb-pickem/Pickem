// tools/casino/e2e/holdem-nl.mjs: Texas Hold'em, solo vs Picky's bots and multiplayer.
//   node tools/casino/e2e/holdem-nl.mjs local [--shots DIR] [--base URL]
// Solo vs bots on iPhone 14 and desktop (hands to showdown, named winning hand,
// bot badges, poll rate, no overflow, 44px controls), then 3 real players at one
// table (2 desktop + 1 iPhone) playing hands to a showdown. Wallet == ledger,
// riding back to 0 after standing. Local stack only.
import { mkdirSync } from 'node:fs';
import * as L from './lib.mjs';

const argv = process.argv.slice(2);
const cfg = L.config(argv[0] || 'local', argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined);
// prod: zz loser users only (the casino isn't announced, so the public table is empty).
cfg.teamBase = Number(process.env.TEAM_BASE || 2600);
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : '/tmp/casino-adv/holdem-build';
mkdirSync(SHOTS, { recursive: true });
const fails = [];
const check = (ok, what) => { L.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };
const tid = (page, id) => page.getByTestId(id);
const visible = async (page, id) => tid(page, id).isVisible().catch(() => false);
async function clickIf(page, id) {
  const b = tid(page, id);
  if (!(await b.isVisible().catch(() => false)) || await b.isDisabled().catch(() => true)) return false;
  await b.click({ timeout: 2000 }).catch(() => {});
  return true;
}
const handNo = async page => Number(((await tid(page, 'holdem-hand-no').textContent().catch(() => '')) || '').replace(/[^0-9]/g, '') || 0);
const result = async page => ((await tid(page, 'holdem-result').textContent().catch(() => '')) || '').trim();

async function enter(page, user) {
  await L.signInFast(cfg, page, user);
  await page.goto(cfg.base + 'casino.html');
  const ok = tid(page, 'casino-welcome-ok');
  await ok.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  if (await ok.isVisible().catch(() => false)) await ok.click();
  await tid(page, 'casino-tab-poker').click();
}

async function tapTargets(page, where) {
  const small = await page.evaluate(() => [...document.querySelectorAll('.che button, .che input')]
    .filter(b => b.offsetParent && b.type !== 'range')
    .map(b => ({ t: (b.dataset.testid || b.textContent || '').trim().slice(0, 24), h: b.getBoundingClientRect().height }))
    .filter(x => x.h < 44));
  check(small.length === 0, `${where}: tap targets 44px+ ${small.length ? JSON.stringify(small) : ''}`);
}

// Check when you can, call small bets, fold big ones; buy back in when felted.
async function playStep(page) {
  if (await clickIf(page, 'holdem-check')) return 'check';
  if (await visible(page, 'holdem-call')) {
    const t = (await tid(page, 'holdem-call').textContent()) || '';
    const amt = Number(t.replace(/[^0-9]/g, '') || 0);
    if (amt <= 300) { await clickIf(page, 'holdem-call'); return 'call'; }
    await clickIf(page, 'holdem-fold'); return 'fold';
  }
  if (await clickIf(page, 'holdem-buyin-go')) return 'buyin';
  return null;
}

async function solo(browser, vp, user, bots) {
  const { ctx, page } = await L.newContext(browser, vp);
  const tag = `[solo ${vp}]`;
  let polls = 0;
  page.on('request', r => { if (/rpc\/casino_holdem_state/.test(r.url())) polls++; });
  try {
    await enter(page, user);
    await tid(page, 'holdem-solo').waitFor({ state: 'visible', timeout: 15000 });
    check(await page.evaluate(() => document.querySelector('[data-poker="holdem"]').getAttribute('aria-pressed') === 'true'),
      `${tag} Hold'em is the default poker game`);
    await L.noHorizontalScroll(page, `${tag} lobby`);
    await tapTargets(page, `${tag} lobby`);
    await page.screenshot({ path: `${SHOTS}/${vp}-solo-lobby.png`, fullPage: true });
    await tid(page, `holdem-bots-${bots}`).click();
    const amt = tid(page, 'holdem-solo-buyin-amount');
    await amt.fill('1500'); await amt.dispatchEvent('change');
    await tid(page, 'holdem-solo').click();
    await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-table-id"]')?.textContent || ''), null, { timeout: 15000 });
    const sess = await L.session(cfg, user);
    const st = await L.rpcAs(cfg, sess, 'casino_holdem_state');
    check(st.solo === true && st.seats.length === bots + 1 && st.seats.filter(s => s.bot).length === bots, `${tag} you + ${bots} bots (${st.seats.map(s => s.name).join(', ')})`);
    check(st.seats.filter(s => s.bot).every(s => s.cards === null) || st.phase === 'showdown', `${tag} bot cards hidden from the API`);
    check(await page.locator('.che-bot').count() === bots, `${tag} BOT badges on the felt`);
    const start = await handNo(page);
    const t0 = Date.now();
    let named = '', shotMid = false, shotShow = false;
    const feltH = new Set();
    polls = 0; const pollT0 = Date.now();
    while (Date.now() - t0 < 150000) {
      const a = await playStep(page);
      if (a && !shotMid && (await page.locator('.che-board .che-card').count()) >= 3) {
        await page.screenshot({ path: `${SHOTS}/${vp}-solo-midhand.png`, fullPage: true }); shotMid = true;
        await tapTargets(page, `${tag} action bar`);
      }
      const r = await result(page);
      if (/ with /.test(r) && !named) {
        named = r;
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${SHOTS}/${vp}-solo-showdown.png`, fullPage: true }); shotShow = true;
      }
      const box = await page.locator('.che-wrap').boundingBox().catch(() => null);
      if (box) feltH.add(Math.round(box.height));
      if ((await handNo(page)) >= start + 4 && named) break;
      await page.waitForTimeout(300);
    }
    const secs = (Date.now() - pollT0) / 1000;
    const hands = (await handNo(page)) - start;
    check(hands >= 3, `${tag} ${hands} hands dealt against the bots`);
    check(!!named, `${tag} showdown names the hand: "${named}"`);
    check(polls / secs <= 2.6, `${tag} poll rate ${(polls / secs).toFixed(2)}/s`);
    check(feltH.size === 1, `${tag} felt height steady (${[...feltH].join(',')})`);
    await L.noHorizontalScroll(page, `${tag} table`);
    check(shotShow, `${tag} showdown screenshot`);
    // stand up: riding back to the wallet, ledger matches
    for (let i = 0; i < 30; i++) {
      await clickIf(page, 'holdem-stand');
      await page.waitForTimeout(600);
      if (Number((await L.rpcAs(cfg, sess, 'casino_status')).riding) === 0) break;
    }
    const s2 = await L.rpcAs(cfg, sess, 'casino_status');
    check(Number(s2.riding) === 0, `${tag} stood up, riding 0 (balance ${s2.balance})`);
    await tid(page, 'holdem-solo').waitFor({ state: 'visible', timeout: 10000 });
    check(page._errors.length === 0, `${tag} no page errors ${page._errors.slice(0, 3).join(' | ')}`);
  } finally {
    await ctx.close();
  }
}

async function multi(browser, users) {
  const vps = ['desktop', 'desktop', 'iphone', 'iphone'].slice(0, users.length);
  const seats = [];
  for (let i = 0; i < users.length; i++) {
    const { ctx, page } = await L.newContext(browser, vps[i]);
    seats.push({ ctx, page, user: users[i], vp: vps[i], sess: await L.session(cfg, users[i]) });
  }
  try {
    for (const s of seats) {
      await enter(s.page, s.user);
      await tid(s.page, 'holdem-join').click();
      const amt = tid(s.page, 'holdem-buyin-amount');
      await amt.waitFor({ state: 'visible', timeout: 15000 });
      await amt.fill('1000'); await amt.dispatchEvent('change');
      await tid(s.page, 'holdem-buyin-go').click();
    }
    const ids = [];
    for (const s of seats) {
      await s.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-table-id"]')?.textContent || ''), null, { timeout: 15000 });
      ids.push((await tid(s.page, 'holdem-table-id').textContent()).trim());
    }
    check(new Set(ids).size === 1, `[multi] ${seats.length} players at one table (${ids.join(',')})`);
    const start = await handNo(seats[0].page);
    const t0 = Date.now();
    let named = '';
    while (Date.now() - t0 < 180000) {
      for (const s of seats) await playStep(s.page);
      const r = await result(seats[0].page);
      if (/ with /.test(r) && !named) {
        named = r;
        for (const s of seats) await s.page.screenshot({ path: `${SHOTS}/multi-${s.vp}-${s.user.n}-showdown.png`, fullPage: true });
      }
      if ((await handNo(seats[0].page)) >= start + 3 && named) break;
      await seats[0].page.waitForTimeout(350);
    }
    check(!!named, `[multi] showdown names the hand: "${named}"`);
    check((await handNo(seats[0].page)) >= start + 2, `[multi] hands played: ${(await handNo(seats[0].page)) - start}`);
    for (const s of seats) await L.noHorizontalScroll(s.page, `[multi ${s.vp}]`);
    // no one ever sees another player's cards mid-hand
    const st = await L.rpcAs(cfg, seats[0].sess, 'casino_holdem_state');
    if (['preflop', 'flop', 'turn', 'river'].includes(st.phase)) {
      check(st.seats.filter(x => !x.me && x.cards).length === 0, '[multi] no other hole cards mid-hand');
    }
    for (const s of seats) {
      for (let i = 0; i < 40; i++) {
        await clickIf(s.page, 'holdem-stand');
        await s.page.waitForTimeout(500);
        if (Number((await L.rpcAs(cfg, s.sess, 'casino_status')).riding) === 0) break;
      }
      check(Number((await L.rpcAs(cfg, s.sess, 'casino_status')).riding) === 0, `[multi] ${s.user.n} stood up`);
      check(s.page._errors.length === 0, `[multi ${s.vp}] no page errors ${s.page._errors.slice(0, 3).join(' | ')}`);
    }
  } finally {
    for (const s of seats) await s.ctx.close();
  }
}

const browser = await L.launch();
try {
  const u = [];
  for (let n = 1; n <= 5; n++) u.push(await L.makeUser(cfg, n));
  await solo(browser, 'iphone', u[0], 3);
  await solo(browser, 'desktop', u[1], 5);
  await multi(browser, [u[2], u[3], u[4]]);
  // wallet == ledger for every test user
  const ids = u.map(x => x.id).join(',');
  const hdr = { apikey: cfg.service, Authorization: `Bearer ${cfg.service}` };
  const w = await (await fetch(`${cfg.api}/rest/v1/casino_wallets?select=user_id,balance&user_id=in.(${ids})`, { headers: hdr })).json();
  const l = await (await fetch(`${cfg.api}/rest/v1/casino_ledger?select=user_id,delta&user_id=in.(${ids})`, { headers: hdr })).json();
  for (const x of w) {
    const sum = l.filter(r => r.user_id === x.user_id).reduce((a, r) => a + Number(r.delta), 0);
    check(sum === Number(x.balance), `ledger == wallet for ${x.user_id.slice(0, 8)} (${sum} vs ${x.balance})`);
  }
} catch (e) {
  check(false, 'crashed: ' + (e.stack || e));
} finally {
  await browser.close();
  L.log('cleanup:', await L.cleanup(cfg));
}
console.log(fails.length ? `FAIL holdem-nl (${fails.length})` : 'PASS holdem-nl');
process.exit(fails.length ? 1 : 0);
