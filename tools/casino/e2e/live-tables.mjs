// tools/casino/e2e/live-tables.mjs: a shared blackjack table that feels like a real
// one, three real browsers at one table (two iPhones, one desktop).
//
//   CASINO_LOCAL_WORKDIR=/tmp/casino-live-local CASINO_PG=postgresql://postgres:postgres@127.0.0.1:58722/postgres \
//     node tools/casino/e2e/live-tables.mjs local --base http://127.0.0.1:8791/ [--shots DIR]
//
// Checks: a bet shows up as chips in that seat's circle on the OTHER phones right
// away (a Realtime poke, counted on the websocket), "Place your bets" clock and
// who's locked in, seats acting in seat order with one highlighted seat, a clock
// ring and "Waiting for <name>..." for everyone else, buttons only on your turn,
// the move popping up over the seat ("Double 100"), an AFK player timed out by
// the server so the table moves on, every seat's win/loss after the hand, a page
// reload and a dropped connection mid-hand, a missed bet that sits a player out,
// and no sideways scroll / double-tap zoom on the phones.
// The shoe is stacked through psql so the cards are known. LOCAL ONLY. Every
// test user is removed.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, noHorizontalScroll } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
if (target !== 'local') throw new Error('live-tables.mjs is local-only (it stacks the shoe through psql)');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3600));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

// Count Realtime pokes each page receives on its websocket.
function countPokes(page) {
  page._pokes = 0;
  page.on('websocket', ws => ws.on('framereceived', f => {
    const t = typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1');
    if (t.includes('poke') && t.includes('casino-bj-')) page._pokes++;
  }));
}

async function open(browser, vp, u) {
  const { ctx, page } = await newContext(browser, vp);
  countPokes(page);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  return { ctx, page };
}

const seatSel = name => `[data-testid="bj-seat"][data-name="${name}"]`;
const seatBet = (page, name) => page.evaluate(s => Number(document.querySelector(s + ' [data-testid="bj-seat-bet"]')?.dataset.bet || -1), seatSel(name));
const seatText = (page, name) => page.evaluate(s => document.querySelector(s)?.textContent || '', seatSel(name));
const msgText = page => page.evaluate(() => document.querySelector('.cbj-msg')?.textContent || '');
const clockText = page => page.evaluate(() => document.querySelector('.cbj-clock')?.textContent || '');
const hitOn = page => page.evaluate(() => !document.querySelector('[data-testid="bj-hit"]').disabled);
const myTurnLit = page => page.evaluate(() => document.querySelector('[data-testid="bj-me"]').classList.contains('cbj-myturn'));
const lit = page => page.evaluate(() => [...document.querySelectorAll('[data-testid="bj-seat"][data-turn="1"]')].map(x => x.dataset.name));
const ringOn = (page, name) => page.evaluate(s => !!document.querySelector(s + ' .lv-ring'), seatSel(name));

async function bet(page, amount, pp = 0) {
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 30000 });
  const input = page.getByTestId('bj-bet-amount');
  await input.fill(String(amount));
  await input.dispatchEvent('change');
  if (pp) await page.getByTestId('bj-pp').fill(String(pp));
  else await page.getByTestId('bj-pp').fill('0');
  await page.getByTestId('bj-deal').click();
}
async function tap(page, act) {
  await page.waitForFunction(a => !document.querySelector(`[data-testid="bj-${a}"]`).disabled, act, { timeout: 30000 });
  await page.getByTestId(`bj-${act}`).click();
}
// Stack the next hand: the shoe carries on from pos 0 with these cards, then filler.
function stack(tid, cards) {
  const filler = Array.from({ length: 280 }, (_, i) => 1 + (i * 7) % 12 + 13 * (i % 4));   // no aces
  const deck = JSON.stringify([...cards, ...filler]);
  psql(`update public.casino_tables set state = state || jsonb_build_object('deck', '${deck}'::jsonb, 'pos', 0,
        'cut', ${cards.length + filler.length}, 'extended', false) where id = ${tid}`);
}

