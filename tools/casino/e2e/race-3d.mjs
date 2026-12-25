// tools/casino/e2e/race-3d.mjs: the 3D Picky Downs with two phones and a desktop at the public table (LOCAL stack only).
//   PW_WS=ws://127.0.0.1:3999/ node tools/casino/e2e/race-3d.mjs local --base $BASE --shots /tmp/shots
// The same running order on every screen at the same moment, through a reload, a dropped connection and a lost GPU;
// the camera buttons; the same finish; no page errors. Needs a real GPU (here or behind PW_WS): without one the page
// correctly shows the flat picture and this fails. Run it alone, other race tests use the same table.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, log } from './lib.mjs';
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
if (process.argv[2] !== 'local') { console.error('local only'); process.exit(2); }
const out = arg('--shots') || '/tmp/casino-race-3d'; mkdirSync(out, { recursive: true });
const cfg = config('local', arg('--base')); cfg.teamBase = 2900;
const args = ['--enable-gpu', '--ignore-gpu-blocklist'];
const b = process.env.PW_WS ? await chromium.connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify({ args: ['--use-angle=d3d11', ...args] }) } })
  : await chromium.launch({ args: ['--use-angle=metal', ...args] });
const sleep = ms => new Promise(r => setTimeout(r, ms)); let ok = true; const check = (c, m) => { log(c ? 'PASS' : 'FAIL', m); if (!c) ok = false; };
const order = p => p.evaluate(() => [...document.querySelectorAll('.chr-lead .chr-lp')].map(e => [parseFloat(getComputedStyle(e).getPropertyValue('--r')), e.querySelector('.chr-sw,.chr-num')?.textContent.trim()]).sort((a, b) => a[0] - b[0]).map(x => x[1]).join(''));
try {
  const ps = []; for (const [i, vp] of ['iphone', 'iphone', 'desktop'].entries()) {
    const u = await makeUser(cfg, 91 + i), { page, ctx } = await newContext(b, vp); await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'casino.html#racing'); await page.getByTestId('casino-welcome-ok').click({ timeout: 20000 }); await page.getByTestId('casino-daily-later').click({ timeout: 2500 }).catch(() => {});
    await page.getByTestId('casino-tab-racing').click(); await page.getByTestId('race-join').click(); await page.getByTestId('race-horse-1').waitFor({ timeout: 15000 }); ps.push({ page, ctx, u });
  }
  await sleep(1500);
  await Promise.all(ps.map(async ({ page }, i) => { await page.getByTestId(`race-horse-${i + 1}`).click(); await page.getByTestId('race-add').click(); await page.getByTestId('race-ticket-0').waitFor({ timeout: 8000 }); }));
  for (const { page } of ps) await page.getByTestId('race-go').click();
  await ps[0].page.waitForFunction(() => /LIVE/.test(document.querySelector('.chr-status').textContent), null, { timeout: 45000 }); const t0 = Date.now(); const at = s => sleep(Math.max(0, t0 + s * 1000 - Date.now()));
  await at(12); await ps[1].page.getByTestId('race-cam-jockey').click(); await ps[2].page.getByTestId('race-cam-blimp').click();
  await at(3);   // they were down at the horses and the slip when it went off
  for (const [i, p] of ps.entries()) { const [top, tabs, bottom, h] = await p.page.evaluate(() => { const r = document.querySelector('.chr-screen').getBoundingClientRect(); return [r.top, document.querySelector('.cz-tabs').getBoundingClientRect().bottom, r.bottom, innerHeight]; }); check(top >= tabs - 2 && bottom <= h, `screen ${i} is brought to the race (${Math.round(top)} under ${Math.round(tabs)})`); }
  check(await ps[0].page.evaluate(() => /is-3d/.test(document.querySelector('.chr-wrap').className)), 'the 3D picture is up');
  await at(18); let o = await Promise.all(ps.map(p => order(p.page))); check(new Set(o).size === 1 && o[0].length === 6, `same running order on all three: ${o}`);
  await Promise.all(ps.map((p, i) => p.page.screenshot({ path: `${out}/a${i}.png` })));
  await at(21); await ps[0].page.reload(); await ps[1].ctx.setOffline(true);
  await at(27); await ps[1].ctx.setOffline(false);
  await at(29); check(await ps[0].page.evaluate(() => /is-race/.test(document.querySelector('.chr-wrap')?.className || '')), 'reloaded mid race: back in the live race');
  await at(32); await Promise.all(ps.map((p, i) => p.page.screenshot({ path: `${out}/b${i}.png` })));
  await ps[2].page.evaluate(() => document.querySelector('.chr-gl').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await at(34); check(await ps[2].page.evaluate(() => !/is-3d/.test(document.querySelector('.chr-wrap').className)), 'lost GPU: the flat picture takes over'); await ps[2].page.screenshot({ path: `${out}/c2.png` });
  const lost = Date.now(); check(await ps[2].page.waitForFunction(() => /is-3d/.test(document.querySelector('.chr-wrap').className), null, { timeout: 14000 }).then(() => true, () => false), `then the 3D one comes back (${Date.now() - lost} ms later)`); await at(41);
  for (let k = 0; k < 4; k++) { o = await Promise.all(ps.map(p => order(p.page))); if (new Set(o).size === 1) break; await sleep(600); }   // two horses may be changing places just then
  check(new Set(o).size === 1 && o[0].length === 6, `same order after a reload, a dropped line and a lost GPU: ${o}`);
  for (const p of ps) await p.page.waitForFunction(() => document.querySelector('.chr-wrap')?.dataset.finalRace, null, { timeout: 45000 });
  await sleep(800); const f = await Promise.all(ps.map(p => p.page.evaluate(() => document.querySelector('.chr-wrap').dataset.finalOrder))); check(new Set(f).size === 1, `same finish: ${f[0]}`);
  await Promise.all(ps.map((p, i) => p.page.screenshot({ path: `${out}/d${i}.png` })));
  for (const [i, p] of ps.entries()) { const e = p.page._errors.filter(e => !/Failed to load resource|WebSocket|ERR_INTERNET|fetch/i.test(e)); check(!e.length, `no errors on ${i} ${e.join('|').slice(0, 300)}`); }
} catch (e) { ok = false; console.error(e); } finally { await cleanup(cfg).catch(() => {}); await b.close(); }
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
