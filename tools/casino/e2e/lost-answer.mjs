// tools/casino/e2e/lost-answer.mjs: a roll or spin that went in but whose answer never came back
// (a phone losing signal) is shown, not bet again; a stale second tab catches up. Plus Rebet /
// Double and the take-down target on a phone. LOCAL ONLY.
//   node tools/casino/e2e/lost-answer.mjs --base URL        (CASINO_PG = that stack's database)
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, signInFast, launch } from './lib.mjs';

const argv = process.argv.slice(2);
const cfg = config('local', argv[argv.indexOf('--base') + 1]);
cfg.teamBase = 4700;
const psql = sql => execFileSync('psql', [process.env.CASINO_PG, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const ok = (c, what, got = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', what, c ? '' : got); };

const browser = await launch();
const u = await makeUser(cfg, 1, 'loser');
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
const page = await ctx.newPage();
page.setDefaultTimeout(45000);
const errs = []; page.on('pageerror', e => errs.push(String(e)));
const T = id => page.getByTestId(id);
const text = async id => (await T(id).textContent()).replace(/\s+/g, ' ').trim();
const tap = id => page.evaluate(i => document.querySelector(`[data-testid="${i}"]`).click(), id);
const chip = (g, v) => page.evaluate(([g, v]) => { const i = document.querySelector(`[data-testid="${g}-chip-amount"]`); i.value = v; i.dispatchEvent(new Event('change')); }, [g, v]);
const ready = async id => { await sleep(250); await page.waitForFunction(i => !document.querySelector(`[data-testid="${i}"]`).disabled, id); await sleep(150); };
const debits = g => Number(psql(`select count(*) from casino_ledger where user_id='${u.id}' and game='${g}' and delta < 0`));
const felt = () => { const r = psql(`select bet || '|' || coalesce(state->>'point','') from casino_rounds where user_id='${u.id}' and game='craps' and status='open'`); const [b, p] = r ? r.split('|') : ['0', '']; return `${b} on the felt${p ? `. Point is ${p}` : '. Coming out'}`; };
const sync = async () => { await sleep(900); return (await text('casino-balance')).replace(/\D/g, '') === psql(`select balance from casino_wallets where user_id='${u.id}'`); };
// The server gets the next call, the page doesn't get the answer. deaf: nothing else gets through either.
let deaf = false;
const lose = async fn => { let once = true; await page.route(`**/rpc/${fn}`, async r => { if (!once) { await r.continue(); return; } once = false; await r.fetch(); await r.abort('connectionreset'); }); };
await page.route('**/rpc/**', r => (deaf && !/casino_craps_roll|casino_roulette_spin/.test(r.request().url()) ? r.abort('internetdisconnected') : r.fallback()));
const heal = fn => page.unroute(`**/rpc/${fn}`);
const close = clear => psql(`update casino_rounds set status='done', bet=0 where user_id='${u.id}' and status='open'; ${clear || ''}`);
const open = async game => {
  await page.goto(`${cfg.base}casino.html`);
  await T('casino-welcome-ok').click({ timeout: 4000 }).catch(() => {});
  await T('casino-tab-tables').waitFor(); await tap('casino-tab-tables');
  await T(`tables-mode-${game}`).waitFor(); await tap(`tables-mode-${game}`);
  await T(game === 'craps' ? 'craps-roll' : 'roulette-spin').waitFor(); await sleep(1500);
};

try {
  await signInFast(cfg, page, u);
  await open('craps');

  await chip('craps', 100); await tap('craps-pass');
  await lose('casino_craps_roll'); await tap('craps-roll'); await ready('craps-roll'); await heal('casino_craps_roll');
  ok(await text('craps-total') === felt(), 'craps, lost answer: the page shows the server\'s felt', `${await text('craps-total')} vs ${felt()}`);
  ok(/went in/.test(await text('craps-result')) && debits('craps') === 1, 'craps: and says the roll went in', await text('craps-result'));
  ok(await sync(), 'craps: header = wallet');
  close(); await open('craps');

  let n = debits('craps');
  await tap('craps-field'); deaf = true;
  await lose('casino_craps_roll'); await tap('craps-roll'); await ready('craps-roll'); await heal('casino_craps_roll');
  await tap('craps-roll'); await ready('craps-roll');
  ok(debits('craps') === n + 1, 'craps, still no signal: Roll does not bet again');
  deaf = false; await tap('craps-roll'); await ready('craps-roll');
  ok(debits('craps') === n + 1 && await text('craps-total') === felt(), 'craps, signal back: the lost roll shows, bet once', `${debits('craps') - n} ${await text('craps-total')}`);

  close(); await open('craps');
  psql(`select casino_craps_resolve('${u.id}', '[{"kind":"pass","amount":50}]', 4, 4)`);   // the other tab
  await chip('craps', 100); await tap('craps-pass'); await tap('craps-roll'); await ready('craps-roll');
  ok(await text('craps-total') === '50 on the felt. Point is 8', 'craps, stale tab: one refusal and it has the point', await text('craps-total'));

  // hard 8 up: the take-down takes a tap just outside the little x
  psql(`select casino_craps_resolve('${u.id}', '[{"kind":"hard","num":8,"amount":10}]', 1, 2)`); await open('craps');
  const x = page.getByLabel('Take down hard 8'); await x.scrollIntoViewIfNeeded(); const bx = await x.boundingBox();
  const hit = await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.getAttribute('aria-label'), [bx.x - 4, bx.y + bx.height + 3]);
  ok(hit === 'Take down hard 8', 'craps: a thumb-sized take-down on the hardways', `${hit} ${JSON.stringify(bx)}`);

  await chip('craps', 10); await tap('craps-field'); await tap('craps-roll'); await ready('craps-roll'); 
  if (/Point is/.test(felt())) { await tap('craps-rebet'); ok(/, 10 going down/.test(await text('craps-total')), 'craps: Rebet repeats the last bets', await text('craps-total')); }
  await page.setViewportSize({ width: 320, height: 568 }); await sleep(300);
  ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.ccr-row button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && b.scrollWidth <= b.clientWidth + 1; })), 'craps: the button row fits a 320 px phone');
  if (argv.includes('--shots')) await T('craps').screenshot({ path: `${argv[argv.indexOf('--shots') + 1]}/TABLE-fix-craps-320.png` });
  await page.setViewportSize({ width: 390, height: 844 });

  close(); await open('roulette');
  await chip('roulette', 100); await tap('roulette-red'); await tap('roulette-mode-corner'); await tap('roulette-n-1');
  await lose('casino_roulette_spin'); await tap('roulette-spin'); await ready('roulette-spin'); await heal('casino_roulette_spin');
  ok(/That spin went in: (\d+|00) (red|black|green)\. (Paid 200|No winners)/.test(await text('roulette-result')) && debits('roulette') === 1, 'roulette, lost answer: the number and the pay are shown', await text('roulette-result'));
  ok(await page.locator('.crl-c.sel').count() === 0, 'roulette: the half picked corner went back');
  ok(await sync(), 'roulette: header = wallet');
  await tap('roulette-double');
  ok(await text('roulette-total') === '1 bet, 200 on the table' && await text('roulette-result') === 'Place your bets', 'roulette: Double after a spin is the last bets twice over', await text('roulette-total'));
  deaf = true; await lose('casino_roulette_spin'); await tap('roulette-spin'); await ready('roulette-spin'); await heal('casino_roulette_spin');
  await tap('roulette-spin'); await ready('roulette-spin');
  ok(debits('roulette') === 2, 'roulette, still no signal: Spin does not bet again', String(debits('roulette')));
  deaf = false; await tap('roulette-spin'); await ready('roulette-spin');
  ok(debits('roulette') === 2 && /went in/.test(await text('roulette-result')), 'roulette, signal back: the lost spin shows, bet once', await text('roulette-result'));
  // refused before it got there: the bets stay up and the next tap spins
  await tap('roulette-rebet'); await page.route('**/rpc/casino_roulette_spin', r => r.abort('internetdisconnected'));
  await tap('roulette-spin'); await ready('roulette-spin'); await heal('casino_roulette_spin');
  ok(await text('roulette-total') === '1 bet, 200 on the table' && debits('roulette') === 2, 'roulette, never sent: the bets stay up', await text('roulette-total'));
  await tap('roulette-spin'); await ready('roulette-spin');
  ok(debits('roulette') === 3 && /The house|Paid/.test(await text('roulette-result')), 'roulette: and the next tap spins', await text('roulette-result'));
  ok(!errs.length, 'no page errors', errs.join(' | '));
} catch (e) { bad++; console.log('FAIL', String(e).split('\n').slice(0, 4).join(' ')); }
await browser.close();
await cleanup(cfg).catch(() => {});
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
