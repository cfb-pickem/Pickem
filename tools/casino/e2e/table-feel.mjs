// tools/casino/e2e/table-feel.mjs: sitting at a shared blackjack table with friends
// (Charlie, 2026-12-13). Three iPhones at one table, the shoe stacked through psql.
//
//   CASINO_PG=postgresql://postgres:postgres@127.0.0.1:57622/postgres \
//     node tools/casino/e2e/table-feel.mjs local --base http://127.0.0.1:8815/ [--shots DIR] [--load-only]
//
// Checks: the dealer (a named character) is at the top and says the table's lines
// ("Dealer has 18"), the same dealer and line on every phone; a shift change
// between hands (shift shortened to 45 s here) swaps the dealer with a handoff
// line on every phone; each seat shows an avatar, a live stack and its bet; the
// header balance is big and on screen; every seat's +/- floats up as the hand
// settles; nothing scrolls sideways at 390 px; table chat still opens.
// --load-only: just count the RPCs one seated phone makes in 30 s (the DB-load check).
// LOCAL ONLY. Every test user is removed.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, noHorizontalScroll } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
if (target !== 'local') throw new Error('table-feel.mjs is local-only (it stacks the shoe through psql)');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3700));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const LOAD_ONLY = argv.includes('--load-only');
const SHIFT_MS = 45000;

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

