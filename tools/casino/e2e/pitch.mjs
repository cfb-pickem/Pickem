// tools/casino/e2e/pitch.mjs: the ad for Picky's Store where the Punishment was, on a phone (docs/casino.md, "The store's ad"). LOCAL ONLY.
//   source /tmp/czlite/PORT/env.sh; node tools/casino/e2e/pitch.mjs local [--only closed|open|fit] [--shots DIR] [--items list.json --pics DIR]   (the real list; DIR has id.jpg)
// closed and open each need a stack of their own to run side by side (the store's switch is one for everybody); fit touches nothing.
// Store closed: the wife version, and casino.html?ad shows nothing. Open, or a preview pass: the ad, on both triggers, over nothing that's still going on.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext, cleanup } from './lib.mjs';
const argv = process.argv.slice(2), cfg = config('local'), opt = k => argv.includes(k) ? argv[argv.indexOf(k) + 1] : null, ONLY = opt('--only'), does = k => !ONLY || ONLY === k, SHOTS = opt('--shots'), PICS = opt('--pics');
if (!/127\.0\.0\.1/.test(process.env.CASINO_PG) || !/127\.0\.0\.1/.test(cfg.api)) throw new Error('local only');
const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-v', 'ON_ERROR_STOP=1', '-qAtc', q], { encoding: 'utf8' }).trim();
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', m); };
const list = (opt('--items') ? JSON.parse(readFileSync(opt('--items'), 'utf8')) : [['zip', 'Clubhouse Quarter-Zip'], ['tax-shirt', 'Tax the Rich Shirt'], ['turf', 'Fake Turf Rug'], ['lock-mug', 'Lock of the Week Mug'], ['cap-genius', 'CFB Genius Cap'], ['mug', 'A Mug']]
  .map(([id, name]) => ({ id, name, blurb: 'Printed on both sides, sober on neither.', price: '$15 to $19', url: `https://shop.example.test/${id}${/shirt|zip/.test(id) ? '#:~:text=Size%20guide' : ''}`, img: '' }))).map((i, sort) => ({ ...i, sort, img: `https://img.example.test/${i.id}` }));
const drawn = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#fff"/><circle cx="4.5" cy="4.5" r="2.5" fill="#14432f"/></svg>';
if (ONLY !== 'fit') sql(`truncate casino_store_taps; update casino_store_show set pins = '{}', hide = '{}', learn = true; delete from casino_lounge_passes; update casino_lounge_cfg set open = false, store = false;
  select casino_store_put('${JSON.stringify(list).replace(/'/g, "''")}'::jsonb, false); update casino_extras_cfg set enabled = (part in ('punish', 'ad'))`);
