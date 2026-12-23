// tools/casino/e2e/leaderboard.mjs: the public Leaderboard tab, desktop + iPhone.
//
//   node tools/casino/e2e/leaderboard.mjs local [--base URL] [--team-base 2800] [--shots DIR]
//   node tools/casino/e2e/leaderboard.mjs prod  [--base URL]
//
// local: stages balances, a refill and a crowning through psql on the throwaway
//        stack, then checks the rows, the ranking, the live refresh and the lord mark.
// prod:  no staging and NEVER a crowning (the crown is once ever): two fresh test
//        players (10,000 each) must show up on the board exactly as the RPC says.
// Every user it makes (and, locally, the lord row it crowned) is removed at the end.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', target === 'local' ? 2800 : 9300));
const LOCAL = target === 'local';
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => { if (!LOCAL) throw new Error('psql is local-only'); return execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim(); };
const setBal = (u, v) => psql(`select casino_apply('${u.id}','test',${v}-(select balance from casino_wallets where user_id='${u.id}'),'{"e2e":"leaderboard"}'::jsonb)`);
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const fmt = n => Number(n).toLocaleString('en-US');

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
// Everything the public board may say about a player (diamond, tier and plays since the Diamond tiers), and nothing else.
const PUBLIC = 'balance,biggest_win,broke,commissioner,diamond,is_lord,is_me,name,peak,plays,progress,rank,team_id,tier';
const row = (page, u) => page.locator(`[data-testid="leaderboard-row"][data-team-id="${u.team_id}"]`);
const rowText = async (page, u, id) => (await row(page, u).getByTestId(id).textContent()).trim();

async function openBoard(browser, vp, u) {
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html');  // no hash: the Leaderboard is the default tab
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await row(page, u).waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}

