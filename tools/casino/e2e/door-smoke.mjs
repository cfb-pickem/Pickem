// tools/casino/e2e/door-smoke.mjs prod|local: the door on production (local: a rehearsal, sitekey 1x..., Vault secret 2x...), with one throwaway player and the door
// on for that player only (casino_door_cfg.trial_users), so it works while the switch is off. Prod-safe: one 10-chip spin.
//   --expect-arrest NAME   the scene is up for that player and this player hasn't seen it
//   --widget DIR   also opens this checkout's casino page AS the real site (files served locally under the real
//                  address) in a visible browser and screenshots the real Turnstile card
import { readFileSync, mkdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, makeUser, cleanup, session, signInFast, log } from './lib.mjs';
import { chromium } from 'playwright';

const cfg = config(process.argv[2] === 'local' ? 'local' : 'prod');
cfg.teamBase = 9160;
const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
let bad = 0;
const ok = (c, what, more) => { log(c ? 'PASS' : 'FAIL', what, c ? '' : JSON.stringify(more)); if (!c) bad++; };
const svc = async (method, path, body) => {
  const r = await fetch(cfg.api + '/rest/v1/' + path, { method, body: body && JSON.stringify(body),
    headers: { apikey: cfg.service, Authorization: `Bearer ${cfg.service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
};
const call = async (s, fn, args, ua = IPHONE) => {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args || {}),
    headers: { apikey: cfg.anon, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json', 'User-Agent': ua } });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};
const trial = ids => svc('PATCH', 'casino_door_cfg?id=is.true', { trial_users: ids });
const spin = { p_machine: 'classic', p_bet: 10 };
try {
  const u = await makeUser(cfg, 1);
  if (cfg.target === 'prod') await svc('DELETE', `casino_human?user_id=eq.${u.id}`);
  const s = await session(cfg, u);
  await call(s, 'casino_enter');
  await trial([u.id]);
  let r = await call(s, 'casino_slot_spin', spin);
  ok(r.body?.hint === 'human_check' && /^[012]x/.test(r.body.details || ''), 'no pass, no spin; the real public key comes back', r);
  r = await call(s, 'casino_slot_spin', spin, 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/159.0.0.0 Safari/537.36');
  ok(r.body?.hint === 'bot', 'an agent browser is turned away', r);
  r = await call(s, 'casino_human_verify', { p_token: 'not-a-real-token' });
  ok(r.status === 400 && /invalid-input-response/.test(r.body?.details || ''), 'Cloudflare answers, knows our secret, and refuses a fake token', r);
  if (process.argv.includes('--widget')) {
    const dir = process.argv[process.argv.indexOf('--widget') + 1];
    mkdirSync(dir, { recursive: true });
    const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };
    const b = await chromium.launch({ headless: false, channel: 'chrome' });
    const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
    const page = await ctx.newPage();
    await page.route('https://cfb-pickem.github.io/Pickem/**', route => {
      const f = decodeURIComponent(new URL(route.request().url()).pathname.replace('/Pickem/', '')) || 'index.html';
      try { route.fulfill({ body: readFileSync(join(root, f)), contentType: TYPES[extname(f)] || 'application/octet-stream' }); } catch (e) { route.fulfill({ status: 404, body: '' }); }
    });
    page.on('console', m => { if (/turnstile|110\d\d\d|300\d\d\d|Content Security/i.test(m.text())) log('console:', m.text().slice(0, 200)); });
    await signInFast(cfg, page, u);
    await page.goto(cfg.base + 'casino.html#slots');
    await page.locator('#cz-welcome-ok').click({ timeout: 8000 }).catch(() => {});
    await page.locator('[data-testid="slots-spin"]:visible').first().click();
    await page.getByTestId('casino-human').waitFor();
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${dir}/widget-${i}.png` });
      if (!(await page.getByTestId('casino-human').count())) break;
    }
    const open = await page.getByTestId('casino-human').count();
    log('the card after 12 s:', open ? 'still open (Cloudflare wants a tap, or refused this automated browser)' : 'passed by itself',
      open ? await page.getByTestId('casino-human-error').textContent() : '');
    await b.close();
  }
  if (process.argv.includes('--expect-arrest')) {
    const name = process.argv[process.argv.indexOf('--expect-arrest') + 1];
    r = await call(s, 'casino_arrest');
    ok(r.body?.name === name && r.body.seen === false && r.body.is_me === false, `the scene is up for ${name}`, r);
  }
  await svc('POST', 'casino_human', { user_id: u.id, session_id: '*', agent: '', how: 'test' });
  r = await call(s, 'casino_slot_spin', spin);
  ok(r.status === 200, 'a marked test player can play', r);
  await trial([]);
} finally {
  await trial([]).catch(() => {});
  log(await cleanup(cfg));
}
log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
