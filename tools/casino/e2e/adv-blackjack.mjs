// tools/casino/e2e/adv-blackjack.mjs: blackjack regression checks from the
// adversarial pass (2026-12-10). LOCAL ONLY: stacks shoes by calling the
// internal casino_bj_place as postgres while a real browser sits at the table.
//
//   node tools/casino/e2e/adv-blackjack.mjs [iphone|desktop] [--team-base 2100]
//
// Checks, per viewport:
//  - every stacked rule (3:2 on an odd bet, BJ vs BJ push, dealer peek, split
//    aces = 1:1, K+K split + double after split, soft double, dealer stands on
//    soft 17, can't double/split when short, going broke) shows the right result
//    line, and the line's net = the ledger = the header balance
//  - Picky's bubble is about this hand (no stale "Dealer went over" under a 17)
//  - no card deal/flip animation is cut short by a poll re-render
//  - the controls don't move between the empty felt and the first deal, nor when
//    a split hand settles
//  - a reload while seated goes straight back to the felt (no lobby flash)
//  - a public seat stops polling while another game's tab is open
//  - a newcomer at an emptied table gets a clean felt
// Every user it creates is removed at the end.
import { execFileSync } from 'node:child_process';
import { config, makeUser, cleanup, newContext, signInFast, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const vps = argv.filter(a => a === 'iphone' || a === 'desktop');
const cfg = config('local', argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined);
cfg.teamBase = argv.includes('--team-base') ? Number(argv[argv.indexOf('--team-base') + 1]) : 2100;
const DB = 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = [];
const fail = m => { log('FAIL', m); fails.push(m); };

const INSTRUMENT = () => {
  window.__bj = { cut: 0, reqs: {}, lobby: false };
  const look = () => { const l = document.querySelector('.cbj-lobby'); if (l && !l.hidden && l.offsetParent) window.__bj.lobby = true; requestAnimationFrame(look); };
  requestAnimationFrame(look);
  document.addEventListener('animationstart', e => { if (e.target.classList?.contains('cbj-card')) e.target.__anim = true; }, true);
  document.addEventListener('animationend', e => { e.target.__anim = false; }, true);
  const mo = () => new MutationObserver(ms => { for (const m of ms) for (const n of m.removedNodes) if (n.__anim) window.__bj.cut++; })
    .observe(document.documentElement, { childList: true, subtree: true });
  if (document.documentElement) mo(); else document.addEventListener('DOMContentLoaded', mo);
  const of = window.fetch;
  window.fetch = function (u, ...a) { const m = String(u && u.url || u).match(/rpc\/(\w+)/); if (m) window.__bj.reqs[m[1]] = (window.__bj.reqs[m[1]] || 0) + 1; return of.call(this, u, ...a); };
};
async function open(page, user) {
  await page.addInitScript(INSTRUMENT);
  await signInFast(cfg, page, user);
  await page.goto(cfg.base + 'casino.html#blackjack');
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  for (let i = 0; i < 2; i++) { const w = page.getByTestId('casino-welcome-ok'); if (await w.isVisible().catch(() => false)) await w.click(); await sleep(250); }
  await page.getByTestId('casino-tab-blackjack').click();
}
const st = page => page.evaluate(() => {
  const q = s => document.querySelector(s); const txt = s => (q(s)?.textContent || '').trim();
  const en = id => { const b = q(`[data-testid="${id}"]`); return !!b && !b.disabled && b.offsetParent !== null; };
  return { result: txt('[data-testid="bj-result"]'), msg: txt('.cbj-msg'), says: txt('[data-testid="casino-picky-says"]'),
    dcards: [...document.querySelectorAll('.cbj-dcards .cbj-card')].length, dtotal: Number(txt('.cbj-dtotal')), hand: q('.cbj')?.dataset.hand,
    hit: en('bj-hit'), dbl: en('bj-double'), spl: en('bj-split'), deal: en('bj-deal'),
    hitY: Math.round(q('[data-testid="bj-hit"]').getBoundingClientRect().top + scrollY),
    feltTop: Math.round(q('.cbj').getBoundingClientRect().top + scrollY), bal: Number(txt('[data-testid="casino-balance"]').replace(/\D/g, '')) };
});
const netOf = t => { const m = t.match(/([+-])([\d,]+)/); return m ? (m[1] === '+' ? 1 : -1) * Number(m[2].replace(/,/g, '')) : 0; };

// a dealer ace opens insurance (docs/casino.md): the player answers it before the hand goes on
const SC = [
  { name: 'odd-bet blackjack floors 3:2', bet: 25, deck: [0, 9, 12, 6], moves: [], want: 'Blackjack! +37' },
  { name: 'blackjack vs dealer blackjack', bet: 100, deck: [0, 26, 9, 22], moves: ['no-insurance'], want: 'Push' },
  { name: 'dealer peek blackjack', bet: 100, deck: [9, 0, 7, 12], moves: ['no-insurance'], want: 'Dealer wins -100' },
  { name: 'split aces one card, A+K is 1:1', bet: 100, deck: [0, 9, 13, 6, 12, 4], moves: ['split'], want: 'Win / Lose, even', after: { hit: false, dbl: false, spl: false } },
  { name: 'K+K split, double after split', bet: 100, deck: [12, 9, 25, 7, 6, 0, 13], moves: ['split', 'double'], want: 'Push / Win +100' },
  { name: 'double a soft 17', bet: 100, deck: [0, 4, 5, 9, 3, 9], moves: ['double'], want: 'You win +200', before: { dbl: true } },
  { name: 'dealer stands on soft 17', bet: 100, deck: [9, 0, 7, 5], moves: ['no-insurance', 'stand'], want: 'You win +100' },
  { name: 'short for a double or split', drainTo: 150, bet: 100, deck: [7, 9, 20, 7], moves: ['stand'], want: 'Dealer wins -100', before: { dbl: false, spl: false, hit: true } },
  { name: 'going broke', bet: 50, deck: [9, 9, 5, 7], moves: ['stand'], want: 'Dealer wins -50', broke: true },
];

async function stacked(browser, vp, n) {
  const user = await makeUser(cfg, n, 'loser');
  const { ctx, page } = await newContext(browser, vp);
  await open(page, user);
  await page.getByTestId('bj-solo').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled);
  const empty = await st(page);
  let splitHitY = null;
  for (const [i, sc] of SC.entries()) {
    if (sc.drainTo != null) psql(`select casino_apply('${user.id}','test',${sc.drainTo} - (select balance from casino_wallets where user_id='${user.id}'),'{"e2e":"drain"}'::jsonb)`);
    const id0 = psql(`select coalesce(max(id),0) from casino_ledger where user_id='${user.id}'`);
    const prev = (await st(page)).hand;
    psql(`select casino_bj_place('${user.id}', ${sc.bet}, array[${sc.deck}])`);
    await page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 6000 });
    await sleep(1000);   // let the deal animation land, as a person would (a re-render mid-flight is counted as a cut)
    // no buttons until the last card lands (cebe730): look at them then
    if (sc.before) await page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 8000 }).catch(() => {});
    const s0 = await st(page);
    if (i === 0 && s0.hitY !== empty.hitY) fail(`[${vp}] controls moved on the first deal: ${empty.hitY} -> ${s0.hitY}`);
    for (const [k, v] of Object.entries(sc.before || {})) if (s0[k] !== v) fail(`[${vp}] ${sc.name}: ${k}=${s0[k]} before moving, want ${v}`);
    for (const m of sc.moves) {
      await page.waitForFunction(id => { const b = document.querySelector(`[data-testid="bj-${id}"]`); return b && !b.disabled; }, m, { timeout: 6000 })
        .catch(() => fail(`[${vp}] ${sc.name}: ${m} never enabled`));
      await page.getByTestId(`bj-${m}`).click();
      await sleep(500);
      if (m === 'split') {
        const s1 = await st(page); splitHitY = s1.hitY;
        for (const [k, v] of Object.entries(sc.after || {})) if (s1[k] !== v) fail(`[${vp}] ${sc.name}: ${k}=${s1[k]} after split, want ${v}`);
      }
    }
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim(), null, { timeout: 8000 })
      .catch(() => fail(`[${vp}] ${sc.name}: no result line`));
    await sleep(700);
    const s = await st(page);
    const led = Number(psql(`select coalesce(sum(delta),0) from casino_ledger where user_id='${user.id}' and id > ${id0}`));
    const wal = Number(psql(`select balance from casino_wallets where user_id='${user.id}'`));
    log(`[${vp}] ${sc.name}: "${s.result}" ledger ${led} | Picky: ${s.says}`);
    if (s.result !== sc.want) fail(`[${vp}] ${sc.name}: shows "${s.result}", want "${sc.want}"`);
    if (netOf(s.result) !== led) fail(`[${vp}] ${sc.name}: result says ${netOf(s.result)}, ledger ${led}`);
    if (s.bal !== wal) fail(`[${vp}] ${sc.name}: header ${s.bal}, wallet ${wal}`);
    if (splitHitY !== null && sc.moves[0] === 'split' && s.hitY !== splitHitY && s.feltTop === s0.feltTop) fail(`[${vp}] ${sc.name}: controls moved when the split hands settled (${splitHitY} -> ${s.hitY})`);
    // Picky's line must be about THIS hand, not a leftover from the last one
    const bust = /Dealer busted|Dealer went over/.test(s.says), dbj = /Dealer blackjack|ran into mine/.test(s.says);
    if ((bust && s.dtotal <= 21) || (dbj && !(s.dcards === 2 && s.dtotal === 21)))
      fail(`[${vp}] ${sc.name}: Picky says "${s.says}" but the dealer has ${s.dtotal} in ${s.dcards} cards`);
    if (i === 0) {
    // a solo table never moves without you: no polling from another game's tab
    await page.getByTestId('casino-tab-slots').click();
    const q0 = await page.evaluate(() => window.__bj.reqs.casino_bj_state || 0); await sleep(4000);
    const q1 = await page.evaluate(() => window.__bj.reqs.casino_bj_state || 0);
    if (q1 !== q0) fail(`[${vp}] solo table kept polling from the Slots tab (${q1 - q0} calls in 4 s)`);
    await page.getByTestId('casino-tab-blackjack').click();
    }
    if (sc.broke) {
      await page.getByTestId('casino-broke').waitFor({ state: 'visible', timeout: 8000 }).catch(() => fail(`[${vp}] broke prompt did not open at 0`));
      if (/broke button/i.test(s.msg)) fail(`[${vp}] message points at a broke button that doesn't exist: ${s.msg}`);
    }
  }
  const cut = await page.evaluate(() => window.__bj.cut);
  if (cut) fail(`[${vp}] ${cut} card animations cut short by a re-render`);
  if (page._errors.length) fail(`[${vp}] console errors: ${page._errors.join(' / ')}`);
  await ctx.close();
}

