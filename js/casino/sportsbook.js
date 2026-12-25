// js/casino/sportsbook.js: the Sportsbook tab. Play money on real games.
//
// casino_sports_state() is the whole tab: the games still open with their lines, and my own tickets.
// casino_sports_bet() takes the slip with the line and price the player saw; if either moved it takes nothing
// and sends the new ones, and the button becomes "Take the new price". Lines, closing times, limits, payouts and
// settling are all the server's (supabase/migrations/*_casino_sportsbook.sql, *_casino_sports_*.sql). The page asks again by
// itself: every 15 seconds while a game is on, every 30 otherwise. One pick is a single, 2 to 6 a parlay.
// In-game bets: casino_sports_live_state() is the live games' scores and prices, asked every 4 seconds. casino_sports_live_bet()
// only asks; the server waits a few seconds and decides on a price read after that. Until then nothing has been taken.
import { freshShell } from './fresh.js';
import { toMark } from './pulse.js';
import { fmt } from './ui.js';
import { mountSlip } from './slip.js';
import { priceText, combine, spreadText, quote, pickText, byDay, timeText, dayTimeText, gameText, standing, agoText, moved, pauseText, RESULT } from './sportsLogic.js';
import mountMarkets from './markets.js';
import { mountTitle } from './title.js';
import { mountCashout } from './cashout.js';
import { mountMany } from './cashmany.js';

const POLL_MS = 30000, POLL_LIVE_MS = 15000, PRICES_MS = 5000, MOVED_MS = 20000;
const ANSWER_MS = 6000, BOARD_MS = 12000, OLD_MS = 20000, FINGER_MS = 10000;   // no answer by then (live prices, the whole tab): ask again; live prices older than this are off; no tap lasts longer

