// tools/casino/cine/slotshots.mjs: phone shots of a full slots round (Picky's slot and the three video
// machines) on the LOCAL stack: idle, mid-spin, the last reel settling, the result. For eyeballing.
//   node tools/casino/cine/slotshots.mjs <outdir> [--base http://127.0.0.1:8823/] [--only classic,tailgate,goldrush,neon] [--spins N]
// Needs the local stack + a site copy from tools/casino/e2e/local-site.sh. Never point it at production.
// PW_WS=ws://127.0.0.1:<port>/ runs the browser on the PC (see e2e/lib.mjs).
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';

const args = process.argv.slice(2);
const out = args[0];
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const only = (opt('--only') || 'classic,tailgate,goldrush,neon').split(',');
const spins = Number(opt('--spins') || 1);
if (!out) { console.error('usage: slotshots.mjs <outdir> [--base url] [--only a,b] [--spins N]'); process.exit(2); }
mkdirSync(out, { recursive: true });

const cfg = config('local', opt('--base') || 'http://127.0.0.1:8823/');
const browser = await launch();
const tid = (page, id) => page.getByTestId(id);
const enabled = (page, id) => page.waitForFunction(i => { const b = document.querySelector(`[data-testid="${i}"]`); return b && !b.disabled; }, id, { timeout: 30000 });

// A round, shot in real time: before, a run of frames while it plays, after.
async function round(page, name, spinId, i) {
  await enabled(page, spinId);
  const shot = n => page.screenshot({ path: `${out}/${name}-${i}-${n}.png`, scale: 'css' });
  await shot('0-idle');
  const t0 = Date.now();
  await page.evaluate(id => document.querySelector(`[data-testid="${id}"]`).click(), spinId);
  let k = 1;
  while (Date.now() - t0 < 9000) {
    await shot(`${String(k++).padStart(2, '0')}-${Date.now() - t0}ms`);
    const done = await page.evaluate(id => !document.querySelector(`[data-testid="${id}"]`).disabled, spinId);
    if (done && Date.now() - t0 > 1500) break;
  }
  await page.waitForTimeout(600);
  await shot('zz-result');
  const ok = tid(page, 'jackpot-win-ok');
  if (await ok.isVisible().catch(() => false)) await ok.click();
}

try {
  const u = await makeUser(cfg, 70 + Math.floor(Math.random() * 20));
  const { page } = await newContext(browser, 'iphone');
  await page.addInitScript(() => { window.__czPerf = { frames: [] }; let last = 0; const f = t => { if (last) window.__czPerf.frames.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html');
  await tid(page, 'casino-balance').waitFor({ timeout: 20000 });
  const welcome = tid(page, 'casino-welcome-ok');
  await welcome.waitFor({ timeout: 6000 }).then(() => welcome.click()).catch(() => {});
  await tid(page, 'casino-tab-slots').click();
  if (only.includes('classic')) {
    await tid(page, 'slots-mode-classic').click().catch(() => {});
    await tid(page, 'slots-spin').waitFor();
    for (let i = 0; i < spins; i++) await round(page, 'classic', 'slots-spin', i);
  }
  for (const m of ['tailgate', 'goldrush', 'neon']) {
    if (!only.includes(m)) continue;
    await tid(page, 'slots-mode-video').click();
    await tid(page, `vslot-pick-${m}`).click();
    for (let i = 0; i < spins; i++) await round(page, m, 'vslot-spin', i);
  }
  const fr = await page.evaluate(() => { const f = window.__czPerf.frames.slice(-600).sort((a, b) => a - b); return { n: f.length, p50: f[f.length >> 1], p95: f[Math.floor(f.length * 0.95)], over33: f.filter(x => x > 33).length }; });
  log('frame times (ms):', JSON.stringify(fr));
  if (page._errors.length) log('page errors:', page._errors.slice(0, 5).join(' | '));
  log('shots in', out);
} finally {
  await cleanup(cfg).catch(() => {});
  await browser.close();
}
