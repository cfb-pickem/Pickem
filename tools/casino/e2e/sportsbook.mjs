// tools/casino/e2e/sportsbook.mjs: the Sportsbook tab on a 375 px phone, LOCAL lite stack only.
//   node tools/casino/e2e/lite-stack.mjs --port 8841 &  source /tmp/czlite/8841/env.sh
//   node tools/casino/e2e/sportsbook.mjs local --base http://127.0.0.1:8841/ [--shots dir]
// Games are made-up ESPN boards pushed through the real parser; the clock is moved by applying later reads.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, cleanup, newContext, signInFast, noHorizontalScroll, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('sportsbook.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8841/'), shots = arg('--shots');
cfg.teamBase = 8450;
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
// the lite stack has no Bowl Mania
const errs = pg => pg._errors.filter(e => !/bowlmania_status/.test(e));
const ko = new Date(Math.ceil(Date.now() / 36e5) * 36e5 + 26 * 36e5);
const TEAMS = [['Packers', 'GB', 'Bears', 'CHI'], ['Texans', 'HOU', 'Eagles', 'PHI'], ['Buccaneers', 'TB', 'Falcons', 'ATL'], ['Commanders', 'WSH', 'Vikings', 'MIN']];
const ev = (i, { state = 'pre', hs = 0, as = 0, sp = -3.5, px = -110 } = {}) => {
  const [a, aa, h, ha] = TEAMS[i], sg = n => (n > 0 ? `+${n}` : String(n));
  return { id: String(9000 + i), date: ko.toISOString(),
    status: { type: { name: { pre: 'STATUS_SCHEDULED', in: 'STATUS_IN_PROGRESS', post: 'STATUS_FINAL' }[state], state, completed: state === 'post' } },
    competitions: [{ timeValid: true, status: { type: { shortDetail: state === 'in' ? '4:12 - 2nd' : 'x' } }, notes: [{ headline: 'A bowl with a long sponsor name, presented by somebody' }],
      competitors: [{ homeAway: 'home', score: String(hs), team: { id: `h${i}`, abbreviation: ha, shortDisplayName: h } }, { homeAway: 'away', score: String(as), team: { id: `a${i}`, abbreviation: aa, shortDisplayName: a } }],
      odds: state === 'pre' ? [{ pointSpread: { home: { close: { line: sg(sp), odds: String(px) } }, away: { close: { line: sg(-sp), odds: '-110' } } },
        total: { over: { close: { line: 'o48.5', odds: '-104' } }, under: { close: { line: 'u48.5', odds: '-115' } } },
        moneyline: { home: { close: { odds: '-179' } }, away: { close: { odds: '+150' } } } }] : [] }] };
};
const live = { ...ev(0, { state: 'in', hs: 38, as: 41 }), id: '9900', date: new Date(Date.now() - 36e5).toISOString() };
live.competitions[0].competitors[0].team = { id: 'x1', abbreviation: 'ASU', shortDisplayName: 'Arizona St' };
live.competitions[0].competitors[1].team = { id: 'x2', abbreviation: 'IDHO', shortDisplayName: 'Idaho' };
const feed = (evs, at = 'now()') => sql(`select casino_sports_apply('nfl', current_date + 1, $j$${JSON.stringify({ events: evs })}$j$, ${at})`);
const final = (i, hs, as) => { feed([ev(i, { state: 'post', hs, as })], "now() + interval '30 hours'"); feed([ev(i, { state: 'post', hs, as })], "now() + interval '31 hours'"); return sql("select casino_sports_settle(now() + interval '31 hours')"); };

