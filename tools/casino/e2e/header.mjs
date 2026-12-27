// tools/casino/e2e/header.mjs: nothing in the room bar or on the Club's bet items overlaps or is cut off
// (Charlie, 2026-12-26: "1 here" over the chest tag, the balance in Club terms on three lines under a notice).
// Every tab at 320, 375, 402 and 430, balances of 5 to 10 digits, with and without a notice, with chips riding;
// at a shared table, at the top of the page (the chandelier whole) and scrolled (the chat button on the bar);
// then the AMC shares chip: what it adds, and that the server takes the bet. LOCAL ONLY (it hands out 13 million).
//
//   node tools/casino/e2e/header.mjs local [--team-base 5700] [--shots DIR] [--tag after]     PW_BROWSER=webkit = the iPhone's engine
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, session, rpcAs, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
if ((argv[0] || 'local') !== 'local') throw new Error('header.mjs is local-only');
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 5700));
const SHOTS = arg('--shots'), TAG = arg('--tag', 'after');
const psql = q => execFileSync('psql', [process.env.CASINO_PG, '-v', 'ON_ERROR_STOP=1', '-Atqc', q], { encoding: 'utf8' }).trim();
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0, checked = 0;
const rec = (ok, what, d = '') => { checked++; if (!ok) bad++; if (!ok || d) log(ok ? 'PASS' : 'FAIL', what, d); };

const SIZES = [[320, 568], [375, 629], [402, 700], [430, 800]].filter(s => !arg('--only') || arg('--only').split(',').includes(String(s[0])));
const BALANCES = [54321, 354321, 8888888, 13560295, 15233327, 888888888, 8888888888];
const TABS = ['leaderboard', 'blackjack', 'slots', 'tables', 'poker', 'racing', 'sportsbook'];

