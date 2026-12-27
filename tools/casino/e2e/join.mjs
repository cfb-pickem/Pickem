// tools/casino/e2e/join.mjs: "Playing now" + join a friend's table, two real browsers.
//
//   node tools/casino/e2e/join.mjs local [--team-base 3300] [--shots DIR]
//
// A (host, iPhone) plays solo blackjack with a hand on the felt; B (desktop) sees
// "A is playing Blackjack" and taps Join; A gets the banner mid-hand and taps Let
// in; B sits down once A's hand is over, at A's (now shared) table. Then the
// one-tap join (Charlie, 2026-12-13: Join used to leave you on the lobby): C, on an
// iPhone, taps Join in the header's "here now" list and lands SEATED at A's shared
// table with no banner and no second tap; E opens a casino.html?join=<A> link and
// lands seated too. Then A goes back to a solo table: C is turned down (No thanks)
// and D's request times out: both get "passed" lines.
// LOCAL ONLY (the timeout is staged through psql). Every test user is removed.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
if (target !== 'local') throw new Error('join.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3300));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

async function open(browser, vp, u, hash = '') {
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  return { ctx, page };
}
const rowFor = (page, u) => page.locator(`#cz-playing [data-testid="casino-playing-row"][data-name="${u.name}"]`);
const toastHas = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.cz-toast')?.textContent || ''),
  re.source, { timeout: 45000 });

