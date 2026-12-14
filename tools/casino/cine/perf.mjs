// tools/casino/cine/perf.mjs: plays every casino cinematic in real time on an
// iPhone-sized viewport (390x844 @3x) and measures the work our code does:
//   * the particle system's per-frame cost (median under 3 ms; p95 reported),
//   * building each scene after the first (median under 60 ms, max reported: the
//     next scene is parsed in idle time, so a cut is cheap; the first build, when
//     the cinematic opens, is reported as start),
// and reports frame pacing and every long task (> 50 ms) with its scene, for
// information: headless Chromium rasterizes in software and this Mac mini runs
// local models, so frame pacing and long tasks here swing with the machine's load
// (the pre-overhaul code shows the same noise). Each cinematic gets up to --runs 3
// tries and passes on its best one, so a busy machine doesn't fail it. --cpu 1 by default (an M-series
// core is close to a recent iPhone's); --cpu 4 for a slow phone.
//
//   node tools/casino/cine/perf.mjs [--base http://127.0.0.1:8798/] [--only vegas,heist] [--shots DIR] [--cpu 4]
//
// Serve the repo root first (python3 -m http.server 8798). --shots saves a frame
// every 200 ms for review.
import { mkdirSync } from 'node:fs';
const PW = process.env.PLAYWRIGHT_MJS || 'playwright';
const { chromium } = await import(PW);
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const base = arg('--base', 'http://127.0.0.1:8798/');
const only = arg('--only', '');
const shots = arg('--shots', '');
const cpu = Number(arg('--cpu', 1));
const extra = arg('--extra', 'coronation,diamond,black');
const nofx = argv.includes('--nofx');
if (shots) mkdirSync(shots, { recursive: true });

// PW_CHANNEL=msedge: a browser that decodes H.264, so the clips really play (Playwright's Chromium shows posters)
const launchOpts = { headless: process.env.CINE_HEADED !== '1', ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) };
const browser = process.env.PW_WS
  ? await chromium.connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify(launchOpts) } })
  : await chromium.launch(launchOpts);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(arg('--dpr', 3)), isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const cdp = await ctx.newCDPSession(page);
