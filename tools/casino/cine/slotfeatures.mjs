// tools/casino/cine/slotfeatures.mjs: film the rare slot moments on a phone (LOCAL stack only):
// the anticipation crawl, BIG / MEGA / EPIC wins, a free-spin round. The browser's casino_slot_spin
// call is answered with a scripted spin (honest stops run through slotsLogic.js / machines.js, the
// same evaluators the server mirrors), so the page plays a moment that would take thousands of
// real spins to see. Display check only: nothing is written to the wallet for these spins.
//   node tools/casino/cine/slotfeatures.mjs <outdir> [--base http://127.0.0.1:8823/] [--only a,b] [--throttle 4] [--noshots]
// cases: picky (Picky Jackpot after the anticipation), twopicky (anticipation, then 10x),
//        helmets (25x MEGA), fs (Tailgate: anticipation into a free-spin round), neonbig (Neon 7s big win)
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from '../e2e/lib.mjs';
import { STRIPS, spin as classicSpin } from '../../../js/casino/slotsLogic.js';
import { MACHINES, playSpin, randomStops } from '../../../js/casino/machines.js';

const args = process.argv.slice(2);
const out = args[0];
const opt = k => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const prof = args.includes('--profile');
const only = (opt('--only') || 'picky,twopicky,helmets,fs,neonbig').split(',');
if (!out) { console.error('usage: slotfeatures.mjs <outdir> [--base url] [--only a,b]'); process.exit(2); }
mkdirSync(out, { recursive: true });

// seeded rng so a run is repeatable
let seed = 12345;
const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const at = (r, sym) => STRIPS[r].indexOf(sym);

function classic(kind, bet, balance) {
  const stops = kind === 'picky' ? [at(0, 'picky'), at(1, 'picky'), at(2, 'picky')]
    : kind === 'twopicky' ? [at(0, 'picky'), at(1, 'picky'), at(2, 'football')]
      : [at(0, 'helmet'), at(1, 'helmet'), at(2, 'helmet')];
  const s = classicSpin(bet, stops);
  return { ...s, bet, balance: balance - bet + s.payout, jackpots: [] };
}

function video(id, bet, balance, want) {
  const m = MACHINES[id];
  for (let tries = 0; tries < 2e6; tries++) {
    const list = Array.from({ length: 80 }, () => randomStops(m, rng));
    const p = playSpin(m, bet, list);
    if (!want(p, m)) continue;
    const used = list.slice(0, p.used);
    return {
      bet, stops: used[0], window: p.base.window, lines: p.base.lines, jackpot_line: null,
      free: p.free.map(f => ({ window: f.window, lines: f.lines, credits: f.credits, spins: f.spins })),
      free_mult: m.scatter ? m.scatter.mult : 1, payout: p.payout, balance: balance - bet + p.payout, jackpots: [],
    };
  }
  throw new Error('no spin found for ' + id);
}

