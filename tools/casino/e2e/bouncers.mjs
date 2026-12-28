// tools/casino/e2e/bouncers.mjs: Picky's bouncers on a phone (docs/casino.md, "The bouncers"). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/bouncers.mjs local [--shots DIR] [--part game|look|preview|off]   (off flips the switch: not next to the others)
// Real spins on the page; when they look, what they see and what comes of it is the server's. The numbers here are the test's own.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local'), opt = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
const SHOTS = opt('--shots'), PART = opt('--part');
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const b = await launch(), box = r => [r.x, r.y, r.width, r.height].map(Math.round).join(' ');
sql("update casino_security_cfg set detect = true, punish = true, punish_since = now() - interval '1 minute', doubling = true, doubling_since = now() - interval '1 minute', bouncers = true, bouncers_since = now() - interval '1 minute'");
const parts = { async game() {
  const p = await player(600), { page, T } = p;
  await p.visit(); await T('slots-spin').waitFor(); await page.waitForTimeout(8500);
  const at = () => page.evaluate(() => ['.cz-tabs', '[data-testid="slots-spin"]', '#cz-balance'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(' '); }).join(' | '));
  const before = await at(); ok(!(await T('bouncers').count()) && !(await T('bouncers-frame').count()), 'nobody there');
  p.start(); await p.visit(); await T('bouncers').waitFor({ timeout: 20000 }); await page.waitForTimeout(700); await p.shot('arrive-390');
  ok(p.col('shown_at is not null') === 't', 'on the screen, and the server knows');
  const after = await at(); ok(after.match(/\d+/g).every((x, i) => Math.abs(x - before.match(/\d+/g)[i]) <= 1), `${before === after ? '' : `${before} -> ${after} `}the tabs, the balance and the Spin button are where they were`); await page.waitForTimeout(3000);
  // hidden
  await p.state('away'); p.lost(); await p.spin(); await T('bouncers-line').filter({ hasText: /Nobody saw|Smooth|Got away/ }).waitFor({ timeout: 9000 });
  ok(p.col("heat || ' ' || seen || ' ' || snuck") === '0 0 1' && p.cases() === '-', 'he doubles while they look away: he gets away with it');
  await p.state('turn'); await page.waitForTimeout(300); await p.shot('turn-390');
  ok(await T('bouncers-state').innerText().then(t => /turning/i.test(t)), 'and he can see them turn around first');
  // seen
  const seen = async () => { await p.state('look'); await page.waitForTimeout(2600); p.lost(); await p.spin(); };
  await seen(); await T('bouncers-line').filter({ hasText: /I saw that|double that|writing/ }).waitFor({ timeout: 9000 }); await p.shot('seen-390');
  ok(p.col("heat || ' ' || seen") === '1 1' && p.cases() === '-', 'he doubles right in front of them: they say so, nothing more yet');
  await p.state('away'); await seen(); await T('warning').waitFor({ timeout: 12000 }); await page.waitForTimeout(500); await p.shot('warning-390');
  ok(p.cases() === '0 live' && /bouncers saw that/.test(await T('warning-why').innerText()), 'again: the warning, by itself, once the round is over');
  await T('warning-ok').tap(); await page.locator('.cv-cine').waitFor({ state: 'detached', timeout: 8000 });
  ok(await T('bouncers').isVisible(), 'they stay');
  await p.state('away'); p.lost(); await p.spin(); await page.waitForTimeout(3500); ok(p.cases() === '0 live', 'hidden after the warning: no time-out');
  await seen(); await page.waitForTimeout(4000); ok(p.cases() === '0 live', 'seen once after it: the last chance'); await p.shot('angry-390');
  await p.state('away'); await seen(); await T('backroom').waitFor({ timeout: 25000 }); await page.waitForTimeout(400); await p.shot('out-390');
  ok(p.cases() === '0 live, 15 live' && /^(14:5\d|15:00)$/.test(await T('backroom-clock').innerText()) && !(await T('bouncers').count()), 'seen again: fifteen minutes, and they go with him');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
}, async look() {
  const p = await player(700), { page, T } = p, other = await player(800);
  p.start({ first: 1, look: [600, 600], minutes: 40 }); await page.setViewportSize({ width: 320, height: 548 }); await page.emulateMedia({ reducedMotion: 'reduce' }); await p.visit(); await T('bouncers').waitFor({ timeout: 20000 }); await page.waitForTimeout(900);
  const over = async () => page.evaluate(() => { const r = q => document.querySelector(q)?.getBoundingClientRect(), a = r('.czw-pill'), hit = b => b && b.width && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 3 && b.top < a.bottom - 3;
    const l = r('.czw-line'), m = r('.cz-bal');
    return { text: l.right > a.left + 1 && l.bottom > a.top + 1 || l.right > m.left && l.top < m.bottom - 3 && l.bottom > m.top + 3 && innerWidth <= 480, bal: hit(r('#cz-balance')), title: hit(r('.cz-title')), on: a.right <= innerWidth && a.top >= 0, wide: document.documentElement.scrollWidth <= innerWidth }; });
  const all = () => page.evaluate(() => { const e = document.querySelector('.czw-line>span'), t = e.textContent; e.textContent = 'Bouncers. Don\'t double after a loss while they look.'; const r = e.scrollHeight <= e.clientHeight + 1; e.textContent = t; return r; });
  for (const [w, h] of [[320, 548], [375, 629], [390, 664], [430, 740], [768, 900], [1280, 800]]) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(450); const o = await over(); await p.shot(`look-${w}`);
    ok(await all(), `${w} px: the longest line fits`);
    ok(!o.text && !o.bal && !o.title && o.on && o.wide, `${w} px: the sign is on the screen and on nothing else ${JSON.stringify(o)}`);
  }
  ok(await page.evaluate(() => ![...document.querySelectorAll('.czw *, .czw-frame')].some(e => getComputedStyle(e).animationName !== 'none')), 'reduced motion: nothing moves');
  await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(500); await p.shot('scrolled-1280'); ok(await page.locator('.czw-tag').isVisible(), 'wide and scrolled down: the small sign under the tabs');
  await page.evaluate(() => scrollTo(0, 0)); await page.setViewportSize({ width: 390, height: 664 }); await page.waitForTimeout(400);
  await T('bouncers-guy').tap(); await page.waitForTimeout(300); await p.shot('why-390'); ok(/while they look/.test(await T('bouncers-line').innerText()) && await page.evaluate(() => { const e = document.querySelector('.czw-line>span'); return e.scrollHeight <= e.clientHeight + 1; }), 'a tap on him says what this is, all of it');
  await page.evaluate(() => import('./js/casino/notice.js').then(m => m.notify('Something else came up and it is a long line'))); await page.waitForTimeout(400); await p.shot('notice-390');
  ok(await page.locator('.czn.in-head').isVisible() && !(await page.evaluate(() => { const a = document.querySelector('.czw-pill').getBoundingClientRect(), n = document.querySelector('.czn').getBoundingClientRect(); return n.right > a.left + 1; })), 'a notice leaves the sign free');
  ok(await page.evaluate(() => { const f = document.querySelector('.czw-frame'); return getComputedStyle(f).pointerEvents === 'none' && getComputedStyle(document.querySelector('.czw')).pointerEvents === 'none'; }), 'nothing in the way of a tap');
  await other.visit(); await other.page.waitForTimeout(9500); ok(!(await other.T('bouncers').count()), 'somebody else sees nothing');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
}, async off() {
  const p = await player(500), { page, T } = p; p.start(); await p.visit(); await T('bouncers').waitFor({ timeout: 20000 });
  sql('update casino_security_cfg set bouncers = false'); await page.waitForTimeout(500); await T('bouncers').waitFor({ state: 'detached', timeout: 75000 }).then(() => ok(true, 'switched off: gone within a minute'), () => ok(false, 'switched off: gone within a minute'));
  sql('update casino_security_cfg set bouncers = true');
}, async preview() {
  const p = await player(900), { page, T } = p, sent = [];
  await p.visit(); await page.waitForTimeout(9000); page.on('request', r => { const m = r.url().match(/rpc\/(\w+)/); if (m) sent.push(m[1]); });
  await page.goto(`${cfg.base}casino.html?bouncers#slots`); await T('bouncers-try').waitFor({ timeout: 20000 }); await page.waitForTimeout(600); await p.shot('preview-390');
  const was = sql(`select balance from casino_wallets where user_id = '${p.u.id}'`), go = () => T('bouncers-try-double').tap();
  await p.state('away'); await go(); ok(/Nobody|Smooth|Got away/.test(await T('bouncers-line').innerText()), 'preview: hidden');
  await p.state('look'); await go(); ok(/saw that|double that|writing/.test(await T('bouncers-line').innerText()), 'preview: seen'); await page.waitForTimeout(300);
  await p.state('look'); await go(); await T('warning-ok').waitFor({ timeout: 15000 }); await page.waitForTimeout(500); await T('warning-ok').tap(); await page.locator('.cv-cine').waitFor({ state: 'detached', timeout: 8000 });
  await p.state('look'); await go(); await T('backroom').waitFor({ timeout: 25000 }); await page.waitForTimeout(400); await p.shot('preview-out-390'); ok(/pretend/.test(await T('backroom-why').innerText()), 'preview: the warning, then the back room');
  await T('backroom-out').tap(); await page.locator('.cv-cine').waitFor({ state: 'detached', timeout: 8000 }); await page.waitForTimeout(500);
  ok(!(await T('bouncers').count()) && !(await T('bouncers-try').count()) && !page.url().includes('bouncers'), 'preview: over, nothing left on the page');
  ok(!sent.some(f => /watch|_bet|_spin|_deal/.test(f)) && sql(`select count(*) from casino_cases where user_id = '${p.u.id}'`) === '0' && sql(`select balance from casino_wallets where user_id = '${p.u.id}'`) === was, 'preview: no bet, no case, no chips');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} };
