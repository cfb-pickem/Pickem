// tools/casino/e2e/story-kit.mjs: a phone in a story game, for story.mjs and for playing it by script. Lite stack only (it hands out millions).
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { config, makeUser, session, rpcAs, launch, signInFast, newContext } from './lib.mjs';
export const cfg = config('local');
export const sql = q => execFileSync('psql', [process.env.CASINO_PG, '-Atc', q], { encoding: 'utf8' }).trim();
export const T = (p, id) => p.getByTestId(`story-${id}`);
/** GPU=1 with PW_WS: the browser on another computer, with its real graphics card. */
export const browser = () => (process.env.PW_WS && process.env.GPU ? chromium.connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }) } }) : launch());
let n0 = 10000 + Math.floor(Math.random() * 800000);
/** A player with this much, standing in this room. */
export async function player(have = 50000000, room = 'tenm') {
  const u = await makeUser(cfg, n0++), s = await session(cfg, u); await rpcAs(cfg, s, 'casino_enter'); sql(`select casino_apply('${u.id}', 'slots', ${have} - balance, '{"bet":1}') from casino_wallets where user_id = '${u.id}'; update casino_wallets set room = '${room}' where user_id = '${u.id}'; insert into casino_vip (user_id, status, invite_no, paid_invite, trips, club_at) values ('${u.id}', 'vegas', 1, 1, 1, now()) on conflict (user_id) do update set status = 'vegas', invite_no = 1, paid_invite = 1`);
  const reign = Number(sql('select coalesce(max(reign), 0) from casino_lord')); if (reign) await rpcAs(cfg, s, 'casino_lord_seen', { p_reign: reign }).catch(() => {});   // the coronation would play over the game
  return { ...u, s, rpc: (f, a) => rpcAs(cfg, s, f, a), bal: () => Number(sql(`select balance from casino_wallets where user_id = '${u.id}'`)) };
}
export async function phone(b, u, { vp = { width: 375, height: 740 }, still = false, flat = false, init } = {}) {
  const { page, ctx } = await newContext(b); await page.setViewportSize(vp); if (still) await page.emulateMedia({ reducedMotion: 'reduce' }); await signInFast(cfg, page, u); page._ctx = ctx;
  await page.addInitScript(() => { try { localStorage.setItem('cz-welcomed', '1'); } catch { /* no storage */ } }); if (flat) await page.addInitScript(() => localStorage.setItem('cz-story-flat', '1')); if (init) await page.addInitScript(init);
  await page.addLocatorHandler(page.locator('.cv-modal button, .czl-ok, [data-testid="casino-tenm-tease-ok"], [data-testid="casino-welcome-ok"], [data-testid="casino-palace-ok"]').first(), async m => { await m.click({ timeout: 2000 }).catch(() => {}); }, { noWaitAfter: true });
  await page.goto(`${cfg.base}casino.html?r=${Math.random()}#leaderboard`); await page.locator('#cz-casino').waitFor({ state: 'visible', timeout: 40000 }); return page;
}
export async function openHunt(p, game = 'hunt') { await p.getByTestId(`casino-story-${game}`).click({ timeout: 40000 }); await p.getByTestId('story').waitFor({ timeout: 20000 }); }
/** Wait for the next choice or the last page. 'choice' | 'end'. */
export async function next(p, skip = true) {
  for (let i = 0; i < 400; i++) { const s = await p.evaluate(() => document.querySelector('.st-deck.is-end [data-again]') ? 'end' : document.querySelector('.st-deck.is-choice:not(.is-busy)') ? 'choice' : ''); if (s) return s; if (skip) await T(p, 'skip').click({ timeout: 200 }).catch(() => {}); await p.waitForTimeout(80); }
  throw new Error('nothing happened: ' + await p.evaluate(() => document.querySelector('.st')?.innerText));
}
export async function options(p) { return p.evaluate(() => ({ scene: document.querySelector('.st').dataset.at, holds: document.querySelector('[data-testid="story-holds"]').textContent, take: !!document.querySelector('[data-take]'), o: [...document.querySelectorAll('.st-opt')].map(x => ({ id: x.dataset.o, p: parseInt(x.querySelector('.st-p').textContent), t: x.innerText.replace(/\s+/g, ' ') })) })); }
export async function tap(p, id, spot = 1) { await p.waitForTimeout(360); await T(p, 'opt-' + id).click(); if (await p.evaluate(() => !!document.querySelector('.st-deck.is-pick .st-back'))) { await p.waitForTimeout(300); await T(p, 'spot-' + spot).click(); } }
