// tools/casino/e2e/vegas.mjs: Picky's Casino Las Vegas end to end, in a real browser.
//
//   node tools/casino/e2e/vegas.mjs local [--team-base 3500] [--shots DIR]
//
// A (iPhone) crosses 100,000, gets the gold invitation, accepts (+50,000), rides
// the trip (frames frozen for screenshots), lands in the Vegas room, busts a
// blackjack hand under 100,000 (the hand plays out, security walks over, then the
// throw-out), sits on the curb, robs the casino and fails (jail, the
// Players Club bail), climbs back, gets thrown out again, robs it and wins
// (helicopter, Evil Picky's welcome, the Evil room). Leaderboard badges and the
// reduced-motion still frames last. LOCAL ONLY: balances and the heist roll are
// staged through psql. Every test user is removed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { config, makeUser, cleanup, newContext, signInFast, session, rpcAs, launch, log } from './lib.mjs';

const argv = process.argv.slice(2);
const target = argv[0] || 'local';
if (target !== 'local') throw new Error('vegas.mjs is local-only');
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cfg = config(target, arg('--base'));
cfg.teamBase = Number(arg('--team-base', 3500));
const PG = process.env.CASINO_PG || 'postgresql://postgres:postgres@127.0.0.1:57622/postgres';
const psql = sql => execFileSync('psql', [PG, '-v', 'ON_ERROR_STOP=1', '-Atc', sql], { encoding: 'utf8' }).trim();
const SHOTS = arg('--shots');
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const ROLL_SQL = (() => {
  const m = readFileSync(new URL('../../../supabase/migrations/20261212130000_casino_vegas.sql', import.meta.url), 'utf8')
    .match(/create or replace function public\.casino_secure_roll\(\)[\s\S]*?\$\$;/);
  return m[0];
})();
const rigRoll = r => psql(`create or replace function public.casino_secure_roll() returns double precision language sql volatile as $$ select ${r}::double precision $$`);

