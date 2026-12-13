// tools/bowlmania/e2e/ats-mobile.e2e.mjs: Bowl Mania against the spread, on an iPhone viewport.
//
// No Supabase stack: every request to the project is answered in-browser from board JSON that
// the REAL migrations produced on a throwaway Postgres (e2e/ats-fixture.sql via run.sh), and
// nothing reaches production (unknown calls get an empty 200). Run by ats-mobile.sh, which builds
// the fixtures and runs this on the Windows PC (the Mac is memory-tight).
//
//   node ats-mobile.e2e.mjs --site DIR --fixtures boards.json [--shots DIR]
//
// Checks: ATS rules text + noon-day-before lock, the buy-in notice (pay Clam), the line on every
// card ("Texas State -3.5", per-side +/-), "not final" vs "locked" labels, an ATS final
// ("covered"), a TBD card with no line, a pick on an unlocked line (toast says it's graded on the
// locked line), the standings chips with lines, no paid toggle, no sideways scroll, no page errors.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices } from 'playwright';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const SITE = path.resolve(arg('--site', '.'));
const BOARDS = JSON.parse(fs.readFileSync(arg('--fixtures', 'boards.json'), 'utf8'));
const SHOTS = arg('--shots');
const PROJECT = 'https://vopdioszofwdkwnujtiq.supabase.co';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json' };

const server = http.createServer((q, r) => {
  const p = path.join(SITE, decodeURIComponent(q.url.split('?')[0]));
  if (!p.startsWith(SITE)) { r.writeHead(403); return r.end(); }
  fs.readFile(p, (e, b) => {
    if (e) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    r.end(b);
  });
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const results = [];
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); console.log('PASS', what); }
  catch (e) { results.push(['FAIL', what]); console.log('FAIL', what, '::', String(e?.message || e).split('\n')[0]); }
}

async function open(browser, boardName) {
  const ctx = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await ctx.newPage();
  const state = { board: BOARDS[boardName], picks: [] };
  page._errors = [];
  page.on('pageerror', e => page._errors.push(String(e)));
  // Fonts are decoration; keep the run offline.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.route(`${PROJECT}/**`, async route => {
    const u = route.request().url();
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.includes('/rpc/bowlmania_board')) return json(state.board);
    if (u.includes('/rpc/bowlmania_pick')) {
      const b = JSON.parse(route.request().postData() || '{}');
      state.picks.push(b);
      state.board = BOARDS.picked;
      return json({ ok: true, game_id: b.p_game_id, pick: b.p_pick, line: -11.5, line_locked: false });
    }
    if (u.includes('/rpc/bowlmania_status')) return json({ standing: 'eliminated', entered: true, open: true });
    if (u.includes('/rpc/')) return json(null);
    return json([]);
  });
  await page.goto(BASE + 'bowlmania.html');
  await page.locator('#bm-app').waitFor({ state: 'visible', timeout: 20000 });
  return { ctx, page, state };
}
const card = (page, id) => page.locator(`[data-testid="bm-game"][data-game="${id}"]`);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false }); };
const noSideways = page => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);

