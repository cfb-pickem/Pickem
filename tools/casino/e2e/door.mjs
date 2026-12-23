// tools/casino/e2e/door.mjs: the door and the arrest, on the local stack with real requests and a phone.
//
//   CASINO_LOCAL_WORKDIR=... node tools/casino/e2e/door.mjs local [--part guard|scene|own] [--base URL] [--shots DIR]
//
// Needs casino_door_cfg on with Turnstile's public test keys (docs/casino.md, "The door"): the
// always-pass key stands in for a person, the always-block key for a browser Cloudflare won't clear.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { config, makeUser, cleanup, session, launch, newContext, signInFast, noHorizontalScroll, log } from './lib.mjs';

const argv = process.argv.slice(2);
if (argv[0] !== 'local') throw new Error('door.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config('local', arg('--base'));
const PART = arg('--part', 'all');   // guard | scene | own: separate players (all three share the door's settings)
if (!['all', 'guard', 'scene', 'own'].includes(PART)) throw new Error('--part guard|scene|own');
cfg.teamBase = { scene: 7350, own: 7380 }[PART] || 7300;
const SHOTS = arg('--shots', '/tmp/door-shots');
mkdirSync(SHOTS, { recursive: true });
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atqc', sql], { encoding: 'utf8' }).trim();
const PASS = '1x00000000000000000000AA', BLOCK = '2x00000000000000000000AB';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
const AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/159.0.0.0 Safari/537.36';
let bad = 0;
const ok = (cond, what, more = '') => { log(cond ? 'PASS' : 'FAIL', what, cond ? '' : more); if (!cond) bad++; };
const call = async (s, fn, args, ua) => {
  const r = await fetch(`${cfg.api}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args || {}),
    headers: { apikey: cfg.anon, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json', 'User-Agent': ua } });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};

// The local stack has no Realtime, playoffs seeds or bowl tables: those requests always fail there.
const pageErrors = p => p._errors.filter(e => !/realtime\/v1\/websocket|rest\/v1\/playoffs|rpc\/bowlmania/.test(e));

const browser = await launch();
async function guard() {
  const [bot, fan] = [await makeUser(cfg, 1), await makeUser(cfg, 2)];
  // ---- a script
  const s = await session(cfg, bot);
  await call(s, 'casino_enter', {}, IPHONE);
  for (const [name, ua, hint] of [['an agent browser', AGENT, 'bot'], ['python', 'python-requests/2.32.3', 'bot'], ['node', 'node', 'bot'], ['a script posing as an iPhone', IPHONE, 'human_check']]) {
    const r = await call(s, 'casino_slot_spin', { p_machine: 'classic', p_bet: 100 }, ua);
    ok(r.status === 400 && r.body.hint === hint, `${name} can't spin (${hint})`, JSON.stringify(r));
  }
  ok((await call(s, 'casino_bj_bet', { p_bet: 100 }, IPHONE)).body.hint === 'human_check', "it can't bet at blackjack");
  ok((await call(s, 'casino_human_verify', { p_token: 'XXXX.DUMMY.TOKEN.XXXX' }, AGENT)).body.hint === 'bot', "an agent browser can't get a pass even with a good token");
  ok((await call(s, 'casino_status', {}, 'node')).status === 200, 'looking is not checked');
  ok(psql(`select balance from casino_wallets where user_id = '${bot.id}'`) === '10000', 'no chips moved');
  // ---- 20 bets at once on a good pass
  ok((await call(s, 'casino_human_verify', { p_token: 'XXXX.DUMMY.TOKEN.XXXX' }, IPHONE)).body?.ok === true, "Turnstile's test token earns a pass");
  const burst = await Promise.all(Array.from({ length: 20 }, () => call(s, 'casino_slot_spin', { p_machine: 'classic', p_bet: 10 }, IPHONE)));
  ok(burst.filter(r => r.status === 200).length === 1, 'twenty spins at once: one goes in', burst.map(r => r.status).join());

  // ---- a person on a phone
  const { ctx, page } = await newContext(browser, 'iphone');
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, fan);
  await page.goto(cfg.base + 'casino.html#slots');
  await page.getByTestId('casino-welcome-ok').or(page.locator('#cz-welcome-ok')).first().click();
  const spin = page.locator('[data-testid="slots-spin"]:visible').first();
  await spin.waitFor();
  psql(`update casino_door_cfg set sitekey = '${BLOCK}' where id`);
  await spin.click();
  await page.getByTestId('casino-human').waitFor();
  await page.getByTestId('casino-human-again').waitFor({ timeout: 20000 });
  await page.screenshot({ path: `${SHOTS}/door-blocked.png` });
  await noHorizontalScroll(page, 'door card');
  ok(/try again/i.test(await page.getByTestId('casino-human-error').textContent()), 'a browser Cloudflare refuses gets told, no bet');
  await page.getByTestId('casino-human-cancel').click();
  ok(psql(`select balance from casino_wallets where user_id = '${fan.id}'`) === '10000', 'still no chips moved');
  psql(`update casino_door_cfg set sitekey = '${PASS}' where id`);
  await page.waitForTimeout(3000);
  await spin.click();
  const t0 = Date.now();
  await page.waitForFunction(() => !document.querySelector('[data-testid="casino-human"]'), null, { timeout: 15000, polling: 50 });
  await page.waitForTimeout(500);
  for (let i = 0; i < 40 && psql(`select count(*) from casino_ledger where user_id = '${fan.id}' and game = 'slots'`) === '0'; i++) await page.waitForTimeout(250);
  ok(psql(`select count(*) from casino_ledger where user_id = '${fan.id}' and game = 'slots' and delta < 0`) === '1', `a person passes and the same spin goes in (${Date.now() - t0} ms, no second tap)`);
  await page.waitForTimeout(5000);
  await spin.click();
  await page.waitForTimeout(1500);
  ok(await page.getByTestId('casino-human').count() === 0, 'the next spin asks nothing');
  ok(psql(`select count(*) from casino_ledger where user_id = '${fan.id}' and game = 'slots' and delta < 0`) === '2', 'and counts');

  ok(pageErrors(page).length === 0, 'no page errors', pageErrors(page).slice(0, 4).join(' | '));
  await ctx.close();
  psql('update casino_door_cfg set enabled = false where id');
  ok((await call(s, 'casino_slot_spin', { p_machine: 'classic', p_bet: 10 }, 'node')).status === 200, 'off switch: nobody is checked');
  psql('update casino_door_cfg set enabled = true where id');
}

