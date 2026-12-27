// tools/casino/e2e/prizes.mjs: Picky Tower, the name plates and the prize windows on phones (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/prizes.mjs local [--shots DIR]
// Off = nothing. Then: floors and plates, a $10 Million Club member at a shared table as the others see them, a forged "somebody won",
// a real one (notice for the others, nothing over my hand until it's played, the reveal, a reload in the middle of it, my name on it),
// two people winning at once, a player leaving, one a day, reduced motion, small and wide screens.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atqc', q], { encoding: 'utf8' }).trim();
let bad = 0, n = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
sql(`update casino_tier_cfg set enabled = false; delete from casino_prize_wins; update casino_prize_windows set item = case win when 'street' then 'toilet' else 'diamond' end`);
const b = await launch(), us = [];
for (const [i, [name, bal]] of [['zzChuck', 13560295], ['zzBrian', 150001], ['zzKevin', 11800], ['zzClam', 9000]].entries()) {
  sql(`delete from teams where team_name = '${name}'`);
  const u = await makeUser(cfg, (Date.now() % 1e8) * 4 + i); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter');
  sql(`update teams set team_name = '${name}' where user_id = '${u.id}'; update casino_wallets set balance = ${bal} where user_id = '${u.id}'`);
  if (bal >= 100000) sql(`insert into casino_vip (user_id, status, club_at) values ('${u.id}', 'vegas', now()) on conflict (user_id) do update set status = 'vegas', club_at = now()`); us.push({ ...u, name });
}
const [A, B, C, D] = us;
const give = (u, win = 'street') => sql(`select casino_prize_give('${u.id}', '${win}', 'slots')`);
const item = w => sql(`select item from casino_prize_windows where win = '${w}'`);
const pages = [];
const who = async u => { const { page } = await newContext(b); await page.setViewportSize({ width: 390, height: 740 }); await signInFast(cfg, page, u); page.T = id => page.getByTestId(id); pages.push(page); return page; };
const open = async (p, h = 'leaderboard') => { await p.goto(`${cfg.base}casino.html?n=${++n}#${h}`); await p.locator('#cz-casino').waitFor({ state: 'visible' }); await p.waitForTimeout(700); for (const c of await p.locator('.czl-ok').all()) await c.click({ timeout: 20000 }).catch(() => {});   // crowned on a fresh stack
  if (await p.T('casino-welcome').isVisible()) await p.T('casino-welcome-ok').click(); };
