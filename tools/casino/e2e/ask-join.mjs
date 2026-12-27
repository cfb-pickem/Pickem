// tools/casino/e2e/ask-join.mjs: "Ask to join" on every solo table you see, across rooms (Charlie, 2026-12-26).
//
//   source /tmp/czlite/<port>/env.sh        (a private stack, see lite-stack.mjs)
//   node tools/casino/e2e/ask-join.mjs local --base $BASE [--game blackjack|race] [--shots DIR]
//
// Cleo ($10 Million Club) sits at a shared table on her phone. Vic (Vegas) has the game's tab open and only then sits down
// alone: her page's last answer from the server says he has no table, and that used to hide the button for up to a minute.
// Then the ask, a no, a yes in the middle of his hand, no answer at all, Moe (10,000 to his name) at a Club
// table, and Real, who isn't a test player and sees none of them. LOCAL ONLY. Every test user is removed.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') throw new Error('ask-join.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = 10000 + (process.pid % 50000) * 10;
const GAME = arg('--game', 'blackjack'), SHOTS = arg('--shots'), PG = process.env.CASINO_PG;
if (!/@127\.0\.0\.1:/.test(PG || '')) throw new Error('CASINO_PG must point at a local stack (source its env.sh)');
const psql = q => execFileSync('psql', [PG, '-Atqc', q], { encoding: 'utf8' }).trim();
const G = { blackjack: { hash: '#blackjack', solo: 'bj-solo', id: 'bj-table-id', bet: 'bj-bet', state: 'casino_bj_state' },
  race: { hash: '#racing', solo: 'race-solo', id: 'race-table-id', bet: 'race-bet', state: 'casino_race_state' } }[GAME];

