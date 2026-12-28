// tools/casino/e2e/bonus.mjs: bonus bets on a phone, from the lobby and the note to a win in real chips (docs/casino.md, "Bonus bets"). A lite stack.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/bonus.mjs local slots|roulette [--shots DIR]     (a stack each, side by side)
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, noHorizontalScroll } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atqc', q], { encoding: 'utf8' }).trim();
let bad = 0; const PART = argv.includes('roulette') ? 'roulette' : 'slots';
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
sql(`update casino_tier_cfg set enabled = true where part in ('tax', 'share', 'bonus', 'tower')`);
const u = await makeUser(cfg, (Date.now() % 1e8) * 4); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter');
const give = (n, bal, mins = 300) => sql(`insert into casino_bonus (user_id, granted, remaining, expires_at) values ('${u.id}', ${n}, ${n}, now() + interval '${mins} minutes') on conflict (user_id) do update set granted = ${n}, remaining = ${n}, expires_at = excluded.expires_at; update casino_wallets set balance = ${bal} where user_id = '${u.id}'`);
const bal = () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`)), left = () => Number(sql(`select remaining from casino_bonus where user_id = '${u.id}'`));
const last = () => sql(`select game || ' ' || bet || ' ' || paid || ' ' || coalesce(detail->'spot'->>'kind', '') from casino_bonus_bets where user_id = '${u.id}' order by id desc limit 1`).split(' ');
const b = await launch(), { page: p } = await newContext(b); await p.setViewportSize({ width: 375, height: 667 }); await signInFast(cfg, p, u); const T = id => p.getByTestId(id); p.setDefaultTimeout(12000);
const shot = async f => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${f}.png` }); };
let n = 0;
const open = async tab => { await p.goto(`${cfg.base}casino.html?n=${++n}#${tab}`); await p.locator('#cz-casino').waitFor({ state: 'visible' }); await p.waitForTimeout(900);
  for (const c of await p.locator('.czl-ok').all()) await c.click({ timeout: 20000 }).catch(() => {});
  if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click(); };
const onScreen = id => T(id).evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; });
const header = async () => Number((await p.locator('#cz-balance').innerText()).replace(/\D/g, ''));

