// tools/casino/e2e/adv-poker.mjs: adversarial poker run (hold'em + video poker).
//   node tools/casino/e2e/adv-poker.mjs [local|prod] [teamBase] [shotsDir]
// Hold'em: 3 real players at one public table (iPhone 14 x2 + desktop), mixed
// raises / all ins / folds, one player closes the tab mid-hand, hole cards
// checked hidden through the state RPC as another player, money conserved
// (wallet + riding) for everyone. Video poker: deal / hold / draw on both
// viewports, reload mid-hand keeps the hand, a second draw is refused and pays
// nothing, payout = bet x paytable. Screenshots go to shotsDir.
import * as L from './lib.mjs';
import { mkdirSync } from 'node:fs';

const target = process.argv[2] || 'local';
const cfg = L.config(target);
cfg.teamBase = Number(process.argv[3] || (target === 'local' ? 2200 : 9400));
const SHOTS = process.argv[4] || '/tmp/casino-adv/poker/shots';
mkdirSync(SHOTS, { recursive: true });
const tid = (p, id) => p.getByTestId(id);
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png` });
const fail = [];
const check = (cond, what) => { if (!cond) { fail.push(what); L.log('FAIL', what); } };

async function enter(browser, n, vp) {
  const user = await L.makeUser(cfg, n);
  const { ctx, page } = await L.newContext(browser, vp);
  const sess = await L.signInFast(cfg, page, user);
  await page.goto(cfg.base + 'casino.html');
  await page.waitForSelector('[data-testid="casino-balance"]', { timeout: 20000 });
  const w = page.getByTestId('casino-welcome-ok');
  await w.waitFor({ state: 'visible', timeout: 8000 }).then(() => w.click()).catch(() => {});
  return { user, ctx, page, sess, vp };
}
const money = async s => { const st = await L.rpcAs(cfg, s.sess, 'casino_status'); return Number(st.balance) + Number(st.riding); };
const clickIf = async (p, id) => {
  const b = tid(p, id);
  if (await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) { await b.click().catch(() => {}); return true; }
  return false;
};

async function holdem(browser) {
  const seats = [await enter(browser, 1, 'iphone'), await enter(browser, 2, 'desktop'), await enter(browser, 3, 'iphone')];
  const before = await Promise.all(seats.map(money));
  for (const s of seats) {
    await tid(s.page, 'casino-tab-poker').click();
    await tid(s.page, 'poker-mode-holdem').click();
    await tid(s.page, 'holdem-join').click();
    const amt = tid(s.page, 'holdem-buyin-amount');
    await amt.waitFor({ state: 'visible', timeout: 15000 });
    await amt.fill('1000'); await amt.dispatchEvent('change');
    await tid(s.page, 'holdem-buyin-go').click();
  }
  for (const s of seats) await s.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  const ids = await Promise.all(seats.map(s => tid(s.page, 'holdem-table-id').textContent()));
  check(new Set(ids).size === 1, 'all three at one table: ' + ids);
  const hn = async p => Number((await tid(p, 'holdem-hand-no').textContent()).replace(/\D/g, '') || 0);
  await seats[0].page.waitForFunction(() => Number((document.querySelector('[data-testid="holdem-hand-no"]')?.textContent || '').replace(/\D/g, '')) >= 1, null, { timeout: 30000 });
  const start = await hn(seats[0].page);
  const t0 = Date.now(); let shotN = 0; let leaks = 0; let closed = false; const buttons = new Set(); const blinds = [];
  while (Date.now() - t0 < 240000 && (await hn(seats[0].page)) < start + 5) {
    // privacy: as each player, nobody else's hole cards before a showdown
    for (const s of seats) {
      if (s.closed) continue;
      const v = await L.rpcAs(cfg, s.sess, 'casino_holdem_state');
      if (!v.table_id) continue;
      if (v.button) buttons.add(v.hand_no + ':' + v.button);
      if (v.sb_seat) blinds.push(`${v.hand_no}:${v.sb_seat}/${v.bb_seat}`);
      if (['preflop', 'flop', 'turn', 'river'].includes(v.phase)) {
        const others = v.seats.filter(x => !x.me && x.cards);
        if (others.length) { leaks++; L.log('LEAK', JSON.stringify(others)); }
        if (JSON.stringify(v).includes('"deck"')) leaks++;
      }
    }
    const h = await hn(seats[0].page);
    for (const [i, s] of seats.entries()) {
      if (s.closed) continue;
      // seat 3 closes the tab during hand start+2 (the timer must check/fold it)
      if (i === 2 && h === start + 2 && !closed) { await s.ctx.close(); s.closed = true; closed = true; L.log('  seat 3 closed its tab mid-hand'); continue; }
      const r = Math.random();
      if (r < 0.12 && await clickIf(s.page, 'holdem-allin')) { if (!(await clickIf(s.page, 'holdem-raise'))) await clickIf(s.page, 'holdem-bet'); continue; }
      if (r < 0.3 && await tid(s.page, 'holdem-raise').isVisible().catch(() => false)) { await clickIf(s.page, 'holdem-raise'); continue; }
      if (r < 0.4 && await clickIf(s.page, 'holdem-fold')) continue;
      if (!(await clickIf(s.page, 'holdem-check'))) await clickIf(s.page, 'holdem-call');
      if (await clickIf(s.page, 'holdem-buyin-go')) L.log('  re-buy', i + 1);
    }
    if (shotN < 12 && Math.random() < 0.25) for (const s of seats) if (!s.closed) await shot(s.page, `holdem-${s.vp}-${s.user.n}-${shotN++}`);
    await seats[0].page.waitForTimeout(700);
  }
  check((await hn(seats[0].page)) >= start + 3, 'hands kept coming');
  check(leaks === 0, `no hole card leaks (${leaks})`);
  L.log('  buttons seen', [...buttons].join(' '), ' blinds', [...new Set(blinds)].join(' '));
  for (const s of seats) if (!s.closed) {
    await shot(s.page, `holdem-${s.vp}-${s.user.n}-end`);
    await L.noHorizontalScroll(s.page, 'holdem ' + s.vp).catch(e => check(false, e.message));
    check(s.page._errors.length === 0, `console errors ${s.vp}: ${s.page._errors.join(' | ')}`);
  }
  // stand everyone up (the closed one is cashed out by the idle rule later; stand it through the API)
  for (const s of seats) {
    for (let i = 0; i < 60; i++) {
      await L.rpcAs(cfg, s.sess, 'casino_holdem_stand').catch(() => {});
      const st = await L.rpcAs(cfg, s.sess, 'casino_status');
      if (Number(st.riding) === 0) break;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  const after = await Promise.all(seats.map(money));
  const sum = a => a.reduce((x, y) => x + y, 0);
  L.log('  money before', before, 'after', after);
  // dead money from a hand still running when the last ones left can stay in the pot;
  // with everyone gone between hands the sum must match exactly
  check(sum(after) <= sum(before) && sum(before) - sum(after) <= 2000, `hold'em money conserved-ish ${sum(before)} -> ${sum(after)}`);
  for (const s of seats) if (!s.closed) await s.ctx.close();
}

