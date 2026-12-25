// tools/casino/e2e/balance-hold.mjs: the header balance never gives a round away
// (Charlie, 2026-12-16: "we show the bonus money in the account in the top right
// before the slot is done spinning").
//
//   node tools/casino/e2e/balance-hold.mjs [--only slots] [--base URL] [--shots DIR]
//
// No database and no real player: the site's files are served from this repo (or
// --base, e.g. the live site) and js/supabaseClient.js is swapped for a fake casino
// with one made-up wallet. Every round is scripted to win AND pay a Diamond bonus
// (which the server folds into the balance but not into `payout`), while every
// background refresh runs many times a second and the tab keeps losing and getting
// focus. For each game:
//   * the stake leaves the header on the tap, before the server even answers
//   * from there the header, the credit meters, the bonus tick, the feed, the
//     jackpot board, the history and the bowl pop-up say nothing until the reveal
//   * once the round is over the header is exactly the server's balance
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, VIEWPORTS, log } from './lib.mjs';
import { STRIPS, spin as classicSpin } from '../../../js/casino/slotsLogic.js';
import { MACHINES, MACHINE_IDS, playSpin, randomStops } from '../../../js/casino/machines.js';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const ONLY = arg('--only');
const SHOTS = arg('--shots');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

// ---------------------------------------------------------------- the fake casino
function fakeCasino() {
  const params = new URLSearchParams(location.search);
  const W = window.__w = {
    balance: Number(params.get('bal') || 10000), riding: 0, calls: {}, delay: 250, next: {}, rid: 100,
    bonus: { id: 1, amount: 5, game: 'slots' }, feed: [], history: [], bowl: [], jpRecent: [], jpMini: 900, clock: null,
  };
  // a settled round: the stake went, the win came back with the Diamond bonus on top
  W.settle = (game, stake, pay, { bonus = pay > stake ? 77 : 0, jackpot = 0, taken = false } = {}) => {
    if (!taken) W.balance -= stake;
    W.balance += pay + bonus + jackpot;
    W.riding = 0;
    W.rid++;
    if (bonus) W.bonus = { id: W.rid, amount: bonus, game };
    if (pay) W.feed.unshift({ name: 'Tester', game, delta: pay + bonus, at: new Date().toISOString(), kind: null });
    if (pay > stake) W.bowl.unshift({ id: W.rid, name: 'Bowl Bonus', amount: 33, game_id: 1 });
    W.history.unshift({ id: W.rid, bet: stake, payout: pay + bonus, at: new Date().toISOString(), detail: {}, note: {} });
    if (jackpot) { W.jpRecent.unshift({ name: 'Tester', tier: 'mini', amount: jackpot }); W.jpMini = 100; }
    return W.balance;
  };
  const diamond = () => ({ unlocked: true, seen: true, tier: 'diamond', room: 'main', max_bet: 50000, min_bet: 1, reloads: 230, at: 225, black_at: 500, last_bonus: { ...W.bonus } });
  const status = () => ({ allowed: true, standing: 'eliminated', balance: W.balance, riding: W.riding, name: 'Tester', lord: W.lord || null, diamond: diamond(), phrase: 'x' });
  const R = {
    casino_enter: () => ({ ...status(), first_visit: false }),
    casino_status: status,
    casino_feed: () => W.feed,
    casino_history: () => W.history,
    casino_jackpots_view: () => ({ tiers: [{ tier: 'mini', amount: W.jpMini, must_hit_by: 1000 }, { tier: 'minor', amount: 5000, must_hit_by: 9000 }, { tier: 'major', amount: 50000 }, { tier: 'grand', amount: 500000 }], recent: W.jpRecent }),
    casino_bowls: () => ({ live: [], recent: W.bowl, next: [] }),
    casino_offers: () => ({ offers: W.offers || [], clock: W.clock, balance: W.balance }),
    casino_offer_clock: () => ({ clock: W.clock, balance: W.balance }),
    casino_daily: () => ({ claimed: true, streak: 1, day: 'd', ladder: [] }),
    casino_here: () => ({ playing: [], requests: [] }),
    casino_table_diamonds: () => [],
    casino_badges: () => [],
    casino_leaderboard: () => ({ players: [{ team_id: 1, name: 'Tester', is_me: true, balance: W.balance, peak: W.balance, broke_grants: 0, plays: {} }] }),
    casino_vpx_state: () => ({ status: 'none', balance: W.balance }),
    casino_bj_state: () => (W.bj ? W.bj() : { table: null, balance: W.balance }),
    casino_race_state: () => (W.race ? W.race() : { table: null, balance: W.balance }),
    casino_holdem_state: () => ({ table_id: null, balance: W.balance }),
    casino_craps_state: () => ({ point: null, bets: [], rolls: [], balance: W.balance }),
    casino_chat: () => [],
    casino_pulse: ({ p }) => Object.fromEntries(Object.entries(p).map(([fn, args]) => { W.calls[fn] = (W.calls[fn] || 0) + 1; return [fn, { data: R[fn](args) }]; })),   // several background reads in one (js/casino/pulse.js)
  };
  W.on = (fn, f) => { W.next[fn] = f; };
  const rpc = async (fn, args) => {
    W.calls[fn] = (W.calls[fn] || 0) + 1;
    const scripted = W.next[fn];
    // the money moves on the server half way through the trip, like a real one
    if (scripted) await new Promise(r => setTimeout(r, W.delay / 2));
    let data, error = null;
    try { data = scripted ? scripted(args || {}) : R[fn] ? R[fn](args || {}) : null; } catch (e) { error = { message: e.message }; }
    const out = JSON.parse(JSON.stringify(data ?? null));
    await new Promise(r => setTimeout(r, scripted ? W.delay / 2 : 15));
    return { data: out, error };
  };
  const q = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? (res => res({ data: [], error: null })) : () => q), apply: () => q });
  const ch = { on: () => ch, subscribe: () => ch, send: () => {}, track: () => {}, untrack: () => {}, presenceState: () => ({}) };
  const session = { user: { id: 'u1', email: 't@example.com' }, access_token: 'x' };
  window.__supabase = { rpc, from: () => q, channel: () => ch, removeChannel: () => {},
    auth: { getSession: async () => ({ data: { session } }), getUser: async () => ({ data: { user: session.user } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({}) } };
}

// every background poll runs 4 times a second, so one always lands mid-round
function fastPolls() {
  const si = window.setInterval.bind(window);
  window.setInterval = (f, ms, ...a) => si(f, ms >= 4000 ? 250 : ms, ...a);
  try { sessionStorage.setItem('czn-routine', '{}'); } catch { /* fine */ }
}

// ---------------------------------------------------------------- watching the page
// Every frame from the tap: the header number, the meters, anything that spoils.
const startWatch = (page, revealed) => page.evaluate(src => {
  const num = s => { const el = document.querySelector(s); const t = el && el.offsetParent !== null ? (el.textContent || '').replace(/[^\d-]/g, '') : ''; return t ? Number(t) : null; };
  const isUp = new Function(`return (${src})`)();
  const L = window.__log = []; let t0 = performance.now(); window.__watching = true;
  document.addEventListener('click', () => { t0 = performance.now(); L.length = 0; }, { capture: true, once: true });   // the clock starts on the tap
  const feed0 = document.getElementById('cz-feed').textContent;
  const hist0 = Object.fromEntries([...document.querySelectorAll('.chi')].map(e => [e.dataset.testid, e.querySelector('.chi-strip').children.length]));
  const jp0 = [...document.querySelectorAll('.cjp-recent')].map(e => e.textContent).join('|');
  let kick = 0;
  const step = () => {
    if (!window.__watching) return;
    const now = performance.now();
    // the tab loses and gets focus, the signal drops and comes back, the New Year's bonus resyncs
    if (window.__poke !== false && now - kick > 180) {
      kick = now;
      document.dispatchEvent(new Event('visibilitychange')); dispatchEvent(new Event('online')); document.dispatchEvent(new CustomEvent('casino:resync'));
    }
    const bal = document.getElementById('cz-balance');
    const spoil = [];
    const tick = document.querySelector('[data-testid="casino-balance-tick"]');
    if (tick) spoil.push('bonus tick ' + tick.textContent);
    if (document.querySelector('[data-testid="casino-bowl-pop"]')) spoil.push('bowl pop-up');
    if (document.getElementById('cz-feed').textContent !== feed0 && /Tester/.test(document.getElementById('cz-feed').textContent)) spoil.push('feed');
    if ([...document.querySelectorAll('.cjp-recent')].map(e => e.textContent).join('|') !== jp0) spoil.push('jackpot board');
    for (const e of document.querySelectorAll('.chi')) if (e.dataset.testid in hist0 && e.querySelector('.chi-strip').children.length !== hist0[e.dataset.testid]) spoil.push('history');
    L.push({ t: Math.round(now - t0), bal: num('#cz-balance'), roll: bal.dataset.roll ? Number(bal.dataset.roll.replace(/[^\d-]/g, '')) : null,
      mini: Number((document.getElementById('cz-tabbal').textContent || '0').replace(/[^\d-]/g, '')),
      credit: num('[data-m="credit"]') ?? num('[data-testid="vp-credit-meter"]'), stack: num('[data-testid="bj-my-stack"]'), up: !!isUp(), spoil });
    requestAnimationFrame(step);
  };
  step();
}, revealed);
const stopWatch = page => page.evaluate(() => { window.__watching = false; return window.__log; });

function check(L, { before, stake, final, what = '' }) {
  const out = before - stake;
  const tail = L[L.length - 1];
  const up = L.findIndex(x => x.up);
  must(up > 0, `${what}the result came up`);
  const pre = L.slice(0, up);
  const off = pre.findIndex(x => x.bal === out);   // the first frame after the tap (one may already have been on its way)
  if (stake) must(off >= 0 && off <= 1, `${what}the stake leaves the header on the tap (frame ${off}, ${pre[off]?.t} ms, saw ${[...new Set(pre.map(x => x.bal))]})`);
  const early = pre.find(x => ![before, out].includes(x.bal) || ![before, out].includes(x.mini) || (x.roll != null && (x.roll > before || x.roll < out)));
  must(!early, `${what}the header gave it away at ${early?.t} ms (result up at ${L[up].t} ms): ${JSON.stringify(early)} with ${before} - ${stake}`);
  const seenOut = pre.findIndex(x => x.bal === out);
  must(!stake || !pre.slice(seenOut).some(x => x.bal !== out), `${what}the header held still after the stake`);
  const cr = pre.find(x => x.credit != null && ![before, out].includes(x.credit));
  must(!cr, `${what}the credit meter gave it away: ${JSON.stringify(cr)}`);
  const st = pre.find(x => x.stack != null && x.stack > before);
  must(!st, `${what}the seat's stack gave it away: ${JSON.stringify(st)}`);
  const sp = pre.find(x => x.spoil.length);
  must(!sp, `${what}spoiled at ${sp?.t} ms (result up at ${L[up].t} ms) by: ${sp?.spoil}`);
  must(tail.bal === final && tail.mini === final, `${what}settled on ${tail.bal}, the server has ${final}`);
}

// ---------------------------------------------------------------- the run
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4' };
let base = arg('--base'), srv = null;
if (!base) {
  srv = createServer(async (q, r) => {
    const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname));
    try { const b = await readFile(join(ROOT, p)); r.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}/`;
}
const browser = await launch();
const results = [];

async function open(hash, { bal = 10000, reduced = false } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS.iphone, reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page._errors = [];
  page.on('pageerror', e => page._errors.push(String(e?.stack || e)));
  await page.addInitScript(fakeCasino);
  await page.addInitScript(fastPolls);
  await page.route(/\/js\/supabaseClient\.js/, r => r.fulfill({ contentType: 'text/javascript', body: 'export const supabase = window.__supabase;' }));
  await page.route(/supabase\.co/, r => r.abort());
  await page.goto(`${base}casino.html?bal=${bal}#${hash}`);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  return { ctx, page };
}
const bal = page => page.evaluate(() => Number(document.getElementById('cz-balance').textContent.replace(/\D/g, '')));
const server = page => page.evaluate(() => window.__w.balance);
const tid = (page, id) => page.getByTestId(id);
const setBet = async (page, prefix, n) => { const i = tid(page, `${prefix}-amount`); await i.waitFor({ state: 'visible', timeout: 15000 }); await i.fill(String(n)); await i.dispatchEvent('change'); };
const tap = (page, id) => page.evaluate(i => document.querySelector(`[data-testid="${i}"]`).click(), id);
// the round is over and the header has caught up
const settled = async (page, sel, ms = 30000) => {
  await page.waitForFunction(s => !document.querySelector(s).disabled, sel, { timeout: ms });
  await sleep(900);
};

async function step(what, fn, opts = {}) {
  if (ONLY && !what.includes(ONLY)) return;
  let o = null;
  try {
    o = await open(opts.hash, opts);
    await fn(o.page);
    must(!o.page._errors.length, 'page errors: ' + o.page._errors.join(' | '));
    if (SHOTS) await o.page.screenshot({ path: `${SHOTS}/${what.replace(/\W+/g, '-').slice(0, 60)}.png` });
    results.push(['PASS', what]); log('PASS', what);
  } catch (e) {
    results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, '\n   ', String(e?.message || e).split('\n')[0]);
  } finally { await o?.ctx.close(); }
}