let w0, was, g, bet, paid;
if (PART === 'slots') {
// ---- nothing to bet: nothing about it anywhere
await open('leaderboard'); ok(!(await T('casino-bonus').isVisible()), 'no bonus: no row in the lobby');
await open('slots/classic'); await T('slots-spin').waitFor(); ok(!(await T('slots-bonus').isVisible()), 'and no box on the slots');
// ---- with a bonus
give(22727, 0); await open('leaderboard'); ok(await T('casino-broke').waitFor().then(() => true, () => false), 'at 0 chips the reload comes first, as always'); give(22727, 1000); await open('leaderboard'); await T('casino-bonus-left').waitFor({ timeout: 15000 });
ok(/22,727 in bonus bets/.test(await T('casino-bonus').innerText()) && /by \w{3} \d+ [AP]M Central/.test(await T('casino-bonus').innerText()), 'the lobby: how much, and until when'); ok(await noHorizontalScroll(p, 'lobby').then(() => true, () => false), 'fits'); await shot('b1-lobby');
await T('casino-bonus-slots').tap(); await T('slots-bonus-says').waitFor({ timeout: 15000 });
ok(/22,727 in bonus bets/.test(await T('slots-bonus-says').innerText()) && /No jackpots/.test(await T('slots-bonus-says').innerText()) && !(await T('slots-bet-amount').isVisible()), 'straight to the slots with the bonus box open, my own bet box away');
ok(await T('slots-bonus-amount').inputValue() === '4545' && await T('slots-spin').isEnabled(), 'it opens on a fifth of it, more than the wallet has, and Spin works'); await p.waitForTimeout(700); ok(await onScreen('slots-spin') && await onScreen('slots-bonus-amount'), 'Spin and the amount are on a small phone\'s screen'); await shot('b2-slots');
const spin = async () => { const was = left(); await T('slots-spin').tap(); await p.waitForTimeout(300); await p.waitForFunction(() => document.querySelector('.csl').dataset.state === 'idle', null, { timeout: 30000 }); return was; };
w0 = bal(); was = await spin(); [g, bet, paid] = last();
ok(g === 'slots' && Number(bet) === 4545 && left() === was - 4545 && bal() === w0 + Number(paid), `a spin: ${bet} from the bonus, ${paid} to the wallet`);
ok(await header() === bal() && (await T('slots-bonus').innerText()).includes(left().toLocaleString('en-US')), 'the header and what\'s left are right'); await shot('b3-after');
// until one wins, without the show
await p.emulateMedia({ reducedMotion: 'reduce' }); give(50000, 1000); await open('slots/classic'); await T('slots-bonus-use').tap({ timeout: 15000 }); await T('slots-bonus-amount').fill('1000');
let won = null; for (let i = 0; i < 46 && !won; i++) { await spin(); if (Number(last()[2])) won = last(); }
ok(won && Number(won[1]) === 1000 && Number(won[2]) >= 2000 && bal() === 1000 + Number(won[2]) && await header() === bal(), `a win is real chips, the stake too: ${won}`); await shot('b4-win');
await T('slots-bonus-amount').fill('999999'); await T('slots-bonus-amount').blur(); ok(await T('slots-bonus-amount').inputValue() === String(left()), 'typed more than I have: cut to what\'s left');
await T('slots-bonus-chips').tap(); ok(await T('slots-bet-amount').isVisible() && !(await T('slots-bonus-amount').count()), 'My chips: the normal bet box');
await p.emulateMedia({ reducedMotion: null }); w0 = bal(); was = left(); await p.waitForTimeout(300); await spin(); ok(left() === was && bal() !== w0, 'and a normal spin leaves the bonus alone'); ok(await onScreen('slots-spin'), 'Spin is on the screen with the bonus row above my own bet box'); await shot('b4-mychips');
give(500, 3000); await open('slots/classic'); await T('slots-bonus-use').tap({ timeout: 15000 }); await T('slots-bonus-all').tap(); await spin(); ok(left() === 0 && !(await T('slots-bonus').isVisible()) && await T('slots-bet-amount').isVisible(), 'all of it: the box goes, my bet box is back');
} else {
// ---- roulette
give(10000, 3000); await open('tables/roulette'); await T('roulette-red').waitFor(); await T('roulette-black').tap(); await T('roulette-bonus-use').tap({ timeout: 15000 });
ok(await T('roulette-bets').locator('li').count() === 0 && !(await T('roulette-chip-amount').isVisible()), 'bonus on: my chips are off the felt');
await T('roulette-red').tap(); await T('roulette-black').tap(); const li = await T('roulette-bets').locator('li').allInnerTexts();
ok(li.length === 1 && /Black/.test(li[0]) && /2,000/.test(li[0]), `one spot: the chip moved, ${li}`); await T('roulette-bonus-amount').fill('2500'); await T('roulette-bonus-amount').blur(); ok(/2,500/.test(await T('roulette-bets').innerText()), 'a new amount is on the felt'); await T('roulette-double').tap(); ok(await T('roulette-bets').locator('li').count() === 1 && /2,500/.test(await T('roulette-bets').innerText()), 'Double doesn\'t get around it');
await T('roulette-bonus').scrollIntoViewIfNeeded(); await shot('b5-roulette'); await T('roulette-spin').tap(); await p.waitForFunction(() => !document.querySelector('[data-testid="roulette-spin"]').disabled, null, { timeout: 60000 });
[g, bet, paid, was] = last(); ok(g === 'roulette' && Number(bet) === 2500 && was === 'black' && left() === 7500 && bal() === 3000 + Number(paid) && (Number(paid) === 0 || Number(paid) === 5000), `the spin: ${paid}`); ok(await header() === bal() && /7,500/.test(await T('roulette-bonus').innerText()), 'the header and what\'s left are right'); await shot('b6-roulette-after');
await T('roulette-bonus-chips').tap(); await T('roulette-red').tap(); await T('roulette-black').tap(); ok(await T('roulette-bets').locator('li').count() === 2, 'my own chips: as many spots as I like');
// ---- it runs out, and it's switched off
give(5000, 3000, 0.3); await open('slots/classic'); await T('slots-bonus-use').tap({ timeout: 15000 }); await T('slots-bonus').waitFor({ state: 'hidden', timeout: 40000 }).catch(() => {}); ok(!(await T('slots-bonus').isVisible()) && await T('slots-bet-amount').isVisible(), 'time\'s up on an open page: gone, and my own bet box is back');
give(5000, 3000); await open('slots/classic'); await T('slots-bonus-use').tap({ timeout: 15000 }); sql(`update casino_tier_cfg set enabled = false where part = 'bonus'`); await T('slots-spin').tap(); await p.waitForTimeout(2500);
ok(left() === 5000 && bal() === 3000 && !(await T('slots-bonus').isVisible()), 'switched off mid-visit: refused, nothing moved, the box goes'); sql(`update casino_tier_cfg set enabled = true where part = 'bonus'`);
}
ok(!p._errors?.length, `no page errors ${JSON.stringify(p._errors || [])}`);
await b.close(); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