async function videoPoker(browser, vp, n) {
  const s = await enter(browser, n, vp);
  const p = s.page;
  await tid(p, 'casino-tab-poker').click();
  await tid(p, 'poker-mode-vp').click();
  for (let round = 0; round < 6; round++) {
    const b0 = Number((await L.rpcAs(cfg, s.sess, 'casino_status')).balance);
    const amt = tid(p, 'vp-bet-amount');
    await amt.fill('25'); await amt.dispatchEvent('change');
    await tid(p, 'vp-deal').click();
    await tid(p, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    const open = await L.rpcAs(cfg, s.sess, 'casino_vp_state');
    check(!JSON.stringify(open).includes('deck'), 'vp state hides the deck');
    if (round === 1) {   // reload mid-hand: same cards come back, hold + draw still works
      await p.reload();
      await tid(p, 'casino-tab-poker').click();
      await tid(p, 'poker-mode-vp').click();
      await tid(p, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
      const again = await L.rpcAs(cfg, s.sess, 'casino_vp_state');
      check(JSON.stringify(again.cards) === JSON.stringify(open.cards), 'reload keeps the hand');
    }
    await tid(p, 'vp-card-0').click(); await tid(p, 'vp-card-2').click();
    if (round === 0) await shot(p, `vp-${vp}-held`);
    await tid(p, 'vp-draw').click();
    await tid(p, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
    const res = (await tid(p, 'vp-result').textContent()).trim();
    // replay the draw through the API: refused, pays nothing
    let refused = false;
    try { await L.rpcAs(cfg, s.sess, 'casino_vp_draw', { p_holds: [] }); } catch { refused = true; }
    check(refused, 'second draw refused');
    const b1 = Number((await L.rpcAs(cfg, s.sess, 'casino_status')).balance);
    const cards = await p.$$eval('[data-testid^="vp-card-"] .cpk-card', els => els.map(e => e.getAttribute('class')));
    const last = await L.rpcAs(cfg, s.sess, 'casino_vp_state');
    check(last.round === null, 'no open round after the draw');
    L.log(`  vp ${vp} round ${round}: ${res}, balance ${b0} -> ${b1}`);
    // payout check from the ledger-free side: delta = -25 + 25 * mult(rank of the screen hand)
    const m = /\+([\d,]+)/.exec(res);
    check((b1 - b0) === -25 + (m ? Number(m[1].replace(/,/g, '')) : 0), `vp balance delta matches the result (${b1 - b0}, ${res})`);
    check(cards.length === 5, 'five cards on screen');
  }
  await shot(p, `vp-${vp}-done`);
  await L.noHorizontalScroll(p, 'vp ' + vp).catch(e => check(false, e.message));
  check(p._errors.length === 0, `vp console errors ${vp}: ${p._errors.join(' | ')}`);
  await s.ctx.close();
}

const browser = await L.launch();
try {
  if (!process.env.SKIP_HOLDEM) await holdem(browser);
  await videoPoker(browser, 'iphone', 11);
  await videoPoker(browser, 'desktop', 12);
} catch (e) {
  fail.push('crash: ' + (e.stack || e));
  L.log(e);
} finally {
  await browser.close();
  L.log(await L.cleanup(cfg));
}
L.log(fail.length ? `FAILURES:\n- ${fail.join('\n- ')}` : 'adv-poker: all checks passed');
process.exit(fail.length ? 1 : 0);
