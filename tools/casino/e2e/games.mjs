// tools/casino/e2e/games.mjs: drive each game through its data-testids.
import { rpcAs, log } from './lib.mjs';

const tid = (page, id) => page.getByTestId(id);
const bal = async page => Number((await tid(page, 'casino-balance').textContent()).replace(/[^0-9]/g, ''));

// A progressive jackpot can drop on any slot spin or poker deal; its celebration
// covers the floor until the player taps the button.
export async function dismissJackpot(page) {
  const ok = tid(page, 'jackpot-win-ok');
  if (!(await ok.isVisible().catch(() => false))) return false;
  await ok.click();
  await ok.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  return true;
}

async function openTab(page, tab) {
  await dismissJackpot(page);
  await tid(page, `casino-tab-${tab}`).click();
}

async function setBet(page, prefix, amount) {
  const input = tid(page, `${prefix}-amount`);
  await input.waitFor({ state: 'visible', timeout: 15000 });
  await input.fill(String(amount));
  await input.dispatchEvent('change');
}

// ---------------------------------------------------------------- slots
export async function spinOnce(page) {
  const spin = tid(page, 'slots-spin');
  await spin.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="slots-spin"]').disabled, null, { timeout: 15000 });
  await dismissJackpot(page);
  await spin.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="slots-spin"]').disabled, null, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="slots-spin"]');
    const r = document.querySelector('[data-testid="slots-result"]').textContent.trim();
    // At $0 the Spin button stays disabled by design (the broke prompt takes over).
    const broke = document.querySelector('[data-testid="casino-balance"]').textContent.replace(/[^0-9]/g, '') === '0';
    // idle: the round is over, header balance included (it moves after the result, pace.js)
    const idle = document.querySelector('.csl').dataset.state === 'idle';
    return (!b.disabled || broke) && idle && r && !/spinning/i.test(r);
  }, null, { timeout: 20000 });
  return (await tid(page, 'slots-result').textContent()).trim();
}

export async function playSlots(page) {
  await openTab(page, 'slots');
  await setBet(page, 'slots-bet', 50);
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(await spinOnce(page));
  log('  slots results:', seen.join(' | '));
  for (const r of [0, 1, 2]) {
    const box = await tid(page, `slots-reel-${r}`).boundingBox();
    if (!box || box.width < 60) throw new Error(`reel ${r} too small on this screen: ${JSON.stringify(box)}`);
  }
}

// ---------------------------------------------------------------- video poker
export async function playVideoPoker(page) {
  await openTab(page, 'poker');
  await tid(page, 'poker-mode-vp').click();
  for (let hand = 0; hand < 3; hand++) {
    await setBet(page, 'vp-bet', 25);
    await dismissJackpot(page);
    await tid(page, 'vp-deal').click();
    await tid(page, 'vp-draw').waitFor({ state: 'visible', timeout: 15000 });
    // hold the first two cards
    await tid(page, 'vp-card-0').click();
    await tid(page, 'vp-card-1').click();
    await dismissJackpot(page);
    await tid(page, 'vp-draw').click();
    await tid(page, 'vp-deal').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="vp-result"]').textContent.trim().length > 0);
    log('  video poker:', (await tid(page, 'vp-result').textContent()).trim());
  }
}

// ---------------------------------------------------------------- blackjack
const enabled = (page, id) => page.evaluate(i => { const b = document.querySelector(`[data-testid="${i}"]`); return !!b && !b.disabled && b.offsetParent !== null; }, id);
// Check-and-click in one step inside the page: the table UIs re-render on every
// poll, so a separate "is it enabled?" then click() can hit a detached button.
const clickIf = (page, id) => page.evaluate(i => {
  const b = document.querySelector(`[data-testid="${i}"]`);
  if (!b || b.disabled || b.offsetParent === null) return false;
  b.click(); return true;
}, id);
const text = async (page, id) => ((await tid(page, id).textContent().catch(() => '')) || '').trim();

async function bjWaitIdle(page, timeout = 30000) {
  // the round is over for me when I can bet again
  await page.waitForFunction(() => {
    const d = document.querySelector('[data-testid="bj-deal"]');
    return d && !d.disabled && d.offsetParent !== null;
  }, null, { timeout });
}

// Plays my hands in the current round. strategy: { split, double, hit }
async function bjPlayRound(page, want, timeout = 60000) {
  const did = { split: false, double: false, hit: false };
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await enabled(page, 'bj-deal')) return did;
    // dealer shows an ace: answer the insurance question (no insurance, no even money)
    if (await clickIf(page, 'bj-no-insurance')) { await page.waitForTimeout(350); continue; }
    if (want.split && await clickIf(page, 'bj-split')) did.split = true;
    else if (want.double && await clickIf(page, 'bj-double')) did.double = true;
    else if (want.hit && !did.hit && await clickIf(page, 'bj-hit')) did.hit = true;
    else await clickIf(page, 'bj-stand');
    await page.waitForTimeout(350);
  }
  throw new Error('blackjack round never finished');
}

