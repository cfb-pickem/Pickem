// tools/casino/e2e/adv-ux.mjs: slots, lever, shell and mobile regressions from the
// adversarial UX pass (2026-12-10). Local stack only (drains wallets through psql).
//
//   node tools/casino/e2e/adv-ux.mjs [--team-base 2300] [--only slots,lever,net,broke,layout,auth,resume]
//
// Every user it makes is removed at the end, pass or fail.
import { execFileSync } from 'node:child_process';
import { devices } from 'playwright';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log, PHRASE, isWelcome } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const only = arg('--only', 'slots,lever,clamp,net,broke,layout,auth,resume').split(',');
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 2300));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-Atc', sql], { encoding: 'utf8' }).trim();
const serverBal = u => Number(psql(`select balance from casino_wallets where user_id='${u.id}'`));
const drainTo = (u, left = 0) => psql(`select casino_apply('${u.id}','test',${left}-(select balance from casino_wallets where user_id='${u.id}'))`);

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = (p, id) => p.getByTestId(id);
const shown = async p => Number((await tid(p, 'casino-balance').textContent()).replace(/[^0-9]/g, ''));
const slotsIdle = p => p.waitForFunction(() => document.querySelector('.csl')?.dataset.state === 'idle', null, { timeout: 20000 });
let n = 0;

async function open(browser, vp, hash = 'slots', user) {
  const u = user || await makeUser(cfg, ++n);
  const { ctx, page } = await newContext(browser, vp);
  const s = await signInFast(cfg, page, u);
  await page.goto(cfg.base + 'casino.html#' + hash);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
  if (await tid(page, 'casino-welcome').isVisible()) await tid(page, 'casino-welcome-ok').click();
  return { u, s, ctx, page };
}
async function setBet(page, prefix, v) {
  await tid(page, `${prefix}-amount`).fill(String(v));
  await tid(page, `${prefix}-amount`).dispatchEvent('change');
}

// ------------------------------------------------------------------ slots
async function slots(browser) {
  for (const vp of ['desktop', 'iphone']) {
    await step(`[${vp}] slots: reels, result text and header match the server on every spin; rapid taps spin once`, async () => {
      const { ctx, page } = await open(browser, vp);
      const spins = [];
      let sent = 0;
      page.on('request', r => { if (/\/casino_slots?_spin$/.test(r.url())) sent++; });
      page.on('response', async r => { if (/\/casino_slots?_spin$/.test(r.url())) spins.push(await r.json().catch(() => null)); });
      await setBet(page, 'slots-bet', 10);
      await page.evaluate(() => { const b = document.querySelector('[data-testid="slots-spin"]'); for (let i = 0; i < 12; i++) b.click(); });
      await slotsIdle(page);
      must(sent === 1, `rapid taps sent ${sent} spins`);
      for (let i = 0; i < 12; i++) {
        const k = spins.length;
        await tid(page, 'slots-spin').click();
        await page.waitForFunction(k => document.querySelector('.csl').dataset.state === 'spinning' || true, k);
        await slotsIdle(page);
        const res = spins[k];
        const vis = await page.evaluate(() => [...document.querySelectorAll('.csl-reel')].map(reel => {
          const rb = reel.getBoundingClientRect();
          return [...reel.querySelectorAll('.csl-sym')].filter(e => { const b = e.getBoundingClientRect(); return b.bottom > rb.top + 1 && b.top < rb.bottom - 1; }).map(e => e.dataset.sym);
        }));
        must(JSON.stringify(vis) === JSON.stringify(res.grid), `reels show ${JSON.stringify(vis)}, server ${JSON.stringify(res.grid)}`);
        const txt = (await tid(page, 'slots-result').textContent()).trim().toLowerCase();
        const want = (res.win ? `${res.win.name}! +${res.payout.toLocaleString('en-US')}` : 'No win').toLowerCase();
        must(txt === want, `result "${txt}" vs "${want}"`);
        must(await shown(page) === res.balance, `header ${await shown(page)} vs spin balance ${res.balance}`);
      }
      await page.waitForTimeout(3000);
      const running = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length);
      must(running === 0, `${running} animations still running 3s after the last spin`);
      must(page._errors.length === 0, 'console errors: ' + page._errors.join(' | '));
      await ctx.close();
    });
  }
}

