// tools/casino/e2e/adv-access.mjs: who sees the casino, on every page, in a real browser (adversarial pass 2026-12-10).
//
//   node tools/casino/e2e/adv-access.mjs local [--team-base 2400]
//   node tools/casino/e2e/adv-access.mjs prod  [--team-base 9600] [--base URL]   (zz loser only)
//
// For each visitor (eliminated, playoff, seeded commissioner, no team, Picky-exhibition-only owner, two teams with one
// seeded, logged out) on desktop and iPhone 14: the nav's casino link on every page that has the nav (desktop bar and
// the mobile sheet), no casino link on the pages without it, casino.html itself (casino / the exact blocked line /
// sign-in redirect) and the server refusing the game RPCs. Plus odd sessions in localStorage, and the old tiebreaker
// blackjack staying dark (bj RPCs, the felt, the Make Picks nudge never flashing). Every user it makes is removed.
import { config, makeUser, created, cleanup, newContext, signInFast, session, rpcAs, launch, log, PHRASE, BLOCKED } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
const cfg = config(target, argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined);
cfg.teamBase = argv.includes('--team-base') ? Number(argv[argv.indexOf('--team-base') + 1]) : (target === 'local' ? 2400 : 9600);
const fails = [];
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };
const NAV_PAGES = ['index.html', 'picks.html', 'stats.html', 'cfb-genius.html', 'commissioner.html', 'signin.html', 'casino.html'];
const OTHER_PAGES = ['claim-team.html', 'reset.html', '404.html', 'tiebreakers.html'];