// Runs in the page: put a state on the bar, then list what overlaps or is cut off.
function look({ n, riding, clubRoom }) {
  const hero = document.querySelector('.cz-hero'), $ = id => document.getElementById(id);
  $('cz-balance').textContent = n.toLocaleString('en-US'); $('cz-balance').classList.toggle('is-long', n >= 1e8);   // shell.js showBalance
  if (clubRoom) document.dispatchEvent(new CustomEvent('casino:balance', { detail: n }));
  // "1 here" (presence.js draws it; one player on this stack, so it's put up by hand), the chest tag, two lines from Picky
  hero.classList.add('has-here');
  hero.querySelector('.cz-here').innerHTML = '<span class="czh-dot" aria-hidden="true"></span><span data-testid="casino-here-count">2 here</span>';
  const flame = hero.querySelector('.czs-flame'); if (flame) flame.textContent = 'Day 12';
  $('cz-says').textContent = 'Pull up a chair. Everybody at this table is about to lose, so you will fit right in.';
  $('cz-riding').hidden = !riding; $('cz-riding').textContent = riding || '';
  const at = /^\+([\d,]+) riding at (.*)$/.exec(riding || '');
  if (at && window.__ridingHtml) $('cz-riding').innerHTML = window.__ridingHtml(Number(at[1].replaceAll(',', '')), at[2].split(', '));
  $('cz-riding').classList.toggle('is-short', !/ at /.test(riding || ''));
  // where the letters are: a line of Oswald is 1.48em tall, its capitals and digits .82em in the middle of it (the small lines have tails too: p, y, g)
  const box = el => {
    const g = document.createRange(), r = el.getBoundingClientRect(); g.selectNodeContents(el);
    const t = g.getBoundingClientRect(), cut = 0.33 * parseFloat(getComputedStyle(el).fontSize);
    if (!t.width || el.matches('.cz-says, .czn, .czs-flame')) return r;
    const wide = el.matches('.cz-title') || el.querySelector('span:not([class])');   // these end in "..." when they're long
    return { left: wide ? r.left : t.left, right: wide ? r.right : t.right, top: t.top + cut, bottom: t.bottom - (el.matches('#cz-club-terms, #cz-riding') ? cut / 4 : cut) };
  };
  const notice = [...hero.querySelectorAll('.czn')].find(x => x.offsetParent && x.getBoundingClientRect().height);
  const parts = ['.cz-picky', '.cz-title', '.cz-here', '.czs-flame', '#cz-balance', '#cz-club-terms', '#cz-riding', notice ? '.czn' : '.cz-says']
    .map(s => [s, hero.querySelector(s)]).filter(([, e]) => e && e.offsetParent && e.getBoundingClientRect().width > 1).map(([s, e]) => [s, box(e)]);
  const h = hero.getBoundingClientRect(), out = [];
  const chat = document.querySelector('.czc-peek:not([hidden])');   // 44px to tap, the circle is 10px in
  if (chat) { const r = chat.getBoundingClientRect(); parts.push(['chat button', { left: r.left + 10, right: r.right - 10, top: r.top + 10, bottom: r.bottom - 10 }]); }
  const lamp = document.querySelector('.tm-chandelier path:last-of-type');
  if (lamp && scrollY < 5 && lamp.getBoundingClientRect().bottom > h.top) out.push('chandelier cut off');
  for (const [s, r] of parts) if (r.left < h.left - 1 || r.right > h.right + 1 || r.top < h.top - 1 || r.bottom > h.bottom + 1) out.push(`${s} leaves the bar`);
  parts.forEach(([a, p], i) => parts.slice(i + 1).forEach(([b, q]) => {
    const x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    if (x > 1 && y > 1) out.push(`${a} over ${b} (${Math.round(x)}x${Math.round(y)})`);
  }));
  const t = $('cz-club-terms');
  if (t && t.scrollWidth > t.clientWidth + 1) out.push('Club terms cut off');
  const tabs = document.querySelector('.cz-tabs').getBoundingClientRect();
  if (tabs.top < h.bottom - 1) out.push('tabs over the bar');
  if (document.scrollingElement.scrollWidth > innerWidth + 1) out.push('page scrolls sideways');
  return out;
}
// The Club's bet items: name, value and picture apart, all inside the button.
const items = () => [...document.querySelectorAll('.cz-panel:not([hidden]) .cbet-item')].filter(b => b.offsetParent).flatMap(b => {
  const g = document.createRange(), R = b.getBoundingClientRect(), small = b.querySelector('small'), name = b.querySelector('span').firstChild;
  g.selectNodeContents(name); const n = g.getBoundingClientRect(); g.selectNodeContents(small); const v = g.getBoundingClientRect(), i = b.querySelector('i').getBoundingClientRect();
  const hit = (p, q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3;   // 3: the line box is taller than the letters
  const o = [];
  if (hit(n, v) || hit(n, i) || hit(v, i)) o.push(`${b.dataset.v}: overlap`);
  for (const r of [n, v, i]) if (r.left < R.left || r.right > R.right || r.top < R.top - 1 || r.bottom > R.bottom + 1) o.push(`${b.dataset.v}: outside`);
  return o;
});

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  const SA = await session(cfg, A);
  await rpcAs(cfg, SA, 'casino_enter');
  const open = async (u, w, h) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' });
    const page = await ctx.newPage();
    await ctx.route('**/fonts.gstatic.com/**', async r => { await wait(3000); await r.continue().catch(() => {}); });   // a slow phone: the words are measured before their font is in
    await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'casino.html#leaderboard');
    await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 });
    await wait(2500);
    await page.evaluate(async () => { window.__ridingHtml = (await import('./js/casino/ui.js')).ridingHtml; });
    await page.addStyleTag({ content: '.czl,.cv-modal,.tm-modal,.cz-modal,.cv-cine,.tm-pour,.cpl-arr{display:none!important}' });
    // a pop-up (the coronation, on a fresh stack) holds the page still while it's open, and a held page has no sticky bar
    const clean = () => page.evaluate(() => { document.body.style.overflow = ''; document.querySelectorAll('.cz-modal:not([hidden])').forEach(x => { x.hidden = true; }); document.querySelectorAll('.czn-x').forEach(x => x.click()); });
    await clean();
    return { ctx, page, clean };
  };
  psql(`update casino_extras_cfg set enabled = (part = 'club100')`);
  for (const room of (arg('--rooms') || 'main,tenm,club100').split(',')) {
    if (room === 'club100') { psql(`update casino_wallets set balance = 888888888 where user_id = '${A.id}'`); await rpcAs(cfg, SA, 'casino_room', { p_room: 'club100' }); }
    if (room === 'tenm') { psql(`update casino_wallets set balance = 13560295 where user_id = '${A.id}'`); await rpcAs(cfg, SA, 'casino_room', { p_room: 'tenm' }); }
    for (const [w, h] of SIZES) {
      const { ctx, page, clean } = await open(A, w, h);
      const seen = new Set();
      if (room === 'tenm') {
        const full = '1 superyacht + 1 AMC share + 1 supercar key and change', t = page.locator('#cz-club-terms');
        rec(await page.waitForFunction(x => document.getElementById('cz-club-terms')?.textContent === x, full, { timeout: 8000 }).then(() => true, () => false), `[${w}] the whole balance in Club terms on a slow load`, await t.textContent());
      }
      for (const tab of TABS) {
        await page.getByTestId(`casino-tab-${tab}`).evaluate(x => x.click());   // the old bar covered the tabs
        await wait(500);
        if (tab === 'blackjack') { await page.getByTestId('bj-solo').click({ timeout: 4000 }).catch(() => {}); await wait(1200); }
        for (const note of [false, true]) {
          await clean(); await wait(350);
          if (note) { await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ text: 'Empty. Picky is tapped out.', ms: 60000 }); }); await wait(350); }
          for (const n of BALANCES) for (const riding of ['', `+${(n * 2).toLocaleString('en-US')} riding`, `+${n.toLocaleString('en-US')} riding at blackjack, racing`]) {
            const out = await page.evaluate(look, { n, riding, clubRoom: room !== 'main' });
            await page.evaluate(() => dispatchEvent(new Event('resize')));
            rec(!out.length, `[${room} ${w}] ${tab} ${n}${riding && ' riding'}${note ? ' notice' : ''}`, out.join('; '));
            out.forEach(o => seen.add(o.replace(/ \(.*/, '')));
            if (SHOTS && tab === 'blackjack' && note && !riding && n === 13560295) await page.screenshot({ path: `${SHOTS}/${TAG}-${room}-${w}.png` });
          }
        }
        if (room !== 'main') { const o = await page.evaluate(items); rec(!o.length, `[${w}] ${tab}: bet items`, o.join('; ')); }
        if (room === 'tenm' && tab === 'blackjack' && await page.getByTestId('bj-deal').isVisible()) {
          const r = await page.getByTestId('bj-deal').boundingBox();
          log(`[${w}x${h}] Deal ends at ${Math.round(r.y + r.height)}`);
        }
      }
      // a shared table: the chat button moves to the bar once its own is under the tabs
      await page.getByTestId('casino-tab-blackjack').evaluate(x => x.click()); await wait(400);
      await page.getByTestId('bj-leave').evaluate(x => x.click()); await page.getByTestId('bj-join').waitFor({ timeout: 20000 }); await wait(1500);   // the leave has to land before the next seat
      // a click can land while the last one is still going out: again until the table is up
      for (let i = 0; i < 6 && !(await page.getByTestId('chat-open').isVisible()); i++) { await page.getByTestId('bj-join').evaluate(x => x.click()); await page.getByTestId('chat-open').waitFor({ timeout: 8000 }).catch(() => {}); }
      for (const where of ['top', 'scrolled']) for (const note of [false, true]) {
        await clean();
        const go = async () => { await clean(); await page.evaluate(top => { document.activeElement?.blur(); scrollTo(0, 0); if (!top) scrollBy(0, document.querySelector('.cbj-top').getBoundingClientRect().bottom - document.querySelector('.cz-tabs').offsetHeight - document.querySelector('.cz-hero').offsetHeight + 8); }, where === 'top'); };
        const peek = () => page.getByTestId('chat-peek').waitFor({ timeout: 3000 }).then(() => true, () => false);
        await go(); await wait(500);
        // the page puts the game back in view when a table opens: scroll again if that came after
        if (where === 'scrolled') { let up = await peek(); for (let i = 0; i < 3 && !up; i++) { await go(); up = await peek(); } rec(up, `[${room} ${w}] the chat button is on the bar`); }
        if (note) { await page.evaluate(async () => { const { notify } = await import('./js/casino/notice.js'); notify({ text: 'Empty. Picky is tapped out.', ms: 60000 }); }); await wait(350); }
        for (const n of BALANCES) for (const riding of ['', `+${n.toLocaleString('en-US')} riding at blackjack`]) {
          const out = await page.evaluate(look, { n, riding, clubRoom: room !== 'main' });
          rec(!out.length, `[${room} ${w}] shared table ${where} ${n}${riding && ' riding'}${note ? ' notice' : ''}`, out.join('; '));
          out.forEach(o => seen.add(o.replace(/ \(.*/, '')));
          if (SHOTS && !riding && n === 15233327 && !note) await page.screenshot({ path: `${SHOTS}/${TAG}-${room}-${w}-${where}.png` });
        }
      }
      log(`[${room} ${w}] ${seen.size ? 'problems: ' + [...seen].join(', ') : 'clean'}`);
      if (room === 'tenm' && w === 402 && await page.locator('.cbet-item[data-v="2500000"]').count()) {
        await page.reload(); await wait(3500); await page.addStyleTag({ content: '.czl,.cv-modal,.tm-modal,.cz-modal,.cv-cine,.tm-pour{display:none!important}' }); await clean();
        await page.getByTestId('casino-tab-blackjack').click(); await page.getByTestId('bj-solo').click({ timeout: 4000 }).catch(() => {}); await wait(1200);
        const bet = page.locator('.cbj-bet'), amount = page.getByTestId('bj-bet-amount');
        await bet.locator('[data-act="clear"]').click();
        await bet.locator('[data-v="2500000"]').click(); rec(await amount.inputValue() === '2500000', 'one tap on AMC shares', await amount.inputValue());
        await bet.locator('[data-v="2500000"]').click(); rec(await amount.inputValue() === '5000000', 'two taps', await amount.inputValue());
        await bet.locator('[data-act="clear"]').click(); await bet.locator('[data-v="2500000"]').click();
        await page.getByTestId('bj-deal').click(); await wait(2500);
        const took = psql(`select min(delta) from casino_ledger where user_id = '${A.id}' and delta < 0`);
        rec(took === '-2500000', 'the server took the bet', took);
        psql(`delete from casino_seats where user_id = '${A.id}'`);   // up from the table, mid-hand: the next room won't have it otherwise
      }
      await ctx.close();
    }
  }
} catch (e) { bad++; log('FAIL', String(e?.stack || e)); }
finally { await browser.close(); log(await cleanup(cfg).catch(e => String(e))); }
log(`${checked} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