// ---------------------------------------------------------------- scripted outcomes
function classicStops(lo, hi) {
  for (let a = 0; a < STRIPS[0].length; a++) for (let b = 0; b < STRIPS[1].length; b++) for (let c = 0; c < STRIPS[2].length; c++) {
    const r = classicSpin(100, [a, b, c]);
    const x = r.win ? r.win.multiplier : 0;
    if (x >= lo && x <= hi) return r;
  }
  throw new Error(`no classic stop pays ${lo}-${hi}x`);
}
function videoPlay(want) {
  for (const id of MACHINE_IDS) {
    const m = MACHINES[id];
    for (let i = 0; i < 60000; i++) {
      const bet = m.lineCount * 10;
      const p = playSpin(m, bet, Array.from({ length: 51 }, () => randomStops(m)));
      if (want(p, m, bet)) return { id, bet, p };
    }
  }
  throw new Error('no such video slot spin');
}
const slotsUp = `() => { const t = document.querySelector('[data-testid="slots-result"]').textContent; return /!|No win/.test(t); }`;
async function classic(page, r, { jackpot = 0, bet = 100 } = {}) {
  await setBet(page, 'slots-bet', bet);
  await sleep(700);
  await page.evaluate(([res, jp]) => window.__w.on('casino_slot_spin', a => {
    window.__w.settle('slots', a.p_bet, res.payout, { jackpot: jp });
    return { ...res, machine: 'classic', jackpots: jp ? [{ tier: 'mini', name: 'Mini', amount: jp, how: 'mystery' }] : [], balance: window.__w.balance };
  }), [r, jackpot]);
}
const CLASSIC = 'slots/classic';