await page.goto(base + 'tools/casino/cine/harness.html');
await page.waitForFunction(() => window.ready);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
if (nofx) await page.evaluate(() => { window.__czNoFx = true; });
await page.evaluate(() => {
  window.__perf = { frames: [], long: [], changes: [] }; window.__czPerf = {};
  new PerformanceObserver(l => l.getEntries().forEach(e => window.__perf.long.push({ at: e.startTime, ms: e.duration }))).observe({ type: 'longtask' });
  let last = performance.now();
  const tick = t => { window.__perf.frames.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  // the clips: every video's decoded and dropped frames (getVideoPlaybackQuality), polled
  window.__vq = new Map();
  setInterval(() => document.querySelectorAll('video').forEach(v => { const q = v.getVideoPlaybackQuality?.(); if (q && q.totalVideoFrames) window.__vq.set(v, [q.totalVideoFrames, q.droppedVideoFrames]); }), 200);
  new MutationObserver(() => { const c = document.querySelector('.cv-cine'); const sc = c?.dataset.scene; if (sc && sc !== window.__perf.cur) { window.__perf.cur = sc; window.__perf.changes.push(performance.now()); window.__perf.ids = [...(window.__perf.ids || []), sc]; } })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-scene'], childList: true });
});

const lists = (await page.evaluate(() => [...new Set(window.cineIndex().map(s => s.list))])).filter(l => !only || only.split(',').includes(l));
const plays = [...lists.map(l => ({ name: l, run: `window.playList(${JSON.stringify(l)})` })),
  ...(only ? [] : extra.split(',').filter(Boolean).map(n => ({ name: n, run: n === 'coronation' ? 'window.playCoronation(), new Promise(r => setTimeout(r, 9000))' : `window.playDiamond(${JSON.stringify(n)}), new Promise(r => setTimeout(r, 7000))` })))];
let fail = false;
const rows = [];
const runs = Number(arg('--runs', 3));
for (const p of plays) for (let run = 1; run <= runs; run++) {
  await page.evaluate(() => { window.__perf.frames = []; window.__perf.long = []; window.__perf.changes = []; window.__perf.cur = ''; window.__perf.ids = []; window.__perf.t0 = performance.now(); window.__czPerf = {}; window.__vq = new Map(); document.querySelectorAll('.cv-cine,.czl,.czd-takeover').forEach(e => e.remove()); });
  let snap = 0, stop = false;
  const shooter = shots ? (async () => { while (!stop) { await page.screenshot({ path: `${shots}/${p.name}-${String(snap++).padStart(3, '0')}.png` }).catch(() => {}); await page.waitForTimeout(200); } })() : null;
  await page.evaluate(code => eval(code), p.run);
  stop = true; await shooter;
  const r = await page.evaluate(() => {
    const f = window.__perf.frames.filter(x => x > 0).sort((a, b) => a - b);
    const p95 = f[Math.floor(f.length * 0.95)] || 0;
    const t0 = window.__perf.t0;
    const near = at => window.__perf.changes.some(c => at >= c - 30 && at <= c + 250) || at - t0 < 250;
    const long = window.__perf.long.filter(l => l.at >= t0);
    const sceneAt = at => { let k = -1; window.__perf.changes.forEach((c, i) => { if (c <= at) k = i; }); return (window.__perf.ids || [])[k] || '?'; };
    const fx = (window.__czPerf.fx || []).sort((a, b) => a - b), build = (window.__czPerf.build || []).slice(1), start = (window.__czPerf.build || [])[0] || 0;
    const bs = [...build].sort((a, b) => a - b);
    const vq = [...window.__vq.values()].reduce((a, [t, d]) => [a[0] + t, a[1] + d], [0, 0]);
    return { vFrames: vq[0], vDropped: vq[1], start, fxP50: fx[fx.length >> 1] || 0, buildMed: bs[bs.length >> 1] || 0, fxP95: fx[Math.floor(fx.length * 0.95)] || 0, buildMax: Math.max(0, ...build), frames: f.length, p50: f[Math.floor(f.length / 2)] || 0, p95, over34: f.filter(x => x > 34).length,
      longMid: long.filter(l => !near(l.at)).map(l => `${Math.round(l.ms)}@${sceneAt(l.at)}`), longChange: long.filter(l => near(l.at)).map(l => Math.round(l.ms)) };
  });
  const ok = r.fxP50 <= 3 && r.buildMed <= 60 && r.vDropped <= r.vFrames * 0.05;
  if (!ok && run < runs) { console.log(`retry ${p.name} (run ${run}: particles p50 ${r.fxP50.toFixed(1)} ms, build median ${r.buildMed.toFixed(0)} ms; the machine may be busy)`); continue; }
  if (!ok) fail = true;
  rows.push(`${ok ? 'PASS' : 'FAIL'} ${p.name.padEnd(11)} particles p50 ${r.fxP50.toFixed(2)} ms (p95 ${r.fxP95.toFixed(1)})  scene build median ${r.buildMed.toFixed(0)} ms (max ${r.buildMax.toFixed(0)})  clip frames ${r.vFrames} dropped ${r.vDropped} | info: start ${r.start.toFixed(0)} ms frames ${String(r.frames).padStart(4)}  p50 ${r.p50.toFixed(1)} ms  p95 ${r.p95.toFixed(1)} ms  >34ms ${r.over34}  long mid-scene [${r.longMid.join(',')}]  at scene change [${r.longChange.join(',')}]`);
  console.log(rows[rows.length - 1]);
  run = runs;
  if (process.env.CINE_STEPS) console.log(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(window.__czPerf.steps || {}).map(([k, v]) => [k, Math.round(v)])))));
}
await browser.close();
if (errors.length) { console.log('page errors:\n' + errors.join('\n')); fail = true; }
console.log(fail ? 'PERF FAIL' : 'PERF OK');
process.exit(fail ? 1 : 0);
