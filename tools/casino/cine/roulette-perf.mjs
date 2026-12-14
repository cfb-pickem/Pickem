// tools/casino/cine/roulette-perf.mjs: the roulette wheel on a phone-sized page (tools/casino/cine/roulette.html,
// a stand-in server, no Supabase). For each spin it checks that the ball rests in the pocket the "server" drew
// and the felt shows that number, and measures frame pacing during the spin plus the wheel's own per-frame
// JS cost. Optional --shots DIR saves a frame every 120 ms of the first spin.
//
//   python3 -m http.server 8799   (repo root)
//   PW_WS=ws://127.0.0.1:4741/ node tools/casino/cine/roulette-perf.mjs [--base http://127.0.0.1:8799/] [--spins 6] [--cpu 4] [--shots DIR]
//
// Pass: every landing right, no page errors, median frame <= 17.5 ms and the wheel's draw median under 4 ms.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CJS || '../e2e/node_modules/playwright');
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const base = arg('--base', 'http://127.0.0.1:8799/');
const spins = Number(arg('--spins', 6));
const cpu = Number(arg('--cpu', 4));
const shots = arg('--shots', '');
const width = Number(arg('--width', 390)), height = Number(arg('--height', 844));
if (shots) mkdirSync(shots, { recursive: true });

const browser = process.env.PW_WS ? await chromium.connect(process.env.PW_WS) : await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(arg('--dpr', 3)), isMobile: width < 600, hasTouch: width < 600 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + 'tools/casino/cine/roulette.html');
await page.waitForFunction(() => window.ready && document.querySelector('.crl-view canvas'));
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
await page.evaluate(() => document.fonts.ready);

const tid = id => page.locator(`[data-testid="${id}"]`);
let bad = 0;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] || 0; };
const allFrames = [], allCost = [];
for (let i = 0; i < spins; i++) {
  if (i === Math.floor(spins / 2)) { await tid('roulette-us').click(); }
  const wheelId = i >= Math.floor(spins / 2) ? 'american' : 'european';
  await tid('roulette-red').click();
  await tid('roulette-n-17').click();
  await tid('roulette-dozen-1').click();
  await page.evaluate(() => {
    window.__f = []; window.__long = []; let last = performance.now(); window.__run = true; window.__t0 = last;
    const tick = t => { if (!window.__run) return; window.__f.push(t - last); if (t - last > 50) window.__long.push([Math.round(last - window.__t0), Math.round(t - last)]); last = t; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    document.querySelector('.crl').__view.cost.length = 0;
  });
  const t0 = Date.now();
  await tid('roulette-spin').click();
  if (shots && i === 0) {
    for (let k = 0; Date.now() - t0 < 9000; k++) {
      await page.screenshot({ path: `${shots}/spin-${String(k).padStart(3, '0')}.png` });
      await page.waitForTimeout(120);
      if (await tid('roulette-spin').isEnabled() && Date.now() - t0 > 2000) break;
    }
  }
  await page.waitForFunction(() => !document.querySelector('[data-testid="roulette-spin"]').disabled, null, { timeout: 30000 });
  const ms = Date.now() - t0;
  const r = await page.evaluate(() => {
    window.__run = false;
    const v = document.querySelector('.crl').__view;
    const dollyOn = document.querySelector('.crl-dolly');
    return {
      server: window.lastServer.pocket, ball: v.pocketNow(), shown: document.querySelector('[data-testid="roulette-pocket"]').textContent,
      msg: document.querySelector('[data-testid="roulette-result"]').textContent, frames: window.__f.slice(2), cost: v.cost.slice(),
      dolly: !!dollyOn, long: window.__long, hit: document.querySelector('.crl-c.hit')?.dataset.x,
    };
  });
  const lbl = p => (p === 37 ? '00' : String(p));
  const ok = r.ball === r.server && r.shown === lbl(r.server) && r.dolly && Number(r.hit) === r.server && /red|black|green/.test(r.msg);
  if (!ok) bad++;
  allFrames.push(...r.frames); allCost.push(...r.cost);
  console.log(`${ok ? 'PASS' : 'FAIL'} spin ${i + 1} ${wheelId}: server ${lbl(r.server)}, ball in ${lbl(r.ball)}, shown ${r.shown}, dolly ${r.dolly}, ${ms} ms tap to payout; `
    + `frames median ${pct(r.frames, 0.5).toFixed(1)} p95 ${pct(r.frames, 0.95).toFixed(1)} ms; draw median ${pct(r.cost, 0.5).toFixed(2)} p95 ${pct(r.cost, 0.95).toFixed(2)} ms`);
  if (argv.includes('--debug')) console.log('   long frames [at ms, ms]:', JSON.stringify(r.long));
  if (shots) await page.screenshot({ path: `${shots}/after-${i + 1}.png` });
}
// tap to skip works and still lands right
await tid('roulette-red').click();
await tid('roulette-spin').click();
await page.waitForTimeout(600);
await tid('roulette-cam').click();
const t1 = Date.now();
await page.waitForFunction(() => !document.querySelector('[data-testid="roulette-spin"]').disabled, null, { timeout: 30000 });
const sk = await page.evaluate(() => ({ server: window.lastServer.pocket, ball: document.querySelector('.crl').__view.pocketNow() }));
if (sk.server !== sk.ball) bad++;
console.log(`${sk.server === sk.ball ? 'PASS' : 'FAIL'} tap to skip: done ${Date.now() - t1} ms after the tap, ball in the server's pocket`);
const fm = pct(allFrames, 0.5), cm = pct(allCost, 0.5);
console.log(`ALL: frames median ${fm.toFixed(1)} p95 ${pct(allFrames, 0.95).toFixed(1)} ms (${allFrames.length} frames), draw median ${cm.toFixed(2)} p95 ${pct(allCost, 0.95).toFixed(2)} ms at cpu x${cpu}`);
if (errors.length) { console.log('page errors:', errors); bad++; }
if (fm > 17.5 || cm > 4) { console.log('FAIL: too slow'); bad++; }
await browser.close();
console.log(bad ? `FAILED (${bad})` : 'ROULETTE PERF PASSED');
process.exit(bad ? 1 : 0);
