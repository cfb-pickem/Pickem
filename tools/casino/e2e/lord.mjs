// tools/casino/e2e/lord.mjs: the Lord takeover (latest wallet to cross 1,000,000 takes the crown).
//
//   node tools/casino/e2e/lord.mjs local [--base http://127.0.0.1:8790/] [--team-base 2700] [--shots DIR]
//
// LOCAL STACK ONLY, on purpose: a crowning on production is a real coronation for
// the whole league. The script refuses any other target.
//
// Seeds a test wallet at 999,950 (psql on the local stack) and spins the slots in
// the page at 100 a pull until a win carries it past 1,000,000, with a second
// player already in the casino. Checks: the jackpot coronation for the new Lord
// (once) and for the player who was already in (via the status poll); the Lord's
// crown flair; the reload statement flips to the Lord for typing (Chuck P's is
// refused); a second player crossing later takes the crown; the leaderboard's
// crown (no old-lord tag on the commissioner); the commissioner's view + reset puts Chuck P back; a
// member can't crown or reset through the API. Every user it makes, and the local
// lord / reign rows it caused, are removed at the end.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') {
  console.error('lord.mjs is local-only: a crowning on production is a real coronation.');
  process.exit(2);
}
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 2700));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const serverBal = u => Number(psql(`select balance from casino_wallets where user_id='${u.id}'`));
const setBal = (u, v) => psql(`select casino_apply('${u.id}','test',${v}-(select balance from casino_wallets where user_id='${u.id}'),'{"e2e":"lord"}'::jsonb)`);
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const RULE = 'Hit 1,000,000 Picky Bucks to take the crown.';
const CHUCK = 'Chuck P is the smartest CFB Genius I have ever met';
const stmt = n => `${n} is the smartest CFB Genius I have ever met`;

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = (p, id) => p.getByTestId(id);
const text = async (p, id) => (await tid(p, id).textContent()).trim();
// Past 100,000 the Vegas invitation pops (b8a8802); wave it off so it doesn't cover the reels.
const noInvite = async p => { const x = tid(p, 'casino-vip-later'); if (await x.isVisible().catch(() => false)) await x.click(); };
const slotsIdle = p => p.waitForFunction(() => document.querySelector('.csl')?.dataset.state === 'idle', null, { timeout: 20000 });

async function open(browser, vp, u, hash = 'slots') {
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await tid(page, 'casino-welcome').isVisible()) await tid(page, 'casino-welcome-ok').click();
  return { ctx, page };
}
async function closeCoronation(p) {
  await tid(p, 'casino-coronation-ok').waitFor({ state: 'visible', timeout: 12000 });
  await tid(p, 'casino-coronation-ok').click();
  await tid(p, 'casino-coronation').waitFor({ state: 'detached', timeout: 5000 });
}

const stale = psql('select count(*) from casino_lord where active');
if (stale !== '0') {
  // The local stack is throwaway; a lord left by an earlier run would make this one meaningless.
  log('local stack already has an active lord; ending that reign on the LOCAL stack');
  psql(`insert into casino_lord_reigns (kind, user_id, team_id, team_name, balance)
        select 'reset', user_id, team_id, team_name, balance_at_crowning from casino_lord where active`);
  psql('update casino_lord set active = false where active');
}
// The crown follows the richest live (3ca762f): rich wallets left by other e2e runs on the LOCAL
// stack would grab it, so trim them below this run's players.
psql('update casino_wallets set balance = 500000 where balance > 500000');

