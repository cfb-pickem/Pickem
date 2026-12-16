// js/casino/history.js: "last 20 results" and this session's stats under a game.
//
// The rows come from casino_history(game) (the caller's own settled rounds,
// newest first, written by the server when each round settles). Session stats
// add up every new row seen since the tab opened (sessionStorage), so they keep
// counting past 20 as long as the page refreshes the panel after each round.

import { fmt } from './ui.js';
import { afterReveal } from './hold.js';
import { routineTotals } from './notice.js';

const CSS = `
.chi{margin-top:.8rem;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);padding:.5rem .75rem}
.chi-stats{display:flex;flex-wrap:wrap;gap:.25rem .9rem;justify-content:center;font:500 .72rem/1.3 'Oswald',sans-serif;
  letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.chi-stats b{color:var(--cz-ivory,#efe8d6);font-weight:500;font-variant-numeric:tabular-nums}.chi-stats .up{color:var(--cz-win,#7cc48a)}.chi-stats .down{color:var(--cz-loss,#e07b6e)}
.chi-strip{display:flex;gap:.25rem;overflow-x:auto;padding:.4rem 0 .2rem;scrollbar-width:none}
.chi-strip::-webkit-scrollbar{display:none}
.chi-pill{flex:0 0 auto;min-width:2.3rem;padding:.15rem .35rem;border-radius:4px;text-align:center;
  font:500 .7rem/1.2 'Oswald',sans-serif;background:var(--cz-panel-2,#1a201c);color:var(--cz-muted,#a29d8e);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.chi-pill.w{color:var(--cz-win,#7cc48a)}
.chi-pill.l{color:var(--cz-loss,#e07b6e)}
.chi details summary{cursor:pointer;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);min-height:32px;display:flex;align-items:center}
.chi table{width:100%;border-collapse:collapse;font-size:.76rem;color:var(--cz-ivory,#efe8d6)}
.chi td{padding:.2rem .3rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));white-space:nowrap}
.chi td.n{text-align:right;font-variant-numeric:tabular-nums}
.chi td.d{white-space:normal;color:var(--cz-muted,#a29d8e)}
`;

function injectCss() {
  if (document.getElementById('casino-hist-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-hist-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const KEY = g => `cz-session-${g}`;
const DZ = 37;

/** Pure: a short label for one history row. */
export function describe(game, r) {
  const s = r.summary || {};
  switch (game) {
    case 'roulette': return s.pocket == null ? 'Spin' : `${s.pocket === DZ ? '00' : s.pocket} (${s.wheel === 'american' ? 'US' : 'EU'})`;
    case 'craps': return Array.isArray(s.dice) ? `${s.dice[0]}+${s.dice[1]} = ${s.sum}` : 'Roll';
    case 'slots': return `${s.machine || 'slots'}${s.free_spins ? `, ${s.free_spins} free spins` : ''}${s.jackpot ? ', JACKPOT' : ''}`;
    case 'poker': return `${s.hand ? String(s.hand).replace(/_/g, ' ') : 'no win'}${s.doubles ? `, doubled ${s.doubles}x` : ''}`;
    case 'blackjack': return Array.isArray(s.hands) ? s.hands.map(h => h.result || h).join(', ') : 'Hand';
    default: return r.kind || '';
  }
}

/** Pure: fold new rows (newest first) into a session tally {rounds, wagered, paid, best, lastId}. */
export function foldSession(tally, rows) {
  const t = { rounds: 0, wagered: 0, paid: 0, best: 0, lastId: 0, ...(tally || {}) };
  const fresh = (rows || []).filter(r => Number(r.id) > t.lastId).sort((a, b) => a.id - b.id);
  for (const r of fresh) {
    t.rounds += 1;
    t.wagered += Number(r.bet || 0);
    t.paid += Number(r.payout || 0);
    t.best = Math.max(t.best, Number(r.payout || 0) - Number(r.bet || 0));
    t.lastId = Number(r.id);
  }
  return t;
}

function readTally(game) {
  try { return JSON.parse(sessionStorage.getItem(KEY(game)) || 'null'); } catch { return null; }
}
function writeTally(game, t) {
  try { sessionStorage.setItem(KEY(game), JSON.stringify(t)); } catch { /* private mode: stats reset on reload */ }
}

/** Mount the panel. Returns {refresh()}. */
export function historyPanel(el, casino, game, { testid = `${game}-history`, onRows = null } = {}) {
  injectCss();
  el.innerHTML = `<div class="chi" data-testid="${testid}">
    <div class="chi-stats" data-testid="${testid}-stats"></div>
    <div class="chi-strip" aria-label="Last results"></div>
    <details><summary>Last 20 results</summary><table><tbody></tbody></table></details>
  </div>`;
  const stats = el.querySelector('.chi-stats');
  const strip = el.querySelector('.chi-strip');
  const body = el.querySelector('tbody');

  function paint(rows, t) {
    const net = t.paid - t.wagered;
    stats.innerHTML = `<span>Session <b>${fmt(t.rounds)}</b> rounds</span><span>Wagered <b>${fmt(t.wagered)}</b></span>`
      + `<span>Net <b class="${net > 0 ? 'up' : net < 0 ? 'down' : ''}">${net > 0 ? '+' : ''}${fmt(net)}</b></span>`
      + `<span>Best <b>${t.best > 0 ? '+' + fmt(t.best) : '0'}</b></span>`
      // the quiet per-win bonuses (Diamond), added up instead of announced every spin
      + routineTotals().map(x => `<span data-testid="${testid}-routine">${x.label} <b class="up">+${fmt(x.total)}</b></span>`).join('');
    strip.innerHTML = rows.map(r => {
      const n = Number(r.payout) - Number(r.bet);
      return `<span class="chi-pill ${n > 0 ? 'w' : n < 0 ? 'l' : ''}" title="${describe(game, r)}">${n > 0 ? '+' : ''}${fmt(n)}</span>`;
    }).join('');
    body.innerHTML = rows.map(r => {
      const n = Number(r.payout) - Number(r.bet);
      const at = new Date(r.at);
      return `<tr><td>${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td><td class="d">${describe(game, r)}</td>`
        + `<td class="n">${fmt(r.bet)}</td><td class="n" style="color:${n > 0 ? '#4ade80' : n < 0 ? '#f87171' : '#e5e7eb'}">${n > 0 ? '+' : ''}${fmt(n)}</td></tr>`;
    }).join('') || '<tr><td colspan="4">Nothing yet. Go lose something.</td></tr>';
  }

  let last = null;
  document.addEventListener('casino:routine', () => { if (last) paint(...last); });

  async function refresh() {
    let rows;
    try { rows = await casino.rpc('casino_history', { p_game: game }); } catch { return; }
    afterReveal(`history:${testid}`, () => take(Array.isArray(rows) ? rows : []));
  }
  function take(rows) {
    let t = readTally(game);
    // First look this session: start counting from the newest row already there.
    if (!t) t = { rounds: 0, wagered: 0, paid: 0, best: 0, lastId: rows.length ? Number(rows[0].id) : 0 };
    else t = foldSession(t, rows);
    writeTally(game, t);
    last = [rows, t];
    paint(rows, t);
    if (onRows) onRows(rows);
  }
  refresh();
  return { refresh };
}
