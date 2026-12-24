// tools/casino/e2e/adv-racing.mjs: adversarial Picky Downs run (local stack only).
//   node tools/casino/e2e/adv-racing.mjs [solo|multi|all]   (screens in $SHOTS, default /tmp/casino-adv/racing)
// Solo, iPhone 14 and desktop side by side: every bet type (win, place, show,
// exacta, exacta box, trifecta, trifecta box, quinella) over 5 minute-long races
// watched to the end; the quote's cost/pays vs the server; each ticket's payout
// vs the server's prices and order; the balance held at "after bets" until the
// finish; the shown finish order vs the server's; a brand new solo table still
// animates; a reload mid race resumes. Multi: 3 bettors, different bet types on
// one race, a take-back, one closes the tab and is still paid, a late bet is refused.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch, log } from './lib.mjs';
import { betPayout, normPicks, betCost, payoutRange } from '../../../js/casino/racingLogic.js';

const cfg = config('local', process.env.CASINO_BASE);   // CASINO_BASE / CASINO_TEAM_BASE: a second site copy and team ids (jobs testing at once)
if (process.env.CASINO_TEAM_BASE) cfg.teamBase = Number(process.env.CASINO_TEAM_BASE);
cfg.teamBase = Number(process.env.TEAM_BASE || 2500);
const SHOTS = process.env.SHOTS || '/tmp/casino-adv/racing';
mkdirSync(SHOTS, { recursive: true });
const DB = 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const sql = q => execFileSync('psql', [DB, '-tAc', q], { encoding: 'utf8' }).trim();
const what = process.argv[2] || 'all';
const fails = [];
const check = (cond, msg) => { if (!cond) { fails.push(msg); log('  FAIL', msg); } };
const tid = (page, id) => page.getByTestId(id);
const bal = async page => Number((await tid(page, 'casino-balance').textContent()).replace(/[^0-9]/g, ''));
const num = s => Number(String(s).replace(/[^0-9]/g, ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let nUser = 0;

async function enter(browser, vp) {
  const u = await makeUser(cfg, ++nUser);
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#racing');
  await tid(page, 'casino-welcome-ok').click({ timeout: 20000 });
  await tid(page, 'casino-tab-racing').click();
  return { u, ctx, page, sess: await session(cfg, u), vp };
}

const roundFor = (uid, table, race) => JSON.parse(sql(`select row_to_json(r) from (select bet, payout, state->'order' as "order", state->'bets' as bets
  from casino_rounds where user_id = '${uid}' and game = 'race' and (state->>'table_id')::bigint = ${table} and (state->>'race_no')::int = ${race} limit 1) r`) || 'null');
const walletOf = uid => Number(sql(`select balance from casino_wallets where user_id = '${uid}'`));
async function waitRound(uid, table, race, ms = 15000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(500)) { const r = roundFor(uid, table, race); if (r) return r; }
  return null;
}

async function setBet(page, n) {
  const i = tid(page, 'race-bet-amount');
  await i.fill(String(n)); await i.dispatchEvent('change');
}
// Build one bet in the UI, check the quote against the logic module, add it.
async function addBet(page, type, horses, unit, odds, tag) {
  await tid(page, `race-type-${type}`).click();
  for (const h of horses) await tid(page, `race-horse-${h}`).click();
  await setBet(page, unit);
  const hs = normPicks(type, horses), cost = betCost(type, hs, unit), r = payoutRange(type, hs, unit, odds);
  // the quote re-renders a tick after the amount changes
  await page.waitForFunction(c => (document.querySelector('[data-testid="race-quote"]').textContent.match(/costs ([\d,]+)/) || [])[1]?.replace(/,/g, '') === String(c), cost, { timeout: 3000 }).catch(() => {});
  const q = (await tid(page, 'race-quote').textContent()).replace(/\s+/g, ' ');
  const costShown = num(q.match(/costs ([\d,]+)/)?.[1] || '');
  const paysShown = (q.match(/Pays ([\d,]+)(?: to ([\d,]+))?/) || []).slice(1).map(x => x && num(x));
  check(costShown === cost, `${tag}: quote cost ${costShown} vs ${cost} (${q})`);
  check(paysShown[0] === r.min && (paysShown[1] || r.min) === r.max, `${tag}: quote pays ${paysShown} vs ${r.min}..${r.max}`);
  const n = await page.locator('[data-testid^="race-ticket-"]').count();
  await tid(page, 'race-add').click();
  await page.waitForFunction(k => document.querySelectorAll('[data-testid^="race-ticket-"]').length === k, n + 1, { timeout: 8000 })
    .catch(() => check(false, `${tag}: ticket ${type} never showed on the slip`));
  return cost;
}

async function state(p) { return rpcAs(cfg, p.sess, 'casino_race_state'); }

// Place the given bets, post, watch the minute-long race to the end, check everything.
async function raceWith(p, bets, tag, { reloadAt = 0, direct = false } = {}) {
  const { page, u } = p;
  const v0 = await state(p);
  const before = await bal(page);
  let total = 0;
  if (direct) {
    // the old one-tap flow: pick a horse, set the bet, hit Post time (adds the win bet and posts)
    const [[, [h], unit]] = bets;
    await tid(page, 'race-type-win').click(); await tid(page, `race-horse-${h}`).click(); await setBet(page, unit);
    total = unit;
  } else {
    for (const [type, horses, unit] of bets) total += await addBet(page, type, horses, unit, v0.odds, `${tag} ${type}`);
    check(await bal(page) === before - total, `${tag}: balance after bets ${await bal(page)} vs ${before - total}`);
  }
  await page.screenshot({ path: `${SHOTS}/${tag}-slip.png`, fullPage: true });
  const t0 = Date.now();
  await tid(page, 'race-go').click();
  await page.waitForFunction(() => /LIVE/.test(document.querySelector('.chr-status').textContent), null, { timeout: 15000 })
    .catch(() => check(false, `${tag}: race never went LIVE`));
  const v = await state(p);
  check(v.phase === 'racing' && v.race_no === v0.race_no, `${tag}: server not racing`);
  // the track is on screen when the gate opens (phones scroll to it)
  await sleep(1500);
  const box = await page.locator('.chr-canvas').boundingBox();
  const vh = page.viewportSize().height;
  check(box && box.y > -box.height / 2 && box.y < vh - box.height / 2, `${tag}: track not on screen at the break (${box && box.y})`);
  check(await bal(page) === before - total, `${tag}: balance at post time ${await bal(page)} vs ${before - total}`);
  const l1 = await tid(page, 'race-leaderboard').textContent();
  await sleep(14000);
  await page.screenshot({ path: `${SHOTS}/${tag}-mid.png` });
  const l2 = await tid(page, 'race-leaderboard').textContent();
  const comm = await page.locator('.chr-comm').textContent();
  check(l1 !== l2 || /quarter|lead|move|front/i.test(comm), `${tag}: running order and calls frozen (stalled?)`);
  check(await bal(page) === before - total, `${tag}: balance moved mid race`);
  if (reloadAt) {
    await page.reload();
    const resumed = await page.waitForFunction(() => /LIVE/.test(document.querySelector('[data-testid="race-status"]')?.textContent || ''), null, { timeout: 10000 }).then(() => true).catch(() => false);
    check(resumed, `${tag}: reload mid race did not resume the animation`);
    await page.screenshot({ path: `${SHOTS}/${tag}-reloaded.png` });
  }
  await page.waitForFunction(r => document.querySelector('.chr-wrap')?.dataset.finalRace === String(r), v.race_no, { timeout: 75000 })
    .catch(() => check(false, `${tag}: no finish within 75s`));
  const secs = (Date.now() - t0) / 1000;
  check(secs > 50 && secs < 70, `${tag}: race took ${secs.toFixed(1)}s`);
  await sleep(300);
  await page.screenshot({ path: `${SHOTS}/${tag}-end.png` });
  const shown = await page.evaluate(() => ({
    order: document.querySelector('.chr-wrap').dataset.finalOrder,
    result: document.querySelector('[data-testid="race-result"]').textContent.trim(),
    tix: document.querySelector('[data-testid="race-tickets"]').innerText,
    resultHidden: document.querySelector('.chr-result').hidden,
    status: document.querySelector('.chr-status').textContent,
    podium: [...document.querySelectorAll('.chr-pod .chr-num')].map(x => x.textContent.trim()).join(','),
  }));
  const r = await waitRound(u.id, v.table_id, v.race_no);
  check(!!r, `${tag}: no settled round`);
  if (!r) return;
  check(shown.order === r.order.join(','), `${tag}: shown order ${shown.order} vs server ${r.order}`);
  check(shown.podium === r.order.slice(0, 3).join(','), `${tag}: podium ${shown.podium} vs ${r.order}`);
  check(!shown.resultHidden && shown.result, `${tag}: no result card`);
  check(!/LIVE/.test(shown.status), `${tag}: still LIVE after the finish`);
  check(r.bet === total, `${tag}: server stake ${r.bet} vs ${total}`);
  let want = 0;
  r.bets.forEach((b, i) => {
    const mine = betPayout(b, r.order, v0.odds);
    want += mine;
    check(b.payout === mine, `${tag}: ticket ${b.type} ${b.horses} paid ${b.payout}, prices say ${mine}`);
  });
  check(r.payout === want, `${tag}: total ${r.payout} vs ${want}`);
  check(r.payout > 0 ? /You cash/.test(shown.result) : /finished|missed/.test(shown.result), `${tag}: result text "${shown.result}" payout ${r.payout}`);
  await sleep(2500);
  const after = await bal(page);
  check(after === walletOf(u.id) && after === before - total + r.payout, `${tag}: balance ${after} vs wallet ${walletOf(u.id)} vs ${before} - ${total} + ${r.payout}`);
  log(`  ${tag}: ${bets.map(b => b[0]).join('+')} cost ${total} -> ${r.payout} [${r.order}] ${secs.toFixed(0)}s`);
}

async function solo(browser, vp) {
  const p = await enter(browser, vp);
  const { page } = p;
  await tid(page, 'race-solo').click();
  await tid(page, 'race-horse-1').waitFor({ state: 'visible', timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/${vp}-card.png`, fullPage: true });
  await noHorizontalScroll(page, `${vp} race card`).catch(e => check(false, e.message));
  const small = await page.evaluate(() => [...document.querySelectorAll('.chr-wrap button, .chr-wrap input')]
    .filter(b => b.offsetParent).map(b => { const r = b.getBoundingClientRect(); return { t: b.dataset.testid || b.className, h: Math.round(r.height), w: Math.round(r.width) }; })
    .filter(x => x.h < 44 || x.w < 44));
  check(!small.length, `${vp}: small tap targets ${JSON.stringify(small)}`);
  // Post time with nothing on the slip does nothing; a solo bet never posts by itself
  check(await tid(page, 'race-go').isDisabled(), `${vp}: post time enabled with no bets`);
  const races = [
    [['win', [1], 7], ['place', [2], 33]],
    [['show', [3], 25], ['quinella', [1, 2], 11]],
    [['exacta', [2, 1], 10], ['exacta_box', [1, 3, 4], 5]],
    [['trifecta', [1, 2, 3], 3], ['trifecta_box', [1, 2, 3, 4], 2]],
    [['win', [6], 101], ['show', [1], 9], ['trifecta_box', [4, 5, 6], 1]],
  ];
  for (const [i, bets] of races.entries()) await raceWith(p, bets, `${vp}-solo${i + 1}`);
  await noHorizontalScroll(page, `${vp} after races`).catch(e => check(false, e.message));
  // leave, then a brand new solo table (its race numbers restart): must still animate; reload mid race
  await tid(page, 'race-leave').click();
  await tid(page, 'race-solo').waitFor({ state: 'visible', timeout: 10000 });
  await tid(page, 'race-solo').click();
  await tid(page, 'race-horse-1').waitFor({ state: 'visible', timeout: 15000 });
  await raceWith(p, [['win', [2], 13]], `${vp}-newtable`, { reloadAt: 1, direct: true });
  check(!page._errors.length, `${vp}: console errors ${page._errors.join(' | ')}`);
  await p.ctx.close();
}

async function multi(browser) {
  const ps = [];
  for (const vp of ['iphone', 'desktop', 'iphone']) ps.push(await enter(browser, vp));
  for (const p of ps) await tid(p.page, 'race-join').click();
  for (const p of ps) await p.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="race-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  const tids = await Promise.all(ps.map(p => tid(p.page, 'race-table-id').textContent()));
  check(new Set(tids).size === 1, 'multi: different tables ' + tids);
  for (const p of ps) await p.page.waitForFunction(() => document.querySelector('[data-testid="race-horse-1"]'), null, { timeout: 15000 });
  const [A, B, C] = ps;
  const v0 = await state(A);
  const aBefore = walletOf(A.u.id);
  // A: a win bet, takes it back, then an exacta box; ready; closes the tab
  await addBet(A.page, 'win', [1], 15, v0.odds, 'multi A');
  await tid(A.page, 'race-cancel-0').click();
  await A.page.waitForFunction(() => !document.querySelector('[data-testid="race-ticket-0"]'), null, { timeout: 8000 });
  check(walletOf(A.u.id) === aBefore, 'multi: take-back not refunded');
  await addBet(A.page, 'exacta_box', [1, 2, 3], 7, v0.odds, 'multi A');
  // the 30 s post clock is running: B and C bet side by side (the table posts when it runs out anyway)
  const bBefore = await bal(B.page), cBefore = await bal(C.page);
  await Promise.all([
    (async () => { await addBet(B.page, 'trifecta', [3, 2, 1], 4, v0.odds, 'multi B'); await addBet(B.page, 'show', [5], 30, v0.odds, 'multi B'); })(),
    (async () => { await addBet(C.page, 'quinella', [4, 6], 20, v0.odds, 'multi C'); await addBet(C.page, 'place', [1], 50, v0.odds, 'multi C'); })(),
  ]);
  await B.page.waitForFunction(n => document.querySelector('[data-testid="race-horse-2"]').textContent.includes(n), A.u.name, { timeout: 5000 })
    .catch(() => check(false, 'multi: B never saw A\'s bet on the board'));
  await B.page.screenshot({ path: `${SHOTS}/multi-B-betting.png`, fullPage: true });
  await tid(A.page, 'race-go').click();
  await A.page.waitForFunction(() => /You.re ready/.test(document.querySelector(".chr-note").textContent), null, { timeout: 8000 });
  check(walletOf(A.u.id) === aBefore - 42, `multi: A wallet ${walletOf(A.u.id)} vs ${aBefore - 42}`);
  await A.ctx.close();
  await tid(B.page, 'race-go').click();
  await tid(C.page, 'race-go').click();
  for (const p of [B, C]) await p.page.waitForFunction(() => /LIVE/.test(document.querySelector('.chr-status').textContent), null, { timeout: 40000 })
    .catch(() => check(false, 'multi: race never went LIVE'));
  let late = '';
  try { await rpcAs(cfg, C.sess, 'casino_race_add_bet', { p_type: 'win', p_horses: [2], p_unit: 10 }); } catch (e) { late = String(e); }
  check(/betting is closed/.test(late), 'multi: late bet not refused: ' + late);
  const v = await state(B);
  await sleep(20000);
  check(await bal(B.page) === bBefore - 34 && await bal(C.page) === cBefore - 70, 'multi: mid-race balances moved');
  await B.page.screenshot({ path: `${SHOTS}/multi-B-mid.png` });
  await C.page.screenshot({ path: `${SHOTS}/multi-C-mid.png` });
  for (const p of [B, C]) await p.page.waitForFunction(r => document.querySelector('.chr-wrap').dataset.finalRace === String(r), v.race_no, { timeout: 60000 });
  await sleep(500);
  await B.page.screenshot({ path: `${SHOTS}/multi-B-end.png`, fullPage: true });
  await C.page.screenshot({ path: `${SHOTS}/multi-C-end.png`, fullPage: true });
  const orders = await Promise.all([B, C].map(p => p.page.evaluate(() => document.querySelector('.chr-wrap').dataset.finalOrder)));
  const rA = await waitRound(A.u.id, v.table_id, v.race_no), rB = await waitRound(B.u.id, v.table_id, v.race_no), rC = await waitRound(C.u.id, v.table_id, v.race_no);
  check(rA && rB && rC, 'multi: a bettor has no settled round (A closed the tab)');
  if (rA && rB && rC) {
    check(orders.every(o => o === rB.order.join(',')), `multi: orders ${orders} vs ${rB.order}`);
    for (const [who, r] of [['A', rA], ['B', rB], ['C', rC]]) {
      const want = r.bets.reduce((s, b) => s + betPayout(b, r.order, v0.odds), 0);
      check(r.payout === want, `multi: ${who} paid ${r.payout} vs ${want}`);
    }
    check(walletOf(A.u.id) === aBefore - 42 + rA.payout + Number(rA.bonus || 0), `multi: A wallet ${walletOf(A.u.id)}`);
    await sleep(2500);
    check(await bal(B.page) === walletOf(B.u.id) && await bal(C.page) === walletOf(C.u.id), 'multi: shown balances vs wallets');
    log(`  multi: order ${rB.order} payouts A ${rA.payout}/42 B ${rB.payout}/34 C ${rC.payout}/70`);
  }
  for (const p of [B, C]) check(!p.page._errors.length, `multi: console errors ${p.page._errors.join(' | ')}`);
  for (const p of [B, C]) await p.ctx.close();
}

const browser = await launch();
try {
  const jobs = [];
  if (what === 'solo' || what === 'all') jobs.push(solo(browser, 'iphone'), solo(browser, 'desktop'));
  if (what === 'multi' || what === 'all') jobs.push(multi(browser));
  const res = await Promise.allSettled(jobs);
  for (const r of res) if (r.status === 'rejected') { fails.push('crash: ' + (r.reason.stack || r.reason)); console.error(r.reason); }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
console.log(fails.length ? `FAIL adv-racing (${fails.length})\n` + fails.join('\n') : 'PASS adv-racing');
process.exit(fails.length ? 1 : 0);
