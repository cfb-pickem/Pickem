// tools/casino/e2e/story-smoke.mjs: the story games on the live site, with one throwaway player let past the club doors (removed at the end).
//   node tools/casino/e2e/story-smoke.mjs prod|local [--shots DIR]
// Works with the games switched off: the player goes on casino_story_cfg.testers for a few minutes and comes off again whatever happens.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs } from './lib.mjs';
import { T, browser, openHunt, next, options, tap } from './story-kit.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = target === 'local' ? 3800 : 9800;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null, BET = 100, SPOT = new Set(['shells', 'box', 'seat', 'machine', 'spot', 'fork', 'logs', 'pit', 'tunnel', 'plank', 'plank2', 'glass', 'ask']);
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sql = async q => {   // straight to the API: the CLI takes a minute a call on a busy Mac
  if (target === 'local') return execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' });
  const ref = JSON.parse(readFileSync(`${homedir()}/cfb-pickem-private/casino_home.json`, 'utf8')).ref;
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(await r.text());
};
let id = null; const b = await browser();   // GPU=1 with PW_WS: a computer with a graphics card. Without one this takes many minutes
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), call = (fn, a) => rpcAs(cfg, s, fn, a), bal = async () => (await call('casino_status')).balance; id = u.id;
  await call('casino_enter'); const start = await bal();
  for (const g of ['hunt', 'caper']) ok(await call('casino_story_bet', { p_game: g, p_bet: BET }).then(() => false, e => /Club|closed/.test(String(e))), `${g}: ten thousand chips don't get in`);
  ok(await bal() === start, 'and nothing was taken');
  await sql(`update public.casino_story_cfg set testers = array_append(testers, '${id}'::uuid) where not '${id}'::uuid = any (testers)`);
  const { page: p } = await newContext(b, 'iphone'); await p.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch { /* no storage */ } }); await signInFast(cfg, p, u);
  const shot = async n => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
  for (const g of ['hunt', 'caper']) {
    await p.goto(`${cfg.base}casino.html?s=${g}${Date.now()}`); await p.locator('#cz-casino').waitFor({ state: 'visible', timeout: 40000 }); await p.waitForTimeout(1500);
    const had = await bal(); await openHunt(p, g); await T(p, 'go').waitFor({ timeout: 40000 }); await p.waitForTimeout(1200); await shot(`live-${g}-start`);
    await p.locator('.st-bet input').first().fill(String(BET)); await T(p, 'go').click(); let at = await next(p), steps = 0, held = BET;
    ok(at === 'choice' && await bal() === had - BET, `${g}: in, one bet of ${BET} taken`);
    while (at === 'choice' && steps < 8) {   // the likeliest way every time; out after three
      const o = await options(p); held = Number(o.holds.replace(/\D/g, '')); await p.waitForTimeout(500); await shot(`live-${g}-${steps}-${o.scene}`);
      if (steps === 1) { await p.reload(); await p.locator('#cz-casino').waitFor({ state: 'visible', timeout: 40000 }); await openHunt(p, g); await next(p); const again = await options(p); ok(again.scene === o.scene && again.holds === o.holds, `${g}: a reload comes back to ${o.scene} with ${o.holds}`); }
      if (steps >= 3 && o.take) { await p.waitForTimeout(400); await T(p, 'take').click(); } else await tap(p, o.o.filter(x => !SPOT.has(x.id)).sort((a, c) => c.p - a.p)[0].id);
      steps++; at = await next(p);
    }
    await p.waitForTimeout(700); await shot(`live-${g}-end`); const v = (await call('casino_story_state'))[g], got = await bal() - (had - BET), title = (await p.locator('.st-deck h2').first().innerText());
    ok(at === 'end' && !v.run && v.mine.runs === 1 && (v.mine.escapes === 1 ? got === held : got === 0), `${g}: over after ${steps} moves ("${title}"), ${got} paid`);
    ok(!v.board.some(x => /zz/.test(x.name)), `${g}: a test player isn't on the board`);
  }
  ok(!p._errors.length, `page errors: ${p._errors.join(' | ')}`);
} catch (e) { ok(false, String(e?.stack || e).slice(0, 700)); } finally {
  if (id) await sql(`update public.casino_story_cfg set testers = array_remove(testers, '${id}'::uuid) where '${id}'::uuid = any (testers)`).catch(e => ok(false, 'testers: ' + e));
  console.log(await cleanup(cfg)); await b.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
