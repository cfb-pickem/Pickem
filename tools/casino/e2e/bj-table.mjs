// tools/casino/e2e/bj-table.mjs: blackjack's words, chips and clocks keep pace with
// the cards (bug hunt 2026-12-23, BJ-1, 3, 4, 5, 6, 10), and a shoe adds up: the tally, the
// winning run, the double that lies face down, the notes (2026-12-26).
// LOCAL ONLY: stacks shoes through psql and seats the mirror's test players.
//
//   node tools/casino/e2e/bj-table.mjs local --base $BASE [--vp iphone|desktop]
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4600));
const SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what]); log('FAIL', what, String(e?.message || e).slice(0, 700)); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const BOTS = ['7', '8', '9', 'a', 'b'].map(x => `a0000000-0000-0000-0000-00000000000${x}`);
const FIVES = Array(80).fill(5);

// every change on the felt, with the time it was seen
const RECORD = () => {
  window.__bj = []; let last = '';
  const t = s => (document.querySelector(s)?.textContent || '').trim();
  const f = () => {
    const now = [...document.querySelectorAll('.cbj-dcards .cbj-card:not(.cbj-back)')].filter(c => c.getAnimations().every(a => a.playState === 'finished' || (a.effect.getComputedTiming().progress || 0) >= 0.5));   // its face shows from halfway
    const o = { hand: document.querySelector('.cbj')?.dataset.hand, msg: t('.cbj-msg'), res: t('[data-testid="bj-result"]'), total: t('.cbj-dtotal'),
      up: now.map(c => c.getAttribute('aria-label')).join(' '), chips: document.querySelectorAll('.cbj-myplate .lv-chips').length,
      pay: !!document.querySelector('.cbj-myplate .cbj-pay'), amt: t('.cbj-myplate [data-testid="bj-seat-bet"]'),
      ins: !!document.querySelector('.cbj-insrow') && !document.querySelector('.cbj-insrow').hidden, says: t('[data-testid="bj-dealer-says"]'),
      on: [...document.querySelectorAll('.cbj [data-act]')].filter(b => !b.disabled && b.offsetParent).map(b => b.dataset.act).join(',') };
    const s = JSON.stringify(o);
    if (s !== last) { last = s; window.__bj.push({ t: Math.round(performance.now()), clock: t('.cbj-clock'), ...o }); }
    setTimeout(f, 30);
  };
  setTimeout(f, 30);
  // the winning runs told to the rest of the page, the notes played, and what's on screen while a double lies face down
  window.__runs = []; document.addEventListener('casino:bjrun', e => window.__runs.push(e.detail));
  window.__notes = 0; const osc = AudioContext.prototype.createOscillator;
  AudioContext.prototype.createOscillator = function () { window.__notes++; return osc.call(this); };
  window.__down = [];
  const d = () => {
    if (document.querySelector('.cbj-mine .cbj-back')) window.__down.push({ t: performance.now(), bal: t('[data-testid="casino-balance"]'), top: t('.cbj-tinfo'),
      shoe: document.querySelector('.cbj-shoebox').innerHTML,
      // the dealer's last line and the shoe differ from hand to hand anyway
      felt: document.querySelector('.cbj-felt').innerText.replace(t('[data-testid="bj-dealer-says"]'), '') + document.querySelector('.cbj-dcards').className });
    requestAnimationFrame(d);
  };
  requestAnimationFrame(d);
};

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  const { page } = await newContext(browser, arg('--vp', 'iphone'));
  await page.addInitScript(RECORD);
  await signInFast(cfg, page, A);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 });
  for (let i = 0; i < 2; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
  await page.getByTestId('casino-tab-blackjack').click();
  const tap = id => page.evaluate(i => document.querySelector(`[data-testid="${i}"]`).click(), id);
  const live = (id, ms = 25000) => page.waitForFunction(i => { const b = document.querySelector(`[data-testid="${i}"]`); return b && !b.disabled && b.offsetParent; }, id, { timeout: ms, polling: 50 });
  const settled = () => page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 30000, polling: 50 });
  const hand = () => page.evaluate(() => document.querySelector('.cbj').dataset.hand);
  const log_ = h => page.evaluate(n => window.__bj.filter(x => x.hand === n), h);
  const solo = async deck => {
    await live('bj-deal'); const h = await hand();
    psql(`select 1 from casino_bj_place('${A.id}', 100, array[${[...deck, ...FIVES]}])`);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));   // dealt behind the page's back: a solo table looks by itself only every 20 s
    await page.waitForFunction(x => document.querySelector('.cbj').dataset.hand !== x, h, { timeout: 10000 });
    return hand();
  };
  await tap('bj-solo');

  await step('solo: chips stay in the circle through the draw and get paid; the dealer total counts up with the cards', async () => {
    const h = await solo([9, 5, 7, 4, 1, 2, 8]);            // you 18; dealer 6, 5, 2, 3, 9 = 25
    await live('bj-stand'); await tap('bj-stand'); await settled(); await sleep(1500);
    const x = await log_(h), i = x.findIndex(q => q.up.split(' ').length > 1), r = x.findIndex(q => q.res);
    const draw = x.slice(i, r);
    must(draw.length > 2, `few samples: ${JSON.stringify(x.map(q => [q.t, q.up, q.res, q.chips]))}`);
    must(draw.length > 2 && draw.every(q => q.chips >= 1 && q.amt === '100'), 'chips up while the dealer draws: ' + JSON.stringify(draw.map(q => [q.up, q.chips, q.amt])));
    must(!x.slice(0, r).some(q => /Place your bet/.test(q.msg)), 'no "Place your bet" before the result');
    const val = { 6: 6, 5: 5, 2: 2, 3: 3, 9: 9 };
    // the timer and the card's animation can end a frame or three apart on a busy machine: 150 ms is the same moment
    const sum = q => q.up.split(' ').filter(Boolean).reduce((a, c) => a + val[parseInt(c, 10)], 0);
    for (const q of x) if (q.total) must(x.some(l => l.t >= q.t && l.t <= q.t + 150 && Number(q.total) <= sum(l)), `total ${q.total} over ${q.up}: ${JSON.stringify(x.map(l => [l.t, l.total, l.up]))}`);
    must(new Set(draw.map(q => q.total)).size >= 3, 'the total counts up: ' + draw.map(q => q.total));
    must(x.some(q => q.pay) && x.at(-1).amt === '+100' && x.at(-1).res === 'You win +100', 'paid: ' + JSON.stringify(x.at(-1)));
    await sleep(3500);
    must((await log_(h)).at(-1).amt === '+100', 'still up 5 s later');
  });

  await step('solo: nothing gives the ace away before it lands; even money gets a win line', async () => {
    const h = await solo([0, 0, 9, 9]);                      // you blackjack; dealer A, 10
    await live('bj-even-money');
    const early = (await log_(h)).filter(q => !q.up);
    must(early.length && !early.some(q => q.ins || /ace/i.test(q.msg + q.says)), 'before the cards: ' + JSON.stringify(early));
    await tap('bj-even-money'); await settled(); await sleep(300);
    must(/Even money \+100/.test((await log_(h)).at(-1).res), 'even money paid');
    must(!/sends its regards/.test(await page.getByTestId('casino-picky-says').textContent()), 'no gloating over a win');
  });

  await step('solo: a side bet says what it pays on top of the stake', async () => {
    await live('bj-deal'); const h = await hand();
    psql(`select 1 from casino_bj_place2('${A.id}', 100, 100, 0, array[${[9, 7, 9, 9, ...FIVES]}])`);   // a perfect pair, 25 to 1
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));
    await page.waitForFunction(x => document.querySelector('.cbj').dataset.hand !== x, h, { timeout: 10000 });
    await live('bj-stand');
    const sr = await page.getByTestId('bj-side-result').textContent();
    must(/Perfect pair, pays 2,500$/.test(sr), sr);
    await tap('bj-stand'); await settled();
  });

  // One shoe, eight hands: five wins, a double that wins, one that loses, a push. The deck ends with the last card.
  const WIN = [9, 7, 9, 9], DBL = [4, 7, 5, 9], PUSH = [9, 7, 7, 9];
  const shoe8 = [...Array(5).fill(WIN).flat(), ...DBL, 9, ...DBL, 1, ...PUSH];
  const text = id => page.evaluate(i => (document.querySelector(`[data-testid="${i}"]`)?.textContent || '').trim(), id);
  const deal = async () => { await live('bj-deal'); const h = await hand(); await tap('bj-deal');
    await page.waitForFunction(x => document.querySelector('.cbj').dataset.hand !== x, h, { timeout: 10000 }); };
  const play = async act => { await live(`bj-${act}`); await tap(`bj-${act}`); await settled(); };
  const looks = [];
  await step('solo: the shoe adds up, the winning run is told, a reload loses nothing', async () => {
    await page.getByTestId('bj-sound').click();                       // a real tap: the audio starts
    must(await page.getByTestId('bj-sound').getAttribute('aria-pressed') === 'true', 'sound on');
    must(await page.evaluate(() => localStorage.getItem('cfb-slots-sound')) === '1', 'the same switch as the slots');
    await page.evaluate(() => { window.__runs = []; });
    await live('bj-deal'); const h = await hand();
    psql(`select 1 from casino_bj_place('${A.id}', 100, array[${shoe8}])`);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));
    await page.waitForFunction(x => document.querySelector('.cbj').dataset.hand !== x, h, { timeout: 10000 });
    must(await text('bj-tally') === 'This shoe: no hands yet', 'a new shoe starts empty: ' + await text('bj-tally'));
    await live('bj-stand'); await tap('bj-stand');
    await page.waitForFunction(() => document.querySelector('.cbj').textContent.includes("Dealer's turn"));
    must(await text('bj-tally') === 'This shoe: no hands yet', 'nothing moves before the result');
    await settled();
    must(await text('bj-tally') === 'This shoe +100 · 1-0-0', await text('bj-tally'));
    for (let i = 2; i <= 4; i++) { await deal(); await play('stand'); }
    must(await text('bj-tally') === 'This shoe +400 · 4-0-0', await text('bj-tally'));
    const tid = Number(await text('bj-table-id'));
    const runs = await page.evaluate(() => window.__runs), base = runs[0].run;      // the wins before this shoe count for the run
    must(runs.map(x => x.run).join() === [0, 1, 2, 3].map(x => x + base).join() && runs.every(x => x.tableId === tid), JSON.stringify(runs));
    must(await text('bj-run') === `Won ${base + 3} in a row`, await text('bj-run'));
    await page.reload(); await live('bj-deal'); await settled();
    must(await text('bj-tally') === 'This shoe +400 · 4-0-0', 'after a reload: ' + await text('bj-tally'));
    must((await page.evaluate(() => window.__runs)).length === 0, 'the hand is not counted twice');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bj-tally.png` });
  });

  await step('solo: a double lies face down, then turns, the same for a win and a loss', async () => {
    await deal(); await play('stand');
    for (const [want, notes] of [['You win +200', 2], ['Dealer wins -200', 0]]) {
      await deal(); await live('bj-double');
      await page.evaluate(() => { window.__down = []; window.__notes = 0; });
      await tap('bj-double');
      if (SHOTS && !looks.length) { await page.waitForSelector('.cbj-mine .cbj-back'); await sleep(550); await page.screenshot({ path: `${SHOTS}/bj-double-down.png` }); }
      await settled(); await sleep(300);
      must(await text('bj-result') === want, await text('bj-result'));
      const d = await page.evaluate(() => window.__down), ms = d.at(-1).t - d[0].t;
      must(ms > 400 && ms < 1400, `face down ${Math.round(ms)} ms, its deal included`);
      must(new Set(d.map(x => x.bal)).size === 1 && new Set(d.map(x => x.top)).size === 1 && new Set(d.map(x => x.shoe)).size === 1, 'balance, tally and shoe hold still');
      looks.push([...new Set(d.map(x => x.felt.replace(/[\d,]{3,}/g, '#')))]);
      const n = await page.evaluate(() => window.__notes);
      must(n === notes, `${want}: ${n} notes`);                       // a run of 5 and up gets two, a loss none
    }
    must(looks[0].at(-1) === looks[1].at(-1), 'the felt looked different: ' + JSON.stringify(looks.map(l => l.at(-1).slice(0, 400))));
    must(!(await text('bj-run')), 'a loss ends the run');
  });

  await step('solo: the shuffle sums the shoe up, then the tally starts over', async () => {
    await deal(); await play('stand');
    must(await text('bj-tally') === 'This shoe +500 · 6-1-1', await text('bj-tally'));
    await deal();
    await page.waitForFunction(() => document.querySelector('.cbj-msg').textContent === 'Shoe done: 8 hands, +500. Best run 6.', null, { timeout: 3000, polling: 30 });
    must(await text('bj-tally') === 'This shoe: no hands yet', await text('bj-tally'));
    if (SHOTS) { await sleep(500); await page.screenshot({ path: `${SHOTS}/bj-shuffle.png` }); }
    await page.waitForFunction(() => !/^Shoe done/.test(document.querySelector('.cbj-msg').textContent), null, { timeout: 15000 });
    await page.getByTestId('bj-sound').click();
    must(await page.getByTestId('bj-sound').getAttribute('aria-pressed') === 'false', 'sound off');
    for (let i = 0; i < 12 && await page.evaluate(() => document.querySelector('[data-testid="bj-deal"]').disabled); i++) {   // a real shoe: finish whatever it dealt
      await page.evaluate(() => { for (const x of ['no-insurance', 'stand']) { const b = document.querySelector(`[data-testid="bj-${x}"]`); if (!b.disabled && b.offsetParent) { b.click(); break; } } });
      await sleep(1000);
    }
  });

  // ---------- six seats, a fresh shoe ----------
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-leave"]').disabled);
  await tap('bj-leave');
  psql(`update casino_tables set private = true where game = 'blackjack'`);
  await live('bj-join'); await tap('bj-join');
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  const T = Number(await page.getByTestId('bj-table-id').textContent());
  const as = (u, call) => `select set_config('request.jwt.claims', '{"sub":"${u}","role":"authenticated"}', false); select 1 from ${call};`;
  const seatBots = n => { for (const u of BOTS.slice(0, n)) {
    psql(`update casino_seats set left_at = now(), riding = 0 where user_id = '${u}' and left_at is null`);
    psql(as(u, 'casino_enter()') + `update casino_wallets set balance = 20000, room = 'main' where user_id = '${u}'`);
    psql(as(u, `casino_sit('blackjack', false, ${T})`)); } };
  const table = async (n, deck) => {
    await live('bj-deal'); const h = await hand(), shoe = `array[${[...deck, ...FIVES]}]`;
    psql(`select 1 from casino_bj_place('${A.id}', 100, ${shoe}); ` + BOTS.slice(0, n).map(u => `select 1 from casino_bj_place('${u}', 100, ${shoe});`).join(' '));
    await page.waitForFunction(x => document.querySelector('.cbj').dataset.hand !== x, h, { timeout: 10000 });
    return hand();
  };
  const move = (u, a) => psql(`select 1 from casino_bj_move('${u}', '${a}')`);
  seatBots(5);

  await step('six seats: most of the insurance and turn clocks are left when the buttons come up', async () => {
    const h = await table(5, [9, 9, 9, 9, 9, 9, 0, 8, 8, 8, 8, 8, 8, 5]);
    await live('bj-insurance');
    const secs = async () => Number((await page.locator('.cbj-clock').textContent()).replace(/\D/g, ''));
    let s = await secs(); must(s >= 7, `insurance: ${s} s left`);
    must(!(await log_(h)).some(q => Number(q.clock.replace(/\D/g, '')) > 20), 'no clock over its own length');
    const over = await page.evaluate(() => { const seats = [...document.querySelectorAll('[data-testid="bj-seat"]')]; const bad = [];
      for (const a of seats) for (const b of seats) if (a !== b) for (const c of b.querySelectorAll('.cbj-mini')) {
        const p = a.querySelector('.cbj-mtot').getBoundingClientRect(), q = c.getBoundingClientRect();
        if (p.left < q.right - 1 && p.right > q.left + 1 && p.top < q.bottom && p.bottom > q.top) bad.push(a.dataset.name); } return bad; });
    must(!over.length, 'totals on a neighbour: ' + over);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await tap('bj-no-insurance'); for (const u of BOTS) move(u, 'no_insurance');
    await live('bj-hit'); s = await secs(); must(s >= 16, `first turn: ${s} s left`);
    await tap('bj-stand'); await sleep(600); for (const u of BOTS) move(u, 'stand');
    await settled();
  });

  await step('shared: a long dealer draw is over and paid before bets open again', async () => {
    for (const u of BOTS.slice(1)) psql(`update casino_seats set left_at = now() where user_id = '${u}' and left_at is null and riding = 0`);
    const h = await table(1, [9, 9, 1, 9, 8, 14, 27, 40, 2, 1, 15, 5]);     // dealer draws to eight cards
    await live('bj-stand');
    await page.waitForFunction(() => !/You're next/.test(document.querySelector('.cbj-msg').textContent));
    await tap('bj-stand'); await sleep(500); move(BOTS[0], 'stand');
    await settled(); await sleep(1500);
    const x = await log_(h), r = x.findIndex(q => q.res);
    must(!x.slice(0, r + 1).some(q => /Place your bets/.test(q.msg)), 'bets opened before the result');
    must(x.some(q => q.pay), 'the payout was shown');
  });
} finally {
  await browser.close();
  psql(`update casino_seats set left_at = now(), riding = 0 where left_at is null and user_id in (${BOTS.map(u => `'${u}'`)})`);
  log(await cleanup(cfg));
}
const bad = results.filter(r => r[0] === 'FAIL').length;
log(`${results.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