// ------------------------------------------------------------------ lever
async function lever(browser) {
  for (const vp of ['desktop', 'iphone']) {
    await step(`[${vp}] lever: full pull spins once, short pull springs back free, no page scroll, balance = status = ledger`, async () => {
      const { u, s, ctx, page } = await open(browser, vp);
      const cdp = vp === 'iphone' ? await ctx.newCDPSession(page) : null;
      let sent = 0;
      page.on('request', r => { if (/\/casino_slots?_spin$/.test(r.url())) sent++; });
      await setBet(page, 'slots-bet', 25);
      await tid(page, 'slots-lever').scrollIntoViewIfNeeded();
      await page.waitForTimeout(1200); // base.css scrolls smoothly; let it settle before measuring
      must(await page.evaluate(() => getComputedStyle(document.querySelector('.csl-lever')).touchAction) === 'none', 'lever touch-action is not none');
      const drag = async dy => {
        const b = await page.locator('.csl-lv-knob').boundingBox();
        const x = b.x + b.width / 2, y = b.y + b.height / 2;
        if (!cdp) {
          await page.mouse.move(x, y); await page.mouse.down();
          for (let i = 1; i <= 8; i++) await page.mouse.move(x, y + dy * i / 8);
          await page.mouse.up();
        } else {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 8 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
      };
      const y0 = await page.evaluate(() => scrollY);
      const k0 = (await page.locator('.csl-lv-knob').boundingBox()).y;
      await drag(35);
      await page.waitForTimeout(900);
      must(sent === 0, 'a short pull spun');
      { const k1 = (await page.locator('.csl-lv-knob').boundingBox()).y; must(Math.abs(k1 - k0) <= 1, `knob did not spring back: ${k0} -> ${k1}, scroll ${y0} -> ${await page.evaluate(() => scrollY)}`); }
      for (let i = 0; i < 3; i++) {
        const before = sent;
        await drag(130);
        await page.waitForTimeout(200);
        await drag(130); // while the reels run: ignored
        await slotsIdle(page);
        must(sent - before === 1, `full pull sent ${sent - before} spins`);
      }
      must(await page.evaluate(() => scrollY) === y0, 'pulling the lever scrolled the page');
      await page.waitForTimeout(800);
      const st = await rpcAs(cfg, s, 'casino_status');
      const led = Number(psql(`select sum(delta) from casino_ledger where user_id='${u.id}'`));
      must(await shown(page) === Number(st.balance) && led === Number(st.balance), `header ${await shown(page)} status ${st.balance} ledger ${led}`);
      drainTo(u, 0);
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await tid(page, 'casino-broke').waitFor({ state: 'visible', timeout: 5000 });
      const off = await page.evaluate(() => [document.querySelector('.csl-lever').classList.contains('is-off'), document.querySelector('[data-testid="slots-spin"]').disabled]);
      must(off[0] && off[1], 'lever / spin still live at $0');
      await ctx.close();
    });
  }
}

// ------------------------------------------------------------------ clamp
async function clamp(browser) {
  for (const vp of ['desktop', 'iphone']) {
    await step(`[${vp}] typed bet over the balance: cut to the max on screen with a toast, the blurring tap does not bet`, async () => {
      const { u, ctx, page } = await open(browser, vp);
      let sent = 0; page.on('request', r => { if (/\/casino_slots?_spin$/.test(r.url())) sent++; });
      const bal0 = serverBal(u);
      await tid(page, 'slots-bet-amount').fill('99999999');
      if (vp === 'iphone') await tid(page, 'slots-spin').tap(); else await tid(page, 'slots-spin').click();
      await page.waitForTimeout(700);
      must(sent === 0, 'the tap that blurred an over-max bet spun');
      must(await tid(page, 'slots-bet-amount').inputValue() === String(bal0), 'bet box not cut to the balance');
      const t = await page.locator('.cz-toast').textContent();
      must(t.includes(`Max you can bet is ${bal0.toLocaleString('en-US')}`), 'toast: ' + t);
      must(serverBal(u) === bal0, 'money moved');
      await page.waitForTimeout(1600);
      await setBet(page, 'slots-bet', 20);
      await tid(page, 'slots-spin').click(); await slotsIdle(page);
      must(sent === 1, 'a normal bet after the clamp did not spin');
      await ctx.close();
    });
  }
}

// ------------------------------------------------------------------ network
async function net(browser) {
  await step('[iphone] network: aborted spin = plain error text, lost response = header resyncs, offline then recovery', async () => {
    const { u, ctx, page } = await open(browser, 'iphone');
    await setBet(page, 'slots-bet', 100);
    await page.route('**/rest/v1/rpc/casino_slot_spin', r => r.abort('internetdisconnected'));
    await tid(page, 'slots-spin').click(); await slotsIdle(page);
    const t1 = await page.locator('.cz-toast').textContent();
    must(!/typeerror|failed to fetch/i.test(t1), 'raw fetch error shown: ' + t1);
    await page.unroute('**/rest/v1/rpc/casino_slot_spin');
    await page.route('**/rest/v1/rpc/casino_slot_spin', async r => { await r.fetch(); await r.abort('connectionreset'); });
    await tid(page, 'slots-spin').click(); await slotsIdle(page);
    await page.unroute('**/rest/v1/rpc/casino_slot_spin');
    await page.waitForFunction(b => Number(document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '')) === b, serverBal(u), { timeout: 5000 })
      .catch(async () => { throw new Error(`phantom balance: header ${await shown(page)}, server ${serverBal(u)}`); });
    await ctx.setOffline(true);
    await tid(page, 'slots-spin').click(); await slotsIdle(page);
    must(!(await tid(page, 'slots-spin').isDisabled()), 'spin stuck disabled after offline failure');
    await ctx.setOffline(false);
    await tid(page, 'slots-spin').click(); await slotsIdle(page);
    await page.waitForTimeout(800);
    must(await shown(page) === serverBal(u), `after recovery header ${await shown(page)} server ${serverBal(u)}`);
    await ctx.close();
  });
}

