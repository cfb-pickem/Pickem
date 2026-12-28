// tools/casino/e2e/evil-lock.mjs: locked in Evil Picky's Casino (js/casino/vegas.js, tools/casino/evil-lock.sh), on screen.
//
//   node tools/casino/e2e/evil-lock.mjs local [--shots DIR]     (a lite stack; LOCAL ONLY: moves balances and the lock's clock)
//
// Armed through the real tool: nothing on the page hints at it, the next spin is refused, security's scene ends on the pop-up
// with the warning, and the 24 hours run from the catch. A second player closes the page mid-scene and opens it on another
// phone: locked in all the same, the pop-up, no second scene. Then no way out at 150,000 or 900, an ad every 5 minutes that says
// why, nobody else told or changed, and when the time is up the page opens by itself.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, noHorizontalScroll, log } from './lib.mjs';

const argv = process.argv.slice(2), arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base')); cfg.teamBase = Number(arg('--team-base', 5200));
const shots = arg('--shots');
const DB = process.env.CASINO_PG, root = new URL('../../..', import.meta.url).pathname;
const psql = q => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', q], { encoding: 'utf8' }).trim();
const must = (ok, m) => { if (!ok) throw new Error(m); };
const tool = (...a) => execFileSync('bash', [`${root}tools/casino/evil-lock.sh`, ...a], { encoding: 'utf8',
  env: { ...process.env, LOCK_DB: DB, WHY: 'You kept dipping under 100,000.', SAY: "You can't leave for 24 hours." } });
