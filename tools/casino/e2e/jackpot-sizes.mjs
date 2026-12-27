// tools/casino/e2e/jackpot-sizes.mjs: the Mini and Minor go by the size of the bet, on a phone (local only: it funds a player and moves a hit point).
//   node tools/casino/e2e/jackpot-sizes.mjs local [--base URL] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch, log } from './lib.mjs';

const args = process.argv.slice(2), arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
if (args[0] !== 'local') { console.error('local only'); process.exit(2); }
const cfg = config('local', arg('--base')), SHOTS = arg('--shots', '/tmp/jackpot-sizes'); mkdirSync(SHOTS, { recursive: true });
const psql = sql => execFileSync('psql', ['-h', '127.0.0.1', '-p', '57622', '-U', 'postgres', '-d', 'postgres', '-tAc', sql], { encoding: 'utf8', env: { ...process.env, PGPASSWORD: 'postgres' } }).trim();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const browser = await launch(); let ok = false;
try {
  const A = await makeUser(cfg, 1), S = await session(cfg, A);
  await rpcAs(cfg, S, 'casino_enter');
  psql(`select casino_apply('${A.id}', 'test', 3000000000, null)`);
  psql(`insert into casino_vip (user_id, status, club_at) values ('${A.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now()`);   // no invitation in the way
  await rpcAs(cfg, S, 'casino_room', { p_room: 'tenm' });
  psql("update casino_jackpots_big set hit_at = must_hit_by where scale > 1");
  const { page } = await newContext(browser, 'iphone'); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await signInFast(cfg, page, A); await page.goto(cfg.base + 'casino.html');
  const tid = id => page.getByTestId(id), meter = async (b, t) => (await tid(`${b}-${t}`).innerText()).replace(/\s+/g, ' ');
  const is = async (b, t, re) => { let v; for (let i = 0; i < 60; i++) { v = await meter(b, t); if (re.test(v)) return log('ok', b, t, v); await page.waitForTimeout(250); } throw new Error(`${b} ${t}: ${v}, want ${re}`); };
  const party = async () => { if (await tid('jackpot-win').isVisible().catch(() => false)) await tid('jackpot-win-ok').click(); };
  await is('casino-jackpots', 'mini', /100,000 Must hit by 250K/i);   // the Club's smallest bet, 100,000
  await page.locator('.czl-ok').click({ timeout: 25000 }).catch(() => {});   // three billion is a coronation
  await tid('casino-jackpots').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/lobby.png` });
  await page.getByTestId('casino-tab-slots').click();
  for (const [sub, board, bet] of [['classic', 'slots-jackpots', 'slots-bet'], ['video', 'vslot-jackpots', 'vslot-bet']]) {
    const box = tid(`${bet}-amount`);
    await tid(`slots-mode-${sub}`).click();
    await box.waitFor({ state: 'visible', timeout: 20000 });
    for (const [n, mini, minor] of [[100000, /by 250K 1\d\d,\d{3}/i, /by 2.5M 1,\d{3},\d{3}/i], [600000, /by 2.5M 1,\d{3},\d{3}/i, /by 25M 1\d\.\d\dM/i], [2000000000, /by 2.5B 1\.\d\dB/i, /by 25B 1\d\.\d\dB/i]]) {
      await box.fill(String(n)); await box.dispatchEvent('change');
      await is(board, 'mini', mini); await is(board, 'minor', minor);
      await noHorizontalScroll(page, `${board} at ${n}`); await tid(board).scrollIntoViewIfNeeded();
      const cut = await tid(board).evaluate(b => [...b.querySelectorAll('.cjp-m')].filter(m => m.scrollWidth > m.clientWidth + 1).map(m => m.innerText));
      must(!cut.length, `cut off at ${n}: ${cut}`);
      await page.screenshot({ path: `${SHOTS}/${board}-${n}.png` });
    }
  }
  // ten pulls at 600,000 with no hit due: ten pulls, no jackpot
  const w0 = Number(psql('select count(*) from casino_jackpot_wins'));
  for (let i = 0; i < 10; i++) await rpcAs(cfg, S, 'casino_slot_spin', { p_machine: 'classic', p_bet: 600000 });
  must(Number(psql('select count(*) from casino_jackpot_wins')) === w0, 'ten pulls at 600,000 and no jackpot');
  // and the one that is due pays over a million
  psql("update casino_jackpots_big set hit_at = amount + 1 where scale = 1000 and tier = 'mini'");
  const b = tid('vslot-bet-amount'); await b.fill('600000'); await b.dispatchEvent('change');
  await page.waitForTimeout(300); await tid('vslot-spin').click();
  await tid('jackpot-win').waitFor({ state: 'visible', timeout: 30000 }); await page.waitForTimeout(2800);
  const amt = Number((await tid('jackpot-win-amount').innerText()).replace(/\D/g, ''));
  must(amt >= 1000000 && amt === Number(psql('select amount from casino_jackpot_wins order by id desc limit 1')), `the win says ${amt}`);
  await page.screenshot({ path: `${SHOTS}/win.png` }); await party();
  must(!errors.length, errors.join('; ')); log('PASS', 'jackpots by size of bet, win', amt); ok = true;
} catch (e) { log('FAIL', String(e && e.stack || e)); } finally { await browser.close(); await cleanup(cfg); }
process.exit(ok ? 0 : 1);