await step('slots classic: a win with a Diamond bonus', async page => {
  await classic(page, classicStops(3, 9));
  await startWatch(page, slotsUp);
  await tap(page, 'slots-spin');
  await settled(page, '[data-testid="slots-spin"]');
  check(await stopWatch(page), { before: 10000, stake: 100, final: await server(page) });
}, { hash: CLASSIC });

await step('slots classic: a big win waits for the whole count-up', async page => {
  await classic(page, classicStops(25, 60));
  await startWatch(page, `() => !!window.__big && !document.querySelector('[data-testid="slot-bigwin"]') || (window.__big = window.__big || !!document.querySelector('[data-testid="slot-bigwin"]'), false)`);
  await tap(page, 'slots-spin');
  await settled(page, '[data-testid="slots-spin"]');
  const L = await stopWatch(page);
  check(L.map(x => ({ ...x, credit: null })), { before: 10000, stake: 100, final: await server(page) });
}, { hash: CLASSIC });

await step('slots classic: a loss', async page => {
  await classic(page, classicStops(0, 0));
  await startWatch(page, slotsUp);
  await tap(page, 'slots-spin');
  await settled(page, '[data-testid="slots-spin"]');
  check(await stopWatch(page), { before: 10000, stake: 100, final: 9900 });
}, { hash: CLASSIC });