export async function playBlackjackSolo(page) {
  await openTab(page, 'blackjack');
  await tid(page, 'bj-solo').click();
  await tid(page, 'bj-deal').waitFor({ state: 'visible', timeout: 15000 });
  const seen = { split: false, double: false, hit: false, results: [] };
  for (let hand = 0; hand < 120 && !(seen.split && seen.double && seen.hit && hand >= 3); hand++) {
    await bjWaitIdle(page);
    await setBet(page, 'bj-bet', 10);
    await tid(page, 'bj-deal').click();
    await page.waitForTimeout(300);
    const did = await bjPlayRound(page, { split: !seen.split, double: !seen.double && seen.split, hit: !seen.hit });
    for (const k of ['split', 'double', 'hit']) seen[k] = seen[k] || did[k];
    await page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim().length > 0, null, { timeout: 10000 });
    seen.results.push(await text(page, 'bj-result'));
  }
  log('  blackjack results:', seen.results.slice(-6).join(' | '), `(${seen.results.length} hands)`);
  if (!seen.split || !seen.double || !seen.hit) throw new Error('did not get to split, double and hit: ' + JSON.stringify(seen));
}

async function joinTable(page, tab, joinId) {
  await openTab(page, tab);
  await tid(page, joinId).click();
}

export async function blackjackTable(seats) {
  for (const s of seats) await joinTable(s.page, 'blackjack', 'bj-join');
  const ids = [];
  for (const s of seats) {
    await s.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
    ids.push(await text(s.page, 'bj-table-id'));
  }
  if (new Set(ids).size !== 1) throw new Error('players landed at different tables: ' + ids.join(','));
  for (const s of seats) await s.page.waitForFunction(() => document.querySelector('[data-testid="bj-seat-count"]').textContent.trim().startsWith('6'), null, { timeout: 15000 });
  log('  blackjack table', ids[0], 'seated 6');
  // everyone bets (in parallel, like six phones)
  await Promise.all(seats.map(async (s, i) => {
    await bjWaitIdle(s.page);
    await setBet(s.page, 'bj-bet', 20 + i * 5);
    await tid(s.page, 'bj-deal').click();
  }));
  // everyone plays (one hits, others stand) and settles
  const before = seats.map(s => s.page);
  await Promise.all(seats.map((s, i) => bjPlayRound(s.page, { hit: i % 2 === 0 }, 90000)));
  await Promise.all(seats.map(s => s.page.waitForFunction(() => document.querySelector('[data-testid="bj-result"]').textContent.trim().length > 0, null, { timeout: 20000 })));
  const res = [];
  for (const s of seats) res.push(`${s.user.name}: ${await text(s.page, 'bj-result')}`);
  log('  ' + res.join(' | '));
  // server agrees no money is still riding
  for (const s of seats) {
    const st = await rpcAs(s.cfg || seatsCfg, s.sess, 'casino_status');
    if (Number(st.riding) !== 0) throw new Error(`${s.user.name} still has ${st.riding} riding after the hand`);
  }
  return before;
}
let seatsCfg = null;
export function setCfg(c) { seatsCfg = c; }

export async function blackjackSeventh(six, seventh) {
  const first = await text(six[0].page, 'bj-table-id');
  await joinTable(seventh.page, 'blackjack', 'bj-join');
  await seventh.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="bj-table-id"]')?.textContent || ''), null, { timeout: 15000 });
  const mine = await text(seventh.page, 'bj-table-id');
  if (mine === first) throw new Error('seventh player was seated at the full table ' + first);
  const n = await text(seventh.page, 'bj-seat-count');
  if (!n.startsWith('1')) throw new Error('seventh player table seat count: ' + n);
  // a direct join of the full table is refused
  let refused = '';
  try { await rpcAs(seatsCfg, seventh.sess, 'casino_sit', { p_game: 'blackjack', p_solo: false, p_table: Number(first) }); }
  catch (e) { refused = String(e); }
  if (!/table full|leave your table/.test(refused)) throw new Error('joining the full table was not refused: ' + refused);
  // the seventh plays a hand alone at the new table
  await bjWaitIdle(seventh.page);
  await setBet(seventh.page, 'bj-bet', 15);
  await tid(seventh.page, 'bj-deal').click();
  await bjPlayRound(seventh.page, {}, 90000);
  log('  seventh player: table', mine, '(full table', first + ')');
}

// ---------------------------------------------------------------- racing
async function raceOnce(page, horse, bet) {
  await tid(page, `race-horse-${horse}`).click();
  await setBet(page, 'race-bet', bet);
  const prev = await text(page, 'race-result');
  await page.waitForFunction(() => { const b = document.querySelector('[data-testid="race-go"]'); return b && !b.disabled; }, null, { timeout: 30000 });
  await tid(page, 'race-go').click();
  return prev;
}
async function waitRaceResult(page, prev) {
  // races run about a minute and pay a few seconds after the horses cross the line
  await page.waitForFunction(p => { const t = document.querySelector('[data-testid="race-result"]').textContent.trim(); return t && t !== p; }, prev, { timeout: 120000 });
  await page.waitForTimeout(5000);
  return text(page, 'race-result');
}