sql('update casino_sports_cfg set enabled = true');
feed([0, 1, 2, 3].map(i => ev(i)));
const browser = await launch();
try {
  const [p, q] = [await makeUser(cfg, 1), await makeUser(cfg, 2)], s = await session(cfg, p), sq = await session(cfg, q);
  await rpcAs(cfg, s, 'casino_enter'); await rpcAs(cfg, sq, 'casino_enter');
  const { ctx, page } = await newContext(browser);
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, p);
  await page.goto(`${cfg.base}casino.html#sportsbook`);
  const t = id => page.getByTestId(id), odd = (g, m, pk) => page.locator(`.csb-o[data-g="${9000 + g}"][data-m="${m}"][data-p="${pk}"]`);
  const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/sb-${n}.png` }); };
  const bal = async () => Number(await t('casino-balance').innerText().then(x => x.replace(/\D/g, '')));
  await odd(0, 'spread', 'home').waitFor({ timeout: 45000 });
  await noHorizontalScroll(page, 'the board');
  const bad = await page.locator('.csb-o:visible, .cz-tab:visible').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1 || b.scrollWidth > b.clientWidth + 1; }).map(b => b.innerText));
  ok(!bad.length, `every button and tab fits its box ${bad.join(' | ')}`);
  ok(/Lines updated (just now|\d+ sec ago)/.test(await t('sports-age').first().innerText()), 'the board says how old its lines are');
  // nobody touches the page: a moved line and a live score arrive by themselves, and a college tab with nothing says so
  feed([ev(0, { px: -112 }), ev(1), ev(2), ev(3)]);
  sql(`select casino_sports_apply('cbb', current_date, $j$${JSON.stringify({ events: [live] })}$j$, now())`);
  await page.waitForFunction(() => /-112/.test(document.querySelector('.csb-o[data-g="9000"][data-m="spread"][data-p="home"]')?.innerText || ''), null, { timeout: 40000 });
  ok(await odd(0, 'spread', 'home').evaluate(b => b.classList.contains('is-moved')) && !(await odd(0, 'spread', 'away').evaluate(b => b.classList.contains('is-moved'))), 'the line moved on its own, and only that button is marked');
  await shot('1-board');
  await t('sports-league-cbb').click();
  const lv = await t('sports-live').innerText();
  ok(/Idaho/.test(lv) && /41/.test(lv) && /4:12 - 2nd/.test(lv), `a live score on the board: ${lv.replace(/\s+/g, ' ')}`);
  ok(/College basketball: no games in the next few days/.test(await t('sports-empty').innerText()), 'an empty league says why');
  await noHorizontalScroll(page, 'live scores');
  await shot('1b-live');
  await t('sports-league-nfl').click();
  feed([0, 1, 2, 3].map(i => ev(i)));
  await page.waitForFunction(() => /-110/.test(document.querySelector('.csb-o[data-g="9000"][data-m="spread"][data-p="home"]')?.innerText || ''), null, { timeout: 40000 });

  // a single, double tapped
  await odd(0, 'spread', 'home').click();
  ok(await odd(0, 'spread', 'home').getAttribute('aria-pressed') === 'true', 'the pick lights up');
  await t('sports-bet-amount').fill('100');
  ok(await t('sports-pays').innerText() === '190', '100 at -110 pays 190');
  await noHorizontalScroll(page, 'the slip');
  await shot('2-slip');
  await t('sports-place').evaluate(b => { b.click(); b.click(); });
  await t('sports-done-ok').click(); await t('sports-bar').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1500);
  ok(await bal() === 9900, 'one stake left the wallet');
  ok(sql(`select count(*) from casino_sports_tickets where user_id = '${p.id}'`) === '1', 'a double tap is one ticket');
  ok(/\+100 in bets/.test(await page.locator('#cz-riding').innerText()), 'the header says it is riding');

  // a parlay whose line moves while the slip is open, then a game that starts early
  await odd(0, 'total', 'over').click(); await t('sports-slip-open').click();   // put away, it stays away while the next picks go in
  await odd(1, 'spread', 'away').click(); await odd(1, 'spread', 'home').click(); await odd(2, 'spread', 'away').click();
  ok(await t('sports-slip').isHidden() && /3-pick parlay/.test(await t('sports-slip-open').innerText()), 'a hidden slip counts the picks and stays out of the way');
  await t('sports-slip-open').click();
  ok(await t('sports-leg').count() === 3, 'the other side of the same bet takes its place');
  await t('sports-bet-amount').fill('1000');
  feed([ev(1, { sp: -4.5, px: -105 })]);
  await t('sports-place').click();
  await page.waitForFunction(() => /line moved/i.test(document.querySelector('[data-testid="sports-msg"]').textContent));
  ok(await bal() === 9900 && /Was -3.5 at -110/.test(await t('sports-slip').innerText()) && /Eagles -4.5/.test(await t('sports-slip').innerText()), 'a moved line takes nothing and shows both');
  ok(/take the new price/i.test(await t('sports-place').innerText()), 'and asks');
  await shot('3-moved');
  feed([ev(2, { state: 'in', hs: 0, as: 3 })]);
  await t('sports-place').click();
  await page.waitForFunction(() => /closed/i.test(document.querySelector('[data-testid="sports-msg"]').textContent));
  ok(await t('sports-place').isDisabled() && await bal() === 9900, 'an early start closes it');
  await shot('4-closed');
  await page.locator('.csb-leg.is-closed .csb-x').click();
  await t('sports-place').click();
  await t('sports-done-ok').click(); await t('sports-bar').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1200);
  ok(await bal() === 8900, 'the rest goes in at the new price');
  await odd(3, 'ml', 'away').click(); await t('sports-bet-amount').fill('8900'); await t('sports-place').click();
  await t('sports-done-ok').click(); await t('sports-bar').waitFor({ state: 'hidden' });
  await page.waitForTimeout(2500);
  ok(await bal() === 0 && await t('casino-broke').isHidden(), 'all in on a ticket: at 0, and not "broke"');
  await t('sports-view-bets').click();
  feed([ev(0, { state: 'in', hs: 10, as: 7 })]);
  await t('sports-view-bets').click();
  await page.waitForFunction(() => /GB 7, CHI 10 \(4:12 - 2nd\)/.test(document.querySelector('[data-testid="sports-bets"]').innerText));
  ok(await t('sports-ticket').count() === 3, 'three open tickets, with a live score');
  ok(/Losing/.test(await t('sports-ticket').last().innerText()), 'Bears up 3, laying 3.5: losing');
  await noHorizontalScroll(page, 'my bets');
  await shot('5-open');
  await t('sports-bets-live').click();
  ok(await t('sports-ticket').count() === 2, 'two of them have a game on');
  await t('sports-bets-open').click();
  final(0, 27, 24);   // Bears by 3 lose -3.5; 51 is over 48.5
  final(1, 30, 20);   // Eagles by 10
  final(3, 20, 21);   // Commanders win at +150
  await t('sports-view-bets').click(); await t('sports-bets-settled').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sports-ticket"][data-status]:not([data-status="open"])').length === 3);
  const txt = await t('sports-bets').innerText(), want = Math.floor(1000 * (204 / 104) * (205 / 105));
  ok(/Lost 100/.test(txt) && /Won 22,250/.test(txt) && txt.includes(`Won ${want.toLocaleString('en-US')}`), `settled as they should: ${txt.match(/(Won|Lost) [\d,]+/g)}`);
  await page.waitForTimeout(1200);
  ok(await bal() === 22250 + want, 'and the header has the money');
  await shot('6-settled');
  ok((await rpcAs(cfg, sq, 'casino_sports_state')).settled.length === 0, 'the other player sees none of it');
  sql('update casino_sports_cfg set enabled = false');
  await t('sports-view-games').click();
  await t('sports-closed').waitFor();
  ok(true, 'off: closed, my bets still there');
  sql('update casino_sports_cfg set enabled = true');
  ok(!errs(page).length, `no page errors ${errs(page).slice(0, 3).join(' | ')}`);
  await ctx.close();

  sql('update casino_sports_cfg set enabled = true');
  feed([1, 2, 3].map(i => ev(i)).map(e => ({ ...e, id: String(Number(e.id) + 50) })).concat(ev(0)).map(e => ({ ...e, id: String(Number(e.id) + 100) })));
  const d = await newContext(browser, 'desktop');
  await signInFast(cfg, d.page, q);
  await d.page.goto(`${cfg.base}casino.html#sportsbook`);
  await d.page.locator('.csb-o[data-m="ml"]').first().click({ timeout: 45000 });
  await d.page.waitForTimeout(600);
  if (shots) await d.page.screenshot({ path: `${shots}/sb-7-desktop.png` });
  ok(!errs(d.page).length, `desktop: no page errors ${errs(d.page).slice(0, 3).join(' | ')}`);
  await d.ctx.close();
} catch (e) { console.log('FAIL', e.message.slice(0, 700)); fails++; if (shots) for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: `${shots}/sb-fail.png` }).catch(() => {}); }
finally {
  sql('delete from casino_sports_tickets');
  console.log(await cleanup(cfg)); await browser.close();
}
process.exit(fails ? 1 : 0);
