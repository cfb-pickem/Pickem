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
import { fmt } from './ui.js';
import mountMarkets from './markets.js';
import { TENM_MIN } from './tenmItems.js';
import { payout, mostStake, priceText, spreadText, quote, pickText, take, requote, byDay, timeText, dayTimeText, gameText, standing, agoText, moved, pauseText, RESULT } from './sportsLogic.js';
import { mountTitle } from './title.js';

const POLL_MS = 30000, POLL_LIVE_MS = 15000, PRICES_MS = 4000, MOVED_MS = 20000;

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
.csb-bar{position:fixed;left:0;right:0;bottom:0;z-index:40;background:var(--cz-panel,#131815);border-top:1px solid var(--cz-line-strong,rgba(201,162,74,.6));padding:.55rem .75rem calc(.55rem + env(safe-area-inset-bottom))}
.csb-in{max-width:44rem;margin:0 auto}
.csb-open{display:flex;width:100%;min-height:40px;align-items:center;justify-content:space-between;gap:.6rem;border:0;background:transparent;color:var(--cz-ivory,#efe8d6);font-size:1rem;font-weight:500}
.csb-open b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.csb-legs{max-height:max(4.2rem,min(12rem,calc(var(--csb-vh,100dvh) - 26rem)));overflow-y:auto}
.csb-leg{display:grid;grid-template-columns:minmax(0,1fr) auto 44px;gap:.5rem;align-items:center;padding:.3rem 0;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14))}
.csb-leg p{font:500 .98rem/1.25 'Oswald',sans-serif;margin:0}
.csb-leg p+p{font:400 .76rem/1.3 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.csb-leg .csb-moved{color:var(--cz-brass-hi,#dfbd6e)}
.csb-leg.is-closed>div:first-child p:first-child{text-decoration:line-through;color:var(--cz-muted,#a29d8e)}
.csb-px{font:500 1rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-x{width:44px;height:44px;border:0;background:transparent;color:var(--cz-muted,#a29d8e);font-size:1.2rem}
.csb-sum{display:flex;justify-content:space-between;gap:.75rem;font-size:.92rem;margin:.55rem 0 .1rem}
.csb-sum b{font:500 1.1rem/1.2 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-msg{min-height:1.25em;font-size:.84rem;line-height:1.3;color:var(--cz-brass-hi,#dfbd6e)}
.csb-bar .cz-btn{margin-top:.4rem}
/* under the button: when Safari's toolbar is tucked away, a tap on the last 44 px of the screen opens the toolbar and never reaches the page */
.csb-foot{display:flex;justify-content:space-between;gap:.75rem;align-items:center;min-height:36px;font-size:.78rem;color:var(--cz-muted,#a29d8e)}
.csb-o.is-off{opacity:.35}
.csb-tk{background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.6rem .7rem;margin-bottom:.5rem}
.csb-tk header{display:flex;justify-content:space-between;gap:.6rem;font:500 .95rem/1.3 'Oswald',sans-serif}
.csb-tk header b{font-weight:500}
.csb-tk .won{color:var(--cz-win,#7cc48a)}.csb-tk .lost{color:var(--cz-loss,#e07b6e)}.csb-tk .refunded{color:var(--cz-muted,#a29d8e)}
.csb-l{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.1rem .6rem;padding:.35rem 0 0;font-size:.9rem;line-height:1.3}
.csb-l small{grid-column:1/-1;color:var(--cz-muted,#a29d8e);font-size:.78rem}
.csb-l .r-win{color:var(--cz-win,#7cc48a)}.csb-l .r-lose{color:var(--cz-loss,#e07b6e)}.csb-l .r-push,.csb-l .r-void,.csb-l .r-even{color:var(--cz-muted,#a29d8e)}
`;

const RULES = `<details class="csb-rules" data-testid="sports-rules"><summary>How it works</summary><ul>
<li>Pick a side. One pick is a single bet. Two to six picks, from different games, make one parlay: every pick has to win.</li>
<li>Your line and price lock when you place the bet. Betting on the next games closes at kickoff.</li>
<li>Some games can be bet while they're played, one pick at a time. Live lines are for the whole game, so the score so far counts. A live bet waits a few seconds and only goes in if the price and the score held. If not, nothing is taken.</li>
<li>Live betting pauses after a score, and closes for the last two minutes of football, the last minute of basketball, and overtime.</li>
<li>Lines and scores refresh by themselves. A price that just moved gets a gold edge.</li>
<li>Overtime counts. A tie with the line is a push: a single gets its stake back, a parlay drops that pick and pays on the rest.</li>
<li>A game that's called off, or has no result 48 hours after it was due to start, counts like a push.</li>
<li>Payouts round down to a whole Picky Buck. One ticket pays <span data-maxpay></span> at most, and you can have <span data-maxopen></span> open.</li>
<li>The room and Diamond bonuses don't apply here. Bets pay the posted price.</li>
<li>Bets pay a few minutes after the game goes final.</li></ul></details>`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newKey = () => crypto.randomUUID();
const PLACED = ["It's in. Picky already spent it.", "Ticket's printed. Frame it, it won't be worth anything else.",
  'Bold. Your season says otherwise, but bold.', "Got it. I'll be watching. Laughing, but watching."];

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
      <button type="button" data-view="title" aria-pressed="false" data-testid="sports-view-title">Our playoffs</button>
      <button type="button" data-view="markets" aria-pressed="false" data-testid="sports-view-markets">Markets</button>
      <button type="button" data-view="bets" aria-pressed="false" data-testid="sports-view-bets">My bets</button>
    </div>
    <div data-pane="games"><div class="csb-lg" role="group" aria-label="Sport"></div><div data-board><div class="cz-loading">Getting the lines...</div></div>${RULES}</div>
    <div data-pane="title" hidden data-testid="sports-title"></div>
    <div data-pane="markets" hidden data-testid="sports-markets"></div>
    <div data-pane="bets" hidden data-testid="sports-bets"></div>
    <div data-pane="bets" hidden data-testid="mkt-bets"></div>
    <div class="csb-bar" hidden data-testid="sports-bar"><div class="csb-in">
      <button type="button" class="csb-open" data-testid="sports-slip-open" aria-expanded="false"></button>
      <div class="csb-slip" hidden data-testid="sports-slip"><div class="csb-legs" data-legs></div><div data-bet style="margin-top:.6rem"></div>
        <div class="csb-sum"><span data-odds></span><span>Pays <b data-pays data-testid="sports-pays"></b></span></div>
        <div class="csb-msg" data-msg aria-live="polite" data-testid="sports-msg"></div>
        <button type="button" class="cz-btn" data-go data-testid="sports-place">Place bet</button>
        <div class="csb-foot"><span>One ticket pays <span data-maxpay></span> at most</span><span data-have></span></div></div>
    </div></div></div>`;
  const $ = q => el.querySelector(q);
  const $s = q => el.querySelector(`.csb-bar ${q}`);   // the slip's own: the playoffs pane has a bet box too
  let st = null, league = '', view = 'games', slip = [], key = newKey(), open = false, busy = false, msg = '', skew = 0, hot = new Map();
  const serverNow = () => Date.now() + skew;
  const bet = casino.betInput($s('[data-bet]'), { testid: 'sports-bet' });
  const games = () => (st && st.games) || [];
  const gameOf = id => games().find(g => g.id === id);
  const liveGame = id => ((st && st.live) || []).find(g => g.id === id);
  const quoteOf = l => (l.live ? quote(liveGame(l.game), l.market, l.pick) : quote(gameOf(l.game), l.market, l.pick));
  let waiting = false;   // a live bet is waiting out its few seconds

  // ---------- the board
  const btn = (g, market, pick, top) => {
    const q = quote(g, market, pick), live = g.status === 'in', on = slip.some(l => l.game === g.id && l.market === market && l.pick === pick);
    if (!q) return `<button type="button" class="csb-o is-off" data-none="${esc(pauseText(g.shut))}" aria-disabled="true" aria-label="Not offered">-</button>`;
    return `<button type="button" class="csb-o${hot.get(`${g.id} ${market} ${pick}`) > Date.now() ? ' is-moved' : ''}" data-g="${g.id}"${live ? ' data-live="1"' : ''} data-m="${market}" data-p="${pick}" aria-pressed="${on}"
      aria-label="${esc(pickText({ market, pick, line: q.line }, g))} at ${priceText(q.price)}">${top ? `${top(q.line)}<small>${priceText(q.price)}</small>` : priceText(q.price)}</button>`;
  };
  const liveOf = lg => ((st && st.live) || []).filter(g => g.league === lg);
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
      ${row(short(g.away, g.away_abbr), g.away_score, d > 0, 'away')}${row(short(g.home, g.home_abbr), g.home_score, d < 0, 'home')}${why ? `<p class="csb-note" data-testid="sports-paused">${why}</p>` : ''}</article>`;
  };
  const showLive = g => (g.status === 'in' && (g.ml || g.spread || g.total || pauseText(g.shut)) ? liveCard(g) : liveRow(g));
  function emptyText() {
    const l = (st.leagues || []).find(x => x.key === league) || {};
    return l.next_at ? `${esc(l.label)}: no lines right now. The next game is ${dayTimeText(l.next_at)}. Lines usually go up the day before.`
      : `${esc(l.label || 'This one')}: no games in the next few days.`;
  }
  function drawBoard() {
    if (!st || held()) return;
    const lgs = st.leagues || [], has = l => games().some(g => g.league === l.key);
    if (!lgs.some(l => l.key === league)) league = (lgs.find(has) || lgs.find(l => liveOf(l.key).length) || lgs[0] || { key: '' }).key;
    $('.csb-lg').innerHTML = !st.enabled || lgs.length < 2 ? '' : lgs.map(l =>
      `<button type="button" data-lg="${l.key}" aria-pressed="${l.key === league}" data-testid="sports-league-${l.key}">${esc(l.label)}</button>`).join('');
    const mine = games().filter(g => g.league === league), on = liveOf(league);
    // a day's lines are read together: its age is its oldest line's
    const oldest = gs => gs.reduce((t, g) => (g.lines_at < t ? g.lines_at : t), gs[0].lines_at);
    paint(!st.enabled ? '<p class="csb-none" data-testid="sports-closed">The sportsbook is closed right now. Bets already placed still pay.</p>'
      : (on.length ? `<h3 class="csb-day">Scores${on.some(g => g.status === 'in' && !g.shut) ? '<small>Live prices, updated every few seconds</small>' : ''}</h3>${on.map(showLive).join('')}` : '')
      + (!mine.length ? `<p class="csb-none" data-testid="sports-empty">${emptyText()}</p>`
      : byDay(mine).map(d => `<h3 class="csb-day">${d.label}<small data-testid="sports-age" data-at="${oldest(d.games)}"></small></h3>` + d.games.map(g => `<article class="csb-g" data-id="${g.id}" data-testid="sports-game">
        <div class="csb-row csb-hd"><span>${timeText(g.start_at)}</span><span>Spread</span><span>To win</span><span>Total</span></div>
        <div class="csb-row"><span class="csb-t">${esc(g.away)}</span>${btn(g, 'spread', 'away', spreadText)}${btn(g, 'ml', 'away')}${btn(g, 'total', 'over', n => `O ${n}`)}</div>
        <div class="csb-row"><span class="csb-t">${esc(g.home)}</span>${btn(g, 'spread', 'home', spreadText)}${btn(g, 'ml', 'home')}${btn(g, 'total', 'under', n => `U ${n}`)}</div>
        ${g.title ? `<div class="csb-hd" style="margin-top:.4rem">${esc(g.title)}</div>` : ''}</article>`).join('')).join('')));
  }
  // Only touch the page when something changed, and never under a finger: a tap must not lose its button.
  // Safari drops the click when the thing pressed is redrawn before the finger lifts, so this covers the slip too.
  let shown = '', finger = false, later = false;
  function paint(html) {
    if (html !== shown) { $('[data-board]').innerHTML = html; shown = html; }
    ages();
  }
  const ages = () => el.querySelectorAll('[data-at]').forEach(x => { const t = `Lines updated ${agoText(x.dataset.at, serverNow())}`; if (x.textContent !== t) x.textContent = t; });
  const held = () => finger && (later = true);
  const lift = () => { finger = false; if (later) { later = false; drawBoard(); drawSlip(); } };
  let lifting = 0;
  el.addEventListener('pointerdown', () => { clearTimeout(lifting); finger = true; });
  for (const up of ['pointerup', 'pointercancel']) document.addEventListener(up, () => { if (finger) { clearTimeout(lifting); lifting = setTimeout(lift, 300); } });

  // ---------- the slip
  function drawSlip() {
    if (held()) return;
    const bar = $('.csb-bar'), n = slip.length, gone = slip.filter(l => l.closed).length, moved = slip.some(l => l.was);
    bar.hidden = !n || view !== 'games';
    if (!n) { open = false; $('.csb').style.paddingBottom = ''; return; }
    const pays = payout(bet.value, slip.map(l => l.price)), over = !!st && !gone && pays > st.max_payout, tooBig = over && most() < least();
    const live = slip.some(l => l.live), kind = live ? 'Live bet' : n === 1 ? '1 pick' : `${n}-pick parlay`;
    $('.csb-open').innerHTML = `<span>${kind}</span><b>${open ? 'Hide' : 'Bet slip'}</b>`;
    $('.csb-open').setAttribute('aria-expanded', String(open));
    $('.csb-slip').hidden = !open;
    $s('[data-legs]').innerHTML = slip.map(l => `<div class="csb-leg${l.closed ? ' is-closed' : ''}" data-testid="sports-leg">
      <div><p>${esc(pickText(l, l))}</p><p>${l.closed ? `<span class="csb-moved">${l.live ? pauseText((liveGame(l.game) || {}).shut) || 'No price right now' : 'Closed. Take it off to go on.'}</span>`
        : l.was ? `<span class="csb-moved">Was ${l.market === 'spread' ? `${spreadText(l.was.line)} at ` : l.market === 'total' ? `${l.was.line} at ` : ''}${priceText(l.was.price)}</span>`
        : `${esc(l.away)} at ${esc(l.home)}`}</p></div>
      <span class="csb-px">${priceText(l.price)}</span>
      <button type="button" class="csb-x" data-off="${l.game}" aria-label="Take off ${esc(pickText(l, l))}">&times;</button></div>`).join('');
    $s('[data-odds]').textContent = live ? 'Counts the whole game' : n === 1 ? 'Single' : `${n} picks, all must win`;
    $s('[data-pays]').textContent = gone ? '-' : fmt(pays);
    $s('[data-msg]').textContent = msg || (tooBig ? `Even this room's smallest bet would pay more than ${fmt(st.max_payout)}, the most one ticket can. Take a pick off.`
      : over ? `That would pay more than ${fmt(st.max_payout)}, the most one ticket can.` : '');
    $s('[data-have]').textContent = `You have ${fmt(casino.balance())}`;
    const go = $s('[data-go]');
    go.disabled = busy || gone > 0 || tooBig;
    go.textContent = waiting ? 'Checking the price...' : busy ? 'Placing...' : gone || tooBig ? 'Can\'t bet this right now' : over ? `Make it ${fmt(most())}` : moved ? `Take the new price: ${fmt(bet.value)}` : `Bet ${fmt(bet.value)}`;
    fitScreen();
  }
  const least = () => Math.max(casino.minBet(), casino.room() === 'tenm' ? TENM_MIN : 1);
  const most = () => mostStake(st.max_payout, slip.map(l => l.price));
  // The slip sits on what the player can see: above the keyboard, and the board can scroll clear of it.
  function fitScreen() {
    const bar = $('.csb-bar'), vv = window.visualViewport;
    if (bar.hidden) return;
    const zoomed = vv && vv.scale > 1.02;
    bar.style.bottom = vv && !zoomed ? `${Math.max(0, Math.round(innerHeight - vv.offsetTop - vv.height))}px` : '';
    bar.style.setProperty('--csb-vh', vv && !zoomed ? `${Math.round(vv.height)}px` : '100dvh');
    $('.csb').style.paddingBottom = `${bar.offsetHeight + 24}px`;
  }
  // the row just tapped stays in sight above the slip
  function clear(node) {
    const over = node && !$('.csb-bar').hidden ? node.getBoundingClientRect().bottom + 8 - $('.csb-bar').getBoundingClientRect().top : 0;
    if (over > 0) scrollBy({ top: over, behavior: 'instant' });
  }
  const setSlip = next => { slip = next; key = newKey(); msg = ''; drawSlip(); };

  // ---------- my bets
  const now = l => { const s = standing(l); return s ? `<span class="r-${s.kind}" data-testid="sports-standing">${s.text}</span>` : '<span></span>'; };
  const ticket = t => `<article class="csb-tk" data-testid="sports-ticket" data-status="${t.status}">
    <header><b>${t.live ? 'Live bet' : t.legs.length === 1 ? 'Single' : `${t.legs.length}-pick parlay`}</b><b class="${t.status}">${
      t.status === 'open' ? `${fmt(t.stake)} to get ${fmt(t.pays)}` : t.status === 'won' ? `Won ${fmt(t.payout)}` : t.status === 'refunded' ? `${fmt(t.payout)} back` : `Lost ${fmt(t.stake)}`}</b></header>
    ${t.legs.map(l => `<div class="csb-l"><span>${esc(pickText(l, l))} (${priceText(l.price)})</span>${l.result ? `<span class="r-${l.result}">${RESULT[l.result]}</span>` : now(l)}
      <small>${esc(gameText(l))}</small></div>`).join('')}${t.live ? `<p class="csb-note">Placed at ${esc(t.legs[0].away_abbr || t.legs[0].away)} ${t.live.away}, ${
      esc(t.legs[0].home_abbr || t.legs[0].home)} ${t.live.home}${t.live.detail ? ` (${esc(t.live.detail)})` : ''}</p>` : ''}</article>`;
  // futures: one question, one answer picked (title.js and whatever else comes)
  const future = t => `<article class="csb-tk" data-testid="sports-future" data-status="${t.status}"><header><b>${esc(t.label)}</b><b class="${t.status}">${
      t.status === 'open' ? `${fmt(t.stake)} to get ${fmt(t.pays)}` : t.status === 'won' ? `Won ${fmt(t.payout)}` : t.status === 'refunded' ? `${fmt(t.payout)} back` : `Lost ${fmt(t.stake)}`}</b></header>
    <div class="csb-l"><span>${esc(t.title)} (${priceText(t.price)})</span><span></span>${t.why || t.ties > 1 ? `<small>${esc(t.why || `Shared by ${t.ties}, so it pays that share.`)}</small>` : ''}</div></article>`;
  const card = t => (t.legs ? ticket(t) : future(t));
  let nOpen = 0, nBoard = 0;
  const countBets = () => { const n = nOpen + nBoard; $('[data-view="bets"]').textContent = n ? `My bets (${n})` : 'My bets'; };
  function drawBets() {
    const f = (st && st.futures) || [], newest = at => (a, b) => new Date(b[at]) - new Date(a[at]);
    const o = [...((st && st.open) || []), ...f.filter(t => t.status === 'open')].sort(newest('placed_at'));
    const s = [...((st && st.settled) || []), ...f.filter(t => t.status !== 'open')].sort(newest('settled_at'));
    nOpen = o.length; countBets();
    $('[data-pane="bets"]').innerHTML = !o.length && !s.length ? '<p class="csb-none">No bets yet. Pick a game and lose something.</p>'
      : (o.length ? `<h3 class="csb-day">Open</h3>${o.map(card).join('')}` : '') + (s.length ? `<h3 class="csb-day">Settled</h3>${s.map(card).join('')}` : '');
  }

  async function refresh() {
    const before = games();
    try {
      st = await casino.rpc('casino_sports_state');
      skew = new Date(st.now) - Date.now();
      for (const k of moved(before, games())) hot.set(k, Date.now() + MOVED_MS);
    } catch (e) {
      drawBoard();   // the ages keep counting, so old lines look old
      if (!st) paint(`<p class="csb-none">${esc(e.message)}</p>`);
      return;
    }
    casino.setBalance(st.balance, { bg: true });
    el.querySelectorAll('[data-maxpay]').forEach(x => { x.textContent = fmt(st.max_payout); }); $('[data-maxopen]').textContent = st.max_open;
    if (!busy) slip = requote(slip, quoteOf);
    drawBoard(); drawBets(); drawSlip();
    if (view === 'title') title.refresh();
    if (view === 'markets') markets.show();
    if (view === 'bets') markets.mine();
  }

  // the live games only: scores, prices, and what became of my last live bet
  async function prices() {
    const s = await casino.rpc('casino_sports_live_state');
    if (!st) return s;
    st.live = s.live; st.live_on = s.live_on; skew = new Date(s.now) - Date.now();
    casino.setBalance(s.balance, { bg: true });
    if (!busy) slip = requote(slip, quoteOf);
    drawBoard(); drawSlip();
    return s;
  }

  const markets = mountMarkets($('[data-pane="markets"]'), casino, { tickets: $('[data-testid="mkt-bets"]'), onCount: n => { nBoard = n; countBets(); } });
  const title = mountTitle($('[data-pane="title"]'), casino, { onPlaced: () => refresh() });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const NOT_IN = { moved: 'The price moved. Nothing was bet.', closed: 'Betting paused on that game. Nothing was bet.', late: 'It took too long. Nothing was bet.' };
  // One live bet: ask, wait, hear what the server decided. Answers the ticket, or null with the reason in msg.
  async function placeLive(stake) {
    const l = slip[0], r = await casino.rpc('casino_sports_live_bet', { p_game: l.game, p_market: l.market, p_pick: l.pick, p_line: l.line, p_price: l.price, p_stake: stake, p_key: key });
    if (!r.ok) {
      msg = r.open ? 'The price moved. Nothing was bet yet.' : 'Betting paused on that game. Nothing was bet.';
      slip = requote(slip, () => (r.open ? { line: r.line ?? null, price: r.price } : null)); key = newKey();
      return null;
    }
    let a = r.ask;
    waiting = true; msg = 'Live bets wait a few seconds. It goes in if the price and the score hold.'; drawSlip();
    for (let i = 0; !a.outcome && i < 25; i++) {
      await sleep(i ? 2000 : Math.max(1, a.wait) * 1000);
      try { const s = await prices(); if (s.ask && s.ask.key === key) a = s.ask; } catch { /* ask again */ }
    }
    waiting = false;
    if (a.outcome === 'placed') return a.ticket;
    if (!a.outcome) { msg = "Lost the connection. Look in My bets before you try again."; return null; }   // the key stays: it can't go in twice
    msg = a.outcome === 'moved' && a.why ? 'Someone scored. Nothing was bet.' : NOT_IN[a.outcome] || a.why || 'Nothing was bet.';
    key = newKey();
    return null;
  }

  async function place() {
    if (busy || bet.held || !slip.length) return;
    const stake = bet.value;
    if (st && payout(stake, slip.map(l => l.price)) > st.max_payout) { bet.value = most(); msg = ''; drawSlip(); return; }   // "Make it ..."
    let placed = false;
    busy = true; msg = ''; bet.disable(true); drawSlip();
    try {
      const live = slip[0].live, ticket = live ? await placeLive(stake) : null;
      const r = live ? { ok: !!ticket, ticket } : await casino.rpc('casino_sports_bet', { p_key: key, p_stake: stake,
        p_legs: slip.map(({ game, market, pick, line, price }) => ({ game, market, pick, line, price })) });
      if (r.ok) {
        bet.placed(stake);
        if (!live) casino.setBalance(r.balance);   // a live bet's balance came with the answer
        setSlip([]); open = false;
        casino.toast(`Bet placed: ${fmt(r.ticket.stake)} to get ${fmt(r.ticket.pays)}.`);
        casino.say(PLACED[Math.floor(Math.random() * PLACED.length)]);
        placed = true;
      } else if (!live) {   // nothing was taken: show what it is now and let them decide
        slip = requote(slip, l => { const q = r.legs.find(x => x.game === l.game); return q && q.open ? { line: q.line ?? null, price: q.price } : null; });
        msg = slip.some(l => l.closed) ? 'A game on your slip closed. Nothing was bet.' : 'The line moved. Nothing was bet yet.';
      }
    } catch (e) {
      msg = e.message;   // the key stays: trying again can't place it twice
    }
    busy = waiting = false; bet.disable(false);
    drawSlip();
    await refresh();
    if (placed) casino.roundOver();   // the header's "riding" line, and the broke check
  }

  el.addEventListener('click', e => {
    clearTimeout(lifting); lift();   // the tap has landed: redraw freely
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.none !== undefined) casino.toast(b.dataset.none || "That one isn't offered right now.");
    else if (b.dataset.view) {
      view = b.dataset.view;
      el.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== view; });
      drawSlip(); refresh();
    } else if (b.dataset.lg) { league = b.dataset.lg; drawBoard();
    } else if (b.dataset.g && !busy) {
      const live = !!b.dataset.live, g = (live ? liveGame : gameOf)(Number(b.dataset.g)), q = quote(g, b.dataset.m, b.dataset.p);
      if (!q) return;
      const next = take(slip, { game: g.id, market: b.dataset.m, pick: b.dataset.p, ...q, home: g.home, away: g.away, ...(live ? { live } : {}) });
      if (!next) { casino.toast('Six picks is the most on one ticket.'); return; }
      if (!slip.length) open = true;   // the first pick opens the slip; hidden, it stays hidden until it's empty
      const at = b.closest('.csb-g').dataset.id;
      setSlip(next); drawBoard(); clear(el.querySelector(`.csb-g[data-id="${at}"]`));
    } else if (b.dataset.off && !busy) { setSlip(slip.filter(l => l.game !== Number(b.dataset.off))); drawBoard();
    } else if (b.classList.contains('csb-open')) { open = !open; drawSlip();
    } else if (b === $s('[data-go]')) place();
    else if (b.closest('.csb-bar [data-bet]')) {
      msg = '';
      if (b.dataset.act === 'max' && st && bet.value > most()) { bet.value = most(); msg = `${fmt(most())} is the most you can bet here: one ticket pays ${fmt(st.max_payout)} at most.`; }
      drawSlip();
    }
  });
  $s('[data-bet]').addEventListener('input', () => { msg = ''; drawSlip(); });
  $s('[data-bet]').addEventListener('change', () => drawSlip());
  document.addEventListener('casino:balance', () => { if (open) drawSlip(); });
  if (window.visualViewport) for (const k of ['resize', 'scroll']) window.visualViewport.addEventListener(k, fitScreen);
  document.addEventListener('casino:room', () => drawSlip());
  const showing = () => !document.hidden && !el.hidden;
  // one timer, always the right length for what's on; a slow answer never stacks a second question on top
  const playing = () => ((st && st.live) || []).some(g => g.status === 'in');
  const again = () => setTimeout(async () => { try { if (showing() && !busy) await refresh(); } finally { again(); } }, playing() ? POLL_LIVE_MS : POLL_MS);
  again();
  // live prices in between, only while there's a live game to bet and someone looking
  const tick = () => setTimeout(async () => { try { if (st && st.live_on && playing() && view === 'games' && showing() && !busy) await prices(); } catch { /* the next one */ } finally { tick(); } }, PRICES_MS);
  tick();
  setInterval(() => { if (showing()) ages(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (showing() && !busy) refresh(); });
  document.querySelector('[data-tab="sportsbook"]')?.addEventListener('click', () => { if (st && !busy) refresh(); });
  refresh();
}
