// tools/casino/e2e/closed.mjs: LOCAL ONLY (lite stack). The whole casino closed (casino_house(), tools/casino/games.sh):
// one line and nothing asked for after that, a page that was open notices, a hand in play is finished, and it opens again.
import * as L from './lib.mjs';
import { execFileSync } from 'node:child_process';
if (process.argv[2] !== 'local') { console.error('local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const cfg = L.config('local', arg('--base')); cfg.teamBase = 9820;
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = q => execFileSync('psql', [DB, '-tA', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
let bad = 0; const ok = (c, what) => { console.log(c ? 'PASS' : 'FAIL', what); if (!c) bad++; };
const b = await L.launch();
try {
  const [A, B] = [await L.makeUser(cfg, 1), await L.makeUser(cfg, 2)];
  const a = (await L.newContext(b, 'iphone')).page, z = (await L.newContext(b, 'iphone')).page;
  await L.signInFast(cfg, a, A); await L.signInFast(cfg, z, B);
  for (const [p, t] of [[a, 'blackjack'], [z, 'slots']]) {
    await p.goto(cfg.base + 'casino.html#' + t); await p.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
    await p.getByTestId('casino-welcome-ok').click();
  }
  await a.getByTestId('bj-solo').click(); await a.waitForTimeout(1500);
  psql(`select casino_bj_place('${A.id}', 500, array[9, 5, 7, 4, 1, 2, 3])`);   // 18 against a dealer who has to draw
  psql('select casino_house(true)');
  await z.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await z.getByTestId('casino-blocked').waitFor({ state: 'visible', timeout: 75000 });
  ok(/closed for now\. Your 10,000 Picky Bucks are safe/.test(await z.locator('#cz-gate-text').textContent()), 'a page that was open says so by itself');
  if (arg('--shots')) await z.screenshot({ path: arg('--shots') + '/closed.png' });
  let asked = 0; z.on('request', r => { if (/\/(rest|realtime)\/v1\//.test(r.url())) asked++; });
  let sockets = 0; z.on('websocket', () => { sockets++; });
  await z.waitForTimeout(65000);
  ok(asked === 0 && sockets === 0, `then asks for nothing for a minute (${asked}, ${sockets} sockets)`);
  await a.reload(); await a.getByTestId('bj-stand').waitFor({ state: 'visible', timeout: 20000 });
  await a.waitForFunction(() => !document.querySelector('[data-testid="bj-stand"]').disabled, null, { timeout: 65000 });
  await a.getByTestId('bj-stand').click();
  await a.waitForFunction(() => /Dealer wins/.test(document.querySelector('[data-testid="bj-result"]')?.textContent || '') || !document.getElementById('cz-gate').hidden, null, { timeout: 20000 });
  ok(psql(`select balance || ' ' || casino_riding('${A.id}') from casino_wallets where user_id = '${A.id}'`) === '9500 0', 'a hand in play is finished and paid as usual');
  await a.reload(); await a.getByTestId('casino-blocked').waitFor({ state: 'visible', timeout: 20000 });
  ok(/Your 9,500 Picky Bucks/.test(await a.locator('#cz-gate-text').textContent()), 'then it is closed for them too');
  ok(!a._errors.length && !z._errors.length, 'no page errors ' + [...a._errors, ...z._errors].slice(0, 3));
  psql('select casino_house(false)');
  await z.reload(); await z.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  ok(await z.getByTestId('casino-blocked').isHidden(), 'open again');
} catch (e) { ok(false, e.stack); } finally {
  psql('select casino_house(false)'); console.log(await L.cleanup(cfg)); await b.close();
}
process.exit(bad ? 1 : 0);