const cfg = config('local', opt('--base') || 'http://127.0.0.1:8823/');
const browser = await launch();
try {
  const u = await makeUser(cfg, 90 + Math.floor(Math.random() * 9));
  const { page } = await newContext(browser, 'iphone');
  // --throttle N: a phone-class CPU (Chromium's CPU throttling, N times slower)
  const cdp = await page.context().newCDPSession(page);
  if (opt('--throttle')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(opt('--throttle')) });
  await page.addInitScript(() => { const f = window.__czFrames = []; let last = 0; const tick = t => { if (last) f.push({ d: t - last, bw: !!document.querySelector('.crx-bw') }); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await signInFast(cfg, page, u);
  let next = null;
  await page.route('**/rest/v1/rpc/casino_slot_spin', route => {
    if (!next) return route.continue();
    const body = JSON.stringify(next); next = null;
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });
  if (opt('--css')) await page.addInitScript(css => addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); }), opt('--css'));
  await page.goto(cfg.base + 'casino.html');
  await page.getByTestId('casino-balance').waitFor({ timeout: 20000 });
  const welcome = page.getByTestId('casino-welcome-ok');
  await welcome.waitFor({ timeout: 6000 }).then(() => welcome.click()).catch(() => {});
  await page.getByTestId('casino-tab-slots').click();
  const balance = async () => Number((await page.getByTestId('casino-balance').textContent()).replace(/[^\d]/g, ''));

  async function film(name, spinId, ms = 14000) {
    await page.waitForFunction(i => !document.querySelector(`[data-testid="${i}"]`).disabled, spinId, { timeout: 30000 });
    await page.evaluate(() => { window.__czFrames.length = 0; });
    if (prof) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
    const t0 = Date.now();
    await page.evaluate(i => document.querySelector(`[data-testid="${i}"]`).click(), spinId);
    let k = 0;
    while (Date.now() - t0 < ms) {
      // --noshots: time the round only (a screenshot stalls the page's frames)
      if (!args.includes('--noshots')) await page.screenshot({ path: `${out}/${name}-${String(k++).padStart(3, '0')}-${Date.now() - t0}ms.png`, scale: 'css' });
      const done = await page.evaluate(i => !document.querySelector(`[data-testid="${i}"]`).disabled, spinId);
      if (done && Date.now() - t0 > 2000) break;
      await page.waitForTimeout(120);
    }
    const fr = await page.evaluate(() => {
      const all = window.__czFrames.splice(0);
      const stat = l => { const f = l.map(x => x.d).sort((a, b) => a - b); return f.length ? { n: f.length, p50: Math.round(f[f.length >> 1]), p95: Math.round(f[Math.floor(f.length * 0.95)]), over33: f.filter(x => x > 33).length } : null; };
      return { reels: stat(all.filter(x => !x.bw)), takeover: stat(all.filter(x => x.bw)) };
    });
    if (prof) {
      const { profile } = await cdp.send('Profiler.stop');
      const self = new Map(); const byId = new Map(profile.nodes.map(n => [n.id, n]));
      const dt = profile.timeDeltas; const samples = profile.samples;
      samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + (dt[i] || 0)); });
      log('top self time (ms):', [...self].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k}=${Math.round(v / 1000)}`).join(' | '));
    }
    log(name, 'round took', Date.now() - t0, 'ms; frames', JSON.stringify(fr));
    const ok = page.getByTestId('jackpot-win-ok');
    if (await ok.isVisible().catch(() => false)) await ok.click();
  }

  if (only.includes('idle')) {   // the page's own load with nothing spinning, for comparison
    await page.waitForTimeout(1500);
    await page.evaluate(() => { window.__czFrames.length = 0; });
    await page.waitForTimeout(5000);
    log('idle 5s; frames', JSON.stringify(await page.evaluate(() => { const f = window.__czFrames.splice(0).map(x => x.d).sort((a, b) => a - b); return { n: f.length, p50: Math.round(f[f.length >> 1]), p95: Math.round(f[Math.floor(f.length * 0.95)]), over33: f.filter(x => x > 33).length }; })));
  }
  for (const kind of ['picky', 'twopicky', 'helmets']) {
    if (!only.includes(kind)) continue;
    await page.getByTestId('slots-mode-classic').click().catch(() => {});
    next = classic(kind, 100, await balance());
    await film(`classic-${kind}`, 'slots-spin');
  }
  if (only.includes('fs')) {
    await page.getByTestId('slots-mode-video').click();
    await page.getByTestId('vslot-pick-tailgate').click();
    // two coolers on reels 1 and 2 (the anticipation), three or more in all (the feature)
    next = video('tailgate', 100, await balance(), (p, m) => {
      const w = p.base.window, c = r => w[r].filter(s => s === 'cooler').length;
      return c(0) + c(1) >= 2 && p.base.scatters >= 3 && p.free.length <= 12 && p.payout >= 1000;
    });
    await film('tailgate-fs', 'vslot-spin', 60000);
  }
  if (only.includes('neonbig')) {
    await page.getByTestId('slots-mode-video').click();
    await page.getByTestId('vslot-pick-neon').click();
    next = video('neon', 100, await balance(), p => p.payout >= 2500 && p.payout < 7500);
    await film('neon-big', 'vslot-spin');
  }
  if (page._errors.length) log('page errors:', page._errors.filter(e => !/Failed to load resource|WebSocket/.test(e)).slice(0, 5).join(' | ') || '(network noise only)');
  log('shots in', out);
} finally {
  await cleanup(cfg).catch(() => {});
  await browser.close();
}
