// tools/casino/e2e/notice.mjs: the one notification line (js/casino/notice.js,
// Charlie 2026-12-13: the pop-ups ate the iPhone screen, then the banner floated over the
// reels and the bet row). At 390x844, 430x932 and 375x667, on every game (solo and shared
// tables, the table chat open), in Vegas and in Evil Picky's: three notices at once are ONE
// line ("+2 more"), at most 36 px tall, inside the sticky room bar (so over no reel, card,
// bet control or chat), and never over a control. The Diamond bonus is routine: no line,
// at most one balance tick per 2 minutes, and a session total in the stats line. Plus the real flows on a
// phone: the daily chest is a banner with Open, a Players Club auto-reload is
// "♠ Players Club +$1,000". And the behaviour: auto-dismiss, tap for details (timer
// waits), x, swipe away, the queue, reduced motion, the desktop pill. LOCAL ONLY.
//
//   node tools/casino/e2e/notice.mjs [--base URL] [--team-base 4300] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, session, rpcAs, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4300));
const SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const rec = (ok, what, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', what, detail]); log(ok ? 'PASS' : 'FAIL', what, detail); };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/[^a-z0-9-]+/gi, '-')}.png` }); };

const GAMES = [
  { name: 'blackjack solo', open: ['blackjack'], sit: 'bj-solo' },
  { name: 'slots', open: ['slots', 'classic'] },
  { name: 'video slots', open: ['slots', 'video'] },
  { name: 'video poker', open: ['poker', 'vp'] },
  { name: 'roulette', open: ['tables', 'roulette'] },
  { name: 'craps', open: ['tables', 'craps'] },
  { name: 'racing', open: ['racing'], sit: 'race-solo' },
];
const SHARED = [
  { name: 'blackjack table + chat', open: ['blackjack'], sit: 'bj-join', leave: 'bj-leave', chat: true },
  { name: "hold'em table + chat", open: ['poker', 'holdem'], sit: 'holdem-join', chat: true },
];

// three at once, like a win that paid a Diamond bonus right as the club reloaded and an offer came in
async function burst(page) {
  await page.evaluate(async () => {
    const { notify } = await import('./js/casino/notice.js');
    const { clubNotice } = await import('./js/casino/vegas.js');
    notify({ icon: '🏈', text: 'Rose Bowl bonus', amount: 2500, detail: 'A touchdown in the Rose Bowl.' });
    notify(clubNotice('players', 1000));
    notify({ icon: '🎁', text: 'Bounce-back: 20,000 on Picky', kind: 'offer', detail: 'Wager it in 10 minutes.', action: { label: 'Accept', run: () => {} } });
  });
  await sleep(450);
}

async function clear(page) {
  for (let i = 0; i < 6; i++) {
    const open = await page.evaluate(() => { const n = document.querySelector('.czn'); return !!n && !n.hidden; });
    if (!open) return;
    await page.evaluate(() => document.querySelector('.czn-x')?.click());
    await sleep(260);
  }
}

// the banner: one, thin, and on top of nothing the player taps
function measure(page) {
  return page.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    const all = [...document.querySelectorAll('.czn, .cz-toast, .czb-pop, .czo-pop, .czo-clock, .cz-modal[data-testid="casino-daily"]')].filter(vis);
    const n = document.querySelector('.czn');
    if (!n || n.hidden) return { shown: false, all: all.length };
    const r = n.querySelector('.czn-row').getBoundingClientRect();
    const sel = '.cz-panel:not([hidden]):not([data-panel="leaderboard"]) :is(button,a[href],input,select,textarea,[role="button"]), .czc-btn, .czc-panel';
    // the table chat opens over the room bar (it's drawn on top, and the notice waits under it)
    const onTop = e => n.classList.contains('in-head') && e.closest('.czc-panel');
    const hero = document.querySelector('#cz-casino .cz-hero').getBoundingClientRect();
    const inHead = n.classList.contains('in-head') && r.top >= hero.top - 1 && r.bottom <= hero.bottom + 1;
    // inside the bar it covers only the bar: a row scrolled under a sticky bar is hidden by that, not by the notice
    const hits = inHead ? [] : [...document.querySelectorAll(sel)].filter(e => !n.contains(e) && vis(e) && !onTop(e)).filter(e => {
      const c = e.getBoundingClientRect();
      return c.bottom > r.top + 1 && c.top < r.bottom - 1 && c.right > r.left + 1 && c.left < r.right - 1;
    }).map(e => e.dataset.testid || e.className || e.tagName);
    return { shown: true, all: all.length, h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, inHead,
      atTop: n.classList.contains('is-top'), more: n.querySelector('.czn-more').hidden ? '' : n.querySelector('.czn-more').textContent,
      text: n.querySelector('.czn-row').innerText.replace(/\s+/g, ' ').trim(), hits };
  });
}

