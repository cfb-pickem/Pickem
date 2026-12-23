// tools/casino/e2e/chat-kit.mjs: a real local blackjack table for the chat tests, with
// the two chat RPCs answered here (made-up members and lines), so a test can hold a send,
// fail it, or land a message at an exact moment. Nothing leaves this Mac.
import { webkit } from 'playwright';
import { config, makeUser, cleanup, session, rpcAs, signInFast, log } from './lib.mjs';

export { cleanup, log };
export const launch = () => webkit.launch({ headless: true });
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

export async function table(teamBase = 5200) {
  const cfg = config('local', process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : undefined);
  cfg.teamBase = teamBase;
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2);
  const sa = await session(cfg, A), sb = await session(cfg, B);
  for (const s of [sa, sb]) await rpcAs(cfg, s, 'casino_enter');
  await rpcAs(cfg, sa, 'casino_sit', { p_game: 'blackjack', p_solo: true });
  await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' });
  const row = (await rpcAs(cfg, sb, 'casino_here', { p_game: 'lobby' })).playing.find(p => p.name === A.name);
  await rpcAs(cfg, sb, 'casino_join_request', { p_presence: row.id });
  const inc = (await rpcAs(cfg, sa, 'casino_here', { p_game: 'blackjack' })).incoming;
  await rpcAs(cfg, sa, 'casino_join_answer', { p_id: inc[0].id, p_accept: true });
  // B has no browser: keep that seat awake, or the table stands it up mid-test
  setInterval(() => rpcAs(cfg, sb, 'casino_bj_state').catch(() => {}), 5000).unref();
  return { cfg, A, B };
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
export async function open(browser, { cfg }, user, chat, { width = 390, height = 844, phone = true, ...more } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 3 : 1, isMobile: phone, hasTouch: phone, ...more });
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
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  for (let i = 0; i < 4; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await wait(250); }
  await page.getByTestId('chat-open').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => !!document.querySelector('[data-testid="bj-seat"]'), null, { timeout: 15000 });
  // the daily chest: a modal on desktop, a line in the bar on a phone
  await wait(1200);
  const x = page.locator('[data-testid="casino-daily-later"], .czn-x').first();
  if (await x.isVisible().catch(() => false)) await x.click().catch(() => {});
  return { ctx, page };
}
