// tools/casino/e2e/friends-smoke.mjs: Picky Punishment, Margin Call, Too Big to Fail and the $100 Million Club's door on the live site, with
// one throwaway player (removed at the end).   node tools/casino/e2e/friends-smoke.mjs prod [--shots DIR]
// The player never holds a million: the margin hand is dealt from a losing shoe and the bailout is one that didn't work, so nobody is crowned.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = 9700;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sql = async q => {   // straight to the API: the CLI takes a minute a call on a busy Mac
  if (target === 'local') return execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' });
  const ref = JSON.parse(readFileSync(`${homedir()}/cfb-pickem-private/casino_home.json`, 'utf8')).ref;
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(await r.text());
};
const b = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), call = (fn, a) => rpcAs(cfg, s, fn, a), id = u.id;
  await call('casino_enter');
  const zero = `perform casino_apply('${id}', 'slots', -(select balance from casino_wallets where user_id = '${id}'), '{"bet":1}');`;
  const st = async () => (await call('casino_status')).diamond;
  const refused = await call('casino_room', { p_room: 'club100' }).then(() => null, e => String(e)); ok(/opens at 100,000,000/.test(refused) && !(await st()).club100, 'the gates are shut, and ten thousand hears nothing about them');
  // the other side of the gates, in a transaction that never lands
  const inside = await sql(`do $$ declare r jsonb; begin perform casino_apply('${id}', 'slots', 100000000, '{"bet":1}'); perform set_config('request.jwt.claims', '${JSON.stringify({ sub: id, role: 'authenticated' })}', true);
    r := casino_room('club100'); raise exception 'inside: % % % %', r->>'room', r->'diamond'->>'min_bet', coalesce(r->'diamond'->>'max_bet', 'no max'), coalesce(r->'diamond'->'club100'->>'no', 'no number'); end $$`).then(() => '', e => String(e));
  ok(/inside: club100 1000000 no max no number/.test(inside) && (await call('casino_status')).balance === 10000, 'at 100,000,000 they open: ' + (inside.match(/inside: [^\\"\n]*/) || [inside.slice(0, 300)])[0]);
  // six refills on one night
  await sql(`do $$ begin ${zero} end $$`); const phrase = (await call('casino_status')).phrase;
  for (let i = 0; i < 5; i++) { await call('casino_broke', { p_phrase: phrase }); await sql(`do $$ begin ${zero} end $$`); }
  ok(!(await st()).punish, 'five refills: nothing'); await call('casino_broke', { p_phrase: phrase });
  const { page } = await newContext(b, 'iphone'); await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, u);
  const T = x => page.getByTestId(`casino-${x}`), shot = async n => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${n}.png` }); } };
  const go = async () => { await page.goto(`${cfg.base}casino.html?n=${Date.now()}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 }); };
  await go(); await T('punish').waitFor({ timeout: 20000 }); await shot('live-punish'); ok(/3 minutes/.test(await T('punish').innerText()), 'the sixth: Picky Punishment'); await page.getByText(/Nah, I'm good/i).click(); await T('punish').waitFor({ state: 'detached', timeout: 8000 }); ok((await call('casino_status')).balance === 1000, 'and the 1,000 is there');
  // a margin hand that loses: 10 + 9 against 10 + ace turns up as a dealer blackjack
  await sql(`do $$ begin ${zero} insert into casino_runs (user_id, ten, hundred) values ('${id}', true, false) on conflict (user_id) do update set ten = true; end $$`);
  await go(); await T('margin-deal').waitFor({ timeout: 20000 }); await shot('live-margin'); ok(/47 times in 100/.test(await T('margin').innerText()), 'the margin call and its odds');
  await sql(`select casino_margin_start('${id}', array[9, 9, 8, 10, 4, 4, 4, 4])`); await go();   // 19 against 20
  await page.waitForFunction(() => { const x = document.querySelector('[data-testid="casino-margin-stand"]'); return x && !x.disabled; }, null, { timeout: 30000 }); await T('margin-stand').click(); await T('margin-ok').waitFor({ timeout: 15000 }); await shot('live-margin-lost');
  ok(/rich friends bailed you out/i.test(await T('margin').innerText()), 'lost: the rich friends'); await T('margin-ok').click(); await call('casino_broke', { p_phrase: phrase }); ok((await call('casino_status')).balance === 5000, 'and 5,000 from now on');
  // a bailout that didn't work
  await sql(`do $$ begin ${zero} update casino_runs set hundred = true, ten = false where user_id = '${id}'; end $$`);
  await go(); await T('bailout-president').waitFor({ timeout: 20000 }); await shot('live-bailout'); ok((((await T('bailout').innerText()).match(/20%/g)) || []).length === 5, 'Too Big to Fail: five picks, 20% each');
  await sql(`select casino_bailout_take('${id}', 'president', false)`); await go(); await T('bailout-ok').waitFor({ timeout: 25000 }); await shot('live-bailout-lost'); await T('bailout-ok').click(); ok((await call('casino_status')).balance === 0, 'it did not work: still zero');
  // a Grudge Match against a second throwaway player (the two only ever meet each other). Rounds go in with nothing paid, so no record moves.
  const w = await makeUser(cfg, 2), sw = await session(cfg, w), rounds = (who, vals) => sql(`do $$ begin ${vals.map(x => `perform casino_result_log('${who}', 'slots', 'classic', 1000, 0, '{"pay": ${(x + 1) * 1000}}');`).join(' ')} end $$`);
  await rpcAs(cfg, sw, 'casino_enter'); const first = await rpcAs(cfg, sw, 'casino_grudge_state');
  if (first.on) {
    const team = first.players.find(x => /^zz /.test(x.name))?.team; ok(first.players.length === 1 && team, 'grudge: a test player only sees the other one');
    await rpcAs(cfg, sw, 'casino_grudge_start', { p_team: team, p_game: 'slots', p_line: 1 }); await rounds(w.id, [-1, -1, -1, 4, -1, -1, 0, -1, -1, 1]);
    await sql(`do $$ begin perform casino_apply('${id}', 'slots', 5000, '{"bet":1}'); end $$`);
    await go(); const G = x => page.getByTestId(`grudge-${x}`); await G('pass').waitFor({ timeout: 20000 });
    ok(/wants you: ten spins on the slots/.test(await G('line').innerText()), await G('line').innerText()); await shot('live-grudge'); await G('go').click(); await G('card').waitFor({ timeout: 15000 }); ok((await page.locator('.cg-cells .down').count()) === 10, 'their card is face down'); await shot('live-grudge-card'); await G('play').click();
    await rounds(id, [-1, -1, -1, -1, 9, -1, -1, -1, -1, -1]); await go(); await G('see').waitFor({ timeout: 20000 }); await G('see').click(); await page.waitForFunction(() => document.querySelector('[data-testid="grudge-end"] strong'), null, { timeout: 15000 }); await shot('live-grudge-won');
    ok(/tie|you win|wins/i.test(await G('end').innerText()) && (await rpcAs(cfg, sw, 'casino_grudge_state')).recent[0].how === 'score', `both cards: ${(await G('end').innerText()).replace(/\s+/g, ' ')}`);
  } else console.log('NOTE grudge is off');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
process.exit(bad ? 1 : 0);