async function rest(method, path, body, token) {
  const key = token === undefined ? cfg.service : cfg.anon;
  const r = await fetch(cfg.api + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: key, Authorization: `Bearer ${token || key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' } });
  return { status: r.status, text: (await r.text()).slice(0, 200) };
}

async function casinoLinks(page, vp) {
  if (vp === 'desktop') return page.locator('#site-nav ul.md\\:flex a[href="./casino.html"]:visible').count();
  // commissioner.html disables every button on the page for non-commissioners, the hamburger included (reported);
  // count the sheet's links without opening it there.
  if (await page.locator('#nav-toggle').isDisabled()) return page.locator('#nav-mobile-menu a[href="./casino.html"]').count();
  await page.click('#nav-toggle');
  await page.waitForTimeout(350);
  const n = await page.locator('#nav-mobile-menu a[href="./casino.html"]:visible').count();
  await page.keyboard.press('Escape');
  return n;
}

async function stage() {
  const users = { loser: await makeUser(cfg, 1) };
  if (target !== 'local') return users;
  users.playoff = await makeUser(cfg, 2, 'playoff');
  users.commish = await makeUser(cfg, 3, 'commish');
  users.noteam = await makeUser(cfg, 4);
  await rest('PATCH', `/rest/v1/teams?team_id=eq.${cfg.teamBase + 4}`, { user_id: null });
  users.exhib = await makeUser(cfg, 5);
  await rest('PATCH', `/rest/v1/teams?team_id=eq.${cfg.teamBase + 5}`, { is_exhibition: true });
  users.twoteam = await makeUser(cfg, 6);
  const t2 = cfg.teamBase + 56;
  await rest('POST', '/rest/v1/teams', [{ team_id: t2, team_name: 'zz Casino Test 6b', user_id: users.twoteam.id, active: false, is_exhibition: false }]);
  created.teams.push(t2);
  await rest('POST', '/rest/v1/playoffs', [{ season: 2026, team_id: t2, seed: 66, source: 'e2e' }]);
  created.playoffs.push(t2);
  return users;
}

// Every league member with a team gets in (Charlie, 2026-12-12); no team / exhibition-only / signed out stay out.
const ALLOWED = { loser: true, commish: true, playoff: true, noteam: false, exhib: false, twoteam: true, out: false };

const b = await launch();
try {
  const users = await stage();
  for (const kind of [...Object.keys(users), 'out']) {
    for (const vp of ['desktop', 'iphone']) {
      const { ctx, page } = await newContext(b, vp);
      if (kind !== 'out') await signInFast(cfg, page, users[kind]);
      for (const p of NAV_PAGES) {
        await page.goto(cfg.base + p);
        await page.waitForSelector('#site-nav nav', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(700);
        if (!page.url().endsWith(p)) {  // signin.html moves a signed-in member on: let the next page draw its nav
          await page.waitForLoadState('load').catch(() => {});
          await page.waitForSelector('#site-nav nav', { timeout: 8000 }).catch(() => {});
          await page.waitForTimeout(700);
        }
        const at = page.url().split('/').pop();
        if (!(await page.locator('#site-nav nav').count())) {
          // signin.html sends a signed-in member with no team on to claim-team.html, which has no nav
          check(kind === 'noteam' && /claim-team/.test(at), `[${kind}/${vp}] ${p}: no nav (now ${at})`);
          continue;
        }
        const n = await casinoLinks(page, vp);
        check(n === (ALLOWED[kind] ? 1 : 0), `[${kind}/${vp}] ${p} (now ${at}): casino links ${n}`);
      }
      for (const p of OTHER_PAGES) {
        await page.goto(cfg.base + p);
        await page.waitForTimeout(1500);
        if (NAV_PAGES.includes(page.url().split('/').pop().split(/[?#]/)[0])) continue;  // redirected: checked above
        check((await page.locator('a[href*="casino"]').count()) === 0, `[${kind}/${vp}] ${p}: no casino link`);
      }
      await page.goto(cfg.base + 'casino.html');
      if (kind === 'out') {
        await page.waitForURL(/signin\.html/, { timeout: 15000 }).catch(() => {});
        check(/signin\.html/.test(page.url()), `[out/${vp}] casino.html -> sign-in (${page.url()})`);
      } else {
        await page.waitForFunction(() => document.getElementById('cz-loading')?.hidden, null, { timeout: 15000 }).catch(() => {});
        const gate = await page.locator('#cz-gate').isVisible();
        const open = await page.locator('#cz-casino').isVisible();
        const txt = gate ? (await page.locator('#cz-gate-text').textContent()).trim() : '';
        if (ALLOWED[kind]) check(open && !gate, `[${kind}/${vp}] casino opens`);
        else check(!open && txt === BLOCKED, `[${kind}/${vp}] blocked with the exact line ("${txt}")`);
        const s = await session(cfg, users[kind]);
        const st = await rpcAs(cfg, s, 'casino_status');
        check(st.allowed === ALLOWED[kind], `[${kind}] casino_status allowed=${st.allowed} (${st.standing})`);
        if (!ALLOWED[kind] && vp === 'desktop') {
          for (const [fn, args] of [['casino_slots_spin', { p_bet: 1 }], ['casino_sit', { p_game: 'blackjack', p_solo: true }],
                                    ['casino_feed', {}], ['casino_broke', { p_phrase: PHRASE }]]) {
            let e = ''; try { await rpcAs(cfg, s, fn, args); } catch (x) { e = String(x); }
            check(/league members only/.test(e), `[${kind}] ${fn} refused (${e.slice(0, 80)})`);
          }
        }
      }
      await ctx.close();
    }
  }

  // Odd sessions on casino.html: unreadable -> sign-in; expired with a good refresh token -> refreshed, casino opens;
  // expired with a dead refresh token -> sign-in.
  const s = await session(cfg, users.loser);
  const k = cfg.storageKey;
  for (const [label, val, want] of [
    ['garbage JSON', '{not json', 'signin'],
    ['expired, good refresh', JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) - 60 }), 'casino'],
    ['expired, dead refresh', JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) - 60, refresh_token: 'zzzz' }), 'signin'],
  ]) {
    const { ctx, page } = await newContext(b, 'iphone');
    await page.goto(cfg.base + '404.html');
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [k, val]);
    await page.goto(cfg.base + 'casino.html');
    await page.waitForTimeout(5000);
    const got = /signin\.html/.test(page.url()) ? 'signin' : (await page.locator('#cz-casino').isVisible()) ? 'casino' : 'other';
    check(got === want, `session ${label}: ${got}, want ${want}`);
    await ctx.close();
  }

  // A casino module that fails to load must not take the nav down with it (casino.html loads them separately).
  {
    const { ctx, page } = await newContext(b, 'iphone');
    await signInFast(cfg, page, users.loser);
    await page.route('**/js/casino/ui.js', r => r.abort());
    await page.goto(cfg.base + 'casino.html');
    await page.waitForSelector('#site-nav nav', { timeout: 10000 }).catch(() => {});
    check((await page.locator('#site-nav nav').count()) === 1, 'casino module fails to load: the nav still draws');
    await ctx.close();
  }

  // The old tiebreaker blackjack is dark: server, felt, and the Make Picks nudge never shows (not even a flash).
  for (const who of [null, s.access_token]) {
    const r = await fetch(`${cfg.api}/rest/v1/rpc/bj_enabled`, { method: 'POST', body: '{}', headers: { apikey: cfg.anon,
      Authorization: `Bearer ${who || cfg.anon}`, 'Content-Type': 'application/json' } });
    check((await r.text()) === 'false', `[${who ? 'user' : 'anon'}] bj_enabled() is false`);
    const p = await rest('PATCH', '/rest/v1/site_flags?name=eq.__zz_none__', { enabled: true }, who);
    check(p.status === 401 || p.status === 403, `[${who ? 'user' : 'anon'}] site_flags not writable (${p.status})`);
  }
  if (target === 'prod') {
    for (const fn of ['bj_deal', 'bj_hit', 'bj_stand', 'bj_double']) {
      const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', body: fn === 'bj_deal' ? '{"p_bet":25}' : '{}',
        headers: { apikey: cfg.anon, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' } });
      check(r.status >= 400, `${fn} refused (${r.status} ${(await r.text()).slice(0, 80)})`);
    }
  }
  for (const vp of ['desktop', 'iphone']) {
    const { ctx, page } = await newContext(b, vp);
    await signInFast(cfg, page, users.loser);
    await page.goto(cfg.base + 'picks.html', { waitUntil: 'commit' });
    let shown = 0;
    for (let i = 0; i < 25; i++) { shown += await page.locator('#bj-nudge').isVisible().catch(() => false) ? 1 : 0; await page.waitForTimeout(120); }
    check(shown === 0, `[${vp}] Make Picks blackjack nudge never visible (${shown} of 25 samples)`);
    await page.goto(cfg.base + 'index.html#tiebreakers');
    await page.waitForTimeout(4000);
    const pit = await page.evaluate(() => { const p = document.getElementById('pit'); return p ? { hidden: p.hidden, html: p.innerHTML.length } : null; });
    check(!pit || (pit.hidden && pit.html === 0), `[${vp}] no felt on the Tiebreakers board (${JSON.stringify(pit)})`);
    await ctx.close();
  }
} finally {
  await b.close();
  log('cleanup:', await cleanup(cfg));
}
console.log(fails.length ? `FAIL adv-access (${fails.length})\n` + fails.join('\n') : 'PASS adv-access');
process.exit(fails.length ? 1 : 0);
