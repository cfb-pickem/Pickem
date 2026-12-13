// tools/casino/e2e/chat.mjs: table chat, two iPhones at one shared blackjack table.
//
//   node tools/casino/e2e/chat.mjs prod --base http://127.0.0.1:8793/ [--shots DIR]
//   (serve the checkout: python3 -m http.server 8793 --bind 127.0.0.1)
//
// A and B get a private shared table through the join flow (A sits solo, B asks,
// A lets B in), so no real player's table is touched. Checks: the chat button
// covers none of the cards or bet controls and adds no scrolling; A's message pops
// over A's seat on B's phone and in B's drawer, carried by a Realtime 'chat' poke
// (counted on B's websocket) well inside the 4 s poll; B's unread badge; B's one-tap
// quick line closes the drawer and reaches A; the server's 2-second limit shows in
// the drawer; a stranger can't read the table's chat; and the game still deals
// with the drawer open (it doesn't cover the controls) and after a tap outside.
// Every test user and table is removed.
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, noHorizontalScroll } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', target === 'local' ? 3800 : 9700));
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

function countChatPokes(page) {
  page._chatPokes = 0;
  page.on('websocket', ws => ws.on('framereceived', f => {
    const t = typeof f.payload === 'string' ? f.payload : Buffer.from(f.payload).toString('latin1');
    if (t.includes('chat') && t.includes('casino-bj-')) page._chatPokes++;
  }));
}

async function open(browser, u) {
  const { ctx, page } = await newContext(browser, 'iphone');
  countChatPokes(page);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 20000 });
  await page.getByTestId('chat-open').waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}

// Is every control/card fully visible and on top (nothing of ours over it)?
// cards=false: the open drawer (top of the screen) only has to leave the controls free
const covered = (page, cards = true) => page.evaluate(cards => {
  const sels = ['[data-testid="bj-deal"]', '[data-testid="bj-bet-amount"]', '[data-testid="bj-hit"]', '[data-testid="bj-stand"]',
                '[data-testid="bj-double"]', '[data-testid="bj-split"]', '[data-testid="bj-surrender"]', '[data-testid="bj-pp"]', '.cbet-chip',
                ...(cards ? ['.cbj-dcards', '.cbj-hands', '[data-testid="bj-me"]', '[data-testid="bj-seat"]'] : [])];
  const chat = [...document.querySelectorAll('.czc-btn, .czc-panel:not([hidden])')].map(e => e.getBoundingClientRect());
  const bad = [];
  for (const s of sels) {
    for (const el of document.querySelectorAll(s)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      for (const c of chat) {
        const ix = Math.min(r.right, c.right) - Math.max(r.left, c.left), iy = Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top);
        if (ix > 1 && iy > 1) bad.push(s);
      }
    }
  }
  return [...new Set(bad)];
}, cards);
const scrollH = page => page.evaluate(() => document.scrollingElement.scrollHeight);

