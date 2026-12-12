// tools/casino/e2e/join.mjs: "Playing now" + join a friend's table, two real browsers.
//
//   node tools/casino/e2e/join.mjs local [--team-base 3300] [--shots DIR]
//
// A (host, iPhone) plays solo blackjack with a hand on the felt; B (desktop) sees
// "A is playing Blackjack" and taps Join; A gets the banner mid-hand and taps Let
// in; B sits down once A's hand is over, at A's (now shared) table. Then C is
// turned down (No thanks) and D's request times out: both get "passed" lines.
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
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  return { ctx, page };
}
const rowFor = (page, u) => page.locator(`[data-testid="casino-playing-row"][data-name="${u.name}"]`);
const toastHas = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.cz-toast')?.textContent || ''),
  re.source, { timeout: 20000 });

const browser = await launch();
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), C = await makeUser(cfg, 3), D = await makeUser(cfg, 4);
  const S = {};
  for (const u of [A, B, C, D]) { S[u.n] = await session(cfg, u); await rpcAs(cfg, S[u.n], 'casino_enter'); }
  await rpcAs(cfg, S[1], 'casino_sit', { p_game: 'blackjack', p_solo: true });
  const pa = await open(browser, 'iphone', A, '#blackjack');
  const pb = await open(browser, 'desktop', B);

  await step('B sees "A is playing Blackjack" with a Join button', async () => {
    await rowFor(pb.page, A).waitFor({ state: 'visible', timeout: 15000 });
    must(/is playing Blackjack/.test(await rowFor(pb.page, A).textContent()), 'row text');
    await rowFor(pb.page, A).getByTestId('casino-join').waitFor({ state: 'visible' });
    await shot(pb.page, 'join-playing-now');
  });

  // A has a hand on the felt when the request comes in.
  const bet = await rpcAs(cfg, S[1], 'casino_bj_bet', { p_bet: 10 });
  const midHand = bet?.phase === 'playing';
  log('A mid-hand:', midHand);

  await step('B taps Join; A gets the banner (mid-hand, on the phone)', async () => {
    await rowFor(pb.page, A).getByTestId('casino-join').click();
    await toastHas(pb.page, /Asked .* to let you in/);
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 15000 });
    const t = (await pa.page.getByTestId('casino-join-banner-text').textContent()).trim();
    must(t === `${B.name} wants to join your Blackjack table`, `banner text: ${t}`);
    await shot(pa.page, 'join-banner-host');
  });

  await step('A taps Let in; B sits down at A\'s table once the hand is over', async () => {
    await pa.page.getByTestId('casino-join-accept').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'detached', timeout: 10000 });
    if (midHand) {
      // finish A's hand: stand on everything
      for (let i = 0; i < 4; i++) {
        const st = await rpcAs(cfg, S[1], 'casino_bj_state');
        if (st?.phase !== 'playing' || !st?.can?.stand) break;
        await rpcAs(cfg, S[1], 'casino_bj_act', { p_action: 'stand' });
      }
    }
    await toastHas(pb.page, /let you in/);
    await pb.page.waitForFunction(() => location.hash === '#blackjack', null, { timeout: 20000 });
    const sa = await rpcAs(cfg, S[1], 'casino_bj_state'), sb = await rpcAs(cfg, S[2], 'casino_bj_state');
    must(sa.table_id && sa.table_id === sb.table_id, `tables ${sa.table_id} / ${sb.table_id}`);
    must(sb.solo === false && sa.solo === false, 'the solo table opened up');
    await pb.page.getByTestId('bj-table-id').waitFor({ state: 'visible', timeout: 15000 });
    must((await pb.page.getByTestId('bj-table-id').textContent()).trim() === String(sa.table_id), 'B\'s page shows A\'s table');
    await shot(pb.page, 'join-seated-guest');
  });

  const pc = await open(browser, 'desktop', C);
  await step('C asks, A taps No thanks, C hears "passed. Maybe next hand."', async () => {
    await rowFor(pc.page, A).getByTestId('casino-join').waitFor({ state: 'visible', timeout: 15000 });
    await rowFor(pc.page, A).getByTestId('casino-join').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 15000 });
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
    await rowFor(pd.page, A).getByTestId('casino-join').waitFor({ state: 'visible', timeout: 15000 });
    await rowFor(pd.page, A).getByTestId('casino-join').click();
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'visible', timeout: 15000 });
    psql(`update casino_join_requests set created_at = now() - interval '31 seconds' where requester = '${D.id}' and status = 'pending'`);
    await toastHas(pd.page, new RegExp(`${A.name} passed\\. Maybe next hand\\.`));
    await pa.page.getByTestId('casino-join-banner').waitFor({ state: 'detached', timeout: 15000 });
  });

  await step('only the host can answer (B tries to accept D-style request for A)', async () => {
    const id = Number(psql(`insert into casino_join_requests (requester, host, game) values ('${C.id}', '${A.id}', 'blackjack') returning id`).split('\n')[0]);
    let e = ''; try { await rpcAs(cfg, S[2], 'casino_join_answer', { p_id: id, p_accept: true }); } catch (x) { e = String(x); }
    must(/no such request/.test(e), e);
    psql(`update casino_join_requests set status = 'cancelled' where id = ${id}`);
  });

  for (const p of [pa, pb, pc, pd]) await p.ctx.close();
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${target})`);
process.exit(fails.length ? 1 : 0);
