// tools/casino/e2e/chat-kit.mjs: a real local table (blackjack, hold'em, race) for the chat tests, with
// the two chat RPCs answered here (made-up members and lines), so a test can hold a send,
// fail it, or land a message at an exact moment. Nothing leaves this Mac.
import { webkit, chromium } from 'playwright';
import { config, makeUser, cleanup, session, rpcAs, signInFast, log } from './lib.mjs';

export { cleanup, log };
export const launch = (engine = 'webkit') => (engine === 'chromium' ? chromium : webkit).launch({ headless: true });
export const NAMES = ['Sideline Sal', 'Tuscaloosa Tim', 'Fourth and Long'];
export const TALK = [
  ['Sideline Sal', 'ok who sat down at my lucky table'],
  ['Sideline Sal', 'I was up 4,000 before you walked in'],
  ['Tuscaloosa Tim', 'Lucky table? You have busted six straight hands'],
  ['me', 'He hit on 17. Twice.'],
  ['Sideline Sal', 'It was a soft 17 and I stand by it'],
  ['Picky', 'Somebody check Sideline Sal\'s sleeves.'],
  ['Tuscaloosa Tim', 'Rules are here if anyone needs them https://example.com/blackjack/basic-strategy/when-to-hit-a-soft-seventeen-chart'],
  ['me', 'Printing that out and taping it to his phone'],
  ['me', 'One more shoe then I have to go to bed'],
];

const GAMES = {
  blackjack: { hash: 'blackjack', state: 'casino_bj_state', ready: '[data-testid="bj-seat"]' },
  holdem: { hash: 'poker/holdem', state: 'casino_holdem_state', ready: '[data-testid="holdem-seat"]' },
  race: { hash: 'racing', state: 'casino_race_state', ready: '[data-testid="race-seat"]' },
};
/** Two players at one shared table. `n`: the first of their two user numbers (another table, other numbers). */
export async function table(teamBase = 5200, game = 'blackjack', n = 1) {
  const cfg = config('local', process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : undefined);
  cfg.teamBase = teamBase;
  const A = await makeUser(cfg, n), B = await makeUser(cfg, n + 1);
  const sa = await session(cfg, A), sb = await session(cfg, B);
  const a = (fn, args) => rpcAs(cfg, sa, fn, args), b = (fn, args) => rpcAs(cfg, sb, fn, args);
  for (const go of [a, b]) { await go('casino_enter'); await go('casino_daily_claim'); }   // no chest over the chat
  if (game === 'blackjack') {
    await a('casino_sit', { p_game: 'blackjack', p_solo: true });
    await a('casino_here', { p_game: 'blackjack' });
    const row = (await b('casino_here', { p_game: 'lobby' })).playing.find(p => p.name === A.name);
    await b('casino_join_request', { p_presence: row.id });
    const inc = (await a('casino_here', { p_game: 'blackjack' })).incoming;
    await a('casino_join_answer', { p_id: inc[0].id, p_accept: true });
  } else {
    const p_table = (await a('casino_sit', { p_game: game, p_solo: false })).table_id;
    await b('casino_sit', { p_game: game, p_solo: false, p_table });
    if (game === 'holdem') for (const go of [a, b]) await go('casino_holdem_buyin', { p_amount: 2000 });
  }
  // B has no browser: keep that seat awake, or the table stands it up mid-test
  setInterval(() => b(GAMES[game].state).catch(() => {}), 5000).unref();
  return { cfg, A, B, a, b, game };
}

/** Play the table along until it waits for A (a natural or a fold means another hand). */
export async function turnOfA(t) {
  for (const end = Date.now() + 90000; Date.now() < end; await wait(700)) {
    const v = await t.a(GAMES[t.game].state);
    if (t.game === 'holdem') {
      if (v.me?.can?.fold) return;
      if (v.to_act) await t.b('casino_holdem_act', { p_action: 'call', p_amount: null }).catch(() => t.b('casino_holdem_act', { p_action: 'check', p_amount: null }).catch(() => {}));
    } else {
      if (v.phase === 'playing' && v.can.hit) return;
      if (v.phase === 'betting') for (const go of [t.b, t.a]) await go('casino_bj_bet', { p_bet: 10 }).catch(() => {});
      else if (v.phase === 'playing') await t.b('casino_bj_act', { p_action: 'stand' }).catch(() => {});
    }
  }
  throw new Error('the turn never came to A');
}

