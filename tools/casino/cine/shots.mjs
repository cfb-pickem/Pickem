// tools/casino/cine/shots.mjs: capture frames of every casino cinematic scene.
//
//   node tools/casino/cine/shots.mjs <outdir> [--base http://127.0.0.1:8797/] [--only id,id]
//
// Serve the repo root first (python3 -m http.server 8797). For each scene it pauses
// every animation at 15%, 45%, 80% and 100% of the scene and screenshots a phone
// (390x844) and a desktop (1280x800) viewport, plus a reduced-motion still.
import { mkdirSync } from 'node:fs';
const PW = process.env.PLAYWRIGHT_MJS || 'playwright';
const { chromium } = await import(PW);

const argv = process.argv.slice(2);
const out = argv[0] || '/tmp/cine-shots';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const base = arg('--base', 'http://127.0.0.1:8797/');
const only = arg('--only', '');
const views = (arg('--views', 'phone,desktop')).split(',');
mkdirSync(out, { recursive: true });

const VIEW = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
// PW_CHANNEL=msedge: a browser that plays H.264 (Playwright's own Chromium can't, so the clips fall back to posters)
const launchOpts = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};
const browser = process.env.PW_WS
  ? await chromium.connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify(launchOpts) } })
  : await chromium.launch(launchOpts);
// Pause everything at t ms: CSS/Web Animations, and every clip seeked to the same moment.
const freeze = (page, t) => page.evaluate(async t => {
  document.getAnimations().forEach(a => { a.pause(); a.currentTime = t; });
  await Promise.all([...document.querySelectorAll('video')].map(v => new Promise(res => {
    v.pause(); const to = Math.min(t / 1000, (v.duration || 1e9) - .02);
    if (Math.abs(v.currentTime - to) < .01) return res();
    v.addEventListener('seeked', res, { once: true }); setTimeout(res, 1500); v.currentTime = to;
  })));
}, t);
const errors = [];
for (const vname of views) {
  for (const motion of ['no-preference', 'reduce']) {
    if (motion === 'reduce' && vname !== 'phone') continue;
    const page = await browser.newPage({ viewport: VIEW[vname], reducedMotion: motion });
    page.on('pageerror', e => errors.push(`${vname}: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`${vname}: ${m.text()}`); });
    await page.goto(base + 'tools/casino/cine/harness.html');
    await page.waitForFunction(() => window.ready);
    const idx = await page.evaluate(() => window.cineIndex());
    for (const s of idx) {
      if (only && !only.split(',').includes(s.id)) continue;
      await page.evaluate(([l, i]) => window.playScene(l, i), [s.list, s.i]);
      await page.waitForTimeout(1200);   // the clip's first frame is up
      await page.evaluate(() => Promise.all([...document.images].map(im => im.decode().catch(() => {}))));
      const dur = s.ms || 3000;
      const fr = motion === 'reduce' ? [1] : [0.15, 0.45, 0.8, 1];
      for (const f of fr) {
        await freeze(page, dur * f);
        await page.waitForTimeout(60);
        await page.screenshot({ path: `${out}/${s.list}-${String(s.i).padStart(2, '0')}-${s.id}-${vname}${motion === 'reduce' ? '-still' : '-' + Math.round(f * 100)}.png` });
      }
    }
    if (!only) {
      for (const [name, fn] of [['coronation', 'playCoronation()'], ['diamond', "playDiamond('diamond')"], ['black', "playDiamond('black')"]]) {
        await page.goto(base + 'tools/casino/cine/harness.html');
        await page.waitForFunction(() => window.ready);
        await page.evaluate(fn);
        for (const t of motion === 'reduce' ? [3000] : [800, 2600, 7200]) {
          await freeze(page, t);
          await page.waitForTimeout(60);
          await page.screenshot({ path: `${out}/zz-${name}-${vname}-${motion === 'reduce' ? 'still' : t}.png` });
        }
      }
    }
    await page.close();
  }
}
await browser.close();
console.log(errors.length ? 'ERRORS\n' + [...new Set(errors)].join('\n') : 'no page errors');