const b = await launch(), gone = new Set();   // pictures the shop lost
const player = async (n, name) => { const u = await makeUser(cfg, n); if (name) sql(`update teams set team_name = '${name}' where user_id = '${u.id}'`); u.s = await session(cfg, u); await rpcAs(cfg, u.s, 'casino_enter'); return u; };
const phone = async (u, hash = '#slots/classic', { lost = gone, vp } = {}) => { const { page } = await newContext(b); await page.setViewportSize(vp || { width: 390, height: 664 });
  await page.context().route('https://img.example.test/**', r => { const id = r.request().url().split('/').pop(), f = `${PICS}/${id}.jpg`; return lost.has(id) || lost.has('all') ? r.fulfill({ status: 404 }) : PICS && existsSync(f) ? r.fulfill({ contentType: 'image/jpeg', body: readFileSync(f) }) : r.fulfill({ contentType: 'image/svg+xml', body: drawn }); });
  await page.context().route(/shop\.example\.test|printify\.me/, r => r.fulfill({ contentType: 'text/html', body: 'the shop' }));   // nobody's shop is asked anything
  await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch (e) { /* no storage */ } });
  await signInFast(cfg, page, u); page.go = async h => { await page.goto(`${cfg.base}casino.html?n=${Math.random()}${h}`); await page.locator('#cz-casino').waitFor({ state: 'visible' }); }; await page.go(hash);
  page.T = id => page.getByTestId(id); page.up = () => page.T('casino-pitch').isVisible(); page.wife = () => page.T('casino-punish').isVisible(); page.nudge = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  page.shot = async f => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${f}.png` }); }; page.item = () => page.T('casino-pitch').getAttribute('data-item'); return page; };
const came = (p, id, ms = 25000) => p.T(id).waitFor({ timeout: ms }).then(() => true, () => false);
const played = (u, min) => sql(`insert into casino_play_streaks (user_id, ad_secs, last_at, started_at) values ('${u.id}', ${min * 60}, now(), now()) on conflict (user_id) do update set ad_secs = ${min * 60}, last_at = now(), started_at = now(), ad_at = null`);
const sixth = u => sql(`insert into casino_broke_nights (user_id, night, refills) values ('${u.id}', casino_night(), 6) on conflict (user_id, night) do update set refills = 6, shown_at = null; update casino_play_streaks set ad_at = null where user_id = '${u.id}'`);
const due = async u => (await rpcAs(cfg, u.s, 'casino_status')).diamond.punish;
const part = f => f().catch(e => ok(false, String(e?.stack || e).slice(0, 500)));
try {
  const base = 500 + 10 * Math.floor(Math.random() * 20), [A, B, C, D, E, F] = await Promise.all([0, 1, 2, 3, 4, 5].map(k => player(base + k)));
  if (does('closed')) { sql(`insert into casino_lounge_passes (user_id, kind) values ('${C.id}', 'preview')`); await Promise.all([
    part(async () => { sixth(A); const p = await phone(A); ok(await came(p, 'casino-punish') && !(await p.up()) && /talk to your wife/.test(await p.T('casino-punish').innerText()), 'store closed, sixth refill: the wife version'); await p.context().close(); }),
    part(async () => { sql(`insert into casino_play_streaks (user_id, started_at, last_at) values ('${B.id}', now() - interval '31 minutes', now())`); const p = await phone(B);
      ok(await came(p, 'casino-punish') && !(await p.up()) && /half an hour straight/.test(await p.T('casino-punish').innerText()), 'store closed, half an hour straight: the wife version'); await p.T('casino-punish-skip').click();
      await p.go('&ad'); await p.waitForTimeout(2500); ok(!(await p.up()) && !(await p.wife()), 'closed: ?ad shows an ordinary player nothing'); await p.context().close(); }),
    part(async () => { const p = await phone(C, '&ad'); ok(await came(p, 'casino-pitch') && await p.item() === 'zip' && /A preview/.test(await p.T('casino-pitch').innerText()), 'closed, a preview pass: ?ad shows the ad, the quarter-zip first'); await p.waitForTimeout(500); await p.shot('ad-zip');
      await p.T('casino-pitch-skip').tap(); await p.go('&ad'); await came(p, 'casino-pitch'); ok(await p.item() !== 'zip', `again: another one (${await p.item()})`); await p.T('casino-pitch-skip').tap();
      await p.go('&ad=turf'); await came(p, 'casino-pitch'); ok(await p.item() === 'turf', '?ad=turf: that one'); await p.T('casino-pitch-skip').tap(); await p.go('&ad=broke'); await came(p, 'casino-pitch'); await p.waitForTimeout(500); await p.shot('ad-broke'); ok(/Lost your shirt|Rough night|Hit the floor/.test(await p.locator('.cpt h2').innerText()), `?ad=broke: ${await p.locator('.cpt h2').innerText()}`);
      sql(`update casino_extras_cfg set enabled = true where part = 'ad'`); await p.T('casino-pitch-skip').tap(); played(C, 30); await p.go('#slots/classic'); ok(await came(p, 'casino-pitch'), 'and 30 minutes of play gets the preview one for real'); await p.context().close(); }),
    part(async () => { sql(`insert into casino_lounge_passes (user_id, kind) values ('${F.id}', 'preview')`); const p = await phone(F, '&ad', { lost: new Set(['zip']) }); ok(await came(p, 'casino-pitch') && await p.item() === 'tax-shirt', 'the zip\'s picture is gone: the next ad'); await p.context().close(); })]); }
  if (does('open')) { sql('update casino_lounge_cfg set store = true'); await Promise.all([
    part(async () => { // the clock, on real spins
      const p = await phone(A), rest = () => p.waitForFunction(() => !document.querySelector('[data-testid="slots-spin"]').disabled, null, { timeout: 20000 }), spin = async () => { await rest(); await p.T('slots-spin').click(); };
      await p.T('slots-spin').waitFor({ timeout: 20000 }); played(A, 28.5); await spin(); await rest(); await p.waitForTimeout(1200); ok(!(await p.up()) && !(await p.wife()), 'open, 28 minutes in all: nothing');
      played(A, 30); const bal0 = (await rpcAs(cfg, A.s, 'casino_status')).balance; await spin();
      ok(!await p.evaluate(async () => { for (;;) { const spinning = document.querySelector('[data-testid="slots-spin"]').disabled, seen = !!document.querySelector('.cpt'); if (seen) return spinning; if (!spinning) return false; await new Promise(r => setTimeout(r, 20)); } }), 'never over a spin');
      await p.nudge(); ok(await came(p, 'casino-pitch') && !(await p.wife()), '30 minutes in all: the ad, once the reels stop'); const first = await p.item(), it = list.find(i => i.id === first);
      const words = (await p.T('casino-pitch').innerText()).replace(/\s+/g, ' '); ok(words.includes(it.name) && words.includes(it.price) && /Nah, I'm good/.test(words) && /Buy/.test(words) && !/preview|wife/i.test(words), words);
      const q = await phone(A); await q.waitForTimeout(2000); ok(!(await q.up()) && !(await q.wife()), 'a second phone: not again'); await q.context().close();
      const bal = (await rpcAs(cfg, A.s, 'casino_status')).balance; await p.T('casino-pitch-skip').tap(); await p.waitForTimeout(250);
      ok(!(await p.up()) && Number((await p.locator('#cz-balance').textContent()).replace(/\D/g, '')) === bal && bal >= bal0 - 1e6, 'gone in one tap, the balance is the same');
      await spin(); await rest(); await p.waitForTimeout(1200); ok(!(await p.up()) && !(await due(A)), 'the next spin is quiet'); await p.go('#slots/classic'); await p.waitForTimeout(2000); ok(!(await p.up()), 'a reload too');
      played(A, 30); await p.go('#slots/classic'); ok(await came(p, 'casino-pitch') && await p.item() !== first, `30 more: another one (${first}, then ${await p.item()})`); await p.keyboard.press('Escape'); ok(!(await p.up()), 'Escape closes it'); ok(!p._errors.length, `page errors: ${p._errors.join(' | ')}`); await p.context().close(); }),
    part(async () => { // Buy
      played(B, 31); const p = await phone(B); ok(await came(p, 'casino-pitch'), 'an ad'); const it = list.find(i => i.id === 'zip'); await p.waitForTimeout(600);
      ok(await p.item() === 'zip' && await p.T('casino-pitch-buy').getAttribute('href') === it.url && it.url.endsWith('#:~:text=Size%20guide'), `the link is the item's own page, at its sizes: ${it.url}`);
      const [tab] = await Promise.all([p.waitForEvent('popup'), p.T('casino-pitch-buy').tap()]); ok(tab.url().split('#')[0] === it.url.split('#')[0], `Buy opens it: ${tab.url()}`); await tab.close(); await p.waitForTimeout(400);
      ok(!(await p.up()) && sql(`select count(*) from casino_store_taps where item = 'zip' and who = casino_store_who('${B.id}', 'zip')`) === '1', 'the table is back, and the store knows somebody liked it'); await p.context().close(); }),
    part(async () => { // broke, by hand
      sql(`insert into casino_play_streaks (user_id, ad_secs) values ('${D.id}', 1700) on conflict (user_id) do update set ad_secs = 1700`); sixth(D); const p = await phone(D); ok(await came(p, 'casino-pitch') && !(await p.wife()) && /Lost your shirt/.test(await p.locator('.cpt h2').innerText()), `open, the sixth refill: ${await p.locator('.cpt h2').innerText()}`); await p.T('casino-pitch-skip').tap();
      played(D, 0); sql(`update casino_play_streaks set ad_secs = 1801, ad_at = now() where user_id = '${D.id}'`); await p.go('#slots/classic'); await p.waitForTimeout(2500); ok(!(await p.up()) && !(await p.wife()), 'and nothing on top of it'); await p.context().close(); }),
    part(async () => { // a hand
      const p = await phone(E, '#blackjack'); await p.T('bj-solo').click(); await p.T('bj-deal').waitFor({ timeout: 20000 }); let open = false;
      for (let i = 0; i < 6 && !open; i++) { await p.waitForFunction(() => { const d = document.querySelector('[data-testid="bj-deal"]'); return d && d.offsetWidth && !d.disabled; }, null, { timeout: 40000 }); await p.T('bj-deal').click();
        open = await p.waitForFunction(() => { const n = document.querySelector('[data-testid="bj-no-insurance"]'); if (n?.offsetWidth && !n.disabled) n.click(); const x = document.querySelector('[data-testid="bj-stand"]'); return x && x.offsetWidth && !x.disabled; }, null, { timeout: 12000, polling: 200 }).then(() => true, () => false); }
      ok(open, 'a blackjack hand is open'); played(E, 31); await p.nudge(); await p.waitForTimeout(2500); ok(!(await p.up()) && !(await due(E)), 'in the middle of a hand: nothing'); await p.T('bj-stand').click(); ok(await came(p, 'casino-pitch', 90000), 'the hand is over: now it comes'); await p.context().close(); }),
    part(async () => { // things that went missing
      played(F, 31); const q = await phone(F, '#slots/classic', { lost: new Set(['all']) }); await q.waitForTimeout(5000); ok(!(await q.up()) && !(await q.wife()), 'no picture at all: nothing, and the table works'); await q.context().close();
      sixth(F); const r = await phone(F, '#slots/classic', { lost: new Set(['all']) }); ok(await came(r, 'casino-punish'), 'the same at the sixth refill: the wife version'); await r.context().close(); })]);
  sql(`update casino_extras_cfg set enabled = false where part = 'ad'`); sixth(A); const p = await phone(A); ok(await came(p, 'casino-punish') && !(await p.up()), 'friends.sh off ad: the wife version is back'); }
    if (does('fit')) await Promise.all([[[390, 664], [320, 548]], [[375, 553], [430, 932]], [[1280, 800], [740, 360]]].map(sizes => part(async () => { // every ad, both ways, on the sizes people have: nothing cut off, both buttons on the screen and the same size
      const p = await phone(C, ''); for (const [width, height] of sizes) { await p.setViewportSize({ width, height });
        const out = await p.evaluate(async list => { const m = await import('./js/casino/pitch.js'), out = [];
          for (const item of list) for (const why of ['total', 'broke']) { m.showPitch({ item, preview: false }, why, { rpc: async () => null }); const e = document.querySelector('.cpt'); await e.querySelector('img').decode().catch(() => {}); for (const a of e.getAnimations({ subtree: true })) if (a.animationName !== 'cpt-jab') a.finish();
            const R = q => e.querySelector(q).getBoundingClientRect(), s = R('button'), y = R('.cpt-do a'), h = R('h2'), i = R('.cpt-pic');
            if (innerHeight > 480 && (e.scrollHeight > innerHeight + 1 || y.bottom > innerHeight)) out.push(`${item.id} ${why}: off the screen (${e.scrollHeight})`); if (Math.abs(s.width - y.width) > 1 || Math.abs(s.height - y.height) > 1 || s.height < 44) out.push(`${item.id}: the buttons differ`);
            if (e.scrollWidth > innerWidth || h.right > innerWidth) out.push(`${item.id}: too wide`); if (i.height < Math.min(200, innerHeight * .3)) out.push(`${item.id} ${why}: a small picture (${Math.round(i.height)})`); s && e.querySelector('button').click(); await null; }
          return out; }, list.filter(i => !/^cap-\d/.test(i.id) || i.id === 'cap-07'));
        ok(!out.length, `${width} x ${height}: every ad fits ${out.slice(0, 3).join(' | ')}`); }
      await p.emulateMedia({ reducedMotion: 'reduce' }); await p.setViewportSize({ width: 390, height: 664 }); ok(await p.evaluate(async i => { const m = await import('./js/casino/pitch.js'); m.showPitch({ item: i }, 'total', { rpc: async () => null }); const r = getComputedStyle(document.querySelector('.cpt-jab')).animationName; document.querySelector('.cpt button').click(); return r; }, list[0]) === 'none', 'less motion asked for: none'); await p.context().close(); })));
} catch (e) { ok(false, String(e?.stack || e)); } finally { if (ONLY !== 'fit') sql('update casino_lounge_cfg set store = false; delete from casino_lounge_passes'); await cleanup(cfg); await b.close(); }
console.log(bad ? `${bad} FAILED` : 'pitch: all passed'); process.exit(bad ? 1 : 0);