const browser = await launch();
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), C = await makeUser(cfg, 3), D = await makeUser(cfg, 4);
  const E = await makeUser(cfg, 5);
  const S = {};
  for (const u of [A, B, C, D, E]) { S[u.n] = await session(cfg, u); await rpcAs(cfg, S[u.n], 'casino_enter'); }
  await rpcAs(cfg, S[1], 'casino_sit', { p_game: 'blackjack', p_solo: true });
  const pa = await open(browser, 'iphone', A, '#blackjack');
  const pb = await open(browser, 'desktop', B);

  await step('B sees "A is playing Blackjack" with a Join button', async () => {
    await rowFor(pb.page, A).waitFor({ state: 'visible', timeout: 45000 });
    must(/is playing Blackjack/.test(await rowFor(pb.page, A).textContent()), 'row text');
    await rowFor(pb.page, A).getByTestId('casino-join').waitFor({ state: 'visible' });
    await shot(pb.page, 'join-playing-now');
  });

  // A has a hand on the felt when the request comes in.
  let bet = await rpcAs(cfg, S[1], 'casino_bj_bet', { p_bet: 10 });
  if (bet?.phase === 'insurance') bet = await rpcAs(cfg, S[1], 'casino_bj_act', { p_action: 'no_insurance' });   // the dealer shows an ace
  const midHand = bet?.phase === 'playing';
  log('A mid-hand:', midHand);

  await step('B taps Join; A gets the banner (mid-hand, on the phone)', async () => {
    await rowFor(pb.page, A).getByTestId('casino-join').click();
    await toastHas(pb.page, /Asked .* to let you in/);
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 45000 });
    const t = (await pa.page.getByTestId('casino-join-banner-text').textContent()).trim();
    must(t === `${B.name} wants to join your Blackjack table`, `banner text: ${t}`);
    await shot(pa.page, 'join-banner-host');
  });

  await step('A taps Let in; B sits down at A\'s table once the hand is over', async () => {
    await pa.page.getByTestId('casino-join-accept').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'detached', timeout: 45000 });
    if (midHand) {
      // finish A's hand: stand on everything
      for (let i = 0; i < 4; i++) {
        const st = await rpcAs(cfg, S[1], 'casino_bj_state');
        if (st?.phase !== 'playing' || !st?.can?.stand) break;
        await rpcAs(cfg, S[1], 'casino_bj_act', { p_action: 'stand' });
      }
    }
    await toastHas(pb.page, /let you in/);
    // B's screen went to the blackjack tab the moment B asked; it sits B down by itself
    await pb.page.waitForFunction(() => location.hash === '#blackjack'
      && !!document.querySelector('[data-testid="bj-table-id"]') && !!document.querySelector('[data-testid="bj-me"]'), null, { timeout: 45000 });
    const sa = await rpcAs(cfg, S[1], 'casino_bj_state'), sb = await rpcAs(cfg, S[2], 'casino_bj_state');
    must(sa.table_id && sa.table_id === sb.table_id, `tables ${sa.table_id} / ${sb.table_id}`);
    must(sb.solo === false && sa.solo === false, 'the solo table opened up');
    await pb.page.getByTestId('bj-table-id').waitFor({ state: 'visible', timeout: 45000 });
    must((await pb.page.getByTestId('bj-table-id').textContent()).trim() === String(sa.table_id), 'B\'s page shows A\'s table');
    await shot(pb.page, 'join-seated-guest');
  });

  // ---- one tap: Join on a shared table seats you there, no banner, no second button
  const shared = (await rpcAs(cfg, S[1], 'casino_bj_state')).table_id;
  const pc = await open(browser, 'iphone', C);
  await step('C (iPhone) sees who\'s here in the header: avatars, a live dot, "2 here"', async () => {
    await pc.page.getByTestId('casino-here').waitFor({ state: 'visible', timeout: 45000 });
    const n = (await pc.page.getByTestId('casino-here-count').textContent()).trim();
    must(/^\d+ here$/.test(n) && Number(n.split(' ')[0]) >= 2, `count: ${n}`);
    await pc.page.getByTestId('casino-tab-count-blackjack').waitFor({ state: 'visible', timeout: 5000 });
    await shot(pc.page, 'join-here-header');
  });
  await step('C taps Join once (header list): lands seated at A\'s table, no banner, no other tap', async () => {
    await pc.page.getByTestId('casino-here').click();
    const row = pc.page.locator(`[data-testid="casino-here-list"] [data-testid="casino-playing-row"][data-name="${A.name}"]`);
    await row.waitFor({ state: 'visible', timeout: 5000 });
    must(/is at Blackjack table \d+, \d of 6 seats/.test(await row.textContent()), `row: ${await row.textContent()}`);
    await shot(pc.page, 'join-here-list');
    const t0 = Date.now();
    // closing the daily bonus is a tap outside the list, which closes the list: open it again
    await row.getByTestId('casino-join').click({ timeout: 5000 }).catch(async () => {
      if (!(await row.isVisible())) await pc.page.getByTestId('casino-here').click();
      await row.getByTestId('casino-join').click();
    });
    await pc.page.waitForFunction(id => document.querySelector('[data-testid="bj-table-id"]')?.textContent.trim() === String(id)
      && !!document.querySelector('[data-testid="bj-me"]'), shared, { timeout: 8000 });
    const ms = Date.now() - t0;
    const sc = await rpcAs(cfg, S[3], 'casino_bj_state');
    must(sc.table_id === shared, `server: C at ${sc.table_id}, A at ${shared}`);
    must(!(await pa.page.getByTestId('casino-join-banner').isVisible()), 'A got a banner for a shared table');
    must(await pc.page.evaluate(() => location.hash) === '#blackjack', 'C is on the blackjack tab');
    log(`C seated at A's table ${Math.round(ms)} ms after the tap`);
    await shot(pc.page, 'join-one-tap-seated');
  });
  const pe = await (async () => {
    const { ctx, page } = await newContext(browser, 'iphone');
    await signInFast(cfg, page, E);
    await page.goto(cfg.base + 'casino.html?join=' + encodeURIComponent(A.name));
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
    if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
    return { ctx, page };
  })();
  await step('E opens a casino.html?join=<A> link (Picky DM style): lands seated at A\'s table', async () => {
    await pe.page.waitForFunction(id => document.querySelector('[data-testid="bj-table-id"]')?.textContent.trim() === String(id)
      && !!document.querySelector('[data-testid="bj-me"]'), shared, { timeout: 45000 });
    must(!/join=/.test(await pe.page.evaluate(() => location.search)), 'the join= link is spent');
    await shot(pe.page, 'join-link-seated');
  });
  // A goes back to a table of their own for the ask / decline / timeout steps
  for (const n of [1, 3, 5]) await rpcAs(cfg, S[n], 'casino_leave', { p_game: 'blackjack' });
  await rpcAs(cfg, S[1], 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await pc.page.goto(cfg.base + 'casino.html');
  await pc.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });

  await step('C asks, A taps No thanks, C hears "passed. Maybe next hand."', async () => {
    await rowFor(pc.page, A).getByTestId('casino-join').waitFor({ state: 'visible', timeout: 45000 });
    await rowFor(pc.page, A).getByTestId('casino-join').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 45000 });
    await pa.page.getByTestId('casino-join-decline').click();
    await toastHas(pc.page, new RegExp(`${A.name} passed\\. Maybe next hand\\.`));
    const v = await rpcAs(cfg, S[3], 'casino_here', { p_game: 'lobby' });
    must(v.outgoing?.status === 'declined', 'declined on the server');
    await shot(pc.page, 'join-declined');
  });

  await step('C can\'t ask A again right away (cooldown)', async () => {
    const pid = (await rpcAs(cfg, S[3], 'casino_here', { p_game: 'lobby' })).playing.find(p => p.name === A.name).id;
    let e = ''; try { await rpcAs(cfg, S[3], 'casino_join_request', { p_presence: pid }); } catch (x) { e = String(x); }
    must(/passed\. Give it a minute/.test(e), e);
  });

  const pd = await open(browser, 'desktop', D);
  await step('D\'s unanswered request times out: banner gone, D hears "passed"', async () => {
    await rowFor(pd.page, A).getByTestId('casino-join').waitFor({ state: 'visible', timeout: 45000 });
    await rowFor(pd.page, A).getByTestId('casino-join').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 45000 });
    // the seconds run on the screen between the answers, which can be 20 s apart
    const left = async () => Number((await pa.page.locator('.czj-left').textContent()).replace('s', ''));
    const l0 = await left(); await pa.page.waitForTimeout(3200); const l1 = await left();
    must(l0 - l1 >= 2 && l0 - l1 <= 5, `the countdown went from ${l0} to ${l1} in 3 seconds`);
    psql(`update casino_join_requests set created_at = now() - interval '31 seconds' where requester = '${D.id}' and status = 'pending'`);
    await toastHas(pd.page, new RegExp(`${A.name} passed\\. Maybe next hand\\.`));
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'detached', timeout: 45000 });
  });

  await step('only the host can answer (B tries to accept D-style request for A)', async () => {
    const id = Number(psql(`insert into casino_join_requests (requester, host, game) values ('${C.id}', '${A.id}', 'blackjack') returning id`).split('\n')[0]);
    let e = ''; try { await rpcAs(cfg, S[2], 'casino_join_answer', { p_id: id, p_accept: true }); } catch (x) { e = String(x); }
    must(/no such request/.test(e), e);
    psql(`update casino_join_requests set status = 'cancelled' where id = ${id}`);
  });

  for (const p of [pa, pb, pc, pd, pe]) await p.ctx.close();
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${target})`);
process.exit(fails.length ? 1 : 0);
