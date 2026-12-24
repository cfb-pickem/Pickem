// tools/casino/e2e/poker-fixes.mjs: hold'em and video poker on a phone, the 2026-12-23 fixes.
//   lay     my turn: my cards and Fold / Call / Raise on screen at 390x844, 390x664 and 375x629
//   runout  all in before the flop: nothing under the felt tells how it ends until the board is up
//   leave   all in, then Stand up: the board and the result are seen before the lobby
//   topup   asked for during a hand, the form comes up after it and my bots wait for it
//   vp      3 coins fits the bet; a hand isn't named, lit or paid before its cards are up
// LOCAL ONLY (it feeds the deck).   node tools/casino/e2e/poker-fixes.mjs local [--base URL] [--engine chromium] [--part lay,runout] [--shots DIR]
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { config, makeUser, cleanup, session, rpcAs, signInFast, log } from './lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
cfg.teamBase = Number(arg('--team-base', 4400));
const PARTS = arg('--part', 'lay,runout,leave,topup,vp').split(','), SHOTS = arg('--shots');
const DB = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql], { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const rec = (ok, what, detail = '') => { ok ? pass++ : fail++; log(ok ? 'PASS' : 'FAIL', what, typeof detail === 'string' ? detail : JSON.stringify(detail)); };

// the next 52-card shuffles come from test_deck, then it's random again
psql(`create table if not exists test_deck (id serial, d int[], used bool default false);
do $x$ begin if to_regprocedure('public.test_shuffle(int)') is null then alter function public.casino_shuffle(int) rename to test_shuffle; end if; end $x$;
create or replace function public.casino_shuffle(p_n integer) returns integer[] language plpgsql security definer set search_path to 'public' as $f$
declare r record; begin
  if p_n = 52 then
    select * into r from test_deck where not used order by id limit 1 for update skip locked;
    if r.id is not null then update test_deck set used = true where id = r.id;
      return r.d || array(select c from generate_series(0, 51) c where c <> all(r.d) order by random()); end if;
  end if;
  return public.test_shuffle(p_n); end $f$;`);
const deck = d => psql(`update test_deck set used = true; insert into test_deck (d) values (array[${d}])`);
// 'AS' -> 0..51 (A = 0, suits S H D C)
const card = t => 'A23456789TJQK'.indexOf(t[0]) + 13 * 'SHDC'.indexOf(t[1]);
const cards = s => s.split(' ').map(card);

const browser = await (arg('--engine') === 'chromium' ? chromium : webkit).launch({ headless: true });
let n = 0;
async function open(w, h, hash, balance = 50000) {
  const u = await makeUser(cfg, ++n);
  u.s = await session(cfg, u);
  await rpcAs(cfg, u.s, 'casino_enter');
  psql(`update casino_wallets set balance = ${balance} where user_id = '${u.id}'`);
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.errs = []; page.on('pageerror', e => page.errs.push(e.message));
  await signInFast(cfg, page, u);
  await page.goto(`${cfg.base}casino.html#${hash}`);
  await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 20000 });
  await sleep(1200);
  await page.evaluate(() => { document.querySelectorAll('.cv-modal,.czl,.czd-takeover,.czo-pop').forEach(m => m.remove()); document.body.style.overflow = ''; });
  page.u = u; page.id = t => page.getByTestId(t);
  return page;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
// every change of what fn returns, sampled in the page
const watch = (page, fn) => page.evaluate(f => { const g = eval(`(${f})`); let last = ''; window.__w = []; clearInterval(window.__wi); window.__wi = setInterval(() => { const v = g(), s = JSON.stringify(v); if (s !== last) { last = s; window.__w.push(v); } }, 40); }, fn.toString());
const seen = page => page.evaluate(() => { clearInterval(window.__wi); return window.__w; });
async function sit(page, bots) {
  await page.id(`holdem-bots-${bots}`).tap();
  await page.id('holdem-solo').tap();
  await page.id('holdem-stand').waitFor({ timeout: 10000 });
}
// All in fills in the amount, the brass button plays it
const shove = async page => { await page.id('holdem-allin').tap(); await page.locator('.che-raise').tap(); };
const myTurn = page => page.id('holdem-fold').waitFor({ timeout: 40000 });
const UNDER = () => {
  const t = s => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim();
  return { up: document.querySelectorAll('.che-board .che-card:not(.bk)').length, hand: t('.che-meinfo'), bar: t('.che-bar'), foot: t('.che-foot'), result: t('.che-result') };
};
// heads up I'm in seat 1 with the button: the bot (big blind) is dealt first
const headsUp = (mine, bots, board) => { const m = cards(mine), b = cards(bots), x = cards(board); const rest = [...Array(52).keys()].filter(c => ![...m, ...b, ...x].includes(c)); return [b[0], m[0], b[1], m[1], rest[0], x[0], x[1], x[2], rest[1], x[3], rest[2], x[4]]; };

