// tools/casino/cine/raceframes.mjs: stills of the Picky Downs broadcast from race-harness.html (no server needed).
//   PW_WS=ws://127.0.0.1:4051/ node tools/casino/cine/raceframes.mjs <outdir> --base http://127.0.0.1:8811/ [--w 344] [--photo]
import { mkdirSync } from 'node:fs';
import { chromium } from '../e2e/node_modules/playwright/index.mjs';
const args = process.argv.slice(2), out = args[0];
const opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; };
mkdirSync(out, { recursive: true });
const browser = process.env.PW_WS ? await chromium.connect(process.env.PW_WS) : await chromium.launch();
const w = Number(opt('--w', 344));
const page = await (await browser.newContext({ viewport: { width: w + 16, height: 600 }, deviceScaleFactor: 2 })).newPage();
page.on('pageerror', e => console.log('PAGEERROR', String(e)));
await page.goto(opt('--base', 'http://127.0.0.1:8811/') + 'tools/casino/cine/race-harness.html');
await page.waitForFunction(() => window.ready);
const info = await page.evaluate(([w, photo]) => window.setup(w, 7, [3, 1, 5, 2, 6, 4], photo), [w, args.includes('--photo')]);
console.log(JSON.stringify(info));
const times = (opt('--t', '') || '').split(',').filter(Boolean).map(Number);
const shots = times.length ? times.map(t => ['race', t]) : [['parade', 3], ['parade', 9], ['race', 1.2], ['race', 3.6], ['race', 4.5], ['race', 6], ['race', 14], ['race', 24], ['race', 32], ['race', 42], ['race', 50],
  ['race', 4.2 + info.t0 - 0.5], ['race', 4.2 + info.t0 + 0.6], ['race', 4.2 + info.t0 + 1.6], ['race', 4.2 + info.total - 0.2]];
for (const [scene, t] of shots) {
  const ms = await page.evaluate(([s, t]) => { const a = performance.now(); window.show(s, t); return performance.now() - a; }, [scene, t]);
  await page.locator('canvas').screenshot({ path: `${out}/${scene}-${t.toFixed(1)}.png` });
  console.log(scene, t.toFixed(1), `${ms.toFixed(0)}ms to simulate`);
}
await browser.close();
