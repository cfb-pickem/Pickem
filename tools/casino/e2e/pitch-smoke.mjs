// tools/casino/e2e/pitch-smoke.mjs: the ad for Picky's Store on the live site, with throwaway players (removed at the end).
//   node tools/casino/e2e/pitch-smoke.mjs prod|local [--shots DIR]
// Works with the store open or closed and says which it found; closed, one player gets a preview pass and the other must get no ad. It flips no
// switch and opens no shop page: Buy is read, not tapped. One bet of 1 each and those players' own clocks moved.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = target === 'local' ? 3700 : 9740;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sql = async q => {
  if (target === 'local') return execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' });
  const ref = JSON.parse(readFileSync(`${homedir()}/cfb-pickem-private/casino_home.json`, 'utf8')).ref;
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(await r.text());
};
const b = await launch();
try {
  const [N, P] = [await makeUser(cfg, 1), await makeUser(cfg, 2)]; for (const u of [N, P]) { u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter'); }
  const call = (u, fn, a) => rpcAs(cfg, u.s, fn, a), open = !!await call(N, 'casino_pitch'); console.log(open ? 'the store is open' : 'the store is closed: one of them gets a preview pass');
  if (!open) await sql(`insert into casino_lounge_passes (user_id, kind) values ('${P.id}', 'preview')`);
  await sql(`do $$ begin perform casino_apply('${N.id}', 'slots', -1, '{"bet":1}'); perform casino_apply('${P.id}', 'slots', -1, '{"bet":1}'); end $$`);
  const due = async u => (await call(u, 'casino_status')).diamond.punish, played = (u, min) => sql(`update casino_play_streaks set ad_secs = ${min * 60}, last_at = now(), started_at = now() where user_id = '${u.id}'`);
  await played(P, 29.9); ok(!(await due(P)), 'just under 30 minutes in all: nothing'); await played(P, 30); ok(await due(P), '30 minutes in all: due');
  if (!open) { await played(N, 600); ok(!(await due(N)) && (await call(N, 'casino_punish_take')) === null && (await call(N, 'casino_pitch')) === null, 'an ordinary player while it is closed: no ad, however long they played'); }
  const { page } = await newContext(b, 'iphone'); await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, P);
  const A = page.getByTestId('casino-pitch'), go = async (q = '') => { await page.goto(`${cfg.base}casino.html?n=${Date.now()}${q}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 }); };
  const read = async n => { await A.waitFor({ timeout: 25000 }); await page.waitForTimeout(700); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }); const id = await A.getAttribute('data-item'), it = (await call(P, 'casino_store')).items.find(i => i.id === id), t = (await A.innerText()).replace(/\s+/g, ' ');
    ok(it && t.includes(it.name) && t.includes(it.price) && await page.getByTestId('casino-pitch-buy').getAttribute('href') === it.url && await A.locator('img').evaluate(i => i.naturalWidth > 300), t); await page.getByTestId('casino-pitch-skip').click(); await A.waitFor({ state: 'detached' }); return id; };
  await go(); const one = await read('live-ad-1'); ok(!(await due(P)) && (await call(P, 'casino_status')).balance === 9999, 'gone in one tap, not due again, no chips moved');
  await go(); await page.waitForTimeout(2500); ok(!(await A.isVisible()), 'a reload: not again');
  await sql(`update casino_play_streaks set ad_at = ad_at - interval '11 minutes' where user_id = '${P.id}'`); await played(P, 30); await go(); const two = await read('live-ad-2'); ok(one !== two, `30 minutes more: another one (${one}, ${two})`);
  await sql(`update casino_play_streaks set ad_at = ad_at - interval '11 minutes' where user_id = '${P.id}'`); await sql(`insert into casino_broke_nights (user_id, night, refills) values ('${P.id}', casino_night(), 6)`); await go(); ok(!!await read('live-ad-broke'), 'the sixth refill: one too');
  ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'pitch smoke: all passed'); process.exit(bad ? 1 : 0);
