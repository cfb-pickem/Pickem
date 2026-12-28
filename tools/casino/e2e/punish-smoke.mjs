// tools/casino/e2e/punish-smoke.mjs: Picky Punishment after half an hour straight, on the live site, with one throwaway player (removed at
// the end).   node tools/casino/e2e/punish-smoke.mjs prod [--shots DIR]
// One bet of 1, and the start of that player's own clock moved back. No spin, no jackpot, nobody else's row.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = 9760;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sql = async q => {
  if (target === 'local') return execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' });
  const ref = JSON.parse(readFileSync(`${homedir()}/cfb-pickem-private/casino_home.json`, 'utf8')).ref;
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(await r.text());
};
const b = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), call = (fn, a) => rpcAs(cfg, s, fn, a);
  if (await call('casino_pitch')) throw new Error('the store is open: it is an ad now, run pitch-smoke.mjs');
  const due = async () => (await call('casino_status')).diamond.punish;
  const began = min => sql(`update casino_play_streaks set started_at = now() - interval '${min} minutes', last_at = now() where user_id = '${u.id}'`);
  await call('casino_enter');
  await sql(`do $$ begin perform casino_apply('${u.id}', 'slots', -1, '{"bet":1}'); end $$`);
  ok(!(await due()), 'one bet: nothing');
  await began(29); ok(!(await due()) && (await call('casino_punish_take')) === null, '29 minutes: nothing');
  await began(30); ok(await due(), '30 minutes: due');
  const { page } = await newContext(b, 'iphone'); await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, u);
  const P = page.getByTestId('casino-punish'), go = async () => { await page.goto(`${cfg.base}casino.html?n=${Date.now()}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 }); };
  await go(); await P.waitFor({ timeout: 20000 }); await page.waitForTimeout(500); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-half-hour.png` });
  const words = (await P.innerText()).replace(/\s+/g, ' '); ok(/half an hour straight/.test(words) && /3 minutes/.test(words), words);
  await page.getByText(/Nah, I'm good/i).click(); await P.waitFor({ state: 'detached', timeout: 8000 });
  ok(!(await due()) && (await call('casino_status')).balance === 9999, 'gone in one tap, not due again, no chips moved');
  await go(); await page.waitForTimeout(3000); ok(!(await P.isVisible()), 'a reload: not again');
  await began(31); ok(!(await due()) && (await call('casino_punish_take')) === null, 'another half hour the same day: nothing');
  await sql(`update casino_play_streaks set shown_at = shown_at - interval '1 day' where user_id = '${u.id}'`); ok(await due(), 'the next day: due again');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
process.exit(bad ? 1 : 0);