export async function playRacingSolo(page) {
  await openTab(page, 'racing');
  await tid(page, 'race-solo').click();
  await tid(page, 'race-horse-1').waitFor({ state: 'visible', timeout: 15000 });
  for (let i = 0; i < 2; i++) {
    const prev = await raceOnce(page, 1 + i * 2, 40);
    log('  race:', await waitRaceResult(page, prev));
  }
}

export async function racingTogether(seats) {
  for (const s of seats) await joinTable(s.page, 'racing', 'race-join');
  const ids = [];
  for (const s of seats) {
    await s.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="race-table-id"]')?.textContent || ''), null, { timeout: 15000 });
    ids.push(await text(s.page, 'race-table-id'));
  }
  if (new Set(ids).size !== 1) throw new Error('racers at different tables: ' + ids.join(','));
  for (const s of seats) await s.page.waitForFunction(n => document.querySelector('[data-testid="race-seat-count"]').textContent.trim().startsWith(String(n)), seats.length, { timeout: 15000 });
  const prevs = await Promise.all(seats.map((s, i) => raceOnce(s.page, i + 1, 30 + i * 10)));
  const res = await Promise.all(seats.map((s, i) => waitRaceResult(s.page, prevs[i])));
  log('  race results:', res.join(' | '));
  const states = [];
  for (const s of seats) states.push(await rpcAs(seatsCfg, s.sess, 'casino_race_state'));
  const winners = states.map(st => JSON.stringify((st.last_result && (st.last_result.order || st.last_result.winner)) ?? st.order));
  if (new Set(winners).size !== 1) throw new Error('players saw different races: ' + winners.join(' vs '));
  for (const st of states) if (Number(st.balance) < 0) throw new Error('negative balance');
}

// ---------------------------------------------------------------- hold'em
export async function holdemTogether(seats) {
  for (const s of seats) {
    await openTab(s.page, 'poker');
    await tid(s.page, 'poker-mode-holdem').click();
    await tid(s.page, 'holdem-join').click();
    await setBet(s.page, 'holdem-buyin', 1000);
    await tid(s.page, 'holdem-buyin-go').click();
  }
  const ids = [];
  for (const s of seats) {
    await s.page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="holdem-table-id"]')?.textContent || ''), null, { timeout: 15000 });
    ids.push(await text(s.page, 'holdem-table-id'));
  }
  if (new Set(ids).size !== 1) throw new Error("hold'em players at different tables: " + ids.join(','));
  const handNo = async p => Number((await text(p, 'holdem-hand-no')).replace(/[^0-9]/g, '') || 0);
  await seats[0].page.waitForFunction(() => Number((document.querySelector('[data-testid="holdem-hand-no"]')?.textContent || '').replace(/[^0-9]/g, '') || 0) >= 1, null, { timeout: 30000 });
  const start = await handNo(seats[0].page);
  const t0 = Date.now();
  // Play until two hands are complete: check when you can, else call.
  while (Date.now() - t0 < 180000) {
    if ((await handNo(seats[0].page)) >= start + 2) break;
    for (const s of seats) {
      if (!(await clickIf(s.page, 'holdem-check'))) await clickIf(s.page, 'holdem-call');
    }
    await seats[0].page.waitForTimeout(400);
  }
  if ((await handNo(seats[0].page)) < start + 2) throw new Error("hold'em hands did not complete");
  const res = [];
  for (const s of seats) res.push(await text(s.page, 'holdem-result'));
  log("  hold'em results:", res.join(' | '));
  if (res.every(r => !r)) throw new Error('no hand result shown');
  // stand everyone up (fold first if a new hand is underway)
  for (const s of seats) {
    for (let i = 0; i < 40; i++) {
      await clickIf(s.page, 'holdem-stand');
      await s.page.waitForTimeout(500);
      const st = await rpcAs(seatsCfg, s.sess, 'casino_status');
      if (Number(st.riding) === 0) break;
    }
    const st = await rpcAs(seatsCfg, s.sess, 'casino_status');
    if (Number(st.riding) !== 0) throw new Error(`${s.user.name} could not stand up (riding ${st.riding})`);
  }
}

// ---------------------------------------------------------------- broke
// All-in on the slots until the wallet hits zero.
export async function goBroke(page, sess, cfg) {
  await openTab(page, 'slots');
  for (let i = 0; i < 80; i++) {
    const b = await bal(page);
    if (b === 0) return;
    if (await tid(page, 'casino-broke').isVisible()) return;
    await dismissJackpot(page);
    await tid(page, 'slots-bet-max').click();
    await spinOnce(page);
    await page.waitForTimeout(300);
  }
  const st = await rpcAs(cfg, sess, 'casino_status');
  throw new Error('never went broke in 80 all-in spins; balance ' + st.balance);
}
