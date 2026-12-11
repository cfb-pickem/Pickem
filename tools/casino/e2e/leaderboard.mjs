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
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const fmt = n => Number(n).toLocaleString('en-US');

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const row = (page, u) => page.locator(`[data-testid="leaderboard-row"][data-team-id="${u.team_id}"]`);
const rowText = async (page, u, id) => (await row(page, u).getByTestId(id).textContent()).trim();

async function openBoard(browser, vp, u) {
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.getByTestId('casino-tab-leaderboard').click();
  await row(page, u).waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}

let A, B, crowned = false;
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
  }

  for (const vp of ['desktop', 'iphone']) {
    await step(`[${vp}] the Leaderboard tab sits with the game tabs, styled like them, no sideways scroll`, async () => {
      const { ctx, page } = await openBoard(browser, vp, B);
      const tabs = await page.evaluate(() => [...document.querySelectorAll('.cz-tab')].map(t => {
        const r = t.getBoundingClientRect(); const cs = getComputedStyle(t);
        return { tab: t.dataset.tab, top: Math.round(r.top), h: Math.round(r.height), right: r.right, font: cs.fontFamily, sel: t.getAttribute('aria-selected'), fits: t.scrollWidth <= t.clientWidth + 1 };
      }));
      must(tabs.length === 5 && tabs[4].tab === 'leaderboard', `tabs ${JSON.stringify(tabs.map(t => t.tab))}`);
      must(tabs.every(t => t.top === tabs[0].top && t.h === tabs[0].h && t.font === tabs[0].font), `tab row ${JSON.stringify(tabs)}`);
      must(tabs.every(t => t.fits), `a tab label overflows ${JSON.stringify(tabs)}`);
      must(tabs[4].sel === 'true' && new URL(page.url()).hash === '#leaderboard', 'leaderboard tab selected + hash');
      must(tabs[4].right <= page.viewportSize().width, 'leaderboard tab inside the viewport');
      await noHorizontalScroll(page, `${vp} leaderboard`);
      await shot(page, `leaderboard-${vp}`);
      must(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
      await ctx.close();
    });
  }

  await step('rows match the RPC: rank order, balance, peak, broke, best win, progress (public fields only)', async () => {
    const { ctx, page } = await openBoard(browser, 'iphone', B);
    const board = await rpcAs(cfg, await session(cfg, B), 'casino_leaderboard');
    for (const p of board.players) must(!('user_id' in p) && Object.keys(p).length === 11, `fields ${Object.keys(p)}`);
    const onPage = await page.$$eval('[data-testid="leaderboard-row"]', rs => rs.map(r => Number(r.dataset.teamId)));
    must(JSON.stringify(onPage) === JSON.stringify(board.players.map(p => p.team_id)), `order ${onPage} vs ${board.players.map(p => p.team_id)}`);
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
      must((await row(page, A).getByTestId('leaderboard-progress').textContent()).includes('25% to the crown'), 'A 25% to the crown');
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
      await page.waitForFunction(id => document.querySelector(`[data-testid="leaderboard-row"][data-team-id="${id}"] [data-testid="leaderboard-balance"]`)?.textContent.trim() === '400,000', A.team_id, { timeout: 15000 });
      setBal(A, 1000000);
      crowned = true;
      await row(page, A).getByTestId('leaderboard-lord-mark').waitFor({ state: 'visible', timeout: 15000 });
      must((await row(page, A).getByTestId('leaderboard-progress').textContent()).includes('Crowned'), 'Crowned');
      must((await page.getByTestId('leaderboard-rule').textContent()).includes(`${A.name} hit 1,000,000 first and is the new Lord`), 'rule line names the lord');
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
