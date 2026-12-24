// tools/casino/e2e/split-hands.mjs: a pair split three times, four long hands, on a small phone
// (Charlie, 2026-12-24). Solo and at a full shared table, playing and settled: every card, total
// and bet readable, no hand over another, the hand in play obvious, the moves on screen.
// LOCAL ONLY: stacks shoes through psql.
//
//   node tools/casino/e2e/split-hands.mjs local --base $BASE [--engine webkit] [--shots DIR] [--only 320x568] [--part solo|two|shared|taps] [--site https://cfb-pickem.github.io/Pickem/]
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { config, makeUser, cleanup, signInFast, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
// --site URL: that site's own files (the live page after a deploy) with every database call sent to the
// local stack instead, so nothing on production is read as a player, bet or changed
const SITE = arg('--site'), PROD = 'https://vopdioszofwdkwnujtiq.supabase.co';
if (SITE) { cfg.base = SITE; cfg.storageKey = 'sb-vopdioszofwdkwnujtiq-auth-token'; }
async function reroute(ctx) {
  await ctx.routeWebSocket(/supabase\.co/, () => { /* Realtime stays off */ });
  await ctx.route(`${PROD}/**`, async rt => {
    const q = rt.request(), h = { ...q.headers(), apikey: cfg.anon };
    if (q.method() === 'OPTIONS') return rt.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const jwt = (h.authorization || '').split('.')[1], sub = jwt && JSON.parse(Buffer.from(jwt, 'base64url')).sub;
    if (!sub) h.authorization = `Bearer ${cfg.anon}`;
    delete h.host;
    try {
      const a = await fetch(cfg.api + q.url().slice(PROD.length), { method: q.method(), headers: h, body: q.postDataBuffer() || undefined });
      await rt.fulfill({ status: a.status, body: Buffer.from(await a.arrayBuffer()), headers: { 'content-type': a.headers.get('content-type') || 'application/json', 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' } });
    } catch { await rt.abort().catch(() => {}); }
  });
}
const ENGINE = arg('--engine', 'chromium'), SHOTS = arg('--shots');
cfg.teamBase = ENGINE === 'webkit' ? 4900 : 4800;
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const rec = (ok, what, detail = '') => { ok ? pass++ : fail++; log(ok ? 'PASS' : 'FAIL', `${ENGINE} ${what}`, detail); };

// 320x568 iPhone SE (or a zoomed one), 375x629 iPhone X to 13 mini with Safari's bars, 375x667 SE 2 and 3, 390x664 iPhone 14 with bars; 1280 desktop
const SIZES = [[320, 568], [375, 629], [375, 667], [390, 664], [1280, 800]].filter(([w, h]) => !arg('--only') || arg('--only') === `${w}x${h}`);
const BET = 100000, LONG = [0, 14, 2, 9, 13];                 // 2 A, then A 2 3 10 A: seven cards, 20
const act = (u, ...moves) => psql(moves.map(m => `select 1 from casino_bj_move('${u}', '${m}');`).join(' '));
const as = (u, call) => `select set_config('request.jwt.claims', '{"sub":"${u}","role":"authenticated"}', false); select 1 from ${call};`;
const SPLIT3 = [27, 0, 40, 13, 26, 39], HITS = Array(5).fill('hit');
const fill = Array(60).fill(5);

// what is wrong with the felt right now (runs in the page)
const look = () => {
  const bad = [], R = e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width }; };
  const felt = R(document.querySelector('.cbj-table')), hands = [...document.querySelectorAll('.cbj-mine .cbj-hand')];
  const over = (a, b, by = 1) => a.l < b.r - by && b.l < a.r - by && a.t < b.b - by && b.t < a.b - by;
  hands.forEach((h, i) => {
    const cs = [...h.querySelectorAll('.cbj-card')], name = `hand ${i + 1}`;
    for (const e of [...cs, h.querySelector('.cbj-total'), h.querySelector('.cbj-hbet')]) {
      const r = R(e);
      if (r.l < felt.l - 1 || r.r > felt.r + 1 || r.l < -1 || r.r > innerWidth + 1) bad.push(`${name}: ${e.className} ${Math.round(r.l)}-${Math.round(r.r)} off the felt`);
    }
    cs.forEach((c, j) => {                                     // the next card may not cover this one's rank or suit
      const n = cs[j + 1] && R(cs[j + 1]);
      if (!n) return;
      for (const m of c.querySelectorAll('.cbj-rk,.cbj-st')) { const g = document.createRange(); g.selectNodeContents(m); const r = R(g); if (over(r, n)) bad.push(`${name} card ${j + 1}: ${m.textContent} covered by ${Math.round(r.r - n.l)}px`); }
    });
    const bet = h.querySelector('.cbj-hbet');
    if (bet.scrollWidth > bet.clientWidth + 1) bad.push(`${name}: bet line cut off`);
    hands.slice(i + 1).forEach((o, k) => {
      const parts = x => [...x.querySelectorAll('.cbj-card,.cbj-total,.cbj-hbet')].map(R);
      if (parts(h).some(a => parts(o).some(b => over(a, b)))) bad.push(`${name} runs into hand ${i + k + 2}`);
    });
  });
  for (const s of document.querySelectorAll('.cbj-others .cbj-seat')) {
    const b = R(s);
    for (const c of s.querySelectorAll('.cbj-mini,.cbj-mtot')) { const r = R(c); if (r.l < b.l - 2 || r.r > b.r + 2) { bad.push(`${s.dataset.name}: ${c.textContent} outside the seat`); break; } }
  }
  // nothing in one player's seat runs into the next one
  const seats = [...document.querySelectorAll('.cbj-others .cbj-seat')].map(s => [s, [...s.querySelectorAll('.cbj-mini,.cbj-mtot,.cbj-tots b,.cbj-who b,.cbj-circle,.cbj-sbet>span')].filter(e => e.offsetParent).map(e => [e, R(e)])]);
  seats.forEach(([a, pa], i) => seats.slice(i + 1).forEach(([b, pb]) => { const hit = pa.find(([, x]) => pb.some(([, y]) => over(x, y, 3))); if (hit) bad.push(`${a.dataset.name} runs into ${b.dataset.name}: ${hit[0].textContent || 'circle'}`); }));
  const tabs = document.querySelector('.cz-tabs').getBoundingClientRect().bottom;
  const see = (sel, what) => { if (innerWidth > 640) return; const e = document.querySelector(sel), r = e && e.offsetParent && R(e); if (!r || r.b > innerHeight + 1 || r.t < tabs - 2) bad.push(`${what} not on screen (${r ? `${Math.round(r.t)}-${Math.round(r.b)} of ${innerHeight}, tabs end ${Math.round(tabs)}` : 'missing'})`); };
  hands.forEach((h, i) => see(`.cbj-mine .cbj-hand:nth-child(${i + 1})`, `hand ${i + 1}`));
  see('.cbj-dcards', "the dealer's cards"); 
  const playing = !document.querySelector('[data-testid="bj-stand"]').disabled;
  const settled = !document.querySelector('[data-testid="bj-deal"]').disabled;
  if (settled) see('[data-testid="bj-result"]', 'the result'); else see('.cbj-msg', 'the message');
  if (playing) for (const a of ['hit', 'stand', 'double', 'split']) see(`[data-testid="bj-${a}"]`, a);
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}`);
  const on = document.querySelectorAll('.cbj-mine .cbj-act').length;
  return { bad, n: hands.length, on, playing, result: document.querySelector('[data-testid="bj-result"]').textContent, deal: R(document.querySelector('[data-testid="bj-deal"]')).b <= innerHeight };
};

const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch({ headless: true });
async function open(u, w, h) {
  for (let i = 0; ; i++) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: w > 640 ? 1 : 2, ...(w > 640 ? {} : { isMobile: true, hasTouch: true }), reducedMotion: 'reduce' });
    if (SITE) await reroute(ctx);
    const page = await ctx.newPage();
    await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); });
    await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}casino.html#blackjack`);
    await page.locator('.cbj-mine .cbj-card').first().waitFor({ timeout: 25000 });
    await sleep(1200);
    await page.evaluate(() => { document.querySelectorAll('.cv-modal,.czl,.czd-takeover,.czo-pop').forEach(m => m.remove()); document.body.style.overflow = ''; });
    // headless WebKit sometimes ignores every scrollTo on a page: take a fresh one
    if (i >= 3 || await page.evaluate(() => scrollY)) return page;
    await ctx.close();
  }
}
const seat = (id, solo, table = 'null') => psql(as(id, 'casino_enter()') + `select 1 from casino_apply('${id}', 'test', 500000 - (select balance from casino_wallets where user_id = '${id}'), null);`
  + as(id, 'casino_status()') + `do $$ begin perform casino_vip_accept(); exception when others then null; end $$;`   // Vegas: a bet can be over 50,000
  + `update casino_seats set left_at = now(), riding = 0 where user_id = '${id}' and left_at is null;` + as(id, `casino_sit('blackjack', ${solo}, ${table})`));