const CSS = `
.csb{max-width:44rem;margin:0 auto;color:var(--cz-ivory,#efe8d6);padding-bottom:6rem}
.csb [hidden]{display:none!important}
.csb button{font-family:'Oswald',sans-serif;cursor:pointer}
.csb-lg{display:flex;gap:.35rem;flex-wrap:wrap;justify-content:center;margin:0 0 .6rem}
.csb-lg button{min-height:40px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);font-weight:500;font-size:.8rem;letter-spacing:.03em}
.csb-lg button[aria-pressed="true"]{color:var(--cz-ivory,#efe8d6);border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.csb-day{font:500 .8rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:1rem .1rem .45rem}
.csb-day:first-child{margin-top:.2rem}
.csb-day{display:flex;justify-content:space-between;align-items:baseline;gap:.75rem}
.csb-day small{font:400 .74rem/1 'Roboto',sans-serif;letter-spacing:0;text-transform:none;color:var(--cz-muted,#a29d8e)}
.csb-lv{display:grid;grid-template-columns:minmax(0,1fr) 2.4rem minmax(5.4rem,auto);gap:.15rem .6rem;align-items:center}
.csb-lv b{font:500 1.15rem/1.2 'Oswald',sans-serif;text-align:right;font-variant-numeric:tabular-nums}
.csb-lv i{font-style:normal;font-size:.8rem;line-height:1.35;text-align:right;grid-column:3;grid-row:1/3;color:var(--cz-brass-hi,#dfbd6e)}
.csb-lv .is-behind{color:var(--cz-muted,#a29d8e)}
.csb-lv.is-over i{color:var(--cz-muted,#a29d8e)}
.csb-on .csb-hd span:first-child{color:var(--cz-brass-hi,#dfbd6e);font-size:.8rem}
.csb-tm{display:flex;justify-content:space-between;align-items:baseline;gap:.4rem;min-width:0}
.csb-tm b{font:500 1.1rem/1.15 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-note{font-size:.78rem;line-height:1.35;color:var(--cz-muted,#a29d8e);margin:.4rem 0 0}
.csb-o.is-moved{border-color:var(--cz-brass-hi,#dfbd6e)}
.csb-g{background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.5rem .6rem .6rem;margin-bottom:.5rem}
.csb-row{display:grid;grid-template-columns:minmax(0,1fr) repeat(3,minmax(0,4.3rem));gap:.35rem;align-items:center}
.csb-row+.csb-row{margin-top:.35rem}
.csb-hd{font-size:.72rem;color:var(--cz-muted,#a29d8e)}
.csb-hd span+span{text-align:center}
.csb-t{font:500 .95rem/1.15 'Oswald',sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.csb-o{min-height:44px;padding:.15rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6);font-size:.92rem;font-weight:500;line-height:1.15;font-variant-numeric:tabular-nums}
.csb-o small{display:block;font-size:.72rem;font-weight:400;color:var(--cz-muted,#a29d8e)}
.csb-o[aria-pressed="true"]{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a);color:#17130a}
.csb-o[aria-pressed="true"] small{color:#3a2f12}
.csb-none{text-align:center;color:var(--cz-muted,#a29d8e);padding:2.2rem 1rem;font-size:.92rem;line-height:1.45}
.csb-rules{color:var(--cz-muted,#a29d8e);font-size:.78rem;line-height:1.5;margin:1rem .1rem 0}
.csb-rules summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--cz-ivory,#efe8d6)}
.csb-rules li{margin:.2rem 0 .2rem 1rem;list-style:disc}
.csb-o.is-off{opacity:.35}
.csb-tk{background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.6rem .7rem;margin-bottom:.5rem}
.csb-tk header{display:flex;justify-content:space-between;gap:.6rem;font:500 .95rem/1.3 'Oswald',sans-serif}
.csb-tk header b{font-weight:500}
.csb-tk .won{color:var(--cz-win,#7cc48a)}.csb-tk .lost{color:var(--cz-loss,#e07b6e)}.csb-tk .refunded,.csb-tk .cashed{color:var(--cz-muted,#a29d8e)}
.csb-dot{width:.8rem;height:.8rem;border-radius:50%;border:2px solid var(--cz-muted,#a29d8e);align-self:center}
.csb-dot.k-win:not(.k-on){background:var(--cz-win,#7cc48a);border-color:var(--cz-win,#7cc48a)}.csb-dot.k-lose:not(.k-on){background:var(--cz-loss,#e07b6e);border-color:var(--cz-loss,#e07b6e)}
.csb-dot.k-on{border-color:var(--cz-brass-hi,#dfbd6e);animation:csb-on 1.6s ease-in-out infinite}
@keyframes csb-on{50%{background:var(--cz-brass-hi,#dfbd6e)}}
@media (prefers-reduced-motion:reduce){.csb-dot.k-on{animation:none}}
.csb-l{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:.1rem .6rem;padding:.35rem 0 0;font-size:.9rem;line-height:1.3}
.csb-l small{grid-column:2/-1;color:var(--cz-muted,#a29d8e);font-size:.78rem}
.csb-l .r-win{color:var(--cz-win,#7cc48a)}.csb-l .r-lose{color:var(--cz-loss,#e07b6e)}.csb-l .r-push,.csb-l .r-void,.csb-l .r-even{color:var(--cz-muted,#a29d8e)}
`;