const browser = await launch();
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), C = await makeUser(cfg, 3);
  const S = {};
  for (const u of [A, B, C]) { S[u.n] = await session(cfg, u); await rpcAs(cfg, S[u.n], 'casino_enter'); }
  const tid = (await rpcAs(cfg, S[1], 'casino_sit', { p_game: 'blackjack', p_solo: false }))?.table_id;
  must(tid, 'A sat');
  psql(`update public.casino_tables set private = false where id = ${tid}`);
  await rpcAs(cfg, S[2], 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: tid });
  await rpcAs(cfg, S[3], 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: tid });
  const seats = psql(`select string_agg(user_id::text || '=' || seat, ',' order by seat) from public.casino_seats where table_id = ${tid} and left_at is null`);
  log('table', tid, 'seats', seats);
  const pa = await open(browser, 'iphone', A);
  const pb = await open(browser, 'iphone', B);
  const pc = await open(browser, 'desktop', C);
  const pages = [pa.page, pb.page, pc.page];

  // Hand 1. A T9=19, B 56=11 (doubles into a T), C T7=17, dealer T8=18.
  stack(tid, [9, 4, 9, 9, 8, 5, 6, 7, 9]);

  await step('betting: "Place your bets" on everyone, nobody locked in yet', async () => {
    for (const p of pages) {
      await p.waitForFunction(() => /Place your bets/.test(document.querySelector('.cbj-msg')?.textContent || ''), null, { timeout: 10000 });
      must(/Place your bets/.test(await clockText(p)), 'clock: ' + await clockText(p));
    }
    must(/Betting/.test(await seatText(pa.page, B.name)) && /Betting/.test(await seatText(pa.page, C.name)), 'A sees B, C still betting');
    must(await pa.page.getByTestId('bj-seat').count() === 2, 'A sees two other seats');
    must(/[\d,]+/.test(await pa.page.locator(seatSel(B.name) + ' [data-testid="bj-seat-stack"]').textContent()), 'stack shown');
  });

  await step('A bets 250: chips land in A\'s circle on B and C right away (Realtime)', async () => {
    const before = [pb.page._pokes, pc.page._pokes];
    const t0 = Date.now();
    await bet(pa.page, 250);
    await Promise.all([pb.page, pc.page].map(p => p.waitForFunction(s => {
      const b = document.querySelector(s + ' [data-testid="bj-seat-bet"]');
      return b && b.dataset.bet === '250' && document.querySelector(s + ' [data-testid="bj-seat-chips"]');
    }, seatSel(A.name), { timeout: 5000 })));
    const ms = Date.now() - t0;
    log('  A\'s bet showed on B and C in', ms, 'ms; pokes', pb.page._pokes - before[0], pc.page._pokes - before[1]);
    must(pb.page._pokes > before[0] && pc.page._pokes > before[1], 'no Realtime poke reached B / C');
    must(ms < 1500, `took ${ms} ms`);
    must(/Locked in/.test(await seatText(pb.page, A.name)), 'B sees A locked in');
    must(/Bets close \d+s/.test(await clockText(pb.page)), 'bet clock on B: ' + await clockText(pb.page));
    must(/1 of 3 locked in/.test(await msgText(pb.page)), 'B msg: ' + await msgText(pb.page));
    must(/Waiting for/.test(await msgText(pa.page)) && (await msgText(pa.page)).includes(B.name), 'A waits on B: ' + await msgText(pa.page));
    must(await ringOn(pa.page, B.name), 'betting clock ring on B for A');
    await shot(pb.page, 'live-1-bet-seen');
  });

  await step('B bets 100 + Perfect Pairs 10: A sees both stacks', async () => {
    await bet(pb.page, 100, 10);
    await pa.page.waitForFunction(s => document.querySelector(s + ' [data-testid="bj-seat-bet"]')?.dataset.bet === '100', seatSel(B.name), { timeout: 5000 });
    must(/PP 10/.test(await seatText(pa.page, B.name)), 'side bet chips: ' + await seatText(pa.page, B.name));
  });

  await step('C bets 50, the dealer deals; seat 1 (A) acts first, everyone else waits', async () => {
    await bet(pc.page, 50);
    await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 10000 });
    must(await myTurnLit(pa.page), 'A\'s plate lit');
    for (const p of [pb.page, pc.page]) {
      await p.waitForFunction(n => /Waiting for/.test(document.querySelector('.cbj-msg').textContent) && document.querySelector('.cbj-msg').textContent.includes(n), A.name, { timeout: 8000 });
      must(!(await hitOn(p)), 'buttons off while A acts');
      must(JSON.stringify(await lit(p)) === JSON.stringify([A.name]), 'only A lit: ' + JSON.stringify(await lit(p)));
      must(await ringOn(p, A.name), 'clock ring on A');
      must(/Waiting \d+s/.test(await clockText(p)), 'turn clock: ' + await clockText(p));
    }
    must((await seatText(pb.page, C.name)).includes('Waiting'), 'C waiting');
    let refused = '';
    try { await rpcAs(cfg, S[3], 'casino_bj_act', { p_action: 'hit' }); } catch (e) { refused = String(e); }
    must(/wait for your turn/.test(refused), 'server refuses C out of turn: ' + refused);
    await shot(pc.page, 'live-2-waiting-desktop');
    await shot(pb.page, 'live-2-waiting-phone');
  });

  await step('A stands: "Stand" pops over A on the other screens, B is up', async () => {
    await tap(pa.page, 'stand');
    await pc.page.waitForFunction(s => /Stand/i.test(document.querySelector(s + ' [data-testid="bj-seat-act"]')?.textContent || ''), seatSel(A.name), { timeout: 5000 });
    await pb.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 5000 });
    must(await myTurnLit(pb.page), 'B lit');
    await pa.page.waitForFunction(n => document.querySelector('.cbj-msg').textContent.includes(n), B.name, { timeout: 5000 });
    must(!(await hitOn(pa.page)) && !(await hitOn(pc.page)), 'A and C buttons off');
  });

  await step('B doubles: "Double 100" pops up and B\'s circle shows 200 on A and C', async () => {
    await tap(pb.page, 'double');
    for (const p of [pa.page, pc.page]) {
      await p.waitForFunction(s => /Double 100/i.test(document.querySelector(s + ' [data-testid="bj-seat-act"]')?.textContent || ''), seatSel(B.name), { timeout: 5000 });
      must(await seatBet(p, B.name) === 200, 'B circle 200: ' + await seatBet(p, B.name));
    }
    await shot(pa.page, 'live-3-double');
    await pc.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 5000 });
  });

  await step('C walks away: the server times C out after 20 s and the hand settles', async () => {
    const t0 = Date.now();
    await pa.page.waitForFunction(s => /Out of time/.test(document.querySelector(s)?.textContent || ''), seatSel(C.name), { timeout: 30000 });
    log('  C timed out after', Date.now() - t0, 'ms');
    await pa.page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim().length > 0, null, { timeout: 10000 });
  });

  await step('results: every seat\'s win/loss on every screen', async () => {
    const want = { [A.name]: '+250', [B.name]: '+190', [C.name]: '-50' };
    for (const p of pages) {
      for (const [n, w] of Object.entries(want)) {
        const meName = p === pa.page ? A.name : p === pb.page ? B.name : C.name;
        const sel = n === meName ? '[data-testid="bj-me"]' : seatSel(n);
        await p.waitForFunction(([s, w]) => (document.querySelector(s + ' [data-testid="bj-seat-bet"]')?.textContent || '').includes(w), [sel, w], { timeout: 5000 });
      }
    }
    must(/You win \+250/.test(await pa.page.getByTestId('bj-result').textContent()), 'A result');
    await shot(pc.page, 'live-4-results-desktop');
    await shot(pa.page, 'live-4-results-phone');
  });

  // Hand 2: A T7=17, B T8=18 (hits a 2), C 99=18, dealer 9,7 then a T: bust.
  await step('hand 2: B reloads mid-hand, C drops off the network; both pick up where they were', async () => {
    await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 15000 });
    stack(tid, [9, 9, 8, 8, 6, 7, 21, 6, 1, 9]);
    await bet(pa.page, 100); await bet(pb.page, 100); await bet(pc.page, 100);
    await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 10000 });
    await pb.page.reload();
    await pb.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
    await pb.page.waitForFunction(n => document.querySelector('.cbj-msg').textContent.includes(n), A.name, { timeout: 8000 });
    const total = (await pb.page.locator('.cbj-hands .cbj-total').first().textContent()).trim();
    must(total === '18', 'B\'s hand after reload: ' + total);
    await pc.ctx.setOffline(true);
    await pa.page.waitForTimeout(3000);
    await tap(pa.page, 'stand');
    await tap(pb.page, 'hit');
    await pa.page.waitForFunction(s => /Hit/.test(document.querySelector(s + ' [data-testid="bj-seat-act"]')?.textContent || ''), seatSel(B.name), { timeout: 5000 });
    await tap(pb.page, 'stand');
    await pc.ctx.setOffline(false);
    await tap(pc.page, 'stand');
    for (const p of pages) await p.waitForFunction(() => /win/i.test(document.querySelector('[data-testid="bj-result"]').textContent), null, { timeout: 10000 });
    must(/\+100/.test(await pb.page.getByTestId('bj-result').textContent()), 'B won after the reload');
  });

  await step('hand 3: C misses the bet; the dealer waits 12 s, then deals without C', async () => {
    await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 15000 });
    stack(tid, [9, 9, 8, 6, 7, 5, 5, 4]);
    await bet(pa.page, 50); await bet(pb.page, 50);
    must(/Betting/.test(await seatText(pa.page, C.name)), 'C still betting');
    const t0 = Date.now();
    await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 20000 });
    log('  dealt without C after', Date.now() - t0, 'ms');
    must(/Sitting out/.test(await seatText(pa.page, C.name)), 'C sits out: ' + await seatText(pa.page, C.name));
    await pc.page.waitForFunction(() => /Sitting this one out/.test(document.querySelector('.cbj-msg').textContent), null, { timeout: 4000 })
      .catch(async () => { throw new Error('C told: ' + await msgText(pc.page)); });
    await tap(pa.page, 'stand'); await tap(pb.page, 'stand');
    await pa.page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim().length > 0, null, { timeout: 10000 });
  });

  await step('phones: no sideways scroll, controls keep touch-action manipulation', async () => {
    for (const p of [pa.page, pb.page]) {
      await noHorizontalScroll(p, 'blackjack');
      const ta = await p.evaluate(() => [...document.querySelectorAll('.cbj-btn')].map(b => getComputedStyle(b).touchAction));
      must(ta.length && ta.every(t => t === 'manipulation'), 'touch-action: ' + ta.join(','));
    }
  });

  await step('server books: nothing riding, ledger matches wallets', async () => {
    for (const n of [1, 2, 3]) {
      const st = await rpcAs(cfg, S[n], 'casino_status');
      must(Number(st.riding) === 0, `user ${n} riding ${st.riding}`);
    }
    const bad = psql(`select count(*) from public.casino_wallets w where w.balance <> (select coalesce(sum(delta),0) from public.casino_ledger l where l.user_id = w.user_id)`);
    must(bad === '0', 'wallets off ledger: ' + bad);
  });

  // C's page was offline on purpose for a few seconds: its failed fetches are expected
  for (const p of pages) {
    const errs = p._errors.filter(e => !/ERR_INTERNET_DISCONNECTED/.test(e));
    if (errs.length) results.push(['FAIL', 'page errors', errs.join('\n')]);
  }
  for (const { ctx } of [pa, pb, pc]) await ctx.close();
} finally {
  await browser.close();
  try { log(await cleanup(cfg)); } catch (e) { results.push(['FAIL', 'cleanup', String(e)]); }
}
const failed = results.filter(r => r[0] === 'FAIL');
for (const f of failed) console.log('\n' + f.join('\n'));
console.log(`\nlive tables: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
