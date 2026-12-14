// tools/casino/cinema/render.mjs: renders casino cutscenes to MP4, ON THE WINDOWS PC.
//   node render.mjs <webroot> <outdir> <id,id,...|all> [--fps 60] [--workers 3] [--sub 8] [--only-frames t1,t2]
// Serves <webroot> (a mirror of the repo bits stage.html needs, plus art/), opens stage.html
// in Playwright's Chromium on the GPU (ANGLE D3D11), screenshots every frame, then
// ffmpeg (C:\cinema\ffmpeg) encodes <id>.mp4 (H.264 High, yuv420p, faststart), a poster
// <id>.jpg and, for scenes with name anchors, <id>.json (per-frame anchor tracks).
import { createRequire } from 'module';
import fs from 'fs'; import path from 'path'; import http from 'http'; import { execFileSync } from 'child_process';
const require = createRequire('C:/casino-anim-pw/package.json');
const { chromium } = require('playwright');
const [root, outdir, idsArg] = process.argv.slice(2);
const opt = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const fps = Number(opt('--fps', 60)), workers = Number(opt('--workers', 3)), sub = Number(opt('--sub', 8));
const only = opt('--only-frames', '');
const FF = 'C:/cinema/ffmpeg/bin/ffmpeg.exe';
fs.mkdirSync(outdir, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); });
}).listen(0, '127.0.0.1');
await new Promise(r => srv.on('listening', r));
const base = `http://127.0.0.1:${srv.address().port}/tools/casino/cinema/stage.html?sub=${sub}`;
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
async function open() {
  const page = await browser.newPage({ viewport: { width: 720, height: 1280 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error('pageerror', e.message));
  page.on('console', m => { if (m.type() === 'error') console.error('console', m.text()); });
  await page.goto(base); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  return page;
}
const probe = await open();
const ids = idsArg === 'all' ? await probe.evaluate(() => window.__ids()) : idsArg.split(',');
for (const id of ids) {
  const t0 = Date.now();
  const meta = await probe.evaluate(id => window.__load(id), id);
  const dir = path.join(outdir, id + '-frames'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const times = only ? only.split(',').map(Number) : Array.from({ length: Math.round(meta.dur * fps) }, (_, i) => i / fps);
  if (!only) times.push(meta.poster);
  let next = 0;
  const pages = [probe, ...await Promise.all(Array.from({ length: workers - 1 }, open))];
  await Promise.all(pages.slice(1).map(p => p.evaluate(id => window.__load(id), id)));
  await Promise.all(pages.map(async p => {
    for (;;) {
      const j = next++; if (j >= times.length) return;
      await p.evaluate(t => window.__seek(t), times[j]);
      const name = only ? `t${times[j].toFixed(2)}.jpg` : (j === times.length - 1 ? 'poster.png' : `f${String(j).padStart(5, '0')}.jpg`);
      await p.screenshot({ path: path.join(dir, name), type: name.endsWith('.png') ? 'png' : 'jpeg', ...(name.endsWith('.png') ? {} : { quality: 95 }) });
    }
  }));
  for (const p of pages.slice(1)) await p.close();
  if (!only) {
    if (meta.anchors) {
      const a = {};
      for (let j = 0; j < times.length - 1; j++) {
        const fr = await probe.evaluate(t => window.__anchors(t), times[j]);
        for (const [k, v] of Object.entries(fr)) (a[k] ||= []).push(v);
      }
      fs.writeFileSync(path.join(outdir, id + '.json'), JSON.stringify({ fps, w: 720, h: 1280, loop: meta.loop, poster: meta.poster, a }));
    }
    const crf = String(opt('--crf', 23));
    execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, 'f%05d.jpg'),
      '-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', String(fps), '-bf', '2',
      '-movflags', '+faststart', '-an', path.join(outdir, id + '.mp4')]);
    execFileSync(FF, ['-y', '-loglevel', 'error', '-i', path.join(dir, 'poster.png'), '-vf', 'scale=540:960', '-q:v', '4', path.join(outdir, id + '.jpg')]);
    fs.rmSync(dir, { recursive: true, force: true });
    const kb = Math.round(fs.statSync(path.join(outdir, id + '.mp4')).size / 1024);
    console.log(`${id}: ${times.length - 1} frames, ${meta.dur}s${meta.loop ? ' loop' : ''}, ${kb} KB, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  } else console.log(`${id}: ${times.length} stills in ${dir}`);
}
await browser.close(); srv.close();
