// tools/casino/e2e/live-holdem.mjs: a shared Hold'em table, three real browsers.
//
//   CASINO_LOCAL_WORKDIR=/tmp/casino-live-local node tools/casino/e2e/live-holdem.mjs local --base http://127.0.0.1:8791/ [--shots DIR]
//
// Checks: one acting seat with "Waiting for <name>..." on the others and the
// buttons only on the actor's screen; a raise pops up over that seat ("Raise to
// 60") and shows as chips in front of it on the other screens right away (a
// Realtime poke, counted on the websocket); the server refuses an out-of-turn
// move; an AFK player is checked/folded by the clock and the hand moves on; a
// reload mid-hand comes back to the same seat; the pot slides to the winner.
// Every test user is removed.
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, noHorizontalScroll } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3800));
const SHOTS = arg('--shots');
const shot = async (p, name) => {
  if (!SHOTS) return;
  await p.evaluate(() => document.querySelector('[data-r="top"]')?.scrollIntoView());
  await p.screenshot({ path: `${SHOTS}/${name}.png` });
};

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

function countPokes(page) {
  page._pokes = 0;
  page.on('websocket', ws => ws.on('framereceived', f => {
    const t = typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1');
    if (t.includes('poke') && t.includes('casino-holdem-')) page._pokes++;
  }));
}
async function open(browser, vp, u) {
  const { ctx, page } = await newContext(browser, vp);
  countPokes(page);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#poker/holdem');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.getByTestId('holdem-table-id').waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}
const seatSel = name => `[data-testid="holdem-seat"][data-name="${name}"]`;

const browser = await launch();
try {
  const U = [await makeUser(cfg, 1), await makeUser(cfg, 2), await makeUser(cfg, 3)];
  const S = [];
  for (const u of U) { const s = await session(cfg, u); S.push(s); await rpcAs(cfg, s, 'casino_enter'); }
  const tid = (await rpcAs(cfg, S[0], 'casino_sit', { p_game: 'holdem', p_solo: false }))?.table_id;
  for (const s of S.slice(1)) await rpcAs(cfg, s, 'casino_sit', { p_game: 'holdem', p_solo: false, p_table: tid });
  for (const s of S) await rpcAs(cfg, s, 'casino_holdem_buyin', { p_amount: 2000 });
  log('hold\'em table', tid);
  const P = [];
  for (const [i, u] of U.entries()) P.push(await open(browser, i < 2 ? 'iphone' : 'desktop', u));
  const pageOf = name => P[U.findIndex(u => u.name === name)].page;
  const sessOf = name => S[U.findIndex(u => u.name === name)];
  const state = async () => rpcAs(cfg, S[0], 'casino_holdem_state');
  const actor = async () => {
    for (let i = 0; i < 60; i++) {
      const v = await state();
      if (['preflop', 'flop', 'turn', 'river'].includes(v.phase) && v.to_act) return { v, name: v.seats.find(z => z.seat === v.to_act).name };
      await new Promise(r => setTimeout(r, 500));
    }
    throw new Error('no hand started');
  };

  let first;
  await step('a hand starts: one seat acts, the others see "Waiting for <name>..." and no buttons', async () => {
    first = await actor();
    const ap = pageOf(first.name);
    await ap.getByTestId('holdem-fold').waitFor({ state: 'visible', timeout: 10000 });
    for (const u of U.filter(u => u.name !== first.name)) {
      const p = pageOf(u.name);
      await p.waitForFunction(n => {
        const t = document.querySelector('[data-r="bar"]')?.textContent || '';
        return /Waiting for/.test(t) && t.includes(n);
      }, first.name, { timeout: 8000 }).catch(async e => {
        throw new Error(e.message + ' bar: ' + await p.evaluate(() => [...document.querySelectorAll('.che-msg,[data-r="bar"]')].map(x => x.textContent.trim()).join(' | ')));
      });
      must(await p.getByTestId('holdem-fold').count() === 0, 'no buttons off-turn');
      must(await p.evaluate(s => !!document.querySelector(s + '.turn .che-ring'), seatSel(first.name)), 'ring on the actor');
    }
    let refused = '';
    const other = U.find(u => u.name !== first.name);
    try { await rpcAs(cfg, sessOf(other.name), 'casino_holdem_act', { p_action: 'call', p_amount: null }); } catch (e) { refused = String(e); }
    must(/turn/i.test(refused), 'out-of-turn move refused: ' + refused);
    await shot(pageOf(other.name), 'holdem-1-waiting');
  });

  await step('the actor raises: "Raise to ..." pops up and the chips land on the other screens (Realtime)', async () => {
    const ap = pageOf(first.name);
    const others = U.filter(u => u.name !== first.name).map(u => pageOf(u.name));
    const before = others.map(p => p._pokes);
    const t0 = Date.now();
    await ap.getByTestId('holdem-raise').click();
    await Promise.all(others.map(p => p.waitForFunction(s => /Raise to|All in|Bet/.test(document.querySelector(s + ' [data-testid="holdem-seat-act"]')?.textContent || ''),
      seatSel(first.name), { timeout: 5000 })));
    const ms = Date.now() - t0;
    const v = await state();
    const seat = v.seats.find(z => z.name === first.name);
    for (const p of others) {
      await p.waitForFunction(([s, b]) => document.querySelector(`[data-testid="holdem-seat-bet"][data-seat="${s}"]`)?.dataset.bet === String(b),
        [seat.seat, seat.bet], { timeout: 3000 });
    }
    log('  raise showed on the others in', ms, 'ms; pokes', others.map((p, i) => p._pokes - before[i]).join(','));
    must(others.every((p, i) => p._pokes > before[i]), 'Realtime poke reached the others');
    must(ms < 1500, `took ${ms} ms`);
    await shot(others[0], 'holdem-2-raise-seen');
  });

  let afk;
  await step('next player reloads mid-hand and calls; the one after walks away and the clock folds/checks them', async () => {
    const nxt = await actor();
    const p = pageOf(nxt.name);
    await p.reload();
    await p.getByTestId('holdem-table-id').waitFor({ state: 'visible', timeout: 15000 });
    await p.getByTestId('holdem-call').waitFor({ state: 'visible', timeout: 10000 });
    await p.getByTestId('holdem-call').click();
    const third = await actor();
    afk = third.name;
    const watch = pageOf(U.find(u => u.name !== afk).name);
    const t0 = Date.now();
    await watch.waitForFunction(s => /\(time\)/.test(document.querySelector(s + ' .che-act')?.textContent || ''), seatSel(afk), { timeout: 40000 });
    log('  clock acted for', afk, 'after', Date.now() - t0, 'ms');
  });

  await step('play it out: the pot slides to the winner on every screen', async () => {
    for (let i = 0; i < 40; i++) {
      const v = await state();
      if (!['preflop', 'flop', 'turn', 'river'].includes(v.phase)) break;
      const n = v.seats.find(z => z.seat === v.to_act)?.name;
      if (!n || n === afk) { await new Promise(r => setTimeout(r, 1000)); continue; }
      const p = pageOf(n);
      const b = p.getByTestId('holdem-check').or(p.getByTestId('holdem-call'));
      await b.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
      await b.first().click().catch(() => {});
      await p.waitForTimeout(400);
    }
    for (const { page } of P) {
      await page.waitForFunction(() => document.querySelector('[data-testid="holdem-seat-won"]'), null, { timeout: 30000 });
    }
    await shot(P[0].page, 'holdem-3-won');
  });

  await step('phones: no sideways scroll, buttons keep touch-action manipulation', async () => {
    for (const { page } of P.slice(0, 2)) {
      await noHorizontalScroll(page, 'holdem');
      const ta = await page.evaluate(() => [...document.querySelectorAll('.che-btn')].map(b => getComputedStyle(b).touchAction));
      must(ta.every(t => t === 'manipulation'), 'touch-action: ' + ta.join(','));
    }
  });

  for (const { page } of P) if (page._errors.length) results.push(['FAIL', 'page errors', page._errors.join('\n')]);
  for (const s of S) { try { await rpcAs(cfg, s, 'casino_holdem_stand'); } catch (_) { /* mid-hand: leaves after */ } }
  for (const { ctx } of P) await ctx.close();
} finally {
  await browser.close();
  try { log(await cleanup(cfg)); } catch (e) { results.push(['FAIL', 'cleanup', String(e)]); }
}
const failed = results.filter(r => r[0] === 'FAIL');
for (const f of failed) console.log('\n' + f.join('\n'));
console.log(`\nlive hold'em: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