await step('slots classic: a progressive jackpot, counted up before the header moves', async page => {
  await classic(page, classicStops(0, 0), { jackpot: 900 });
  await startWatch(page, `() => /\\+900/.test(document.querySelector('[data-testid="jackpot-win-amount"]')?.textContent || '')`);
  await tap(page, 'slots-spin');
  await tid(page, 'jackpot-win-ok').waitFor({ timeout: 10000 });
  await sleep(3500);
  const L = await stopWatch(page);
  check(L, { before: 10000, stake: 100, final: await server(page) });
}, { hash: CLASSIC });

await step('slots classic: reduced motion', async page => {
  await classic(page, classicStops(3, 9));
  await startWatch(page, slotsUp);
  await tap(page, 'slots-spin');
  await settled(page, '[data-testid="slots-spin"]');
  check(await stopWatch(page), { before: 10000, stake: 100, final: await server(page) });
}, { hash: CLASSIC, reduced: true });

await step('slots classic: the server refuses, the stake comes back', async page => {
  await setBet(page, 'slots-bet', 100);
  await page.evaluate(() => window.__w.on('casino_slot_spin', () => { throw new Error('casino: not today'); }));
  await tap(page, 'slots-spin');
  await sleep(60);
  must(await bal(page) === 9900, `the stake is out while it asks (${await bal(page)})`);
  await settled(page, '[data-testid="slots-spin"]');
  must(await bal(page) === 10000, `back to the server's number (${await bal(page)})`);
}, { hash: CLASSIC });

await step('slots classic: ten spins back to back, always the server balance after each', async page => {
  await classic(page, classicStops(3, 9));
  for (let i = 0; i < 10; i++) {
    const before = await server(page);
    await page.waitForFunction(() => !document.querySelector('[data-testid="slots-spin"]').disabled, null, { timeout: 15000 });
    must(await bal(page) === before, `spin ${i}: starts on ${await bal(page)}, server ${before}`);
    await tap(page, 'slots-spin');
    await sleep(450);
    must(await bal(page) === before - 100, `spin ${i}: mid-spin ${await bal(page)}, want ${before - 100}`);
  }
  await settled(page, '[data-testid="slots-spin"]');
  must(await bal(page) === await server(page), 'ends on the server balance');
}, { hash: CLASSIC, reduced: true });

