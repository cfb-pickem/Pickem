// js/casino/racing.js: Picky Downs, the horse racing table.
//
// Everyone seated at a table bets on the SAME race. The server (casino_race_*)
// deals the card, draws the finishing order and settles every bet; this module
// polls casino_race_state, renders the odds board, and animates the race from
// the stored (order, seed), so every player sees the identical race. The canvas
// track is ported from the bachelor-party casino's Neyland Downs.
import {
  payout, oddsText, racePlan, pos, standings, raceCalls, mulberry32, ordinal, TRACK_M,
} from './racingLogic.js';
import { fmt } from './ui.js';

const RACE_SECS = 8;        // server's 'racing' phase
const PLAN_SECS = 7;        // animation length inside it
const POLL_MS = 1200;
const HOLD_MS = 2500;       // keep the finish on the track this long

const CSS = `
.chr-wrap{color:var(--cfp-ivory,#f5f0e0);max-width:640px;margin:0 auto;padding:.25rem .1rem 1.5rem;box-sizing:border-box}
.chr-wrap *{box-sizing:border-box}
.chr-wrap [hidden]{display:none!important}
.chr-h{font:600 1.35rem/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E);margin:0}
.chr-sub{font-size:.8rem;color:#9ca3af;margin-top:.15rem}
.chr-sub b{color:var(--cfp-ivory,#f5f0e0)}
.chr-top{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.5rem}
.chr-btn{min-height:48px;padding:0 1.1rem;border-radius:.6rem;border:2px solid var(--cfp-gold,#DAA520);background:#0a0b0d;
  color:var(--cfp-gold-2,#F0C75E);font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.chr-btn.chr-gold{background:linear-gradient(180deg,var(--cfp-gold-2,#F0C75E),var(--cfp-gold,#DAA520));color:#111}
.chr-btn:disabled{opacity:.4;cursor:not-allowed}
.chr-btn.chr-small{min-height:44px;padding:0 .8rem;font-size:.8rem}
.chr-lobby{text-align:center;padding:1rem .5rem;border:1px solid rgba(218,165,32,.35);border-radius:1rem;background:rgba(0,0,0,.35)}
.chr-lobby p{color:#d1d5db;font-size:.95rem;margin:.6rem 0 1rem;line-height:1.4}
.chr-lobby-btns{display:flex;flex-direction:column;gap:.6rem;max-width:320px;margin:0 auto}
.chr-hero{font-size:3rem;line-height:1;margin:.25rem 0}
.chr-status{text-align:center;font:600 1rem 'Oswald',sans-serif;letter-spacing:.06em;padding:.45rem;border-radius:.6rem;
  margin-bottom:.4rem;background:#0a0b0d;border:1px solid #333}
.chr-status.chr-live{background:#7f1d1d;border-color:#ef4444;animation:chr-pulse 1s infinite}
@keyframes chr-pulse{50%{opacity:.78}}
.chr-canvas{width:100%;display:block;border-radius:.6rem;border:2px solid var(--cfp-gold,#DAA520);background:#0b5d3b}
.chr-order{font-size:.78rem;line-height:1.45;margin:.35rem 0;background:#0a0b0d;border-radius:.5rem;padding:.35rem .5rem;min-height:2.2rem}
.chr-order b{color:var(--cfp-gold-2,#F0C75E)}
.chr-comm{background:#111;border-left:4px solid var(--cfp-gold,#DAA520);border-radius:.4rem;padding:.35rem .5rem;font-size:.82rem;min-height:2.9rem}
.chr-comm div{opacity:.55}.chr-comm div:last-child{opacity:1;font-weight:700;font-size:.92rem}
.chr-result{margin:.6rem 0;border-radius:.8rem;padding:.7rem .75rem;background:repeating-linear-gradient(135deg,#141414 0 10px,#191919 10px 20px);
  border:2px solid var(--cfp-gold,#DAA520);box-shadow:0 0 0 3px rgba(0,0,0,.6) inset}
.chr-result-h{display:flex;justify-content:space-between;align-items:center;font:700 .8rem 'Oswald',sans-serif;letter-spacing:.22em;color:#9ca3af}
.chr-stamp{color:#111;background:var(--cfp-gold-2,#F0C75E);padding:.1rem .45rem;border-radius:.25rem;transform:rotate(-3deg)}
.chr-podium{margin:.45rem 0;display:grid;gap:.25rem}
.chr-pod{display:flex;align-items:center;gap:.45rem;font-size:.9rem}
.chr-pod em{font-style:normal;font:700 .85rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E);width:2.1rem}
.chr-mine{font:600 1.15rem/1.25 'Oswald',sans-serif;text-align:center;margin-top:.35rem}
.chr-win{color:#4ade80}.chr-lose{color:#fca5a5}
.chr-payouts{font-size:.78rem;color:#d1d5db;text-align:center;margin-top:.25rem}
.chr-board{margin-top:.6rem;background:rgba(0,0,0,.35);border:1px solid #2a7a55;border-radius:.8rem;padding:.55rem}
.chr-board-h{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.4rem}
.chr-board-h span{font-size:.75rem;color:#9ca3af}
.chr-row{display:flex;align-items:center;gap:.5rem;width:100%;min-height:54px;padding:.3rem .45rem;border-radius:.6rem;border:2px solid transparent;
  background:rgba(255,255,255,.03);color:inherit;text-align:left;cursor:pointer;font:inherit;-webkit-tap-highlight-color:transparent}
.chr-row+.chr-row{margin-top:.3rem}
.chr-row.chr-sel{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.13)}
.chr-row.chr-won{border-color:#4ade80}
.chr-row:disabled{cursor:default}
.chr-num{width:34px;height:34px;border-radius:.4rem;display:flex;align-items:center;justify-content:center;font:700 1rem 'Oswald',sans-serif;flex:none;border:2px solid #000}
.chr-mid{flex:1;min-width:0}
.chr-name{display:block;font-weight:700;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers{display:block;font-size:.72rem;color:#9ca3af;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers b{color:var(--cfp-gold-2,#F0C75E)}
.chr-odds{text-align:right;flex:none}
.chr-odds b{display:block;font:700 1.1rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E)}
.chr-odds span{font-size:.7rem;color:#9ca3af;white-space:nowrap}
.chr-betbox{margin-top:.6rem;display:grid;gap:.55rem}
.chr-go{width:100%;min-height:52px;font-size:1.1rem}
.chr-note{font-size:.75rem;color:#9ca3af;text-align:center}
.chr-rail{margin-top:.6rem;font-size:.8rem;color:#d1d5db;line-height:1.5}
.chr-rail b{color:var(--cfp-gold-2,#F0C75E);font:600 .75rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase}
`;