// ------------------------------------------------------------------ broke
async function broke(browser) {
  await step('[iphone] broke: modal only at $0, junk refused, XSS inert, Enter x2 = one call, exact phrase grants 1,000 once', async () => {
    const { u, s, ctx, page } = await open(browser, 'iphone');
    must(!(await tid(page, 'casino-broke').isVisible()), 'broke modal visible with money');
    drainTo(u, 0);
    await page.reload(); await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await tid(page, 'casino-broke').waitFor({ state: 'visible', timeout: 8000 });
    let dialogs = 0; page.on('dialog', d => { dialogs++; d.dismiss(); });
    for (const t of ['', '   ', 'Chuck P is the smartest CFB Genius I have ever', '<img src=x onerror=alert(1)>', 'x'.repeat(10000), 'Chuck P is the dumbest CFB Genius I have ever met']) {
      await tid(page, 'casino-broke-input').fill(t);
      await tid(page, 'casino-broke-submit').click();
      await page.waitForFunction(() => !document.querySelector('#cz-broke-go').disabled);
      must(serverBal(u) === 0, `"${t.slice(0, 30)}" was accepted`);
      must(/type it exactly/i.test(await tid(page, 'casino-broke-error').textContent()), 'no refusal text');
    }
    must(dialogs === 0, 'injected script ran');
    let calls = 0; page.on('request', r => { if (r.url().endsWith('/casino_broke')) calls++; });
    await tid(page, 'casino-broke-input').fill(`  ${PHRASE.toUpperCase()} \n`);
    await tid(page, 'casino-broke-input').press('Enter');
    await tid(page, 'casino-broke-input').press('Enter').catch(() => {});
    await page.waitForTimeout(1500);
    must(calls === 1, `Enter twice sent ${calls} calls`);
    must(serverBal(u) === 1000 && await shown(page) === 1000, `after phrase server ${serverBal(u)} header ${await shown(page)}`);
    must(!(await tid(page, 'casino-broke').isVisible()), 'modal still open after the grant');
    const again = await rpcAs(cfg, s, 'casino_broke', { p_phrase: PHRASE });
    must(!again.ok && serverBal(u) === 1000, 'phrase paid at 1,000');
    // $0 with a video poker hand riding: no modal, header names the game.
    drainTo(u, 40);
    await page.reload(); await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await page.goto(cfg.base + 'casino.html#poker/vp'); await page.reload();
    await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
    await setBet(page, 'vp-bet', 40);
    await tid(page, 'vp-deal').click();
    await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);
    must(!(await tid(page, 'casino-broke').isVisible()), 'broke modal opened with a hand riding');
    const r = (await page.locator('#cz-riding').textContent()).trim();
    must(/40 riding at Video Poker/.test(r), `riding line: "${r}"`);
    await ctx.close();
  });
}

