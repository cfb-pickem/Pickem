// tools/casino/e2e/chat-phone.mjs: the table chat as a phone messaging app (WebKit, touch).
//
//   node tools/casino/e2e/chat-phone.mjs --base http://127.0.0.1:8790/ [--shots DIR] [--engine chromium] [--part phone|safari|small|turns]
//
// LOCAL ONLY: a real shared blackjack table on the local stack, the chat itself answered by
// chat-kit.mjs, so no line reaches anybody. At 390x844, 390x664 (Safari's bars showing) and 375x667: opens at the newest line,
// grouping, wrapping, tap sizes, the box on the keyboard's edge (a stand-in visualViewport),
// send / slow send / failed send / retry, 120 messages, reading back while lines land, the page
// behind, closing, reduced motion. Then the drawer on a desktop, and at a blackjack and a
// hold'em table: your turn comes up while you type, and one tap puts you at the buttons.
import { table, turnOfA, chatServer, open, launch, cleanup, log, NAMES } from './chat-kit.mjs';

const argv = process.argv.slice(2);
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const results = [];
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const wait = ms => new Promise(r => setTimeout(r, ms));

const PART = argv.includes('--part') ? argv[argv.indexOf('--part') + 1] : '';
const doing = p => !PART || PART === p;

const t0 = await table();
const browser = await launch(argv.includes('--engine') ? argv[argv.indexOf('--engine') + 1] : 'webkit');
async function run(tag, opts, body, t = t0) {
  const chat = opts.chat || chatServer();
  const { ctx, page } = await open(browser, t, t.A, chat, opts);
  const at = id => page.getByTestId(id);
  // the sheet has finished sliding up (a busy Mac drops frames)
  const landed = async () => { await wait(100); await at('chat-panel').evaluate(p => Promise.all(p.getAnimations().map(a => a.finished.catch(() => {})))); await wait(50); };
  const h = {
    landed, page, chat, at,
    async step(what, fn) {
      try { await fn(); results.push(true); log('PASS', `[${tag}]`, what); }
      catch (e) { results.push(false); log('FAIL', `[${tag}]`, what, '|', String(e?.message || e)); await h.shot(`FAIL-${results.length}`); }
    },
    shot: name => (SHOTS ? page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` }) : null),
    // where everything is, in one go
    see: () => page.evaluate(() => {
      const q = s => document.querySelector(s), r = s => { const b = q(s)?.getBoundingClientRect(); return b && { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
      const l = q('.czc-log');
      return { panel: r('.czc-panel'), log: r('.czc-log'), form: r('.czc-form'), input: r('.czc-form textarea'), send: r('.czc-send'), quick: r('.czc-quick'), x: r('.czc-x'), more: r('.czc-new'),
        fromEnd: l.scrollHeight - l.scrollTop - l.clientHeight, side: l.scrollWidth - l.clientWidth, top: l.scrollTop,
        page: document.scrollingElement.scrollWidth - innerWidth, y: scrollY, vw: innerWidth, vh: innerHeight, focus: document.activeElement === q('.czc-form textarea') };
    }),
    async openChat() { await at('chat-open').click(); await at('chat-panel').waitFor({ state: 'visible' }); await landed(); },
    msg: text => page.locator('.czc-row', { hasText: text }).last(),
  };
  await body(h);
  await h.step('no page errors', async () => must(!page._errors.length, page._errors.join(' | ')));
  await ctx.close();
}

async function phone(h, kb) {
  const { page, chat, at, step, shot, see } = h;
  const p = (s, o) => page.locator(s, o);
  await step('unread count on the button, then opens at the newest line', async () => {
    chat.say(NAMES[1], 'You coming back or what');
    await page.waitForFunction(() => document.querySelector('[data-testid="chat-unread"]').textContent === '1', null, { timeout: 7000 });
    must(/1 unread/.test(await at('chat-open').getAttribute('aria-label')), 'the count is read out');
    const b = await at('chat-open').boundingBox();
    must(b.width >= 44 && b.height >= 44, `button ${b.width}x${b.height}`);
    await h.openChat();
    const s = await see();
    must(s.fromEnd < 2, `opened ${s.fromEnd}px from the end`);
    must(s.panel.l === 0 && s.panel.r === s.vw && Math.abs(s.panel.b - s.vh) < 1, `sheet ${JSON.stringify(s.panel)}`);
    must(s.page <= 0 && s.side <= 0, `sideways: page ${s.page} log ${s.side}`);
    await shot('1-open');
  });
  await step('scrolled down to bet: the button is on the room bar with the unread count, over no control', async () => {
    await at('chat-close').tap();
    await page.evaluate(() => { const b = document.querySelector('.cbj-top').getBoundingClientRect(); scrollBy(0, b.bottom - document.querySelector('.cz-tabs').getBoundingClientRect().bottom); });
    await at('chat-peek').waitFor({ state: 'visible', timeout: 3000 });
    must(await p('.czc-peek .czc-badge').isHidden(), 'nothing unread, no count');
    chat.say(NAMES[0], 'Look down here');
    await p('.czc-peek .czc-badge').waitFor({ state: 'visible', timeout: 9000 });
    const tap = await at('chat-peek').boundingBox();
    must(tap.width >= 44 && tap.height >= 44, `button ${tap.width}x${tap.height}`);
    const on = await page.evaluate(() => { const k = document.querySelector('.czc-peek').getBoundingClientRect();
      return [...document.querySelectorAll('#cz-casino button, #cz-casino input')].filter(e => e.offsetParent && e.className !== 'czc-btn').map(e => [e.dataset.testid || e.className, e.getBoundingClientRect()])
        .filter(([, r]) => r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top).map(([n]) => n); });
    must(!on.length, `over ${on}`);
    const say = await at('chat-bubble').last().boundingBox();
    must(say.width > 60 && say.height < 80, `bubble ${say.width}x${say.height}`);
    await shot('1b-peek');
    await at('chat-peek').tap();
    await at('chat-panel').waitFor({ state: 'visible' });
    must(await at('chat-peek').isHidden(), 'gone while open');
    await h.landed();
  });
  await step('names once per run, a face at its end, nothing past the edges', async () => {
    const g = await page.evaluate(() => [...document.querySelectorAll('.czc-row')].map(r => { const b = r.querySelector('.czc-text').getBoundingClientRect(); return [r.dataset.name, !!r.querySelector('.czc-name'), !!r.querySelector('.lv-face')?.offsetWidth, b.left, b.right]; }));
    g.forEach(([n, name, face, l, r], i) => {
      if (n !== 'You') must(name === (g[i - 1]?.[0] !== n) && face === (g[i + 1]?.[0] !== n), `row ${i} ${n} name=${name} face=${face}`);
      must(l >= 0 && r <= innerW, `row ${i} ${l}-${r}`);
    });
  });
  await step('every control is 44px or more, the box is 16px', async () => {
    const small = await page.evaluate(() => [...document.querySelectorAll('.czc-panel button, .czc-panel textarea')].filter(e => e.offsetWidth).map(e => [e.className, e.offsetWidth, e.offsetHeight]).filter(([, w, h]) => w < 44 || h < 44));
    must(!small.length, JSON.stringify(small));
    must(await at('chat-input').evaluate(e => parseFloat(getComputedStyle(e).fontSize)) >= 16, 'font under 16px');
  });
  await step('keyboard up: the box sits on its edge, still at the newest line', async () => {
    await at('chat-input').tap();
    await page.evaluate(k => window.__kb(k), kb);
    await wait(150);
    const s = await see();
    must(Math.abs(s.form.b - (s.vh - kb)) <= 1, `box ends at ${s.form.b}, keyboard starts at ${s.vh - kb}`);
    must(s.panel.t >= 0 && s.log.h > 120, `sheet top ${s.panel.t}, messages ${s.log.h}px`);
    must(s.fromEnd < 2, `${s.fromEnd}px from the end`);
    await shot('2-keyboard');
    // Safari slides the visible part down the page to show the box: the sheet goes with it
    await page.evaluate(k => window.__kb(k, 90), kb);
    const s2 = await see();
    must(Math.abs(s2.panel.t - 96) <= 1 && Math.abs(s2.form.b - (s2.vh - kb + 90)) <= 1, `slid: ${s2.panel.t} to ${s2.form.b}`);
    await page.evaluate(k => window.__kb(k), kb);
  });
  await step('a long line grows the box; sending shows at once and keeps the keyboard', async () => {
    chat.delay = 4000;
    const long = 'Honestly the dealer has pulled a five card twenty one three times tonight and Supercalifragilisticexpialidocious_no_spaces_here_at_all_ok';
    await at('chat-input').pressSequentially(long.slice(0, 140));
    const tall = (await see()).input.h;
    const text = await at('chat-input').evaluate(e => { const c = e.cloneNode(); c.value = e.value; c.style.cssText = `position:absolute;visibility:hidden;overflow:hidden;height:0;width:${e.offsetWidth}px;flex:none`; e.after(c); const h = c.scrollHeight; c.remove(); return h; });
    must(tall > 60 && tall - text < 6, `box ${tall}px for ${text}px of text`);
    await shot('3-typing-long');
    // timed in the page: a busy Mac slows the test's own clock, not the player's
    await page.evaluate(() => {
      let t0; window.__echo = null;
      document.querySelector('.czc-form').addEventListener('submit', () => { t0 = performance.now(); }, { capture: true, once: true });
      new MutationObserver((_, o) => { window.__echo = performance.now() - t0; o.disconnect(); }).observe(document.querySelector('.czc-log'), { childList: true });
    });
    await at('chat-send').tap();
    await h.msg('Honestly').waitFor({ state: 'visible', timeout: 5000 });
    const ms = await page.evaluate(() => window.__echo);
    must(ms !== null && ms < 200, `took ${ms} ms`);
    must(await p('.czc-row.is-sending').count() === 1, 'marked as sending');
    const s = await see();
    must(s.focus && s.fromEnd < 2 && s.input.h < 50 && s.side <= 0, JSON.stringify({ focus: s.focus, end: s.fromEnd, box: s.input.h, side: s.side }));
    must(await at('chat-input').inputValue() === '', 'box emptied');
    await page.waitForFunction(() => !document.querySelector('.is-sending'), null, { timeout: 12000 });
    must(await p('.czc-row', { hasText: 'Honestly' }).count() === 1, 'shown once');
    chat.delay = 0;
  });
  await step('two quick lines both go, 2 seconds apart, in order', async () => {
    const n = chat.sent.length;
    for (const x of ['quick one', 'quick two']) { await at('chat-input').fill(x); await at('chat-input').press('Enter'); }
    must(await p('.czc-row', { hasText: 'quick' }).count() === 2, 'both show at once');
    await page.waitForFunction(() => !document.querySelector('.is-sending'), null, { timeout: 8000 });
    must(chat.sent.slice(n).join() === 'quick one,quick two', chat.sent.slice(n).join());
    must(await p('.czc-row', { hasText: 'quick' }).count() === 2, 'no doubles');
  });
  await step('a failed send says so and retries', async () => {
    chat.mode = 'offline';
    await at('chat-input').fill('anybody there');
    await at('chat-send').tap();
    await at('chat-retry').waitFor({ timeout: 6000 });
    must(/Not sent/.test(await at('chat-retry').textContent()), 'says not sent');
    must((await see()).fromEnd < 2, 'the retry button is in sight');
    await shot('4-failed');
    chat.mode = 'slow down';
    await at('chat-retry').tap();
    await page.waitForFunction(() => /slow down/i.test(document.querySelector('[data-testid="chat-retry"]')?.textContent || ''), null, { timeout: 6000 });
    chat.mode = 'ok';
    await at('chat-retry').tap();
    await at('chat-retry').waitFor({ state: 'detached', timeout: 6000 });
    await page.waitForFunction(() => !document.querySelector('.is-sending'), null, { timeout: 6000 });
    must(await h.msg('anybody there').count() === 1 && (await see()).focus, 'sent once, keyboard still up');
  });
  await step('120 messages; reading back stays put while lines land', async () => {
    for (let i = 1; i <= 120; i++) { chat.say(NAMES[i % 5 ? 0 : 1], `Line ${i} of a very long night`); if (i % 40 === 0) await h.msg(`Line ${i} of`).waitFor({ state: 'attached', timeout: 15000 }); }
    await h.msg('Line 120').waitFor({ timeout: 6000 });
    must(await p('.czc-row').count() > 120, `rows ${await p('.czc-row').count()}`);
    must((await see()).fromEnd < 2, 'followed along at the bottom');
    await p('.czc-log').evaluate(l => { l.scrollTop = l.scrollHeight / 2; });
    await wait(100);
    const before = await see();
    chat.say(NAMES[2], 'Fresh one'); chat.say(NAMES[2], 'And another');
    await at('chat-new').waitFor({ state: 'visible', timeout: 6000 });
    const after = await see();
    must(Math.abs(after.top - before.top) < 1, `moved ${after.top - before.top}px`);
    must(/2 new messages/.test(await at('chat-new').textContent()), await at('chat-new').textContent());
    await shot('5-scrolled-up');
    await at('chat-new').tap();
    await page.waitForFunction(() => { const l = document.querySelector('.czc-log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 2; }, null, { timeout: 4000 });
    await at('chat-new').waitFor({ state: 'hidden', timeout: 2000 });
  });
  await step('past 200 the oldest go, and reading back still stays put', async () => {
    await p('.czc-log').evaluate(l => { l.scrollTop = l.scrollHeight - 1500; });
    const top = () => page.evaluate(() => { const l = document.querySelector('.czc-log'); const r = [...l.children].find(e => e.offsetTop + e.offsetHeight > l.scrollTop); return [r.textContent, Math.round(r.offsetTop - l.scrollTop)].join(); });
    await wait(100);
    const before = await top();
    for (let i = 0; i < 90; i++) { chat.say(NAMES[0], `Filler ${i}`); if (i % 45 === 44) await h.msg(`Filler ${i}`).waitFor({ state: 'attached', timeout: 15000 }); }
    must(await p('.czc-row').count() === 200, `rows ${await p('.czc-row').count()}`);
    must(await top() === before, `${before} -> ${await top()}`);
  });
  await step('keyboard down, the page behind held still, tap above closes', async () => {
    await at('chat-input').evaluate(e => e.blur());
    await page.evaluate(() => window.__kb(0));
    const s = await see();
    must(Math.abs(s.form.b - s.vh) <= 1 && s.vh - s.input.b >= 18, `box ends ${s.input.b} of ${s.vh}`);
    const locked = await page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
    must(locked === 'hidden', `page overflow ${locked}`);
    const kept = await page.evaluate(() => { const go = el => { const e = new Event('touchmove', { bubbles: true, cancelable: true }); e.touches = [{}]; el.dispatchEvent(e); return e.defaultPrevented; };
      return [go(document.querySelector('.czc-scrim')), go(document.querySelector('.czc-head')), go(document.querySelector('.czc-row'))]; });
    must(kept.join() === 'true,true,false', `touch drag held: ${kept}`);
    await at('chat-scrim').tap({ position: { x: 40, y: 20 } });
    await at('chat-panel').waitFor({ state: 'hidden', timeout: 2000 });
    const e = await see();
    must(e.y === s.y && await page.evaluate(() => getComputedStyle(document.documentElement).overflowY) !== 'hidden', 'page back as it was');
    must(await page.locator('[data-tab="blackjack"]').getAttribute('aria-selected') === 'true', 'the tap did not reach the page');
  });
  await step('swipe down on the header closes; a quick line closes and sends', async () => {
    await h.openChat();
    const b = await p('.czc-head').boundingBox();
    await page.mouse.move(60, b.y + 20); await page.mouse.down(); await page.mouse.move(60, b.y + 60, { steps: 3 }); await page.mouse.move(60, b.y + 180, { steps: 4 }); await page.mouse.up();
    await at('chat-panel').waitFor({ state: 'hidden', timeout: 2000 });
    await h.openChat();
    await at('chat-quick').first().tap();
    await at('chat-panel').waitFor({ state: 'hidden', timeout: 2000 });
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="chat-bubble"]')].some(b => b.textContent === 'Nice hand'), null, { timeout: 5000 });
  });
  await step('a send that fails after closing flags the button', async () => {
    chat.mode = 'offline';
    await h.openChat(); await at('chat-quick').nth(1).tap();
    await page.waitForFunction(() => document.querySelector('[data-testid="chat-unread"]').textContent === '!', null, { timeout: 6000 });
    must(/not sent/.test(await at('chat-open').getAttribute('aria-label')), 'read out');
    chat.mode = 'ok';
    await h.openChat(); await at('chat-retry').tap(); await at('chat-close').tap();
    await page.waitForFunction(() => document.querySelector('[data-testid="chat-unread"]').hidden, null, { timeout: 6000 });
  });
  await step('the game still plays: bet with the chat on the table', async () => {
    await at('chat-panel').waitFor({ state: 'hidden' });
    await at('bj-deal').tap({ trial: true, timeout: 5000 });       // nothing of ours covers it
  });
}

async function yourTurn({ page, at, step, shot, see }, t, button) {
  await step('your turn while typing: a bar over the keyboard, one tap and the buttons are there', async () => {
    await at('chat-open').click();
    await at('chat-input').tap();
    await page.evaluate(() => window.__kb(336));
    await at('chat-input').pressSequentially('hold on I am');
    if (t.game === 'blackjack') must(await at('chat-turn').isHidden(), 'no bar before my turn');
    await turnOfA(t);
    await at('chat-turn').waitFor({ state: 'visible', timeout: 15000 });
    const s = await see(), b = await at('chat-turn').boundingBox();
    must(/your (turn|move)/i.test(await at('chat-turn').textContent()), await at('chat-turn').textContent());
    must(b.height >= 44 && b.y + b.height <= s.form.t + 1 && b.y > 0, `bar ${JSON.stringify(b)}`);
    must(s.focus && s.fromEnd < 2, 'the keyboard stays up, the newest line in sight');
    await shot('1');
    await page.evaluate(() => { document.activeElement.addEventListener('blur', () => window.__kb(0), { once: true }); });
    await at('chat-turn').tap();
    await at('chat-panel').waitFor({ state: 'hidden', timeout: 2000 });
    await at(button).tap({ trial: true, timeout: 5000 });
    await shot('2-back');
    await at('chat-open').click();
    must(await at('chat-input').inputValue() === 'hold on I am', 'the half-typed line is kept');
  });
}

let innerW = 0;
try {
  for (const [width, height, kb] of [[390, 844, 336], [390, 664, 290], [375, 667, 260]]) {
    if (!doing(height === 844 ? 'phone' : height === 664 ? 'safari' : 'small')) continue;
    innerW = width;
    await run(`${width}x${height}`, { width, height }, h => phone(h, kb));
  }
  if (doing('turns')) {
    const slow = chatServer([]);
    slow.pullDelay = 6000;
    innerW = 390;
    await run('empty', { chat: slow, reducedMotion: 'reduce' }, async h => {
      await h.step('loading, then empty; no motion when it is turned off', async () => {
        await h.page.reload();
        await h.at('chat-open').waitFor({ timeout: 15000 });
        await h.at('chat-open').click({ timeout: 5000 });
        must(/Opening/.test(await h.at('chat-note').textContent()), 'says it is opening');
        must(await h.page.evaluate(() => getComputedStyle(document.querySelector('.czc-panel')).animationName) === 'none', 'slides in');
        await h.page.waitForFunction(() => /Be the first/.test(document.querySelector('[data-testid="chat-note"]')?.textContent || ''), null, { timeout: 20000 });
        await h.shot('1');
      });
    });
    innerW = 1280;
    await run('desktop', { width: 1280, height: 800, phone: false }, async h => {
      await h.step('a drawer at the top right, no backdrop, Enter sends, a click on the page closes it', async () => {
        await h.openChat();
        const s = await h.see();
        must(s.panel.w <= 360 && s.panel.r <= 1280 && s.panel.t < 20 && s.fromEnd < 2 && s.side <= 0, JSON.stringify(s.panel));
        must(await h.at('chat-scrim').isHidden(), 'backdrop on desktop');
        await h.shot('1');
        await h.at('chat-input').fill('typed on a laptop'); await h.at('chat-input').press('Enter');
        await h.msg('typed on a laptop').waitFor({ timeout: 1000 });
        await h.page.waitForFunction(() => !document.querySelector('.is-sending'), null, { timeout: 5000 });
        await h.page.keyboard.press('Escape');
        must(await h.at('chat-panel').isHidden(), 'Esc closes');
        await h.openChat(); await h.page.mouse.click(300, 700);
        must(await h.at('chat-panel').isHidden(), 'a click outside closes');
      });
    });
    innerW = 390;
    for (const [game, base, button] of [['blackjack', 0, 'bj-hit'], ['holdem', 5300, 'holdem-fold']]) {
      const at = base ? await table(base, game, 3) : t0;
      await run(`${game} turn`, { width: 390, height: 844 }, h => yourTurn(h, at, button), at);
    }
  }
} finally {
  await browser.close();
  log('cleanup', await cleanup(t0.cfg));
}
log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
