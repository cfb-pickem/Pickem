// tools/casino/e2e/grudge.mjs: Grudge Match on two phones (docs/casino.md).
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/grudge.mjs local [--shots DIR]
// Off: no trace. On: the row in the lobby; one player calls out the other from the sheet, plays, sees the score; the other one's page
// says so, takes it, sees a face-down card that turns as they play; both cards, then who won; the record; a rematch; no thanks; walking away.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, cleanup } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local');
if (argv[0] !== 'local') throw new Error('grudge.mjs is local only');
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const k = 700 + Math.floor(Math.random() * 80), b = await launch();
try {
  const A = await makeUser(cfg, k), B = await makeUser(cfg, k + 1), sa = await session(cfg, A), sb = await session(cfg, B);
  await Promise.all([rpcAs(cfg, sa, 'casino_enter'), rpcAs(cfg, sb, 'casino_enter')]);
  const nameA = sql(`select casino_name('${A.id}')`), nameB = sql(`select casino_name('${B.id}')`);
  sql("update casino_extras_cfg set enabled = false");
  const phone = async (u, w = 390, h = 740, opts = 'iphone') => { const { page } = await newContext(b, opts); await page.setViewportSize({ width: w, height: h });
    await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}casino.html?n=${Date.now()}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 }); await page.waitForTimeout(700);
    if (await page.getByTestId('casino-welcome').isVisible()) await page.getByTestId('casino-welcome-ok').click(); return page; };
  const T = (p, id) => p.getByTestId(id), shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(350); await p.screenshot({ path: `${SHOTS}/${n}.png` }); } };
  const text = (p, id) => T(p, id).first().innerText();
  // rounds, settled the way the games log them; then the page hears a round is over ('race': no results panel on the page listens for its rows)
  const play = (u, vals, game = 'slots') => sql(vals.map(x => `select casino_result_log('${u.id}', '${game}', 'classic', 1000, ${(x + 1) * 1000}, '{"pay": ${(x + 1) * 1000}}')`).join(';'));
  const over = (p, game = 'race') => p.evaluate(g => document.dispatchEvent(new CustomEvent('casino:history', { detail: { game: g, rows: [], round: true } })), game);
  const fresh = async p => { await p.reload(); await p.locator('#cz-casino').waitFor({ state: 'visible', timeout: 45000 }); };
  const fits = p => p.evaluate(() => { const c = document.querySelector('.cg-card').getBoundingClientRect(); return c.left >= 0 && c.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.cg-card button')].every(x => x.getBoundingClientRect().height >= 43.5); });

  let pa = await phone(A); ok(!(await T(pa, 'casino-grudge').isVisible()) && !(await pa.evaluate(() => performance.getEntriesByType('resource').some(r => /grudge\.js/.test(r.name)))), 'off: no row, not even the file');
  sql("update casino_extras_cfg set enabled = (part = 'grudge')");
  await fresh(pa); await T(pa, 'grudge-go').waitFor({ timeout: 20000 }); ok(/ten rounds each/.test(await text(pa, 'grudge-line')), await text(pa, 'grudge-line')); await shot(pa, 'g1-lobby');
  await T(pa, 'grudge-go').tap(); await T(pa, 'grudge-new').waitFor(); await T(pa, 'grudge-new').getByRole('button', { name: nameB, exact: true }).tap(); await T(pa, 'grudge-line-pick').tap();
  ok(await fits(pa), 'the sheet fits'); await shot(pa, 'g2-new');
  const pb = await phone(B); await pb.waitForTimeout(2500);   // on the floor before the call goes out
  await T(pa, 'grudge-send').tap(); await T(pa, 'grudge-card').waitFor({ timeout: 10000 }); ok(/hasn't answered/.test(await text(pa, 'grudge-note')), await text(pa, 'grudge-note')); await shot(pa, 'g3-card');
  const live = await T(pb, 'grudge-notice').waitFor({ timeout: 8000 }).then(() => true, () => false); console.log(live ? 'NOTE the other phone heard right away' : 'NOTE no live line on this stack: the next minute covers it');
  if (!live) await fresh(pb);
  await T(pb, 'grudge-pass').waitFor({ timeout: 20000 }); ok((await text(pb, 'grudge-line')).includes(`${nameA} wants you: ten rounds, any game`), await text(pb, 'grudge-line')); await shot(pb, 'g4-called-out');
  await T(pa, 'grudge-play').tap(); ok(!(await T(pa, 'grudge-card').count()), 'go play closes it');
  // A's rounds on the slots tab: the score in the header, one line a round
  await T(pa, 'casino-tab-slots').tap(); play(A, [-1, 4]); await over(pa); await pa.waitForFunction(() => /2\/10\s*\+3/.test(document.querySelector('.cg-pill')?.textContent || ''), null, { timeout: 8000 });
  ok(/Round 2: \+4\. You \+3/.test(await text(pa, 'grudge-notice')), await text(pa, 'grudge-pill')); await shot(pa, 'g5-in-game');
  ok(await pa.evaluate(() => { const r = document.querySelector('.cg-pill').getBoundingClientRect(), t = document.querySelector('.cz-title').getBoundingClientRect(), n = document.getElementById('cz-balance').getBoundingClientRect(); return r.left >= t.right - 1 && r.right <= n.left + 1 || r.top >= t.bottom || r.top >= n.bottom - 2; }), 'the score sits beside the balance, on nothing');
  await T(pb, 'grudge-go').tap(); await T(pb, 'grudge-card').waitFor({ timeout: 10000 }); ok((await text(pb, 'grudge-them')) === '0' && !/\+4/.test(await T(pb, 'grudge-card').innerText()), 'taken: their rounds are not on my screen');
  play(A, [-1, -1, 0, 1, -1, -1, -1, 2]); await over(pa); await pa.waitForFunction(() => /Your card's in at \+1/.test(document.querySelector('[data-testid="grudge-line"]')?.textContent || ''), null, { timeout: 8000 }); ok(!(await T(pa, 'grudge-pill').count()), 'my card is in: +1, and the header is the header again');
  play(B, [-1, -1]); await over(pb); await pb.waitForFunction(() => document.querySelector('[data-testid="grudge-them"]')?.textContent === '+3', null, { timeout: 8000 });
  ok(/card is in/.test(await text(pb, 'grudge-note')) && (await pb.locator('.cg-cells .down').count()) === 8, 'two of theirs turned over, eight face down'); ok(await fits(pb), 'the card fits'); await shot(pb, 'g6-face-down');
  play(B, [0, 0, 0, 0, 0, 0, -1, 6]); await over(pb); await T(pb, 'grudge-result').waitFor({ timeout: 10000 }); await pb.waitForTimeout(1500); await shot(pb, 'g7-turning');
  await pb.waitForFunction(() => document.querySelector('[data-testid="grudge-end"] strong'), null, { timeout: 12000 }); const end = await T(pb, 'grudge-result').innerText();
  ok(/you win/i.test(end) && /\+3/.test(end) && end.includes(`All time: you 1, ${nameA} 0.`), end.replace(/\s+/g, ' ').slice(0, 200)); await shot(pb, 'g8-win');
  // the loser's page
  const la = await T(pa, 'grudge-see').waitFor({ timeout: 6000 }).then(() => true, () => false); if (!la) { await fresh(pa); await T(pa, 'grudge-see').waitFor({ timeout: 20000 }); }
  await T(pa, 'grudge-see').tap(); await pa.waitForFunction(() => document.querySelector('[data-testid="grudge-end"] strong'), null, { timeout: 15000 }); ok((await text(pa, 'grudge-end')).toLowerCase().includes(`${nameB.toLowerCase()} wins`), 'the other phone: they win'); await shot(pa, 'g9-lost');
  await fresh(pa); await pa.waitForTimeout(3000); ok(!(await T(pa, 'grudge-see').count()), 'said once');
  await T(pa, 'casino-tab-leaderboard').tap(); await T(pa, 'grudge-go').tap(); await T(pa, 'grudge-new').waitFor(); ok((await T(pa, 'grudge-new').locator('[data-k="team"] [aria-pressed="true"]').innerText()) === nameB && (await T(pa, 'grudge-rivals').innerText()).includes('1'), 'a rematch has them picked, and the record is there');
  await T(pa, 'grudge-send').tap(); await T(pa, 'grudge-card').waitFor(); await T(pa, 'grudge-play').tap();
  // a real spin: the score waits for the reels
  await T(pa, 'casino-tab-slots').tap(); await pa.locator('[data-testid="slots-spin"]').first().waitFor({ timeout: 20000 });
  const early = pa.evaluate(() => new Promise(r => { const t0 = performance.now(); let paid = 0; const i = setInterval(() => { const m = /^\D*1\/10/.test(document.querySelector('.cg-pill')?.textContent || ''), bal = document.getElementById('cz-balance').textContent; if (bal !== '10,000' && !paid) paid = performance.now() - t0; if (m || performance.now() - t0 > 20000) { clearInterval(i); r({ m, ms: Math.round(performance.now() - t0), reels: !!document.querySelector('.is-spinning, .spinning') }); } }, 30); }));
  await pa.locator('[data-testid="slots-spin"]').first().tap(); const e = await early; ok(e.m && e.ms > 1200 && !e.reels, `a real spin lands on the card after the reels: ${JSON.stringify(e)}`); await shot(pa, 'g11-spin');
  // no thanks; then they take it after all from the board? no: gone from their screen
  await fresh(pb); await T(pb, 'grudge-pass').waitFor({ timeout: 20000 }); await T(pb, 'grudge-pass').tap(); await pb.waitForFunction(() => !document.querySelector('[data-testid="grudge-pass"]'), null, { timeout: 8000 }); ok(true, 'no thanks: gone');
  await T(pa, 'casino-tab-leaderboard').tap(); await T(pa, 'grudge-go').tap(); await T(pa, 'grudge-quit').waitFor(); ok(/call it off/i.test(await text(pa, 'grudge-quit')), 'nobody in it: call it off'); await T(pa, 'grudge-quit').tap(); await pa.waitForFunction(() => !document.querySelector('.cg-pill'), null, { timeout: 8000 });
  // walking away after playing: theirs
  await rpcAs(cfg, sb, 'casino_grudge_start', { p_team: Number(sql(`select casino_team_of('${A.id}')`)), p_game: 'blackjack', p_line: 2 }); await fresh(pa); await T(pa, 'grudge-pass').waitFor({ timeout: 20000 }); await T(pa, 'grudge-go').tap(); await T(pa, 'grudge-card').waitFor();
  ok(/BLACKJACK, 10 HANDS/i.test(await T(pa, 'grudge-card').innerText()) && /blackjack table/i.test(await text(pa, 'grudge-play')), 'a blackjack one says so');
  sql(`update casino_grudge_sides set n = 3, pts = -3, log = '[{"g":"blackjack","p":-1},{"g":"blackjack","p":-1},{"g":"blackjack","p":-1}]' where user_id = '${A.id}' and ended_at is null`);
  await fresh(pa); await T(pa, 'grudge-pill').waitFor({ timeout: 20000 }); await T(pa, 'grudge-go').tap(); ok((await text(pa, 'grudge-quit')).includes(`${nameB} wins`), await text(pa, 'grudge-quit')); await T(pa, 'grudge-quit').tap();
  await pa.waitForFunction(() => /You lost to/.test(document.querySelector('[data-testid="grudge-line"]')?.textContent || ''), null, { timeout: 8000 }); ok(true, await text(pa, 'grudge-line'));
  // a small phone
  await pa.setViewportSize({ width: 320, height: 568 }); await T(pa, 'grudge-go').tap(); await T(pa, 'grudge-new').waitFor(); ok(await fits(pa), '320 px: the sheet fits'); await shot(pa, 'g10-320'); await pa.keyboard.press('Escape'); ok(!(await T(pa, 'grudge-new').count()), 'escape closes it');
  sql("update casino_extras_cfg set enabled = false"); await fresh(pa); await pa.waitForTimeout(1500); ok(!(await T(pa, 'casino-grudge').isVisible()), 'switched off: gone');
  const errs = [...pa._errors, ...pb._errors]; ok(!errs.length, `no page errors ${errs.join(' | ').slice(0, 400)}`);
} catch (e) { ok(false, String(e?.stack || e).slice(0, 700)); } finally { sql("update casino_extras_cfg set enabled = true"); console.log(await cleanup(cfg)); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