async function checkHere(page, tag) {
  await burst(page);
  const m = await measure(page);
  await shot(page, `notice-${tag}`);
  rec(m.shown && m.all === 1, `[${tag}] three notices = one banner`, `shown=${m.shown} elements=${m.all}`);
  rec(m.h <= 36, `[${tag}] one thin line`, `${m.h}px tall`);
  rec(m.inHead, `[${tag}] sits in the room bar, over none of the game`, `${m.top}-${m.bottom}`);
  rec(m.more === '+2 more', `[${tag}] the rest wait as "+2 more"`, m.more || 'no chip');
  rec(!m.hits?.length, `[${tag}] covers no control`, m.hits?.length ? `over ${m.hits.join(', ')}` : `${m.top}-${m.bottom} of ${m.vh}${m.atTop ? ' (top)' : ''}`);
  if (await page.evaluate(() => !!document.querySelector('.czc-panel:not([hidden])'))) {
    await sleep(3500);
    const w = await measure(page);
    rec(w.shown && w.more === '+2 more', `[${tag}] under the open chat it waits`, w.more || 'gone');
  }
  await clear(page);
}

async function openGame(page, g) {
  await page.getByTestId(`casino-tab-${g.open[0]}`).click();
  if (g.open[1]) await page.locator(`[data-panel="${g.open[0]}"] [data-sub="${g.open[1]}"]`).click();
  await sleep(900);
  if (g.sit) {
    const b = page.getByTestId(g.sit);
    if (await b.isVisible().catch(() => false)) { await b.click(); await sleep(1800); }
  }
  if (g.chat) {
    const c = page.locator('[data-testid="chat-open"]:visible').first();
    if (await c.isVisible().catch(() => false)) { await c.click(); await sleep(500); }
  }
}