/** The chat server, here: say() lands a message, `mode` / `delay` steer the sends. */
export function chatServer(seed = TALK) {
  const s = { rows: [], sent: [], mode: 'ok', delay: 0, pullDelay: 0, id: 0 };
  let at = Date.now() - seed.length * 40000;
  s.say = (who, body, when = Date.now()) => {
    const m = { id: ++s.id, name: who === 'me' ? 'Me' : who, body, at: new Date(when).toISOString(), me: who === 'me', picky: who === 'Picky' };
    s.rows.push(m);
    return m;
  };
  for (const [w, b] of seed) s.say(w, b, (at += 40000));
  return s;
}

/** Runs in the page before anything else: a visualViewport the test can shrink like the iPhone
 *  keyboard does. __kb(336) raises it, __kb(336, 120) with Safari's scroll-to-the-box slide, __kb(0) drops it. */
function fakeKeyboard() {
  const vv = new EventTarget();
  Object.assign(vv, { scale: 1, offsetTop: 0, offsetLeft: 0, kb: 0 });
  Object.defineProperties(vv, { height: { get: () => window.innerHeight - vv.kb }, width: { get: () => window.innerWidth } });
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  window.__kb = (px, slide = 0) => {
    vv.kb = px; vv.offsetTop = slide;
    let k = document.getElementById('fake-kb');
    if (!k) { k = document.createElement('div'); k.id = 'fake-kb'; document.body.append(k); }
    k.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99999;background:#2b2b2d;color:#9a9a9f;display:${px ? 'flex' : 'none'};align-items:center;justify-content:center;font:15px sans-serif`;
    k.textContent = 'iPhone keyboard';
    vv.dispatchEvent(new Event('resize')); vv.dispatchEvent(new Event('scroll'));
  };
}

const wait = ms => new Promise(r => setTimeout(r, ms));
export async function open(browser, { cfg, game }, user, chat, { width = 390, height = 844, phone = true, ...more } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, ...more });
  const page = await ctx.newPage();
  page._errors = [];
  page.on('pageerror', e => page._errors.push(String(e)));
  const json = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  await page.route('**/rest/v1/rpc/casino_chat', async r => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    if (chat.pullDelay) await wait(chat.pullDelay);
    const after = r.request().postDataJSON().p_after || 0;
    await json(r, chat.rows.filter(m => m.id > after).slice(-50)).catch(() => {});
  });
  await page.route('**/rest/v1/rpc/casino_chat_send', async r => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const mode = chat.mode, body = r.request().postDataJSON().p_body;
    chat.sent.push(body);
    if (chat.delay) await wait(chat.delay);
    if (mode === 'offline') return r.abort().catch(() => {});
    if (mode === 'slow down') return json(r, { code: 'P0001', message: 'casino: slow down' }, 400);
    await json(r, chat.say('me', body)).catch(() => {});
  });
  if (phone) await page.addInitScript(fakeKeyboard);
  await page.addInitScript(() => { for (const k of ['cz-cine-vegas', 'cz-cine-kick']) localStorage.setItem(k, '1'); });
  await signInFast(cfg, page, user);
  await page.goto(cfg.base + `casino.html#${GAMES[game].hash}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 60000 });
  for (let i = 0; i < 4; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await wait(250); }
  await page.getByTestId('chat-open').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(s => !!document.querySelector(s), GAMES[game].ready, { timeout: 15000 });
  // the daily chest: a modal on desktop, a line in the bar on a phone
  await wait(1200);
  const x = page.locator('[data-testid="casino-daily-later"], .czn-x').first();
  if (await x.isVisible().catch(() => false)) await x.click().catch(() => {});
  return { ctx, page };
}
