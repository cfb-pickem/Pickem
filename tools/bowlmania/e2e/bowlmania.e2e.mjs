// tools/bowlmania/e2e/bowlmania.e2e.mjs: Bowl Mania on an iPhone, end to end. LOCAL ONLY.
//
//   supabase start --workdir /tmp/bowlmania-local && tools/bowlmania/e2e/local-setup.sh
//   (cd /tmp/bowlmania-site && python3 -m http.server 8791) &
//   node tools/bowlmania/e2e/bowlmania.e2e.mjs [--shots DIR]
//
// Join (buy-in notice, opt-in), pick, change a pick, lock at kickoff (UI + server), picks hidden
// until kickoff, grading against the frozen spread, standings + max wins, tiebreak 1 (casino
// balance, live), the end (snapshot + coin flip, seed shown), no paid toggle anywhere, the
// eliminated nudge, the playoff strip, no sideways scroll. Every test user is removed afterwards.
// (12-13: needs the local Docker stack; the no-stack iPhone check is ats-mobile.sh.)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { config, makeUser, cleanup, session, rpcAs, launch, signInFast, noHorizontalScroll, VIEWPORTS, log } from '../../casino/e2e/lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
process.env.CASINO_LOCAL_WORKDIR = process.env.CASINO_LOCAL_WORKDIR || '/tmp/bowlmania-local';
const cfg = config('local', arg('--base', 'http://127.0.0.1:8791/'));
cfg.teamBase = Number(arg('--team-base', 4400 + (Date.now() % 500)));
const PG = process.env.BM_PG || 'postgresql://postgres:postgres@127.0.0.1:58622/postgres';
if (!/127\.0\.0\.1|localhost/.test(cfg.api + PG)) throw new Error('local only');
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };

// A season of its own per run, so reruns never meet an earlier run's final, and newer than any
// season already in the stack: the board shows the newest one (bowlmania_season()).
const S = Math.max(20000 + Math.floor(Date.now() / 1000) % 70000,
  Number(psql('select coalesce(max(season), 0) from public.bowlmania_games')) + 1);
const id = n => S * 100 + n;
const ct = mins => `(now() at time zone 'America/Chicago') + interval '${mins} minutes'`;

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

function seed() {
  // id(1) Buffalo-North Texas tomorrow; id(2) Mayo bowl in 2 days; id(3) Potato bowl in 3 h (we lock it);
  // id(4) a bowl with no matchup yet; id(9) a CFP game (playoff strip only).
  psql(`insert into public.teams (team_id, team_name) values (${S}, 'Seeded ${S}') on conflict do nothing;
    insert into public.playoffs values (${S}, ${S}, 1, 'e2e') on conflict do nothing;
    insert into public.all_games ("GameId", cfb_season, week, "Start (CT)", "Away", "Home", line) values
      (${id(1)}, ${S}, 16, ${ct(1440)}, 'Buffalo', 'North Texas', -11.5),
      (${id(2)}, ${S}, 17, ${ct(2880)}, 'Illinois', 'North Carolina', 6.5),
      (${id(3)}, ${S}, 16, ${ct(180)}, 'Western Michigan', 'Texas State', -2.5),
      (${id(9)}, ${S}, 16, ${ct(600)}, 'Indiana', 'BYU', -1.5);
    insert into public.bowlmania_games (game_id, season, bowl, kind, start_ct, away, home) values
      (${id(1)}, ${S}, 'Frisco Football Classic', 'bowl', ${ct(1440)}, 'Buffalo', 'North Texas'),
      (${id(2)}, ${S}, 'Duke''s Mayo Bowl', 'bowl', ${ct(2880)}, 'Illinois', 'North Carolina'),
      (${id(3)}, ${S}, 'Famous Idaho Potato Bowl', 'bowl', ${ct(180)}, 'Western Michigan', 'Texas State'),
      (${id(4)}, ${S}, 'AutoZone Liberty Bowl', 'bowl', ${ct(5000)}, null, null),
      (${id(9)}, ${S}, 'College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl', 'cfp', ${ct(600)}, 'Indiana', 'BYU');`);
}

async function open(browser, u, path = 'bowlmania.html') {
  const ctx = await browser.newContext({ ...VIEWPORTS.iphone });
  const page = await ctx.newPage();
  page._errors = [];
  page.on('pageerror', e => page._errors.push(String(e)));
  page.on('console', m => {
    if (m.type() !== 'error' || !/bowlmania/.test(page.url())) return;
    const loc = m.location()?.url || '';
    if (/status of 400/.test(m.text()) && /rpc\/bowlmania_/.test(loc)) return;   // a refusal we asked for
    if (/rest\/v1\/(picks|all_games|teams)|rpc\/(casino_status|picky)/.test(loc)) return;  // the nav's own reads on the bare mirror
    page._errors.push(m.text() + (loc ? ` (${loc})` : ''));
  });
  if (u) await signInFast(cfg, page, u);
  await page.goto(cfg.base + path);
  if (path.startsWith('bowlmania')) await page.locator('#bm-app').waitFor({ state: 'visible', timeout: 15000 });
  return { ctx, page };
}
const cardOf = (page, n) => page.locator(`[data-testid="bm-game"][data-game="${id(n)}"]`);
const row = (page, u) => page.locator(`[data-testid="bm-standing"][data-team="${u.team_id}"]`);

