// tools/casino/e2e/slots-ui.mjs: what the slot machines show (the 12-23 bug hunt). LOCAL ONLY.
// A lost answer is found and the header comes right; the bet meter follows the box; whole rows after
// the window changes; paylines after leaving mid-spin; the free-spin count keeps a retrigger secret;
// the WIN in Evil Picky's is what was paid; the crown line lights; Classic and Video share the sound
// switch and the history; chips add whole steps; Space keeps spinning; Esc closes the paytable.
// Every result plays at its real size (reelfx.js ladder): the bet or less gets no coins, ticks or win
// colors on the machines, and roulette is green only above the stake.
// The rare results are made by the real evaluator (machines.js) and handed to the page: display only.
//
//   node tools/casino/e2e/slots-ui.mjs [--base URL] [--only lost,video,free,size] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, rpcAs, signInFast, newContext, launch, log } from './lib.mjs';
import { MACHINES, FS_CAP, randomStops, evalSpin, playSpin } from '../../../js/casino/machines.js';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base', process.env.BASE));
const ONLY = arg('--only', 'lost,video,free,size').split(',');
const SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
let failed = 0;
const rec = (ok, what, detail = '') => { if (!ok) failed++; log(ok ? 'PASS' : 'FAIL', what, detail); };
const num = t => Number(String(t).replace(/[^0-9-]/g, ''));

const m = MACHINES.tailgate;
const STOPS = Array.from({ length: 100 }, () => null);
function find(base, full = () => true) {
  for (let i = 0; i < 5e6; i++) {
    const first = randomStops(m);
    if (!base(evalSpin(m, first))) continue;
    const list = [first, ...STOPS.slice(0, FS_CAP).map(() => randomStops(m))];
    const p = playSpin(m, 100, list);
    if (full(p)) return { stops: list.slice(0, p.used).flat(), p };
  }
  throw new Error('no such spin');
}
const answer = ({ stops, p }, bal, over = {}) => ({ machine: m.id, bet: 100, stops, window: p.base.window, lines: p.base.lines,
  scatters: p.base.scatters, free: p.free, free_mult: m.scatter.mult, credits: p.credits, payout: p.payout, paid: p.payout,
  jackpot_line: null, jackpots: [], balance: bal - 100 + p.payout, ...over });

async function player(browser, n, hash, bal) {
  const u = await makeUser(cfg, n);
  const { ctx, page } = await newContext(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  const s = await signInFast(cfg, page, u);
  await rpcAs(cfg, s, 'casino_enter');
  const setBal = v => psql(`update casino_wallets set balance=${v} where user_id='${u.id}'`);
  setBal(bal);
  const st = { next: null, lose: false };
  await page.route('**/rest/v1/rpc/casino_slot_spin', async r => {
    if (st.lose) { await r.fetch(); return r.abort('failed'); }
    if (st.next) { const body = JSON.stringify(st.next); st.next = null; return r.fulfill({ status: 200, contentType: 'application/json', body }); }
    return r.continue();
  });
  await page.goto(`${cfg.base}casino.html#${hash}`);
  await page.getByTestId(hash.includes('video') ? 'vslot-spin' : 'slots-spin').waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);
  const T = id => page.evaluate(i => document.querySelector(`[data-testid="${i}"]`)?.textContent.trim() || '', id);
  const click = id => page.evaluate(i => document.querySelector(`[data-testid="${i}"]`).click(), id);
  const idle = (id, ms = 60000) => page.waitForFunction(i => !document.querySelector(`[data-testid="${i}"]`).disabled, id, { timeout: ms });
  const meter = (id, k) => page.evaluate(([i, x]) => document.querySelector(`[data-testid="${i}"] [data-m="${x}"]`).textContent, [id, k]);
  const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  return { u, ctx, page, st, T, click, idle, meter, shot, setBal, bal: () => Number(psql(`select balance from casino_wallets where user_id='${u.id}'`)) };
}