const shot = async (p, f) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${f}.png` }); };
const [pc, pa] = await Promise.all([who(C), who(A)]);
await open(pc); await pc.waitForTimeout(1200);
ok(!(await pc.T('casino-tower').isVisible()) && !(await pc.locator('.rk-plate').count()), 'both off: no picture, plain names');
give(C); await open(pc); await pc.waitForTimeout(1200);
ok(!(await pc.T('prize-win').count()), 'off: not even a prize I already have says anything');
sql('delete from casino_prize_wins; update casino_tier_cfg set enabled = true where part in (\'prizes\', \'tower\')');

// ---- the tower
await Promise.all([open(pc), open(pa)]); await Promise.all([pc.T('tower-line').waitFor(), pa.T('tower-line').waitFor()]);
ok(await pc.locator('[data-testid="tower-main"] [data-name="zzKevin"]').count() === 1 && await pc.locator('[data-testid="tower-vegas"] [data-name="zzBrian"] .rk-plate[data-tier="vegas"]').count() === 1
  && await pc.locator('[data-testid="tower-tenm"] [data-name="zzChuck"] .rk-plate[data-tier="tenm"]').count() === 1, 'everybody on their own floor, in their own metal');
ok(await pa.locator('[data-testid="tower-tenm"][data-me]').count() === 1 && !(await pa.locator('[data-testid="tower-main"][data-me]').count()), 'my floor is marked');
await pc.waitForFunction(() => document.querySelector('.pt-p.is-here[data-name="zzChuck"]'), null, { timeout: 15000 }).then(() => ok(true, 'who is in the casino now lights up'), () => ok(false, 'who is in the casino now lights up'));
await pc.waitForFunction(() => [...document.querySelectorAll('.pt-w canvas')].every(c => c.dataset.ready && c.dataset.ready !== 'none'), null, { timeout: 20000 });
await pa.waitForTimeout(2500); await shot(pa, '1-tower-10m'); await shot(pc, '2-tower-main');
await pc.T('tower-tenm').tap({ position: { x: 60, y: 8 } });
ok(/Opens at 10,000,000\. You're 9,988,200 away\./.test(await pc.T('tower-far').textContent()), await pc.T('tower-far').textContent()); await shot(pc, '3-floor'); await pc.T('tower-close').tap();
await pa.T('tower-tenm').tap({ position: { x: 60, y: 8 } }); ok(await pa.T('tower-go').isVisible() && /your floor/.test(await pa.T('tower-far').textContent()), 'a member gets the way in'); await pa.T('tower-close').tap();
await pc.T('tower-line').tap(); ok(/1 in 1,500/.test(await pc.T('prize-odds').textContent()) && await pc.locator('.pz-shelf .is-free').count() === 8, 'the odds up front, nobody owns anything yet');
await pc.waitForTimeout(1200); await shot(pc, '4-prize'); await pc.T('prize-close').tap();
ok(await pc.locator('[data-testid="leaderboard-name"] .rk-plate[data-tier="tenm"]').count() >= 1, 'a gold plate on the board');

// ---- a member at a shared table, as somebody below sees it
sql(`update casino_wallets set room = 'main'`);
const t = (await rpcAs(cfg, A.s, 'casino_sit', { p_game: 'blackjack', p_solo: false })).table_id ?? sql(`select table_id from casino_seats where user_id = '${A.id}' order by 1 desc limit 1`);
await rpcAs(cfg, C.s, 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: Number(t) }); await rpcAs(cfg, B.s, 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: Number(t) });
await open(pc, 'blackjack');
await pc.waitForFunction(() => document.querySelector('[data-testid="bj-seat"][data-name="zzChuck"] .rk-plate[data-tier="tenm"]'), null, { timeout: 15000 }).then(() => ok(true, 'their seat has the gold plate'), () => ok(false, 'their seat has the gold plate'));
await pc.waitForFunction(() => /zzChuck/.test(document.querySelector('[data-testid="bj-dealer-says"]')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
ok(/zzChuck/.test(await pc.T('bj-dealer-says').textContent()), `the dealer knows them: ${await pc.T('bj-dealer-says').textContent()}`); await shot(pc, '5-table');

// ---- somebody else wins
const shout = p => p.evaluate(async () => { const { supabase } = await import(Object.keys(JSON.parse(document.querySelector('script[type="importmap"]')?.textContent || '{"imports":{}}').imports).includes('./js/supabaseClient.js') ? './js/supabaseClient.js' : new URL('./js/supabaseClient.js', location.href).href);
  const c = supabase.getChannels().find(x => /casino-floor/.test(x.topic)); return c.send({ type: 'broadcast', event: 'prize', payload: { id: 999, text: 'zzKevin won everything' } }); });
await shout(pa); await pc.waitForTimeout(1800);
ok(!(await pc.T('prize-notice').count()), 'a made-up win says nothing');
await pc.waitForTimeout(2600); give(A, 'club'); await shout(pa);
const told = await pc.waitForFunction(() => document.querySelector('[data-testid="prize-notice"]')?.textContent, null, { timeout: 12000 }).then(h => h.jsonValue(), () => '');   // it's only up for six seconds
ok(/zzChuck just won the fridge-size diamond/.test(told), `a real one: who and what ${told}`); await shot(pc, '6-notice');

// ---- I win, with a hand in play
await rpcAs(cfg, A.s, 'casino_leave', { p_game: 'blackjack' }); for (const u of [B, C]) await rpcAs(cfg, u.s, 'casino_leave', { p_game: 'blackjack' });
await rpcAs(cfg, C.s, 'casino_sit', { p_game: 'blackjack', p_solo: true }); await open(pc, 'blackjack');   // no clock on my own table, however slow this machine is
const it = item('street');
await pc.evaluate(async () => { window.zzHold = (await import(new URL('./js/casino/hold.js', location.href).href).catch(() => null)); });
let hand = null;   // dealt from the page, until there's one to play (a blackjack is over at once, an ace asks about insurance first)
for (let i = 0; i < 6 && !hand; i++) {
  await pc.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 15000 }).then(() => pc.T('bj-deal').tap()).catch(() => {});
  await pc.waitForFunction(() => ['bj-stand', 'bj-no-insurance'].some(t => { const b = document.querySelector(`[data-testid="${t}"]`); return b.offsetWidth && !b.disabled; }), null, { timeout: 9000 }).catch(() => {});
  if (await pc.T('bj-no-insurance').isVisible()) { await pc.T('bj-no-insurance').tap(); await pc.waitForTimeout(2500); }
  hand = await pc.T('bj-stand').isEnabled();
}
give(C); await pc.waitForTimeout(4200); await shout(pa); await pc.waitForTimeout(2500);
ok(hand && !(await pc.T('prize-win').count()), `nothing over a hand still in play${hand ? '' : ' (never got one)'}`); await shot(pc, '7-mid');
pc.T('bj-stand').tap({ timeout: 5000 }).catch(() => {});   // not waited for: the curtain can come up before the tap has reported back
await pc.T('prize-win').waitFor({ timeout: 25000 }).then(() => ok(true, 'the hand is over: the curtain'), () => ok(false, 'the hand is over: the curtain'));
await pc.waitForTimeout(400); await pc.reload(); await pc.locator('#cz-casino').waitFor({ state: 'visible' });
await pc.T('prize-win').waitFor({ timeout: 15000 }).then(() => ok(true, 'a reload in the middle of it: it plays again'), () => ok(false, 'a reload in the middle of it: it plays again'));
await pc.T('prize-ok').waitFor(); await pc.waitForFunction(() => document.querySelector('[data-testid="prize-ok"]').classList.contains('is-on'), null, { timeout: 15000 });
await pc.waitForTimeout(500); ok(/zzKevin/.test(await pc.T('prize-plate').textContent()) && await pc.T('prize-win').getAttribute('data-item') === it, 'my name on the right thing'); await shot(pc, '7-win');
ok(await pc.evaluate(() => { const r = document.querySelector('[data-testid="prize-ok"]').getBoundingClientRect(); return r.bottom <= innerHeight; }), 'the button is on the screen');
await pc.T('prize-ok').tap(); await open(pc); await pc.waitForTimeout(1500);
ok(!(await pc.T('prize-win').count()) && await pc.locator(`.pt-p.is-me [data-item="${it}"]`).count() === 1 && item('street') !== it, 'shown once, on my floor, and the next thing is in the window');
await shot(pc, '8-home'); ok(/won your prize for today/.test(await pc.T('tower-line').textContent()), 'one a day, and it says so');

// ---- two at once, and one of them leaves
sql(`delete from casino_prize_wins where user_id in ('${B.id}', '${D.id}')`);
const pd = await who(D); await open(pd);
await Promise.all([new Promise(r => { give(B); r(); }), new Promise(r => { give(D); r(); })]);
await open(pd); await pd.T('prize-win').waitFor({ timeout: 15000 }); await pd.close(); pages.pop();
const pd2 = await who(D); await pd2.emulateMedia({ reducedMotion: 'reduce' }); await open(pd2);
await pd2.T('prize-win').waitFor({ timeout: 15000 }); await pd2.waitForTimeout(600);
ok(await pd2.T('prize-ok').isVisible() && !(await pd2.locator('.pz-c').count()), 'closed the page in the middle: still waiting next time; reduced motion: no curtain'); await pd2.T('prize-ok').tap();
ok(sql(`select count(distinct item) from casino_prize_wins where user_id in ('${B.id}', '${D.id}')`) === '2', 'two winners, two different things');

// ---- sizes
await open(pa);
for (const w of [320, 375, 1280]) { await pa.setViewportSize({ width: w, height: 667 }); await pa.waitForTimeout(250); ok(await noHorizontalScroll(pa, w).then(() => true, () => false), `no sideways scroll at ${w}`); await shot(pa, `9-w${w}`); }
// ---- prizes off, tower on
sql("update casino_tier_cfg set enabled = false where part = 'prizes'"); await open(pa); await pa.waitForTimeout(1200);
ok(await pa.T('tower-tenm').isVisible() && !(await pa.locator('.pt-w').count()) && !(await pa.locator('.rk-own').count()), 'prizes off: the building stays, the windows close');
ok(!pages.some(p => p._errors?.length), `page errors: ${pages.flatMap(p => p._errors || []).join(' | ')}`);
await b.close(); process.exit(bad ? 1 : 0);