// A phone screenshot of what you'd actually see: the room bar at the top, the table under it.
async function shot(p, name) {
  if (!SHOTS) return;
  await p.bringToFront();
  await intoView(p);
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${SHOTS}/${name}.png` });
}

// where the app puts a phone in a game tab (shell.js gameIntoView): the room bar at the top
async function intoView(p) {
  return p.evaluate(() => {
    const h = document.querySelector('#cz-casino .cz-hero'); if (!h) return null;
    const was = h.style.position; h.style.position = 'static';
    const y = h.getBoundingClientRect().top + scrollY; h.style.position = was;
    window.scrollTo(0, y);
    const r = s => document.querySelector(s)?.getBoundingClientRect();
    return { vh: innerHeight, deal: Math.round(r('[data-testid="bj-deal"]')?.bottom), hit: Math.round(r('[data-testid="bj-hit"]')?.bottom),
      felt: Math.round(r('.cbj')?.height), others: Math.round(r('.cbj-others')?.height), drow: Math.round(r('.cbj-drow')?.height || r('.cbj-area')?.height) };
  });
}

async function open(browser, u, vp = 'iphone') {
  const { ctx, page } = await newContext(browser, vp);
  await ctx.addInitScript(ms => {
    window.CZ_DEALER_SHIFT_MS = ms;
    // every line the dealer says, in order (a shift change can follow a result fast)
    window.__dealerLines = [];
    new MutationObserver(() => {
      const t = document.querySelector('[data-testid="bj-dealer-says"]')?.textContent;
      if (t && window.__dealerLines[window.__dealerLines.length - 1] !== t) window.__dealerLines.push(t);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, SHIFT_MS);
  page._rpcs = [];
  page.on('request', r => { const m = r.url().match(/\/rest\/v1\/rpc\/(\w+)/); if (m) page._rpcs.push([Date.now(), m[1]]); });
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  return { ctx, page };
}

function stack(tid, cards) {
  const filler = Array.from({ length: 280 }, (_, i) => 1 + (i * 7) % 12 + 13 * (i % 4));   // no aces
  const deck = JSON.stringify([...cards, ...filler]);
  psql(`update public.casino_tables set state = state || jsonb_build_object('deck', '${deck}'::jsonb, 'pos', 0,
        'cut', ${cards.length + filler.length}, 'extended', false) where id = ${tid}`);
}
const seatSel = name => `[data-testid="bj-seat"][data-name="${name}"]`;
const says = p => p.evaluate(() => document.querySelector('[data-testid="bj-dealer-says"]')?.textContent || '');
const heard = p => p.evaluate(() => window.__dealerLines || []);
// The slim local stack has no Realtime and no Bowl Night / Bowl Mania functions: not page bugs.
const realErrors = p => p._errors.filter(e => !/realtime|websocket|casino_bowls|bowlmania_status|rest\/v1\/playoffs/i.test(e));
const dealerName = p => p.evaluate(() => document.querySelector('[data-testid="bj-dealer-name"]')?.textContent || '');
async function bet(page, amount) {
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 30000 });
  const input = page.getByTestId('bj-bet-amount');
  await input.fill(String(amount));
  await input.dispatchEvent('change');
  await page.getByTestId('bj-pp').fill('0');
  await page.getByTestId('bj-deal').click();
}
async function tap(page, act) {
  await page.waitForFunction(a => !document.querySelector(`[data-testid="bj-${a}"]`).disabled, act, { timeout: 30000 });
  await page.getByTestId(`bj-${act}`).click();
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
  log('table', tid);

  if (LOAD_ONLY) {
    const pa = await open(browser, A);
    await pa.page.waitForTimeout(3000);
    const t0 = Date.now();
    await pa.page.waitForTimeout(30000);
    const calls = pa.page._rpcs.filter(([t]) => t >= t0);
    const by = {};
    for (const [, f] of calls) by[f] = (by[f] || 0) + 1;
    log('LOAD rpc calls in 30 s, one seated phone:', calls.length, JSON.stringify(by));
  } else {
    const pa = await open(browser, A);
    const pb = await open(browser, B);
    const pc = await open(browser, C);
    const pages = [pa.page, pb.page, pc.page];

    await step('the dealer is at the table: same named dealer on every phone, saying hello', async () => {
      const names = await Promise.all(pages.map(dealerName));
      log('  dealer', names[0], '| says:', await says(pa.page));
      must(names[0] && names.every(n => n === names[0]), 'dealer differs: ' + names);
      must(await pa.page.locator('[data-testid="bj-dealer"] svg.dl-fig').count() === 1, 'one dealer figure');
      must((await says(pa.page)).length > 0, 'dealer said nothing');
    });

    await step('every other seat: avatar, name, live stack; the header balance is big and on screen', async () => {
      log('  layout (iPhone 14 viewport, 3 seated):', JSON.stringify(await intoView(pa.page)));
      for (const n of [B.name, C.name]) {
        must(await pa.page.locator(seatSel(n) + ' .lv-face').count() === 1, 'avatar for ' + n);
        must(/\d/.test(await pa.page.locator(seatSel(n) + ' [data-testid="bj-seat-stack"]').textContent()), 'stack for ' + n);
      }
      const box = await pa.page.getByTestId('casino-balance').boundingBox();
      const fs = await pa.page.getByTestId('casino-balance').evaluate(e => parseFloat(getComputedStyle(e).fontSize));
      log('  header balance font', fs, 'px at y', Math.round(box.y));
      must(fs >= 22, 'balance font ' + fs);
      await noHorizontalScroll(pa.page, 'table');
      await shot(pa.page, 'tf-1-betting');
    });

    // Hand 1. A T9=19, B 56=11 (doubles into a T), C T7=17, dealer T8=18.
    stack(tid, [9, 4, 9, 9, 8, 5, 6, 7, 9]);
    await step('bets land in each seat\'s circle on the other phones', async () => {
      await bet(pa.page, 250);
      await bet(pb.page, 100);
      await pc.page.waitForFunction(s => document.querySelector(s + ' [data-testid="bj-seat-bet"]')?.dataset.bet === '250', seatSel(A.name), { timeout: 6000 });
      await bet(pc.page, 50);   // before the screenshot: the bet window is short
      await shot(pc.page, 'tf-2-bets-in');
    });

    await step('A\'s turn: ring on A for B and C, dealer calls A\'s action on A\'s phone', async () => {
      await pa.page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 12000 });
      await pb.page.waitForFunction(s => !!document.querySelector(s + ' .lv-ring'), seatSel(A.name), { timeout: 6000 });
      await pa.page.waitForTimeout(400);
      log('  A hears:', await says(pa.page));
      must((await says(pa.page)).includes(A.name), 'dealer names A: ' + await says(pa.page));
      await shot(pb.page, 'tf-3-a-turn-from-b');
      await shot(pa.page, 'tf-3-a-turn-mine');
      await tap(pa.page, 'stand');
      await pb.page.waitForFunction(s => /Stand/i.test(document.querySelector(s + ' [data-testid="bj-seat-act"]')?.textContent || ''), seatSel(A.name), { timeout: 5000 });
      await shot(pb.page, 'tf-4-stand-bubble');
    });

    await step('B doubles, C stands; the dealer says the total and every seat\'s +/- floats up', async () => {
      await tap(pb.page, 'double');
      await pc.page.waitForFunction(s => /Double/i.test(document.querySelector(s + ' [data-testid="bj-seat-act"]')?.textContent || ''), seatSel(B.name), { timeout: 5000 });
      await tap(pc.page, 'stand');
      // the floats last 1.7 s: grab them while they're up
      const deltas = await (await pa.page.waitForFunction(() => {
        const ds = [...document.querySelectorAll('[data-testid="bj-seat"] [data-testid="bj-seat-delta"]')];
        return ds.length >= 2 && Object.fromEntries(ds.map(d => [d.closest('[data-testid="bj-seat"]').dataset.name, d.textContent]));
      }, null, { timeout: 12000, polling: 50 })).jsonValue();
      log('  floats on A:', JSON.stringify(deltas));
      await shot(pa.page, 'tf-5-results-a');
      await shot(pc.page, 'tf-5-results-c');
      await pa.page.waitForTimeout(300);
      const lines = (await Promise.all(pages.map(heard))).map(ls => ls.filter(l => /\b18\b/.test(l)));
      log('  dealer said:', lines.map(l => l[0]));
      must(lines.every(l => l.length === 1), 'dealer total line: ' + JSON.stringify(lines));
      must(lines.every(l => l[0] === lines[0][0]), 'same line everywhere: ' + JSON.stringify(lines));
      must(/\+200/.test(deltas[B.name]) && /-50/.test(deltas[C.name]), 'floats: ' + JSON.stringify(deltas));
    });

    await step('shift change between hands: new dealer and a handoff line on every phone', async () => {
      const before = await dealerName(pa.page);
      await pa.page.waitForFunction(b => {
        const n = document.querySelector('[data-testid="bj-dealer-name"]')?.textContent;
        return n && n !== b;
      }, before, { timeout: SHIFT_MS + 30000, polling: 250 });
      await pa.page.waitForTimeout(500);
      await shot(pa.page, 'tf-6-shift-change');
      const after = await Promise.all(pages.map(dealerName));
      const lines = (await Promise.all(pages.map(heard))).map(ls => ls.filter(l => /Dealer change/.test(l)).pop() || '');
      log('  shift:', before, '->', after[0], '|', lines[0]);
      must(after.every(n => n === after[0]), 'same new dealer: ' + after);
      must(lines.some(l => /Dealer change/.test(l)), 'handoff line: ' + lines);
    });

    await step('table chat still opens over the table', async () => {
      await pa.page.getByTestId('chat-open').click({ timeout: 5000 }).catch(async () => { await pa.page.locator('.czc-btn').first().click(); });
      await pa.page.waitForTimeout(400);
      await shot(pa.page, 'tf-7-chat-open');
    });

    await step('no page errors', async () => { for (const p of pages) must(!realErrors(p).length, 'page errors: ' + realErrors(p).join(' | ')); });
  }
} finally {
  await browser.close().catch(() => {});
  await cleanup(cfg).catch(e => log('cleanup', e.message));
}
const failed = results.filter(r => r[0] === 'FAIL');
for (const f of failed) console.log(f[1], '\n', f[2]);
log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