async function main() {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), C = await makeUser(cfg, 3);
  const sa = await session(cfg, A), sb = await session(cfg, B), sc = await session(cfg, C);
  for (const s of [sa, sb, sc]) await rpcAs(cfg, s, 'casino_enter');
  // A private shared table: A sits solo, B asks to join, A lets B in.
  await rpcAs(cfg, sa, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' });
  const row = (await rpcAs(cfg, sb, 'casino_here', { p_game: 'lobby' })).playing.find(p => p.name === A.name);
  await rpcAs(cfg, sb, 'casino_join_request', { p_presence: row.id });
  const inc = (await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' })).incoming;
  await rpcAs(cfg, sa, 'casino_join_answer', { p_id: inc[0].id, p_accept: true });
  const ta = await rpcAs(cfg, sa, 'casino_bj_state'), tb = await rpcAs(cfg, sb, 'casino_bj_state');
  must(ta.table_id === tb.table_id && ta.solo === false, 'A and B at one shared table');
  const table = ta.table_id;
  log('table', table);

  const browser = await launch();
  try {
    const a = await open(browser, A), b = await open(browser, B);
    // let the seat rows paint
    await b.page.waitForFunction(n => !!document.querySelector(`[data-testid="bj-seat"][data-name="${n}"]`), A.name, { timeout: 15000 });
    await a.page.waitForFunction(n => !!document.querySelector(`[data-testid="bj-seat"][data-name="${n}"]`), B.name, { timeout: 15000 });
    await shot(a.page, '1-a-table');

    await step('chat button covers no cards or bet controls (iPhone portrait), no sideways scroll', async () => {
      for (const p of [a.page, b.page]) {
        const bad = await covered(p);
        must(!bad.length, `chat button overlaps ${bad.join(', ')}`);
        await noHorizontalScroll(p, 'table with chat');
      }
    });

    let sentAt = 0;
    await step("A's message pops over A's seat on B's phone, by Realtime poke", async () => {
      const before = await scrollH(a.page);
      await a.page.getByTestId('chat-open').click();
      await a.page.getByTestId('chat-panel').waitFor({ state: 'visible' });
      must((await scrollH(a.page)) === before, 'opening the drawer added scrolling');
      await shot(a.page, '2-a-drawer');
      await a.page.getByTestId('chat-input').fill('Hello from A, this table is cursed');
      sentAt = Date.now();
      await a.page.getByTestId('chat-send').click();
      await b.page.waitForFunction(n => [...document.querySelectorAll('[data-testid="chat-bubble"]')]
        .some(x => x.dataset.name === n && /cursed/.test(x.textContent)), A.name, { timeout: 6000 });
      const ms = Date.now() - sentAt;
      log('bubble after', ms, 'ms; chat pokes on B', b.page._chatPokes);
      must(b.page._chatPokes >= 1, 'no chat poke reached B');
      must(ms < 3000, `took ${ms} ms (that is the poll, not Realtime)`);
      // the bubble sits over A's seat
      const d = await b.page.evaluate(n => {
        const bub = [...document.querySelectorAll('[data-testid="chat-bubble"]')].find(x => x.dataset.name === n).getBoundingClientRect();
        const seat = document.querySelector(`[data-testid="bj-seat"][data-name="${n}"]`).getBoundingClientRect();
        return { dx: Math.abs((bub.left + bub.right) / 2 - (seat.left + seat.right) / 2), gap: seat.top - bub.bottom };
      }, A.name);
      must(d.dx < 40 && d.gap > -10 && d.gap < 30, `bubble not over the seat ${JSON.stringify(d)}`);
      await shot(b.page, '3-b-bubble');
    });

    await step("B's unread badge, then the message in B's drawer", async () => {
      await b.page.waitForFunction(() => document.querySelector('[data-testid="chat-unread"]')?.textContent === '1', null, { timeout: 3000 });
      await b.page.getByTestId('chat-open').click();
      const text = await b.page.getByTestId('chat-log').textContent();
      must(text.includes(`${A.name}: Hello from A`), `B's log: ${text}`);
      must(await b.page.getByTestId('chat-unread').isHidden(), 'badge cleared on open');
    });

    await step('one-tap quick line from B reaches A and closes the drawer', async () => {
      await b.page.getByTestId('chat-quick').filter({ hasText: 'Nice hand' }).click();
      await b.page.getByTestId('chat-panel').waitFor({ state: 'hidden', timeout: 3000 });
      await a.page.waitForFunction(n => [...document.querySelectorAll('[data-testid="chat-msg"]')]
        .some(x => x.textContent === `${n}: Nice hand`), B.name, { timeout: 3000 });
      await a.page.waitForFunction(n => [...document.querySelectorAll('[data-testid="chat-bubble"]')]
        .some(x => x.dataset.name === n && x.textContent === 'Nice hand'), B.name, { timeout: 3000 });
      await shot(a.page, '4-a-quick');
    });

    await step('server rate limit shows in the drawer', async () => {
      await b.page.waitForTimeout(2100);                      // past B's 2 s from the quick line
      await b.page.getByTestId('chat-open').click();
      await b.page.getByTestId('chat-input').fill('first');
      await b.page.getByTestId('chat-send').click();
      await b.page.waitForFunction(() => document.querySelector('[data-testid="chat-input"]').value === '', null, { timeout: 3000 });
      await b.page.getByTestId('chat-input').fill('second too fast');
      await b.page.getByTestId('chat-send').click();
      await b.page.waitForFunction(() => /slow down/i.test(document.querySelector('[data-testid="chat-error"]')?.textContent || ''), null, { timeout: 3000 });
      must(await b.page.getByTestId('chat-input').inputValue() === 'second too fast', 'a refused line stays in the box');
      must(await b.page.getByTestId('chat-panel').isVisible(), 'the drawer stays open');
      await shot(b.page, '5-b-slowdown');
    });

    await step("a stranger can't read or write this table's chat", async () => {
      let e1 = '', e2 = '';
      try { await rpcAs(cfg, sc, 'casino_chat', { p_table: table }); } catch (x) { e1 = String(x); }
      try { await rpcAs(cfg, sc, 'casino_chat_send', { p_table: table, p_body: 'hi' }); } catch (x) { e2 = String(x); }
      must(/not at that table/.test(e1) && /not at that table/.test(e2), `${e1} | ${e2}`);
      const rows = await fetch(`${cfg.api}/rest/v1/casino_table_chat?select=id,body&table_id=eq.${table}`,
        { headers: { apikey: cfg.anon, Authorization: `Bearer ${sc.access_token}` } }).then(r => r.json());
      must(Array.isArray(rows) && rows.length === 0, `stranger's REST read: ${JSON.stringify(rows)}`);
      const mine = await fetch(`${cfg.api}/rest/v1/casino_table_chat?select=id,body&table_id=eq.${table}`,
        { headers: { apikey: cfg.anon, Authorization: `Bearer ${sa.access_token}` } }).then(r => r.json());
      must(Array.isArray(mine) && mine.length === 3 && mine.some(m => /cursed/.test(m.body)), `A's REST read: ${JSON.stringify(mine)}`);
    });

    await step('play goes on: the drawer covers no controls, B bets with it open, a tap outside closes it', async () => {
      must(await b.page.getByTestId('chat-panel').isVisible(), 'drawer still open');
      const bad = await covered(b.page, false);
      must(!bad.length, `open drawer overlaps ${bad.join(', ')}`);
      await b.page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 30000 });
      await b.page.getByTestId('bj-bet-amount').fill('100');
      await b.page.getByTestId('bj-bet-amount').dispatchEvent('change');
      await b.page.getByTestId('bj-pp').fill('0');
      await b.page.getByTestId('bj-deal').click();          // Playwright refuses to click a covered button
      await b.page.getByTestId('chat-panel').waitFor({ state: 'hidden', timeout: 3000 });
      await a.page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 30000 });
      await a.page.getByTestId('bj-bet-amount').fill('100');
      await a.page.getByTestId('bj-bet-amount').dispatchEvent('change');
      await a.page.getByTestId('bj-pp').fill('0');
      await a.page.getByTestId('bj-deal').click();
      // the hand is dealt for both
      for (const p of [a.page, b.page]) {
        await p.waitForFunction(() => document.querySelectorAll('.cbj-hands .cbj-card, .cbj-hands [class*="card"]').length > 0, null, { timeout: 30000 });
      }
      await shot(a.page, '6-a-dealt');
      for (const p of [a.page, b.page]) {
        const bad2 = await covered(p);
        must(!bad2.length, `mid-hand the chat overlaps ${bad2.join(', ')}`);
      }
    });

    await step('no page errors', async () => {
      for (const p of [a.page, b.page]) must(!p._errors.length, p._errors.join(' | '));
    });
    await a.ctx.close(); await b.ctx.close();
  } finally {
    await browser.close();
  }
}

let fatal = null;
try { await main(); } catch (e) { fatal = e; log('FATAL', String(e?.stack || e)); }
try { log('cleanup', await cleanup(cfg)); } catch (e) { log('CLEANUP FAILED', String(e)); fatal = fatal || e; }
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log(f[1], '\n', f[2]);
log(`${results.length - fails.length}/${results.length} passed`);
process.exit(fatal || fails.length ? 1 : 0);