const part = {
  async lay() {
    for (const [w, h] of [[390, 844], [390, 664], [375, 629]]) {
      const page = await open(w, h, 'poker/holdem');
      await sit(page, 3); await myTurn(page); await sleep(1500);
      await shot(page, `lay-${w}x${h}`);
      const m = await page.evaluate(() => { const R = s => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && [Math.round(r.top), Math.round(r.bottom)]; };
        return { y: Math.round(scrollY), tabs: R('.cz-tabs'), felt: R('.che-wrap'), me: R('.che-hole'), fold: R('[data-testid="holdem-fold"]'), wide: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('.che-bar button')].filter(b => b.getBoundingClientRect().height < 44).length }; });
      rec(m.fold[1] <= h && m.me[0] >= m.tabs[1] && m.me[1] <= m.fold[0], `[${w}x${h}] my cards and Fold / Call / Raise are on screen`, m);
      rec(m.wide <= 0 && !m.small, `[${w}x${h}] nothing sticks out, every button is 44 px`, m);
      rec(!page.errs.length, `[${w}x${h}] no page errors`, page.errs);
      await page.context().close();
    }
  },
  async runout() {
    // aces against kings, the bot calls a shove; a brick board, I win
    const page = await open(390, 844, 'poker/holdem');
    for (let i = 0; i < 12; i++) {
      deck(headsUp('AS AH', 'KS KH', '2D 7C 9S JD 3H'));
      if (i) { await page.id('holdem-stand').tap(); await page.id('holdem-solo').waitFor({ timeout: 20000 }); }
      await sit(page, 1); await myTurn(page);
      await watch(page, UNDER);
      await shove(page);
      await page.waitForFunction(() => document.querySelector('.che-result')?.innerText.trim(), null, { timeout: 40000 });
      await sleep(300);
      const w = await seen(page);
      if (w.at(-1).up < 5) continue;   // the bot folded: again
      const early = w.filter(x => !x.result && /buy in|Stand up \(|won/i.test(`${x.bar} ${x.foot}`) && /All in|Dealing/.test(w[0].bar + x.bar) === true);
      const out = w.filter(x => /Dealing it out/.test(x.bar));
      rec(out.length > 0 && out.every(x => x.foot.toLowerCase().includes('stand up') && !/\(/.test(x.foot)), 'the run-out: no buy-in form, no amount on Stand up', out.slice(0, 3));
      rec(!early.length, 'nothing under the felt before the result line', early.slice(0, 2));
      rec(/You won/.test(w.at(-1).result), 'then the result', w.at(-1).result);
      await page.context().close();
      return;
    }
    rec(false, 'the bot never called with kings');
  },
  async leave() {
    const page = await open(390, 844, 'poker/holdem');
    for (let i = 0; i < 12; i++) {
      deck(headsUp('AS AH', 'KS KH', '2D 7C 9S JD 3H'));
      await sit(page, 1); await myTurn(page);
      await shove(page);
      // the bot thinks for 4 seconds, so there's time to tap
      psql(`update casino_tables set phase_at = now() + interval '4 seconds' where phase = 'preflop' and id = (select table_id from casino_seats where user_id = '${page.u.id}' and left_at is null)`);
      await page.locator('.che-foot', { hasText: /after this hand/i }).waitFor({ timeout: 3000 }).catch(() => {});
      const label = await page.id('holdem-stand').innerText();
      if (/after this hand/i.test(label)) {   // still thinking: I'm all in
        rec(true, 'all in, the button says what it does', label);
        await watch(page, UNDER);
        await page.id('holdem-stand').tap();
        await page.id('holdem-solo').waitFor({ timeout: 60000 });
        const w = await seen(page), res = w.filter(x => x.result && !/^$/.test(x.result));
        if (!w.some(x => x.up === 5)) continue;   // folded round: no show to see
        rec(res.some(x => /won/.test(x.result)), 'the result is seen before the lobby', res.at(-1) || w.at(-1));
        const [bal, open_] = psql(`select w.balance || '|' || (select count(*) from casino_seats s where s.user_id = w.user_id and s.left_at is null) from casino_wallets w where user_id = '${page.u.id}'`).split('|');
        rec(Number(bal) > 50000 && open_ === '0', 'and the chips are home', bal);
        await page.context().close();
        return;
      }
      await page.waitForFunction(() => /\(/.test(document.querySelector('.che-foot')?.innerText || ''), null, { timeout: 40000 });
      await page.id('holdem-stand').tap(); await page.id('holdem-solo').waitFor({ timeout: 20000 });
    }
    rec(false, 'never got to stand up while all in');
  },
  async topup() {
    const page = await open(390, 844, 'poker/holdem');
    await sit(page, 1); await myTurn(page);
    const hand = await page.id('holdem-hand-no').innerText();
    await page.id('holdem-topup').tap();
    rec(/after this hand/i.test(await page.id('holdem-topup').innerText()) && await page.id('holdem-fold').isVisible(), 'asked for mid-hand: it waits, my buttons stay');
    await page.id('holdem-fold').tap();
    await page.id('holdem-buyin-amount').waitFor({ timeout: 15000 });
    await page.id('holdem-buyin-amount').fill('1234');
    await sleep(9000);
    rec(await page.id('holdem-buyin-amount').inputValue() === '1234' && await page.id('holdem-hand-no').innerText() === hand, 'nine seconds later the form and my amount are still there, no new hand');
    await page.id('holdem-buyin-go').tap(); await sleep(500);
    if (await page.id('holdem-buyin-go').isVisible()) await page.id('holdem-buyin-go').tap().catch(() => {});
    await page.waitForFunction(h => document.querySelector('[data-testid="holdem-hand-no"]').innerText !== h, hand, { timeout: 15000 });
    const r = Number(psql(`select riding from casino_seats where user_id = '${page.u.id}' and left_at is null`));
    rec(r > 3000 && r <= 3234, 'the top up is on the table and the next hand is out', String(r));
    rec(!page.errs.length, 'no page errors', page.errs);
    await page.context().close();
  },
  async vp() {
    const page = await open(390, 844, 'poker/vp');
    await page.id('vp-coins-3').tap();
    const b3 = await page.id('vp-bet-amount').inputValue();
    await page.id('vp-coins-5').tap();
    const b5 = await page.id('vp-bet-amount').inputValue();
    rec(b3 === '99' && b5 === '100', '3 coins fits the bet, 5 brings it back', `${b3}, ${b5}`);
    // K K 3 7 9, hold the kings, draw 9 9 9: a full house
    const LOOK = () => { const t = s => (document.querySelector(s)?.innerText || '').trim(); const vis = s => !!document.querySelector(s)?.getClientRects().length;
      return { hand: t('.cpk-hand'), lit: document.querySelectorAll('.cpk-pay .cpk-on').length, result: t('[data-testid="vp-result"]'), collect: vis('[data-testid="vp-collect"]') }; };
    for (const [holds, d] of [[[0, 1], 'KS KH 3S 7S 9S 9H 9D 9C 2S 4S']]) {
      deck(cards(d));
      const t0 = Date.now(); await watch(page, LOOK);
      await page.id('vp-deal').tap();
      await page.waitForFunction(() => document.querySelectorAll('.cpk-pay .cpk-on').length === 1, null, { timeout: 8000 });
      const a = await seen(page), ms = Date.now() - t0;
      rec(!a.some(x => x.hand && !x.lit) && ms > 700, 'the deal: the pair is named with its row, after the cards', `${ms} ms`);
      for (const i of holds) await page.id(`vp-card-${i}`).tap();
      await watch(page, LOOK); const t1 = Date.now();
      await page.id('vp-draw').tap();
      await page.waitForFunction(() => /\+/.test(document.querySelector('[data-testid="vp-result"]')?.innerText || ''), null, { timeout: 10000 });
      const w = await seen(page);
      const early = w.filter(x => !x.result && (x.collect || x.lit || x.hand));
      rec(!early.filter(x => !/jacks/i.test(x.hand)).length, 'the draw: nothing names it, lights it or offers Collect before the result', { ms: Date.now() - t1, early: early.slice(0, 3), end: w.at(-1) });
    }
    rec(!page.errs.length, 'no page errors', page.errs);
    await page.context().close();
  },
};
try {
  for (const p of PARTS) { log('---', p); try { await part[p](); } catch (e) { rec(false, `${p} stopped`, e.message.split('\n').slice(0, 3).join(' ')); } }
} finally {
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
console.log(`\n${pass} passed, ${fail} failed (local)`);
process.exit(fail ? 1 : 0);