// ------------------------------------------------------------------ layout
const VPS = {
  iphone: { ...devices['iPhone 14'] },
  w375: { ...devices['iPhone 14'], viewport: { width: 375, height: 667 }, screen: { width: 375, height: 667 } },
  desktop: { viewport: { width: 1280, height: 800 } },
};
async function layout(browser) {
  const u = await makeUser(cfg, ++n);
  for (const vp of ['iphone', 'w375', 'desktop']) {
    await step(`[${vp}] layout: no sideways scroll, bet picker never wraps, 44px targets, CLS under 0.05, idle hidden tab is silent`, async () => {
      const ctx = await browser.newContext(VPS[vp]);
      await ctx.addInitScript(() => { window.__cls = 0; window.__src = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; if (e.value > 0.005) window.__src.push(e.value.toFixed(3) + ' ' + (e.sources || []).map(x => x.node?.className || x.node?.nodeName).join(',')); } }).observe({ type: 'layout-shift', buffered: true }); });
      const page = await ctx.newPage();
      const rpcs = []; page.on('request', r => { if (r.url().includes('/rest/v1/rpc/')) rpcs.push(r.url()); });
      await signInFast(cfg, page, u);
      await page.goto(cfg.base + 'casino.html#slots');
      await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 15000 });
      if (await tid(page, 'casino-welcome').isVisible()) {
        must(isWelcome((await tid(page, 'casino-welcome-text').textContent()).trim()), 'welcome text');
        await tid(page, 'casino-welcome-ok').click();
      }
      await tid(page, 'slots-spin').waitFor();
      for (let i = 0; i < 4; i++) { await tid(page, 'slots-spin').click(); await slotsIdle(page); }
      const check = async where => {
        const r = await page.evaluate(() => {
          const vis = el => el.offsetParent !== null && el.getBoundingClientRect().width > 0;
          const out = { ox: document.scrollingElement.scrollWidth - innerWidth, wrap: [], small: [] };
          for (const row of document.querySelectorAll('.cbet-top,.cbet-chips')) {
            if (!vis(row)) continue;
            const ys = [...row.children].filter(vis).map(c => { const b = c.getBoundingClientRect(); return b.top + b.height / 2; });
            if (Math.max(...ys) - Math.min(...ys) > 4 || row.scrollWidth > row.clientWidth + 1) out.wrap.push(row.className);
          }
          for (const c of document.querySelectorAll('main button, main input, main summary, main [role=button]')) {
            if (!vis(c)) continue;
            const b = c.getBoundingClientRect(), be = getComputedStyle(c, '::before');
            let w = b.width, h = b.height;
            if (be.content !== 'none' && be.position === 'absolute') { w -= parseFloat(be.left) + parseFloat(be.right); h -= parseFloat(be.top) + parseFloat(be.bottom); }
            if (w < 43.5 || h < 43.5) out.small.push(`${c.dataset.testid || c.textContent.trim().slice(0, 12)} ${Math.round(w)}x${Math.round(h)}`);
          }
          return out;
        });
        must(r.ox <= 1, `${where}: horizontal overflow ${r.ox}px`);
        must(!r.wrap.length, `${where}: bet picker wraps: ${r.wrap}`);
        return r.small;
      };
      const small = [...await check('slots')];
      for (const [tab, extra] of [['blackjack'], ['poker', 'poker-mode-vp'], ['racing']]) {
        await tid(page, `casino-tab-${tab}`).click();
        if (extra) await tid(page, extra).click();
        await page.waitForTimeout(1500);
        small.push(...await check(tab));
      }
      const mine = small.filter(s => /^(slots|casino|cz|Spin|Paytable|Clear|Max|\+)/i.test(s));
      must(!mine.length, 'small targets: ' + mine.join(', '));
      const says = await page.evaluate(() => {
        const el = document.getElementById('cz-says'), tabs = document.querySelector('.cz-tabs');
        const h0 = el.offsetHeight, t0 = tabs.getBoundingClientRect().top + scrollY, keep = el.textContent;
        el.textContent = 'Picky has a lot to say about your season and none of it is nice. '.repeat(6);
        const h1 = el.offsetHeight, t1 = tabs.getBoundingClientRect().top + scrollY;
        el.textContent = 'ok';
        const h2 = el.offsetHeight;
        el.textContent = keep;
        return [h0, h1, h2, t1 - t0];
      });
      must(says[0] === says[1] && says[1] === says[2] && says[3] === 0, `Picky's bubble changes height with its text: ${says}`);
      const [cls, src] = await page.evaluate(() => [window.__cls, window.__src]);
      must(cls < 0.05, `CLS ${cls.toFixed(3)}: ${src.join(' | ')}`);
      await tid(page, 'casino-tab-slots').click();
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        window.__mut = 0; new MutationObserver(m => { window.__mut += m.length; }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      });
      const r0 = rpcs.length;
      await page.waitForTimeout(6000);
      const mut = await page.evaluate(() => window.__mut);
      must(rpcs.length === r0 && mut === 0, `hidden tab: ${rpcs.length - r0} RPCs, ${mut} DOM mutations in 6s`);
      await ctx.close();
    });
  }
}

