// tools/casino/e2e/backroom-smoke.mjs: Picky's security desk on the live site, with one throwaway player (removed at the end) and nobody else.
//   node tools/casino/e2e/backroom-smoke.mjs prod [--shots DIR]
// Punishing switched off: a case is only written down and he plays on. On: the scene, no bets, the undo, and he plays again.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch } from './lib.mjs';
const argv = process.argv.slice(2), target = argv[0] || 'local', cfg = config(target); cfg.teamBase = 9800;
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
let bad = 0;
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const sql = async q => {
  if (target === 'local') return JSON.parse(execFileSync('psql', [process.env.CASINO_PG, '-Atc', `select coalesce(json_agg(x), '[]') from (${q}) x`], { encoding: 'utf8' }));
  const ref = JSON.parse(readFileSync(`${homedir()}/cfb-pickem-private/casino_home.json`, 'utf8')).ref;
  const token = execFileSync('security', ['find-generic-password', '-s', 'CFB_PICKEM__SUPABASE_ACCESS_TOKEN', '-w'], { encoding: 'utf8' }).trim();
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
};
const b = await launch();
try {
  const u = await makeUser(cfg, 1), s = await session(cfg, u), call = (fn, a) => rpcAs(cfg, s, fn, a), key = `smoke-${Date.now()}`;
  await call('casino_enter');
  const on = (await sql('select punish from casino_security_cfg'))[0].punish;
  const told = { eye: 'Upstairs, Picky is watching TV. One of these players has no elbows. "Fellas. That one."', board: 'I will push my own buttons.', why: 'A computer program tried to place your bets. In here you lose by hand, like everybody else.' };
  const c = (await sql(`select casino_case_open('${JSON.stringify({ key, uid: u.id, rule: 'smoke', want: 'auto', minutes: 10, badge_hours: 24, told, evidence: { test: true }, test: true })}'::jsonb) c`))[0].c;
  const quiet = async () => target === 'prod' && sql(`update casino_cases set texted_at = now() where key like '${key}%' returning id`);   // Charlie isn't texted about a test
  await quiet();
  const spin = () => call('casino_slots_spin', { p_bet: 10 }).then(() => 'played', e => String(e?.message || e));
  ok(c.status === (on ? 'live' : 'watch'), `punishing is ${on ? 'on' : 'off'}: the case is ${c.status}`);
  if (!on) ok((await spin()) === 'played' && (await call('casino_backroom')).on === false, 'only written down: he plays on and hears nothing');
  else {
    ok(/wants a word/.test(await spin()), 'no bets before the scene');
    const { page } = await newContext(b, 'iphone'); await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } }); await signInFast(cfg, page, u);
    await page.goto(`${cfg.base}casino.html?n=${Date.now()}`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 30000 });
    await page.getByTestId('backroom').waitFor({ timeout: 100000 }); await page.waitForTimeout(900); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-backroom.png` });
    ok((await page.getByTestId('backroom-why').innerText()) === told.why && /^(9:|10:)/.test(await page.getByTestId('backroom-clock').innerText()), 'the stool, why, and the clock');
    await page.getByTestId('backroom-out').click(); ok(/Back at the tables in 10 min/.test(await spin()), 'out in the lobby, still no bets');
    await sql(`select casino_case_undo(${c.id})`); ok((await spin()) === 'played', 'undone: he plays');
    // the warning about doubling, when that switch is on: it waits at the next bet, and tapped away he plays on
    if ((await sql('select doubling from casino_security_cfg'))[0].doubling) {
      const w = (await sql(`select casino_case_open('${JSON.stringify({ key: `${key}-w`, uid: u.id, rule: 'double', want: 'auto', scene: 'warn', told: { why: 'Picky saw that.' }, evidence: { test: true }, test: true })}'::jsonb) c`))[0].c;
      await quiet();
      ok(w.status === 'live' && /Picky stopped that bet/.test(await spin()), 'a warning: the next bet waits');
      await page.getByTestId('warning').waitFor({ timeout: 100000 }); await page.waitForTimeout(700); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-warning.png` });
      await page.getByTestId('warning-ok').click(); await page.locator('.cv-cine').waitFor({ state: 'detached', timeout: 20000 });
      ok((await spin()) === 'played', 'read: he plays on');
    }
    // the bouncers, when theirs is on: they show up on his page, and the server makes something of a bigger bet after a loss
    if ((await sql('select bouncers and doubling b from casino_security_cfg'))[0].b) {
      const plan = { minutes: 10, quiet: 9, first: 25, look: [25, 25], away: [12, 12], lo: 2, hi: 9, jump: 9, pause: 600, warn: 99, toss: 99, cool: 99, stands: 1, grace_in: 2, grace_out: 1 };
      const v = (await sql(`select casino_watch_start('${JSON.stringify({ uid: u.id, reason: 'double', test: true, plan })}'::jsonb) v`))[0].v, col = async c => (await sql(`select ${c} v from casino_watch where user_id = '${u.id}'`))[0].v;
      await page.goto(`${cfg.base}casino.html?n=${Date.now()}`); await page.getByTestId('bouncers').waitFor({ timeout: 100000 }); await page.waitForTimeout(2500); if (SHOTS) await page.screenshot({ path: `${SHOTS}/live-bouncers.png` });
      ok(v.id && await col('shown_at is not null'), `the bouncers are at the table (${await page.getByTestId('bouncers-state').innerText()})`);
      for (let i = 0; i < 12 && !(await col('seen + snuck')); i++) { for (const p_bet of [10, 30]) await call('casino_slot_spin', { p_machine: 'classic', p_bet }); }
      ok(await col('seen + snuck') > 0, `and the server judges his rounds (${await col("seen || ' seen, ' || snuck || ' not'")})`);
    }
    ok(!page._errors.length, `page errors: ${page._errors.join(' | ')}`);
  }
} catch (e) { ok(false, String(e?.message || e)); } finally { console.log(await cleanup(cfg)); await b.close(); }
ok((await sql("select count(*)::int n from casino_cases where key like 'smoke-%'"))[0].n === 0, 'nothing left behind');
process.exit(bad ? 1 : 0);
