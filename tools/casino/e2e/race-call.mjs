// tools/casino/e2e/race-call.mjs: the call box and the sound of a whole race, at phone widths (LOCAL stack only).
//   node tools/casino/e2e/race-call.mjs local --base $BASE --browser webkit|chromium [--widths 320,390] [--shots dir]
// The box is rebuilt only when the call changes, nothing under the picture moves from the gate to the wire, and with
// sound on the audio runs, makes a real signal and the announcer's clips load, even when they fail the first time.
import * as pw from 'playwright';
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, log } from './lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
if (process.argv[2] !== 'local') { console.error('local only'); process.exit(2); }
const kind = arg('--browser', 'webkit'), widths = arg('--widths', '320,375,390,430,600').split(',').map(Number);
const out = arg('--shots', '/tmp/casino-race-call'); mkdirSync(out, { recursive: true });
const cfg = config('local', arg('--base')); cfg.teamBase = kind === 'webkit' ? 3100 : 3200;
const b = await pw[kind].launch(kind === 'chromium' ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
let ok = true; const check = (c, m) => { log(c ? 'PASS' : 'FAIL', m); if (!c) ok = false; };

// every node that plays into the speakers also plays into a meter
const meter = () => {
  const real = AudioNode.prototype.connect, m = window.__meter = { ctx: null, peak: 0, rms: [], state: [] };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      if (m.ctx !== this.context) { m.ctx = this.context; m.an = m.ctx.createAnalyser(); m.an.fftSize = 2048; }
      real.call(this, m.an);
    }
    return real.call(this, to, ...rest);
  };
  const start = AudioBufferSourceNode.prototype.start; m.said = 0;
  AudioBufferSourceNode.prototype.start = function (...a) { if (a.length === 3) m.said++; return start.apply(this, a); };   // only the announcer plays a slice
  setInterval(() => {
    if (!m.ctx) return;
    m.state.push(m.ctx.state);
    const d = new Float32Array(2048); m.an.getFloatTimeDomainData(d);
    const r = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length); m.rms.push(r); for (const x of d) m.peak = Math.max(m.peak, Math.abs(x));
  }, 50);
};
const watch = () => {
  const $ = s => document.querySelector(s), comm = $('.chr-comm'), wrap = $('.chr-wrap');
  const w = window.__w = { builds: 0, calls: [], pos: {}, moves: [], maxLines: 0 };
  let last = null; const racing = () => wrap.classList.contains('is-race') && !wrap.dataset.finalRace;   // up to the result
  new MutationObserver(() => { if (!racing()) return; w.builds++; const t = comm.textContent; if (t !== last) { last = t; w.calls.push(t); } }).observe(comm, { childList: true });
  let i = 0;
  const tick = () => {
    if (racing()) {
      i++;
      const base = $('.chr-screen').getBoundingClientRect().bottom;
      const now = { comm: comm.getBoundingClientRect().height };
      if (comm.scrollHeight > comm.clientHeight + 1) now.overflow = comm.scrollHeight - comm.clientHeight;
      for (const s of ['.chr-comm', '.chr-ride', '.chr-lead', '.chr-rail']) { const e = $(s); if (e.offsetParent) now[s] = Math.round((e.getBoundingClientRect().top - base) * 2) / 2; }
      if (i > 3) for (const k of new Set([...Object.keys(now), ...Object.keys(w.pos)])) if (w.pos[k] !== now[k]) { if (i > 4) w.moves.push(`${k} ${w.pos[k]} -> ${now[k]} at "${comm.textContent.slice(-50)}"`); w.pos[k] = now[k]; }
    } else if (i) w.done = true;
    requestAnimationFrame(tick);
  };
  tick();
};
async function one(width, i) {
  const u = await makeUser(cfg, 70 + i), { page } = await newContext(b, 'iphone'), n = `${kind} ${width}`;
  await page.setViewportSize({ width, height: 760 }); await page.addInitScript(meter);
  let refused = 0; await page.route('**/audio/downs/*.mp3', r => (refused++ < 7 ? r.abort() : r.continue()));
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#racing'); await page.getByTestId('casino-welcome-ok').click({ timeout: 20000 }); await page.getByTestId('casino-daily-later').click({ timeout: 2500 }).catch(() => {});
  await page.getByTestId('casino-tab-racing').click(); await page.getByTestId('race-solo').click(); await page.getByTestId('race-horse-1').waitFor({ timeout: 15000 });
  await page.getByTestId('race-sound').tap();
  for (const h of [1, 4]) { await page.getByTestId(`race-horse-${h}`).click(); if (await page.getByTestId('race-add').isDisabled()) await page.getByTestId(`race-horse-${h}`).click(); await page.getByTestId('race-add').click(); await page.getByTestId(`race-ticket-${h === 1 ? 0 : 1}`).waitFor({ timeout: 8000 }); }
  await page.evaluate(watch); await page.getByTestId('race-go').click();
  await page.waitForFunction(() => document.querySelector('.is-race'), null, { timeout: 30000 });
  await page.evaluate(() => { const m = window.__meter; m.rms = []; m.peak = 0; m.state = []; m.said = 0; });
  await page.waitForTimeout(2500); await page.screenshot({ path: `${out}/${kind}-${width}-gate.png` });
  await page.waitForTimeout(22000); await page.screenshot({ path: `${out}/${kind}-${width}-race.png` });
  await page.waitForFunction(() => window.__w.done, null, { timeout: 90000 });
  const w = await page.evaluate(() => window.__w);
  const m = await page.evaluate(() => { const x = window.__meter, r = [...x.rms].sort((a, b) => a - b); return { n: r.length, running: x.state.filter(s => s === 'running').length, peak: x.peak, said: x.said, med: r[r.length >> 1], p90: r[Math.floor(r.length * 0.9)], session: navigator.audioSession?.type }; });
  check(w.calls.length > 6 && w.builds === w.calls.length, `${n}: ${w.calls.length} calls, box rebuilt ${w.builds} times`);
  check(!w.moves.length && !w.pos.overflow, `${n}: nothing moved (${w.moves.length} moves${w.moves.length ? ': ' + w.moves.slice(0, 6).join(' | ') : ''}; ${JSON.stringify(w.pos)})`);
  check(m.n > 100 && m.running === m.n && m.med > 0.001, `${n}: sound ran ${m.running}/${m.n}, median rms ${m.med?.toFixed(4)}, p90 ${m.p90?.toFixed(4)}, peak ${m.peak.toFixed(3)}, session ${m.session}`);
  check(m.said >= 5, `${n}: ${m.said} calls out loud, though the first 7 of ${refused} clip requests were refused`);
  const errs = page._errors.filter(e => !/Failed to load resource|WebSocket|access control|fetch|mp3/i.test(e));
  check(!errs.length, `${n}: no page errors ${errs.join('|').slice(0, 300)}`);
  await page.getByTestId('race-sound').tap();
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__meter.ctx.state !== 'running' && (!navigator.audioSession || navigator.audioSession.type === 'auto')), `${n}: sound off lets go of the audio`);
  // sound left on, then the page is opened again: the first tap on the table brings it back
  await page.getByTestId('race-sound').tap(); await page.reload();
  await page.getByTestId('race-sound').waitFor({ timeout: 20000 }); await page.waitForTimeout(1500);
  const before = await page.evaluate(() => window.__meter.ctx?.state);
  await page.locator('.chr-sub').tap(); await page.waitForTimeout(500);
  const after = await page.evaluate(() => window.__meter.ctx?.state);
  check(after === 'running', `${n}: sound saved as on: ${before} after a reload, ${after} after one tap`);
  await page.context().close();
}
try { for (let i = 0; i < widths.length; i += 2) for (const r of await Promise.allSettled(widths.slice(i, i + 2).map((w, j) => one(w, i + j)))) if (r.status === 'rejected') { ok = false; console.error(r.reason); } }
finally { await cleanup(cfg).catch(() => {}); await b.close(); }
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