const START_BET = [
  'And they\'re off. {bet} on {name}? Bold, for somebody who missed the playoffs.',
  '{name} at {odds}. Even the horse knows you\'re a loser.',
  'Post time. I\'ve got a hot dog and zero faith in {name}.',
];
const START_NOBET = ['And they\'re off. You didn\'t even bet. Peak loser behavior.'];
const END_WIN = [
  '{name} actually got there. Don\'t let it go to your head, you still missed the playoffs.',
  'Fine. {name} wins. Enjoy the fake money, loser.',
];
const END_LOSE = [
  '{winner} wins and {mine} finished {nth}. Like your season, honestly.',
  '{mine} came in {nth}. I\'d say I\'m surprised, but I watched your picks all year.',
];
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k] ?? '');
const pick = a => a[Math.floor(Math.random() * a.length)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ink = hex => {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#000' : '#fff';
};

export default function mount(el, casino) {
  if (!document.getElementById('casino-racing-css')) {
    const s = document.createElement('style');
    s.id = 'casino-racing-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEED = reduced ? 3 : 1;

  el.innerHTML = `
  <div class="chr-wrap">
    <section class="chr-lobby" hidden>
      <div class="chr-hero" aria-hidden="true">🏇</div>
      <h2 class="chr-h">Picky Downs</h2>
      <p>Six nags, one win bet. Race solo or join a table and lose money alongside the other losers. Same race, same shame.</p>
      <div class="chr-lobby-btns">
        <button class="chr-btn chr-gold" data-testid="race-join" data-act="join">Join a race</button>
        <button class="chr-btn" data-testid="race-solo" data-act="solo">Race solo</button>
      </div>
    </section>
    <section class="chr-table" hidden>
      <div class="chr-top">
        <div>
          <h2 class="chr-h">Picky Downs</h2>
          <div class="chr-sub"><span class="chr-kind">Table</span> #<b data-testid="race-table-id"></b>
            · <b data-testid="race-seat-count"></b> <span class="chr-seated">seated</span> · Race <b class="chr-raceno"></b></div>
        </div>
        <button class="chr-btn chr-small" data-testid="race-leave" data-act="leave">Leave</button>
      </div>
      <div class="chr-status"></div>
      <canvas class="chr-canvas" aria-label="Race track"></canvas>
      <div class="chr-order"></div>
      <div class="chr-comm" aria-live="polite"></div>
      <div class="chr-result" hidden>
        <div class="chr-result-h"><span class="chr-result-title">OFFICIAL</span><span class="chr-stamp">RACE <span class="chr-result-no"></span></span></div>
        <div class="chr-podium"></div>
        <div class="chr-mine" data-testid="race-result"></div>
        <div class="chr-payouts"></div>
      </div>
      <div class="chr-board">
        <div class="chr-board-h"><h3 class="chr-h" style="font-size:1rem">The card</h3><span>Win bets. Tap a horse.</span></div>
        <div class="chr-rows"></div>
      </div>
      <div class="chr-betbox">
        <div class="chr-bet"></div>
        <button class="chr-btn chr-gold chr-go" data-testid="race-go" data-act="go" disabled>Place bet</button>
        <div class="chr-note"></div>
      </div>
      <div class="chr-rail"></div>
    </section>
  </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.chr-wrap'), lobby = $('.chr-lobby'), table = $('.chr-table');
  const statusEl = $('.chr-status'), orderEl = $('.chr-order'), commEl = $('.chr-comm');
  const resultEl = $('.chr-result'), rowsEl = $('.chr-rows'), goBtn = $('.chr-go'), noteEl = $('.chr-note');
  const leaveBtn = $('[data-testid="race-leave"]'), railEl = $('.chr-rail');
  const cv = $('.chr-canvas'), ctx = cv.getContext('2d');
  const bet = casino.betInput($('.chr-bet'), { initial: 100, testid: 'race-bet' });

  let view = null;          // last applied table view
  let pending = null;       // view that arrived mid-animation
  let anim = null;          // { v, plan, calls, startLocal, mine }
  let finale = null;        // { v, plan, until } final frame kept on the track
  let finished = 0;         // race_no of the last race we showed a result for
  let selected = 0, busy = false, offset = 0, boardKey = '', lastErr = '';
  let pollTimer = 0, raf = 0, dead = false;

  // ---------------- server calls ----------------
  async function call(fn, args) {
    try {
      const v = await casino.rpc(fn, args);
      lastErr = '';
      return v;
    } catch (e) {
      if (e.message !== lastErr || fn !== 'casino_race_state') casino.toast(e.message);
      lastErr = e.message;
      return null;
    }
  }
  async function refresh() {
    const v = await call('casino_race_state', {});
    if (v) apply(v);
  }
  let inflight = false;
  async function poll() {
    if (dead) return;
    if (!el.isConnected) { stop(); return; }
    if (document.hidden || inflight || busy) return;
    inflight = true;
    try { await refresh(); } finally { inflight = false; }
  }

  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-act],[data-horse]');
    if (!b || b.disabled) return;
    if (b.dataset.horse) { selected = +b.dataset.horse; renderBoard(); renderControls(); return; }
    const act = b.dataset.act;
    if (act === 'solo' || act === 'join') {
      busy = true; lobby.querySelectorAll('button').forEach(x => { x.disabled = true; });
      const r = await call('casino_sit', { p_game: 'race', p_solo: act === 'solo' });
      busy = false; lobby.querySelectorAll('button').forEach(x => { x.disabled = false; });
      if (r) await refresh();
    } else if (act === 'leave') {
      busy = true; renderControls();
      const r = await call('casino_leave', { p_game: 'race' });
      busy = false;
      if (r) { anim = null; finale = null; await refresh(); } else renderControls();
    } else if (act === 'go') {
      if (!selected || !view) return;
      busy = true; renderControls();
      const v = await call('casino_race_bet', { p_horse: selected, p_bet: bet.value });
      busy = false;
      if (v) {
        const mineNow = (v.bets || []).find(x => x.me);
        if (v.phase === 'betting' && mineNow) casino.toast(`${fmt(mineNow.bet)} on #${mineNow.horse} to win`);
        apply(v);
      } else renderControls();
    }
  });
  const betHost = $('.chr-bet');
  ['input', 'change', 'click'].forEach(ev => betHost.addEventListener(ev, () => setTimeout(renderBoard, 0)));

  // ---------------- state ----------------
  function apply(v) {
    if (v.server_now) offset = Date.parse(v.server_now) - Date.now();
    if (v.table === null) {
      view = null; anim = null; finale = null; pending = null;
      lobby.hidden = false; table.hidden = true;
      if (v.balance != null) casino.setBalance(v.balance);
      stopPolling();
      return;
    }
    lobby.hidden = true; table.hidden = false;
    startPolling();
    $('[data-testid="race-table-id"]').textContent = v.table_id;
    $('[data-testid="race-seat-count"]').textContent = v.seat_count;
    $('.chr-seated').textContent = v.solo ? 'seat, just you' : 'seated';
    $('.chr-kind').textContent = v.solo ? 'Solo table' : 'Table';
    if (anim) { pending = v; renderRail(v); renderControls(); return; }
    const unseen = v.order && v.race_no > finished && (v.phase === 'racing' || v.phase === 'done');
    if (unseen) {
      view = v;
      startRace(v);
    } else {
      if (v.phase === 'betting' && v.last_result && v.last_result.race_no > finished) {
        // we missed that race entirely (tab hidden, reload): just post its result
        showResult({ ...v.last_result, horses: v.last_result.horses }, null);
        finished = v.last_result.race_no;
      }
      if (view && view.race_no !== v.race_no) selected = 0;
      view = v;
      casino.setBalance(v.balance);
    }
    $('.chr-raceno').textContent = view.race_no;
    renderBoard(); renderRail(view); renderControls();
  }

  function myBet(v) { return (v.bets || []).find(b => b.me) || null; }

  function startRace(v) {
    const plan = racePlan(v.order, { rng: mulberry32(Number(v.seed)), duration: PLAN_SECS });
    const calls = raceCalls(plan, v.horses, mulberry32((Number(v.seed) ^ 0x5bd1e995) >>> 0));
    let startLocal;
    if (v.phase === 'racing' && v.phase_ends_at) startLocal = Date.parse(v.phase_ends_at) - RACE_SECS * 1000 - offset;
    else startLocal = Date.now() - 1e6;     // already over: jump to the finish
    const mine = myBet(v);
    anim = { v, plan, calls, startLocal, mine };
    finale = null;
    resultEl.hidden = true;
    root.dataset.finalOrder = '';
    // the wallet already holds any winnings; show the post-bet number until the finish
    casino.setBalance(v.balance - (mine ? mine.payout : 0));
    const elapsed = (Date.now() - startLocal) / 1000;
    if (elapsed < 2) {
      const h = mine && v.horses[mine.horse - 1];
      casino.say(mine
        ? fill(pick(START_BET), { bet: fmt(mine.bet), name: h.name, odds: oddsText(h.num, h.den) })
        : pick(START_NOBET));
    }
  }

  function finishRace() {
    const { v, plan, mine } = anim;
    const final = standings(plan, plan.end);
    root.dataset.finalOrder = final.join(',');
    root.dataset.finalRace = v.race_no;
    finished = v.race_no;
    finale = { v, plan, until: Date.now() + HOLD_MS };
    anim = null;
    showResult(v, plan);
    casino.setBalance(v.balance);
    const w = v.horses[v.order[0] - 1];
    if (mine) {
      const h = v.horses[mine.horse - 1];
      casino.say(mine.payout > 0
        ? fill(pick(END_WIN), { name: h.name })
        : fill(pick(END_LOSE), { winner: w.name, mine: h.name, nth: ordinal(v.order.indexOf(mine.horse) + 1) }));
      casino.roundOver();
    }
    const p = pending; pending = null;
    if (p) apply(p); else { renderBoard(); renderControls(); }
  }

  function showResult(r, plan) {
    const horses = r.horses, order = r.order, w = horses[order[0] - 1];
    $('.chr-result-title').textContent = plan && plan.photo ? 'PHOTO FINISH · OFFICIAL' : 'OFFICIAL';
    $('.chr-result-no').textContent = r.race_no;
    $('.chr-podium').innerHTML = order.slice(0, 3).map((n, i) => {
      const h = horses[n - 1];
      return `<div class="chr-pod"><em>${ordinal(i + 1)}</em><span class="chr-num" style="background:${h.color};color:${ink(h.color)};width:26px;height:26px;font-size:.8rem">${n}</span>
        <span>${esc(h.name)}</span><span style="margin-left:auto;color:#9ca3af">${oddsText(h.num, h.den)}</span></div>`;
    }).join('');
    const mine = (r.bets || []).find(b => b.me);
    const mineEl = $('.chr-mine');
    if (mine && mine.payout > 0) {
      mineEl.textContent = `${w.name} wins! +${fmt(mine.payout - mine.bet)}`;
      mineEl.className = 'chr-mine chr-win';
    } else if (mine) {
      mineEl.textContent = `${w.name} won. Your horse finished ${ordinal(order.indexOf(mine.horse) + 1)}.`;
      mineEl.className = 'chr-mine chr-lose';
    } else {
      mineEl.textContent = `${w.name} won. You sat this one out.`;
      mineEl.className = 'chr-mine';
    }
    const others = (r.bets || []).filter(b => !b.me);
    $('.chr-payouts').innerHTML = others.length
      ? others.map(b => `${esc(b.name)} <span class="${b.payout > 0 ? 'chr-win' : 'chr-lose'}">${b.payout > 0 ? '+' + fmt(b.payout - b.bet) : '-' + fmt(b.bet)}</span>`).join(' · ')
      : '';
    resultEl.hidden = false;
  }

  // ---------------- rendering ----------------
  function racingNow() { return !!anim || (view && view.phase !== 'betting'); }

  function renderBoard() {
    if (!view) return;
    const v = anim ? anim.v : view;
    const amount = bet.value;
    const key = [v.race_no, v.phase, selected, amount, JSON.stringify(v.bets), !!anim, finished].join('|');
    if (key === boardKey) return;
    boardKey = key;
    const closed = racingNow();
    const done = !anim && v.order && v.race_no <= finished;
    rowsEl.innerHTML = v.horses.map(h => {
      const backers = (v.bets || []).filter(b => b.horse === h.n);
      const who = backers.map(b => b.me ? `<b>You ${fmt(b.bet)}</b>` : `${esc(b.name)} ${fmt(b.bet)}`).join(', ');
      const won = done && v.order[0] === h.n;
      return `<button type="button" class="chr-row${selected === h.n && !closed ? ' chr-sel' : ''}${won ? ' chr-won' : ''}"
          data-horse="${h.n}" data-testid="race-horse-${h.n}" ${closed ? 'disabled' : ''} aria-pressed="${selected === h.n}">
        <span class="chr-num" style="background:${h.color};color:${ink(h.color)}">${h.n}</span>
        <span class="chr-mid"><span class="chr-name">${esc(h.name)}</span>
          <span class="chr-backers">${who || (closed ? '&nbsp;' : 'No takers yet')}</span></span>
        <span class="chr-odds"><b>${oddsText(h.num, h.den)}</b><span>${amount > 0 ? 'pays ' + fmt(payout(amount, h.num, h.den)) : ''}</span></span>
      </button>`;
    }).join('');
  }

  function renderRail(v) {
    if (!v) return;
    if (v.solo) { railEl.innerHTML = ''; return; }
    const betOn = new Map((v.phase === 'betting' ? v.bets : []).map(b => [b.seat, b]));
    railEl.innerHTML = `<b>At the rail</b><br>` + (v.seats || []).map(s => {
      const b = betOn.get(s.seat);
      return `${s.me ? 'You' : esc(s.name)} ${v.phase === 'betting' ? (b ? `(#${b.horse}, ${fmt(b.bet)})` : '(thinking)') : ''}`;
    }).join(' · ');
  }

  function renderControls() {
    if (!view) return;
    const v = view;
    const closed = racingNow();
    const mine = v.phase === 'betting' ? myBet(v) : null;
    goBtn.disabled = busy || closed || !selected;
    goBtn.textContent = mine ? 'Change bet' : (v.solo ? 'Post time' : 'Place bet');
    bet.disable(busy || closed);
    leaveBtn.disabled = busy || (v.riding || 0) > 0;
    noteEl.textContent = closed ? 'Betting is closed for this one.'
      : mine ? `You have ${fmt(mine.bet)} on #${mine.horse}. Changing it refunds the old bet.`
      : v.solo ? 'Solo races go off the second you bet.'
      : 'Post time when everyone has bet, or 20 seconds after the first bet.';
  }

  function renderStatus() {
    if (!view) return;
    const v = anim ? anim.v : view;
    let txt, live = false;
    if (anim) { txt = `LIVE · Race ${v.race_no}`; live = true; }
    else if (v.phase === 'betting') {
      if (v.phase_ends_at) {
        const s = Math.max(0, Math.ceil((Date.parse(v.phase_ends_at) - offset - Date.now()) / 1000));
        txt = `Post time in ${s}s`;
      } else txt = v.solo ? 'Pick a horse, set a bet, post time' : 'Waiting for the first bet';
    } else if (v.phase === 'done' && v.phase_ends_at) {
      const s = Math.max(0, Math.ceil((Date.parse(v.phase_ends_at) - offset - Date.now()) / 1000));
      txt = `Official. Next card in ${s}s`;
    } else txt = 'Official. Next card coming';
    if (statusEl.textContent !== txt) statusEl.textContent = txt;
    statusEl.classList.toggle('chr-live', live);
  }

  // ---------------- canvas (ported from Neyland Downs) ----------------
  let W = 0, H = 0, dpr = 1;
  const LANE_TOP = 26, LANE_H = 34;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = cv.clientWidth || 360; H = LANE_TOP + LANE_H * 6 + 18;
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  }
  const gatePlan = { T: [1, 1, 1, 1, 1, 1], shape: Array.from({ length: 6 }, () => [0, 0, 0, 0]), order: [1, 2, 3, 4, 5, 6] };

  function draw(horses, plan, t, running, mineHorse, overlay) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const d = [];
    let lead = 0, tail = 1e9;
    for (let i = 0; i < 6; i++) { d[i] = pos(plan, i, t) * TRACK_M; lead = Math.max(lead, d[i]); tail = Math.min(tail, d[i]); }
    const camD = lead, spread = Math.max(camD - tail, 18);
    const scale = Math.max(1.6, Math.min(9, (W * 0.62) / spread));
    const anchor = W * 0.8;
    const X = m => anchor + (m - camD) * scale;

    ctx.fillStyle = '#0b5d3b'; ctx.fillRect(0, 0, W, H);
    for (let s = -1; s < W / 40 + 2; s++) {
      const gx = s * 40 - ((camD * scale * 0.4) % 80);
      ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.fillRect(gx, 0, 40, LANE_TOP);
    }
    ctx.fillStyle = '#8d6e4a'; ctx.fillRect(0, LANE_TOP, W, LANE_H * 6);
    if (mineHorse) { ctx.fillStyle = 'rgba(240,199,94,0.16)'; ctx.fillRect(0, LANE_TOP + LANE_H * (mineHorse - 1), W, LANE_H); }
    ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo(0, LANE_TOP + i * LANE_H); ctx.lineTo(W, LANE_TOP + i * LANE_H); ctx.stroke(); }
    if (running) {
      ctx.strokeStyle = 'rgba(255,240,210,0.18)';
      for (let i = 0; i < 14; i++) {
        const ly = LANE_TOP + ((i * 37) % (LANE_H * 6));
        const lx = ((i * 97 - camD * scale * 1.3) % (W + 60) + W + 60) % (W + 60) - 30;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 26, ly); ctx.stroke();
      }
    }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, LANE_TOP - 4, W, 3); ctx.fillRect(0, LANE_TOP + LANE_H * 6 + 1, W, 3);
    const step = scale < 3 ? 25 : 10, m0 = Math.floor((camD - anchor / scale) / step) * step;
    for (let m = m0; X(m) < W + 10; m += step) {
      const px = X(m); ctx.fillRect(px, LANE_TOP - 8, 2, 8); ctx.fillRect(px, LANE_TOP + LANE_H * 6 + 1, 2, 9);
    }
    ctx.font = "600 11px 'Oswald',sans-serif"; ctx.textBaseline = 'middle';
    for (let m = 200; m < TRACK_M; m += 200) {
      const px = X(m); if (px < -40 || px > W + 40) continue;
      ctx.fillStyle = '#F0C75E'; ctx.fillRect(px - 1, 2, 3, LANE_TOP - 6);
      ctx.fillStyle = '#fff'; ctx.fillText((TRACK_M - m) + 'm', px + 5, 10);
    }
    const sx = X(0);
    if (sx > -20 && sx < W + 20) { ctx.fillStyle = '#ccc'; ctx.fillRect(sx - 2, LANE_TOP, 4, LANE_H * 6); }
    const fx = X(TRACK_M);
    if (fx > -20 && fx < W + 20) {
      for (let k = 0; k < LANE_H; k++) {
        ctx.fillStyle = k % 2 ? '#000' : '#fff'; ctx.fillRect(fx - 3, LANE_TOP + k * 6, 3, 6);
        ctx.fillStyle = k % 2 ? '#fff' : '#000'; ctx.fillRect(fx, LANE_TOP + k * 6, 3, 6);
      }
      ctx.fillStyle = '#F0C75E'; ctx.fillText('FINISH', Math.min(fx + 6, W - 46), 10);
    }
    ctx.textAlign = 'center';
    for (let i = 0; i < 6; i++) {
      const h = horses[i], hx = X(d[i]), cy = LANE_TOP + LANE_H * i + LANE_H / 2;
      const moving = running && t < plan.T[i] + 3;
      const bob = moving ? Math.sin(t * 18 + i * 1.7) * 2 : 0;
      if (moving) {
        for (let j = 0; j < 5; j++) {
          const ph = ((t * 2.6 + j / 5 + i * 0.13) % 1);
          ctx.fillStyle = `rgba(222,196,150,${(0.45 * (1 - ph)).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(hx - 16 - ph * 34, cy + 9 - ph * 7 + ((j * 7) % 5) - 2, 2 + ph * 6, 0, 6.283); ctx.fill();
        }
      }
      if (hx < -30 || hx > W + 30) continue;
      ctx.fillStyle = h.color; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      ctx.fillRect(hx - 30, cy - 9 + bob, 14, 14); ctx.strokeRect(hx - 30, cy - 9 + bob, 14, 14);
      ctx.fillStyle = ink(h.color);
      ctx.font = "700 11px 'Oswald',sans-serif"; ctx.fillText(String(i + 1), hx - 23, cy - 2 + bob);
      ctx.save(); ctx.translate(hx, cy + bob); ctx.scale(-1, 1);
      ctx.font = '28px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.fillText('🏇', 0, 0); ctx.restore();
      ctx.fillStyle = h.color; ctx.beginPath(); ctx.arc(hx + 2, cy - 12 + bob, 3.5, 0, 6.283); ctx.fill(); ctx.stroke();
    }
    ctx.textAlign = 'left';
    if (overlay) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 120, H / 2 - 24, 240, 48);
      ctx.fillStyle = '#F0C75E'; ctx.textAlign = 'center'; ctx.font = "600 18px 'Oswald',sans-serif";
      ctx.fillText(overlay[0], W / 2, H / 2 - 8);
      ctx.fillStyle = '#fff'; ctx.font = "500 13px 'Oswald',sans-serif";
      ctx.fillText(overlay[1], W / 2, H / 2 + 12); ctx.textAlign = 'left';
    }
  }

  function banner(text) {
    ctx.fillStyle = 'rgba(0,0,0,0.78)'; ctx.fillRect(6, 1, W - 12, LANE_TOP - 6);
    ctx.fillStyle = '#F0C75E'; ctx.textAlign = 'center'; ctx.font = "600 14px 'Oswald',sans-serif";
    ctx.fillText(text, W / 2, (LANE_TOP - 4) / 2 + 1); ctx.textAlign = 'left';
  }

  let lastText = 0;
  function frame() {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    if (!el.isConnected) { stop(); return; }
    if (table.hidden || el.offsetParent === null) return;
    if (cv.clientWidth && Math.abs(cv.clientWidth - W) > 1) resize();
    const now = Date.now();
    if (anim) {
      const { v, plan, calls, mine } = anim;
      const t = Math.max(0, ((now - anim.startLocal) / 1000) * SPEED);
      const tt = Math.min(t, plan.end);
      draw(v.horses, plan, tt, true, mine && mine.horse);
      const w = plan.order[0], t0 = plan.T[w - 1];
      if (tt > t0 + 0.2) banner(plan.photo && tt < t0 + 0.9 ? 'PHOTO FINISH...' : `#${w} ${v.horses[w - 1].name}`);
      if (now - lastText > 150) {
        lastText = now;
        const st = standings(plan, tt);
        orderEl.innerHTML = st.map((n, r) => `<b>${r + 1}.</b> #${n} ${esc(v.horses[n - 1].name)}`).join(' · ');
        commEl.innerHTML = calls.filter(c => c.t <= tt).slice(-2).map(c => `<div>${esc(c.text)}</div>`).join('');
      }
      if (t >= plan.end) finishRace();
    } else if (finale && (now < finale.until || !view || view.race_no === finale.v.race_no)) {
      const { v, plan } = finale, mine = myBet(v);
      draw(v.horses, plan, plan.end, false, mine && mine.horse);
      banner(`Winner: #${plan.order[0]} ${v.horses[plan.order[0] - 1].name}`);
      orderEl.innerHTML = 'Official: ' + plan.order.map((n, r) => `<b>${r + 1}.</b> #${n} ${esc(v.horses[n - 1].name)}`).join(' · ');
    } else if (view) {
      finale = null;
      const m = view.phase === 'betting' ? myBet(view) : null;
      draw(view.horses, gatePlan, 0, false, (m && m.horse) || selected,
        ['IN THE GATE', view.phase === 'betting' ? (m ? `You're on #${m.horse}. Waiting on post time.` : 'Pick a horse and bet') : 'Results are in']);
      if (now - lastText > 300) {
        lastText = now;
        const fav = view.horses.reduce((b, h) => (h.num / h.den < b.num / b.den ? h : b));
        orderEl.innerHTML = `Morning line favorite: <b>#${fav.n} ${esc(fav.name)}</b> (${oddsText(fav.num, fav.den)})`;
        if (!finale) commEl.innerHTML = '<div>Welcome to Picky Downs, where the horses are faster than your picks.</div><div>Get your bet in before post time.</div>';
      }
    }
    renderStatus();
  }

  function startPolling() { if (!pollTimer && !dead) pollTimer = setInterval(poll, POLL_MS); }
  function stopPolling() { clearInterval(pollTimer); pollTimer = 0; }
  function stop() {
    dead = true; stopPolling(); cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
  }

  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);
  refresh();
}
