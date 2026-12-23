// tools/casino/e2e/vegas-invite.mjs: the Vegas invite shows after the round that
// crosses 100,000, in every game, and a page stuck on an old cached shell heals.
//
//   node tools/casino/e2e/vegas-invite.mjs [--team-base 4800] [--only stale,bj,...]
//
// 2026-12-12: a player crossed 100,000 at blackjack four times and never saw the
// invite. His phone was running a cached shell.js from 12-10 (no Vegas code at all)
// while the lazily loaded games came fresh. Covered here:
//   stale   that exact state: an old cached casino.html + the 12-10 shell. The first
//           fresh game module reloads the page once and the invite shows.
//   bj      solo blackjack: a stacked winning hand takes 99,500 over the line.
//   shared  a shared blackjack table with two players: the money moves while the
//           hand is live, no invite mid-hand, the invite once it settles.
//   slots, video, roulette, craps, vp, holdem, racing: over 100,000 between rounds
//           (no invite from the background poll), invite right after the next round.
// LOCAL ONLY (balances staged through psql). Every test user is removed.
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local');
cfg.teamBase = Number(arg('--team-base', 4800));
const only = arg('--only') ? arg('--only').split(',') : null;
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const git = (rev, f) => execFileSync('git', ['show', `${rev}:${f}`], { cwd: new URL('../../..', import.meta.url).pathname, encoding: 'utf8' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tid = (p, id) => p.getByTestId(id);
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

const results = [];
async function step(name, fn) {
  if (only && !only.includes(name.split(':')[0])) return;
  try { await fn(); results.push(['PASS', name]); log('PASS', name); }
  catch (e) { results.push(['FAIL', name, String(e?.stack || e)]); log('FAIL', name, String(e?.message || e).split('\n')[0]); }
}

let n = 0;
const browser = await launch();
async function player({ hash = 'leaderboard', vp = 'iphone', via = browser } = {}) {
  const u = await makeUser(cfg, ++n);
  const s = await session(cfg, u);
  await rpcAs(cfg, s, 'casino_enter');   // a returning player: no welcome gift modal
  const { ctx, page } = await newContext(via, vp);
  await signInFast(cfg, page, u);
  return { u, ctx, page, go: async () => {
    await page.goto(cfg.base + 'casino.html#' + hash);
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
  } };
}
const setBal = (u, b) => psql(`update casino_wallets set balance = ${b} where user_id = '${u.id}'`);
const credit = (u, d) => psql(`select casino_apply('${u.id}', 'test', ${d}, '{"e2e": "vegas-invite"}'::jsonb)`);
const vip = u => JSON.parse(psql(`select row_to_json(v) from casino_vip v where user_id = '${u.id}'`) || 'null');
const inviteUp = p => p.evaluate(() => {
  const m = document.querySelector('[data-testid="casino-vip-invite"]');
  if (!m) return false;
  const c = m.querySelector('.cv-card').getBoundingClientRect();
  const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
  return m.contains(top) ? true : 'covered by ' + (top && top.className);
}).catch(() => false);   // mid-navigation (the stale-shell heal reloads the page)
async function expectInvite(p, what, ms = 10000) {
  const t0 = Date.now();
  let r = false;
  while (Date.now() - t0 < ms) { r = await inviteUp(p); if (r === true) return; await sleep(250); }
  throw new Error(`${what}: no invite on screen (${r})`);
}
async function noInviteYet(p, what) {
  await sleep(9000);   // longer than the 8 s background poll
  must(!(await inviteUp(p)), `${what}: the invite popped before the round settled`);
}
const enabled = (p, id, timeout = 30000) => p.waitForFunction(i => { const b = document.querySelector(`[data-testid="${i}"]`); return b && !b.disabled && b.offsetParent !== null; }, id, { timeout });
const clickIf = (p, id) => p.evaluate(i => { const b = document.querySelector(`[data-testid="${i}"]`); if (!b || b.disabled || b.offsetParent === null) return false; b.click(); return true; }, id);
async function setAmount(p, prefix, v) {
  const i = tid(p, `${prefix}-amount`);
  await i.waitFor({ state: 'visible', timeout: 45000 });
  await i.fill(String(v)); await i.dispatchEvent('change');
}
async function dismissJackpot(p) {
  if (await tid(p, 'jackpot-win').isVisible().catch(() => false)) await tid(p, 'jackpot-win-ok').click();
}

try {
  await step('stale: an old cached casino.html + the 12-10 shell heal once and show the invite', async () => {
    // a casino.html handed over by page.route counts as a public page to Chromium, which then
    // blocks it from the loopback Supabase: this step's browser has that check off
    const loose = await chromium.launch({ args: ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests'] });
    const P = await player({ via: loose });
    const oldHtml = git('39908fd', 'casino.html')             // before the stamped loader
      .replaceAll('https://vopdioszofwdkwnujtiq.supabase.co', cfg.api + ' https://vopdioszofwdkwnujtiq.supabase.co');   // as local-site.sh
    const oldShell = git('cfab777', 'js/casino/shell.js');    // the shell that phone was running
    let htmlServed = 0, oldShellServed = 0;
    const stamped = [];
    await P.page.route(u => u.pathname.endsWith('/casino.html') && !u.search, r => {
      if (htmlServed++) return r.continue();
      return r.fulfill({ status: 200, contentType: 'text/html', body: oldHtml });
    });
    await P.page.route(u => u.pathname.endsWith('/js/casino/shell.js') && !u.search, r => {
      oldShellServed++;
      return r.fulfill({ status: 200, contentType: 'text/javascript', body: oldShell });
    });
    P.page.on('request', r => { if (/\/js\/casino\/shell\.js\?v=/.test(r.url())) stamped.push(r.url()); });
    setBal(P.u, 120000);
    must(vip(P.u)?.status === 'invited', 'server invite');
    await P.page.goto(cfg.base + 'casino.html');
    await expectInvite(P.page, 'after the heal', 25000);
    must(oldShellServed >= 1, 'the old shell never ran');
    must(stamped.length >= 1, 'the healed page never loaded the stamped shell');
    must(!/[?&]r=/.test(P.page.url()), 'the heal left ?r= in the address: ' + P.page.url());
    await P.ctx.close();
    await loose.close();
  });

  await step('bj: solo blackjack, a winning hand crosses 100,000', async () => {
    const P = await player({ hash: 'blackjack' });
    await P.go();
    await tid(P.page, 'bj-solo').click();
    await enabled(P.page, 'bj-deal');
    setBal(P.u, 99500);
    const prev = await P.page.evaluate(() => document.querySelector('.cbj').dataset.hand);
    psql(`select casino_bj_place('${P.u.id}', 1000, array[9, 8, 9, 7])`);   // 20 v 17
    must(Number(psql(`select casino_riding('${P.u.id}')`)) === 1000, 'bet riding');
    await P.page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 8000 });
    await sleep(1200);
    must(!(await inviteUp(P.page)), 'invite before the hand');
    await enabled(P.page, 'bj-stand');
    await tid(P.page, 'bj-stand').click();
    await P.page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 10000 });
    must(vip(P.u)?.status === 'invited', 'server invite after the win');
    await expectInvite(P.page, 'solo blackjack');
    must(/50,000/.test(await tid(P.page, 'casino-vip-invite-text').textContent()), 'the gift is on the card');
    await P.ctx.close();
  });

  await step('shared: two players at a blackjack table, crossing mid-hand', async () => {
    const A = await player({ hash: 'blackjack' });
    const B = await player({ hash: 'blackjack' });
    await A.go(); await B.go();
    await tid(A.page, 'bj-join').click();
    await A.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 45000 });
    const table = (await tid(A.page, 'bj-table-id').textContent()).trim();
    await tid(B.page, 'bj-join').click();
    await B.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 45000 });
    must((await tid(B.page, 'bj-table-id').textContent()).trim() === table, 'not the same table');
    setBal(A.u, 99000);
    for (const P of [A, B]) {
      await enabled(P.page, 'bj-deal');
      await setAmount(P.page, 'bj-bet', 100);
      await tid(P.page, 'bj-deal').click();
    }
    // the hand is live once A's money is on the felt and the cards are out
    await A.page.waitForFunction(() => document.querySelectorAll('.cbj-hands .cbj-card').length >= 2, null, { timeout: 30000 });
    credit(A.u, 1500);   // 100,400 + 100 riding: over the line mid-hand
    must(vip(A.u)?.status === 'invited', 'server invite mid-hand');
    const t0 = Date.now();
    let settled = false;
    while (Date.now() - t0 < 60000) {
      const r = (await tid(A.page, 'bj-result').textContent().catch(() => '')).trim();
      if (r) { settled = true; break; }
      must(!(await inviteUp(A.page)), 'the invite popped over a live hand');
      for (const P of [A, B]) {
        if (!(await clickIf(P.page, 'bj-no-insurance'))) await clickIf(P.page, 'bj-stand');
      }
      await sleep(400);
    }
    must(settled, 'the hand never settled');
    if (Number(psql(`select casino_total('${A.u.id}')`)) >= 100000) await expectInvite(A.page, 'shared table');
    else log('  (A lost the 100 and dropped back under 100,000: invite correctly withdrawn)');
    await A.ctx.close(); await B.ctx.close();
  });

  const rounds = {
    async slots(p) {
      await tid(p, 'slots-mode-classic').click();
      await setAmount(p, 'slots-bet', 100);
      await enabled(p, 'slots-spin'); await dismissJackpot(p);
      await tid(p, 'slots-spin').click();
      await p.waitForFunction(() => { const r = document.querySelector('[data-testid="slots-result"]').textContent; return r.trim() && !/spinning/i.test(r); }, null, { timeout: 45000 });
    },
    async video(p) {
      await tid(p, 'slots-mode-video').click();
      await setAmount(p, 'vslot-bet', 100);
      await enabled(p, 'vslot-spin'); await dismissJackpot(p);
      await tid(p, 'vslot-spin').click();
      await p.waitForFunction(() => document.querySelector('[data-testid="vslot-spin"]').disabled, null, { timeout: 5000 }).catch(() => {});
      await enabled(p, 'vslot-spin');
    },
    async roulette(p) {
      await tid(p, 'tables-mode-roulette').click();
      await setAmount(p, 'roulette-chip', 100);
      await tid(p, 'roulette-red').click();
      await tid(p, 'roulette-spin').click();
      await p.waitForFunction(() => /red|black|green/.test(document.querySelector('[data-testid="roulette-result"]').textContent), null, { timeout: 45000 });
    },
    async craps(p) {
      await tid(p, 'tables-mode-craps').click();
      await setAmount(p, 'craps-chip', 100);
      await tid(p, 'craps-pass').click();
      await enabled(p, 'craps-roll');
      await tid(p, 'craps-roll').click();
      await p.waitForFunction(() => /=/.test(document.querySelector('[data-testid="craps-result"]').textContent), null, { timeout: 45000 });
    },
    async vp(p) {
      await tid(p, 'poker-mode-vp').click();
      await setAmount(p, 'vp-bet', 100);
      await dismissJackpot(p);
      await tid(p, 'vp-deal').click();
      await tid(p, 'vp-draw').waitFor({ state: 'visible', timeout: 45000 });
      await dismissJackpot(p);
      await tid(p, 'vp-draw').click();
      await p.waitForFunction(() => document.querySelector('[data-testid="vp-result"]').textContent.trim().length > 0, null, { timeout: 45000 });
    },
    async racing(p) {
      await tid(p, 'race-solo').click();
      await tid(p, 'race-horse-1').waitFor({ state: 'visible', timeout: 45000 });
      await tid(p, 'race-horse-1').click();
      await setAmount(p, 'race-bet', 100);
      if (await clickIf(p, 'race-add')) await sleep(300);
      await enabled(p, 'race-go', 30000);
      const prev = (await tid(p, 'race-result').textContent()).trim();
      await tid(p, 'race-go').click();
      await p.waitForFunction(pv => { const t = document.querySelector('[data-testid="race-result"]').textContent.trim(); return t && t !== pv; }, prev, { timeout: 450000 });
    },
  };
  const tabs = { slots: 'slots/classic', video: 'slots/video', roulette: 'tables/roulette', craps: 'tables/craps', vp: 'poker/vp', racing: 'racing' };
  for (const [g, play] of Object.entries(rounds)) {
    await step(`${g}: over 100,000 between rounds, the invite after the next round`, async () => {
      const P = await player({ hash: tabs[g] });
      await P.go();
      await sleep(1500);
      setBal(P.u, 150000);
      must(vip(P.u)?.status === 'invited', 'server invite');
      await noInviteYet(P.page, g);
      await play(P.page);
      await expectInvite(P.page, g, 30000);
      await P.ctx.close();
    });
  }

  await step('holdem: seated with Picky\'s bots, the invite after the hand (not only on standing up)', async () => {
    const P = await player({ hash: 'poker/holdem' });
    await P.go();
    await tid(P.page, 'holdem-solo').waitFor({ state: 'visible', timeout: 45000 });
    await tid(P.page, 'holdem-solo').click();
    await P.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-hand-no"]')?.textContent || ''), null, { timeout: 30000 });
    credit(P.u, 140000);
    must(vip(P.u)?.status === 'invited', 'server invite');
    const t0 = Date.now();
    while (Date.now() - t0 < 90000 && (await inviteUp(P.page)) !== true) {
      await clickIf(P.page, 'holdem-fold');
      await sleep(500);
    }
    await expectInvite(P.page, "hold'em", 1000);
    must(await P.page.evaluate(() => !!document.querySelector('[data-testid="holdem-stand"]')), 'still seated');
    await P.ctx.close();
  });
  await step('min: Vegas bet boxes start at the 5,000 table minimum and the server refuses less', async () => {
    const P = await player({ hash: 'slots/classic' });
    setBal(P.u, 150000);
    await rpcAs(cfg, await session(cfg, P.u), 'casino_vip_accept');
    await P.go();
    // the invite was accepted by RPC: close whatever the trip shows and look at the felt
    await P.page.evaluate(() => document.querySelectorAll('.cv-cine,.cv-modal').forEach(x => x.remove()));
    await P.page.waitForFunction(() => /Table minimum 5,000/.test(document.querySelector('[data-testid="slots-bet-cap"]')?.textContent || ''), null, { timeout: 45000 });
    must(Number(await tid(P.page, 'slots-bet-amount').inputValue()) >= 5000, 'the box starts under the minimum');
    await setAmount(P.page, 'slots-bet', 100);
    must(Number(await tid(P.page, 'slots-bet-amount').inputValue()) === 5000, 'a typed 100 is not raised to 5,000');
    const e = await P.page.evaluate(async () => {
      const { supabase } = await import('./js/supabaseClient.js?v=' + window.__czBuild);
      const r = await supabase.rpc('casino_slots_spin', { p_bet: 100 });
      return r.error && r.error.message;
    });
    must(/Table minimum in Vegas is 5,000/.test(e || ''), 'server: ' + e);
    await P.ctx.close();
  });

  await step('apology: claim tops up to 100,000, the invite promises no 50,000, accepting pays nothing', async () => {
    const P = await player();
    setBal(P.u, 21728);
    const id = psql(`select casino_promo_issue_apology('${P.u.id}', 100000, true, 'e2e')`);
    await P.page.goto(cfg.base + 'casino.html?offer=' + id);
    await P.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
    await P.page.locator(`[data-testid="offer-claim"][data-id="${id}"]`).click({ timeout: 45000 });
    await P.page.waitForFunction(() => document.querySelector('[data-testid="casino-balance"]').textContent.replace(/\D/g, '') === '100000', null, { timeout: 10000 });
    await expectInvite(P.page, 'after the apology claim');
    const t = await tid(P.page, 'casino-vip-invite').textContent();
    must(!/50,000/.test(t), 'the card still promises the 50,000: ' + t);
    await P.page.evaluate(() => { window.__czCineHold = 'tarmac'; });
    await tid(P.page, 'casino-vip-accept').click();
    await sleep(1500);
    must(Number(psql(`select balance from casino_wallets where user_id = '${P.u.id}'`)) === 100000, 'accepting paid something');
    must(vip(P.u)?.status === 'vegas', 'not in Vegas');
    await P.ctx.close();
  });
} finally {
  await cleanup(cfg);
  await browser.close();
}
const bad = results.filter(r => r[0] === 'FAIL');
for (const r of bad) console.log('\nFAIL', r[1], '\n', r[2]);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