await step('slots classic: the last chip, no reload prompt until the reels stop', async page => {
  await classic(page, classicStops(0, 0));
  await startWatch(page, slotsUp);
  await tap(page, 'slots-spin');
  let early = false;
  for (let i = 0; i < 12; i++) { await sleep(120); if (await tid(page, 'casino-broke').isVisible()) early = true; }
  await tid(page, 'casino-broke').waitFor({ state: 'visible', timeout: 10000 });
  check(await stopWatch(page), { before: 100, stake: 100, final: 0 });
  must(!early, 'the reload prompt came up while the reels were still going');
}, { hash: CLASSIC, bal: 100 });

await step('switching games: two rounds in the air, each lands on its own', async page => {
  await classic(page, classicStops(25, 60));
  await tap(page, 'slots-spin');
  await sleep(350);
  await page.evaluate(() => { location.hash = ''; document.querySelector('[data-testid="casino-tab-tables"]').click(); document.querySelector('[data-sub="roulette"]').click(); });
  await setBet(page, 'roulette-chip', 200).catch(async () => { await page.evaluate(() => { const i = document.querySelector('.crl .cbet-input'); i.value = 200; i.dispatchEvent(new Event('change')); }); });
  await page.evaluate(() => {
    window.__w.on('casino_roulette_spin', a => {
      const total = a.p_bets.reduce((s, b) => s + b.amount, 0);
      window.__w.settle('roulette', total, total * 2);
      return { pocket: 1, label: '1', color: 'red', wheel: a.p_wheel, total, payout: total * 2, wins: [{ i: 0, kind: 'red', amount: total, ret: total * 2 }], balance: window.__w.balance };
    });
    document.querySelector('.crl-c[data-kind="red"]').click();
  });
  await tap(page, 'roulette-spin');
  await sleep(60);
  must(await bal(page) === 9700, `both stakes out (${await bal(page)})`);
  const seen = new Set();
  for (let i = 0; i < 160 && await page.evaluate(() => document.querySelector('[data-testid="roulette-spin"]').disabled); i++) { seen.add(await bal(page)); await sleep(100); }
  await sleep(1500);
  const won = await page.evaluate(() => window.__w.history.slice(0, 2).map(h => h.payout));   // whichever comes up first
  for (const v of seen) must([9700, ...won.map(w => 9700 + w), await server(page)].includes(v), `an odd number on the way: ${v} of ${[...seen]}`);
  must(await bal(page) === await server(page), `both landed: ${await bal(page)} vs ${await server(page)}`);
}, { hash: CLASSIC });

