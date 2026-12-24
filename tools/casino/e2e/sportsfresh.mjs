// tools/casino/e2e/sportsfresh.mjs: live prices never sit still without saying so. LOCAL lite stack only (see sportsbook.mjs for how to run).
// A pretend feed moves a game's clock every second. Five phones at once, each with its own kind of bad luck.
// It leaves its players in the stack, which is thrown away with it.
import { execFileSync } from 'node:child_process';
import { config, makeUser, session, rpcAs, newContext, signInFast, launch } from './lib.mjs';

if ((process.argv[2] || 'local') !== 'local') { console.error('sportsfresh.mjs is local only'); process.exit(2); }
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const cfg = config('local', arg('--base') || 'http://127.0.0.1:8841/'), shots = arg('--shots');
cfg.teamBase = 8500 + (Date.now() % 1000) * 10;   // players stay behind, so every run takes its own numbers
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}`); if (!cond) fails++; };
const sql = q => execFileSync('psql', [process.env.CASINO_PG_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-tA', '-c', q], { encoding: 'utf8' }).trim();
const ID = 980000 + Date.now() % 10000;
let n = 0;                                    // the clock on the card is the feed's own count: 9:59, 9:58, ...
const clock = k => `${9 - Math.floor(k / 60) % 10}:${String(59 - (k % 60)).padStart(2, '0')} - 3rd`;
const push = () => { n++; sql(`select casino_sports_live_push($j$${JSON.stringify({ note: 'e2e', games: [{ id: String(ID), age: 0, home_id: 'h', away_id: 'a', home: 21, away: 17, detail: clock(n), paused: null,
  ml: [0.60, 0.61], spread: [-3.5, 0.50, 0.52], total: [51.5, 0.48, 0.50] }] })}$j$)`); };
sql(`update casino_sports_cfg set enabled = true, live_enabled = true;
  insert into casino_sports_games (id, league, day, start_at, status, home_id, away_id, home, away, home_abbr, away_abbr, home_score, away_score, detail, read_at)
  values (${ID}, 'cfb', current_date, now() - interval '2 hours', 'in', 'h', 'a', 'New Mexico St', 'San Diego St', 'NMSU', 'SDSU', 21, 17, '9:59 - 3rd', now())`);
push();
const timer = setInterval(push, 1000);
const behind = text => { const m = /(\d+):(\d\d) - 3rd/.exec(text || ''); return m ? n - ((9 - m[1]) * 60 + 59 - m[2]) : 999; };   // seconds behind the feed

const browser = await launch();
async function phone(k, go) {
  const p = await makeUser(cfg, k), s = await session(cfg, p);
  await rpcAs(cfg, s, 'casino_enter');
  const { ctx, page } = await newContext(browser);
  page.setDefaultTimeout(15000);
  await signInFast(cfg, page, p);
  try { await go(page, p); } catch (e) { ok(false, `phone ${k}: ${e.message.slice(0, 200)}`); } finally { await ctx.close(); }
}
const ODDS = `.csb-o[data-live][data-g="${ID}"]`, STATE = /casino_sports_(live_)?state/;
const open = async page => { await page.goto(`${cfg.base}casino.html#sportsbook`); await page.locator(ODDS).first().waitFor({ timeout: 45000 }); };
const card = page => page.locator(`.csb-g[data-id="${ID}"]`).first().innerText();
/** The most seconds a text falls behind the feed over a stretch. */
async function worst(page, ms, read) { let w = 0; for (const end = Date.now() + ms; Date.now() < end;) { w = Math.max(w, behind(await read())); await page.waitForTimeout(250); } return w; }
try {
  await Promise.all([
    phone(1, async page => {
      await open(page); await page.waitForTimeout(5000);
      const w = await worst(page, 12000, () => card(page));
      ok(w <= 6, `nothing wrong: at most ${w} s behind the feed`);
    }),
    phone(2, async page => {                    // answers that never come: a dead spot, a phone that slept
      await open(page);
      let hung = 0;
      await page.route(STATE, r => (hung < 2 ? void hung++ : r.continue()));
      await page.waitForTimeout(30000);
      const b = behind(await card(page));
      ok(hung === 2 && b <= 8, `two answers that never come: ${b} s behind half a minute later`);
    }),
    phone(3, async page => {                    // a swipe up to another app: the finger's end is never reported
      await open(page);
      await page.locator(`.csb-g[data-id="${ID}"]`).first().dispatchEvent('pointerdown', { bubbles: true });
      await page.waitForTimeout(14000);
      const b = behind(await card(page));
      ok(b <= 12, `a finger that never lifts: ${b} s behind`);
    }),
    phone(4, async page => {                    // no signal at all
      await open(page);
      await page.route(STATE, r => r.abort());
      await page.waitForTimeout(24000);
      const t = await card(page), on = await page.locator(ODDS).count();
      ok(on === 0 && /connection/i.test(t), `no signal for 24 s: ${on} old prices offered, card ends "${t.replace(/\s+/g, ' ').slice(-60)}"`);
      if (shots) await page.screenshot({ path: `${shots}/sf-nosignal.png` });
      await page.unroute(STATE);
      await page.waitForTimeout(8000);
      ok(await page.locator(ODDS).count() > 0 && behind(await card(page)) <= 6, 'the signal is back: so are the prices');
    }),
    phone(5, async (page, p) => {               // My bets follows the game like the board does
      sql(`with t as (insert into casino_sports_tickets (user_id, key, stake, pays) values ('${p.id}', gen_random_uuid(), 100, 190) returning id)
        insert into casino_sports_legs (ticket_id, game_id, market, pick, line, price, kickoff, home_id, away_id) select id, ${ID}, 'ml', 'home', null, -110, now() - interval '2 hours', 'h', 'a' from t`);
      await open(page); await page.getByTestId('sports-view-bets').click(); await page.waitForTimeout(3000);
      const w = await worst(page, 20000, () => page.getByTestId('sports-ticket').first().innerText());
      ok(w <= 7, `My bets: at most ${w} s behind the feed`);
    }),
  ]);
} finally {
  clearInterval(timer); await browser.close();
  sql(`update casino_sports_games set status = 'final', result_since = now() - interval '4 hours' where id = ${ID}`);   // off the board for whoever runs next
}
process.exit(fails ? 1 : 0);
