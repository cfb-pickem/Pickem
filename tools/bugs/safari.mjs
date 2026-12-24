// tools/bugs/safari.mjs: one look at the box's private casino in WebKit, the iPhone's engine.
//
// WebKit can't start inside the box, so this trusted driver runs outside it and takes only a list of steps, never code of
// its own to run on this Mac. The page may talk to the box's casino and nothing else; the browser's own sandbox holds the rest.
//   echo '{"path":"casino.html#slots","player":true,"steps":[...],"check":"js"}' | node safari.mjs http://127.0.0.1:8990/ OUT.png
// steps: {"tap": css} {"fill": [css, text]} {"wait": css or ms} {"js": expression in the page} {"scroll": px}
// check: an expression in the page, true when all is well. Prints one line of JSON: { ok, value, errors, logs }.
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const { webkit, devices } = createRequire(process.env.BUG_E2E + '/x.mjs')('playwright');

const [base, out] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(base)) throw new Error('only a private casino');
let raw = ''; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw), origin = new URL(base).origin;
// lite-stack.mjs's own test key: worth nothing anywhere else
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: 4e9 })}`;
const key = `${h}.${createHmac('sha256', 'casino-lite-stack-secret-with-32-characters-or-more').update(h).digest('base64url')}`;
const post = async (path, body) => {
  const r = await fetch(origin + path, { method: 'POST', body: JSON.stringify(body), headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } });
  const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status}`); return t ? JSON.parse(t) : null;
};
const res = { ok: false, value: null, errors: [], logs: [] };
const browser = await webkit.launch();
try {
  const phone = devices[job.wide ? 'Desktop Safari' : 'iPhone 14'];
  const page = await (await browser.newContext({ ...phone, serviceWorkers: 'block', acceptDownloads: false })).newPage();
  await page.route('**/*', r => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
  await page.routeWebSocket(u => u.host !== new URL(base).host, ws => ws.close());
  page.on('pageerror', e => res.errors.push(String(e).slice(0, 300)));
  page.on('console', m => { if (res.logs.length < 20) res.logs.push(m.text().slice(0, 200)); });
  const go = p => { const u = new URL(String(p || 'index.html').replace(/^\/+/, ''), base); if (u.origin !== origin) throw new Error('only the private casino'); return page.goto(u.href, { timeout: 20000 }); };
  if (job.player) {
    const email = `safari-${randomUUID()}@example.com`, password = randomUUID();
    const u = await post('/auth/v1/admin/users', { email, password });
    await post('/rest/v1/teams', [{ team_id: 700000 + Math.floor(Math.random() * 90000), team_name: 'zz Safari', user_id: u.id, active: false }]);
    const s = await post('/auth/v1/token?grant_type=password', { email, password });
    await go('404.html');
    await page.evaluate(v => localStorage.setItem('sb-127-auth-token', v), JSON.stringify(s));
  }
  await go(job.path);
  for (const s of (job.steps || []).slice(0, 60)) {
    if (s.tap) await page.locator(s.tap).first().click({ timeout: 10000 });
    else if (s.fill) await page.locator(s.fill[0]).first().fill(String(s.fill[1]), { timeout: 10000 });
    else if (typeof s.wait === 'number') await page.waitForTimeout(Math.min(s.wait, 15000));
    else if (s.wait) await page.locator(s.wait).first().waitFor({ state: 'visible', timeout: 15000 });
    else if (s.js) await page.evaluate(s.js);
    else if (s.scroll != null) await page.mouse.wheel(0, Number(s.scroll));
  }
  if (job.check) res.value = await page.evaluate(job.check);
  res.ok = job.check ? res.value === true : true;
  if (out) await page.screenshot({ path: out });
} catch (e) { res.errors.push('step failed: ' + String(e.message || e).split('\n')[0].slice(0, 300)); res.broken = true; } finally { await browser.close(); }
console.log(JSON.stringify(res).slice(0, 8000));