await step('a chest opened mid-spin shows at once, the spin still says nothing', async page => {
  await classic(page, classicStops(3, 9));
  await page.evaluate(() => {
    window.__poke = false;
    window.__w.offers = [{ id: 1, status: 'armed', mech: 'free_spins', spins_left: 1, title: 'Free spin', line: 'One on Picky', arm_until: new Date(Date.now() + 3.6e6).toISOString() }];
  });
  await page.waitForSelector('#cz-offers [data-act="toggle"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('#cz-offers [data-act="toggle"]').click());
  await page.waitForSelector('#cz-offers [data-act="spin"]', { state: 'attached' });
  await startWatch(page, slotsUp);
  await tap(page, 'slots-spin');
  await sleep(700);
  const shown = await page.evaluate(async () => {
    window.__w.on('casino_promo_spin', () => { window.__w.balance += 40; return { won: 40, line: ['a', 'b', 'c'], balance: window.__w.balance, spins_left: 0, offer: {} }; });
    const b = document.querySelector('#cz-offers [data-act="spin"]');
    if (!b) return 'no offer';
    b.click();
    await new Promise(r => setTimeout(r, 500));
    return Number(document.getElementById('cz-balance').textContent.replace(/\D/g, ''));
  });
  must(shown === 9940, `9,900 + the 40 free-spin win = ${shown}`);
  await settled(page, '[data-testid="slots-spin"]');
  await stopWatch(page);
  must(await bal(page) === await server(page), 'ends on the server balance');
}, { hash: CLASSIC });

const vUp = `() => /^Total win|^Win |^No win/.test(document.querySelector('[data-testid="vslot-result"]').textContent)`;
async function video(page, { id, bet, p }) {
  await page.waitForSelector(`[data-testid="vslot-pick-${id}"]`, { state: 'attached' });
  await page.evaluate(i => document.querySelector(`[data-testid="vslot-pick-${i}"]`).click(), id);
  await setBet(page, 'vslot-bet', bet).catch(async () => { await page.evaluate(n => { const i = document.querySelector('.cvs .cbet-input') || document.querySelector('[data-sub-panel="video"] .cbet-input'); i.value = n; i.dispatchEvent(new Event('change')); }, bet); });
  await sleep(700);
  await page.evaluate(([i, r]) => window.__w.on('casino_slot_spin', a => {
    window.__w.settle('slots', a.p_bet, r.payout);
    return { ...r, machine: i, bet: a.p_bet, jackpots: [], balance: window.__w.balance };
  }), [id, { stops: p.stops, window: p.base.window, lines: p.base.lines, scatters: p.base.scatters, free: p.free, free_mult: p.free_mult ?? p.freeMult, credits: p.credits, payout: p.payout, jackpot_line: null }]);
}
await step('slots video: a line win', async page => {
  const s = videoPlay((p, m, bet) => !p.free.length && !p.jackpot && p.payout > bet && p.payout < bet * 8);
  await video(page, s);
  await startWatch(page, vUp);
  await tap(page, 'vslot-spin');
  await settled(page, '[data-testid="vslot-spin"]');
  check(await stopWatch(page), { before: 10000, stake: s.bet, final: await server(page) });
}, { hash: 'slots/video' });

await step('slots video: a free-spin round, nothing in the header until the total', async page => {
  const s = videoPlay((p, m, bet) => p.free.length >= 5 && p.free.length <= 12 && !p.jackpot && p.payout > bet * 2);
  await video(page, s);
  await startWatch(page, `() => /^Total win/.test(document.querySelector('[data-testid="vslot-result"]').textContent)`);
  await tap(page, 'vslot-spin');
  await settled(page, '[data-testid="vslot-spin"]', 90000);
  const L = await stopWatch(page);
  // the cabinet's own credit meter climbs with each free spin as it lands; never past the final
  check(L.map(x => ({ ...x, credit: null })), { before: 10000, stake: s.bet, final: await server(page) });
}, { hash: 'slots/video' });

const RED1 = () => {
  window.__w.on('casino_roulette_spin', a => {
    const total = a.p_bets.reduce((s, b) => s + b.amount, 0);
    window.__w.settle('roulette', total, total * 2);
    return { pocket: 1, label: '1', color: 'red', wheel: a.p_wheel, total, payout: total * 2, wins: [{ i: 0, kind: 'red', amount: total, ret: total * 2 }], balance: window.__w.balance };
  });
  document.querySelector('.crl-c[data-kind="red"]').click();
};
await step('roulette: a win', async page => {
  await page.waitForFunction(() => document.querySelector('.crl-c[data-kind="red"]'), null, { timeout: 15000 });
  await page.evaluate(() => { const i = document.querySelector('.crl .cbet-input'); i.value = 200; i.dispatchEvent(new Event('change')); });
  await page.evaluate(RED1);
  await startWatch(page, `() => /Paid/.test(document.querySelector('[data-testid="roulette-result"]').textContent)`);
  await tap(page, 'roulette-spin');
  await settled(page, '[data-testid="roulette-spin"]');
  check(await stopWatch(page), { before: 10000, stake: 200, final: await server(page) });
}, { hash: 'tables/roulette' });

await step('craps: a seven on the come-out', async page => {
  await tid(page, 'craps-pass').waitFor({ timeout: 15000 });
  await page.evaluate(() => { const i = document.querySelector('.ccr .cbet-input'); i.value = 300; i.dispatchEvent(new Event('change')); });
  await page.evaluate(() => {
    window.__w.on('casino_craps_roll', a => {
      const s = a.p_bets.reduce((x, b) => x + b.amount, 0);
      window.__w.settle('craps', s, 2 * s);
      const last = { dice: [3, 4], sum: 7, ret: 2 * s, results: [{ k: 'pass', n: null, result: 'win', stake: s, ret: 2 * s }] };
      return { point: null, bets: [], rolls: [last], last, balance: window.__w.balance };
    });
    document.querySelector('[data-testid="craps-pass"]').click();
  });
  await startWatch(page, `() => /= 7/.test(document.querySelector('[data-testid="craps-result"]').textContent)`);
  await tap(page, 'craps-roll');
  await settled(page, '[data-testid="craps-roll"]');
  check(await stopWatch(page), { before: 10000, stake: 300, final: await server(page) });
}, { hash: 'tables/craps' });

await step('video poker: a win on the draw', async page => {
  await setBet(page, 'vp-bet', 100);
  await page.evaluate(() => {
    const W = window.__w;
    const v = x => ({ round_id: 1, game: 'job', coins: 5, coin: 20, bet: 100, held: [], jackpots: [], double: null, doubles: 0, pending: 0, payout: 0, hand: null, hand_name: null, ...x, balance: W.balance });
    W.on('casino_vpx_deal', a => { W.balance -= a.p_coins * a.p_coin; W.riding = 100; return v({ status: 'open', phase: 'deal', cards: [0, 1, 15, 30, 45] }); });
    W.on('casino_vpx_draw', () => v({ status: 'open', phase: 'won', cards: [0, 13, 26, 5, 9], hand: 'trips', hand_name: 'Three of a Kind', pending: 300 }));
    W.on('casino_vpx_collect', () => { W.settle('poker', 100, 300, { taken: true }); return v({ status: 'done', phase: 'done', cards: [0, 13, 26, 5, 9], hand: 'trips', hand_name: 'Three of a Kind', payout: 300 }); });
  });
  await page.evaluate(() => { const b = document.querySelector('[data-testid="vp-double-toggle"]'); if (b.getAttribute('aria-pressed') === 'true') b.click(); });
  await tap(page, 'vp-deal');
  await sleep(60);
  must(await bal(page) === 9900, `the stake leaves on the tap (${await bal(page)})`);
  await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 10000 });
  await sleep(2600);
  await startWatch(page, `() => /\\+300/.test(document.querySelector('[data-testid="vp-result"]').textContent)`);
  await tap(page, 'vp-draw');
  await page.waitForFunction(() => /\+300/.test(document.querySelector('[data-testid="vp-result"]').textContent), null, { timeout: 15000 });
  await sleep(2500);
  check(await stopWatch(page), { before: 9900, stake: 0, final: await server(page) });
}, { hash: 'poker/vp' });