async function player(base) {
  const used = new Set(sql('select team_id from teams').split('\n').map(Number)); let n = base; while (used.has(n) || used.has(n + 100)) n++;
  const u = await makeUser(cfg, n), s = await session(cfg, u); await rpcAs(cfg, s, 'casino_enter');
  const { page } = await newContext(b); await page.setViewportSize({ width: 390, height: 664 }); await page.addInitScript(() => { window.__czCineSpeed = 1.5; }); await signInFast(cfg, page, u);
  const T = id => page.getByTestId(id);
  return { u, page, T, shot: async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); },
    async visit() { await page.goto(`${cfg.base}casino.html?r=${Math.random()}#slots`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); await page.waitForTimeout(500); if (await T('casino-welcome').isVisible()) await T('casino-welcome-ok').click(); },
    bet: 100, async spin() { await page.getByTestId('slots-bet-amount').fill(String(this.bet += 10)); await T('slots-spin').click(); }, async state(w) { await page.locator(`[data-testid="bouncers"][data-czw="${w}"]`).waitFor({ timeout: 45000 }); },
    col: c => sql(`select ${c} from casino_watch where user_id = '${u.id}' order by id desc limit 1`), cases: () => sql(`select coalesce(string_agg(minutes || ' ' || status, ', ' order by id), '-') from casino_cases where user_id = '${u.id}'`),
    lost: () => sql(`insert into casino_results (user_id, game, kind, bet, payout, summary, created_at) values ('${u.id}', 'slots', 'classic', 3, 0, '{}', now())`),      // the round before: a small one, lost
    start: (x = {}) => sql(`select casino_watch_start('${JSON.stringify({ uid: u.id, reason: 'double', test: true, plan: { minutes: 20, quiet: 10, first: 25, look: [15, 15], away: [13, 13], lo: 2, hi: 100000, jump: 3, pause: 600, warn: 2, toss: 2, cool: 3, stands: 9, grace_in: 2, grace_out: 1,
      evidence: { test: true }, warning: { scene: 'warn', minutes: 0, told: { why: 'The bouncers saw that. You lose, you double the bet, right under their noses.' } }, out: { scene: 'double', minutes: 15, badge_hours: 0, told: { eye: 'Upstairs.', board: 'I will not double when I lose.', why: 'The bouncers warned you.' } }, ...x } })}'::jsonb)`) };
}
for (const k of PART ? [PART] : Object.keys(parts)) { try { await parts[k](); } catch (e) { bad++; console.log('FAIL', k, e.message.split('\n').slice(0, 3).join(' ')); for (const c of b.contexts()) for (const p of c.pages()) { await p.screenshot({ path: `/tmp/bouncers-fail-${k}.png` }).catch(() => {}); console.log(p.url(), p._errors?.join(' | ')); } } }
await b.close(); process.exit(bad ? 1 : 0);