async function scene() {
  const [bot, fan] = [await makeUser(cfg, 1), await makeUser(cfg, 2)];
  const s = await session(cfg, bot);
  await call(s, 'casino_enter', {}, IPHONE);
  await call(await session(cfg, fan), 'casino_enter', {}, IPHONE);
  psql(`insert into casino_human (user_id, session_id, agent, how) values ('${bot.id}', '*', '', 'test')`);   // guard() plays with the check
  const { ctx, page } = await newContext(browser, 'iphone');
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, fan);
  psql(`update casino_wallets set balance = 21117 where user_id = '${bot.id}'`);
  psql(`select casino_arrest_seize('e2e-${Date.now()}', '${bot.id}', '${JSON.stringify({ hands: 14, spins: 12, minutes: 9, wagered: 81498, returned: 68448, reloads: 12, start: '10:18 PM', day: 'Tuesday night' })}')`);
  ok(psql(`select balance from casino_wallets where user_id = '${bot.id}'`) === '0', 'seized to zero');
  const watch = async (p, who) => {
    for (const id of ['chair', 'floor', 'grab', 'room', 'shuffler', 'tv', 'shoes', 'mallet']) {
      await p.locator(`[data-testid="casino-cine"][data-scene="${id}"]`).waitFor({ timeout: 15000 });
      await p.waitForTimeout(id === 'mallet' ? 3800 : 1800);
      await p.screenshot({ path: `${SHOTS}/${who}-${id}.png` });
    }
    await p.getByTestId('arrest-next').waitFor({ timeout: 15000 });
    await p.waitForTimeout(3600);
    await p.screenshot({ path: `${SHOTS}/${who}-charges.png` });
    await p.getByTestId('arrest-next').click();
    for (const id of ['seized', 'toss']) {
      await p.locator(`[data-testid="casino-cine"][data-scene="${id}"]`).waitFor({ timeout: 15000 });
      await p.waitForTimeout(1500);
      await p.screenshot({ path: `${SHOTS}/${who}-${id}.png` });
    }
    await p.getByTestId('arrest-done').waitFor({ timeout: 15000 });
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${SHOTS}/${who}-mugshot.png` });
    await noHorizontalScroll(p, 'mugshot');
  };
  await page.goto(cfg.base + 'casino.html');
  await watch(page, 'other');
  ok(await page.getByTestId('arrest-mugshot').isVisible(), 'another player watches the whole scene');
  await page.getByTestId('arrest-done').click();
  await page.reload();
  await page.locator('#cz-casino').waitFor();
  await page.waitForTimeout(3000);
  ok(await page.getByTestId('casino-cine').count() === 0, 'only once');
  ok(pageErrors(page).length === 0, 'no page errors', pageErrors(page).slice(0, 4).join(' | '));
  await ctx.close();

  const me = await newContext(browser, 'iphone');
  await signInFast(cfg, me.page, bot);
  await me.page.goto(cfg.base + 'casino.html');
  await me.page.getByTestId('casino-cine').waitFor({ timeout: 15000 });
  ok(await me.page.getByTestId('casino-cine-skip').isVisible(), 'Skip is there the first time');
  await me.page.waitForTimeout(1500);
  ok(/That is not you/.test(await me.page.getByTestId('casino-cine-caption').textContent()), 'the player in it is "you"');
  await me.page.screenshot({ path: `${SHOTS}/me-chair.png` });
  await me.page.getByTestId('casino-cine-skip').click();
  await me.page.getByTestId('arrest-done').waitFor();
  await me.page.waitForTimeout(900);
  ok(/21,117/.test(await me.page.getByTestId('arrest-out').textContent()), 'Skip lands on the mugshot with the amount');
  await me.page.screenshot({ path: `${SHOTS}/me-mugshot.png` });
  await me.page.getByTestId('arrest-done').click();
  await me.page.locator('#cz-broke').waitFor({ state: 'visible', timeout: 15000 });
  await me.page.screenshot({ path: `${SHOTS}/me-bail.png` });
  const phrase = await me.page.locator('#cz-broke-phrase').textContent();
  await me.page.fill('#cz-broke-input', phrase);
  await me.page.click('#cz-broke-go');
  await me.page.waitForFunction(() => document.getElementById('cz-broke').hidden, null, { timeout: 20000 });
  ok(psql(`select balance from casino_wallets where user_id = '${bot.id}'`) === '1000', 'bail: the check, the statement, 1,000');
  ok(pageErrors(me.page).length === 0, 'no page errors for him', pageErrors(me.page).slice(0, 4).join(' | '));

  // ---- desktop and reduced motion
  const third = await makeUser(cfg, 3);
  await call(await session(cfg, third), 'casino_enter', {}, IPHONE);
  const d = await newContext(browser, 'desktop');
  await d.page.emulateMedia({ reducedMotion: 'reduce' });
  await signInFast(cfg, d.page, third);
  await d.page.goto(cfg.base + 'casino.html');
  await d.page.getByTestId('casino-cine').waitFor({ timeout: 15000 });
  await d.page.waitForTimeout(800);
  await d.page.screenshot({ path: `${SHOTS}/desk-chair.png` });
  await d.page.getByTestId('casino-cine-skip').click();
  await d.page.getByTestId('arrest-done').waitFor();
  await d.page.screenshot({ path: `${SHOTS}/desk-mugshot.png` });
  ok(pageErrors(d.page).length === 0, 'reduced motion on a desktop: no errors', pageErrors(d.page).slice(0, 4).join(' | '));

  // ---- undo
  const key = psql(`select key from casino_arrests where user_id = '${bot.id}'`);
  psql(`select casino_arrest_undo('${key}')`);
  ok(psql(`select balance from casino_wallets where user_id = '${bot.id}'`) === '22117', 'undo gives back exactly 21,117');
  ok((await call(s, 'casino_arrest', {}, IPHONE)).body === null, 'the scene is gone');
}

// The arrested player's own scene (migration 20261223140000): a person first, then the scene, then the chips.
async function own() {
  const me = await makeUser(cfg, 4);
  const s = await session(cfg, me);   // the bot: signed in as him, no pass
  await call(s, 'casino_enter', {}, IPHONE);
  const seize = key => psql(`select casino_arrest_seize('${key}', '${me.id}', '{"hands": 14, "spins": 12, "minutes": 9, "start": "10:18 PM", "day": "Tuesday night"}');
    update casino_wallets set balance = 10000 where user_id = '${me.id}'`);
  const key = `e2e-own-${Date.now()}`;
  seize(key);
  const id = Number(psql(`select id from casino_arrests where key = '${key}'`));
  const views = () => psql(`select count(*) from casino_arrest_views where arrest_id = ${id}`);
  const bets = () => psql(`select count(*) from casino_ledger where user_id = '${me.id}' and game = 'slots' and delta < 0`);
  // ---- the bot, straight at the API
  let r = await call(s, 'casino_arrest', {}, IPHONE);
  ok(r.body?.hint === 'human_check' && !r.body.charges, "a bot signed in as him gets the check, not the scene", JSON.stringify(r));
  for (const ua of [IPHONE, AGENT]) r = await call(s, 'casino_arrest_seen', { p_id: id }, ua);
  ok(r.status === 400 && views() === '0', "and can't use up his viewing", JSON.stringify(r));
  // ---- his phone, with a browser Cloudflare won't clear: no scene, no bet, still waiting
  const { ctx, page } = await newContext(browser, 'iphone');
  await page.setViewportSize({ width: 375, height: 667 });
  await signInFast(cfg, page, me);
  const spin = page.locator('[data-testid="slots-spin"]:visible').first();
  const card = page.getByTestId('casino-human'), cine = page.getByTestId('casino-cine');
  psql(`update casino_door_cfg set sitekey = '${BLOCK}' where id`);
  await page.goto(cfg.base + 'casino.html#slots');
  await page.getByTestId('casino-human-again').waitFor({ timeout: 20000 }).catch(async e => {
    await page.screenshot({ path: `${SHOTS}/own-stuck.png` });
    log(await page.evaluate(() => document.body.innerText.slice(0, 600)), page.url(), page._errors.join(' | '));
    throw e;
  });
  ok(await cine.count() === 0, 'he opens the casino: the check comes up before any scene');
  await noHorizontalScroll(page, 'his check');
  await page.screenshot({ path: `${SHOTS}/own-check.png` });
  await page.getByTestId('casino-human-cancel').click();
  await spin.waitFor();
  await page.waitForTimeout(800);
  ok(await cine.count() === 0 && views() === '0', "he doesn't pass: no scene, nothing recorded");
  await spin.click();
  await card.waitFor();
  await page.getByTestId('casino-human-cancel').click();
  await page.waitForTimeout(800);
  ok(bets() === '0', 'and no bet');
  // ---- he passes on that same bet: the scene, then the spin goes in
  psql(`update casino_door_cfg set sitekey = '${PASS}' where id`);
  await page.waitForTimeout(2500);
  await spin.click();
  await cine.waitFor({ timeout: 20000 });
  ok(bets() === '0' && views() === '0', 'he passes: the scene comes before the bet');
  await page.screenshot({ path: `${SHOTS}/own-scene.png` });
  await page.getByTestId('casino-cine-skip').click();
  await page.getByTestId('arrest-done').click();
  for (let i = 0; i < 40 && bets() === '0'; i++) await page.waitForTimeout(250);
  ok(views() === '1' && bets() === '1', 'his view is recorded and the same spin goes in');
  ok(pageErrors(page).length === 0, 'no page errors', pageErrors(page).slice(0, 4).join(' | '));
  // ---- the usual way in: the check at the door, straight into the scene, once
  seize(key + '-2');
  psql(`delete from casino_human where user_id = '${me.id}'`);
  await page.reload();
  await cine.waitFor({ timeout: 25000 });
  ok(await card.count() === 0, 'next arrest: check at the door, then straight into the scene');
  await page.getByTestId('casino-cine-skip').click();
  await page.getByTestId('arrest-done').click();
  await page.reload();
  await page.locator('#cz-casino').waitFor();
  await page.waitForTimeout(3000);
  ok(await cine.count() === 0 && await card.count() === 0, 'once');
  // ---- a page still running the old code: its bet is refused with a sentence, and a refresh plays the scene
  seize(key + '-3');
  await call(s, 'casino_human_verify', { p_token: 'XXXX.DUMMY.TOKEN.XXXX' }, IPHONE);
  r = await call(s, 'casino_slot_spin', { p_machine: 'classic', p_bet: 10 }, IPHONE);
  ok(r.body?.hint === 'arrest' && /Refresh the page/.test(r.body.message), 'an old page: passed, still no bet before the scene', JSON.stringify(r));
  // ---- the door off: straight in, plays, the scene keeps waiting
  psql(`delete from casino_human where user_id = '${me.id}'; update casino_door_cfg set enabled = false where id`);
  await page.reload();
  await spin.waitFor();
  await page.waitForTimeout(1500);
  const before = Number(bets());
  await spin.click();
  for (let i = 0; i < 40 && Number(bets()) === before; i++) await page.waitForTimeout(250);
  ok(Number(bets()) === before + 1 && await cine.count() === 0 && await card.count() === 0, 'door off: not locked out, no check, no scene');
  ok(psql(`select casino_arrest_due('${me.id}') is not null`) === 't', 'and it still waits for him');
  psql('update casino_door_cfg set enabled = true where id');
  await ctx.close();
  psql(`select casino_arrest_undo(key) from casino_arrests where user_id = '${me.id}'`);
}

try {
  psql(`update casino_door_cfg set enabled = true, sitekey = '${PASS}' where id`);
  if (['all', 'guard'].includes(PART)) await guard();
  if (['all', 'scene'].includes(PART)) await scene();
  if (['all', 'own'].includes(PART)) await own();
} finally {
  await browser.close();
  log(await cleanup(cfg));
}
log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