const browser = await launch();
try {
  seed();
  log('season', S);
  const A = await makeUser(cfg, 1), B = await makeUser(cfg, 2), D = await makeUser(cfg, 4);
  const C = await makeUser(cfg, 3, 'commish');
  const sA = await session(cfg, A), sB = await session(cfg, B), sC = await session(cfg, C);
  psql(`insert into public.casino_wallets (user_id, balance) values ('${A.id}', 5000), ('${B.id}', 5000) on conflict (user_id) do update set balance = excluded.balance`);

  await step('signed out: the page reads, the buy-in notice shows, joining needs a sign-in', async () => {
    const { ctx, page } = await open(browser, null);
    must((await page.getByTestId('bm-buyin').textContent()).includes('$30 buy-in, pay Clam before joining, winner take all.'), 'notice');
    await page.getByTestId('bm-signin').waitFor();
    must(await page.locator('[data-testid="bm-game"]').count() === 4, 'four bowls (CFP left out)');
    must(await page.locator('[data-testid="bm-pick"]:enabled').count() === 0, 'no pick buttons signed out');
    await noHorizontalScroll(page, 'signed out');
    await ctx.close();
  });

  const pa = await open(browser, A);

  await step('A (eliminated) gets the nudge on the leaderboard', async () => {
    const { ctx, page } = await open(browser, A, 'index.html');
    await page.getByTestId('bm-nudge').waitFor({ timeout: 15000 });
    must(/You're out of the playoffs\. Get back in it/.test(await page.getByTestId('bm-nudge').textContent()), 'nudge text');
    await shot(page, 'nudge');
    await page.getByTestId('bm-nudge').click();
    await page.waitForURL(/bowlmania\.html/);
    await ctx.close();
  });

  await step('A is not signed up until they join; Join waits for the $30 box', async () => {
    must(!(await rpcAs(cfg, sA, 'bowlmania_status')).entered, 'not entered');
    await pa.page.getByTestId('bm-joinbox').waitFor();
    must(await pa.page.getByTestId('bm-join').isDisabled(), 'join disabled before ack');
    must(await pa.page.locator('[data-testid="bm-pick"]:enabled').count() === 0, 'cannot pick before joining');
    await shot(pa.page, 'join');
    await pa.page.getByTestId('bm-ack').check();
    await pa.page.getByTestId('bm-join').click();
    await pa.page.getByTestId('bm-entered').waitFor();
    must((await pa.page.getByTestId('bm-entrants').textContent()).trim() === '1', 'one entrant');
  });

  await step('A picks, changes a pick, and the server has it', async () => {
    await cardOf(pa.page, 1).locator('[data-team="Buffalo"]').click();
    await pa.page.waitForFunction(n => document.querySelector(`[data-game="${n}"] [data-team="Buffalo"]`)?.getAttribute('aria-pressed') === 'true', id(1));
    await cardOf(pa.page, 1).locator('[data-team="North Texas"]').click();
    await pa.page.waitForFunction(n => document.querySelector(`[data-game="${n}"] [data-team="North Texas"]`)?.getAttribute('aria-pressed') === 'true', id(1));
    await cardOf(pa.page, 3).locator('[data-team="Texas State"]').click();
    await pa.page.waitForFunction(n => document.querySelector(`[data-game="${n}"] [data-team="Texas State"]`)?.getAttribute('aria-pressed') === 'true', id(3));
    const me = (await rpcAs(cfg, sA, 'bowlmania_board')).entries.find(e => e.is_me);
    must(me.picks[id(1)] === 'North Texas' && me.picks[id(3)] === 'Texas State', JSON.stringify(me.picks));
    must(await cardOf(pa.page, 4).locator('[data-testid="bm-pick"]:enabled').count() === 0, 'TBD matchup not pickable');
    await shot(pa.page, 'picked');
  });

  await step('B joins; A\'s picks stay hidden from B until kickoff', async () => {
    await rpcAs(cfg, sB, 'bowlmania_join', { p_ack: true });
    await rpcAs(cfg, sB, 'bowlmania_pick', { p_game_id: id(1), p_pick: 'Buffalo' });
    await rpcAs(cfg, sB, 'bowlmania_pick', { p_game_id: id(3), p_pick: 'Western Michigan' });
    const a = (await rpcAs(cfg, sB, 'bowlmania_board')).entries.find(e => e.team_id === A.team_id);
    must(Object.keys(a.picks).length === 0, 'B sees none of A\'s open picks: ' + JSON.stringify(a.picks));
    const direct = await rpcAs(cfg, sB, 'bowlmania_board');
    must(direct.entries.every(e => !('paid' in e)), 'no paid flag on the board');
  });

  await step('kickoff locks the game: UI disables it, the server refuses, the pick is revealed', async () => {
    psql(`update public.all_games set "Start (CT)" = ${ct(-1)} where "GameId" = ${id(3)}`);
    await pa.page.reload();
    await pa.page.locator('#bm-app').waitFor({ state: 'visible' });
    must(await cardOf(pa.page, 3).getAttribute('data-state') === 'locked', 'card state locked');
    await cardOf(pa.page, 3).getByTestId('bm-locked').waitFor();
    must(await cardOf(pa.page, 3).locator('[data-testid="bm-pick"]:enabled').count() === 0, 'buttons disabled');
    let refused = '';
    try { await rpcAs(cfg, sA, 'bowlmania_pick', { p_game_id: id(3), p_pick: 'Western Michigan' }); } catch (e) { refused = String(e.message); }
    must(/this game is locked/.test(refused), 'server refused: ' + refused);
    const a = (await rpcAs(cfg, sB, 'bowlmania_board')).entries.find(e => e.team_id === A.team_id);
    must(a.picks[id(3)] === 'Texas State' && !a.picks[id(1)], 'locked pick shown, open one hidden: ' + JSON.stringify(a.picks));
    await shot(pa.page, 'locked');
  });

  await step('a final grades against the frozen spread and the standings show W-L and max wins', async () => {
    // Texas State -2.5 wins 31-28: covers. A right, B wrong. The cron job freezes the line first.
    psql(`update public.all_games set "AwayPts" = 28, "HomePts" = 31, "Status" = 'final' where "GameId" = ${id(3)};
          select public.bowlmania_lock_lines();`);
    must((await cardOf(pa.page, 3).getByTestId('bm-spread').textContent()).includes('Texas State -2.5'), 'line shown');
    await pa.page.reload();
    await pa.page.locator('#bm-app').waitFor({ state: 'visible' });
    await cardOf(pa.page, 3).getByTestId('bm-final').waitFor();
    must(/You got it/.test(await cardOf(pa.page, 3).getByTestId('bm-final').textContent()), 'final chip');
    await shot(pa.page, 'final-card');
    await pa.page.getByTestId('bm-tab-standings').click();
    await pa.page.getByTestId('bm-standings').waitFor();
    must((await row(pa.page, A).getByTestId('bm-wl').textContent()).trim() === '1-0', 'A 1-0');
    must((await row(pa.page, B).getByTestId('bm-wl').textContent()).trim() === '0-1', 'B 0-1');
    const first = await pa.page.locator('[data-testid="bm-standing"]').first().getAttribute('data-team');
    must(Number(first) === A.team_id, 'A leads');
    // A: 1 + id(1) picked + id(2) open + id(4) open = 4 max; B: 0 + 3 = 3.
    const b = (await rpcAs(cfg, sA, 'bowlmania_board')).entries;
    must(b.find(e => e.team_id === A.team_id).max_wins === 4 && b.find(e => e.team_id === B.team_id).max_wins === 3, 'max wins');
    await row(pa.page, B).click();
    must(/Western Michigan/.test(await pa.page.locator('.bm-picks-row:not([hidden])').first().textContent()), 'B\'s revealed pick in the row');
    await shot(pa.page, 'standings');
    await noHorizontalScroll(pa.page, 'standings');
  });

  await step('tiebreak 1: tied on wins, the bigger casino balance ranks first (live)', async () => {
    // Buffalo +11.5 wins id(1) outright: B right, A wrong -> both 1-1.
    psql(`update public.all_games set "Start (CT)" = ${ct(-120)}, "AwayPts" = 30, "HomePts" = 20, "Status" = 'final' where "GameId" = ${id(1)};
          select public.bowlmania_lock_lines();`);
    psql(`update public.casino_wallets set balance = 9000 where user_id = '${B.id}'`);
    const e = (await rpcAs(cfg, sA, 'bowlmania_board')).entries;
    must(e[0].team_id === B.team_id && e[0].wins === 1 && e[1].wins === 1, 'B first on balance: ' + JSON.stringify(e.map(x => [x.team_id, x.wins, x.balance])));
    psql(`update public.casino_wallets set balance = 5000 where user_id = '${B.id}'`);
    const t = (await rpcAs(cfg, sA, 'bowlmania_board')).entries;
    must(t[0].rank === t[1].rank, 'still tied before the flip');
  });

  await step('no payment tracking: nobody gets a paid toggle, the commissioner included', async () => {
    const pc = await open(browser, C);
    await pc.page.getByTestId('bm-tab-standings').click();
    await pc.page.getByTestId('bm-standings').waitFor();
    must(await pc.page.getByTestId('bm-paid-toggle').count() === 0, 'commissioner sees no paid toggle');
    await pc.ctx.close();
  });

  await step('the end: snapshot + coin flip once, seed shown, lowest hash wins', async () => {
    // Illinois -6.5 wins 21-14: covers.
    psql(`update public.all_games set "Start (CT)" = ${ct(-90)}, "AwayPts" = 21, "HomePts" = 14, "Status" = 'final' where "GameId" = ${id(2)};
          update public.bowlmania_games set void = true where game_id = ${id(4)};`);
    const r = JSON.parse(psql(`select public.bowlmania_finalize(${S})`));
    must(r.finalized, 'finalized: ' + JSON.stringify(r));
    const again = JSON.parse(psql(`select public.bowlmania_finalize(${S})`));
    must(again.already, 'second run is a no-op');
    // A: Texas State (W), North Texas (L), no Mayo pick -> 1. B: Buffalo (W), WMU (L) -> 1. Tied, both 5000.
    const b = await rpcAs(cfg, sA, 'bowlmania_board');
    const hash = t => createHash('sha256').update(`${b.final.seed}:${t}`).digest('hex');
    const want = [A, B].sort((x, y) => hash(x.team_id).localeCompare(hash(y.team_id)))[0];
    must(b.entries[0].team_id === want.team_id && b.entries[0].rank === 1 && b.entries[1].rank === 2, 'coin decides');
    must(b.entries.every(e => e.coin === hash(e.team_id)), 'coins are checkable');
    await pa.page.reload();
    await pa.page.locator('#bm-app').waitFor({ state: 'visible' });
    await pa.page.getByTestId('bm-champion').waitFor();
    await pa.page.getByTestId('bm-tab-standings').click();
    must((await pa.page.getByTestId('bm-tiebreak').textContent()).includes(b.final.seed), 'seed on the page');
    await shot(pa.page, 'final-standings');
  });

  await step('the playoff strip shows the CFP game in costume, not pickable', async () => {
    const strip = pa.page.getByTestId('bm-playoff');
    must(await strip.locator('[data-testid="bm-cfp"][data-theme="peach"]').count() === 1, 'peach card');
    must(await strip.locator('[data-testid="bm-pick"]').count() === 0, 'no picks in the strip');
  });

  await step('Make Picks: a CFP game\'s pick card gets Picky\'s costume strip, and its gag plays on tap', async () => {
    // picks.html's card markup (gameCardHtml), cut down; decorateCfpCards is what renderGameCards calls.
    const got = await pa.page.evaluate(async gid => {
      const host = document.createElement('div');
      host.innerHTML = `<div class="cfp-card game-card pick-game" data-game-id="${gid}"><div class="pick-body"><div class="pick-game-head"></div></div></div>
        <div class="cfp-card game-card pick-game" data-game-id="1"><div class="pick-body"></div></div>`;
      document.body.appendChild(host);
      const m = await import('./js/bowlmania/cfpCards.js');
      await m.decorateCfpCards(host);
      await m.decorateCfpCards(host);  // a re-render pass must not double it
      const strip = host.querySelector(`[data-game-id="${gid}"] .bm-cfp-strip`);
      strip?.querySelector('.bm-picky').click();
      const out = { n: host.querySelectorAll('.bm-cfp-strip').length, theme: strip?.dataset.theme,
        first: strip === host.querySelector(`[data-game-id="${gid}"] .pick-body`).firstElementChild,
        gag: strip?.classList.contains('is-gagging') };
      host.remove();
      return out;
    }, id(9));
    must(got.n === 1 && got.theme === 'peach' && got.first, JSON.stringify(got));
    must(got.gag, 'tap plays the gag');
  });

  await step('D (eliminated, never joined) is not in it; the joined player gets no nudge', async () => {
    const st = await rpcAs(cfg, await session(cfg, D), 'bowlmania_status');
    must(st.standing === 'eliminated' && !st.entered, JSON.stringify(st));
    must(!(await rpcAs(cfg, sA, 'bowlmania_board')).entries.some(e => e.team_id === D.team_id), 'D not listed');
  });

  await step('no page errors', async () => { must(pa.page._errors.length === 0, pa.page._errors.join('\n')); });
  await pa.ctx.close();
} finally {
  try { log(await cleanup(cfg)); } catch (e) { log('cleanup:', e.message); results.push(['FAIL', 'cleanup', String(e)]); }
  await browser.close();
}
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length - fails.length}/${results.length} passed`);
for (const f of fails) console.log('FAIL', f[1], '\n', f[2]);
process.exit(fails.length ? 1 : 0);
