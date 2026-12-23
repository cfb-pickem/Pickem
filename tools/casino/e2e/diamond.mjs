// tools/casino/e2e/diamond.mjs: Diamond (225 refills) and Black Diamond (500), the 50,000
// bet cap and the High Roller Room, end to end in the page.
//
//   node tools/casino/e2e/diamond.mjs local [--base http://127.0.0.1:8790/] [--team-base 2900] [--shots DIR]
//
// LOCAL STACK ONLY: it stages 224 refills on a test wallet with psql, which has no
// place on production. Every user it makes is removed at the end.
//
// Checks: refill 224 -> 225 through the real broke modal opens the full-screen
// Diamond reveal (title, every perk, what Black Diamond brings) once; closing it
// stamps diamond_seen_at and turns the flair on; a reload doesn't show it again;
// the member chip opens "Your Diamond Benefits"; the Leaderboard marks the Diamond
// (badge, Diamond Club, play counts); a winning spin pays the 5% extra and toasts
// it; broke again, the statement is a one-tap button (no typing) that pays;
// another player at the same public table gets "A Diamond member has joined";
// every bet picker shows the 50,000 max and the server refuses 50,001; the High
// Roller Room is roped off for a Diamond. Then 499 -> 500: the bigger Black
// Diamond reveal (10%, the room), its badge, and the room itself (no max bet).
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log, PHRASE } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') { console.error('diamond.mjs is local-only.'); process.exit(2); }
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 2900));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const bal = u => Number(psql(`select balance from casino_wallets where user_id='${u.id}'`));
const setBal = (u, v) => psql(`select casino_apply('${u.id}','test',${v}-(select balance from casino_wallets where user_id='${u.id}'),'{"e2e":"diamond"}'::jsonb)`);
const SHOTS = arg('--shots');
const shot = async (p, name, opts = {}) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, ...opts }); };
const TITLE = 'Congrats! You have unlocked Diamond Tier';
const BLACK_TITLE = 'Congrats! You have unlocked Black Diamond Tier';

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = (p, id) => p.getByTestId(id);

async function open(browser, vp, u, hash = 'leaderboard') {
  const { ctx, page } = await newContext(browser, vp);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: cfg.base });
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await tid(page, 'casino-welcome').isVisible()) await tid(page, 'casino-welcome-ok').click();
  return { ctx, page };
}