const refused = async (s, fn, a, re) => { let e = ''; try { await rpcAs(cfg, s, fn, a); } catch (x) { e = String(x?.message || x); } must(re.test(e), `${fn} ${JSON.stringify(a)}: ${e || 'went through'}`); };
let ok = false; const browser = await launch();
try {
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), S = await session(cfg, A), T = await session(cfg, B);
  const C = await makeUser(cfg, 3), U = await session(cfg, C); await rpcAs(cfg, U, 'casino_enter');
  const nameOf = u => psql(`select team_name from teams where user_id = '${u.id}'`), bal = u => psql(`select balance from casino_wallets where user_id = '${u.id}'`);
  for (const s of [S, T]) await rpcAs(cfg, s, 'casino_enter');
  psql(`update casino_wallets set balance = 150000 where user_id in ('${A.id}', '${B.id}', '${C.id}')`);
  for (const s of [S, T, U]) await rpcAs(cfg, s, 'casino_vip_accept');
  psql(`update casino_wallets set balance = 150000 where user_id in ('${A.id}', '${C.id}')`);
  tool('arm', nameOf(A), 'e2e'); tool('arm', nameOf(A), 'e2e'); tool('arm', nameOf(C), 'e2e-c');
  must(psql('select count(*) from casino_evil_locks') === '2' && /armed/.test(tool('status')) && !/LOCKED IN/.test(tool('status')), 'armed, once each');
  must(!/evil_lock|"lock"|armed/.test(JSON.stringify(await rpcAs(cfg, S, 'casino_status'))), 'the server says nothing beforehand');

  const phone = async u => { const { page } = await newContext(browser, 'iphone'); page.errs = []; await page.route('https://x.test/**', r => r.fulfill({ path: `${root}img/cine/v/escort.jpg` })); page.on('pageerror', e => page.errs.push(String(e))); await signInFast(cfg, page, u); return page; };
  const page = await phone(A), errs = page.errs;
  const t = id => page.getByTestId(id), shot = n => shots && page.screenshot({ path: `${shots}/evil-lock-${n}.png` });
  const spin = async p => { await p.goto(cfg.base + 'casino.html#slots'); await p.waitForFunction(() => { const b = document.querySelector('[data-testid="slots-spin"]'); return b && !b.disabled && b.offsetParent; }, null, { timeout: 45000 }); await p.waitForTimeout(1500); };
  await spin(page);
  must(await page.evaluate(() => !document.body.classList.contains('cz-evil-lock') && !document.querySelector('.cv-modal, .cv-cine') && document.body.classList.contains('cz-vegas')), 'Las Vegas as ever');
  await shot('before');
  await t('slots-spin').click();
  await page.locator('[data-cine="cz-cine-evil-lock"]').waitFor({ timeout: 15000 });
  must(psql(`select locked_at is not null and until - locked_at = interval '24 hours' and now() - locked_at < interval '20 seconds' from casino_evil_locks where key = 'e2e'`) === 't', 'the clock started with the catch');
  for (const id of ['escort', 'escort-evil', 'evil-greet']) { await page.locator(`[data-cine][data-scene="${id}"]`).waitFor({ timeout: 15000 }); await page.waitForTimeout(1600); await shot('scene-' + id); }
  await t('casino-evil-lock').waitFor({ timeout: 20000 });
  must(bal(A) === '150000' && psql(`select count(*) from casino_ledger where user_id = '${A.id}' and game = 'slots'`) === '0', 'that spin never went in');
  must((await t('casino-evil-lock-say').textContent()) === "You can't leave for 24 hours.", 'the sentence');
  must(/^(24 hours|23 hours 59 minutes) left\. The door opens \w+day.*\(Central\)\.$/.test(await t('casino-evil-lock-left').textContent()), 'time left: ' + await t('casino-evil-lock-left').textContent());
  await page.waitForTimeout(3500); await shot('card'); must(await t('casino-evil-lock').isVisible(), 'it stays until he closes it');
  await t('casino-evil-lock-ok').click();
  await page.waitForFunction(() => document.body.classList.contains('cz-evil') && !document.querySelector('.cv-cine'), null, { timeout: 30000 });
  await page.goto(cfg.base + 'casino.html#leaderboard'); await page.reload();
  await t('casino-evil-lock-bar').waitFor({ timeout: 45000 }); await page.waitForTimeout(1500);
  must(await page.locator('.cv-modal, .cv-cine').count() === 0, 'once');
  log('PASS caught at the next spin: the scene, the warning, the room');

  const p2 = await phone(C); await spin(p2); await p2.getByTestId('slots-spin').click();
  await p2.locator('[data-cine="cz-cine-evil-lock"]').waitFor({ timeout: 15000 }); await p2.context().close();
  must(/LOCKED IN/.test(tool('status')) && (await rpcAs(cfg, U, 'casino_status')).diamond.room === 'evil', 'closed mid-scene: locked in all the same');
  const p3 = await phone(C); await p3.goto(cfg.base + 'casino.html#leaderboard'); await p3.getByTestId('casino-evil-lock').waitFor({ timeout: 45000 });
  must(await p3.locator('.cv-cine').count() === 0, 'the pop-up, not the scene again'); await p3.getByTestId('casino-evil-lock-ok').click(); await p3.getByTestId('casino-evil-lock').waitFor({ state: 'detached' });
  await p3.waitForTimeout(800); must(psql(`select seen_at is not null from casino_evil_locks where key = 'e2e-c'`) === 't', 'seen'); await p3.context().close();
  log('PASS closing the page dodges nothing');
  must(await t('casino-vip-leave').count() === 0, 'no Main floor button');
  must(await page.locator('[data-testid="casino-vip-invite"], [data-testid="casino-curb"], [data-testid="casino-vip-door"]').count() === 0, 'no invitation, no curb');
  await noHorizontalScroll(page, 'the lobby'); await shot('bar');
  
  for (const p_room of ['main', 'high', 'vegas', 'tenm', 'club100']) await refused(S, 'casino_room', { p_room }, /can't leave/);
  await refused(S, 'casino_vip_accept', {}, /can't leave/); await refused(S, 'casino_rob', {}, /can't leave/);
  await refused(S, 'casino_evil_free', { p_uid: A.id }, /permission denied|not find|42501|PGRST202/i);
  psql(`update casino_wallets set balance = 900 where user_id = '${A.id}'`);
  const low = (await rpcAs(cfg, S, 'casino_status')).diamond;
  must(low.room === 'evil' && low.min_bet === 1 && low.vip.status === 'evil', 'at 900 still inside: ' + low.room);
  await page.reload(); await t('casino-evil-lock-bar').waitFor({ timeout: 45000 }); await page.waitForTimeout(2500);
  must(await page.locator('.cv-cine').count() === 0, 'no throw-out scene');
  await rpcAs(cfg, S, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  log('PASS no way out, above and below 100,000');

  const you = (await rpcAs(cfg, T, 'casino_status')).diamond;
  must(you.room === 'vegas' && !you.vip.lock, 'the other player is where he was');
  await rpcAs(cfg, S, 'casino_here', { p_game: 'blackjack' });
  const seen = (await rpcAs(cfg, T, 'casino_here', { p_game: 'lobby' })).playing.find(p => !p.me);
  must(seen && seen.room === 'main' && !/evil/i.test(JSON.stringify(seen)), 'the floor list keeps it quiet: ' + JSON.stringify(seen));
  await rpcAs(cfg, T, 'casino_room', { p_room: 'main' });

  // the ads: Picky's Store open to everybody
  psql(`select casino_store_put('[{"id": "zip", "sort": 1, "name": "Clubhouse Quarter-Zip", "blurb": "x", "price": "$1", "url": "https://x.test/", "img": "https://x.test/a.jpg"}, {"id": "turf", "sort": 2, "name": "Turf Rug", "blurb": "x", "price": "$1", "url": "https://x.test/", "img": "https://x.test/b.jpg"}]', false)`);
  psql("update casino_extras_cfg set enabled = true where part in ('punish', 'ad')"); psql('update casino_lounge_cfg set store = true');
  const played = (u, s) => psql(`insert into casino_play_streaks (user_id, ad_secs, started_at, last_at) values ('${u.id}', ${s}, now(), now()) on conflict (user_id) do update set ad_secs = ${s}, started_at = now(), last_at = now(), ad_at = null`);
  const due = async s => (await rpcAs(cfg, s, 'casino_status')).diamond.punish;
  played(A, 295); played(B, 1700); must(!(await due(S)) && !(await due(T)), 'under 5 minutes, and under 30: no ad');
  played(A, 300); must(await due(S) && !(await due(T)), 'his ad at 5 minutes, nobody else\'s');
  await page.reload(); await t('casino-pitch').waitFor({ timeout: 45000 }); await page.waitForTimeout(700); await shot('ad');
  must(/^Part of your punishment: an ad every 5 minutes\.$/.test(await t('casino-pitch-evil').textContent()), 'it says why');
  await t('casino-pitch-skip').click(); await t('casino-pitch').waitFor({ state: 'detached' });
  played(B, 1800); const pb = await phone(B); await pb.goto(cfg.base + 'casino.html#leaderboard'); await pb.getByTestId('casino-pitch').waitFor({ timeout: 45000 });
  must(await pb.getByTestId('casino-pitch-evil').count() === 0, 'an ordinary ad is as it was'); await pb.context().close();
  log('PASS an ad every 5 minutes, his only');

  psql(`update casino_wallets set balance = 200000 where user_id = '${A.id}'`);
  psql("update casino_evil_locks set until = now() + interval '14 seconds'");
  await page.reload(); await t('casino-evil-lock-bar').waitFor({ timeout: 45000 }); await shot('last');
  await t('casino-evil-lock-bar').waitFor({ state: 'detached', timeout: 40000 });   // nobody does anything
  must(!(await page.evaluate(() => document.body.classList.contains('cz-evil') || document.body.classList.contains('cz-evil-lock'))), 'the page is the normal casino again');
  await rpcAs(cfg, S, 'casino_room', { p_room: 'main' });
  const led = psql(`select count(*) from casino_ledger where user_id = '${A.id}' and game in ('vegas', 'robbery')`);
  must(led === '1', 'no gift, no loot: ' + led);
  played(A, 1700); must(!(await due(S)), 'and 30 minutes between ads again');
  await shot('out');
  must(!errs.length, 'page errors: ' + errs.join(' | '));
  ok = true; log('PASS out by itself, and nothing was paid');
} catch (e) { log('FAIL', String(e?.stack || e)); } finally { await browser.close(); psql('delete from casino_evil_locks'); log('cleanup:', await cleanup(cfg)); }
process.exit(ok ? 0 : 1);