async function publicSeat(browser, vp, n) {
  const a = await makeUser(cfg, n, 'loser');
  const { ctx, page } = await newContext(browser, vp);
  await open(page, a);
  await page.getByTestId('bj-join').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''));
  const tid = (await page.getByTestId('bj-table-id').textContent()).trim();
  await page.getByTestId('bj-bet-amount').fill('10'); await page.getByTestId('bj-bet-amount').dispatchEvent('change');
  await page.getByTestId('bj-deal').click();
  await sleep(500);
  // reload while seated with a bet in: straight back to the felt, no lobby flash
  await page.reload();
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 10000 });
  if (await page.evaluate(() => window.__bj.lobby)) fail(`[${vp}] reload while seated flashed the lobby (Play solo / Join) before the felt`);
  // play it out (stand), then go look at slots
  for (let i = 0; i < 60; i++) {
    const s = await st(page);
    if (s.result) break;
    if (await page.evaluate(() => !document.querySelector('[data-testid="bj-stand"]').disabled)) await page.getByTestId('bj-stand').click().catch(() => {});
    await sleep(500);
  }
  await page.waitForFunction(() => !document.querySelector('[data-testid="bj-leave"]').disabled, null, { timeout: 15000 });
  await page.getByTestId('casino-tab-slots').click();
  const r0 = await page.evaluate(() => window.__bj.reqs.casino_bj_state || 0); await sleep(4000);
  const r1 = await page.evaluate(() => window.__bj.reqs.casino_bj_state || 0);
  if (r1 !== r0) fail(`[${vp}] public seat kept polling from the Slots tab (${r1 - r0} calls in 4 s)`);
  await page.getByTestId('casino-tab-blackjack').click();
  await page.getByTestId('bj-leave').click();
  await page.getByTestId('bj-join').waitFor({ state: 'visible' });
  // only this user played at that table; if it is the one they land at again, the felt must be clean
  await page.getByTestId('bj-join').click();
  await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''));
  await sleep(1500);
  const again = (await page.getByTestId('bj-table-id').textContent()).trim();
  const s = await st(page);
  const others = Number(psql(`select count(*) from casino_seats where table_id=${again} and left_at is null`)) - 1;
  if (again === tid && others === 0 && s.dcards) fail(`[${vp}] newcomer at an emptied table sees the old dealer hand (${s.dcards} cards)`);
  await page.getByTestId('bj-leave').click();
  await ctx.close();
}

const browser = await launch();
try {
  let n = 1;
  for (const vp of vps.length ? vps : ['iphone', 'desktop']) {
    await stacked(browser, vp, n++);
    await publicSeat(browser, vp, n++);
  }
} catch (e) { fail('script: ' + (e.stack || e)); }
finally {
  log(await cleanup(cfg));
  await browser.close();
  log(fails.length ? `${fails.length} FAILED:\n` + fails.join('\n') : 'adv-blackjack: all passed');
  process.exitCode = fails.length ? 1 : 0;
}