const results = [];
async function step(what, fn) {
  try { await fn(); results.push(['PASS', what]); log('PASS', what); }
  catch (e) { results.push(['FAIL', what, String(e?.stack || e)]); log('FAIL', what, String(e?.message || e).split('\n')[0]); }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const wait = ms => new Promise(r => setTimeout(r, ms));

const browser = await launch();
try {
  const A = await makeUser(cfg, 1);
  psql(`update teams set team_name = 'Vegas Kowalski' where team_id = ${A.team_id}`);
  const S = await session(cfg, A);
  await rpcAs(cfg, S, 'casino_enter');
  const bal = n => psql(`update casino_wallets set balance = ${n} where user_id = '${A.id}'`);
  const vip = () => JSON.parse(psql(`select row_to_json(v) from casino_vip v where user_id = '${A.id}'`) || 'null');
  const { ctx, page } = await newContext(browser, 'iphone');
  await signInFast(cfg, page, A);
  const scene = async (id, settle = 1200) => {
    await page.locator(`[data-testid="casino-cine"][data-scene="${id}"]`).waitFor({ timeout: 45000 });
    await wait(settle);
  };
  const header = () => page.evaluate(() => Number(document.getElementById('cz-balance').textContent.replace(/\D/g, '')));   // what the player is shown
  const holdNext = async id => { await page.evaluate(h => { window.__czCineHold = h; window.__czCineNext(); }, id); };
  const settle = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await step('crossing 100,000 brings the gold invitation', async () => {
    bal(120000);
    must(vip()?.status === 'invited', 'server invite');
    await page.goto(cfg.base + 'casino.html');
    await page.getByTestId('casino-vip-invite').waitFor({ timeout: 45000 });
    const t = await page.getByTestId('casino-vip-invite-text').textContent();
    must(/all-inclusive trip to Picky's Casino in Las Vegas/.test(t) && /50,000/.test(t) && /2% boost/.test(t) && !/—/.test(t), t);
    await wait(700);
    await shot(page, 'vegas-01-invite');
  });

  await step('Not now closes it; the next visit asks again', async () => {
    await page.getByTestId('casino-vip-later').click();
    must(!(await page.getByTestId('casino-vip-invite').count()), 'closed');
    await page.reload();
    await page.getByTestId('casino-vip-invite').waitFor({ timeout: 45000 });
  });

  await step('accept pays 50,000 and the trip plays: tarmac, butler, Strip, doorman, lobby, handshake, table', async () => {
    await page.evaluate(() => { window.__czCineHold = 'tarmac'; });
    await page.getByTestId('casino-vip-accept').click();
    await scene('tarmac', 1800); await shot(page, 'vegas-02-tarmac');
    must(Number(psql(`select balance from casino_wallets where user_id = '${A.id}'`)) === 170000, 'paid 50,000');
    must(await page.getByTestId('casino-cine-skip').isHidden(), 'first viewing: no skip');
    await holdNext('cabin'); await scene('cabin', 2200);
    must(/Your seafood and caviar, Mr\. Kowalski\./.test(await page.getByTestId('casino-cine-bubble').textContent()), 'butler line');
    await shot(page, 'vegas-03-butler');
    await holdNext('flyover'); await scene('flyover', 1800); await shot(page, 'vegas-04-flyover');
    await holdNext('strip'); await scene('strip', 1900); await shot(page, 'vegas-05-strip');
    await holdNext('door'); await scene('door', 1900); await shot(page, 'vegas-06-doorman');
    await holdNext('lobby'); await scene('lobby', 1900); await shot(page, 'vegas-07-lobby');
    await holdNext('greet'); await scene('greet', 3200);
    must(/Welcome to my casino, Mr\. Kowalski\. We're very thrilled to have you here\./.test(await page.getByTestId('casino-cine-bubble').textContent()), 'greeting');
    await shot(page, 'vegas-08-handshake');
    await holdNext(''); await scene('table', 900);
    await page.getByTestId('casino-cine-picker').waitFor();
    await shot(page, 'vegas-09-table');
    await page.getByTestId('casino-cine-picker').getByRole('button', { name: 'Blackjack' }).click();
    await page.locator('body.cz-vegas').waitFor({ timeout: 45000 });
    await page.getByTestId('casino-tab-leaderboard').click();   // the room bar lives in the lobby on a phone (b289763)
    await page.getByTestId('casino-vip-inside').waitFor();
    must(/\+2%/.test(await page.getByTestId('casino-vip-inside').textContent()), 'Vegas bar says +2%');
    await wait(800);
    await shot(page, 'vegas-10-room');
  });

  await step('the room is server-side: room vegas, +2, no max bet', async () => {
    const st = await rpcAs(cfg, S, 'casino_status');
    must(st.diamond.room === 'vegas' && st.diamond.room_pct === 2 && st.diamond.max_bet === null, JSON.stringify(st.diamond).slice(0, 200));
  });

  await step('no limits in Vegas: a 200,000 slot bet plays, the bet box Max is the whole wallet', async () => {
    bal(400000);
    const r = await rpcAs(cfg, S, 'casino_slot_spin', { p_machine: 'classic', p_bet: 200000 });
    must(r && r.balance != null, JSON.stringify(r).slice(0, 200));
    const led = psql(`select delta from casino_ledger where user_id = '${A.id}' and game = 'slots' order by id desc limit 1`);
    must(Number(led) === -200000 || Number(led) > 0, `200,000 taken (${led})`);
    bal(400000);
    await settle();
    const cap = await page.locator('.cbet-cap').first().textContent().catch(() => '');
    must(!/max 50,000/i.test(cap || ''), `no 50,000 max in the caption (${cap})`);
  });

  await step('a blackjack bust under 100,000: the hand plays out on screen, security walks over, then the throw-out', async () => {
    bal(110000);
    await page.getByTestId('casino-tab-blackjack').click();
    if (await page.getByTestId('bj-solo').isVisible()) await page.getByTestId('bj-solo').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="bj-deal"]').disabled, null, { timeout: 45000 });
    const prev = await page.evaluate(() => document.querySelector('.cbj').dataset.hand);
    psql(`select casino_bj_place('${A.id}', 20000, array[9, 22, 5, 6, 12])`);   // you 10+6, dealer 10+7, the hit is a king
    await page.waitForFunction(h => document.querySelector('.cbj').dataset.hand !== h, prev, { timeout: 65000 });   // dealt behind the page's back: its next check-in
    await page.waitForFunction(() => !document.querySelector('[data-testid="bj-hit"]').disabled, null, { timeout: 8000 });
    await page.evaluate(() => { window.__czCineHold = 'escort'; });
    await page.getByTestId('bj-hit').click();
    const t0 = Date.now();
    await page.getByTestId('casino-vip-security').waitFor({ timeout: 45000 });
    must(vip().status === 'out', 'server kick right away');
    const table = () => page.evaluate(() => ({
      kick: !!document.querySelector('[data-cine="cz-cine-kick"]'),
      mine: document.querySelectorAll('.cbj-hands .cbj-card').length,
      dealer: document.querySelectorAll('.cbj-dcards .cbj-card:not(.cbj-back)').length,
      result: document.querySelector('[data-testid="bj-result"]').textContent,
      lobby: !document.querySelector('.cbj-lobby').hidden,
      locked: document.querySelector('.cz-wrap').inert,
      go: document.querySelector('[data-testid="casino-vip-security-go"]')?.disabled,
    }));
    let t = await table();
    must(!t.kick, 'no throw-out over the hand');
    must(t.mine === 3 && t.dealer === 2, `every card on the felt (you ${t.mine}, dealer face up ${t.dealer})`);
    must(/Bust/.test(t.result), `bust result showing (${t.result})`);
    must(!t.lobby, 'the felt stays up (no lobby over the hand)');
    must(t.locked, 'table locked: no more bets');
    must(t.go === true, 'Continue waits out the minimum');
    await page.locator('.cbj-felt').scrollIntoViewIfNeeded();
    await shot(page, 'vegas-11a-bust-hold');
    await page.waitForFunction(() => !document.querySelector('[data-testid="casino-vip-security-go"]').disabled, null, { timeout: 8000 });
    must(Date.now() - t0 >= 4500, `held at least ~5 s (${Date.now() - t0} ms)`);
    t = await table();
    must(!t.kick && !t.lobby && t.mine === 3 && /Bust/.test(t.result), 'still the hand, still no throw-out');
    await page.getByTestId('casino-vip-security-go').click();
    await page.locator('[data-testid="casino-cine"][data-cine="cz-cine-kick"]').waitFor({ timeout: 5000 });
    must(!(await table()).locked, 'table unlocked under the cinematic');
  });

  await step('under 100,000: security throws them out once, then the curb', async () => {
    must(vip().status === 'out', 'server kick');
    await scene('escort', 1500); await shot(page, 'vegas-11-security');
    await holdNext('toss'); await scene('toss', 1700);
    must((await page.getByTestId('casino-cine-caption').textContent()) === "Security has informed us that you are no longer welcome at Picky's Casino Las Vegas.", 'kick text');
    await shot(page, 'vegas-12-thrown-out');
    await holdNext(''); await scene('curb', 1200);
    await page.getByTestId('casino-curb-rob').waitFor();
    const curb = await page.getByTestId('casino-curb').textContent();
    must(/house secret/i.test(curb) && !/\b\d+ in \d+\b|\d+ ?%|one in five/i.test(curb), `curb never shows the odds (${curb})`);
    await shot(page, 'vegas-13-curb');
    must(vip().kick_seen_no === 1, 'kick marked seen');
  });

  await step('the heist fails: undercover, vault, shootout, busted, jail; the Players Club posts bail', async () => {
    rigRoll(0.99);
    await page.evaluate(() => { window.__czCineHold = 'undercover'; });
    const before = await header();
    await page.getByTestId('casino-curb-rob').click();
    await scene('undercover', 2200);
    must(/Blend in\. Don't get spotted\./.test(await page.getByTestId('casino-cine-mission').textContent()), 'mission text');
    await shot(page, 'vegas-14-undercover');
    await holdNext('vault'); await scene('vault', 2400); await shot(page, 'vegas-15-vault');
    await holdNext('shootout'); await scene('shootout', 1500); await shot(page, 'vegas-16-shootout');
    await holdNext('busted'); await scene('busted', 1800); await shot(page, 'vegas-17-busted');
    must(await header() === before, `the header gave the bust away before the cell: ${await header()} of ${before}`);
    await holdNext(''); await scene('jail', 900);
    must(await header() === 1000, `the header in the cell: ${await header()}`);
    must(/All your Picky Bucks have been seized\./.test(await page.getByTestId('casino-cine-mission').textContent()), 'seized');
    const btn = await page.getByTestId('casino-jail-bail').textContent();
    must(btn.trim() === 'Players Club posted your bail: $1,000 added', btn);
    await shot(page, 'vegas-18-jail');
    must(Number(psql(`select balance from casino_wallets where user_id = '${A.id}'`)) === 1000, 'seized then 1,000 club bail');
    must(psql(`select note->>'what' from casino_ledger where user_id = '${A.id}' and game = 'robbery' order by id desc limit 1`) === 'robbery failed', 'logged');
    await page.getByTestId('casino-jail-bail').click();
    must(!(await page.getByTestId('casino-broke').isVisible()), 'no statement for a member');
  });

  await step('back over 100,000: a new invite and the trip, no second 50,000 and none promised', async () => {
    bal(130000);
    await settle();
    await page.getByTestId('casino-vip-invite').waitFor({ timeout: 45000 });
    must(!/50,000/.test(await page.getByTestId('casino-vip-invite').textContent()), 'the card promises no gift');
    await wait(700); await shot(page, 'vegas-18b-invite-again');
    await page.getByTestId('casino-vip-accept').click();
    await page.getByTestId('casino-cine-skip').waitFor({ state: 'visible', timeout: 45000 });   // seen before: skippable
    await page.getByTestId('casino-cine-skip').click();
    await page.getByTestId('casino-cine-picker').getByRole('button', { name: 'Slots' }).click();
    await page.locator('body.cz-vegas').waitFor({ timeout: 45000 });
    must(Number(psql(`select balance from casino_wallets where user_id = '${A.id}'`)) === 130000, 'no second gift');
  });

  await step('the heist wins: getaway, then straight into Evil Picky\'s Casino', async () => {
    bal(9000);
    await settle();
    await page.locator('[data-testid="casino-cine"][data-cine="cz-cine-kick"]').waitFor({ timeout: 45000 });
    await page.getByTestId('casino-cine-skip').click();
    await page.getByTestId('casino-curb-rob').waitFor();
    rigRoll(0.05);
    await page.evaluate(() => { window.__czCineHold = 'helicopter'; window.__czCineSpeed = 25; });
    const before = await header();
    await page.getByTestId('casino-curb-rob').click();
    await scene('helicopter', 2600); must(await header() === before, `the header paid the heist before the getaway: ${await header()} of ${before}`); await shot(page, 'vegas-19-helicopter');
    await page.evaluate(() => { window.__czCineSpeed = 1; });
    await holdNext('evil-greet'); await scene('evil-lobby', 1500); await shot(page, 'vegas-20-evil-lobby');
    await page.evaluate(() => window.__czCineNext());
    await scene('evil-greet', 3300);
    must(/Welcome to my casino, Mr\. Kowalski\. I knew you'd be back\. Everyone comes back\./.test(await page.getByTestId('casino-cine-bubble').textContent()), 'evil greeting');
    await shot(page, 'vegas-21-evil-handshake');
    await holdNext(''); await scene('evil-table', 600);
    must(await header() === before + 150000, `the header after the getaway: ${await header()}`);
    must(/The house always wins\. Here it wins a little more\./.test(await page.getByTestId('casino-cine-caption').textContent()), 'evil sign');
    await page.getByTestId('casino-cine-picker').getByRole('button', { name: 'Blackjack' }).click();
    await page.locator('body.cz-evil').waitFor({ timeout: 45000 });
    must(/-2%/.test(await page.getByTestId('casino-vip-inside').textContent()), 'evil odds in the bar');
    await wait(800);
    await shot(page, 'vegas-22-evil-room');
    const v = vip();
    must(v.status === 'evil' && v.evil_club_at && v.club_at, 'both clubs, evil status');
    must(Number(psql(`select balance from casino_wallets where user_id = '${A.id}'`)) === 159000, '+150,000');
  });

  await step('leaderboard badge: one tag per row, Evil Club outranks Evil Picky\'s and Players Club', async () => {
    await page.goto(cfg.base + 'casino.html#leaderboard');
    await page.reload();
    const row = page.locator(`[data-testid="leaderboard-row"][data-team-id="${A.team_id}"]`);
    await row.waitFor({ timeout: 45000 });
    await row.getByTestId('leaderboard-evilclub-mark').waitFor({ timeout: 45000 });
    must(await row.locator('.clb-tag').count() === 1, 'one tag on the row');
    await row.scrollIntoViewIfNeeded();
    await shot(page, 'vegas-23-badges');
  });

  await step('reduced motion: the throw-out comes as still frames', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.locator('#cz-casino').waitFor({ state: 'visible' });
    bal(20000);
    await settle();
    await page.locator('.cv-cine.is-still[data-cine="cz-cine-kick"]').waitFor({ timeout: 45000 });
    must(/demons/.test(await page.getByTestId('casino-cine-caption').textContent()), 'evil escort caption');
    await shot(page, 'vegas-24-still-evil-kick');
  });
  await ctx.close();
} finally {
  try { psql(ROLL_SQL); } catch (e) { log('could not restore casino_secure_roll', e.message); }
  await browser.close();
  log('cleanup:', await cleanup(cfg));
}
const fails = results.filter(r => r[0] === 'FAIL');
for (const f of fails) console.log('FAIL', f[1], '\n   ', f[2]);
console.log(`\n${results.length - fails.length} passed, ${fails.length} failed (${target})`);
process.exit(fails.length ? 1 : 0);