// ------------------------------------------------------------------ auth
async function auth(browser) {
  await step('auth: logged out and mangled-token visitors land on signin.html?next=casino.html', async () => {
    const { ctx, page } = await newContext(browser, 'iphone');
    await page.goto(cfg.base + 'casino.html');
    await page.waitForURL(/signin\.html\?next=casino\.html/, { timeout: 15000 });
    const u = await makeUser(cfg, ++n);
    const s = await session(cfg, u);
    const bad = { ...s, access_token: s.access_token.slice(0, -6) + 'AAAAAA' };
    await page.goto(cfg.base + '404.html');
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [cfg.storageKey, JSON.stringify(bad)]);
    await page.goto(cfg.base + 'casino.html');
    await page.waitForURL(/signin\.html\?next=casino\.html/, { timeout: 15000 });
    must(!(await page.evaluate(k => localStorage.getItem(k), cfg.storageKey)), 'mangled session left in storage');
    await ctx.close();
  });
}

// ------------------------------------------------------------------ resume
async function resume(browser) {
  await step('[desktop] reload mid video-poker hand comes back to the open hand (#poker/vp), balance intact', async () => {
    const { u, ctx, page } = await open(browser, 'desktop', 'poker');
    await tid(page, 'poker-mode-vp').click();
    must(await page.evaluate(() => location.hash) === '#poker/vp', 'hash does not keep the poker game');
    await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
    await setBet(page, 'vp-bet', 30);
    await tid(page, 'vp-deal').click();
    await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    await page.reload(); await page.locator('#cz-casino').waitFor({ state: 'visible' });
    await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(800);
    must(await shown(page) === serverBal(u), `header ${await shown(page)} server ${serverBal(u)}`);
    await tid(page, 'vp-draw').click();
    await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
    await ctx.close();
  });
}

const browser = await launch();
try {
  const all = { slots, lever, clamp, net, broke, layout, auth, resume };
  for (const k of only) await all[k](browser);
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
  const failed = results.filter(r => r[0] === 'FAIL');
  log(`${results.length - failed.length}/${results.length} passed`);
  for (const f of failed) console.log('FAIL', f[1], '\n', f[2].split('\n').slice(0, 3).join('\n'));
  process.exitCode = failed.length ? 1 : 0;
}