async function lost(browser) {
  const { ctx, page, st, T, click, idle, bal } = await player(browser, 1, 'slots/classic', 5000);
  // the server settles the spin, the answer is lost, and so are the next reads
  const dead = r => r.abort('failed');
  await page.evaluate(() => { window.__said = []; new MutationObserver(() => { const t = document.querySelector('.czn')?.textContent || ''; if (t && window.__said.at(-1) !== t) window.__said.push(t); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); });
  await page.route('**/rest/v1/rpc/casino_status', dead);
  await page.route('**/rest/v1/rpc/casino_history', dead);
  await page.route('**/rest/v1/rpc/casino_pulse', dead);
  st.lose = true;
  await click('slots-spin');
  await page.waitForTimeout(1500);
  await page.unroute('**/rest/v1/rpc/casino_status', dead);
  await page.unroute('**/rest/v1/rpc/casino_history', dead);
  await page.unroute('**/rest/v1/rpc/casino_pulse', dead);
  st.lose = false;
  await page.waitForTimeout(6000);
  rec(num(await T('casino-balance')) === bal(), 'a lost answer: the header comes right by itself', `${await T('casino-balance')} / ${bal()}`);
  const said = await page.evaluate(() => window.__said.find(t => /went through/.test(t)) || '');
  rec(/That spin went through: bet 100, paid [\d,]+\./.test(said), 'a lost answer: the player is told what happened', said);
  rec(/Session 1 rounds/i.test(await T('slots-history-stats')), 'a lost answer: it is in the session line', await T('slots-history-stats'));
  // Space spins, and spins again
  await page.getByTestId('slots-spin').focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  await idle('slots-spin');
  await page.waitForTimeout(100);
  rec(await page.evaluate(() => document.activeElement?.dataset.testid) === 'slots-spin', 'keyboard: Spin keeps the focus after a spin');
  await ctx.close();
}

async function video(browser) {
  const { ctx, page, st, T, click, idle, meter, shot, setBal, bal } = await player(browser, 2, 'slots/video', 5000);
  const win = find(b => b.lines.length >= 2 && !b.spins && b.credits > 60 && b.credits < 150);
  // chips
  await page.evaluate(() => document.querySelector('.cvs .cbet-chip[data-v="10"]').click());
  rec(await page.getByTestId('vslot-bet-amount').inputValue() === '120', 'the smallest chip adds one step of 20', await page.getByTestId('vslot-bet-amount').inputValue());
  await page.getByTestId('vslot-bet-amount').fill('100');
  await page.getByTestId('vslot-bet-amount').blur();
  // sound + history shared with Classic
  await page.click('[data-testid="slots-mode-classic"]');
  await page.getByTestId('slots-spin').waitFor();
  await page.waitForTimeout(800);
  await page.click('[data-testid="slots-mode-video"]');
  await click('vslot-sound');
  rec(await page.getAttribute('[data-testid="slots-mute"]', 'aria-pressed') === await page.getAttribute('[data-testid="vslot-sound"]', 'aria-pressed'), 'one sound switch, two buttons');
  await click('vslot-sound');
  // the window grows after the machine was built: whole rows all the same
  await page.setViewportSize({ width: 390, height: 700 });
  await page.click('[data-testid="vslot-pick-neon"]');
  await page.click('[data-testid="vslot-pick-tailgate"]');
  await page.setViewportSize({ width: 390, height: 844 });
  // a real spin, left halfway for the other tab
  await click('vslot-spin');
  await page.waitForTimeout(300);
  rec(await page.locator('[data-testid="vslot-pick-neon"]').isDisabled(), 'the other machines are off while the reels run');
  await idle('vslot-spin', 90000);
  await page.waitForTimeout(700);
  const rows = await page.evaluate(() => { const r = document.querySelector('.cvs-reel'); return [r.clientHeight, [...r.querySelectorAll('.cvs-cell')].reduce((a, c) => a + c.getBoundingClientRect().height, 0)]; });
  rec(Math.abs(rows[0] - rows[1]) <= 1, 'three whole rows after the window grew', rows.join(' / '));
  const rounds = id => T(id).then(t => (t.match(/Session (\d+)/i) || [])[1]);
  rec(await rounds('slots-history-stats') === await rounds('vslot-history-stats'), 'Classic and Video show the same session', `${await rounds('slots-history-stats')} / ${await rounds('vslot-history-stats')}`);
  setBal(5000);
  st.next = answer(win, 5000);
  await click('vslot-spin');
  await page.waitForTimeout(400);
  await page.click('[data-testid="slots-mode-classic"]');
  await idle('vslot-spin');
  await page.click('[data-testid="slots-mode-video"]');
  await page.waitForTimeout(1500);
  const drawn = await page.evaluate(() => { const s = document.querySelector('.cvs-lines'); return [Number(s.getAttribute('width')), s.querySelectorAll('.cvs-ln').length]; });
  rec(drawn[0] > 100 && drawn[1] > 0, 'the paylines are there after coming back', drawn.join(' / '));
  // Evil Picky's: 2% less than the paytable says, and the page says so
  const cut = Math.floor((win.p.payout - 100) * 0.02) || 1;
  st.next = answer(win, 5000, { paid: win.p.payout - cut, balance: 4900 + win.p.payout - cut });
  await click('vslot-spin');
  await page.waitForTimeout(400);
  await idle('vslot-spin');
  rec(num(await meter('vslot-meters', 'win')) === win.p.payout - cut, "Evil Picky's: WIN is what was paid", `${await meter('vslot-meters', 'win')} of ${win.p.payout}`);
  // four crowns: the Major, on a lit line
  const at = (r, s) => { const reel = m.reels[r], n = reel.length; return (reel.indexOf(s) - 1 + n) % n; };
  const crowns = [at(0, 'crown'), at(1, 'crown'), at(2, 'crown'), at(3, 'crown'), at(4, 'soda')];
  const p = playSpin(m, 100, [crowns, ...Array.from({ length: FS_CAP }, () => randomStops(m))], { jpEligible: true });
  st.next = answer({ stops: crowns, p }, 5000, { jackpot_line: p.jackpot, jackpots: [{ tier: 'major', name: 'Major', amount: 123456, how: 'crowns' }], paid: p.payout + 123456 });
  await click('vslot-spin');
  await page.getByTestId('jackpot-win').waitFor({ timeout: 40000 });
  const lit = await page.evaluate(() => document.querySelectorAll('.cvs .crx-hit[data-s="crown"]').length);
  rec(lit >= 4, 'the crown line that won the Major is lit', `${lit} crowns`);
  await click('jackpot-win-ok');
  await idle('vslot-spin');
  // a loss leaves less than the bet: the meter says what the next spin costs
  const dud = find(b => !b.credits && !b.jackpot);
  setBal(130);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:resync')));
  await page.waitForFunction(() => /^130$/.test(document.querySelector('[data-testid="casino-balance"]').textContent.trim()), null, { timeout: 10000 });
  setBal(30);
  st.next = answer(dud, 130);
  await click('vslot-spin');
  await page.waitForTimeout(400);
  await idle('vslot-spin');
  await page.waitForTimeout(900);
  const box = await page.getByTestId('vslot-bet-amount').inputValue();
  rec(num(await meter('vslot-meters', 'bet')) === Number(box), 'the BET meter is the bet in the box', `${await meter('vslot-meters', 'bet')} / ${box}`);
  // the paytable
  await click('vslot-paytable');
  const pt = await T('vslot-paytable-screen');
  rec(/94\.32% over the long run at bets of 100 or more/.test(pt) && /left to right/.test(pt), 'the paytable has the right return and says left to right');
  await page.keyboard.press('Escape');
  rec(await page.locator('.cvs-pt').count() === 0, 'Esc closes the paytable');
  await shot('slots-ui-video');
  rec(!page._errors.filter(e => !/404/.test(e)).length, 'no page errors', page._errors.filter(e => !/404/.test(e)).slice(0, 3).join(' | '));
  await ctx.close();
}

async function free(browser) {
  const { ctx, page, st, T, click, idle, shot } = await player(browser, 3, 'slots/video', 5000);
  const fs = find(b => b.spins > 0, p => p.free.length === 20 && p.free[1].spins && p.payout < 2500);
  st.next = answer(fs, 5000);
  await page.evaluate(() => {
    window.__seen = [];
    new MutationObserver(() => {
      for (const t of [document.querySelector('.crx-bw .crx-bw-t')?.textContent, document.querySelector('[data-testid="vslot-free"].on')?.textContent.split(' at ')[0], document.querySelector('[data-testid="vslot-result"]').textContent]) {
        if (t && !window.__seen.includes(t)) window.__seen.push(t);
      }
    }).observe(document.querySelector('.cvs'), { subtree: true, childList: true, characterData: true });
  });
  await click('vslot-spin');
  await page.waitForFunction(() => /Free spin 1 /.test(document.querySelector('[data-testid="vslot-free"].on')?.textContent || ''), null, { timeout: 40000 });
  await shot('slots-ui-free');
  const early = await page.evaluate(() => window.__seen);
  rec(!early.some(t => /\b20\b.*free spins|of 20/i.test(t)) && early.some(t => /10 Free Spins/i.test(t)), 'the intro says 10 free spins, not 20', early.join(' ; '));
  await page.waitForFunction(() => /Free spin 3 of 20/.test(window.__seen.join('|')), null, { timeout: 40000 }).catch(() => {});
  const seen = await page.evaluate(() => window.__seen);
  rec(seen.includes('Free spin 2 of 10') && seen.includes('Free spin 3 of 20'), 'the count goes up once the retrigger lands');
  await page.evaluate(() => document.querySelector('[data-testid="vslot-window"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await idle('vslot-spin', 90000);
  rec(new RegExp(`Total win ${fs.p.payout.toLocaleString('en-US')} in 20 free spins`).test(await T('vslot-result')), 'the total is the server\'s', await T('vslot-result'));
  await ctx.close();
}

async function size(browser) {
  const { ctx, page, st, T, click, idle, meter, shot } = await player(browser, 4, 'slots/video', 50000);
  // what was heard and seen since the last ask: bells (sines from 390 Hz up), ticks and coins (bright squares), coins drawn
  await page.evaluate(() => {
    const seen = window.__heard = { bells: 0, ticks: 0, coins: 0 };
    const set = AudioParam.prototype.setValueAtTime;   // .value still reads the default until the time comes
    AudioParam.prototype.setValueAtTime = function (v, t) { this.__first ??= v; return set.call(this, v, t); };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (t) { const f = this.frequency.__first ?? this.frequency.value; if (this.type === 'sine' && f > 390) seen.bells++; if (this.type === 'square' && f > 900) seen.ticks++; return start.call(this, t); };
    const img = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...a) { if (this.canvas.closest('.cvs-cab')) seen.coins++; return img.apply(this, a); };
  });
  await page.getByTestId('vslot-sound').click();
  const play = async spin => {
    st.next = answer(spin, 50000);
    await page.evaluate(() => Object.assign(window.__heard, { bells: 0, ticks: 0, coins: 0 }));
    await click('vslot-spin');
    await page.waitForTimeout(400);
    await page.waitForFunction(() => !/Good luck/.test(document.querySelector('[data-testid="vslot-result"]').textContent), null, { timeout: 40000 });
    await page.waitForTimeout(150);
    const at = await page.evaluate(() => ({ quiet: !!document.querySelector('.cvs-win.cvs-quiet .cvs-ln'), loud: !!document.querySelector('.cvs-showing'), won: !!document.querySelector('.cvs-msg.won') }));
    await shot(`slots-ui-size-${spin.p.payout}`);
    await idle('vslot-spin', 90000);
    await page.waitForTimeout(2000);
    return { ...at, ...await page.evaluate(() => ({ ...window.__heard, label: document.querySelector('.crx-m-win span').textContent, left: document.querySelectorAll('.cvs-ln').length })), text: await T('vslot-result'), win: num(await meter('vslot-meters', 'win')) };
  };
  const pays = (lo, hi) => find(b => !b.spins && !b.scatters && !b.jackpot && b.credits * 5 >= lo && b.credits * 5 <= hi);
  for (const [lo, hi, text] of [[20, 80, /^Paid \d+ of 100/], [100, 100, /^Bet back/]]) {
    const g = await play(pays(lo, hi));
    rec(text.test(g.text) && g.win > 0 && g.label === 'Paid' && !g.won && !g.loud && !g.bells && !g.ticks && !g.coins, `${lo === hi ? 'the bet' : 'under the bet'} back is not a win: no coins, ticks, notes or gold`, JSON.stringify(g));
    rec(g.quiet && !g.left, 'the lines that paid show once, then clear');
  }
  const small = await play(pays(150, 250));
  rec(/^Win /.test(small.text) && small.label === 'Win' && small.won && small.loud && small.bells > 0 && small.ticks > 0 && small.coins > 0, 'over the bet: a win, seen and heard', JSON.stringify(small));
  rec(small.bells === 6, 'a small win is two notes', String(small.bells / 3));

  // roulette: the stake back is neutral, less is the loss color, more is green
  await page.goto(`${cfg.base}casino.html#tables/roulette`);
  await page.reload();
  await page.locator('.crl-c[data-kind="red"]').waitFor({ timeout: 20000 });
  let ret = 0;
  await page.route('**/rest/v1/rpc/casino_roulette_spin', r => {
    const { p_wheel, p_bets } = r.request().postDataJSON(), total = p_bets.reduce((a, b) => a + b.amount, 0);
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ pocket: 1, label: '1', color: 'red', wheel: p_wheel, total, payout: total * ret, paid: total * ret, wins: [], balance: 50000 }) });
  });
  for (const [back, cls] of [[0.4, 'crl-msg lost'], [1, 'crl-msg'], [2, 'crl-msg won'], [0, 'crl-msg lost']]) {
    ret = back;
    await page.evaluate(() => document.querySelector('.crl-c[data-kind="red"]').click());
    await click('roulette-spin');
    await page.waitForTimeout(400);
    await idle('roulette-spin');
    const got = await page.evaluate(() => { const m = document.querySelector('.crl-msg'); return [m.className, m.textContent, getComputedStyle(m).color]; });
    rec(got[0] === cls, `roulette: ${back} of the stake back`, got.join(' | '));
    await shot(`slots-ui-roulette-${back}`);
  }
  rec(!page._errors.filter(e => !/404/.test(e)).length, 'no page errors', page._errors.filter(e => !/404/.test(e)).slice(0, 3).join(' | '));
  await ctx.close();
}

const browser = await launch();
try {
  for (const [name, run] of Object.entries({ lost, video, free, size })) if (ONLY.includes(name)) await run(browser).catch(e => rec(false, name, String(e.stack || e).slice(0, 500)));
} finally {
  log(await cleanup(cfg).catch(e => String(e)));
  await browser.close();
}
log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
