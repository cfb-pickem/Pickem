// tools/casino/cine/downsframes.mjs: the 3D race at fixed moments, no server (downs3d-harness.html). Needs a real GPU, here
// (Chromium on Metal) or behind PW_WS (the PC).
//   node tools/casino/cine/downsframes.mjs <outdir> [--base http://127.0.0.1:8811/] [--only gate,turn] [--film gate:0:4,race:0:12 --fps 30] [--w 375] [--bench]
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from '../e2e/node_modules/playwright/index.js';
const args = process.argv.slice(2), dir = args[0], opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
const ROOT = opt('--root', join(dirname(fileURLToPath(import.meta.url)), '../../..')); mkdirSync(dir, { recursive: true });
const TYPE = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.webp': 'image/webp', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg' };
let base = opt('--base', ''), srv; const HARNESS = join(dirname(fileURLToPath(import.meta.url)), 'downs3d-harness.html');
if (!base) { srv = createServer(async (q, r) => { const p = decodeURIComponent(q.url.split('?')[0]); try { const b = await readFile(p.endsWith('downs3d-harness.html') ? HARNESS : join(ROOT, p)); r.writeHead(200, { 'content-type': TYPE[extname(p)] || 'text/plain', 'cache-control': 'no-store' }); r.end(b); } catch { r.writeHead(404); r.end(); } }); await new Promise(f => srv.listen(Number(opt('--port', 0)), '127.0.0.1', f)); base = `http://127.0.0.1:${srv.address().port}/`; }
const engine = opt('--engine', 'chromium'), gpu = ['--enable-gpu', '--ignore-gpu-blocklist'];
const b = process.env.PW_WS ? await pw[engine].connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify({ args: ['--use-angle=d3d11', ...gpu] }) } }) : await pw[engine].launch(engine === 'chromium' ? { args: ['--use-angle=metal', ...gpu] } : {});
const w = Number(opt('--w', 375)), page = await (await b.newContext({ viewport: { width: w, height: Number(opt('--h', 700)) }, deviceScaleFactor: Number(opt('--dpr', 2)) })).newPage();
page.on('pageerror', e => console.log('PAGEERROR', String(e))); page.on('console', m => /error|warn/.test(m.type()) && console.log(m.type(), m.text().slice(0, 300)));
await page.goto(base + 'tools/casino/cine/downs3d-harness.html'); await page.waitForFunction(() => window.ready);
if (args.includes('--nohud')) await page.evaluate(() => { window.noHud = true; });
// name: [setup, scene, second]
const M = {
  parade: [{ sky: 'gold' }, 'parade', 10], paradewide: [{ sky: 'day' }, 'parade', 23], post: [{ sky: 'day' }, 'post', 5], load: [{ sky: 'day' }, 'gate', 1.3], stall: [{ sky: 'day' }, 'gate', 2.9], flag: [{ sky: 'gold' }, 'gate', 4.4], break: [{ sky: 'day' }, 'race', 1.5],
  car: [{ sky: 'day' }, 'race', 6], heli: [{ sky: 'gold' }, 'race', 11.4], front: [{ sky: 'day' }, 'race', 16.5], turn: [{ sky: 'gold' }, 'race', 22], car2: [{ sky: 'snow' }, 'race', 28], head: [{ sky: 'day' }, 'race', 34.5],
  drive: [{ sky: 'day' }, 'race', 40], drivenight: [{ sky: 'night' }, 'race', 40], wire: [{ sky: 'gold' }, 'race', 'wire'], out: [{ sky: 'day' }, 'race', 'out'], photo: [{ sky: 'day', photo: true }, 'race', 'photo'],
  mine: [{ sky: 'day', cam: 'horse' }, 'race', 14], jockey: [{ sky: 'day', cam: 'jockey' }, 'race', 14], blimp: [{ sky: 'gold', cam: 'blimp' }, 'race', 14], snownight: [{ sky: 'snownight' }, 'race', 7], pullup: [{ sky: 'gold' }, 'final', 1.7], circle: [{ sky: 'gold' }, 'final', 5], winner: [{ sky: 'day' }, 'final', 12],
};
const only = opt('--only', ''), names = opt('--film', '') ? [] : only ? only.split(',') : Object.keys(M); let last = '';
const save = (f, d) => writeFileSync(join(dir, f), Buffer.from(d.split(',')[1], 'base64'));
const setup = async o => { o = { w, q: Number(opt('--q', 1)), ...o }; const k = JSON.stringify(o); if (k !== last) { last = k; setup.info = await page.evaluate(o => window.setup(o), o); } return setup.info; };
for (const n of names) {
  const [o, scene, t] = M[n], i = await setup({ ...o, ...(opt('--sky', '') ? { sky: opt('--sky') } : {}) });
  const T = t === 'wire' ? i.wire ?? i.t0 : t === 'out' ? i.total - 0.3 : t === 'photo' ? (i.wire ?? i.t0) + 1.5 : t;
  if (args.includes('--bench')) console.log(n, JSON.stringify(await page.evaluate(([s, t]) => window.bench(s, t), [scene, T])));
  else save(`${n}.jpg`, await page.evaluate(([s, t]) => window.shot(s, t), [scene, T]));
}
for (const f of (opt('--film', '') || '').split(',').filter(Boolean)) {   // name:from:to = that shot's sky and camera, a frame every 1/fps
  const [n, a, z] = f.split(':'), [o, scene] = M[n], fps = Number(opt('--fps', 30)), sub = join(dir, `${n}-${a}`); mkdirSync(sub, { recursive: true }); await setup({ ...o, ...(opt('--sky', '') ? { sky: opt('--sky') } : {}) });
  for (let k = 0, t = Number(a); t < Number(z); k++, t += 1 / fps) save(`${n}-${a}/${String(k).padStart(4, '0')}.jpg`, await page.evaluate(([s, t, w]) => window.shot(s, t, { warm: w, q: 0.9 }), [scene, t, k ? 1 / fps - 1e-4 : 1.6]));
}
console.log(JSON.stringify(setup.info || {}), 'build', await page.evaluate(() => Math.round(window.buildMs || 0)), 'ms'); await b.close(); srv && srv.close();
