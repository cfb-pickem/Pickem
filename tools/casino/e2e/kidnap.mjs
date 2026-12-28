// tools/casino/e2e/kidnap.mjs: kidnapping Mrs. Picky to get out of Evil Picky's lock (js/casino/kidnap.js), on a phone.
//
//   node tools/casino/e2e/kidnap.mjs local [--base URL] [--shots DIR]     (a lite stack; LOCAL ONLY: moves balances and clocks)
//
// Caught, warned, offered, said no: still locked, the bar still has the way out. Picky's link goes straight to the deal; a double
// tap and a reload in the middle of the scene are safe; the lock and the ads are gone, no chips moved, and the Las Vegas gift is
// still once in 24 hours. The same link does nothing for anybody else, and nobody unpunished can call it.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, noHorizontalScroll, log } from './lib.mjs';

const argv = process.argv.slice(2), arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base')); cfg.teamBase = Number(arg('--team-base', 5500));
const shots = arg('--shots'), DB = process.env.CASINO_PG, root = new URL('../../..', import.meta.url).pathname;
const psql = q => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', q], { encoding: 'utf8' }).trim();
const must = (ok, m) => { if (!ok) throw new Error(m); };
const tool = (...a) => execFileSync('bash', [`${root}tools/casino/evil-lock.sh`, ...a], { encoding: 'utf8',
  env: { ...process.env, LOCK_DB: DB, WHY: 'You kept dipping under 100,000.', SAY: "You can't leave for 24 hours." } });