let A, B, C;
const browser = await launch();
try {
  A = await makeUser(cfg, 1);
  B = await makeUser(cfg, 2);
  C = await makeUser(cfg, 3, 'commish');
  let a, b, c;

  await step('before any lord: the rule on the banner, Chuck P on the statement', async () => {
    b = await open(browser, 'iphone', B, 'leaderboard');
    must(await text(b.page, 'casino-lord-text') === RULE, `banner: ${await text(b.page, 'casino-lord-text')}`);
    must((await b.page.locator('#cz-broke-phrase').textContent()).trim() === CHUCK, 'statement is Chuck P');
  });

  await step('a member cannot crown or reset through the API', async () => {
    const s = await session(cfg, B);
    let err = '';
    try { await rpcAs(cfg, s, 'casino_lord_crown', { p_uid: B.id, p_balance: 5000000 }); } catch (e) { err = String(e); }
    must(/40[134]|permission|not find/i.test(err), `casino_lord_crown not refused: ${err || 'it ran'}`);
    err = '';
    try { await rpcAs(cfg, s, 'casino_lord_admin', { p_action: 'reset' }); } catch (e) { err = String(e); }
    must(/commissioner only/.test(err), `reset not refused: ${err || 'it ran'}`);
  });

  await step('seeded at 999,950, a slots win past 1,000,000: the JACKPOT coronation for the new Lord', async () => {
    a = await open(browser, 'iphone', A);
    setBal(A, 999950);
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await tid(a.page, 'slots-bet-amount').fill('100');
    await tid(a.page, 'slots-bet-amount').dispatchEvent('change');
    let pulls = 0;
    while (serverBal(A) < 1000000 && pulls < 80) {
      if (serverBal(A) < 999950) setBal(A, 999950);
      await slotsIdle(a.page);
      await noInvite(a.page);
      await tid(a.page, 'slots-spin').click();
      pulls++;
      await a.page.waitForTimeout(300);
      await slotsIdle(a.page);
    }
    must(serverBal(A) >= 1000000, `no win in ${pulls} pulls`);
    log(`crossed on pull ${pulls}: ${serverBal(A)}`);
    await tid(a.page, 'casino-coronation').waitFor({ state: 'visible', timeout: 12000 });
    must(await tid(a.page, 'casino-coronation-ok').isHidden(), 'no dismiss during the show');
    await a.page.waitForTimeout(900);
    await shot(a.page, 'coronation-slam-iphone');
    await a.page.waitForTimeout(1900);
    await shot(a.page, 'coronation-crown-iphone');
    must(await text(a.page, 'casino-coronation-kicker') === 'You are the new Lord', 'kicker for the Lord');
    must(await text(a.page, 'casino-coronation-name') === A.name, 'name on the plate');
    must(await a.page.evaluate(() => !!document.querySelector('.csl') && document.querySelector('.csl').dataset.state === 'idle'),
      'the coronation came after the reels stopped');
    await a.page.waitForTimeout(4600);
    await shot(a.page, 'coronation-end-iphone');
    must(!/[—]/.test(await a.page.locator('.czl').textContent()), 'no em dashes');
    await closeCoronation(a.page);
    await noInvite(a.page);
    const row = JSON.parse(psql('select row_to_json(l) from casino_lord l'));
    must(row.user_id === A.id && row.active && row.team_name === A.name, `lord row ${JSON.stringify(row)}`);
    must(await tid(a.page, 'casino-lord-chip').isVisible(), 'the Lord wears the crown chip');
    must(await text(a.page, 'casino-lord-text') === `You are the Lord with ${serverBal(A).toLocaleString('en-US')} Picky Bucks. The crown is yours until somebody richer has 1,000,000.`, 'lord banner');
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await a.page.waitForTimeout(1500);
    must(await a.page.locator('.czl').count() === 0, 'coronation once');
  });

  await step('the player already in the casino gets the coronation within seconds (poll)', async () => {
    await tid(b.page, 'casino-coronation').waitFor({ state: 'visible', timeout: 15000 });
    must(await text(b.page, 'casino-coronation-kicker') === 'A new Lord has risen', 'kicker for everyone else');
    must(await text(b.page, 'casino-coronation-name') === A.name, 'names the Lord');
    await b.page.waitForTimeout(2600);
    await shot(b.page, 'coronation-everyone-iphone');
    await closeCoronation(b.page);
    must((await text(b.page, 'casino-lord-text')).startsWith(`${A.name} is the Lord with `), 'banner names the Lord');
  });

  await step('the reload statement flips to the Lord: Chuck P\'s is refused, the Lord\'s pays', async () => {
    setBal(B, 0);
    await b.page.reload();
    await tid(b.page, 'casino-broke').waitFor({ state: 'visible', timeout: 15000 });
    must((await b.page.locator('#cz-broke-phrase').textContent()).trim() === stmt(A.name), 'statement shows the Lord');
    await tid(b.page, 'casino-broke-input').fill(CHUCK);
    await tid(b.page, 'casino-broke-submit').click();
    await b.page.waitForFunction(() => /Wrong king/.test(document.querySelector('[data-testid="casino-broke-error"]')?.textContent || ''));
    await shot(b.page, 'statement-flipped-iphone');
    await tid(b.page, 'casino-broke-input').fill(stmt(A.name));
    await tid(b.page, 'casino-broke-submit').click();
    await tid(b.page, 'casino-broke').waitFor({ state: 'hidden', timeout: 5000 });
    must(serverBal(B) === 1000, 'the Lord\'s statement pays');
  });

  await step('leaderboard: the crown on the Lord, no old-lord tag on the commissioner; admin view + reset', async () => {
    c = await open(browser, 'iphone', C, 'leaderboard');
    await c.page.waitForTimeout(3500);
    if (await c.page.locator('.czl').count()) await closeCoronation(c.page);   // a wallet opened after the crowning shouldn't get one
    const lordRow = c.page.locator(`[data-testid="leaderboard-row"][data-team-id="${A.team_id}"]`);
    await lordRow.waitFor({ state: 'visible', timeout: 10000 });
    must(await lordRow.getByTestId('leaderboard-lord-mark').isVisible(), 'crown on the Lord');
    const boss = c.page.locator(`[data-testid="leaderboard-row"][data-team-id="${C.team_id}"]`);
    await boss.waitFor({ state: 'visible', timeout: 10000 });
    must(await boss.locator('.clb-tag').filter({ hasText: /fallen|old lord/i }).count() === 0, 'no fallen-king / old-lord tag');
    must(await boss.getByTestId('leaderboard-lord-mark').count() === 0, 'no crown on the commissioner');
    must(await tid(c.page, 'leaderboard-lord-admin').isVisible(), 'admin for the commissioner');
    must(await tid(b.page, 'leaderboard-lord-admin').isHidden(), 'no admin for a member');
    await tid(c.page, 'lord-admin-view').click();
    await c.page.waitForFunction(n => (document.querySelector('[data-testid="lord-admin-out"]')?.textContent || '').includes(n), A.name);
    await lordRow.scrollIntoViewIfNeeded();
    await shot(c.page, 'leaderboard-lord-iphone');
    c.page.once('dialog', d => d.accept());
    await tid(c.page, 'lord-admin-reset').click();
    await c.page.waitForFunction(() => /none \(Chuck P\)/.test(document.querySelector('[data-testid="lord-admin-out"]')?.textContent || ''));
    must(psql('select active from casino_lord') === 'f', 'reign ended');
    const st = await rpcAs(cfg, await session(cfg, B), 'casino_status');
    must(st.lord === null && st.phrase === CHUCK, `after reset: ${JSON.stringify(st.lord)} / ${st.phrase}`);
  });

  await step('after the reset, the next crossing takes the crown (latest wins)', async () => {
    setBal(B, 999000);
    setBal(B, 5000000);   // past anything A's slots win paid, or A is the richest and takes it
    const row = JSON.parse(psql('select row_to_json(l) from casino_lord l'));
    must(row.user_id === B.id && row.active, `lord row ${JSON.stringify(row)}`);
    must(Number(psql("select count(*) from casino_lord_reigns where kind = 'crowned' and user_id in ('" + A.id + "','" + B.id + "')")) === 2,
      'two coronations logged');
    await a.page.reload();
    await tid(a.page, 'casino-coronation').waitFor({ state: 'visible', timeout: 12000 });
    must(await text(a.page, 'casino-coronation-name') === B.name, 'the old Lord sees the new one crowned');
    await closeCoronation(a.page);
    must(await tid(a.page, 'casino-lord-chip').isHidden(), 'the old Lord lost the crown chip');
    await noHorizontalScroll(a.page, 'after the coronation');
  });

  for (const [who, x] of [['A', a], ['B', b], ['C', c]]) {
    if (x) {
      if (x.page._errors.length) results.push(['FAIL', `${who}: page errors`, JSON.stringify(x.page._errors)]);
      await x.ctx.close();
    }
  }
} finally {
  await browser.close();
  // The lord rows have no foreign key to the user (a crown outlives an account), so the
  // run's own LOCAL lord + reign rows go first, then the harness removes users and teams.
  const ids = [A, B, C].filter(Boolean).map(u => `'${u.id}'`).join(',');
  if (ids) {
    psql(`delete from casino_lord_reigns where user_id in (${ids}) or by_user in (${ids})`);
    psql(`delete from casino_lord where user_id in (${ids})`);
  }
  log('cleanup:', await cleanup(cfg));
  log('lord rows left on the local stack:', psql('select count(*) from casino_lord'), 'reigns:', psql('select count(*) from casino_lord_reigns'));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n', f[2]);
console.log(fails.length ? `FAIL lord (${fails.length} of ${results.length})` : `PASS lord (${results.length})`);
process.exit(fails.length ? 1 : 0);
