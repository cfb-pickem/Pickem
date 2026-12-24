// tools/casino/e2e/race-fixes.mjs: what the 2026-12-23 bug hunt found in racing, the bowl strip and the chest.
//
//   node tools/casino/e2e/race-fixes.mjs local [--base URL] [--vp desktop|iphone] [--shots DIR]
//
// A Diamond's win shows what the ledger paid; a bettor stood up while the tab was hidden still sees
// how the race ended; the slip warns about the table max; the daily chest waits for the race; a bowl
// bonus moves the header. LOCAL ONLY (it sets balances, clocks and bowls).
import { execFileSync } from 'node:child_process';
import { config, makeUser, noHorizontalScroll, VIEWPORTS, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') throw new Error('race-fixes.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 5100 + Math.floor(Math.random() * 3000)));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-qAtc', sql], { encoding: 'utf8' }).trim();
const vp = arg('--vp', 'desktop'), SHOTS = arg('--shots');
const wait = ms => new Promise(r => setTimeout(r, ms));
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const results = [];
const b = await launch();
let page;
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what]); log('FAIL', what, String(e?.message || e).split('\n').slice(0, 6).join(' | ')); }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/race-fixes-${vp}-${results.length}.png` }).catch(() => {});
}
const digits = s => Number(String(s).replace(/[^\d]/g, ''));
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  const SA = await session(cfg, A), SB = await session(cfg, B);
  for (const s of [SA, SB]) { await rpcAs(cfg, s, 'casino_enter'); await rpcAs(cfg, s, 'casino_daily_claim'); }
  const db = () => Number(psql(`select balance from casino_wallets where user_id = '${A.id}'`));
  const mySeat = () => psql(`select table_id from casino_seats where user_id = '${A.id}' and game = 'race' and left_at is null`);
  psql(`update casino_wallets set balance = 60000, broke_grants = 300, diamond_seen_at = now() where user_id = '${A.id}'`);
  // its own page: lib.mjs's newContext closes the chest whenever it's in the way, and the chest is under test here
  page = await (await b.newContext({ ...VIEWPORTS[vp] })).newPage();
  const errors = [];
  await page.route('**/media/**', x => x.abort());   // the holiday video: not under test, heavy on a busy machine
  page.on('pageerror', e => { if (/casino\.html/.test(page.url())) errors.push(String(e)); });
  const t = id => page.getByTestId(id);
  const header = async () => digits(await t('casino-balance').textContent());
  const hide = on => page.evaluate(h => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, on);
  const amount = async n => { await t('race-bet-amount').fill(String(n)); await t('race-bet-amount').dispatchEvent('change'); await wait(100); };
  await signInFast(cfg, page, A);
  await page.goto(cfg.base + 'casino.html#racing');
  await t('race-solo').click({ timeout: 40000 });
  await t('race-table-id').waitFor();
  await wait(500);

  await step('the slip warns when a box costs more than the table takes', async () => {
    await t('race-type-trifecta_box').click();
    for (const h of [1, 2, 3, 4]) await t(`race-horse-${h}`).click();
    await amount(2100);
    must(/Over the 50,000 max: 2,083 a combo at most/.test(await t('race-quote').textContent()), await t('race-quote').textContent());
    await noHorizontalScroll(page, 'racing');
    const cut = await page.locator('.chr-type').evaluateAll(els => els.filter(e => e.getBoundingClientRect().right > innerWidth || e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
    must(!cut.length, 'bet types cut off: ' + cut);
  });

  let pays = 0;
  await step('a Diamond win shows what was paid, bonus in; the chest waits for the race', async () => {
    psql(`update casino_wallets set balance = 12000 where user_id = '${A.id}'`);
    await t('race-type-win').click();
    await t('race-horse-1').click();
    await amount(1000);   // under 100,000 even at the longest odds: no Vegas invitation over the test
    await t('race-go').click();
    await page.waitForFunction(() => /LIVE/.test(document.querySelector('[data-testid="race-status"]').textContent));
    // horse 1 wins, 45 s from the wire (the page picks the race up again on a reload)
    const tid = mySeat();
    psql(`update casino_tables set phase = 'betting', state = state - 'order' - 'results' where id = ${tid};
          select casino_race_resolve(${tid}, array[1,2,3,4,5,6], 7);
          update casino_tables set phase_at = now() + interval '45 seconds' where id = ${tid};
          update casino_daily_claims set day = day - 1 where user_id = '${A.id}'`);
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => /LIVE/.test(document.querySelector('[data-testid="race-status"]')?.textContent || ''), null, { timeout: 40000 });
    await wait(3000);
    must(await page.locator('[data-testid="casino-daily"]:visible').count() === 0, 'no chest over the race');
    await page.locator('.chr-result').waitFor({ state: 'visible', timeout: 60000 });
    // the server pays on the first look after the post clock, a poll or two behind the picture
    for (let i = 0; i < 40 && psql(`select count(*) from casino_ledger where user_id = '${A.id}' and game = 'race' and delta > 0`) === '0'; i++) await wait(500);
    await wait(2500);
    const paid = Number(psql(`select delta from casino_ledger where user_id = '${A.id}' and game = 'race' and delta > 0 order by id desc limit 1`));
    const bonus = Number(psql(`select note->>'diamond_bonus' from casino_ledger where user_id = '${A.id}' and game = 'race' and delta > 0 order by id desc limit 1`));
    pays = paid;
    must(bonus > 0, 'a bonus was paid');
    const line = await t('race-result').textContent(), tix = await t('race-tickets').textContent();
    must(line.includes(`You cash ${paid.toLocaleString('en-US')}!`), `${line} (paid ${paid})`);
    must(tix.includes(`Bonus +${bonus.toLocaleString('en-US')}`), tix);
  });

  await step('then the chest shows', async () => {
    await t('casino-daily').first().waitFor({ timeout: 15000 });
    await t('casino-daily-open').click();
    await wait(1500);
    await t('casino-daily-ok').click({ timeout: 1500 }).catch(() => {});
    must(await header() === db(), `header ${await header()} db ${db()}`);
  });

  await step('stood up while the tab was hidden: the race is still there to read', async () => {
    await t('race-leave').click();
    await page.locator('.chr-lobby').waitFor({ state: 'visible' });
    await wait(1500);
    must(await page.locator('.chr-result').isHidden(), 'leaving on purpose: no old result');
    await t('race-join').click();
    await t('race-table-id').waitFor();
    await wait(500);
    const tid = mySeat();
    await rpcAs(cfg, SB, 'casino_sit', { p_game: 'race', p_solo: false, p_table: Number(tid) });
    await rpcAs(cfg, SB, 'casino_race_add_bet', { p_type: 'win', p_horses: [1], p_unit: 100 });
    await t('race-type-win').click();
    await t('race-horse-2').click();
    await amount(2000);
    await t('race-go').click();
    await wait(700);
    await rpcAs(cfg, SB, 'casino_race_ready');
    await wait(1200);
    await hide(true);
    await wait(800);   // a read already on its way would mark me present again
    psql(`update casino_tables set phase_at = now() - interval '1 second' where id = ${tid};
          update casino_seats set last_seen = now() - interval '95 seconds' where user_id = '${A.id}' and left_at is null`);
    await rpcAs(cfg, SB, 'casino_race_state');
    await rpcAs(cfg, SB, 'casino_race_state');
    must(mySeat() === '', 'stood up');
    await hide(false);
    await page.locator('.chr-lobby').waitFor({ state: 'visible', timeout: 15000 });
    must(await page.locator('.chr-lobby .chr-result').isVisible(), 'the result is in the lobby');
    must(/won/.test(await t('race-result').textContent()) || /You cash/.test(await t('race-result').textContent()), await t('race-result').textContent());
    await wait(1500);
    must(await header() === db(), `header ${await header()} db ${db()}`);
  });

  await step('a bowl bonus moves the header; a bowl that just ended says so', async () => {
    psql(`insert into bowlmania_games(game_id,season,bowl,kind,away,home) values (201,2026,'Duke''s Mayo Bowl','bowl','Wake','Miss St'),(202,2026,'Famous Idaho Potato Bowl','bowl','Boise','Ohio') on conflict do nothing;
      insert into all_games("GameId",cfb_season,"Status","AwayPts","HomePts","Period","Clock","Start (CT)","Away","Home") values (201,2026,'in_progress',14,10,2,'7:12','2026-12-30 19:00','Wake','Miss St'),(202,2026,'in_progress',21,20,4,'0:30','2026-12-30 17:00','Boise','Ohio') on conflict ("GameId") do update set "Status"='in_progress'`);
    await t('casino-tab-leaderboard').click();
    await hide(false);
    await t('casino-bowl-night').waitFor({ timeout: 6000 });
    await page.locator('[data-room="201"]').click();
    await page.locator('[data-room="201"][aria-pressed="true"]').waitFor({ timeout: 4000 });
    psql(`select casino_apply('${A.id}', 'bowl', 321, '{"bowl_game":"202","bonus":"potato","name":"Hot Potato","net":8000}')`);
    await hide(false);
    await wait(2500);
    must(await header() === db(), `header ${await header()} db ${db()}`);
    psql(`update all_games set "Status" = 'final' where "GameId" = 201`);
    await page.locator('[data-room="201"]').click();
    await page.getByText('That bowl just went final').first().waitFor({ timeout: 4000 });
  });
  must(!errors.length, 'page errors: ' + JSON.stringify(errors));
} catch (e) {
  results.push(['FAIL', String(e?.message || e)]); log('FAIL', String(e?.message || e).split('\n').slice(0, 6).join(' | '));
} finally { await b.close(); }
log(`${results.filter(r => r[0] === 'PASS').length} passed, ${results.filter(r => r[0] === 'FAIL').length} failed`);
process.exit(results.some(r => r[0] === 'FAIL') ? 1 : 0);