// ---- blackjack: a solo table on the fake server
const bjTable = solo => {
  const W = window.__w;
  const T = W.t = { hand: 1, phase: 'betting', bet: 0, cards: [], dealer: [], payout: null, result: null, solo };
  const tot = cs => { let s = 0, a = 0; for (const c of cs) { const r = c % 13; if (r === 0) { a++; s += 11; } else s += Math.min(10, r + 1); } while (s > 21 && a) { s -= 10; a--; } return s; };
  W.bj = () => {
    const open = T.phase === 'playing';
    const me = { seat: 1, name: 'Tester', me: true, stack: W.balance, locked: false, turn: open, bet: T.bet, side: {}, side_res: null, insurance: null, last_act: null,
      hands: T.cards.length ? [{ cards: T.cards, total: tot(T.cards), soft: false, bet: T.bet, result: T.result, payout: T.payout, doubled: false }] : [], active: open ? 0 : null,
      payout: T.payout, net: T.payout == null ? null : T.payout - T.bet };
    return { table_id: 7, solo: T.solo, phase: T.phase, phase_ends_at: null, hand_no: T.hand, server_now: new Date().toISOString(), turn_seat: open ? 1 : null, turn_ends_at: null,
      rules: {}, shoe: null, dealer: { cards: open ? [T.dealer[0], null] : T.dealer, total: open ? tot(T.dealer.slice(0, 1)) : T.dealer.length ? tot(T.dealer) : 0 }, seats: [me],
      can: { bet: T.phase !== 'playing', hit: open, stand: open, double: open, split: false, surrender: false, insurance: false, no_insurance: false, even_money: false }, balance: W.balance };
  };
  W.finish = () => { T.phase = T.solo ? 'betting' : 'done'; T.result = 'win'; T.payout = 2 * T.bet; W.settle('blackjack', T.bet, 2 * T.bet, { taken: true }); };
  W.on('casino_bj_bet', a => { W.balance -= a.p_bet; W.riding = a.p_bet; Object.assign(T, { hand: T.hand + 1, phase: 'playing', bet: a.p_bet, cards: T.deal || [9, 22], dealer: [8, 21, 2, 1, 3].slice(0, 5), payout: null, result: null }); if (T.natural) W.finish(); return W.bj(); });
  W.on('casino_bj_act', a => { if (a.p_action === 'double') { W.balance -= T.bet; T.bet *= 2; T.cards = [...T.cards, 5]; } W.finish(); return W.bj(); });
};
const bjUp = `() => !!document.querySelector('[data-testid="bj-result"]').textContent.trim()`;
for (const solo of [true, false]) {
  await step(`blackjack ${solo ? 'solo' : 'live table'}: the dealer draws out, then the money`, async page => {
    await page.evaluate(bjTable, solo);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));
    await setBet(page, 'bj-bet', 1000);
    await tap(page, 'bj-deal');
    await sleep(60);
    must(await bal(page) === 9000, `the stake leaves on the tap (${await bal(page)})`);
    await page.waitForFunction(() => !document.querySelector('[data-testid="bj-stand"]').disabled, null, { timeout: 10000 });
    await startWatch(page, bjUp);
    await tap(page, 'bj-stand');
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 20000 });
    await sleep(2500);
    const L = await stopWatch(page);
    check(L, { before: 9000, stake: 0, final: await server(page) });
    if (!solo) must(await page.evaluate(() => Number(document.querySelector('[data-testid="bj-my-stack"]').dataset.v)) === await server(page), 'the seat stack ends on the server balance');
  }, { hash: 'blackjack' });
}
await step('blackjack: a double takes the second stake at once; a natural off the deal waits for the cards', async page => {
  await page.evaluate(bjTable, true);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));
  await setBet(page, 'bj-bet', 1000);
  await tap(page, 'bj-deal');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-double"]').disabled, null, { timeout: 10000 });
  await startWatch(page, bjUp);
  await tap(page, 'bj-double');
  await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 20000 });
  await sleep(2000);
  check(await stopWatch(page), { before: 9000, stake: 1000, final: await server(page), what: 'double: ' });
  const before = await server(page);
  await page.evaluate(() => { window.__w.t.natural = true; });
  // the last hand's own bonus lines are done first
  await page.waitForFunction(() => !document.querySelector('[data-testid="casino-balance-tick"],[data-testid="casino-bowl-pop"]'), null, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 10000 });
  await setBet(page, 'bj-bet', 1000);
  await startWatch(page, `() => window.__w.t.hand === 3 && document.querySelector('.cbj').dataset.hand === '3' && !!document.querySelector('[data-testid="bj-result"]').textContent.trim()`);
  await tap(page, 'bj-deal');
  await page.waitForFunction(() => document.querySelector('.cbj').dataset.hand === '3' && document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 20000 });
  await sleep(2500);
  check(await stopWatch(page), { before, stake: 1000, final: await server(page), what: 'natural: ' });
}, { hash: 'blackjack' });
await step('blackjack live table: the hand ends while the tab is away; back on it, the cards go first', async page => {
  await page.evaluate(bjTable, false);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'blackjack' } })));
  await setBet(page, 'bj-bet', 1000);
  await tap(page, 'bj-deal');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-stand"]').disabled, null, { timeout: 10000 });
  await startWatch(page, bjUp);
  await page.evaluate(() => window.__w.finish());      // the clock ran out: the server stood for me and paid
  await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 20000 });
  await sleep(2500);
  check(await stopWatch(page), { before: 9000, stake: 0, final: await server(page) });
}, { hash: 'blackjack' });

