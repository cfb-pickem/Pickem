// tools/casino/e2e/fun-smoke.mjs: Picky's Ten and the House Records on the live site, with one throwaway player (removed at the end).
//   node tools/casino/e2e/fun-smoke.mjs prod|local [--shots DIR]
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target);
cfg.teamBase = target === 'local' ? 3700 : 9700;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), call = (fn, a) => rpcAs(cfg, s, fn, a);
  await call('casino_enter');
  const { page } = await newContext(b, 'iphone'); await signInFast(cfg, page, u);
  const T = id => page.getByTestId(id), shot = async (n, full) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: !!full }); };
  await page.goto(cfg.base + 'casino.html'); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(1500); if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click();
  await T('ten-line').waitFor(); await T('casino-records').waitFor(); await page.waitForTimeout(800); await shot('live-lobby', true);
  console.log('lobby:', await T('ten-line').textContent(), '|', (await T('casino-records').innerText()).replace(/\s+/g, ' '));
  const bal = (await call('casino_status')).balance;
  // One tap at a time, by what's on the screen, until the hand is over.
  const up = id => page.evaluate(id => { const b = document.querySelector(`[data-testid="${id}"]`); return !!b && !b.disabled; }, id);
  const hand = async () => { await T('ten-deal').tap(); for (let i = 0; i < 80; i++) { await page.waitForTimeout(300);
    if (await up('ten-stand')) await T('ten-stand').tap({ timeout: 2000 }).catch(() => {}); else if (await up('ten-land') || await up('ten-deal')) return true; } return false; };
  await T('ten-open').tap(); await T('ten-deal').waitFor();
  ok(await hand() && await hand(), 'two hands on the page'); await shot('live-ten');
  for (;;) { const v = (await call('casino_wall')).ten; if (v.me.live) await call('casino_ten_act', { p_action: 'stand' }); else if (v.me.log.length >= 9 || v.me.done) break; else await call('casino_ten_bet', { p_bet: 50 }); }
  await page.goto(cfg.base + 'casino.html?n=2#ten'); await T('ten-deal').waitFor(); await hand();
  await T('ten-land').tap(); await T('ten-board').waitFor(); await page.waitForTimeout(500); await shot('live-board');
  const v = (await call('casino_wall')).ten;
  ok(v.me.done && v.me.log.length === 10 && v.me.stack === 1000 + v.me.log.reduce((a, l) => a + l.net, 0), `ten hands add up: ${v.me.stack}`);
  ok(await call('casino_ten_bet', { p_bet: 50 }).then(() => false, e => /played today/.test(String(e))), 'no second try');
  ok((await call('casino_status')).balance === bal, 'the balance never moved');
  ok(!JSON.stringify(v).includes('shoes'), 'no cards to come in the answer');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
process.exit(bad ? 1 : 0);