let A, B;
const browser = await launch();
try {
  A = await makeUser(cfg, 1);
  B = await makeUser(cfg, 2);
  let a, b;

  await step('at 224 refills and 0 Picky Bucks: the broke modal, no Diamond anything yet', async () => {
    a = await open(browser, 'iphone', A);
    psql(`update casino_wallets set broke_grants = 224 where user_id='${A.id}'`);
    setBal(A, 0);
    await a.page.reload();
    await tid(a.page, 'casino-broke').waitFor({ state: 'visible', timeout: 15000 });
    must(await tid(a.page, 'casino-broke-tap').isHidden(), 'one-tap hidden before Diamond');
    must(await tid(a.page, 'casino-broke-input').isVisible(), 'typing box before Diamond');
    must(await tid(a.page, 'casino-diamond-title-chip').isHidden(), 'no Diamond title yet');
    must(!(await a.page.evaluate(() => document.body.classList.contains('cz-diamond'))), 'no flair yet');
  });

  await step('the 225th refill opens the full-screen Diamond reveal with both perks', async () => {
    await tid(a.page, 'casino-broke-input').fill(PHRASE);
    await tid(a.page, 'casino-broke-submit').click();
    await tid(a.page, 'casino-diamond-reveal').waitFor({ state: 'visible', timeout: 10000 });
    await a.page.waitForTimeout(700);
    await shot(a.page, 'reveal-burst-iphone');
    await a.page.waitForTimeout(3600);
    await shot(a.page, 'reveal-perks-iphone');
    must((await tid(a.page, 'casino-diamond-title').textContent()).trim() === TITLE, 'title');
    must(/5% better odds/.test(await tid(a.page, 'casino-diamond-perk-odds').textContent()), 'odds perk');
    must(/Diamond badge/.test(await tid(a.page, 'casino-diamond-perk-badge').textContent()), 'badge perk');
    must(/Black Diamond at 500 reloads.*10% better odds.*High Roller Room.*275 to go/.test(await tid(a.page, 'casino-diamond-next').textContent()), 'next tier teaser');
    must((await tid(a.page, 'casino-diamond-phrase').textContent()).trim() === PHRASE, 'statement shown');
    must(/Instant reload/.test(await tid(a.page, 'casino-diamond-perk-phrase').textContent()), 'instant reload perk');
    must(Number(psql(`select broke_grants from casino_wallets where user_id='${A.id}'`)) === 225, '225 refills');
    must(bal(A) === 1000, 'refill paid');
    const txt = await a.page.locator('.czd-takeover').textContent();
    must(!/[—]/.test(txt), 'no em dashes in the reveal');
    await noHorizontalScroll(a.page, 'reveal on a phone');
  });

  // On a phone the header is one short bar and the member chip hides (b289763); a wide screen shows it.
  await step('closing it stamps seen, flair on; a reload does not show it again', async () => {
    await tid(a.page, 'casino-diamond-ok').click();
    await tid(a.page, 'casino-diamond-reveal').waitFor({ state: 'detached', timeout: 5000 });
    await a.page.waitForTimeout(800);
    must(psql(`select diamond_seen_at is not null from casino_wallets where user_id='${A.id}'`) === 't', 'seen stamped');
    must(await a.page.evaluate(() => document.body.classList.contains('cz-diamond')), 'flair on');
    await shot(a.page, 'flair-hero-iphone', { clip: { x: 0, y: 0, width: 390, height: 420 } });
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await a.page.waitForTimeout(1500);
    must(await a.page.locator('.czd-takeover').count() === 0, 'no second reveal');
    must(await a.page.evaluate(() => document.body.classList.contains('cz-diamond')), 'flair after reload');
  });

  await step('tapping the member chip opens Your Diamond Benefits', async () => {
    const w = await open(browser, 'desktop', A);
    const chip = tid(w.page, 'casino-diamond-title-chip');
    await chip.waitFor({ state: 'visible', timeout: 10000 });
    must(/Diamond Member/.test(await chip.textContent()), 'Diamond Member title');
    await chip.click();
    const card = tid(w.page, 'casino-diamond-benefits');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    const t = await card.textContent();
    must(/Your Diamond Benefits/.test(t) && /5% better odds/.test(t) && /Instant reload/.test(t) && /Black Diamond/.test(t), 'benefits: ' + t.slice(0, 200));
    await shot(w.page, 'benefits-desktop');
    await card.locator('.czd-card-x').click();
    await card.waitFor({ state: 'detached', timeout: 3000 });
    must(!w.page._errors.length, w.page._errors.join(' | '));
    await w.ctx.close();
  });

  // The bonus is routine since 41e065e: a "+$1,245" tick under the balance, no line of its own (notice.mjs has the limits).
  await step('a winning spin pays the 5% extra and ticks it on the balance', async () => {
    const b0 = bal(A);
    psql(`select casino_slots_resolve('${A.id}', 100, array[11,3,13])`);   // Picky jackpot 250x
    must(bal(A) === b0 - 100 + 25000 + 1245, `paid ${bal(A) - b0}`);
    await a.page.evaluate(() => dispatchEvent(new Event('online')));
    await a.page.locator('.czn-tick', { hasText: /\+\$?1,245/ }).waitFor({ state: 'visible', timeout: 8000 });
    must(!(await a.page.locator('.cz-toast', { hasText: /Diamond bonus/ }).count()), 'no line for a routine bonus');
  });

  await step('Leaderboard: Diamond badge, Diamond Club, play counts', async () => {
    await tid(a.page, 'casino-tab-leaderboard').click();
    const row = a.page.locator(`[data-testid="leaderboard-row"][data-team-id="${A.team_id}"]`);
    await row.waitFor({ state: 'visible', timeout: 10000 });
    must(await row.getByTestId('leaderboard-diamond-mark').isVisible(), 'diamond badge');
    must(await row.evaluate(r => r.classList.contains('is-diamond')), 'row glow');
    must((await tid(a.page, 'leaderboard-diamond-club').textContent()).includes(A.name), 'club lists A');
    // the board polls every 10 s; the spin above may land on the next refresh
    await a.page.waitForFunction(id => /Slots\s*1\b/.test(document.querySelector(
      `[data-testid="leaderboard-row"][data-team-id="${id}"] [data-testid="leaderboard-plays"]`)?.textContent || ''), A.team_id, { timeout: 15000 });
    await a.page.locator('.cz-toast').waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
    await tid(a.page, 'leaderboard-diamond-club').scrollIntoViewIfNeeded();
    await a.page.evaluate(() => scrollBy(0, -60));
    await a.page.waitForTimeout(400);
    await shot(a.page, 'leaderboard-iphone');
    await noHorizontalScroll(a.page, 'leaderboard');
  });

  await step('broke again: the statement is a one-tap button, no typing, and it pays', async () => {
    setBal(A, 0);
    const g0 = Number(psql(`select broke_grants from casino_wallets where user_id='${A.id}'`));
    await a.page.reload();
    await tid(a.page, 'casino-broke').waitFor({ state: 'visible', timeout: 15000 });
    must(await tid(a.page, 'casino-broke-tap').isVisible(), 'one-tap button');
    must(await tid(a.page, 'casino-broke-input').isHidden(), 'no typing for a Diamond');
    must((await tid(a.page, 'casino-broke-tap').textContent()).includes(PHRASE), 'the button is the statement');
    await a.page.waitForTimeout(300);
    await shot(a.page, 'broke-tap-iphone');
    await tid(a.page, 'casino-broke-tap').click();
    await tid(a.page, 'casino-broke').waitFor({ state: 'hidden', timeout: 5000 });
    must(bal(A) === 1000, 'one tap pays 1,000');
    must(Number(psql(`select broke_grants from casino_wallets where user_id='${A.id}'`)) === g0 + 1, 'counted as a refill');
    must(psql(`select coalesce(note::text,'null') from casino_ledger where user_id='${A.id}' and game='broke' order by id desc limit 1`) === 'null',
      'same ledger row as typing');
  });

  await step('a non-Diamond calling the one-tap RPC is refused by the server', async () => {
    const sb = await session(cfg, B);
    await rpcAs(cfg, sb, 'casino_enter');
    psql(`select casino_apply('${B.id}','test',-(select balance from casino_wallets where user_id='${B.id}'),null)`);
    let err = '';
    try { await rpcAs(cfg, sb, 'casino_broke_tap', { p_phrase: PHRASE }); } catch (e) { err = String(e); }
    must(/Diamond members only/.test(err), `not refused: ${err || 'it ran'}`);
  });

  await step('another player at the same public table sees "A Diamond member has joined"', async () => {
    const sb = await session(cfg, B);
    b = await open(browser, 'iphone', B, 'blackjack');
    const seat = await rpcAs(cfg, sb, 'casino_sit', { p_game: 'blackjack', p_solo: false });
    await b.page.waitForTimeout(5000);   // B's watcher has had its first look
    const sa = await session(cfg, A);
    await rpcAs(cfg, sa, 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: seat.table_id });
    await tid(b.page, 'casino-diamond-joined').waitFor({ state: 'visible', timeout: 9000 });
    await b.page.waitForTimeout(500);
    must((await tid(b.page, 'casino-diamond-joined').textContent()).includes(A.name), 'names the Diamond');
    await shot(b.page, 'table-join-iphone');
    await rpcAs(cfg, sa, 'casino_leave', { p_game: 'blackjack' });
    await rpcAs(cfg, sb, 'casino_leave', { p_game: 'blackjack' });
  });

  await step('50,000 max bet: shown in the bet picker, a 50,001 bet refused by the server; the High Roller Room is roped off', async () => {
    setBal(A, 120000);
    await tid(a.page, 'casino-tab-slots').click();
    await tid(a.page, 'slots-bet-cap').waitFor({ state: 'visible', timeout: 8000 });
    must((await tid(a.page, 'slots-bet-cap').textContent()).trim() === 'Max bet 50,000', 'cap label');
    const sa = await session(cfg, A);
    let err = '';
    try { await rpcAs(cfg, sa, 'casino_slots_spin', { p_bet: 50001 }); } catch (e) { err = String(e); }
    must(/50,000/.test(err), `50,001 not refused: ${err || 'it ran'}`);
    await tid(a.page, 'casino-tab-leaderboard').click();   // the room doors live in the lobby on a phone (b289763)
    await tid(a.page, 'casino-room-locked').waitFor({ state: 'visible', timeout: 5000 });
    must(/Black Diamond only: 500 reloads/.test(await tid(a.page, 'casino-room-locked').textContent()), 'teaser');
    err = '';
    try { await rpcAs(cfg, sa, 'casino_room', { p_room: 'high' }); } catch (e) { err = String(e); }
    must(/Black Diamond only/.test(err), `a Diamond got in: ${err || 'it ran'}`);
    await tid(a.page, 'casino-room-locked').scrollIntoViewIfNeeded();
    await shot(a.page, 'room-locked-iphone');
  });

  await step('499 -> 500: the Black Diamond reveal (bigger: 10%, the High Roller Room), once', async () => {
    psql(`update casino_wallets set broke_grants = 499 where user_id='${A.id}'`);
    setBal(A, 0);
    await a.page.reload();
    await tid(a.page, 'casino-broke').waitFor({ state: 'visible', timeout: 15000 });
    await tid(a.page, 'casino-broke-tap').click();
    const rv = a.page.locator('[data-testid="casino-diamond-reveal"][data-tier="black"]');
    await rv.waitFor({ state: 'visible', timeout: 10000 });
    await a.page.waitForTimeout(900);
    await shot(a.page, 'black-burst-iphone');
    await a.page.waitForTimeout(4200);
    await shot(a.page, 'black-perks-iphone');
    must((await tid(a.page, 'casino-diamond-title').textContent()).trim() === BLACK_TITLE, 'black title');
    must(/10% better odds/.test(await tid(a.page, 'casino-diamond-perk-odds').textContent()), '10% perk');
    must(/High Roller Room access/.test(await tid(a.page, 'casino-diamond-perk-room').textContent()), 'room perk');
    must(/Instant reload/.test(await tid(a.page, 'casino-diamond-perk-phrase').textContent()), 'keeps instant reload');
    must(!/[—]/.test(await rv.textContent()), 'no em dashes');
    await noHorizontalScroll(a.page, 'black reveal on a phone');
    await tid(a.page, 'casino-diamond-ok').click();
    await rv.waitFor({ state: 'detached', timeout: 5000 });
    must(psql(`select black_seen_at is not null from casino_wallets where user_id='${A.id}'`) === 't', 'black seen stamped');
    must(await a.page.evaluate(() => document.body.classList.contains('cz-black')), 'black flair');
    must(/Black Diamond Member/.test(await tid(a.page, 'casino-diamond-title-chip').textContent()), 'black chip label');
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await a.page.waitForTimeout(1500);
    must(await a.page.locator('.czd-takeover').count() === 0, 'no second black reveal');
    const b0 = bal(A);
    psql(`select casino_slots_resolve('${A.id}', 100, array[11,3,13])`);
    must(bal(A) === b0 - 100 + 25000 + 2490, `black pays 10%, not 15: ${bal(A) - b0}`);
  });

  await step('Leaderboard: the Black Diamond badge, and your own badge opens your benefits', async () => {
    await tid(a.page, 'casino-tab-leaderboard').click();
    const row = a.page.locator(`[data-testid="leaderboard-row"][data-team-id="${A.team_id}"]`);
    await row.getByTestId('leaderboard-black-mark').waitFor({ state: 'visible', timeout: 12000 });
    must(await row.evaluate(r => r.classList.contains('is-black')), 'black row');
    await row.scrollIntoViewIfNeeded();
    await shot(a.page, 'leaderboard-black-iphone');
    await row.getByTestId('leaderboard-black-mark').click();
    await tid(a.page, 'casino-diamond-benefits').waitFor({ state: 'visible', timeout: 4000 });
    must(/Your Black Diamond Benefits/.test(await tid(a.page, 'casino-diamond-benefits').textContent()), 'black benefits');
    await shot(a.page, 'benefits-black-iphone');
    await a.page.locator('.czd-card-x').click();
  });

  await step('the High Roller Room: velvet rope opens, no max bet inside, back out', async () => {
    setBal(A, 300000);
    await tid(a.page, 'casino-room-door').scrollIntoViewIfNeeded();
    await shot(a.page, 'room-door-iphone');
    await tid(a.page, 'casino-room-enter').click();
    await a.page.waitForLoadState('load');
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await tid(a.page, 'casino-room-inside').waitFor({ state: 'visible', timeout: 8000 });
    await a.page.waitForTimeout(1100);
    await shot(a.page, 'room-entrance-iphone');
    await a.page.waitForTimeout(2600);
    must(await a.page.evaluate(() => document.body.classList.contains('cz-high')), 'room theme');
    must(await tid(a.page, 'casino-room-chandelier').isVisible(), 'chandelier');
    must(psql(`select room from casino_wallets where user_id='${A.id}'`) === 'high', 'server room');
    await a.page.evaluate(() => scrollTo(0, 0));
    // 300,000 is over the Vegas line, so the invitation can come up: not now
    const later = tid(a.page, 'casino-vip-later');
    if (await later.isVisible().catch(() => false)) await later.click();
    await shot(a.page, 'room-inside-iphone');
    await tid(a.page, 'casino-tab-blackjack').click();
    await a.page.waitForTimeout(1200);
    await shot(a.page, 'room-blackjack-iphone');
    await tid(a.page, 'casino-tab-slots').click();
    await tid(a.page, 'slots-bet-cap').waitFor({ state: 'visible', timeout: 8000 });
    must(/no max bet/.test(await tid(a.page, 'slots-bet-cap').textContent()), 'no-max label');
    await shot(a.page, 'room-slots-iphone');
    const sa = await session(cfg, A);
    const r = await rpcAs(cfg, sa, 'casino_slots_spin', { p_bet: 75000 });
    must(r && r.balance != null, '75,000 spin in the room');
    await noHorizontalScroll(a.page, 'room on a phone');
    await tid(a.page, 'casino-tab-leaderboard').click();
    await tid(a.page, 'casino-room-leave').click();
    await a.page.waitForLoadState('load');
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await tid(a.page, 'casino-room-door').waitFor({ state: 'visible', timeout: 8000 });
    must(psql(`select room from casino_wallets where user_id='${A.id}'`) === 'main', 'back on the main floor');
  });

  await step('no page errors', async () => {
    const errs = [...(a?.page._errors || []), ...(b?.page._errors || [])];
    must(!errs.length, errs.join(' | '));
  });
} finally {
  try { log('cleanup:', await cleanup(cfg)); } catch (e) { log('CLEANUP FAILED', String(e)); results.push(['FAIL', 'cleanup', String(e)]); }
  await browser.close();
}
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length - fails.length}/${results.length} passed`);
for (const f of fails) console.log(f[1], '\n', f[2]);
process.exit(fails.length ? 1 : 0);
