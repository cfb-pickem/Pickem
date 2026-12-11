// tools/casino/e2e/lord.mjs: the new Lord (first wallet to 1,000,000 Picky Bucks, once ever).
//
//   node tools/casino/e2e/lord.mjs local [--base http://127.0.0.1:8790/] [--team-base 2700] [--shots DIR]
//
// LOCAL STACK ONLY, on purpose: the crown can be won exactly once, so crowning a
// test user on production would hand the real crown to "zz Casino Test" forever.
// The script refuses any other target.
//
// Seeds a test wallet at 999,950 (psql on the local stack), spins the slots in the
// page at 100 a pull until a win carries it past 1,000,000 (any win does), then
// checks: the crowning moment shows for that player (once), the banner names the
// lord for everyone else, a new player's welcome gift comes from the new lord,
// the casino_lord row is right, and a member can't crown through the API.
// Every user it makes, and the local lord row it crowned, is removed at the end.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, noHorizontalScroll, launch, log, WELCOME } from './lib.mjs';

const argv = process.argv.slice(2);
if ((argv[0] || 'local') !== 'local') {
  console.error('lord.mjs is local-only: crowning a test user on production would take the one-time crown for good.');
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
const RULE = 'First to 1,000,000 Picky Bucks becomes the new Lord';

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = (p, id) => p.getByTestId(id);
const text = async (p, id) => (await tid(p, id).textContent()).trim();
const slotsIdle = p => p.waitForFunction(() => document.querySelector('.csl')?.dataset.state === 'idle', null, { timeout: 20000 });

async function open(browser, vp, u, hash = 'slots') {
  const { ctx, page } = await newContext(browser, vp);
  await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}

const stale = psql('select team_id from casino_lord');
if (stale) {
  // The local stack is throwaway; a lord left by an earlier run would make this one meaningless.
  log(`local stack already has a lord (team ${stale}); removing it from the LOCAL stack`);
  psql('delete from casino_lord');
}

let A, B, crowned = false;
const browser = await launch();
try {
  A = await makeUser(cfg, 1);
  B = await makeUser(cfg, 2);
  let a, b;

  await step('before any lord: the banner states the rule and the welcome gift is from the lord and leader', async () => {
    b = await open(browser, 'iphone', B);
    must(await tid(b.page, 'casino-welcome').isVisible(), 'first visit shows the welcome gift');
    must(await text(b.page, 'casino-welcome-text') === WELCOME, `welcome text: ${await text(b.page, 'casino-welcome-text')}`);
    await tid(b.page, 'casino-welcome-ok').click();
    must(await text(b.page, 'casino-lord-text') === RULE, `banner: ${await text(b.page, 'casino-lord-text')}`);
    await noHorizontalScroll(b.page, 'banner on a phone');
    await shot(b.page, 'rule-banner-iphone');
  });

  await step('a member cannot crown through the API (RPC refused, table insert refused)', async () => {
    const s = await session(cfg, B);
    let err = '';
    try { await rpcAs(cfg, s, 'casino_lord_crown', { p_uid: B.id, p_balance: 5000000 }); } catch (e) { err = String(e); }
    must(/40[134]|permission|not find/i.test(err), `casino_lord_crown not refused: ${err || 'it ran'}`);
    const r = await fetch(`${cfg.api}/rest/v1/casino_lord`, { method: 'POST',
      headers: { apikey: cfg.anon, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: B.id, team_name: 'hack', balance_at_crowning: 1 }) });
    must(!r.ok, `insert into casino_lord answered ${r.status}`);
    must(psql('select count(*) from casino_lord') === '0', 'nobody crowned');
  });

  await step('seeded at 999,950, a slots win past 1,000,000 crowns the player with the crowning moment', async () => {
    a = await open(browser, 'desktop', A);
    if (await tid(a.page, 'casino-welcome').isVisible()) await tid(a.page, 'casino-welcome-ok').click();
    setBal(A, 999950);
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    must(await text(a.page, 'casino-lord-text') === RULE, 'banner before the win');
    await tid(a.page, 'slots-bet-amount').fill('100');
    await tid(a.page, 'slots-bet-amount').dispatchEvent('change');
    let pulls = 0;
    while (serverBal(A) < 1000000 && pulls < 60) {
      if (serverBal(A) < 999950) setBal(A, 999950);
      await slotsIdle(a.page);
      await tid(a.page, 'slots-spin').click();
      pulls++;
      await a.page.waitForTimeout(300);
      await slotsIdle(a.page);
    }
    const bal = serverBal(A);
    must(bal >= 1000000, `no win in ${pulls} pulls (balance ${bal})`);
    crowned = true;
    log(`crossed on pull ${pulls}: ${bal}`);
    await tid(a.page, 'casino-lord-crowned').waitFor({ state: 'visible', timeout: 10000 });
    await a.page.waitForTimeout(600);
    await shot(a.page, 'crowned-desktop');
    const t = await text(a.page, 'casino-lord-crowned-text');
    must(t.includes(A.name) && /Chuck P is deposed/.test(t) && t.includes('new Lord'), `crowning text: ${t}`);
    must(await text(a.page, 'casino-lord-text') === 'You are the new Lord. Chuck P has been deposed.', `lord's banner: ${await text(a.page, 'casino-lord-text')}`);
    await tid(a.page, 'casino-lord-crowned-ok').click();
    must(await tid(a.page, 'casino-lord-crowned').isHidden(), 'crowning moment closes');
    const row = JSON.parse(psql(`select row_to_json(l) from casino_lord l`));
    must(row.team_id === A.team_id && row.user_id === A.id && row.team_name === A.name, `lord row ${JSON.stringify(row)}`);
    must(row.balance_at_crowning >= 1000000 && row.balance_at_crowning <= bal, `balance_at_crowning ${row.balance_at_crowning}`);
  });

  await step('the crowning moment shows once: a reload keeps the banner, not the modal', async () => {
    must(crowned, 'not crowned');
    await a.page.reload();
    await a.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    await a.page.waitForTimeout(1500);
    must(await tid(a.page, 'casino-lord-crowned').isHidden(), 'modal came back on reload');
    must(await text(a.page, 'casino-lord-text') === 'You are the new Lord. Chuck P has been deposed.', 'lord banner after reload');
  });

  await step('the crown never moves: a second player past 1,000,000 is not the lord', async () => {
    must(crowned, 'not crowned');
    setBal(B, 1500000);
    must(JSON.parse(psql('select row_to_json(l) from casino_lord l')).team_id === A.team_id, 'lord changed');
    setBal(B, 10000);
  });

  await step('everyone else: the banner names the new lord, no crowning moment', async () => {
    must(crowned, 'not crowned');
    await b.page.reload();
    await b.page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
    const want = `All hail ${A.name}, the new Lord. Chuck P has been deposed.`;
    must(await text(b.page, 'casino-lord-text') === want, `banner: ${await text(b.page, 'casino-lord-text')}`);
    must(await tid(b.page, 'casino-lord-crowned').isHidden(), 'B got the crowning moment');
    await noHorizontalScroll(b.page, 'crowned banner on a phone');
    await shot(b.page, 'lord-banner-iphone');
  });

  await step('a new player after the crowning: the welcome gift comes from the new lord', async () => {
    must(crowned, 'not crowned');
    const C = await makeUser(cfg, 3);
    const c = await open(browser, 'iphone', C);
    must(await tid(c.page, 'casino-welcome').isVisible(), 'first visit shows the welcome gift');
    const want = `Welcome to Picky's loser casino! Your lord and leader, ${A.name}, has gifted you $10,000 picky bucks to play!`;
    must(await text(c.page, 'casino-welcome-text') === want, `welcome text: ${await text(c.page, 'casino-welcome-text')}`);
    must(!c.page._errors.length, `page errors: ${c.page._errors.join(' | ')}`);
    await c.ctx.close();
  });

  for (const [who, x] of [['A', a], ['B', b]]) {
    if (x) {
      if (x.page._errors.length) results.push(['FAIL', `${who}: page errors`, x.page._errors.join(' | ')]);
      await x.ctx.close();
    }
  }
} finally {
  await browser.close();
  // The lord row has no foreign key to the user (the crown outlives an account), so
  // the run's own local lord goes first, then the harness removes users and teams.
  if (A) psql(`delete from casino_lord where user_id = '${A.id}'`);
  log('cleanup:', await cleanup(cfg));
  log('lord rows left on the local stack:', psql('select count(*) from casino_lord'));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n', f[2]);
console.log(fails.length ? `FAIL lord (${fails.length} of ${results.length})` : `PASS lord (${results.length})`);
process.exit(fails.length ? 1 : 0);
