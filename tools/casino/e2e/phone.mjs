// tools/casino/e2e/phone.mjs: the casino page around the games, on a phone (2026-12-23).
//   head    the room bar: the chest tag stays in its row, the room name is readable, in every room
//   fold    Deal / Spin on screen at 375x629 (iPhone X, 11 Pro, mini with Safari's bars) and 390x664
//   cards   pop-ups cover the site bar, the page behind stays put, the reload box clears the keyboard
//   santa   the Christmas card hangs under the lobby's tabs and never on a game tab
//   load    no boot file comes down twice
//   polls   a seated table asks for the bowls about twice a minute, not on every poll
// LOCAL ONLY.   node tools/casino/e2e/phone.mjs [--base URL] [--engine webkit] [--part head,fold] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { config, makeUser, cleanup, session, rpcAs, signInFast, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4300));
const PARTS = arg('--part', 'head,fold,cards,santa,load,polls').split(','), SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const rec = (ok, what, detail = '') => { ok ? pass++ : fail++; log(ok ? 'PASS' : 'FAIL', what, typeof detail === 'string' ? detail : JSON.stringify(detail)); };

const browser = await (arg('--engine') === 'webkit' ? webkit : chromium).launch({ headless: true });
let n = 0;
async function player(balance) {
  const u = await makeUser(cfg, ++n);
  u.s = await session(cfg, u);
  await rpcAs(cfg, u.s, 'casino_enter');
  psql(`update casino_wallets set balance = ${balance} where user_id = '${u.id}'`);
  return u;
}
async function open(u, w, h, hash, { query = '', onPage } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); });
  await signInFast(cfg, page, u);
  onPage?.(page);
  await page.goto(`${cfg.base}casino.html${query}#${hash}`);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  await page.getByTestId('casino-streak').waitFor({ timeout: 10000 });
  await sleep(1000);
  await page.evaluate(() => { document.querySelectorAll('.cv-modal,.czl,.czd-takeover,.czo-pop').forEach(m => m.remove()); document.body.style.overflow = ''; });
  return page;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const box = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }, sel);

