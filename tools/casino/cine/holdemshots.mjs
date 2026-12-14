// tools/casino/cine/holdemshots.mjs: film one full Hold'em hand on a phone (solo vs Picky's bots) on
// the LOCAL stack: a frame every --every ms from the deal to the pot push, plus a full-page shot per street.
//   PW_WS=ws://127.0.0.1:3999/ node tools/casino/cine/holdemshots.mjs <outdir> [--target local|prod] [--base url] [--every 250] [--bots 3] [--vp iphone|desktop]
// Local: needs the local stack + a site copy from tools/casino/e2e/local-site.sh. --target prod plays one solo hand as a
// throwaway zz test user on the live site (no seeds touched; the user, wallet, ledger and table are removed after).
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';

const args = process.argv.slice(2);
const out = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
if (!out) { console.error('usage: holdemshots.mjs <outdir> [--base url] [--every ms] [--bots n]'); process.exit(2); }
mkdirSync(out, { recursive: true });
const cfg = config(opt('--target', 'local'), opt('--target', 'local') === 'prod' ? undefined : opt('--base', 'http://127.0.0.1:8797/'));
cfg.teamBase = Number(process.env.TEAM_BASE || 2700);
const every = Number(opt('--every', 250));
const bots = Number(opt('--bots', 3));
const vp = opt('--vp', 'iphone');
const cpu = Number(opt('--cpu', 0));   // --cpu 4: frame timing only (no frames saved), CPU slowed 4x like a slow phone
const browser = await launch();
const tid = (page, id) => page.getByTestId(id);
let fps = null;
try {
  const u = await makeUser(cfg, Math.floor(Math.random() * 90) + 1);
  const { page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html');
  const ok = tid(page, 'casino-welcome-ok');
  await ok.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  if (await ok.isVisible().catch(() => false)) await ok.click();
  await tid(page, 'casino-tab-poker').click();
  await tid(page, 'holdem-solo').waitFor({ state: 'visible', timeout: 15000 });
  await tid(page, `holdem-bots-${bots}`).click();
  const amt = tid(page, 'holdem-solo-buyin-amount');
  await amt.fill('2000'); await amt.dispatchEvent('change');
  await tid(page, 'holdem-solo').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  if (cpu) { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu }); }
  // frame timing over the whole hand: every rAF gap, and long tasks
  await page.evaluate(() => {
    window.__fr = 0; window.__gaps = []; let last = performance.now();
    const f = t => { window.__fr++; window.__gaps.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); window.__fr0 = performance.now();
    window.__lt = []; try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push(Math.round(e.duration)))).observe({ type: 'longtask' }); } catch (e) {}
  });
  // park the table just under the sticky header so every frame shows the felt and my cards
  const park = () => page.evaluate(() => { const w = document.querySelector('.che-wrap'); if (w) scrollTo({ top: scrollY + w.getBoundingClientRect().top - 118, behavior: 'instant' }); });
  await park();
  const felt = page;
  const startHand = Number((await tid(page, 'holdem-hand-no').textContent()).replace(/\D/g, '') || 0);
  let i = 0, phaseSeen = new Set(), done = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 90000 && !done) {
    await park();
    if (cpu) { i++; } else {
    const clip = await page.evaluate(() => { const r = document.querySelector('.che-wrap')?.getBoundingClientRect(); return r && { x: r.left, y: Math.max(0, r.top - 4), width: r.width, height: r.height + 110 }; });
    if (clip) await felt.screenshot({ path: `${out}/f-${String(i++).padStart(3, '0')}.png`, clip, scale: 'css', animations: 'allow' }).catch(() => {});
    }
    const ph = await page.evaluate(() => document.querySelector('.che')?.dataset.phase || '');
    if (ph && !phaseSeen.has(ph)) { phaseSeen.add(ph); if (!cpu) await page.screenshot({ path: `${out}/page-${ph}.png` }).catch(() => {}); }
    // play: check, else call, never fold (we want a showdown)
    for (const id of ['holdem-check', 'holdem-call']) {
      const b = tid(page, id);
      if (await b.isVisible().catch(() => false) && !(await b.isDisabled().catch(() => true))) { await b.click({ timeout: 1500 }).catch(() => {}); break; }
    }
    const hn = Number(((await tid(page, 'holdem-hand-no').textContent().catch(() => '')) || '').replace(/\D/g, '') || 0);
    if (hn > startHand + 1) done = true;   // one whole hand and the next deal
    await page.waitForTimeout(every);
  }
  fps = await page.evaluate(() => Math.round(window.__fr / ((performance.now() - window.__fr0) / 1000)));
  const pace = await page.evaluate(() => { const g = window.__gaps.slice(5).sort((a, b) => a - b); const q = p => Math.round(g[Math.floor(g.length * p)] * 10) / 10;
    return { frames: g.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), over33: g.filter(x => x > 33.4).length, longTasks: window.__lt }; });
  log('frame pacing (ms)', JSON.stringify(pace));
  const errs = page._errors.filter(e => !/Failed to load resource|WebSocket connection/.test(e));
  log(`frames ${i}, phases ${[...phaseSeen].join(',')}, raf fps ~${fps}, errors ${errs.length}`, errs.slice(0, 5));
} finally {
  log(await cleanup(cfg).catch(e => 'cleanup failed: ' + e.message));
  await browser.close();
}
