// tools/casino/e2e/tap-zoom.mjs: two quick taps on a bet chip on a phone are two
// chips (+100 +100 = +200), not Safari's double-tap zoom (2026-12-12).
//
//   node tools/casino/e2e/tap-zoom.mjs
//
// Hermetic: serves the repo itself, builds a page from casino.html's own <style>
// block, and mounts the real bet picker (js/casino/ui.js). No Supabase, no users.
// Runs on an iPhone viewport with touch in WebKit (Safari's engine) and Chromium.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, devices } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const casinoCss = readFileSync(join(root, 'casino.html'), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
const HARNESS = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<style>${casinoCss}</style></head>
<body data-page="casino"><div class="cz-wrap"><div class="cz-panel"><div id="bet"></div></div></div>
<script type="module">
  import { betInput } from './js/casino/ui.js';
  const casino = { balance: () => 100000, maxBet: () => 50000, room: () => '', toast() {} };
  window.bet = betInput(document.getElementById('bet'), casino, { initial: 100 });
  window.ready = true;
</script></body></html>`;

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/__tap.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(HARNESS); }
  const file = join(root, path);
  if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const results = [];
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await type.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ ...devices['iPhone 14'] });
    const page = await ctx.newPage();
    await page.goto(base + '/__tap.html');
    await page.waitForFunction(() => window.ready);
    const chip = page.locator('.cbet-chip[data-v="100"]');

    const ta = await page.evaluate(() => [document.documentElement, document.body, document.querySelector('.cbet-chip'),
      document.querySelector('.cbet-mini'), document.querySelector('.cbet-input')].map(e => getComputedStyle(e).touchAction));
    must(ta.every(v => v === 'manipulation'), `touch-action html/body/chip/button/input = ${ta.join(', ')}`);

    // Raw touches at the chip's centre, back to back: well inside the ~300 ms
    // window where Safari would read them as a double tap.
    const box = await chip.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const t0 = Date.now();
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    const gap = Date.now() - t0;
    // WebKit is iPhone Safari's engine and taps back to back; headless Chromium
    // waits a frame per tap (~250 ms), so it only checks the count.
    if (name === 'webkit') must(gap < 300, `taps took ${gap} ms, not a double tap`);
    const v = await page.evaluate(() => window.bet.value);
    must(v === 300, `two quick taps on +100 from 100 gave ${v}, want 300`);
    const scale = await page.evaluate(() => window.visualViewport?.scale ?? 1);
    must(scale === 1, `page zoomed to ${scale} after the double tap`);

    const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.cbet-input')).fontSize));
    must(fs >= 16, `bet box font ${fs}px < 16px (iOS zooms on focus)`);
    results.push(['PASS', `[${name}] double tap = 2 chips (${gap} ms), touch-action manipulation, bet box ${fs}px`]);
  } catch (e) {
    results.push(['FAIL', `[${name}] ${e.message}`]);
  } finally {
    await browser.close();
  }
}
server.close();
for (const r of results) console.log(...r);
process.exit(results.some(r => r[0] === 'FAIL') ? 1 : 0);
