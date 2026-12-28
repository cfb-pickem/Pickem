// tools/casino/e2e/forgotten.mjs: a broke club member with old craps bets still up (Charlie, 2026-12-28). His page shows the bets
// riding; the casino's minute brings them back; losing them brings the 1,000. LOCAL lite stack only:
//   source /tmp/czlite/8871/env.sh; node tools/casino/e2e/forgotten.mjs local --base $BASE [--shots dir]
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('forgotten.mjs is local only'); process.exit(2); }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = config('local', arg('--base', 'http://127.0.0.1:8871/')), shots = arg('--shots');
cfg.teamBase = 9400;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const browser = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u);
  await rpcAs(cfg, s, 'casino_enter');
  sql(`insert into casino_vip (user_id, club_at) values ('${u.id}', now()) on conflict (user_id) do update set club_at = now();
    update casino_wallets set balance = 158, diamond_seen_at = now(), black_seen_at = now(), lord_seen_reign = 99999 where user_id = '${u.id}';
    select casino_craps_resolve('${u.id}', '[{"kind":"place","num":5,"amount":80},{"kind":"place","num":6,"amount":78}]', 1, 3);
    update casino_rounds set updated_at = now() - interval '6 days' where user_id = '${u.id}' and status = 'open'`);
  const { page } = await newContext(browser, 'iphone');
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await signInFast(cfg, page, u);
  const text = async () => ({ bal: (await page.getByTestId('casino-balance').first().innerText()).replace(/[^\d]/g, ''), rid: (await page.locator('#cz-riding').innerText()).trim() });
  const open = async name => { await page.goto(`${cfg.base}casino.html`); await page.waitForTimeout(5000); if (shots) await page.screenshot({ path: `${shots}/forgotten-${name}.png` }); return text(); };
  let t = await open('1-stuck');
  ok(t.bal === '0' && /158/.test(t.rid), `before: ${JSON.stringify(t)}`);
  sql('select casino_forgotten()');
  t = await open('2-back');
  ok(t.bal === '158' && !t.rid, `the bets came back: ${JSON.stringify(t)}`);
  sql(`select casino_apply('${u.id}', 'slots', -158, '{}')`);
  t = await open('3-reload');
  ok(t.bal === '1000' && !t.rid, `truly out, the club pays: ${JSON.stringify(t)}`);
  ok(sql(`select count(*) from casino_ledger where user_id = '${u.id}' and game = 'broke'`) === '1', 'one reload');
  ok(!errs.length, `no page errors ${errs.join(' | ')}`);
} finally { await cleanup(cfg); await browser.close(); }
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