const refused = async (s, re) => { let e = ''; try { await rpcAs(cfg, s, 'casino_evil_kidnap'); } catch (x) { e = String(x?.message || x); } must(re.test(e), `kidnap: ${e || 'went through'}`); };
let ok = false; const browser = await launch();
try {
  const [A, B] = await Promise.all([makeUser(cfg, 1), makeUser(cfg, 2)]), [S, T] = await Promise.all([session(cfg, A), session(cfg, B)]);
  const bal = (u, n) => psql(`update casino_wallets set balance = ${n} where user_id = '${u.id}'`), has = u => psql(`select balance from casino_wallets where user_id = '${u.id}'`);
  const gifts = u => psql(`select count(*) from casino_ledger where user_id = '${u.id}' and game = 'vegas'`);
  for (const s of [S, T]) await rpcAs(cfg, s, 'casino_enter');
  bal(A, 150000); bal(B, 150000);
  for (const s of [S, T]) await rpcAs(cfg, s, 'casino_vip_accept');   // both had today's gift: 200,000
  const name = psql(`select team_name from teams where user_id = '${A.id}'`);
  tool('arm', name, 'e2e-kid'); tool('offer', name);
  must(!/evil_lock|"lock"|"offer"|kidnap|hostage/i.test(JSON.stringify(await rpcAs(cfg, S, 'casino_status'))), 'the server says nothing beforehand');
  await refused(S, /already free to go/); await refused(T, /already free to go/);

  const phone = async u => { const { page } = await newContext(browser, 'iphone'); page.errs = []; page.on('pageerror', e => page.errs.push(String(e))); await signInFast(cfg, page, u); return page; };
  const page = await phone(A), t = id => page.getByTestId(id), shot = n => shots && page.screenshot({ path: `${shots}/kidnap-${n}.png` });
  const open = async (p, url, id) => { await p.goto(cfg.base + url); if (id) await p.getByTestId(id).waitFor({ timeout: 45000 }); };
  await open(page, 'casino.html?kidnap#slots');   // too early: only the casino
  await page.waitForFunction(() => { const b = document.querySelector('[data-testid="slots-spin"]'); return b && !b.disabled && b.offsetParent; }, null, { timeout: 45000 });
  await page.waitForTimeout(1500); must(await page.locator('.cv-modal, .cv-cine').count() === 0, 'nothing before the scene');
  await t('slots-spin').click();
  await t('casino-evil-lock').waitFor({ timeout: 45000 }); must(await t('casino-kidnap').count() === 0, 'the warning first');
  await t('casino-evil-lock-ok').click(); await t('casino-kidnap').waitFor({ timeout: 30000 }); await page.waitForTimeout(1600); await shot('deal');
  await noHorizontalScroll(page, 'the deal');
  await t('casino-kidnap-no').click(); await t('casino-kidnap').waitFor({ state: 'detached' });
  must((await rpcAs(cfg, S, 'casino_status')).diamond.vip.lock.offer === true, 'said no: still locked in');
  log('PASS caught, warned, offered, declined');

  await open(page, 'casino.html#leaderboard', 'casino-evil-lock-bar'); await page.waitForTimeout(1500); await shot('bar');
  must(await page.locator('.cv-modal, .cv-cine').count() === 0, 'it doesn\'t ask again by itself'); await noHorizontalScroll(page, 'the bar');
  await t('casino-kidnap-open').click(); await t('casino-kidnap').waitFor({ timeout: 20000 }); await t('casino-kidnap-no').click(); await t('casino-kidnap').waitFor({ state: 'detached' });
  await page.close();

  const p2 = await phone(A); await open(p2, 'casino.html?kidnap', 'casino-kidnap');   // another phone, Picky's text
  const before = has(A);
  await p2.getByTestId('casino-kidnap-yes').dblclick();
  await p2.locator('[data-cine="cz-cine-kidnap"]').waitFor({ timeout: 15000 });
  must(psql(`select kidnap_at is not null and freed_at = kidnap_at from casino_evil_locks where key = 'e2e-kid'`) === 't', 'the lock ended before the scene');
  const at = psql(`select kidnap_at from casino_evil_locks where key = 'e2e-kid'`);
  await p2.getByTestId('casino-kidnap-out').waitFor({ timeout: 20000 }); await p2.waitForTimeout(1500); if (shots) await p2.screenshot({ path: `${shots}/kidnap-hideout.png` });
  await p2.getByTestId('casino-kidnap-done').click();
  await p2.waitForFunction(() => !document.body.classList.contains('cz-evil') && !document.body.classList.contains('cz-evil-lock') && !document.querySelector('.cv-cine'), null, { timeout: 20000 });
  await p2.waitForTimeout(1200); if (shots) await p2.screenshot({ path: `${shots}/kidnap-out.png` });
  await rpcAs(cfg, S, 'casino_evil_kidnap');   // a lost answer, asked again
  must(psql(`select kidnap_at from casino_evil_locks where key = 'e2e-kid'`) === at, 'once');
  const d = await rpcAs(cfg, S, 'casino_status');
  must(!d.diamond.vip.lock && d.diamond.vip.status === 'vegas' && has(A) === before && before === '200000', 'out, in Las Vegas as before, no chips moved');
  for (const p_room of ['main', 'vegas']) await rpcAs(cfg, S, 'casino_room', { p_room });
  must(psql(`select casino_ad_every('${A.id}') = casino_ad_every() and casino_punish_at('${A.id}') = casino_punish_at()`) === 't', 'the ads are everybody\'s again');
  await p2.goto(cfg.base + 'casino.html#slots'); await p2.waitForFunction(() => { const b = document.querySelector('[data-testid="slots-spin"]'); return b && !b.disabled && b.offsetParent; }, null, { timeout: 45000 });
  await rpcAs(cfg, S, 'casino_slot_spin', { p_machine: 'tailgate', p_bet: 5000 }).then(() => {}, e => { throw new Error('a normal bet: ' + e); });
  must(!p2.errs.length, 'page errors: ' + p2.errs.join(' | ')); await p2.close();
  log('PASS the link, a double tap: out at once, for free, and playing');

  for (let i = 0; i < 4; i++) {   // the bonus is still once in 24 hours
    bal(A, 99999); bal(A, 100001);
    const v = (await rpcAs(cfg, S, 'casino_status')).diamond.vip; must(v.status === 'invited' && v.paid === true, 'no gift promised');
    must((await rpcAs(cfg, S, 'casino_vip_accept')).balance === 100001, 'no gift paid');
  }
  must(gifts(A) === '1', 'one gift: ' + gifts(A));
  log('PASS dipping and climbing back still pays nothing');

  const p3 = await phone(B); await open(p3, 'casino.html?kidnap#leaderboard', 'leaderboard-row').catch(() => {}); await p3.waitForTimeout(3000);
  must(await p3.locator('[data-testid="casino-kidnap"], [data-testid="casino-kidnap-open"], .cv-cine').count() === 0, 'the link is only the casino for anybody else'); await p3.close();
  await refused(T, /already free to go/); must(has(B) === '200000', 'and nothing moved');
  ok = true; log('PASS nobody else');
} catch (e) { log('FAIL', String(e?.stack || e)); } finally { await browser.close(); log('cleanup:', await cleanup(cfg)); }
process.exit(ok ? 0 : 1);