const results = [];
async function step(what, fn) {
  const t = Date.now();
  try { const r = await fn(); results.push(['PASS']); log('PASS', what, `${Date.now() - t} ms`, r ?? ''); }
  catch (e) { results.push(['FAIL', what]); log('FAIL', what, String(e?.message || e).split('\n').slice(0, 3).join(' ')); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const browser = await launch();
async function open(u) {
  const { page } = await newContext(browser, 'iphone');
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html' + G.hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="casino-here"]')?.dataset.live === '1', null, { timeout: 45000 });
  return page;
}
const row = (page, u) => page.getByTestId(`casino-tables-${GAME}`).getByTestId('casino-table-row').filter({ hasText: u.name });
const toast = (page, re, timeout = 45000) => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.cz-toast')?.textContent || ''), re.source, { timeout });
const shot = async (page, name, at) => { if (!SHOTS) return; if (at) await at.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/${GAME}-${name}.png` }); };
const seat = u => psql(`select table_id from casino_seats where user_id = '${u.id}' and game = '${GAME}' and left_at is null`);
const riding = (u, n) => psql(`update casino_seats set riding = ${n} where user_id = '${u.id}' and game = '${GAME}' and left_at is null`);
const rested = () => psql("update casino_join_requests set decided_at = now() - interval '2 minutes', created_at = now() - interval '3 minutes' where status in ('declined', 'expired')");

try {
  const [C, V, M, R] = [await makeUser(cfg, 1), await makeUser(cfg, 2), await makeUser(cfg, 3), await makeUser(cfg, 4)];
  for (const u of [C, V, M, R]) { u.s = await session(cfg, u); u.rpc = (f, a) => rpcAs(cfg, u.s, f, a); await u.rpc('casino_enter'); }
  psql(`update teams set team_name = 'Real Person ${process.pid}' where team_id = ${R.team_id}`);
  psql(`select casino_apply('${C.id}', 'test', 15000000, null)`); psql(`select casino_apply('${V.id}', 'test', 390000, null)`);
  psql(`insert into casino_vip (user_id, status, club_at) values ('${C.id}', 'vegas', now()), ('${V.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now(), paid_invite = casino_vip.invite_no;
    update casino_wallets set lord_seen_reign = 9999, room = case user_id when '${C.id}' then 'tenm' else 'vegas' end where user_id in ('${C.id}', '${V.id}');
    update casino_wallets set lord_seen_reign = 9999`);
  await C.rpc('casino_sit', { p_game: GAME, p_solo: false });
  const pv = await open(V), pc = await open(C);
  await pc.waitForTimeout(3000);

  await step('Vic sits down alone: Cleo\'s row says Solo table (Vegas) with "Ask to join" at once', async () => {
    await pv.getByTestId(G.solo).click();
    await row(pc, V).waitFor({ timeout: 10000 });
    await row(pc, V).getByTestId('casino-table-join').waitFor({ timeout: 5000 });
    must(/Solo table \(Vegas\)/.test(await row(pc, V).innerText()) && /ask to join/i.test(await row(pc, V).innerText()), await row(pc, V).innerText());
    await noHorizontalScroll(pc, 'tables');
    await shot(pc, '1-ask', row(pc, V));
  });
  await step('she asks, he says No thanks: she hears it, and has to wait a minute', async () => {
    await row(pc, V).getByTestId('casino-table-join').click();
    await pv.getByTestId('casino-join-banner').waitFor({ timeout: 10000 });
    await shot(pv, '2-banner');
    await shot(pc, '2-asked', row(pc, V));
    await pv.getByTestId('casino-join-decline').click();
    await toast(pc, /passed\. Maybe next hand/);
    must(seat(C) !== seat(V), 'seated after a no');
    await row(pc, V).getByTestId('casino-table-join').click();
    await toast(pc, /passed\. Give it a minute/);
    await shot(pc, '3-wait', row(pc, V));
  });
  await step('she asks again in the middle of his hand: he lets her in, she sits when it\'s over', async () => {
    rested(); riding(V, 5000);
    await row(pc, V).getByTestId('casino-table-join').click();
    await pv.getByTestId('casino-join-accept').click({ timeout: 10000 });
    await toast(pc, /sit down after this hand/);
    must(seat(C) !== seat(V), 'moved in the middle of a hand');
    await shot(pc, '4-next-hand', row(pc, V));
    riding(V, 0);
    await pc.waitForFunction(([i, t]) => document.querySelector(`[data-testid="${i}"]`)?.textContent.trim() === t, [G.id, seat(V)], { timeout: 45000 });
    must(seat(C) === seat(V), 'not at his table');
    must(psql(`select room from casino_wallets where user_id = '${C.id}'`) === 'tenm', 'her room moved');
  });
  await step('at his table his limits go for her, on the page and on the server', async () => {
    await pc.waitForFunction(i => /5,000 minimum, no max bet/.test(document.querySelector(`[data-testid="${i}-cap"]`)?.textContent || ''), G.bet, { timeout: 45000 });
    must(Number(await pc.getByTestId(`${G.bet}-amount`).inputValue()) >= 5000, 'the bet box');
    if (GAME === 'race') await pc.getByTestId('race-seat-count').scrollIntoViewIfNeeded();
    await shot(pc, '5-seated', pc.getByTestId(`${G.bet}-cap`));
    const no = await C.rpc(GAME === 'race' ? 'casino_race_bet' : 'casino_bj_bet', GAME === 'race' ? { p_horse: 1, p_bet: 4999 } : { p_bet: 4999 }).catch(e => String(e));
    must(/smallest bet at this table is 5,000/.test(no), JSON.stringify(no).slice(0, 200));
  });
  const pm = await open(M);
  await step('Moe (10,000, main floor) sees why he can\'t sit there', async () => {
    const r = pm.getByTestId(`casino-tables-${GAME}`).getByTestId('casino-table-row').filter({ hasText: V.name });
    await r.getByTestId('casino-table-why').waitFor({ timeout: 20000 });
    must(/vegas guests only/i.test(await r.innerText()), await r.innerText());
    await shot(pm, '6-vegas-why', r);
  });
  await step('he gets up: she is back to the Club\'s limits, at the same table', async () => {
    await V.rpc('casino_leave', { p_game: GAME });
    await pc.waitForFunction(i => !/Host/.test(document.querySelector(`[data-testid="${i}-cap"]`)?.textContent || 'Host'), G.bet, { timeout: 45000 });
    must(Number(await pc.getByTestId(`${G.bet}-amount`).inputValue()) >= 100000, 'one diamond at least');
  });
  await step('a Club table: Moe has a reason on the row, and the server says no to a tap from an old page', async () => {
    await C.rpc('casino_leave', { p_game: GAME });
    await C.rpc('casino_sit', { p_game: GAME, p_solo: true });
    await pc.reload(); await pc.locator('#cz-casino').waitFor({ state: 'visible' });
    await row(pm, C).filter({ hasText: 'Solo table' }).filter({ hasText: /needs 10,000,000/i }).waitFor({ timeout: 20000 });
    await noHorizontalScroll(pm, 'reason');
    await shot(pm, '7-club-why', row(pm, C));
    const no = await M.rpc('casino_join_table', { p_table: Number(seat(C)) }).catch(e => String(e));
    must(/takes 10,000,000 Picky Bucks/.test(no), String(no));
  });
  await step('nobody answers: the banner goes, she hears it', async () => {
    rested();
    await M.rpc('casino_sit', { p_game: GAME, p_solo: true });
    await pm.reload(); await pm.locator('#cz-casino').waitFor({ state: 'visible' });
    await row(pc, M).getByTestId('casino-table-join').click({ timeout: 45000 });
    await pm.getByTestId('casino-join-banner').waitFor({ timeout: 10000 });
    psql("update casino_join_requests set created_at = now() - interval '31 seconds' where status = 'pending'");
    await toast(pc, /passed\. Maybe next hand/);
    await pm.getByTestId('casino-join-banner').waitFor({ state: 'detached', timeout: 40000 });
  });
  await step('Real isn\'t a test player: nobody here, no tables, nothing on the floor', async () => {
    const pr = await open(R);
    await pr.waitForTimeout(4000);
    must(await pr.getByTestId('casino-here-count').count() === 0, 'a count');
    must(await pr.getByTestId('casino-table-row').count() === 0 && await pr.getByTestId('casino-invite-row').count() === 0, 'a row');
    // (Cleo wears the crown on this stack, and the Lord is the Lord)
    const where = await pr.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), out = []; for (let n; (n = w.nextNode());) if (/zz Casino Test/.test(n.data) && !n.parentElement.closest('script, #cz-lord, [data-testid="casino-coronation"], #cz-broke, #cz-welcome')) out.push(`${n.parentElement.closest('[id]')?.id}: ${n.data.trim().slice(0, 90)}`); return out; });
    must(!where.length, `a name on the page: ${where.join(' | ')}`);
    await shot(pr, '8-real');
  });
  await step('no page errors', async () => { for (const p of [pc, pv, pm]) must(!p._errors.length, p._errors.slice(0, 3).join(' | ')); });
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${GAME})`);
process.exit(fails.length ? 1 : 0);