let A, B, T, crowned = false;
const browser = await launch();
try {
  if (LOCAL && psql('select count(*) from casino_lord') !== '0') {
    log('local stack already has a lord; removing it from the LOCAL stack');
    psql('delete from casino_lord');
  }
  A = await makeUser(cfg, 1);
  B = await makeUser(cfg, 2);
  // Wallets first (casino_enter), then stage.
  for (const u of [A, B]) await rpcAs(cfg, await session(cfg, u), 'casino_enter');
  if (LOCAL) {
    setBal(A, 250000);
    setBal(B, 0);
    await rpcAs(cfg, await session(cfg, B), 'casino_broke', { p_phrase: 'Chuck P is the smartest CFB Genius I have ever met' });
    // T ties B at 1,000 with a higher peak (20,000): same rank, listed first.
    T = await makeUser(cfg, 3);
    await rpcAs(cfg, await session(cfg, T), 'casino_enter');
    setBal(T, 20000);
    setBal(T, 1000);
  }

  for (const vp of ['desktop', 'iphone']) {
    await step(`[${vp}] the Leaderboard tab sits with the game tabs, styled like them, no sideways scroll`, async () => {
      const { ctx, page } = await openBoard(browser, vp, B);
      const tabs = await page.evaluate(() => [...document.querySelectorAll('.cz-tab')].map(t => {
        const r = t.getBoundingClientRect(); const cs = getComputedStyle(t);
        return { tab: t.dataset.tab, top: Math.round(r.top), h: Math.round(r.height), right: r.right, font: cs.fontFamily, sel: t.getAttribute('aria-selected'), fits: t.scrollWidth <= t.clientWidth + 1 };
      }));
      must(tabs.length === 6 && tabs[0].tab === 'leaderboard', `Leaderboard must be the first tab: ${JSON.stringify(tabs.map(t => t.tab))}`);
      must(tabs.every(t => t.top === tabs[0].top && t.h === tabs[0].h && t.font === tabs[0].font), `tab row ${JSON.stringify(tabs)}`);
      must(tabs.every(t => t.fits), `a tab label overflows ${JSON.stringify(tabs)}`);
      must(tabs[0].sel === 'true' && new URL(page.url()).hash === '#leaderboard', 'leaderboard is the default tab (selected + hash)');
      must(tabs.every(t => t.right <= page.viewportSize().width), 'every tab inside the viewport');
      // WCAG AA: every leaderboard / feed text color against the (near-opaque) surface behind it.
      const low = await page.evaluate(() => {
        const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })
          .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
        // the surface: the nearest ancestor with a background color, composited over white (the worst photo).
        const bg = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor);
          if (c.length >= 3 && (c[3] ?? 1) > 0.5) { const a = c[3] ?? 1; return c.slice(0, 3).map(v => v * a + 255 * (1 - a)); } } return [255, 255, 255]; };
        const out = [];
        for (const el of document.querySelectorAll('.clb-updated, .clb-rule, .clb-stats span, .clb-stats b, .clb-pct, .clb-rank, .clb-name, .cz-feed h3, .cz-feed li, .cz-feed .cz-ago')) {
          if (!el.textContent.trim() || el.closest('.clb-tag')) continue;
          const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg(el));
          const r = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
          if (r < 4.5) out.push(`${el.className || el.tagName} ${r.toFixed(2)}`);
        }
        return out;
      });
      must(!low.length, `contrast under 4.5:1: ${low.join(', ')}`);
      await noHorizontalScroll(page, `${vp} leaderboard`);
      await shot(page, `leaderboard-${vp}`);
      must(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
      await ctx.close();
    });
  }

  await step('rows match the RPC: rank order, balance, peak, broke, best win, progress (public fields only)', async () => {
    const { ctx, page } = await openBoard(browser, 'iphone', B);
    const board = await rpcAs(cfg, await session(cfg, B), 'casino_leaderboard');
    for (const p of board.players) must(Object.keys(p).sort().join() === PUBLIC, `fields ${Object.keys(p).sort()}`);
    // ranked by balance; ties share a rank and sit in a stable order: higher peak, then name
    const want = [...board.players].sort((a, b) => (a.rank - b.rank) || (b.peak - a.peak) || a.name.localeCompare(b.name) || (a.team_id - b.team_id));
    const onPage = await page.$$eval('[data-testid="leaderboard-row"]', rs => rs.map(r => Number(r.dataset.teamId)));
    must(JSON.stringify(onPage) === JSON.stringify(want.map(p => p.team_id)), `order ${onPage} vs ${want.map(p => p.team_id)}`);
    // one progress format everywhere: one decimal, "<0.1%" tiny, "0%" none
    const pcts = await page.$$eval('.clb-pct', es => es.map(e => e.textContent.trim()));
    must(pcts.every(t => /^(\d{1,2}\.\d%|<0\.1%|0%|100%) to the crown$|^Crowned$|^Can't be crowned$/.test(t)), `progress formats ${pcts}`);
    for (const u of [A, B]) {
      const p = board.players.find(x => x.team_id === u.team_id);
      must(p && (await rowText(page, u, 'leaderboard-balance')) === fmt(p.balance), `${u.n} balance`);
      must((await rowText(page, u, 'leaderboard-peak')) === fmt(p.peak), `${u.n} peak`);
      must((await rowText(page, u, 'leaderboard-broke')) === String(p.broke), `${u.n} broke`);
      must((await rowText(page, u, 'leaderboard-best')) === fmt(p.biggest_win), `${u.n} best`);
      must(Number(await row(page, u).getByTestId('leaderboard-progress').getAttribute('data-progress')) === Number(p.progress), `${u.n} progress`);
    }
    must(await row(page, B).evaluate(r => r.classList.contains('is-me')) && !(await row(page, A).evaluate(r => r.classList.contains('is-me'))), 'You marked');
    if (LOCAL) {
      must((await rowText(page, A, 'leaderboard-balance')) === '250,000', 'A 250,000');
      must((await row(page, A).getByTestId('leaderboard-progress').textContent()).includes('25.0% to the crown'), 'A 25.0% to the crown');
      must((await row(page, B).getByTestId('leaderboard-progress').textContent()).includes('0.1% to the crown'), 'B 0.1% to the crown');
      const ids = await page.$$eval('[data-testid="leaderboard-row"]', rs => rs.map(r => Number(r.dataset.teamId)));
      must(ids.indexOf(T.team_id) === ids.indexOf(B.team_id) - 1, `tie: higher peak first ${ids}`);
      must((await rowText(page, T, 'leaderboard-rank')) === (await rowText(page, B, 'leaderboard-rank')), 'tie shares a rank');
      must((await rowText(page, B, 'leaderboard-broke')) === '1' && (await rowText(page, B, 'leaderboard-peak')) === '10,000', 'B broke once, peak 10,000');
    } else {
      must((await rowText(page, A, 'leaderboard-balance')) === '10,000', 'A 10,000 on prod');
    }
    await ctx.close();
  });

  if (LOCAL) {
    await step('live refresh: a balance change shows up without a reload, and the new Lord gets the crown mark', async () => {
      const { ctx, page } = await openBoard(browser, 'desktop', B);
      setBal(A, 400000);
      await page.waitForFunction(id => document.querySelector(`[data-testid="leaderboard-row"][data-team-id="${id}"] [data-testid="leaderboard-balance"]`)?.textContent.trim() === '400,000', A.team_id, { timeout: 40000 });   // the board polls every 30 s (1fee808)
      setBal(A, 1000000);
      crowned = true;
      await row(page, A).getByTestId('leaderboard-lord-mark').waitFor({ state: 'visible', timeout: 40000 });
      must((await row(page, A).getByTestId('leaderboard-progress').textContent()).includes('Crowned'), 'Crowned');
      must((await page.getByTestId('leaderboard-rule').textContent()).includes(`${A.name} is the Lord with`), 'rule line names the lord');
      must(await row(page, B).getByTestId('leaderboard-lord-mark').count() === 0, 'only the lord is marked');
      await shot(page, 'leaderboard-lord-desktop');
      must(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
      await ctx.close();
    });
  }
} finally {
  await browser.close();
  if (LOCAL && crowned && A) psql(`delete from casino_lord where user_id = '${A.id}'`);
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n', f[2]);
console.log(fails.length ? `FAIL leaderboard (${fails.length} of ${results.length})` : `PASS leaderboard (${results.length})`);
process.exit(fails.length ? 1 : 0);