const RULES = `<details class="csb-rules" data-testid="sports-rules"><summary>How it works</summary><ul>
<li>Tap a price and it's on your slip. Bet each pick by itself (Singles), or two to six picks from different games as one Parlay: every pick has to win.</li>
<li>Two picks from the same game can't be one parlay. They rise and fall together, and there is no fair price for that.</li>
<li>Your line and price lock when you place the bet. Betting on the next games closes at kickoff.</li>
<li>Some games can be bet while they're played, one pick at a time. Live lines are for the whole game, so the score so far counts. A live bet waits a few seconds and only goes in if the price and the score held. If not, nothing is taken.</li>
<li>Live betting pauses after a score, and closes for the last two minutes of football, the last minute of basketball, and overtime.</li>
<li>Lines and scores refresh by themselves. A price that just moved gets a gold edge.</li>
<li>Overtime counts. A tie with the line is a push: a single gets its stake back, a parlay drops that pick and pays on the rest.</li>
<li>A game that's called off, or has no result 48 hours after it was due to start, counts like a push.</li>
<li>Payouts round down to a whole Picky Buck. One ticket pays <span data-maxpay></span> at most, and you can have <span data-maxopen></span> open.</li>
<li>The room and Diamond bonuses don't apply here. Bets pay the posted price.</li>
<li>Bets pay a few minutes after the game goes final.</li>
<li>Cash out is in My bets. The amount is what your bet is worth right now, less a small cut for the house. It waits a few seconds like a live bet, and pays the amount shown or nothing. It pauses for a moment after a score.</li>
<li>To cash out several bets, tap Cash out several at once and tick them. Each one is still checked by itself, so some can pay while others stay on.</li></ul></details>`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function mount(el, casino) {
  if (!freshShell(casino)) return;
  if (!document.getElementById('casino-sports-css')) {
    const s = document.createElement('style');
    s.id = 'casino-sports-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  el.innerHTML = `<div class="csb" data-testid="sportsbook">
    <div class="cz-sub" role="group" aria-label="Sportsbook">
      <button type="button" data-view="games" aria-pressed="true" data-testid="sports-view-games">Games</button>
      <button type="button" data-view="title" aria-pressed="false" data-testid="sports-view-title">Playoffs</button>
      <button type="button" data-view="markets" aria-pressed="false" data-testid="sports-view-markets">Markets</button>
      <button type="button" data-view="bets" aria-pressed="false" data-testid="sports-view-bets">My bets</button>
    </div>
    <div data-pane="games"><div class="csb-lg" data-sports role="group" aria-label="Sport"></div><div data-board><div class="cz-loading">Getting the lines...</div></div>${RULES}</div>
    <div data-pane="title" hidden data-testid="sports-title"></div>
    <div data-pane="markets" hidden data-testid="sports-markets"></div>
    <div data-pane="bets" hidden data-testid="sports-bets"></div>
    <div data-pane="bets" hidden data-testid="mkt-bets"></div>
  </div>`;
  const $ = q => el.querySelector(q);
  let st = null, league = '', view = 'games', bets = 'open', skew = 0, hot = new Map(), heard = Date.now();
  const serverNow = () => Date.now() + skew;
  const games = () => (st && st.games) || [];
  // betting on it closed at kickoff, whether or not the next answer is here yet
  const upNext = () => games().filter(g => new Date(g.start_at) > serverNow());
  const gameOf = id => upNext().find(g => g.id === id);
  // Nobody heard from the server for a while: the last scores stay, the prices go, and the card says why. Never an old price as if it were now.
  const lost = () => Date.now() - heard > OLD_MS;
  const liveNow = () => ((st && st.live) || []).map(g => (g.status === 'in' && lost() ? { ...g, shut: 'no connection', ml: null, spread: null, total: null } : g));
  const liveGame = id => liveNow().find(g => g.id === id);
  // A finger on the glass: nothing it could be pressing is redrawn until it lifts. Safari drops the tap otherwise.
  // held(fn): is one down? Then fn runs when it's gone. Every pane and the slip draw through this.
  // iOS doesn't always say a finger lifted (a swipe to another app), so one counts for ten seconds at most.
  let finger = false, lifting = 0;
  const later = new Set();
  const steady = {
    held: fn => finger && !!later.add(fn),
    release() { clearTimeout(lifting); finger = false; },
    lift() { steady.release(); const fns = [...later]; later.clear(); fns.forEach(f => f()); },
  };
  el.addEventListener('pointerdown', () => { clearTimeout(lifting); finger = true; lifting = setTimeout(steady.lift, FINGER_MS); });
  for (const up of ['pointerup', 'pointercancel']) document.addEventListener(up, () => { if (finger) { clearTimeout(lifting); lifting = setTimeout(steady.lift, 300); } });

  // ---------- the board
  const idOf = (g, live, market, pick) => `${live ? 'live' : 'game'}:${g.id}:${market}:${pick}`;
  const btn = (g, market, pick, top) => {
    const q = quote(g, market, pick), live = g.status === 'in', on = slip.has(idOf(g, live, market, pick));
    if (!q) return `<button type="button" class="csb-o is-off" data-none="${esc(pauseText(g.shut))}" aria-disabled="true" aria-label="Not offered">-</button>`;
    return `<button type="button" class="csb-o${hot.get(`${g.id} ${market} ${pick}`) > Date.now() ? ' is-moved' : ''}" data-g="${g.id}"${live ? ' data-live="1"' : ''} data-m="${market}" data-p="${pick}" aria-pressed="${on}"
      aria-label="${esc(pickText({ market, pick, line: q.line }, g))} at ${priceText(q.price)}">${top ? `${top(q.line)}<small>${priceText(q.price)}</small>` : priceText(q.price)}</button>`;
  };
  const liveOf = lg => liveNow().filter(g => (lg === 'live' ? g.status === 'in' : g.league === lg));
  const liveRow = g => {
    const over = g.status === 'final', old = !over && serverNow() - new Date(g.seen) > 180000, d = g.home_score - g.away_score;
    const side = (name, score, behind) => `<span class="csb-t${behind ? ' is-behind' : ''}">${esc(name)}</span><b${behind ? ' class="is-behind"' : ''}>${score}</b>`;
    return `<article class="csb-g csb-lv${over ? ' is-over' : ''}" data-testid="sports-live">${side(g.away, g.away_score, d > 0)}<i>${
      over ? 'Final' : esc(g.detail || 'On now')}${old ? `<br>as of ${agoText(g.seen, serverNow())}` : ''}</i>${side(g.home, g.home_score, d < 0)}</article>`;
  };
  // a game that can be bet while it's played: the pregame card, with the score on it
  const liveCard = g => {
    const d = g.home_score - g.away_score, why = pauseText(g.shut);
    const short = (name, abbr) => (name.length > 10 && abbr) || name;      // the score shares the name's room
    const row = (name, score, behind, side) => `<div class="csb-row"><span class="csb-tm"><span class="csb-t${behind ? ' is-behind' : ''}">${esc(name)}</span><b>${score}</b></span>${
      btn(g, 'spread', side, spreadText)}${btn(g, 'ml', side)}${side === 'away' ? btn(g, 'total', 'over', n => `O ${n}`) : btn(g, 'total', 'under', n => `U ${n}`)}</div>`;
    return `<article class="csb-g csb-on" data-id="${g.id}" data-testid="sports-live" data-shut="${esc(g.shut || '')}"><div class="csb-row csb-hd"><span>${esc(g.detail || 'On now')}</span><span>Spread</span><span>To win</span><span>Total</span></div>
      ${row(short(g.away, g.away_abbr), g.away_score, d > 0, 'away')}${row(short(g.home, g.home_abbr), g.home_score, d < 0, 'home')}${why || !(g.ml && g.spread && g.total) ? `<p class="csb-note" data-testid="sports-paused">${why || 'A dash is a price on hold. It usually comes back in seconds.'}</p>` : ''}</article>`;
  };
  const showLive = g => (g.status === 'in' && (g.ml || g.spread || g.total || pauseText(g.shut)) ? liveCard(g) : liveRow(g));
  function emptyText() {
    const l = (st.leagues || []).find(x => x.key === league) || {};
    return l.next_at ? `${esc(l.label)}: no lines right now. The next game is ${dayTimeText(l.next_at)}. Lines usually go up the day before.`
      : `${esc(l.label || 'This one')}: no games in the next few days.`;
  }
  function drawBoard() {
    if (!st || steady.held(drawBoard)) return;
    const lgs = st.leagues || [], has = l => upNext().some(g => g.league === l.key);
    const onNow = liveOf('live').length;
    if (!(league === 'live' && onNow) && !lgs.some(l => l.key === league)) league = (lgs.find(has) || lgs.find(l => liveOf(l.key).length) || lgs[0] || { key: '' }).key;
    const chips = !st.enabled || lgs.length < 2 ? '' : [...(onNow ? [{ key: 'live', label: `Live now (${onNow})` }] : []), ...lgs].map(l =>
      `<button type="button" data-lg="${l.key}" aria-pressed="${l.key === league}" data-testid="sports-league-${l.key}">${esc(l.label)}</button>`).join('');
    if (chips !== shownChips) $('[data-sports]').innerHTML = shownChips = chips;
    const mine = upNext().filter(g => g.league === league), on = liveOf(league);
    // a day's lines are read together: its age is its oldest line's
    const oldest = gs => gs.reduce((t, g) => (g.lines_at < t ? g.lines_at : t), gs[0].lines_at);
    paint(!st.enabled ? '<p class="csb-none" data-testid="sports-closed">The sportsbook is closed right now. Bets already placed still pay.</p>'
      : league === 'live' ? lgs.filter(l => on.some(g => g.league === l.key)).map(l => `<h3 class="csb-day">${esc(l.label)}<small>Live prices, updated every few seconds</small></h3>${on.filter(g => g.league === l.key).map(showLive).join('')}`).join('')
      : (on.length ? `<h3 class="csb-day">Scores${on.some(g => g.status === 'in' && !g.shut) ? '<small>Live prices, updated every few seconds</small>' : ''}</h3>${on.map(showLive).join('')}` : '')
      + (!mine.length ? `<p class="csb-none" data-testid="sports-empty">${emptyText()}</p>`
      : byDay(mine).map(d => `<h3 class="csb-day">${d.label}<small data-testid="sports-age" data-at="${oldest(d.games)}"></small></h3>` + d.games.map(g => `<article class="csb-g" data-id="${g.id}" data-testid="sports-game">
        <div class="csb-row csb-hd"><span>${timeText(g.start_at)}</span><span>Spread</span><span>To win</span><span>Total</span></div>
        <div class="csb-row"><span class="csb-t">${esc(g.away)}</span>${btn(g, 'spread', 'away', spreadText)}${btn(g, 'ml', 'away')}${btn(g, 'total', 'over', n => `O ${n}`)}</div>
        <div class="csb-row"><span class="csb-t">${esc(g.home)}</span>${btn(g, 'spread', 'home', spreadText)}${btn(g, 'ml', 'home')}${btn(g, 'total', 'under', n => `U ${n}`)}</div>
        ${g.title ? `<div class="csb-hd" style="margin-top:.4rem">${esc(g.title)}</div>` : ''}</article>`).join('')).join('')));
  }
  // only touch the page when something changed
  let shown = '', shownChips = '';
  function paint(html) {
    if (html !== shown) { $('[data-board]').innerHTML = html; shown = html; }
    ages();
  }
  const ages = () => el.querySelectorAll('[data-at]').forEach(x => { const t = `Lines updated ${agoText(x.dataset.at, serverNow())}`; if (x.textContent !== t) x.textContent = t; });

  // ---------- betting: the slip is slip.js, this is what a game's pick is and how it's placed
  const NOT_IN = { moved: 'The price moved. Nothing was bet.', closed: 'Betting paused on that game. Nothing was bet.', late: 'It took too long. Nothing was bet.' };
  const pickOf = (g, live, market, pick) => ({ id: idOf(g, live, market, pick), q: `${live ? 'live' : 'game'}:${g.id}:${market}`, game: g.id, live, leg: { game: g.id, market, pick }, ...quote(g, market, pick),
    name: line => pickText({ market, pick, line }, g), sub: `${g.away} at ${g.home}`, dir: market === 'ml' ? 0 : pick === 'over' ? -1 : 1, lineText: market === 'spread' ? spreadText : null,
    quote: () => quote((live ? liveGame : gameOf)(g.id), market, pick),
    ...(live ? { single: true, waits: true, why: "A live bet always goes in alone.", shut: () => pauseText((liveGame(g.id) || {}).shut), place: (stake, key, at) => placeLive({ game: g.id, market, pick }, stake, key, at) } : {}) });
  // one ticket on games that haven't started: a single or a parlay
  async function parlay(picks, stake, key) {
    const r = await casino.rpc('casino_sports_bet', { p_key: key, p_stake: stake, p_legs: picks.map(p => ({ ...p.leg, line: p.line ?? null, price: p.price })) });
    if (r.ok) return r;
    const nows = picks.map(p => { const q = r.legs.find(x => x.game === p.game); return q && q.open ? { line: q.line ?? null, price: q.price } : null; });
    return { ok: false, nows, why: nows.includes(null) ? 'Betting closed on that game. Nothing was bet.' : 'The line moved. Nothing was bet yet.' };
  }
  // One live bet: ask, wait, hear what the server decided.
  async function placeLive(leg, stake, key, at) {
    const r = await casino.rpc('casino_sports_live_bet', { p_game: leg.game, p_market: leg.market, p_pick: leg.pick, p_line: at.line ?? null, p_price: at.price, p_stake: stake, p_key: key });
    if (!r.ok) return { ok: false, now: r.open ? { line: r.line ?? null, price: r.price } : null, why: r.open ? 'The price moved. Nothing was bet yet.' : 'Betting paused on that game. Nothing was bet.' };
    if (r.balance != null) casino.setBalance(r.balance);
    let a = r.ask;
    for (let i = 0; !a.outcome && i < 25; i++) {
      await sleep(i ? 2000 : Math.max(1, a.wait) * 1000);
      try { const s = await prices(); if (s.ask && s.ask.key === key) a = s.ask; } catch { /* ask again */ }
    }
    if (a.outcome === 'placed') return { ok: true, ticket: a.ticket };       // its balance came with the answer
    if (!a.outcome) return { unsure: true, why: 'Lost the connection. Look in My bets before you try again.' };
    return { ok: false, why: a.outcome === 'moved' && a.why ? 'Someone scored. Nothing was bet.' : NOT_IN[a.outcome] || a.why || 'Nothing was bet.' };
  }
  const slip = mountSlip($('.csb'), casino, { steady, parlay,
    onChange: () => { drawBoard(); title.draw(); markets.light(); },
    after: async placed => { await refresh(); if (placed) casino.roundOver(); },   // the header's "riding" line, and the broke check
    toBets: () => show('bets') });
  // the row just tapped stays in sight above the slip
  function clear(node) {
    const over = node ? node.getBoundingClientRect().bottom + 8 - slip.top : 0;
    if (over > 0) scrollBy({ top: over, behavior: 'instant' });
  }

  // ---------- my bets
  const isOn = t => t.status === 'open' && (t.legs || []).some(l => !l.result && l.status === 'in');
  const mark = l => { const s = l.result || (standing(l) || {}).kind || ''; return `<i class="csb-dot k-${l.result ? s : l.status === 'in' ? `on k-${s}` : 'wait'}" aria-hidden="true"></i>`; };
  const now = l => { const s = standing(l); return s ? `<span class="r-${s.kind}" data-testid="sports-standing">${s.text}</span>` : '<span></span>'; };
  const money = t => (t.status === 'open' ? `${fmt(t.stake)} to get ${fmt(t.pays)}` : t.status === 'won' ? `Won ${fmt(t.payout)}` : t.status === 'refunded' ? `${fmt(t.payout)} back` : t.status === 'cashed' ? `Cashed out ${fmt(t.payout)}` : `Lost ${fmt(t.stake)}`);
  const cash = t => (t.status === 'open' ? `<div data-cash="${t.id}"></div>` : '');      // cashout.js draws in here
  const tally = t => { const n = t.legs.length, w = t.legs.filter(l => l.result === 'win').length, left = t.legs.filter(l => !l.result).length;
    return n > 1 && t.status === 'open' ? `<p class="csb-note" data-testid="sports-tally">${w ? `${w} of ${n} won, ` : ''}${left} to go</p>` : ''; };
  const ticket = t => `<article class="csb-tk" data-testid="sports-ticket" data-id="${t.id}" data-status="${t.status}">
    <header><b>${t.live ? 'Live bet' : t.legs.length === 1 ? 'Single' : `${t.legs.length}-pick parlay ${priceText(combine(t.legs.map(l => l.price)))}`}</b><b class="${t.status}">${money(t)}</b></header>${tally(t)}
    ${t.legs.map(l => `<div class="csb-l">${mark(l)}<span>${esc(pickText(l, l))} (${priceText(l.price)})</span>${l.result ? `<span class="r-${l.result}">${RESULT[l.result]}</span>` : now(l)}
      <small>${esc(gameText(l))}</small></div>`).join('')}${t.live ? `<p class="csb-note">Placed at ${esc(t.legs[0].away_abbr || t.legs[0].away)} ${t.live.away}, ${
      esc(t.legs[0].home_abbr || t.legs[0].home)} ${t.live.home}${t.live.detail ? ` (${esc(t.live.detail)})` : ''}</p>` : ''}${cash(t)}</article>`;
  // futures: one question, one answer picked (title.js and whatever else comes)
  const future = t => `<article class="csb-tk" data-testid="sports-future" data-id="${t.id}" data-status="${t.status}"><header><b>${esc(t.label)}</b><b class="${t.status}">${money(t)}</b></header>
    <div class="csb-l"><i class="csb-dot k-${{ won: 'win', lost: 'lose', refunded: 'void' }[t.status] || 'wait'}" aria-hidden="true"></i><span>${esc(t.title)} (${priceText(t.price)})</span><span></span>${t.why || t.ties > 1 ? `<small>${esc(t.why || `Shared by ${t.ties}, so it pays that share.`)}</small>` : ''}</div>${cash(t)}</article>`;
  const card = t => (t.legs ? ticket(t) : future(t));
  const NONE = { open: 'No open bets. Pick a game and lose something.', live: 'None of your bets has a game on right now.', settled: 'Nothing settled yet.' };
  let shownBets = '', nBoard = 0;                                                 // nBoard: open tickets on the big board (markets.js)
  function drawBets() {
    if (!st || steady.held(drawBets)) return;
    const f = st.futures || [], newest = at => (a, b) => new Date(b[at]) - new Date(a[at]);
    const o = [...(st.open || []), ...f.filter(t => t.status === 'open')].sort(newest('placed_at'));
    const list = { open: o, live: o.filter(isOn), settled: [...(st.settled || []), ...f.filter(t => t.status !== 'open')].sort(newest('settled_at')) };
    const all = o.length + nBoard, count = { open: all, live: list.live.length };
    $('[data-view="bets"]').textContent = all ? `My bets (${all})` : 'My bets';
    $('[data-testid="mkt-bets"]').dataset.show = bets;
    const html = `<div class="csb-lg" role="group" aria-label="My bets">${[['open', 'Open'], ['live', 'Live now'], ['settled', 'Settled']].map(([k, label]) =>
      `<button type="button" data-bets="${k}" aria-pressed="${k === bets}" data-testid="sports-bets-${k}">${label}${count[k] ? ` (${count[k]})` : ''}</button>`).join('')}</div><div data-many></div>${
      list[bets].map(card).join('') || `<p class="csb-none">${NONE[bets]}</p>`}`;
    if (html === shownBets) return;
    const pane = $('[data-pane="bets"]'), rows = new Map([...pane.querySelectorAll('[data-cash]')].map(x => [x.dataset.cash, x]));
    pane.innerHTML = shownBets = html;
    pane.querySelectorAll('[data-cash]').forEach(x => { const was = rows.get(x.dataset.cash); if (was) x.replaceWith(was); });   // a cash out being confirmed stays put
    cashOut.paint();
  }

  // A phone that slept or lost its signal can wait on one answer forever, and everything below waits with it: a few seconds, then ask again.
  // Answers can pass each other on the way, too: the newest live scores and prices win, whichever question they came with.
  let gotAll = 0, gotLive = 0;
  async function hear(fn, ms) {
    let t; const s = await Promise.race([casino.rpc(fn), new Promise((_, no) => { t = setTimeout(() => no(new Error('No connection right now. Trying again.')), ms); })]).finally(() => clearTimeout(t));
    heard = Date.now(); skew = new Date(s.now) - heard;
    return s;
  }
  // my bets on games being played read the same score as the board
  const sameScore = () => { for (const t of st.open || []) for (const l of t.legs || []) { const g = !l.result && (st.live || []).find(x => x.id === l.game); if (g) Object.assign(l, { status: g.status, detail: g.detail, home_score: g.home_score, away_score: g.away_score }); } };
  async function refresh() {
    const before = games();
    try {
      const s = await hear('casino_sports_state', BOARD_MS);
      const at = Date.parse(s.now);
      if (at < gotAll) return;
      gotAll = at;
      if (at < gotLive) { s.live = st.live; s.live_on = st.live_on; } else gotLive = at;
      st = s; sameScore();
      for (const k of moved(before, games())) hot.set(k, Date.now() + MOVED_MS);
    } catch (e) {
      drawBoard(); slip.requote();   // the ages keep counting, so old lines look old
      if (!st) paint(`<p class="csb-none">${esc(e.message)}</p>`);
      return;
    }
    casino.setBalance(st.balance, { bg: true });
    el.querySelectorAll('[data-maxpay]').forEach(x => { x.textContent = fmt(st.max_payout); }); $('[data-maxopen]').textContent = st.max_open; slip.limits(st.max_payout);
    drawBoard(); drawBets(); slip.requote();
    if (view === 'title') title.refresh();
    if (view === 'markets') markets.show();
    if (view === 'bets') { markets.mine(); cashOut.refresh(); }
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // the live games only: scores, prices, and what became of my last live bet
  async function prices() {
    const s = await hear('casino_sports_live_state', ANSWER_MS);
    const at = Date.parse(s.now);
    if (!st || at < gotLive) return s;
    gotLive = at; st.live = s.live; st.live_on = s.live_on; sameScore();
    casino.setBalance(s.balance, { bg: true });
    drawBoard(); drawBets(); slip.requote();
    return s;
  }

  // My open bets as they're on the screen, for cashing out several at once
  const nameOf = t => (!t.legs ? `${t.title}, ${t.label}` : t.legs.length > 1 ? `${t.legs.length}-pick parlay: ${t.legs.map(l => pickText(l, l)).join(', ')}` : `${pickText(t.legs[0], t.legs[0])}, ${gameText(t.legs[0])}`);
  const cashable = () => (!st || bets === 'settled' ? [] : [
    ...[...(st.open || []), ...(st.futures || []).filter(t => t.status === 'open')].filter(t => bets === 'open' || isOn(t)).sort((a, b) => new Date(b.placed_at) - new Date(a.placed_at))
      .map(t => ({ id: `s${t.id}`, ticket: t.id, board: false, name: nameOf(t), ...cashOut.offer(t.id) })),
    ...(bets === 'open' ? markets.offers().map(t => ({ id: `m${t.ticket}`, board: true, ...t })) : [])]);
  const many = mountMany($('.csb'), casino, { steady, list: cashable, on: () => cashOut.on, repaint: () => { cashOut.paint(); markets.redraw(); },
    onDone: async paid => { await refresh(); if (paid) casino.roundOver(); } });
  const markets = mountMarkets($('[data-pane="markets"]'), casino, { slip, clear, tickets: $('[data-testid="mkt-bets"]'), mark: id => many.mark(`m${id}`), fresh: () => many.draw(), onCount: n => { if (n !== nBoard) { nBoard = n; drawBets(); } } });
  const title = mountTitle($('[data-pane="title"]'), casino, { slip, steady, clear });
  const cashOut = mountCashout($('[data-pane="bets"]'), casino, { steady, mark: id => many.mark(`s${id}`), fresh: () => many.draw(), showing: () => showing() && view === 'bets', onDone: async paid => { await refresh(); if (paid) casino.roundOver(); } });
  function show(v) {
    view = v;
    el.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.view === v)));
    el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== v; });
    slip.fold(v === 'bets'); many.show(v === 'bets');
    refresh();
  }
  el.addEventListener('click', e => {
    if (e.target.closest('.csb-bar')) return;
    steady.lift();   // the tap has landed: redraw freely
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.none !== undefined) casino.toast(b.dataset.none || "That one isn't offered right now.");
    else if (b.dataset.view) show(b.dataset.view);
    else if (b.dataset.bets) { bets = b.dataset.bets; drawBets(); many.show(true); }
    else if (b.dataset.lg) { league = b.dataset.lg; drawBoard(); }
    else if (b.dataset.g) {
      const live = !!b.dataset.live, g = (live ? liveGame : gameOf)(Number(b.dataset.g));
      if (!g || !quote(g, b.dataset.m, b.dataset.p)) return;
      slip.toggle(pickOf(g, live, b.dataset.m, b.dataset.p));
      clear(el.querySelector(`.csb-g[data-id="${g.id}"]`));
    }
  });
  const showing = () => !document.hidden && !el.hidden;
  // one timer, always the right length for what's on; a slow answer never stacks a second question on top
  const playing = () => ((st && st.live) || []).some(g => g.status === 'in');
  const again = () => setTimeout(async () => { try { if (showing() && !slip.busy) await refresh(); } finally { again(); } }, Math.max(1000, toMark(playing() || !st || lost() ? POLL_LIVE_MS : POLL_MS)));
  again();
  // live prices and scores in between, only while there's a live game on the board, or one I bet on in My bets, and someone looking
  const watching = () => (view === 'games' ? st.live_on && playing() : view === 'bets' && (st.open || []).some(isOn));
  const tick = () => setTimeout(async () => { try { if (st && showing() && !slip.busy && watching()) await prices(); } catch { drawBoard(); slip.requote(); } finally { tick(); } }, Math.max(500, toMark(PRICES_MS)));
  tick();
  const look = () => setTimeout(() => { if (showing() && view === 'bets') many.look(); look(); }, Math.max(500, toMark(PRICES_MS)));
  look();
  setInterval(() => { if (showing()) { ages(); if (lost()) { drawBoard(); slip.requote(); } } }, 5000);
  document.addEventListener('visibilitychange', () => { if (!showing()) return; steady.lift(); if (lost()) { drawBoard(); slip.requote(); } if (!slip.busy) refresh(); });
  document.querySelector('[data-tab="sportsbook"]')?.addEventListener('click', () => { if (st && !slip.busy) refresh(); });
  refresh();
}