const part = {
  async head() {
    const u = await player(20000), v = await player(150000);
    await rpcAs(cfg, v.s, 'casino_status'); await rpcAs(cfg, v.s, 'casino_vip_accept');
    psql(`update casino_wallets set balance = 12345678 where user_id = '${v.id}'`);
    for (const [room, who] of [['main', u], ['vegas', v]]) for (const [w, h] of [[375, 629], [390, 844]]) {
      const page = await open(who, w, h, 'slots/classic');
      for (const riding of [false, true]) {
        if (riding) await page.evaluate(() => { const r = document.getElementById('cz-riding'); r.hidden = false; r.textContent = '+500 riding at Blackjack'; });
        const m = await page.evaluate(() => {
          const R = e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
          const t = document.querySelector('.cz-title'), g = document.createRange(); g.selectNodeContents(t);
          const f = document.querySelector('.czs-flame'), hero = document.querySelector('.cz-hero');
          return { text: R(g), title: R(t), cut: t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 4, bal: R(document.getElementById('cz-balance')),
            flame: f && f.getClientRects().length ? R(f) : null, size: f && parseFloat(getComputedStyle(f).fontSize), says: R(document.querySelector('.cz-says')), hero: R(hero) };
        });
        const tag = `[${room} ${w}x${h}${riding ? ', money riding' : ''}]`;
        await shot(page, `head-${room}-${w}${riding ? '-riding' : ''}`);
        rec(!m.flame || (m.flame.b <= m.says.t + 1 && m.flame.t >= m.hero.t && m.size >= 11), `${tag} the chest tag stays in its row`, m.flame ? `${m.flame.t}-${m.flame.b}, Picky's line from ${m.says.t}, ${m.size}px` : 'no tag');
        const tight = w < 390 ? riding || room === 'vegas' : room === 'vegas' && riding;   // no room for all of it: the money goes first, the name is clipped
        rec((tight || !m.cut) && (tight || m.text.b <= m.says.t + 5) && m.title.r <= (m.flame?.l ?? m.bal.l), `${tag} the room name reads in full`, { cut: m.cut, text: m.text, says: m.says.t });
        rec(m.bal.r <= m.hero.r, `${tag} the balance fits`);
      }
      await page.context().close();
    }
  },
  async fold() {
    const u = await player(20000);
    for (const [w, h] of [[375, 629], [390, 664]]) {
      // headless WebKit sometimes ignores every scrollTo on a page (the old site too): take a fresh one
      let page = await open(u, w, h, 'blackjack');
      for (let i = 0; i < 4 && !await page.evaluate(() => scrollY); i++) { await page.context().close(); page = await open(u, w, h, 'blackjack'); }
      for (const [tab, sub, sit, btn] of [['blackjack', null, 'bj-solo', 'bj-deal'], ['slots', 'classic', null, 'slots-spin'], ['slots', 'video', null, 'vslot-spin'], ['tables', 'roulette', null, 'roulette-spin'], ['poker', 'vp', null, 'vp-deal']]) {
        await page.getByTestId(`casino-tab-${tab}`).click();
        if (sub) await page.locator(`[data-panel="${tab}"] [data-sub="${sub}"]`).click();
        if (sit) await page.getByTestId(sit).click();
        await page.getByTestId(btn).waitFor({ timeout: 10000 });
        await sleep(1800);
        const b = await box(page, `[data-testid="${btn}"]`);
        await shot(page, `fold-${w}-${sub || tab}`);
        rec(b && b.b <= h, `[${w}x${h}] ${sub || tab}: the main button is on screen`, b ? `${Math.round(b.t)}-${Math.round(b.b)} of ${h}, scrolled ${await page.evaluate(() => Math.round(scrollY))}` : 'missing');
        if (sit) await page.getByTestId('bj-leave').click().catch(() => {});
      }
      await page.context().close();
    }
  },
  async cards() {
    const u = await player(0);
    const page = await open(u, 390, 664, 'leaderboard');
    await page.locator('#cz-broke').waitFor({ timeout: 8000 });
    await sleep(300);
    await shot(page, 'cards-broke');
    const top = await page.evaluate(() => { const r = document.querySelector('.navbar').getBoundingClientRect(); return [[60, r.top + 20], [innerWidth - 40, r.top + 20]].map(([x, y]) => !!document.elementFromPoint(x, y).closest('.cz-modal')); });
    rec(top.every(Boolean), 'the reload card covers the site bar', top);
    const go = await box(page, '#cz-broke-go'), input = await box(page, '#cz-broke-input');
    rec(input.b <= 374 && go.b <= 400, 'the statement box and its button clear the keyboard (290 px)', `box ends ${Math.round(input.b)}, button ends ${Math.round(go.b)} of 374`);
    const y0 = await page.evaluate(() => scrollY);
    await page.mouse.move(8, 600); await page.mouse.wheel(0, 500).catch(() => {}); await sleep(400);
    const behind = await page.evaluate(() => [getComputedStyle(document.body).overflowY, scrollY]);
    rec(behind[0] === 'hidden' && behind[1] === y0, 'the page behind it stays put', { overflow: behind[0], from: y0, to: behind[1] });
    await page.locator('#cz-broke-input').fill((await page.locator('#cz-broke-phrase').textContent()).trim());   // it names the Lord
    await page.keyboard.press('Enter');
    await page.locator('#cz-broke').waitFor({ state: 'hidden', timeout: 8000 });
    rec(await page.evaluate(() => getComputedStyle(document.body).overflowY !== 'hidden'), 'and scrolls again once it closes');
    // the menu still opens over the room
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('.navbar-burger').click(); await sleep(500);
    rec(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, 130).closest('#nav-mobile-menu')), 'the site menu still opens over the room bar');
    await shot(page, 'cards-menu');
    await page.context().close();
  },
  async santa() {
    const u = await player(20000);
    const page = await open(u, 390, 844, 'leaderboard', { query: '?holiday' });
    const tabs = await box(page, '.cz-tabs'), card = await box(page, '.hv-card');
    await shot(page, 'santa-lobby');
    rec(card && tabs.b <= 260 && card.t >= tabs.b, 'Santa hangs under the tabs in the lobby', { tabs: tabs.b, card: card?.t });
    await page.locator('.hv-vid').click(); await sleep(300);
    await page.getByTestId('casino-tab-slots').click(); await sleep(600);
    rec(!(await box(page, '.hv-card')) && await page.evaluate(() => document.querySelector('.hv-card video').paused), 'no card and no carols on a game tab');
    await page.context().close();
  },
  async load() {
    const u = await player(20000), seen = [];
    const page = await open(u, 390, 844, 'leaderboard', { onPage: p => p.on('request', r => { const m = r.url().match(/\/(js\/[^?]+\.js)(\?.*)?$/); if (m && r.method() === 'GET') seen.push([m[1], m[2] || '']); }) });
    const boot = seen.slice();
    const bare = seen.filter(([, q]) => !q.startsWith('?v=')).map(([f]) => f);
    const twice = [...new Set(seen.map(([f, q]) => f + q))].map(k => k.split('?')[0]).filter((f, i, a) => a.indexOf(f) !== i);
    rec(!bare.length && !twice.length, 'every boot file comes down once, stamped', { files: boot.length, bare, twice });
    await sleep(6500);
    const before = seen.length;
    await page.getByTestId('casino-tab-racing').click(); await sleep(1500);
    rec(seen.length === before, 'the games are already here when a tab is tapped', seen.slice(before).map(x => x[0]));
    await page.context().close();
  },
  async polls() {
    const u = await player(20000), asks = [];
    const page = await open(u, 390, 844, 'blackjack', { onPage: p => p.on('request', r => { const m = r.url().match(/rpc\/(\w+)/); if (m) asks.push([Date.now(), m[1]]); }) });
    await page.getByTestId('bj-solo').click(); await sleep(3000);
    const t0 = Date.now(); await sleep(20000);
    const c = {}; for (const [t, f] of asks) if (t >= t0) c[f] = (c[f] || 0) + 1;
    rec((c.casino_bowls || 0) <= 2 && c.casino_bj_state > 3, 'seated and idle for 20 s: the bowls are asked at most twice', c);
    await page.context().close();
  },
};
try {
  for (const p of PARTS) { log('---', p); try { await part[p](); } catch (e) { rec(false, `${p} stopped`, e.message.split('\n')[0]); } }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
console.log(`\n${pass} passed, ${fail} failed (local)`);
process.exit(fail ? 1 : 0);
