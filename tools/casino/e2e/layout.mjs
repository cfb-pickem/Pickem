// tools/casino/e2e/layout.mjs: every game plays on an iPhone in portrait without
// scrolling (Charlie, 2026-12-12). At 390x844 and 375x667, open each game from
// its tab and check that the table, the result line and every control needed to
// play (bet amount, chips, Rebet / 2x, Deal / Spin / the moves) sit inside the
// viewport, and that the page header above the tabs stays compact (one room
// header, at most one notice). LOCAL ONLY.
//
//   node tools/casino/e2e/layout.mjs [--base URL] [--team-base 4100] [--shots DIR] [--vegas]
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, session, rpcAs, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4100));
const SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const rec = (ok, what, detail = '') => { results.push([ok ? 'PASS' : 'FAIL', what, detail]); log(ok ? 'PASS' : 'FAIL', what, detail); };

// what has to be on screen to play each game
const GAMES = [
  { name: 'blackjack', open: ['blackjack'], sit: 'bj-solo', need: ['.cbj-dcards', '[data-testid="bj-result"]', '[data-testid="bj-bet-amount"]', '.cbj-bet .cbet-chips', '[data-testid="bj-bet-rebet"]', '[data-testid="bj-deal"]', '[data-testid="bj-hit"]', '[data-testid="bj-stand"]'] },
  { name: 'slots', open: ['slots', 'classic'], need: ['.csl-window', '[data-testid="slots-result"]', '[data-testid="slots-bet-amount"]', '.csl-bet .cbet-chips', '[data-testid="slots-bet-rebet"]', '[data-testid="slots-spin"]'] },
  { name: 'video slots', open: ['slots', 'video'], need: ['[data-testid="vslot-window"]', '[data-testid="vslot-result"]', '[data-testid="vslot-bet-amount"]', '[data-testid="vslot-bet-rebet"]', '[data-testid="vslot-spin"]'] },
  { name: 'video poker', open: ['poker', 'vp'], need: ['[data-testid="vp-card-0"]', '[data-testid="vp-card-4"]', '[data-testid="vp-result"]', '[data-testid="vp-bet-amount"]', '[data-testid="vp-bet-rebet"]', '[data-testid="vp-deal"]'] },
  { name: 'roulette', open: ['tables', 'roulette'], need: ['[data-testid="roulette-wheel"]', '[data-testid="roulette-result"]', '[data-testid="roulette-n-1"]', '[data-testid="roulette-n-36"]', '[data-testid="roulette-high"]', '[data-testid="roulette-chip-amount"]', '[data-testid="roulette-spin"]'] },
  { name: 'craps', open: ['tables', 'craps'], need: ['[data-testid="craps-die-1"]', '[data-testid="craps-result"]', '[data-testid="craps-pass"]', '[data-testid="craps-chip-amount"]', '[data-testid="craps-roll"]'] },
  { name: 'racing', open: ['racing'], sit: 'race-solo', pick: 'race-horse-1', need: ['[data-testid="race-status"]', '.chr-canvas', '[data-testid="race-bet-amount"]', '[data-testid="race-bet-rebet"]', '[data-testid="race-go"]'] },
];

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  const S = await session(cfg, A);
  await rpcAs(cfg, S, 'casino_enter');
  const vegas = argv.includes('--vegas');
  if (vegas) {
    psql(`update casino_wallets set balance = 150000 where user_id = '${A.id}'`);
    await rpcAs(cfg, S, 'casino_vip_accept');
  } else {
    psql(`update casino_wallets set balance = 20000 where user_id = '${A.id}'`);
  }
  for (const [vw, vh] of [[390, 844], [375, 667]]) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); });
    await signInFast(cfg, page, A);
    await page.goto(cfg.base + 'casino.html#leaderboard');
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
    for (let i = 0; i < 3; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
    await page.evaluate(() => document.querySelectorAll('.cv-modal').forEach(m => m.remove()));
    await sleep(800);
    const tag = `${vegas ? 'vegas' : 'main'} ${vw}x${vh}`;
    // the page top: how much sits above the game tabs, and how many notices
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/top-${tag.replace(/ /g, '-')}.png` });
    // the lobby: the room bar and the tabs on top; the banners wait below the tabs
    const lobby = await page.evaluate(() => {
      const tabs = document.querySelector('.cz-tabs').getBoundingClientRect().bottom;
      const above = ['#cz-lord', '#cz-jackpots', '#cz-room', '#cz-playing', '#cz-offers', '.czd-banner', '.cv-door', '.cv-inside', '.czb-night']
        .flatMap(s => [...document.querySelectorAll(s)]).filter(el => el.offsetParent !== null && el.getBoundingClientRect().height > 4
          && el.getBoundingClientRect().bottom <= tabs).length;
      return { tabs: Math.round(tabs + scrollY), above };
    });
    rec(lobby.above === 0 && lobby.tabs <= 260, `[${tag}] lobby: header then tabs, banners below`,
      `tabs end at ${lobby.tabs}px of the page, ${lobby.above} banners above them`);
    for (const g of GAMES) {
      await page.getByTestId(`casino-tab-${g.open[0]}`).click();
      if (g.open[1]) await page.locator(`[data-panel="${g.open[0]}"] [data-sub="${g.open[1]}"]`).click();
      await sleep(900);
      if (g.sit) {
        const b = page.getByTestId(g.sit);
        if (await b.isVisible().catch(() => false)) { await b.click(); await sleep(1500); }
      }
      // racing: the horses come first, on screen, and picking one opens the bet panel
      if (g.pick) { const r = await page.getByTestId(g.pick).boundingBox(); rec(!!r && r.y + r.height <= page.viewportSize().height, `[${tag}] ${g.name}: the first pick is on screen`, r ? `${Math.round(r.y)}` : 'missing'); await page.getByTestId(g.pick).click(); }
      // the player taps a tab: the page lands with the game in view
      await sleep(600);
      const m = await page.evaluate(need => {
        const out = [];
        for (const sel of need) {
          const el = [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null);
          if (!el) { out.push({ sel, missing: true }); continue; }
          const r = el.getBoundingClientRect();
          out.push({ sel, top: Math.round(r.top), bottom: Math.round(r.bottom) });
        }
        return { out, vh: innerHeight, tabsBottom: Math.round(document.querySelector('.cz-tabs').getBoundingClientRect().bottom) };
      }, g.need);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${g.name.replace(/ /g, '-')}-${tag.replace(/ /g, '-')}.png` });
      const bad = m.out.filter(x => x.missing || x.bottom > m.vh || x.top < m.tabsBottom - 2);
      // one compact header: the room bar, the balance and the tabs take the top 140 px at most
      const head = await page.evaluate(() => ({ tabs: Math.round(document.querySelector('.cz-tabs').getBoundingClientRect().bottom),
        notices: ['#cz-lord', '#cz-jackpots', '#cz-room', '#cz-playing', '#cz-offers', '.cv-door', '.czb-night'].flatMap(s => [...document.querySelectorAll(s)])
          .filter(el => !el.hidden && el.offsetParent !== null && el.getBoundingClientRect().height > 4).length }));
      rec(head.tabs <= 140 && head.notices <= 1, `[${tag}] ${g.name}: one compact header`, `tabs end at ${head.tabs}px, ${head.notices} notices`);
      rec(!bad.length, `[${tag}] ${g.name}: everything to play is on screen`,
        bad.map(x => x.missing ? `${x.sel} missing` : `${x.sel} at ${x.top}-${x.bottom} of ${m.vh}`).join('; '));
    }
    await ctx.close();
  }
  // desktop: a tab opens its game right under the tabs, with no lobby in between
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); });
    await signInFast(cfg, page, A);
    await page.goto(cfg.base + 'casino.html#leaderboard');
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
    for (let i = 0; i < 3; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
    await page.evaluate(() => document.querySelectorAll('.cv-modal').forEach(m => m.remove()));
    // the daily chest is a card on a wide screen
    await page.getByTestId('casino-daily-later').click({ timeout: 6000 }).catch(() => {});
    for (const tab of ['slots', 'tables', 'poker', 'racing']) {
      await page.getByTestId(`casino-tab-${tab}`).click();
      await sleep(700);
      const m = await page.evaluate(t => ({ tabs: Math.round(document.querySelector('.cz-tabs').getBoundingClientRect().bottom),
        game: Math.round(document.querySelector(`.cz-panel[data-panel="${t}"]`).getBoundingClientRect().top) }), tab);
      rec(m.game >= m.tabs - 2 && m.game - m.tabs <= 60 && m.game < 400, `[desktop] ${tab}: the game is right under the tabs`, `tabs end at ${m.tabs}px, game at ${m.game}px`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (local)`);
process.exit(fails.length ? 1 : 0);
