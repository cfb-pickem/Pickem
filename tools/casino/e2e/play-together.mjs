// tools/casino/e2e/play-together.mjs: same game, same table, whatever room each player is in.
//
//   source /tmp/czlite/<port>/env.sh        (a private stack, see lite-stack.mjs)
//   node tools/casino/e2e/play-together.mjs local --base $BASE --game blackjack|holdem|race [--rt off] [--shots DIR]
//
// Ann is in Vegas (desktop), Ben on the main floor (a 375 x 667 phone), Cy in Evil Picky's (API only).
// Ann sits down; Ben sees her table inside the game with her room next to her name and is at it after
// one tap, still on the main floor, with his own limits. Cy makes three: same seats on both screens.
// Ben loses his connection while the others play and catches up when it's back. He closes the tab: the
// seat is freed after 90 s (staged), and he can come back. Blackjack: Ann invites him, one tap again.
// Everybody leaves: nothing stays on the felt. --rt off: no Realtime, all of it by polling.
// LOCAL ONLY. Every test user is removed.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') throw new Error('play-together.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 10000 + (process.pid % 50000) * 10));
const GAME = arg('--game', 'blackjack'), RT = arg('--rt', 'on') !== 'off', SHOTS = arg('--shots');
const PG = process.env.CASINO_PG;
if (!/@127\.0\.0\.1:/.test(PG || '')) throw new Error('CASINO_PG must point at a local stack (source its env.sh)');
const psql = q => execFileSync('psql', [PG, '-Atqc', q], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const G = {
  blackjack: { hash: '#blackjack', join: 'bj-join', table: 'bj-table-id', leave: 'bj-leave', seat: 'bj-seat', state: 'casino_bj_state', box: 'bj-bet' },
  holdem: { hash: '#poker/holdem', join: 'holdem-join', table: 'holdem-table-id', leave: 'holdem-stand', seat: 'holdem-seat', state: 'casino_holdem_state' },
  race: { hash: '#racing', join: 'race-join', table: 'race-table-id', leave: 'race-leave', seat: 'race-seat', state: 'casino_race_state' },
}[GAME];

const results = [];
async function step(what, fn) {
  const t = Date.now();
  try { const r = await fn(); results.push(['PASS']); log('PASS', what, `${Date.now() - t} ms`, r ?? ''); }
  catch (e) { results.push(['FAIL', what]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
async function open(browser, u, vp, hash) {
  const { ctx, page } = await newContext(browser, vp);
  if (vp === 'iphone') await page.setViewportSize({ width: 375, height: 667 });
  if (!RT) await page.routeWebSocket(/realtime/, ws => ws.close());
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click();
  page._ctx = ctx;
  return page;
}
const shown = (page, id, want, timeout = 15000) => page.waitForFunction(([i, w]) => { const e = document.querySelector(`[data-testid="${i}"]`);
  return e && e.offsetParent && e.textContent.trim() && (w == null || e.textContent.trim() === String(w)); }, [id, want ?? null], { timeout });
const lobbyUp = (page, timeout = 15000) => page.waitForFunction(i => document.querySelector(`[data-testid="${i}"]`)?.offsetParent, G.join, { timeout });
const names = page => page.evaluate(i => [...document.querySelectorAll(`[data-testid="${i}"]`)].map(e => e.dataset.name), G.seat);
const seats = (page, n, timeout = 15000) => page.waitForFunction(([i, k]) => new Set([...document.querySelectorAll(`[data-testid="${i}"]`)].map(e => e.dataset.name)).size === k, [G.seat, n], { timeout });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}${RT ? '' : '-rtoff'}.png`, fullPage: true }); };

const browser = await launch();
try {
  const [A, B, C] = [await makeUser(cfg, 1), await makeUser(cfg, 2), await makeUser(cfg, 3)];
  for (const u of [A, B, C]) { u.s = await session(cfg, u); u.rpc = (f, a) => rpcAs(cfg, u.s, f, a); await u.rpc('casino_enter'); }
  psql(`select casino_apply(user_id, 'test', 390000, null) from casino_wallets where user_id in ('${A.id}', '${C.id}')`);
  await A.rpc('casino_vip_accept');
  psql(`update casino_vip set status = 'evil', evil_club_at = now(), paid_invite = invite_no where user_id = '${C.id}'`);
  await C.rpc('casino_room', { p_room: 'evil' });
  const pa = await open(browser, A, 'desktop', G.hash);
  let T;
  await step('Ann (Vegas) sits down', async () => {
    await pa.getByTestId(G.join).click();
    await shown(pa, G.table);
    T = Number(await pa.getByTestId(G.table).textContent());
    if (GAME === 'holdem') {
      const box = pa.getByTestId('holdem-buyin-amount');
      await box.waitFor();
      must(Number(await box.inputValue()) === 2000, `the buy-in box says ${await box.inputValue()}: Vegas' 5,000 minimum isn't a hold'em rule`);
      await box.fill('400'); await box.blur();
      must(await box.inputValue() === '400', `400 became ${await box.inputValue()}`);
      await box.fill('2000');
      await pa.getByTestId('holdem-buyin-go').click();
      await pa.waitForFunction(() => /2,000/.test(document.querySelector('[data-testid="holdem-seat"], [data-testid="holdem-me"]')?.closest('[data-panel]')?.textContent || ''));
    }
    return `table ${T}`;
  });
  const pb = await open(browser, B, 'iphone', G.hash);
  await step('Ben (main floor, 375 px) sees her table and her room, in the game', async () => {
    const row = pb.locator(`[data-testid="casino-table-row"][data-table="${T}"]`);
    await row.waitFor({ state: 'visible', timeout: 25000 });
    const t = (await row.textContent()).replace(/\s+/g, ' ');
    must(t.includes(`Table ${T}, 1 of 6 seats`) && t.includes(`${A.name} (Vegas)`), t);
    await noHorizontalScroll(pb, 'the lobby');
    await shot(pb, `MP-${GAME}-lobby-375`);
    const b = await row.getByTestId('casino-table-join').boundingBox();
    must(b.height >= 44 && b.x + b.width <= 375, `the Join button: ${JSON.stringify(b)}`);
    return `Join is ${Math.round(b.y)} px down`;
  });
  await step('one tap: at her table, still on the main floor, with his own limits', async () => {
    const t0 = Date.now();
    await pb.locator(`[data-testid="casino-table-row"][data-table="${T}"]`).getByTestId('casino-table-join').click();
    await shown(pb, G.table, T);
    const ms = Date.now() - t0;
    must(psql(`select room from casino_wallets where user_id = '${B.id}'`) === 'main', 'his room moved');
    must((await pb.locator('.cz-title').textContent()).trim() === "Picky's Losers Casino", 'the header says another room');
    if (GAME !== 'holdem') {
      const cap = p => p.evaluate(g => document.querySelector(`[data-panel="${g}"] .cbet-cap`)?.textContent, GAME === 'race' ? 'racing' : 'blackjack');
      must(/^Max bet 50,000/.test(await cap(pb)), `Ben's box: ${await cap(pb)}`);
      must(/minimum 5,000/.test(await cap(pa)), `Ann's box: ${await cap(pa)}`);
    }
    await seats(pa, GAME === 'blackjack' ? 1 : 2);
    await shot(pb, `MP-${GAME}-seated-375`);
    return `seated in ${ms} ms`;
  });
  await step('Cy (Evil) makes three: the same seats on both screens', async () => {
    await C.rpc('casino_sit', { p_game: GAME, p_table: T });
    if (GAME === 'holdem') { await C.rpc('casino_holdem_buyin', { p_amount: 1000 }); await B.rpc('casino_holdem_buyin', { p_amount: 1000 }); }
    const all = GAME === 'blackjack' ? 2 : 3;   // blackjack draws your own hand apart
    await seats(pa, all, 20000); await seats(pb, all, 20000);
    const srv = (await C.rpc(G.state)).seats.sort((a, b) => a.seat - b.seat).map(s => s.name);
    must(JSON.stringify(srv) === JSON.stringify([A.name, B.name, C.name]), `server: ${srv}`);
    for (const [u, p] of [[A, pa], [B, pb]]) {   // clockwise from anybody: compare the order, not where it starts
      const got = await names(p), i = srv.indexOf(got[0]), want = [...srv.slice(i), ...srv.slice(0, i)].filter(n => GAME !== 'blackjack' || n !== u.name);
      must(JSON.stringify(got) === JSON.stringify(want), `${u.name} sees ${got}, want ${want}`);
    }
    await noHorizontalScroll(pb, 'the table');
  });
  await step('Ben loses his connection while the others play, and catches up', async () => {
    await pb._ctx.setOffline(true);
    let want;
    if (GAME === 'blackjack') {
      await A.rpc('casino_bj_bet', { p_bet: 5000 }); await C.rpc('casino_bj_bet', { p_bet: 5000 });
      psql(`update casino_tables set phase_at = now() - interval '30 seconds' where id = ${T}`);
      want = (await A.rpc(G.state)).hand_no;
      await sleep(3000); await pb._ctx.setOffline(false);
      await pb.waitForFunction(n => Number(document.querySelector('[data-testid="bj-root"]')?.dataset.hand) === n, want, { timeout: 20000 }).catch(async () => { throw new Error(`hand ${await pb.getByTestId('bj-root').getAttribute('data-hand')}, server ${want}`); });
    } else if (GAME === 'race') {
      await A.rpc('casino_race_add_bet', { p_type: 'win', p_horses: [1], p_unit: 5000 }); await C.rpc('casino_race_add_bet', { p_type: 'win', p_horses: [2], p_unit: 5000 });
      await sleep(3000); await pb._ctx.setOffline(false);
      await pb.waitForFunction(n => Number([...document.querySelectorAll('[data-testid="race-seat"]')].find(e => e.dataset.name === n)?.dataset.bet) === 5000, C.name, { timeout: 20000 });
    } else {
      for (let i = 0; i < 6; i++) for (const u of [A, C]) { const v = await u.rpc(G.state); if (v.me?.can.fold) await u.rpc('casino_holdem_act', { p_action: v.me.can.check ? 'check' : 'call' }); }
      await sleep(3000); await pb._ctx.setOffline(false);
      await pb.waitForFunction(() => document.querySelectorAll('[data-testid="holdem-seat"]').length === 3, null, { timeout: 20000 });
      const v = await B.rpc(G.state); must(v.table_id === T && v.seats.length === 3, 'still at the table');
    }
    return want ? `hand ${want}` : '';
  });
  const settle = async () => {   // play out whatever is on the felt
    for (let i = 0; i < 30 && psql(`select coalesce(sum(riding), 0) from casino_seats where table_id = ${T} and game <> 'holdem'`) !== '0'; i++) {
      psql(`update casino_tables set phase_at = now() - interval '40 seconds' where id = ${T};
        update casino_seats set state = state || jsonb_build_object('acted_at', now() - interval '40 seconds') where table_id = ${T} and jsonb_typeof(state->'acted_at') = 'string'`);
      await C.rpc(G.state);
    }
  };
  await step('Ben closes the tab: 90 s later the seat is free, and he can come back to it', async () => {
    await settle();
    await pb.goto('about:blank');
    if (GAME === 'holdem') await B.rpc('casino_holdem_stand');
    psql(`update casino_seats set last_seen = now() - interval '95 seconds' where user_id = '${B.id}' and left_at is null`);
    await C.rpc(G.state);
    await seats(pa, GAME === 'blackjack' ? 1 : 2, 20000);
    await pb.goto(cfg.base + 'casino.html' + G.hash);
    await lobbyUp(pb, 20000);
    await pb.locator(`[data-testid="casino-table-row"][data-table="${T}"]`).getByTestId('casino-table-join').click({ timeout: 25000 });
    await shown(pb, G.table, T);
    must(Number(psql(`select count(*) from casino_seats where table_id = ${T} and left_at is null`)) === 3, 'three seats');
  });
  if (GAME === 'blackjack' && RT) await step('Ben goes to the slots; Ann invites him; one tap and he is back', async () => {
    await pb.getByTestId('bj-leave').click();
    await lobbyUp(pb);
    await pb.evaluate(() => { location.hash = 'slots'; });
    const inv = pa.locator(`[data-testid="casino-invite-row"][data-name="${B.name}"]`).getByTestId('casino-invite');
    await inv.waitFor({ timeout: 15000 });
    await shot(pa, 'MP-invite-desktop');
    await inv.click();
    must(await inv.isDisabled(), 'one invite a minute');
    await pb.getByTestId('casino-invite-notice').waitFor({ timeout: 10000 });
    await shot(pb, 'MP-invite-375');
    await pb.getByTestId('casino-invite-join').click();
    await shown(pb, G.table, T);
    must(psql(`select room from casino_wallets where user_id = '${B.id}'`) === 'main', 'his room moved');
  });
  await step('everybody leaves: no seat, no chips, no table left on the list', async () => {
    await settle();
    if (GAME === 'holdem') await C.rpc('casino_holdem_stand'); else await C.rpc('casino_leave', { p_game: GAME });
    for (const p of [pb, pa]) { await sleep(1500); await p.getByTestId(G.leave).click({ timeout: 40000 }); await lobbyUp(p, 40000); }
    must(psql(`select count(*) || ' ' || coalesce(sum(riding), 0) from casino_seats where table_id = ${T} and (left_at is null or riding > 0)`) === '0 0', 'somebody or something is still there');
    await pa.waitForFunction(t => !document.querySelector(`[data-testid="casino-table-row"][data-table="${t}"]`), T, { timeout: 30000 });
    const bad = psql(`select count(*) from casino_wallets w where user_id in ('${A.id}', '${B.id}', '${C.id}') and balance <> (select sum(delta) from casino_ledger l where l.user_id = w.user_id)`);
    must(bad === '0', `${bad} wallets differ from their ledger`);
  });
  for (const [u, p] of [[A, pa], [B, pb]]) {
    const errs = [...new Set(p._errors)].filter(e => !/WebSocket|ERR_INTERNET_DISCONNECTED|bowlmania_status|api\/broadcast|Failed to fetch/.test(e));
    if (errs.length) { results.push(['FAIL', `page errors, ${u.name}`]); log('FAIL page errors', u.name, errs.slice(0, 4).join(' | ').slice(0, 600)); }
  }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const bad = results.filter(r => r[0] === 'FAIL').length;
log(bad ? 'FAIL' : 'PASS', `play-together ${GAME}${RT ? '' : ' without Realtime'}: ${results.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
