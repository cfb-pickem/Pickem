// tools/casino/cine/raceshots.mjs: phone frames of one full Picky Downs race (card, post parade,
// loading, the break, the turn, the stretch, the wire, the official board) on the LOCAL stack,
// plus the frame rate the page held while the race ran.
//   PW_WS=ws://127.0.0.1:4051/ node tools/casino/cine/raceshots.mjs <outdir> [--base http://127.0.0.1:8811/] [--vp iphone]
// Needs the local stack + a site copy from tools/casino/e2e/local-site.sh. Never point it at production.
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';

const args = process.argv.slice(2);
const out = args[0];
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
if (!out) { console.error('usage: raceshots.mjs <outdir> [--base url] [--vp iphone]'); process.exit(2); }
mkdirSync(out, { recursive: true });
const cfg = config('local', opt('--base') || 'http://127.0.0.1:8811/');
const browser = await launch();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
try {
  const u = await makeUser(cfg, 83);
  const { page } = await newContext(browser, opt('--vp') || 'iphone');
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#racing');
  await page.getByTestId('casino-balance').waitFor({ timeout: 20000 });
  const welcome = page.getByTestId('casino-welcome-ok');
  await welcome.waitFor({ timeout: 6000 }).then(() => welcome.click()).catch(() => {});
  await page.getByTestId('casino-daily-later').click({ timeout: 4000 }).catch(() => {});
  await page.getByTestId('casino-tab-racing').click();
  await page.getByTestId('race-solo').click();
  await page.getByTestId('race-horse-3').waitFor({ state: 'visible', timeout: 15000 });
  await page.getByTestId('race-horse-3').click();
  await sleep(2500);
  await page.screenshot({ path: `${out}/00-card.png` });
  await page.evaluate(() => {   // a frame counter for the whole race
    const f = window.__chrFps = { n: 0, slow: 0, t0: performance.now(), last: performance.now() };
    const tick = now => { f.n++; if (now - f.last > 25) f.slow++; f.last = now; if (!f.stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.getByTestId('race-go').click();
  const t0 = Date.now();
  const at = [[0.8, 'gate-a'], [2.4, 'gate-b'], [3.9, 'gate-c'], [4.6, 'break'], [7, 'early'], [18, 'back'], [30, 'turn'], [40, 'stretch'], [48, 'late'], [52, 'wire'], [56, 'photo'], [59, 'after'], [64, 'official']];
  let i = 1;
  for (const [s, name] of at) {
    const wait = t0 + s * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    await page.screenshot({ path: `${out}/${String(i++).padStart(2, '0')}-${name}.png` });
  }
  await page.waitForFunction(() => document.querySelector('.chr-wrap')?.dataset.finalRace, null, { timeout: 30000 });
  await sleep(1200);
  await page.screenshot({ path: `${out}/${String(i++).padStart(2, '0')}-result.png`, fullPage: true });
  const fps = await page.evaluate(() => { const f = window.__chrFps; f.stop = true; const s = (performance.now() - f.t0) / 1000; return { fps: +(f.n / s).toFixed(1), slowFrames: f.slow, frames: f.n }; });
  log('race frame rate', JSON.stringify(fps));
  // the slim local stack lacks some unrelated RPCs (bowls, playoffs): only script errors count here
  const errs = page._errors.filter(e => !/Failed to load resource|WebSocket connection/.test(e));
  if (errs.length) { ok = false; log('page errors:', errs.join(' | ')); }
} catch (e) { ok = false; console.error(e); } finally {
  await cleanup(cfg).catch(() => {});
  await browser.close();
}
console.log(ok ? 'PASS raceshots' : 'FAIL raceshots');
process.exit(ok ? 0 : 1);