await step('racing: the server pays while the tab is away; the result card first, then the money', async page => {
  await page.evaluate(() => {
    const W = window.__w;
    const horses = [1, 2, 3, 4, 5, 6].map(n => ({ n, name: `Horse ${n}`, num: 3, den: 1, color: '#333' }));
    W.r = { phase: 'betting', no: 5, bet: 0, last: null };
    W.race = () => ({ table_id: 3, solo: true, phase: 'betting', phase_ends_at: null, server_now: new Date().toISOString(), race_no: W.r.no, race_secs: 64, horses, odds: null, seed: null, order: null, settled: true,
      bets: W.r.bet ? [{ seat: 1, name: 'Tester', me: true, horse: 1, bets: [{ type: 'win', horses: [1], unit: W.r.bet, cost: W.r.bet }], bet: W.r.bet, payout: null }] : [],
      seats: [{ seat: 1, name: 'Tester', me: true, stack: W.balance }], seat_count: 1, my_seat: 1, riding: W.r.bet, last_result: W.r.last, balance: W.balance });
    W.payRace = () => { const b = W.r.bet; W.settle('race', b, 4 * b, { taken: true }); W.r = { no: 6, bet: 0, last: { race_no: 5, table_id: 3, horses, order: [1, 2, 3, 4, 5, 6], bets: [{ me: true, name: 'Tester', horse: 1, bet: b, payout: 4 * b }] } }; };
    W.balance -= 500; W.riding = 500; W.r.bet = 500;
    document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game: 'race' } }));
  });
  await page.waitForFunction(() => document.getElementById('cz-balance').textContent === '9,500', null, { timeout: 8000 });
  await sleep(1500);
  await startWatch(page, `() => !document.querySelector('.chr-result').hidden`);
  await page.evaluate(() => window.__w.payRace());
  await page.waitForFunction(() => !document.querySelector('.chr-result').hidden, null, { timeout: 8000 });
  await sleep(1500);
  check(await stopWatch(page), { before: 9500, stake: 0, final: await server(page) });
}, { hash: 'racing' });

await browser.close();
srv?.close();
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('\nFAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
