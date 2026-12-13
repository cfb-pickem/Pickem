// Frame renderer for the holiday videos, run ON THE WINDOWS PC (the Mac is memory-tight): Playwright's Chromium
// loads scene.html (all art inline, GSAP timeline paused), and for every frame calls window.__seek(t) and takes a
// JPEG screenshot. Deterministic: nothing in the scene reads the clock.
//   node render_pc.mjs <scene.html> <outdir> <fps> <dur> [workers] [--times t1,t2,...]
// The Playwright install is C:\casino-anim-pw (playwright 1.59, its Chromium).
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
const require = createRequire('C:/casino-anim-pw/package.json');
const { chromium } = require('playwright');

const [scene, outdir, fpsS, durS, workersS] = process.argv.slice(2);
const fps = Number(fpsS), dur = Number(durS), workers = Number(workersS || 4);
const ti = process.argv.indexOf('--times');
let times = ti > 0 ? process.argv[ti + 1].split(',').map(Number) : null;
fs.mkdirSync(outdir, { recursive: true });
const frames = times ? times.map((t, i) => ({ i, t })) : Array.from({ length: Math.round(dur * fps) }, (_, i) => ({ i, t: i / fps }));
const name = f => path.join(outdir, times ? `t${f.t.toFixed(2)}.jpg` : `f${String(f.i).padStart(5, '0')}.jpg`);

const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
const t0 = Date.now();
let done = 0;
async function work(k) {
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error('pageerror', e.message));
  await page.goto(pathToFileURL(path.resolve(scene)).href);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  for (let j = k; j < frames.length; j += workers) {
    const f = frames[j];
    await page.evaluate(t => window.__seek(t), f.t);
    await page.screenshot({ path: name(f), type: 'jpeg', quality: 93 });
    if (++done % 60 === 0) console.log(`${done}/${frames.length} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  await page.close();
}
await Promise.all(Array.from({ length: Math.min(workers, frames.length) }, (_, k) => work(k)));
await browser.close();
console.log(`DONE ${frames.length} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