const newTable = () => psql(`insert into casino_tables (game, private, max_seats) values ('blackjack', false, 6) returning id`);
// the same hand, open on every phone at once
const opened = u => Promise.all(SIZES.map(async ([w, h]) => ({ tag: `[${w}x${h}]`, page: await open(u, w, h) })));
const each = (pages, what, want) => Promise.all(pages.map(p => check(p.page, `${p.tag} ${what}`, want)));
async function check(page, what, want) {
  await page.waitForFunction(w => document.querySelectorAll('.cbj-mine .cbj-card').length === w.cards && document.querySelectorAll('.cbj-others .cbj-mini').length === (w.minis || 0)
    && !document.querySelector('.cbj-landing') && (!w.settled || document.querySelector('[data-testid="bj-result"]').textContent), want, { timeout: 25000 }).catch(() => {});
  await sleep(400);
  const m = await page.evaluate(look);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${ENGINE}-${what.replace(/[^a-z0-9]+/gi, '-').replace(/^-/, '')}.png` });
  if (m.on !== (want.settled || want.waiting ? 0 : 1)) m.bad.push(`${m.on} hands marked as the one in play`);
  if (m.n !== (want.hands || 4)) m.bad.push(`${m.n} hands`);
  if (want.settled && !m.deal && page.viewportSize().height > 600 && page.viewportSize().width < 640)   // the smallest phone scrolls to Deal, with one hand too
     m.bad.push('Deal not on screen');
  rec(!m.bad.length, what, m.bad.join('; ') || m.result);
}

async function solo() {
  const u = await makeUser(cfg, 1);
  seat(u.id, true);
  psql(`select 1 from casino_bj_place('${u.id}', ${BET}, array[${[1, 9, 14, 6, ...SPLIT3, ...LONG, ...LONG, ...LONG, ...LONG, ...fill]}])`);
  act(u.id, 'split', 'split', 'split');
  const pages = await opened(u);
  await each(pages, 'solo, just split', { cards: 8 });
  act(u.id, ...HITS, 'stand', ...HITS);
  await each(pages, 'solo, second hand long', { cards: 18 });
  act(u.id, 'stand', ...HITS, 'stand', ...HITS);
  await each(pages, 'solo, four long hands', { cards: 28 });
  act(u.id, 'stand');
  await each(pages, 'solo, settled', { cards: 28, settled: true });
}
// one split, two long hands
async function two() {
  const u = await makeUser(cfg, 3);
  seat(u.id, true);
  psql(`select 1 from casino_bj_place('${u.id}', ${BET}, array[${[1, 9, 14, 6, 27 - 1, 0, ...LONG, ...LONG, ...fill]}])`);
  act(u.id, 'split', ...HITS, 'stand', ...HITS);
  await each(await opened(u), 'solo, two long hands', { cards: 14, hands: 2 });
}
// the real buttons: a double tap is one split, a lost answer and a reload keep the same hand, no chips = no split
async function taps() {
  const u = await makeUser(cfg, 9), id = u.id, me = `user_id = '${id}'`, tag = '[375x629] taps:';
  psql(as(id, 'casino_enter()') + `insert into casino_ledger (user_id, game, delta, balance_after) select user_id, 'test', 450 - balance, 450 from casino_wallets where ${me}; update casino_wallets set balance = 450 where ${me};` + as(id, `casino_sit('blackjack', true)`));
  // eights all the way: 18 against 17
  psql(`select 1 from casino_bj_place('${id}', 100, array[${[7, 9, 20, 6, 33, 9, 46, 9, 7, 9, ...fill]}])`);
  let page = await open(u, 375, 629);
  const hands = () => Number(psql(`select jsonb_array_length(state->'hands') from casino_seats where ${me} and left_at is null`));
  const splits = () => Number(psql(`select count(*) from casino_ledger where ${me} and note->>'kind' = 'split'`));
  const live = async (p, a) => { await p.waitForFunction(x => { const b = document.querySelector(`[data-testid="bj-${x}"]`); return b && !b.disabled; }, a, { timeout: 15000 }); };
  const shown = p => p.evaluate(() => [document.querySelectorAll('.cbj-mine .cbj-hand').length, document.querySelector('.cbj-msg').textContent, document.querySelector('[data-testid="bj-split"]').disabled]);
  await live(page, 'split');
  await page.getByTestId('bj-split').dblclick({ delay: 20 });
  await sleep(2500);
  rec(splits() === 1 && hands() === 2 && (await shown(page))[0] === 2, `${tag} a double tap splits once`, `${splits()} split, ${hands()} hands`);
  // the split goes in, the answer never arrives
  let dropped = 0;
  await page.route('**/rpc/casino_bj_act', async rt => { if (dropped) return rt.continue(); dropped = 1; await rt.fetch(); await rt.abort('connectionreset'); });
  await live(page, 'split');
  await page.getByTestId('bj-split').click();
  await sleep(3000);
  let now = await shown(page);
  rec(dropped === 1 && splits() === 2 && hands() === 3 && now[0] === 3 && /Hand 1 of 3/.test(now[1]), `${tag} a lost answer shows the split that went in`, JSON.stringify(now));
  await page.context().close();
  page = await open(u, 375, 629);
  now = await shown(page);
  rec(now[0] === 3 && /Hand 1 of 3/.test(now[1]) && !now[2], `${tag} a reload mid-hand is the same three hands, Split still on`, JSON.stringify(now));
  await page.getByTestId('bj-split').click();
  await sleep(2500);
  now = await shown(page);
  rec(splits() === 3 && now[0] === 4 && now[2], `${tag} the third split makes four and Split goes off`, JSON.stringify(now));
  for (let i = 0; i < 4; i++) { await live(page, 'stand'); await page.getByTestId('bj-stand').click(); await sleep(900); }
  await page.waitForFunction(() => /Win/.test(document.querySelector('[data-testid="bj-result"]').textContent), null, { timeout: 15000 }).catch(() => {});
  await sleep(2500);
  const [bal, led, ride] = psql(`select (select balance from casino_wallets where ${me}) || ' ' || (select sum(delta) from casino_ledger where ${me}) || ' ' || (select sum(riding) from casino_seats where ${me})`).split(' ').map(Number);
  const head = await page.evaluate(() => [document.querySelector('[data-testid="bj-result"]').textContent, Number(document.querySelector('[data-testid="bj-my-stack"]').dataset.v)]);
  rec(bal === led && ride === 0 && head[1] === bal, `${tag} settled once: wallet, ledger and page agree`, JSON.stringify({ bal, led, head }));
  // a pair, and not enough left to split it
  psql(`insert into casino_ledger (user_id, game, delta, balance_after) select user_id, 'test', 150 - balance, 150 from casino_wallets where ${me}; update casino_wallets set balance = 150 where ${me}; select 1 from casino_bj_place('${id}', 100, array[${[7, 9, 20, 6, ...fill]}])`);
  await live(page, 'stand');
  now = await shown(page);
  rec(now[2], `${tag} Split is off without the chips`, JSON.stringify(now));
  await page.getByTestId('bj-stand').click();
}
// a full table: five more players, the next one with four long hands too
async function shared() {
  const [u, ...BOTS] = await Promise.all([2, 4, 5, 6, 7, 8].map(n => makeUser(cfg, n))), t = newTable();
  for (const x of [u, ...BOTS]) seat(x.id, false, t);
  const shoe = [1, 1, 8, 8, 8, 8, 9, 14, 14, 9, 9, 9, 9, 6];   // two pairs of 2s, four 19s, dealer 17
  const deck = `array[${[...shoe, ...SPLIT3, ...LONG, ...LONG, ...LONG, ...LONG, ...SPLIT3, ...LONG, ...LONG, ...LONG, ...LONG, ...fill]}]`;
  psql([u, ...BOTS].map(x => `select 1 from casino_bj_place('${x.id}', ${BET}, ${deck});`).join(' '));
  act(u.id, 'split', 'split', 'split', ...HITS, 'stand', ...HITS, 'stand', ...HITS, 'stand', ...HITS);
  // hold the turn clock while the phones load
  const hold = () => psql(`update casino_seats set state = jsonb_set(state, '{acted_at}', to_jsonb(now() + interval '60 seconds')) where table_id = ${t} and left_at is null`);
  hold();
  const pages = await opened(u);
  await each(pages, 'full table, four long hands', { cards: 28, minis: 10 });
  act(u.id, 'stand');
  act(BOTS[0].id, 'split', 'split', 'split', ...HITS, 'stand', ...HITS, 'stand', ...HITS, 'stand', ...HITS);
  hold();
  await each(pages, 'full table, the next player has four too', { cards: 28, minis: 36, waiting: true });
}

try {
  await Promise.all([solo, two, shared, taps].filter(f => !arg('--part') || arg('--part') === f.name).map(f => f().catch(e => rec(false, f.name, String(e.stderr || e.message || e).slice(0, 500)))));
} finally {
  await browser.close();
  log(await cleanup(cfg));
}
log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