async function landing(page) {
  await page.goto(cfg.base + 'casino.html#leaderboard');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  for (let i = 0; i < 3; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
  await page.evaluate(() => document.querySelectorAll('.cv-modal').forEach(m => m.remove()));
  await sleep(600);
}

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  const S = await session(cfg, A);
  await rpcAs(cfg, S, 'casino_enter');
  psql(`update casino_wallets set balance = 20000 where user_id = '${A.id}'`);
  const B = await makeUser(cfg, 2);   // a second player so the shared tables have company
  const SB = await session(cfg, B);
  await rpcAs(cfg, SB, 'casino_enter');

  for (const [vw, vh] of [[390, 844], [430, 932], [375, 667]]) {
    const tag0 = `${vw}x${vh}`;
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick', 'cz-cine-evil']) localStorage.setItem(k, '1'); });
    const errs = [];
    page.on('pageerror', e => errs.push(String(e)));
    await signInFast(cfg, page, A);
    await landing(page);

    // the daily chest: a banner with Open on a phone, not the card (first context only: then it's claimed)
    if (vw === 390) {
      const chest = page.locator('.czn[data-testid="casino-daily"]');
      const ok = await chest.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
      rec(ok && !(await page.locator('.cz-modal[data-testid="casino-daily"]').count()), `[${tag0}] daily chest is a banner, not a pop-up`);
      if (ok) {
        await shot(page, `notice-${tag0}-chest`);
        const before = await page.evaluate(() => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '')));
        await page.getByTestId('casino-daily-open').click();
        await page.waitForFunction(() => /\+\$[0-9,]+/.test(document.querySelector('.czn-amt')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
        const m = await measure(page);
        await shot(page, `notice-${tag0}-chest-paid`);
        await sleep(1200);
        const after = await page.evaluate(() => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '')));
        rec(/Day \d+ streak \+\$[0-9,]+/.test(m.text || '') && after > before, `[${tag0}] Open claims it: the line shows what it paid`, `${m.text} | ${before} -> ${after}`);
        await clear(page);
      }
      // a real Players Club auto-reload: a member at 0 gets 1,000 and one line says so
      psql(`insert into casino_vip (user_id, status, club_at) values ('${A.id}', 'none', now())
            on conflict (user_id) do update set club_at = now()`);
      psql(`update casino_wallets set balance = 0 where user_id = '${A.id}'`);
      await landing(page);
      const club = await page.waitForFunction(() => /Players Club\s*\+\$1,000/.test(document.querySelector('.czn')?.innerText || ''), null, { timeout: 12000 })
        .then(() => true, () => false);
      await shot(page, `notice-${tag0}-club-reload`);
      const cm = await measure(page);
      rec(club && cm.h <= 36 && cm.inHead, `[${tag0}] Players Club reload = "♠ Players Club +$1,000", one line`, `${cm.text} ${cm.h}px`);
      await clear(page);
      psql(`update casino_vip set club_at = null where user_id = '${A.id}'`);
      psql(`update casino_wallets set balance = 20000 where user_id = '${A.id}'`);
      await landing(page);
    }

    for (const g of GAMES) { await openGame(page, g); await checkHere(page, `${tag0} ${g.name}`); }

    // shared tables: the other player sits first, then us, with the chat open
    for (const g of SHARED) {
      const game = g.name.startsWith('blackjack') ? 'blackjack' : 'holdem';
      await rpcAs(cfg, SB, 'casino_sit', { p_game: game }).catch(() => {});
      await page.getByTestId(`casino-tab-${g.open[0]}`).click();
      await sleep(600);
      const leave = page.getByTestId(game === 'blackjack' ? 'bj-leave' : 'holdem-leave');   // off the solo table first
      if (await leave.isVisible().catch(() => false)) { await leave.click(); await sleep(1500); }
      await openGame(page, g);
      await checkHere(page, `${tag0} ${g.name}`);
      await page.locator('[data-testid="chat-close"]:visible').first().click({ timeout: 2000 }).catch(() => {});
      await sleep(300);
    }

    // the Diamond bonus on every win: no line, one balance tick, the rest silent, a session total
    await page.getByTestId('casino-tab-slots').click();
    await page.locator('[data-panel="slots"] [data-sub="classic"]').click();
    await sleep(700);
    await page.evaluate(() => sessionStorage.removeItem('czn-routine'));
    const dia = await page.evaluate(async () => {
      const { notify } = await import('./js/casino/notice.js');
      const out = { ticks: 0, lines: 0 };
      for (let i = 0; i < 6; i++) {
        const h = notify({ icon: '💎', text: 'Diamond bonus', label: 'Diamond', amount: 50, key: 'diamond-bonus', routine: true });
        if (h.ticked) out.ticks++;
        const n = document.querySelector('.czn');
        if (n && !n.hidden) out.lines++;
        out.tick = out.tick || document.querySelector('[data-testid="casino-balance-tick"]')?.textContent;
      }
      out.stats = document.querySelector('[data-testid="slots-history-stats"]')?.innerText.replace(/\s+/g, ' ');
      return out;
    });
    await shot(page, `notice-${tag0}-diamond-tick`);
    rec(dia.lines === 0 && dia.ticks === 1 && /\+\$50/.test(dia.tick || ''), `[${tag0}] Diamond bonus x6: no line, one balance tick`, JSON.stringify(dia));
    rec(/Diamond \+300/i.test(dia.stats || ''), `[${tag0}] session stats add it up`, dia.stats);

    // the behaviour, once per size on the blackjack tab
    await page.getByTestId('casino-tab-blackjack').click();
    await sleep(500);
    await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ icon: '💎', text: 'Diamond bonus', amount: 1245 }); });
    await sleep(300);
    const up = await measure(page);
    await sleep(5200);
    const gone = await measure(page);
    rec(up.shown && /Diamond bonus \+\$1,245/.test(up.text) && !gone.shown, `[${tag0}] "💎 Diamond bonus +$1,245" then gone by itself`, up.text);

    await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ icon: '♠', text: 'Players Club', amount: 1000, detail: 'Players Club courtesy: $1,000 added. Welcome back.' }); });
    await sleep(300);
    await page.locator('.czn-main').click();
    await sleep(300);
    const det = await page.locator('.czn-detail').isVisible();
    await shot(page, `notice-${tag0}-details`);
    await sleep(6000);
    const still = await measure(page);
    rec(det && still.shown, `[${tag0}] tap shows the details and the timer waits`);
    await page.locator('.czn-x').click();
    await sleep(400);
    rec(!(await measure(page)).shown, `[${tag0}] x dismisses`);

    await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ icon: '🏈', text: 'Rose Bowl bonus', amount: 2500 }); });
    await sleep(350);
    const box = await page.locator('.czn-row').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) { await page.mouse.move(box.x + box.width / 2 + i * 25, box.y + box.height / 2); await sleep(16); }
    await page.mouse.up();
    await sleep(400);
    rec(!(await measure(page)).shown, `[${tag0}] swipe it away`);

    await burst(page);
    await page.locator('.czn-more').click();
    await sleep(400);
    const nx = await measure(page);
    rec(nx.shown && nx.more === '+1 more' && /Players Club/.test(nx.text), `[${tag0}] "+2 more" shows the next one`, `${nx.text} / ${nx.more}`);
    await clear(page);
    rec(!errs.length, `[${tag0}] no page errors`, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // Vegas and Evil Picky's, on the phone
  {
    psql(`update casino_wallets set balance = 150000 where user_id = '${A.id}'`);
    await rpcAs(cfg, S, 'casino_status');
    await rpcAs(cfg, S, 'casino_vip_accept').catch(e => log('vip_accept', e.message));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick', 'cz-cine-evil']) localStorage.setItem(k, '1'); });
    await signInFast(cfg, page, A);
    for (const room of ['vegas', 'evil']) {
      if (room === 'evil') {
        psql(`update casino_vip set status = 'evil', club_at = coalesce(club_at, now()), evil_club_at = now() where user_id = '${A.id}'`);
        psql(`update casino_wallets set room = 'evil' where user_id = '${A.id}'`);
      }
      await landing(page);
      await page.evaluate(() => document.querySelector('[data-testid="casino-cine-skip"]')?.click());
      await sleep(800);
      const body = await page.evaluate(() => document.body.className);
      log(room, 'body:', body);
      for (const g of [GAMES[0], GAMES[1], GAMES[4]]) { await openGame(page, g); await checkHere(page, `390x844 ${room} ${g.name}`); }
    }
    await ctx.close();
  }

  // reduced motion: no animation anywhere in the banner
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await signInFast(cfg, page, A);
    await landing(page);
    await clear(page);
    await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ icon: '💎', text: 'Diamond bonus', amount: 5000 }); });
    await sleep(100);
    const anims = await page.evaluate(() => { const n = document.querySelector('.czn'); return n.getAnimations({ subtree: true }).length + document.querySelectorAll('.czn-shine').length; });
    rec(anims === 0, '[reduced motion] no animation in the banner', `${anims} running`);
    await ctx.close();
  }

  // desktop: the same banner as a compact centered pill
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await signInFast(cfg, page, A);
    await landing(page);
    await clear(page);
    await openGame(page, GAMES[0]);
    await burst(page);
    const m = await measure(page);
    const w = await page.evaluate(() => Math.round(document.querySelector('.czn').getBoundingClientRect().width));
    await shot(page, 'notice-desktop-blackjack');
    rec(m.shown && m.h <= 36 && (m.inHead || w <= 482) && !m.hits.length, '[desktop] one line, in the room bar or a compact pill, off the controls', `${w}x${m.h} inHead=${m.inHead}`);
    // scrolled down (no room bar on screen): docked at the very bottom or top, still off the controls
    await clear(page);
    await page.evaluate(() => scrollTo(0, 600));
    await sleep(300);
    await burst(page);
    const m2 = await measure(page);
    await shot(page, 'notice-desktop-scrolled');
    rec(m2.shown && m2.h <= 36 && !m2.inHead && !m2.hits.length, '[desktop scrolled] docked strip, off the controls', `${m2.top}-${m2.bottom} of ${m2.vh}${m2.atTop ? ' (top)' : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (local)`);
process.exit(fails.length ? 1 : 0);
