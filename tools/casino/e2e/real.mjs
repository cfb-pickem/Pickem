// tools/casino/e2e/real.mjs: the "real casino" games end to end, phone and desktop.
//   node tools/casino/e2e/real.mjs local [--base http://127.0.0.1:8833/]
// Local stack only (it forces a Mini progressive hit by moving the meter's hidden
// hit point, which is a direct database write). Plays every video slot machine,
// the classic machine, roulette (both wheels, inside and outside bets), craps
// (line, odds, place, take down), all three video poker games with double up,
// and solo blackjack with side bets. After every game the header balance must
// equal the server's, the page must not scroll sideways and log no errors.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch, log } from './lib.mjs';

const args = process.argv.slice(2);
const target = args[0] || 'local';
if (target !== 'local') { console.error('real.mjs is local-only'); process.exit(2); }
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'http://127.0.0.1:8833/';
const cfg = config('local', base);
const SHOTS = '/tmp/casino-real-shots';
mkdirSync(SHOTS, { recursive: true });
const tid = (p, id) => p.getByTestId(id);
const psql = sql => execFileSync('psql', ['-h', '127.0.0.1', '-p', '57622', '-U', 'postgres', '-d', 'postgres', '-tAc', sql],
  { encoding: 'utf8', env: { ...process.env, PGPASSWORD: 'postgres' } }).trim();

let fails = 0;
let curPage = null;
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
async function step(name, fn) {
  if (only && !only.some(o => name.includes(o)) && !/lobby|no page errors/.test(name)) return;
  try { await fn(); log('PASS', name); } catch (e) {
    fails++; log('FAIL', name, '\n   ', String(e && e.stack || e).split('\n').slice(0, 4).join('\n    '));
    if (curPage) await curPage.screenshot({ path: `${SHOTS}/FAIL-${fails}.png`, fullPage: true }).catch(() => {});
  }
}
const shown = async p => Number((await tid(p, 'casino-balance').textContent()).replace(/[^0-9]/g, ''));
const serverBal = async s => Number((await rpcAs(cfg, s, 'casino_status')).balance);
async function balancesAgree(p, s, where) {
  // the header settles a beat after the last animation
  for (let i = 0; i < 20; i++) {
    const [a, b] = [await shown(p), await serverBal(s)];
    if (a === b) return;
    await p.waitForTimeout(250);
  }
  throw new Error(`${where}: header ${await shown(p)} vs server ${await serverBal(s)}`);
}
async function setAmount(p, prefix, v) {
  const i = tid(p, `${prefix}-amount`);
  await i.waitFor({ state: 'visible', timeout: 15000 });
  await i.fill(String(v)); await i.dispatchEvent('change');
}
// A mystery Mini / Minor can drop on any bet: close the party if it is up.
async function dismissJackpot(p) {
  if (await p.getByTestId('jackpot-win').isVisible().catch(() => false)) await p.getByTestId('jackpot-win-ok').click();
}
const enabled = (p, id) => p.waitForFunction(i => { const b = document.querySelector(`[data-testid="${i}"]`); return b && !b.disabled; }, id, { timeout: 30000 });