const browser = await chromium.launch();
try {
  const { ctx, page, state } = await open(browser, 'entered');

  await step('rules: against the spread, line locks noon CT the day before, graded on the locked line', async () => {
    const t = await page.getByTestId('bm-rules').textContent();
    must(/against the spread/.test(t) && /noon CT the day before/.test(t) && /graded against the locked line/.test(t), t);
    must(!/straight up/i.test(t), 'still says straight up');
  });

  await step('open game: "North Texas -11.5", per-side numbers, line marked not final with its lock time', async () => {
    const c = card(page, 9301);
    const sp = c.getByTestId('bm-spread');
    must((await sp.getAttribute('data-line-state')) === 'open', 'state');
    const t = (await sp.textContent()).trim();
    must(t.startsWith('North Texas -11.5') && /Not final · locks \w{3} \d+\/\d+ noon CT/.test(t), t);
    const sides = await c.getByTestId('bm-side-spread').allTextContents();
    must(sides.join(',') === '+11.5,-11.5', sides.join(','));
    await c.scrollIntoViewIfNeeded();
    await shot(page, '1-open-line');
  });

  await step('game past noon-day-before: "Texas State -3.5", Line locked, still pickable until kickoff', async () => {
    const c = card(page, 9302);
    const t = (await c.getByTestId('bm-spread').textContent()).trim();
    must(t === 'Texas State -3.5Line locked', t);
    must(await c.locator('[data-testid="bm-pick"]:not([disabled])').count() === 2, 'not pickable');
    await c.scrollIntoViewIfNeeded();
    await shot(page, '2-locked-line');
  });

  await step('final graded ATS: Alabama won 20-17 at -6.5, Cincinnati covered, my Alabama pick lost', async () => {
    const c = card(page, 9303);
    must((await c.getAttribute('class')).includes('is-lost'), 'card not marked lost');
    must((await c.getByTestId('bm-line').textContent()).includes('Cincinnati covered'), 'no covered line');
    must((await c.getByTestId('bm-spread').textContent()).trim() === 'Alabama -6.5Line locked', 'spread');
    await c.scrollIntoViewIfNeeded();
    await shot(page, '3-final-ats');
  });

  await step('under way: "Illinois -6.5" locked, picks closed', async () => {
    const c = card(page, 9305);
    must((await c.getByTestId('bm-spread').textContent()).trim() === 'Illinois -6.5Line locked', 'spread');
    must(await c.locator('[data-testid="bm-pick"]:not([disabled])').count() === 0, 'still pickable');
  });

  await step('TBD bowl: no line row, Matchup TBD', async () => {
    const c = card(page, 9304);
    must(await c.getByTestId('bm-spread').count() === 0, 'line row on a TBD game');
    must((await c.textContent()).includes('Matchup TBD'), 'chip');
  });

  await step('pick before the line locks: Buffalo +11.5, toast says graded on the line that locks', async () => {
    const c = card(page, 9301);
    await c.locator('[data-testid="bm-pick"][data-team="Buffalo"]').click();
    const toast = page.locator('#bm-toast');
    await toast.waitFor({ state: 'visible' });
    const t = await toast.textContent();
    must(/^Buffalo \+11\.5 for now\. Graded on the line that locks \w{3} \d+\/\d+ noon CT\.$/.test(t), t);
    must(state.picks.length === 1 && state.picks[0].p_pick === 'Buffalo', 'rpc');
    await page.waitForFunction(() => document.querySelector('[data-game="9301"] [data-team="Buffalo"]')?.getAttribute('aria-pressed') === 'true');
    await shot(page, '4-picked-toast');
  });

  await step('standings: picks with their lines, no paid column', async () => {
    await page.getByTestId('bm-tab-standings').click();
    await page.getByTestId('bm-standings').waitFor();
    must(await page.locator('[data-testid="bm-paid-toggle"]').count() === 0, 'paid toggle');
    must((await page.locator('.bm-table thead th').count()) === 5, 'columns');
    await page.locator('[data-testid="bm-standing"][data-team="4"]').click();
    const chips = await page.locator('[data-testid="bm-standing"][data-team="4"] + tr [data-testid="bm-pchip-pick"]').allTextContents();
    must(chips.includes('Cincinnati +6.5') && chips.includes('Illinois -6.5'), chips.join(' | '));
    must(!chips.some(c => c.startsWith('North Texas')), 'open pick leaked');
    await shot(page, '5-standings');
  });

  await step('every team button fits its name, number and score (motion off)', async () => {
    await page.getByTestId('bm-tab-picks').click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    const over = await page.evaluate(() => [...document.querySelectorAll('.bm-team')]
      .filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent.trim()));
    must(!over.length, 'overflowing: ' + over.join(' | '));
    await card(page, 9303).scrollIntoViewIfNeeded();
    await shot(page, '3b-final-at-rest');
  });

  await step('no sideways scroll, no page errors', async () => {
    must(await noSideways(page), 'sideways scroll');
    must(!page._errors.length, page._errors.join(' | '));
  });
  await ctx.close();

  const j = await open(browser, 'joinable');
  await step('join notice: pay Clam, no payment tracking', async () => {
    const t = (await j.page.getByTestId('bm-buyin').textContent()).trim();
    must(t.startsWith('$30 buy-in, pay Clam before joining, winner take all.'), t);
    must((await j.page.locator('.bm-ack').textContent()).includes("I've paid Clam the $30 buy-in."), 'ack');
    must(!/Charlie/.test(await j.page.locator('#bm-join').textContent()), 'Charlie named');
    must(await noSideways(j.page), 'sideways scroll');
    await shot(j.page, '6-join');
  });
  await j.ctx.close();
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter(r => r[0] === 'FAIL');
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