async function run(browser, vp, n) {
  const user = await makeUser(cfg, n, 'loser');
  const { ctx, page } = await newContext(browser, vp);
  curPage = page;
  const s = await signInFast(cfg, page, user);
  await page.goto(cfg.base + 'casino.html');
  await tid(page, 'casino-welcome-ok').click({ timeout: 20000 });
  const sess = await session(cfg, user);

  await step(`[${vp}] lobby shows the four progressive meters`, async () => {
    for (const t of ['mini', 'minor', 'major', 'grand']) {
      await page.waitForFunction(id => /\d/.test(document.querySelector(`[data-testid="${id}"] .cjp-v`)?.textContent || ''), `casino-jackpots-${t}`, { timeout: 15000 });
    }
    const grand = Number((await page.locator('[data-testid="casino-jackpots-grand"] .cjp-v').textContent()).replace(/[^0-9]/g, ''));
    if (grand < 500000) throw new Error(`grand meter ${grand} below its seed`);
    await noHorizontalScroll(page, 'lobby');
    await page.screenshot({ path: `${SHOTS}/${vp}-lobby.png` });
  });

  await step(`[${vp}] video slots: every machine spins, paytable opens, balance matches`, async () => {
    await tid(page, 'casino-tab-slots').click();
    await tid(page, 'slots-mode-video').click();
    for (const m of ['tailgate', 'goldrush', 'neon']) {
      await tid(page, `vslot-pick-${m}`).click();
      await setAmount(page, 'vslot-bet', 100);
      for (let i = 0; i < 3; i++) {
        await enabled(page, 'vslot-spin');
        await tid(page, 'vslot-spin').click();
        await page.waitForFunction(() => document.querySelector('[data-testid="vslot-spin"]').disabled, null, { timeout: 5000 }).catch(() => {});
        await enabled(page, 'vslot-spin');
      }
      await balancesAgree(page, sess, `video slot ${m}`);
      await tid(page, 'vslot-paytable').click();
      await tid(page, 'vslot-paytable-screen').waitFor({ state: 'visible' });
      if (m === 'tailgate') await page.screenshot({ path: `${SHOTS}/${vp}-paytable.png` });
      await tid(page, 'vslot-paytable-close').click();
      await page.screenshot({ path: `${SHOTS}/${vp}-vslot-${m}.png` });
      await noHorizontalScroll(page, `video slot ${m}`);
    }
    const h = await rpcAs(cfg, sess, 'casino_history', { p_game: 'slots' });
    if (h.length < 9) throw new Error(`history has ${h.length} slot rows, want 9`);
    await page.waitForFunction(() => /Session\s*9/.test(document.querySelector('[data-testid="vslot-history-stats"]')?.textContent || ''), null, { timeout: 10000 });
  });

  await step(`[${vp}] a forced Mini progressive drops on the next spin with the celebration`, async () => {
    psql(`update public.casino_jackpots set hit_at = amount + 0.01 where tier = 'mini'`);
    const before = await serverBal(sess);
    await enabled(page, 'vslot-spin');
    await tid(page, 'vslot-spin').click();
    await tid(page, 'jackpot-win').waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(2600);   // the amount counts up
    const amt = Number((await tid(page, 'jackpot-win-amount').textContent()).replace(/[^0-9]/g, ''));
    await page.screenshot({ path: `${SHOTS}/${vp}-jackpot.png` });
    await tid(page, 'jackpot-win-ok').click();
    const win = JSON.parse(psql(`select row_to_json(w) from public.casino_jackpot_wins w where user_id = '${user.id}' order by id desc limit 1`));
    if (win.tier !== 'mini' || win.how !== 'mystery') throw new Error(`win row ${JSON.stringify(win)}`);
    await page.waitForTimeout(2500);
    if (amt !== Number(win.amount)) throw new Error(`modal ${amt} vs paid ${win.amount}`);
    const after = await serverBal(sess);
    if (after < before - 100 + Number(win.amount)) throw new Error(`balance ${before} -> ${after} misses the ${win.amount} jackpot`);
    await balancesAgree(page, sess, 'after the jackpot');
    const meter = Number(psql(`select amount from public.casino_jackpots where tier = 'mini'`));
    if (meter < 1000 || meter > 1001) throw new Error(`mini did not reset to its seed: ${meter}`);
  });

  await step(`[${vp}] classic machine feeds the progressive`, async () => {
    await tid(page, 'slots-mode-classic').click();
    const g0 = Number(psql(`select contributed from public.casino_jackpots where tier = 'grand'`));
    await setAmount(page, 'slots-bet', 100);
    await enabled(page, 'slots-spin');
    await tid(page, 'slots-spin').click();
    await page.waitForFunction(() => !/spinning/i.test(document.querySelector('[data-testid="slots-result"]').textContent), null, { timeout: 20000 });
    await enabled(page, 'slots-spin');
    const g1 = Number(psql(`select contributed from public.casino_jackpots where tier = 'grand'`));
    if (!(g1 >= g0 + 0.25)) throw new Error(`grand contributed ${g0} -> ${g1}`);
    await balancesAgree(page, sess, 'classic slots');
  });

  await step(`[${vp}] roulette: outside + inside bets on both wheels`, async () => {
    await tid(page, 'casino-tab-tables').click();
    await tid(page, 'tables-mode-roulette').click();
    const b0 = Number((await rpcAs(cfg, sess, 'casino_status')).balance);
    for (const wheel of ['roulette-eu', 'roulette-us']) {
      await tid(page, wheel).click();
      await setAmount(page, 'roulette-chip', 10);
      await tid(page, 'roulette-red').click();
      await tid(page, 'roulette-dozen-2').click();
      await tid(page, 'roulette-n-17').click();
      await tid(page, 'roulette-mode-split').click();
      await tid(page, 'roulette-n-1').click(); await tid(page, 'roulette-n-2').click();
      await tid(page, 'roulette-mode-street').click();
      await tid(page, 'roulette-n-20').click();
      await tid(page, 'roulette-mode-top').click();
      const tot = await tid(page, 'roulette-total').textContent();
      if (!/6 bets, 60 on the table/.test(tot)) throw new Error(`felt: ${tot}`);
      if (wheel === 'roulette-us') await tid(page, 'roulette-n-00').waitFor();
      await tid(page, 'roulette-spin').click();
      await page.waitForFunction(() => /red|black|green/.test(document.querySelector('[data-testid="roulette-result"]').textContent), null, { timeout: 15000 });
      await enabled(page, 'roulette-spin');
      await balancesAgree(page, sess, `roulette ${wheel}`);
      await page.screenshot({ path: `${SHOTS}/${vp}-${wheel}.png` });
      await noHorizontalScroll(page, wheel);
    }
    const h = await rpcAs(cfg, sess, 'casino_history', { p_game: 'roulette' });
    if (h.length !== 2 || h.some(r => Number(r.bet) !== 60)) throw new Error(`roulette history ${JSON.stringify(h.map(r => r.bet))}`);
    // the session line under the wheel says what the balance did
    const net = Number((await rpcAs(cfg, sess, 'casino_status')).balance) - b0;
    await page.waitForFunction(n => document.querySelector('[data-testid="roulette-history-stats"]').textContent.replace(/[+,]/g, '').includes(`Net ${n}Best`), net, { timeout: 5000 });
  });

  await step(`[${vp}] craps: pass line, odds, place, take down, balance agrees`, async () => {
    await tid(page, 'tables-mode-craps').click();
    await setAmount(page, 'craps-chip', 30);
    let point = null;
    for (let i = 0; i < 12 && point == null; i++) {
      const st = await rpcAs(cfg, sess, 'casino_craps_state');
      if (!st.bets.some(b => b.k === 'pass')) await tid(page, 'craps-pass').click();
      await enabled(page, 'craps-roll');
      await tid(page, 'craps-roll').click();
      await page.waitForFunction(() => /=/.test(document.querySelector('[data-testid="craps-result"]').textContent), null, { timeout: 15000 });
      await enabled(page, 'craps-roll');
      point = (await rpcAs(cfg, sess, 'casino_craps_state')).point;
    }
    if (point == null) throw new Error('no point in 12 come-out rolls');
    await tid(page, 'craps-pass-odds').click();
    const pl = point === 6 || point === 8 ? 5 : point === 5 || point === 9 ? 6 : 4;
    await tid(page, `craps-place-${pl}`).click();
    await tid(page, 'craps-roll').click();
    await page.waitForTimeout(1500);
    await enabled(page, 'craps-roll');
    const st = await rpcAs(cfg, sess, 'casino_craps_state');
    const place = st.bets.find(b => b.k === 'place');
    if (place) {
      await page.locator(`[data-down="place"][data-num="${place.n}"]`).click();
      await page.waitForTimeout(800);
      const st2 = await rpcAs(cfg, sess, 'casino_craps_state');
      if (st2.bets.some(b => b.k === 'place')) throw new Error('place bet did not come down');
    }
    await balancesAgree(page, sess, 'craps');
    await page.screenshot({ path: `${SHOTS}/${vp}-craps.png` });
    await noHorizontalScroll(page, 'craps');
  });

  await step(`[${vp}] video poker: all three games, coins, double up`, async () => {
    await tid(page, 'casino-tab-poker').click();
    await tid(page, 'poker-mode-vp').click();
    for (const g of ['job', 'deuces', 'ddb']) {
      await tid(page, `vp-game-${g}`).click();
      await setAmount(page, 'vp-bet', 50);
      await tid(page, 'vp-deal').click();
      await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
      await dismissJackpot(page);
      const st = await rpcAs(cfg, sess, 'casino_vpx_state');
      if (st.game !== g || Number(st.coins) !== 5 || Number(st.coin) !== 10) throw new Error(`vpx state ${st.game} ${st.coins}x${st.coin}`);
      await tid(page, 'vp-card-0').click();
      await tid(page, 'vp-draw').click();
      await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
      await balancesAgree(page, sess, `vp ${g}`);
    }
    // double up: play until a win, then double once
    await tid(page, 'vp-double-toggle').click();
    let doubled = false;
    for (let i = 0; i < 25 && !doubled; i++) {
      await setAmount(page, 'vp-bet', 5);
      await tid(page, 'vp-coins-1').click();
      await tid(page, 'vp-deal').click();
      await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
      await dismissJackpot(page);
      for (const k of [0, 1, 2, 3, 4]) await tid(page, `vp-card-${k}`).click();   // hold the dealt hand
      await tid(page, 'vp-draw').click();
      await page.waitForFunction(() => {
        const d = document.querySelector('[data-testid="vp-deal"]'); const c = document.querySelector('[data-testid="vp-collect"]');
        return (d && !d.hidden) || (c && c.offsetParent);
      }, null, { timeout: 15000 });
      if (await tid(page, 'vp-collect').isVisible()) {
        await enabled(page, 'vp-double');
        await tid(page, 'vp-double').click();
        await tid(page, 'vp-double-msg').filter({ hasText: 'pick a card' }).waitFor({ timeout: 10000 });
        await page.screenshot({ path: `${SHOTS}/${vp}-vp-double.png` });
        await tid(page, 'vp-card-2').click();
        await page.waitForTimeout(1200);
        if (await tid(page, 'vp-collect').isVisible()) await tid(page, 'vp-collect').click();
        await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
        doubled = true;
      }
    }
    if (!doubled) log('   (no winning hand in 25 deals; double up not exercised on this run)');
    await tid(page, 'vp-double-toggle').click();
    await balancesAgree(page, sess, 'vp double');
    const open = await rpcAs(cfg, sess, 'casino_vpx_state');
    if (open.status === 'open') throw new Error('a video poker round was left open');
    await noHorizontalScroll(page, 'video poker');
    await page.screenshot({ path: `${SHOTS}/${vp}-vp.png` });
  });

  await step(`[${vp}] blackjack solo with side bets, insurance answered, shoe shown`, async () => {
    await tid(page, 'casino-tab-blackjack').click();
    await tid(page, 'bj-solo').click();
    for (let hand = 0; hand < 3; hand++) {
      await enabled(page, 'bj-deal');
      await setAmount(page, 'bj-bet', 50);
      await tid(page, 'bj-pp').fill('10');
      await tid(page, 'bj-t3').fill('10');
      await tid(page, 'bj-deal').click();
      await tid(page, 'bj-shoe').waitFor({ state: 'visible', timeout: 15000 });
      for (let k = 0; k < 30; k++) {
        const done = await page.evaluate(() => {
          const c = id => { const b = document.querySelector(`[data-testid="${id}"]`); if (b && !b.disabled && b.offsetParent) { b.click(); return true; } return false; };
          if (c('bj-no-insurance')) return false;
          if (c('bj-stand')) return false;
          const d = document.querySelector('[data-testid="bj-deal"]');
          return !!d && !d.disabled;
        });
        if (done) break;
        await page.waitForTimeout(400);
      }
      const sr = (await tid(page, 'bj-side-result').textContent()).trim();
      if (!/Perfect Pairs/.test(sr) || !/21\+3/.test(sr)) throw new Error(`side bet line: "${sr}"`);
    }
    await balancesAgree(page, sess, 'blackjack');
    const h = await rpcAs(cfg, sess, 'casino_history', { p_game: 'blackjack' });
    if (h.length !== 3 || h.some(r => Number(r.bet) !== 70)) throw new Error(`bj history ${JSON.stringify(h.map(r => r.bet))}`);
    await page.screenshot({ path: `${SHOTS}/${vp}-blackjack.png` });
    await noHorizontalScroll(page, 'blackjack');
    await tid(page, 'bj-leave').click();
  });

  await step(`[${vp}] no page errors`, async () => {
    if (page._errors.length) throw new Error(page._errors.slice(0, 5).join('\n'));
  });
  await ctx.close();
  return s;
}

const browser = await launch();
try {
  await run(browser, 'iphone', 61);
  await run(browser, 'desktop', 62);
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg).catch(e => String(e)));
}
log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
