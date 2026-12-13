// js/casino/racing.js: Picky Downs, the horse racing table.
//
// Everyone seated at a table bets on the SAME race. The server (casino_race_*)
// deals the card with every price (state.odds), draws the finishing order at
// post time and pays every ticket when the race ends. This module polls
// casino_race_state, renders the card and the bet slip (win, place, show,
// exacta, trifecta, boxes, quinella), and animates the minute-long race from
// the stored (order, seed), so every player and every reload sees the same race.
// All art is drawn here on one canvas: track, rails, poles, gate, horses.
import { freshShell } from './fresh.js';
import {
  oddsText, racePlan, raceTime, pos, standings, raceCalls, mulberry32, ordinal, TRACK_M,
  BET_TYPES, betType, validPick, normPicks, combos, payoutRange, priceFor, ret, betLabel,
} from './racingLogic.js';
import { fmt } from './ui.js';
import { tableLink, chips, anim as liveAnim, injectLiveCss, face, rollNums, delta } from './live.js';
import { quip } from './standing.js';

const POLL_MS = 1200;
const HOLD_MS = 4000;       // keep the finish on the track this long

const CSS = `
.chr-wrap{color:var(--cfp-ivory,#f5f0e0);max-width:680px;margin:0 auto;padding:.25rem .1rem 1.5rem;box-sizing:border-box}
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
.chr-status.chr-live{background:#7f1d1d;border-color:#ef4444}
.chr-canvas{width:100%;display:block;border-radius:.6rem;border:2px solid var(--cfp-gold,#DAA520);background:#2f6b3a;scroll-margin-top:70px}
.chr-lead{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.25rem;margin:.35rem 0;min-height:4.1rem}
@media (min-width:560px){.chr-lead{grid-template-columns:repeat(6,minmax(0,1fr));min-height:2.1rem}}
.chr-lp{display:flex;align-items:center;gap:.3rem;background:#0a0b0d;border:1px solid #2a2a2a;border-radius:.4rem;padding:.15rem .3rem;font-size:.72rem;min-width:0;height:1.9rem}
.chr-lp em{font:700 .75rem 'Oswald',sans-serif;font-style:normal;color:#9ca3af;flex:none}
.chr-lp span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-lp.chr-me{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.14)}
.chr-lp.chr-me em{color:var(--cfp-gold-2,#F0C75E)}
.chr-sw{width:16px;height:16px;border-radius:3px;border:1px solid #000;flex:none;font:700 .7rem/14px 'Oswald',sans-serif;text-align:center}
.chr-comm{background:#111;border-left:4px solid var(--cfp-gold,#DAA520);border-radius:.4rem;padding:.35rem .5rem;font-size:.82rem;min-height:3.1rem}
.chr-comm div{opacity:.55}.chr-comm div:last-child{opacity:1;font-weight:700;font-size:.92rem}
.chr-result{margin:.6rem 0;border-radius:.8rem;padding:.7rem .75rem;background:repeating-linear-gradient(135deg,#141414 0 10px,#191919 10px 20px);
  border:2px solid var(--cfp-gold,#DAA520);box-shadow:0 0 0 3px rgba(0,0,0,.6) inset}
.chr-result-h{display:flex;justify-content:space-between;align-items:center;font:700 .8rem 'Oswald',sans-serif;letter-spacing:.22em;color:#9ca3af}
.chr-stamp{color:#111;background:var(--cfp-gold-2,#F0C75E);padding:.1rem .45rem;border-radius:.25rem;transform:rotate(-3deg)}
.chr-podium{margin:.45rem 0;display:grid;gap:.25rem}
.chr-pod{display:flex;align-items:center;gap:.45rem;font-size:.9rem}
.chr-pod em{font-style:normal;font:700 .85rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E);width:2.1rem}
.chr-mine{font:600 1.15rem/1.25 'Oswald',sans-serif;text-align:center;margin-top:.35rem}
.chr-tix{font-size:.8rem;text-align:center;margin-top:.2rem;line-height:1.5}
.chr-win{color:#4ade80}.chr-lose{color:#fca5a5}
.chr-payouts{font-size:.78rem;color:#d1d5db;text-align:center;margin-top:.25rem}
.chr-board{margin-top:.6rem;background:rgba(0,0,0,.35);border:1px solid #2a7a55;border-radius:.8rem;padding:.55rem}
.chr-board-h{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.4rem;gap:.5rem}
.chr-board-h span{font-size:.75rem;color:#9ca3af;text-align:right}
.chr-types{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.3rem;margin-bottom:.5rem}
.chr-type{min-height:44px;border-radius:.5rem;border:1px solid #444;background:#0a0b0d;color:#d1d5db;font:600 .78rem/1.05 'Oswald',sans-serif;
  letter-spacing:.04em;text-transform:uppercase;cursor:pointer;padding:.2rem}
.chr-type[aria-pressed="true"]{border:2px solid var(--cfp-gold-2,#F0C75E);color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.12)}
.chr-type:disabled{opacity:.4}
.chr-row{display:flex;align-items:center;gap:.5rem;width:100%;min-height:54px;padding:.3rem .45rem;border-radius:.6rem;border:2px solid transparent;
  background:rgba(255,255,255,.03);color:inherit;text-align:left;cursor:pointer;font:inherit;-webkit-tap-highlight-color:transparent;position:relative}
.chr-row+.chr-row{margin-top:.3rem}
.chr-row.chr-sel{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.13)}
.chr-row.chr-mybet{box-shadow:inset 4px 0 0 var(--cfp-gold-2,#F0C75E)}
.chr-row.chr-won{border-color:#4ade80}
.chr-row:disabled{cursor:default}
.chr-num{width:34px;height:34px;border-radius:.4rem;display:flex;align-items:center;justify-content:center;font:700 1rem 'Oswald',sans-serif;flex:none;border:2px solid #000}
.chr-mid{flex:1;min-width:0}
.chr-name{display:block;font-weight:700;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers{display:block;font-size:.72rem;color:#9ca3af;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers b{color:var(--cfp-gold-2,#F0C75E)}
.chr-badge{flex:none;font:700 .7rem 'Oswald',sans-serif;letter-spacing:.06em;color:#111;background:var(--cfp-gold-2,#F0C75E);border-radius:.3rem;padding:.1rem .35rem}
.chr-odds{text-align:right;flex:none}
.chr-odds b{display:block;font:700 1.1rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E)}
.chr-odds span{font-size:.7rem;color:#9ca3af;white-space:nowrap}
.chr-betbox{margin-top:.6rem;display:grid;gap:.55rem}
.chr-quote{font-size:.85rem;line-height:1.35;background:#0a0b0d;border:1px solid #333;border-radius:.5rem;padding:.45rem .55rem;min-height:2.6rem}
.chr-quote b{color:var(--cfp-gold-2,#F0C75E)}
.chr-acts{display:grid;grid-template-columns:1fr 1.4fr;gap:.5rem}
.chr-go{width:100%;min-height:52px;font-size:1.05rem}
.chr-slip{display:grid;gap:.3rem}
.chr-slip:empty{display:none}
.chr-tick{display:flex;align-items:center;gap:.4rem;background:#0a0b0d;border:1px solid #2a7a55;border-radius:.5rem;padding:.2rem .2rem .2rem .55rem;font-size:.82rem;min-height:44px}
.chr-tick span{flex:1;min-width:0}
.chr-tick small{color:#9ca3af}
.chr-x{min-width:44px;min-height:40px;border-radius:.4rem;border:1px solid #555;background:#1a1a1a;color:#fca5a5;font-size:1.1rem;cursor:pointer}
.chr-note{font-size:.75rem;color:#9ca3af;text-align:center}
.chr-rail{margin-top:.6rem;font-size:.8rem;color:#d1d5db;line-height:1.5}
@media (max-width:480px){
  .chr-top{margin-bottom:.2rem}.chr-top .chr-h{font-size:1rem}.chr-sub{font-size:.66rem}.chr-btn.chr-small{min-height:34px;font-size:.66rem;padding:0 .6rem}
  .chr-status{font-size:.78rem;padding:.2rem;margin-bottom:.2rem}
  .chr-lead{grid-template-columns:repeat(6,minmax(0,1fr));min-height:1.5rem;margin:.2rem 0;gap:.15rem}
  .chr-lp{height:1.5rem;font-size:.58rem;padding:0 .15rem;gap:.15rem}.chr-lp em{font-size:.6rem}.chr-sw{width:12px;height:12px;font-size:.5rem;line-height:10px}
  .chr-comm{min-height:0;font-size:.7rem;padding:.2rem .4rem}.chr-comm div{display:none}.chr-comm div:last-child{display:block;font-size:.74rem}
  .chr-result{margin:.3rem 0;padding:.4rem .5rem}.chr-mine{font-size:1rem}
  .chr-board{margin-top:.3rem;padding:.35rem}
  .chr-types{display:flex;overflow-x:auto;gap:.25rem;margin-bottom:.3rem;scrollbar-width:none}.chr-type{flex:none;min-height:32px;font-size:.62rem;padding:0 .5rem}
  .chr-board-h{margin-bottom:.2rem}
  .chr-row{min-height:40px;padding:.15rem .35rem}.chr-row+.chr-row{margin-top:.2rem}.chr-num{width:28px;height:28px;font-size:.85rem}
  .chr-name{font-size:.82rem}.chr-backers{font-size:.62rem}.chr-odds b{font-size:.95rem}
  .chr-betbox{position:sticky;bottom:0;z-index:5;margin-top:.3rem;gap:.25rem;padding:.35rem .3rem calc(.35rem + env(safe-area-inset-bottom,0px));
    background:rgba(8,10,12,.96);border-top:1px solid #2a7a55;border-radius:.6rem .6rem 0 0}
  .chr-quote{font-size:.68rem;min-height:0;padding:.2rem .4rem;line-height:1.3}.chr-quote:empty{display:none}
  .chr-acts{gap:.3rem}.chr-acts .chr-btn{min-height:40px;font-size:.8rem}.chr-go{min-height:40px}
  .chr-slip{max-height:5.5rem;overflow-y:auto}.chr-tick{min-height:34px;font-size:.7rem}.chr-x{min-height:30px;min-width:34px}
  .chr-note{font-size:.62rem}.chr-note:empty{display:none}
}
.chr-rail b{color:var(--cfp-gold-2,#F0C75E);font:600 .75rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase}
.chr-seats{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:.35rem;margin-top:.3rem}
.chr-seat{position:relative;display:flex;align-items:center;gap:.4rem;padding:.3rem .45rem;border-radius:.6rem;background:rgba(0,0,0,.35);border:1px solid rgba(218,165,32,.25);min-width:0}
.chr-av{flex:none;width:28px;height:28px;font:600 .62rem 'Oswald',sans-serif;border:2px solid rgba(255,255,255,.5)}
.chr-seat .lv-say{top:-4px}
.chr-seat.is-ready{border-color:#22c55e}
.chr-seat .lv-chips{width:20px}.chr-seat .lv-chips i{width:20px;height:9px}
.chr-sw2{flex:1;min-width:0;line-height:1.2}
.chr-sw2 b{display:block;color:#f5f0e0;font:600 .74rem system-ui,sans-serif;letter-spacing:0;text-transform:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-stk{color:var(--cfp-gold-2,#F0C75E);font:600 .7rem 'Oswald',sans-serif}
.chr-sst{font:600 .64rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#d1d5db;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chr-sst.ok,.chr-sst.up{color:#86efac}.chr-sst.down{color:#fca5a5}
`;

export const START_BET = {
  any: ['{name}, really? Even the horse knows you\'re a loser.',
    'Post time. I\'ve got a hot dog and zero faith in {name}.'],
  out: ['And they\'re off. {bet} on {name}? Bold, for somebody who missed the playoffs.'],
  in: ['And they\'re off. {bet} on {name}? Save some of that nerve for the playoffs.'],
};
const START_NOBET = ['And they\'re off. You didn\'t even bet. Peak loser behavior.'];
export const END_WIN = {
  any: ['Fine. You hit. Enjoy the fake money, loser.'],
  out: ['You actually cashed a ticket. Don\'t let it go to your head, you still missed the playoffs.'],
  in: ['You cashed a ticket. Save some of that luck for the playoffs.'],
};
export const END_LOSE = {
  any: ['{winner} wins and you got nothing. Torn tickets everywhere.'],
  out: ['{winner} wins and you got nothing. Like your season, honestly.',
    'Torn tickets everywhere. I\'d say I\'m surprised, but I watched your picks all year.'],
  in: ['{winner} wins and you got nothing. Hope {rival} has a day like this in the playoffs.'],
};
// Real saddle cloth colors by post position.
const CLOTH = ['#d32f2f', '#f5f5f5', '#1565c0', '#fdd835', '#2e7d32', '#111111'];
const COATS = ['#6b3e1f', '#8a4b22', '#3b2416', '#a0522d', '#4a2c18', '#7d7d7d'];
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k] ?? '');
const pick = quip;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ink = hex => {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#000' : '#fff';
};
const sw = h => `<span class="chr-sw" style="background:${h.color};color:${ink(h.color)}">${h.n}</span>`;

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  if (!document.getElementById('casino-racing-css')) {
    const s = document.createElement('style');
    s.id = 'casino-racing-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  injectLiveCss();
  const fx = new Map();
  const nums = new Map();   // rollNums(): stacks at the rail count up / down
  let link = null, linkId = null;
  const poke = () => { if (link) link.poke(); };
  function relink(v) {
    const want = v && v.table_id && !v.solo ? v.table_id : null;
    if (want === linkId) return;
    if (link) link.close();
    link = null; linkId = want;
    if (want !== null) link = tableLink('race', want, () => { if (!busy) poll(); });
  }
  // what the floor sees (presence.js), and a Join tap elsewhere seating me
  function tellFloor(v) {
    casino.here?.('race', v && v.table_id ? { table: v.table_id, solo: !!v.solo, seats: (v.seats || []).length, max: v.max_seats || 6 } : null);
  }
  const onSeated = e => { if (!dead && e.detail && e.detail.game === 'race') refresh(); };
  document.addEventListener('casino:seated', onSeated);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEED = reduced ? 3 : 1;

  el.innerHTML = `
  <div class="chr-wrap">
    <section class="chr-lobby" hidden>
      <div class="chr-hero" aria-hidden="true">🏇</div>
      <h2 class="chr-h">Picky Downs</h2>
      <p>Six nags, a full minute of racing. Win, place, show, exactas, trifectas, boxes. Race solo or join a table and lose money alongside the other losers. Same race, same shame.</p>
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
      <div class="chr-status" data-testid="race-status"></div>
      <canvas class="chr-canvas" aria-label="Race track"></canvas>
      <div class="chr-lead" data-testid="race-leaderboard" aria-label="Running order"></div>
      <div class="chr-comm" aria-live="polite"></div>
      <div class="chr-result" hidden>
        <div class="chr-result-h"><span class="chr-result-title">OFFICIAL</span><span class="chr-stamp">RACE <span class="chr-result-no"></span></span></div>
        <div class="chr-podium"></div>
        <div class="chr-mine" data-testid="race-result"></div>
        <div class="chr-tix" data-testid="race-tickets"></div>
        <div class="chr-payouts"></div>
      </div>
      <div class="chr-board">
        <div class="chr-types" role="group" aria-label="Bet type">
          ${BET_TYPES.map(t => `<button type="button" class="chr-type" data-type="${t.key}" data-testid="race-type-${t.key}" aria-pressed="false">${t.label}</button>`).join('')}
        </div>
        <div class="chr-board-h"><h3 class="chr-h" style="font-size:1rem">The card</h3><span class="chr-help"></span></div>
        <div class="chr-rows"></div>
      </div>
      <div class="chr-betbox">
        <div class="chr-quote" data-testid="race-quote"></div>
        <div class="chr-bet"></div>
        <div class="chr-acts">
          <button class="chr-btn" data-testid="race-add" data-act="add" disabled>Add bet</button>
          <button class="chr-btn chr-gold chr-go" data-testid="race-go" data-act="go" disabled>Post time</button>
        </div>
        <div class="chr-slip" data-testid="race-slip"></div>
        <div class="chr-note"></div>
      </div>
      <div class="chr-rail"></div>
    </section>
  </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.chr-wrap'), lobby = $('.chr-lobby'), table = $('.chr-table');
  const statusEl = $('.chr-status'), leadEl = $('.chr-lead'), commEl = $('.chr-comm');
  const resultEl = $('.chr-result'), rowsEl = $('.chr-rows'), goBtn = $('.chr-go'), addBtn = $('[data-testid="race-add"]');
  const noteEl = $('.chr-note'), quoteEl = $('.chr-quote'), slipEl = $('.chr-slip'), helpEl = $('.chr-help');
  const leaveBtn = $('[data-testid="race-leave"]'), railEl = $('.chr-rail');
  const cv = $('.chr-canvas'), ctx = cv.getContext('2d');
  const bet = casino.betInput($('.chr-bet'), { initial: 100, testid: 'race-bet' });

  let view = null;          // last applied table view
  let pending = null;       // view that arrived mid-animation
  let anim = null;          // { v, plan, calls, startLocal, mine, horsesMine }
  let finale = null;        // { v, plan, until } final frame kept on the track
  let tableId = null;       // race numbers restart on every table
  let finished = 0;         // race_no (at tableId) of the last race we showed a result for
  let btype = 'win', picks = [];
  let busy = false, offset = 0, boardKey = '', lastErr = '', leadKey = '';
  let pollTimer = 0, raf = 0, dead = false, roundOverDue = false;

  const visible = () => !table.hidden && el.offsetParent !== null;
  const rich = v => !!(v && v.odds && v.race_secs);   // server with bet types + long races
  const raceSecs = v => (v && v.race_secs) || 8;
  const planSecs = v => (rich(v) ? 60 : 7);
  // Only the visible tab writes the shell's balance: a hidden race table must not
  // overwrite a slot spin or a hand that is still being revealed.
  const setBal = n => { if (visible() && n != null) casino.setBalance(n); };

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

  async function addBet() {
    bet.placed(bet.value);
    const r = rich(view)
      ? await call('casino_race_add_bet', { p_type: btype, p_horses: picks, p_unit: bet.value })
      : await call('casino_race_bet', { p_horse: picks[0], p_bet: bet.value });
    if (r) {
      if (r.phase === 'betting') casino.toast(`${betLabel({ type: btype, horses: normPicks(btype, picks) })} is in`);
      picks = [];
    }
    return r;
  }

  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-act],[data-horse],[data-type],[data-cancel]');
    if (!b || b.disabled) return;
    if (b.dataset.type) {
      btype = b.dataset.type;
      const t = betType(btype);
      picks = picks.slice(0, t.max);
      renderAll(); return;
    }
    if (b.dataset.horse) { tapHorse(+b.dataset.horse); renderAll(); return; }
    if (b.dataset.cancel !== undefined) {
      busy = true; renderControls();
      const v = await call('casino_race_cancel', { p_idx: +b.dataset.cancel });
      busy = false;
      if (v) { apply(v); poke(); } else renderControls();
      return;
    }
    const act = b.dataset.act;
    if (act === 'solo' || act === 'join') {
      busy = true; lobby.querySelectorAll('button').forEach(x => { x.disabled = true; });
      const r = await call('casino_sit', { p_game: 'race', p_solo: act === 'solo' });
      busy = false; lobby.querySelectorAll('button').forEach(x => { x.disabled = false; });
      if (r) { await refresh(); poke(); }
    } else if (act === 'leave') {
      busy = true; renderControls();
      const r = await call('casino_leave', { p_game: 'race' });
      busy = false;
      if (r) { poke(); anim = null; finale = null; await refresh(); } else renderControls();
    } else if (act === 'add') {
      if (!view || !validPick(btype, picks)) return;
      busy = true; renderControls();
      const v = await addBet();
      busy = false;
      if (v) { apply(v); poke(); } else renderControls();
    } else if (act === 'go') {
      if (!view) return;
      busy = true; renderControls();
      let v = null;
      if (validPick(btype, picks)) {
        v = await addBet();
        if (!v) { busy = false; renderControls(); return; }
      }
      if (rich(view) && (!v || v.phase === 'betting')) v = (await call('casino_race_ready', {})) || v;
      busy = false;
      if (v) { apply(v); poke(); } else renderControls();
    }
  });
  const betHost = $('.chr-bet');
  ['input', 'change', 'click'].forEach(ev => betHost.addEventListener(ev, () => setTimeout(() => { renderBoard(); renderQuote(); }, 0)));

  function tapHorse(n) {
    const t = betType(btype);
    const i = picks.indexOf(n);
    if (t.max === 1) { picks = [n]; return; }
    if (i >= 0) { picks.splice(i, 1); return; }
    if (picks.length < t.max) picks.push(n);
    else if (t.ordered) picks[picks.length - 1] = n;
    else { picks.shift(); picks.push(n); }
  }

  // ---------------- state ----------------
  function myResult(v) { return (v.bets || []).find(b => b.me) || null; }
  function myBets(v) { const m = v && v.phase === 'betting' ? myResult(v) : null; return m ? (m.bets || [{ type: 'win', horses: [m.horse], unit: m.bet, cost: m.bet }]) : []; }
  const myPayout = v => { const m = myResult(v); return m ? Number(m.payout || 0) : 0; };

  function apply(v) {
    if (v.server_now) offset = Date.parse(v.server_now) - Date.now();
    relink(v.table === null ? null : v);
    tellFloor(v.table === null ? null : v);
    if (v.table === null) {
      view = null; anim = null; finale = null; pending = null; tableId = null;
      lobby.hidden = false; table.hidden = true;
      setBal(v.balance);
      stopPolling();
      return;
    }
    if (v.table_id !== tableId) {
      // a different table: its race numbers start over, so forget what we showed
      tableId = v.table_id; finished = 0; anim = null; finale = null; pending = null; picks = [];
      resultEl.hidden = true;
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
        showResult(v.last_result, null);
        finished = v.last_result.race_no;
      }
      if (view && view.race_no !== v.race_no) picks = [];
      view = v;
      if (roundOverDue && v.settled !== false) { roundOverDue = false; casino.roundOver(); }
      // after our finish the race may still be unpaid on the server for a few seconds
      setBal(Number(v.balance) + (!v.settled && v.phase !== 'betting' && v.race_no <= finished ? myPayout(v) : 0));
    }
    if (!rich(view)) btype = 'win';
    $('.chr-raceno').textContent = view.race_no;
    renderAll();
  }

  function startRace(v) {
    const plan = racePlan(v.order, { rng: mulberry32(Number(v.seed)), duration: planSecs(v) });
    const calls = raceCalls(plan, v.horses, mulberry32((Number(v.seed) ^ 0x5bd1e995) >>> 0));
    let startLocal;
    if (v.phase === 'racing' && v.phase_ends_at) startLocal = Date.parse(v.phase_ends_at) - raceSecs(v) * 1000 - offset;
    else startLocal = Date.now() - 1e7;     // already over: jump to the finish
    const mine = myResult(v);
    const horsesMine = new Set((mine && mine.bets ? mine.bets.flatMap(b => b.horses) : mine ? [mine.horse] : []).map(Number));
    anim = { v, plan, calls, startLocal, mine, horsesMine };
    finale = null; leadKey = '';
    resultEl.hidden = true;
    root.dataset.finalOrder = '';
    // show the post-bet number until the finish (an old server already paid)
    setBal(Number(v.balance) - (v.settled === false ? 0 : myPayout(v)));
    const elapsed = (Date.now() - startLocal) / 1000;
    if (elapsed < 3) {
      const first = mine && mine.bets ? mine.bets[0] : mine ? { type: 'win', horses: [mine.horse] } : null;
      casino.say(first
        ? fill(pick(START_BET), { bet: fmt(mine.bet), name: v.horses[first.horses[0] - 1].name })
        : pick(START_NOBET));
      // on a phone the card and the bet slip push the track off screen
      const r = cv.getBoundingClientRect();
      if (visible() && (r.top < 0 || r.bottom > window.innerHeight)) cv.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    }
  }

  function finishRace() {
    const { v, plan, mine } = anim;
    const final = standings(plan, plan.end);
    root.dataset.finalOrder = final.join(',');
    root.dataset.finalRace = v.race_no;
    finished = v.race_no;
    finale = { v, plan, until: Date.now() + HOLD_MS, horsesMine: anim.horsesMine };
    anim = null;
    showResult(v, plan);
    const latest = pending && pending.table_id === v.table_id && pending.race_no === v.race_no ? pending : v;
    setBal(Number(latest.balance) + (latest.settled === false ? myPayout(v) : 0));
    const w = v.horses[v.order[0] - 1];
    if (mine) {
      casino.say(mine.payout > 0 ? pick(END_WIN) : fill(pick(END_LOSE), { winner: w.name }));
      // the shell's broke check reads the server balance: wait until the race is paid
      if (latest.settled === false) roundOverDue = true; else casino.roundOver();
    }
    const p = pending; pending = null;
    if (p) apply(p); else renderAll();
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
    const mineEl = $('.chr-mine'), tixEl = $('.chr-tix');
    tixEl.innerHTML = '';
    if (mine) {
      const tix = mine.bets || [{ type: 'win', horses: [mine.horse], cost: mine.bet, payout: mine.payout }];
      const net = Number(mine.payout) - Number(mine.bet);
      if (mine.payout > 0) {
        mineEl.textContent = net >= 0 ? `You cash ${fmt(mine.payout)}! +${fmt(net)}` : `You cash ${fmt(mine.payout)} back on ${fmt(mine.bet)}.`;
        mineEl.className = 'chr-mine chr-win';
      } else {
        const single = tix.length === 1 && tix[0].horses.length === 1;
        mineEl.textContent = single
          ? `${w.name} won. Your horse finished ${ordinal(order.indexOf(tix[0].horses[0]) + 1)}.`
          : `${w.name} won. Every ticket missed. -${fmt(mine.bet)}`;
        mineEl.className = 'chr-mine chr-lose';
      }
      tixEl.innerHTML = tix.map(t => `${esc(betLabel(t))} <span class="${t.payout > 0 ? 'chr-win' : 'chr-lose'}">${t.payout > 0 ? 'pays ' + fmt(t.payout) : '-' + fmt(t.cost)}</span>`).join('<br>');
    } else {
      mineEl.textContent = `${w.name} won. You sat this one out.`;
      mineEl.className = 'chr-mine';
    }
    const others = (r.bets || []).filter(b => !b.me);
    $('.chr-payouts').innerHTML = others.length
      ? others.map(b => { const net = Number(b.payout) - Number(b.bet); return `${esc(b.name)} <span class="${net >= 0 ? 'chr-win' : 'chr-lose'}">${net >= 0 ? '+' : '-'}${fmt(Math.abs(net))}</span>`; }).join(' · ')
      : '';
    resultEl.hidden = false;
  }

  // ---------------- rendering ----------------
  function racingNow() { return !!anim || (view && view.phase !== 'betting'); }
  function renderAll() { renderTypes(); renderBoard(); renderQuote(); renderSlip(); renderRail(view); renderControls(); }

  function renderTypes() {
    const closed = racingNow();
    el.querySelectorAll('.chr-type').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.type === btype));
      b.disabled = closed || (!rich(view) && b.dataset.type !== 'win');
    });
    helpEl.textContent = betType(btype).help;
  }

  function renderBoard() {
    if (!view) return;
    const v = anim ? anim.v : view;
    const amount = bet.value;
    const mineSet = anim ? anim.horsesMine : new Set(myBets(v).flatMap(b => b.horses));
    const key = [v.table_id, v.race_no, v.phase, btype, picks.join(','), amount, JSON.stringify(v.bets), !!anim, finished].join('|');
    if (key === boardKey) return;
    boardKey = key;
    const closed = racingNow();
    const done = !anim && v.order && v.race_no <= finished;
    const t = betType(btype);
    rowsEl.innerHTML = v.horses.map(h => {
      const backers = (v.phase === 'betting' ? v.bets || [] : []).filter(b => (b.bets || [{ horses: [b.horse] }]).some(x => x.horses.includes(h.n)));
      const who = backers.map(b => b.me ? '<b>You</b>' : esc(b.name)).join(', ');
      const won = done && v.order[0] === h.n;
      const pi = picks.indexOf(h.n);
      const badge = closed || pi < 0 ? '' : t.ordered ? ordinal(pi + 1) : t.max > 1 ? (t.box ? 'BOX' : 'IN') : '';
      let sub = '';
      if (rich(v) && amount > 0 && ['win', 'place', 'show'].includes(btype)) sub = 'pays ' + fmt(ret(amount, v.odds[btype][h.n]));
      else if (!rich(v) && amount > 0) sub = 'pays ' + fmt(ret(amount, 100 + Math.trunc(100 * h.num / h.den)));
      return `<button type="button" class="chr-row${pi >= 0 && !closed ? ' chr-sel' : ''}${won ? ' chr-won' : ''}${mineSet.has(h.n) ? ' chr-mybet' : ''}"
          data-horse="${h.n}" data-testid="race-horse-${h.n}" ${closed ? 'disabled' : ''} aria-pressed="${pi >= 0}">
        <span class="chr-num" style="background:${h.color};color:${ink(h.color)}">${h.n}</span>
        <span class="chr-mid"><span class="chr-name">${esc(h.name)}</span>
          <span class="chr-backers">${who ? 'Backed by ' + who : (closed ? (mineSet.has(h.n) ? '<b>Your horse</b>' : '&nbsp;') : 'No takers yet')}</span></span>
        ${badge ? `<span class="chr-badge">${badge}</span>` : ''}
        <span class="chr-odds"><b>${oddsText(h.num, h.den)}</b><span>${sub}</span></span>
      </button>`;
    }).join('');
  }

  function renderQuote() {
    if (!view) return;
    const t = betType(btype), unit = bet.value;
    if (racingNow()) { quoteEl.innerHTML = anim ? 'Race in progress. Hold your tickets.' : 'Results are in. Next card is coming.'; return; }
    if (!validPick(btype, picks)) {
      const need = t.ordered ? `Tap ${t.min} horses in finish order` : t.min === t.max ? `Tap ${t.min === 1 ? 'a horse' : t.min + ' horses'}` : `Tap ${t.min} to ${t.max} horses`;
      quoteEl.innerHTML = `<b>${t.label}.</b> ${t.help} ${need}.`;
      return;
    }
    const hs = normPicks(btype, picks), n = combos(btype, hs.length), cost = n * unit;
    const odds = rich(view) ? view.odds : null;
    const r = odds ? payoutRange(btype, hs, unit, odds) : { min: ret(unit, 100 + Math.trunc(100 * view.horses[hs[0] - 1].num / view.horses[hs[0] - 1].den)) };
    if (!odds) r.max = r.min;
    const pays = r.min === r.max ? fmt(r.min) : `${fmt(r.min)} to ${fmt(r.max)}`;
    const per = !odds || n > 1 ? '' : ` (${(priceFor(odds, btype, hs) / 100).toFixed(2)}x)`;
    quoteEl.innerHTML = `<b>${esc(betLabel({ type: btype, horses: hs }))}</b>: ${n > 1 ? `${n} combos x ${fmt(unit)} = ` : ''}costs <b>${fmt(cost)}</b>. Pays <b>${pays}</b>${per} if it hits.`
      + (cost > casino.balance() ? ' <span class="chr-lose">More than you have.</span>' : '');
  }

  function renderSlip() {
    if (!view) return;
    const bets = myBets(view);
    const odds = rich(view) ? view.odds : null;
    const can = !racingNow() && !busy;
    slipEl.innerHTML = bets.map((b, i) => {
      const r = odds ? payoutRange(b.type, b.horses, b.unit, odds) : null;
      const pays = r ? (r.min === r.max ? fmt(r.min) : `${fmt(r.min)} to ${fmt(r.max)}`) : '';
      return `<div class="chr-tick" data-testid="race-ticket-${i}"><span>${esc(betLabel(b))} <small>${b.combos > 1 ? `${b.combos} x ${fmt(b.unit)} = ` : ''}${fmt(b.cost)}${pays ? ', pays ' + pays : ''}</small></span>
        ${odds ? `<button type="button" class="chr-x" data-cancel="${i}" data-testid="race-cancel-${i}" aria-label="Take back this bet" ${can ? '' : 'disabled'}>✕</button>` : ''}</div>`;
    }).join('');
  }

  // Everybody at the rail: name, stack, the chips they have down, ready or still
  // picking, and after the race what each of them won or lost.
  function renderRail(v) {
    if (!v) return;
    if (v.solo) { railEl.innerHTML = ''; return; }
    const betting = v.phase === 'betting';
    const betOn = new Map((v.bets || []).map(b => [b.seat, b]));
    const over = !betting && v.settled && finished >= v.race_no;   // only once the race has been run on screen
    railEl.innerHTML = '<b>At the rail</b><div class="chr-seats">' + (v.seats || []).map(s => {
      const b = betOn.get(s.seat);
      const amt = b ? Number(b.bet || 0) : 0;
      const n = b ? (b.bets ? b.bets.length : 1) : 0;
      let st, cls = '';
      if (betting) {
        if (!b) st = 'Picking...';
        else { st = `${n} bet${n === 1 ? '' : 's'}${b.ready ? ', ready' : ''}`; cls = b.ready ? 'ok' : ''; }
      } else if (!b) st = 'Watching';
      else if (over) {
        const net = Number(b.payout || 0) - amt;
        st = net > 0 ? `Won ${fmt(net)}` : net < 0 ? `Lost ${fmt(-net)}` : 'Even';
        cls = net > 0 ? 'up' : net < 0 ? 'down' : '';
      } else st = 'Riding';
      const f = liveAnim(fx, `${v.table_id}:${v.race_no}:${s.seat}:${amt}`, 'lv-drop', 450);
      // a new bet pops up over the seat ("Bet 500"), and the result floats off it
      let pop = '';
      if (betting && amt && !s.me) {
        const p = liveAnim(fx, `${v.table_id}:${v.race_no}:say${s.seat}:${amt}`, 'lv-say', 1800);
        if (p.cls) pop = `<span class="${p.cls} lv-up" style="${p.style}" data-testid="race-seat-act">Bet ${fmt(amt)}</span>`;
      }
      const net = over && b ? Number(b.payout || 0) - amt : 0;
      return `<div class="chr-seat${b && b.ready && betting ? ' is-ready' : ''}" data-testid="race-seat" data-name="${esc(s.name)}" data-bet="${amt}">`
        + face(s.name, { cls: 'chr-av' })
        + (amt ? chips(amt, { cls: f.cls, style: f.style }) : '')
        + `<div class="chr-sw2"><b>${s.me ? 'You' : esc(s.name)}</b><span class="chr-stk">${s.stack != null ? `<span data-roll="r${s.seat}:${esc(s.name)}" data-v="${s.stack}">${fmt(s.stack)}</span>` : ''}${amt ? ` &middot; ${fmt(amt)} down` : ''}</span>`
        + `<div class="chr-sst ${cls}" data-testid="race-seat-status">${st}</div></div>${pop}`
        + (net ? delta(fx, `${v.table_id}:${v.race_no}:delta${s.seat}`, net, { testid: 'race-seat-delta' }) : '') + '</div>';
    }).join('') + '</div>';
    rollNums(railEl, nums);
    if (fx.size > 200) fx.clear();
  }

  function renderControls() {
    if (!view) return;
    const v = view;
    const closed = racingNow();
    const mine = myBets(v);
    const me = v.phase === 'betting' ? myResult(v) : null;
    const ready = !!(me && me.ready);
    const valid = validPick(btype, picks);
    addBtn.disabled = busy || closed || !valid || !rich(v);
    addBtn.hidden = !rich(v);
    goBtn.disabled = busy || closed || (!valid && (!mine.length || ready || !rich(v)));
    goBtn.textContent = v.solo ? 'Post time' : ready && !valid ? 'Ready' : (valid && !rich(v) && mine.length ? 'Change bet' : 'I\'m ready');
    bet.disable(busy || closed);
    leaveBtn.disabled = busy || (v.riding || 0) > 0;
    slipEl.querySelectorAll('.chr-x').forEach(x => { x.disabled = busy || closed; });
    const total = mine.reduce((a, b) => a + Number(b.cost || 0), 0);
    noteEl.textContent = closed ? 'Betting is closed for this one.'
      : mine.length ? `${mine.length} bet${mine.length === 1 ? '' : 's'} in, ${fmt(total)} riding. ${v.solo ? 'Add more or hit Post time.' : ready ? 'You\'re ready. Waiting on the others (or the clock).' : 'Add more or say you\'re ready.'}`
      : v.solo ? 'Add as many bets as you like, then hit Post time.'
      : 'Post time when everyone is ready, or 30 seconds after the first bet.';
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
      } else txt = v.solo ? 'Place your bets, then post time' : 'Waiting for the first bet';
    } else if (v.phase === 'done' && v.phase_ends_at) {
      const s = Math.max(0, Math.ceil((Date.parse(v.phase_ends_at) - offset - Date.now()) / 1000));
      txt = `Official. Next card in ${s}s`;
    } else txt = 'Official. Next card coming';
    if (statusEl.textContent !== txt) statusEl.textContent = txt;
    statusEl.classList.toggle('chr-live', live);
  }

  function renderLeader(v, plan, t, mineSet, official) {
    const st = official ? plan.order : standings(plan, t);
    const key = st.join(',') + (official ? 'o' : '') + [...mineSet].join(',');
    if (key === leadKey) return;
    leadKey = key;
    leadEl.innerHTML = st.map((n, r) => {
      const h = v.horses[n - 1];
      return `<div class="chr-lp${mineSet.has(n) ? ' chr-me' : ''}"><em>${ordinal(r + 1)}</em>${sw(h)}<span class="n">${mineSet.has(n) ? 'YOU: ' : ''}${esc(h.name)}</span></div>`;
    }).join('');
  }

  // ---------------- canvas: Picky Downs, drawn by hand ----------------
  let W = 0, H = 0, dpr = 1;
  // a roomier track on wide screens; phones keep 30 px lanes
  let SKY = 56, LANE_H = 30, LANES_H = LANE_H * 6, APRON = 26, K = 1;
  const cam = { scale: 6, d: 0 };
  let dirt = null, stands = null;
  function makePatterns() {
    const d = document.createElement('canvas'); d.width = 128; d.height = 64;
    const g = d.getContext('2d');
    g.fillStyle = '#9a6b42'; g.fillRect(0, 0, 128, 64);
    const r = mulberry32(77);
    for (let i = 0; i < 520; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(70,42,20,0.35)' : 'rgba(205,160,110,0.30)';
      g.fillRect(Math.floor(r() * 128), Math.floor(r() * 64), 1 + Math.floor(r() * 2), 1);
    }
    for (let i = 0; i < 18; i++) {   // hoof scuffs
      g.strokeStyle = 'rgba(60,35,15,0.18)'; g.beginPath();
      const x = r() * 128, y = r() * 64; g.moveTo(x, y); g.lineTo(x + 6 + r() * 8, y + (r() - 0.5) * 2); g.stroke();
    }
    dirt = ctx.createPattern(d, 'repeat');
    const s = document.createElement('canvas'); s.width = 240; s.height = 26;
    const k = s.getContext('2d');
    for (let x = 0; x < 240; x += 60) {
      k.fillStyle = '#3b4252'; k.fillRect(x + 2, 8, 56, 18);
      k.fillStyle = '#e5e7eb'; k.beginPath(); k.moveTo(x, 9); k.lineTo(x + 30, 2); k.lineTo(x + 60, 9); k.fill();
      for (let c = 0; c < 26; c++) {
        k.fillStyle = ['#ef4444', '#f59e0b', '#fde68a', '#60a5fa', '#e5e7eb', '#a78bfa'][(c * 7 + x) % 6];
        k.fillRect(x + 5 + (c % 13) * 4, 13 + Math.floor(c / 13) * 5, 2, 3);
      }
    }
    stands = ctx.createPattern(s, 'repeat-x');
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = cv.clientWidth || 360;
    K = W >= 560 ? 1.35 : W <= 480 ? 0.75 : 1; // a phone keeps the track short so the bet bar fits
    SKY = Math.round(56 * K); LANE_H = Math.round(30 * K); LANES_H = LANE_H * 6; APRON = Math.round(26 * K);
    H = SKY + LANES_H + APRON;
    cv.style.height = H + 'px';
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  }
  const groundY = i => SKY + LANE_H * i + LANE_H - 3;
  const laneScale = i => (0.8 + 0.045 * i) * K;

  // One horse, facing right, hooves at (0,0). phase = stride angle.
  function horse(x, y, sc, ph, moving, coat, silk, n) {
    ctx.save(); ctx.translate(x, y); ctx.scale(sc, sc);
    const bob = moving ? Math.sin(ph * 2) * 1.3 : 0;
    const leg = (hx, off, fore, near) => {
      const th = ph + off * Math.PI * 2;
      const a1 = moving ? 0.62 * Math.sin(th) : (fore ? -0.04 : 0.05);
      const a2 = a1 + (moving ? (fore ? -1 : 1) * 0.9 * Math.max(0, Math.sin(th + 1.3)) : 0);
      const kx = hx + Math.sin(a1) * 7.5, ky = -15 + bob + Math.cos(a1) * 7.5;
      ctx.strokeStyle = near ? coat : shade(coat);
      ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hx, -15 + bob); ctx.lineTo(kx, ky); ctx.lineTo(kx + Math.sin(a2) * 8, ky + Math.cos(a2) * 8); ctx.stroke();
    };
    leg(-9, 0, false, false); leg(8, 0.55, true, false);
    // tail
    ctx.strokeStyle = '#1b120b'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(-13, -19 + bob);
    ctx.quadraticCurveTo(-20, -18 + bob + (moving ? Math.sin(ph) * 2 : 0), -22, -10 + (moving ? Math.sin(ph + 1) * 2 : 3)); ctx.stroke();
    // body, neck, head
    ctx.fillStyle = coat;
    ctx.beginPath(); ctx.ellipse(0, -17 + bob, 13.5, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(7, -21 + bob); ctx.lineTo(15, -30 + bob); ctx.lineTo(19.5, -28.5 + bob); ctx.lineTo(12.5, -14 + bob); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(20.5, -27 + bob, 5.6, 2.8, 0.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(15.5, -30.5 + bob); ctx.lineTo(16.5, -34 + bob); ctx.lineTo(18, -30 + bob); ctx.fill();
    ctx.strokeStyle = '#1b120b'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(8, -22 + bob); ctx.lineTo(15.5, -31 + bob); ctx.stroke();
    leg(-7, 0.3, false, true); leg(10, 0.82, true, true);
    // saddle cloth with the post position number
    ctx.fillStyle = CLOTH[n - 1]; ctx.fillRect(-7, -24 + bob, 10, 8);
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 0.8; ctx.strokeRect(-7, -24 + bob, 10, 8);
    ctx.fillStyle = ink(CLOTH[n - 1]); ctx.font = "700 7px 'Oswald',sans-serif"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), -2, -19.6 + bob);
    // jockey: boot, silks, arm, helmet
    ctx.strokeStyle = '#222'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-1, -25 + bob); ctx.lineTo(3, -22 + bob); ctx.lineTo(1, -19 + bob); ctx.stroke();
    ctx.fillStyle = silk; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-4, -25 + bob); ctx.lineTo(1, -35 + bob); ctx.lineTo(6, -33 + bob); ctx.lineTo(3, -24 + bob); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = silk; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(4, -32 + bob); ctx.lineTo(12, -26 + bob + (moving ? Math.sin(ph * 2) : 0)); ctx.stroke();
    ctx.fillStyle = silk; ctx.beginPath(); ctx.arc(6, -36 + bob, 3.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#111'; ctx.fillRect(7, -37 + bob, 3, 1.4);
    ctx.restore();
  }
  function shade(hex) {
    const n = parseInt(hex.slice(1), 16);
    const f = c => Math.round(c * 0.7);
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  // Mini map: the race is 3/4 of a stadium oval, finish on the front stretch.
  function oval(fr, mine, horses, finishedAll) {
    const mw = Math.min(104, W * 0.28), mh = 40, ox = W - mw - 6, oy = 6;
    const r = mh / 2 - 4, Ls = mw - 2 * r - 8, cx = ox + mw / 2, cy = oy + mh / 2;
    const P = 2 * Ls + 2 * Math.PI * r;
    const at = q => {
      let s = ((q % 1) + 1) % 1 * P;
      if (s < Ls) return [cx - Ls / 2 + s, cy + r];
      s -= Ls;
      if (s < Math.PI * r) { const a = s / r; return [cx + Ls / 2 + Math.sin(a) * r, cy + Math.cos(a) * r]; }
      s -= Math.PI * r;
      if (s < Ls) return [cx + Ls / 2 - s, cy - r];
      s -= Ls; const a = s / r; return [cx - Ls / 2 - Math.sin(a) * r, cy - Math.cos(a) * r];
    };
    const qFinish = (Ls * 0.8) / P, qStart = qFinish - 0.75;
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(ox - 3, oy - 3, mw + 6, mh + 6);
    ctx.strokeStyle = '#a5754a'; ctx.lineWidth = 6; ctx.beginPath();
    for (let k = 0; k <= 60; k++) { const [x, y] = at(k / 60); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath(); ctx.stroke();
    const [fx, fy] = at(qFinish); ctx.fillStyle = '#fff'; ctx.fillRect(fx - 1, fy - 5, 2, 10);
    for (let i = 5; i >= 0; i--) {
      const [x, y] = at(qStart + 0.75 * Math.min(fr[i], finishedAll ? 1.02 : 1.06));
      ctx.fillStyle = horses[i].color; ctx.strokeStyle = mine.has(i + 1) ? '#F0C75E' : '#000'; ctx.lineWidth = mine.has(i + 1) ? 2 : 1;
      ctx.beginPath(); ctx.arc(x, y + (i - 2.5) * 0.6, mine.has(i + 1) ? 3.4 : 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  function draw(horses, plan, t, running, mine, overlay, flash) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const d = [], fr = [];
    let lead = 0, tail = 1e9;
    for (let i = 0; i < 6; i++) { fr[i] = pos(plan, i, t); d[i] = fr[i] * TRACK_M; lead = Math.max(lead, d[i]); tail = Math.min(tail, d[i]); }
    const spread = Math.max(lead - tail, 12);
    const target = Math.max(3, Math.min(8, (W * 0.58) / spread));
    cam.scale += running ? (target - cam.scale) * 0.05 : (target - cam.scale);
    cam.d = lead;
    const scale = cam.scale, anchor = W * (0.3 + 0.5 * Math.min(1, Math.max(0, t) / 4));
    const X = m => anchor + (m - cam.d) * scale;
    const scroll = cam.d * scale;

    // sky, stands (parallax), infield
    const sky = ctx.createLinearGradient(0, 0, 0, 30);
    sky.addColorStop(0, '#0f2a4a'); sky.addColorStop(1, '#2e5d8a');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, 30);
    ctx.save(); ctx.translate(-(scroll * 0.15) % 240, 4); ctx.fillStyle = stands; ctx.fillRect(0, 0, W + 240, 26); ctx.restore();
    ctx.fillStyle = '#2f7a3d'; ctx.fillRect(0, 30, W, SKY - 30);
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    for (let s = -1; s < W / 30 + 2; s++) ctx.fillRect(s * 30 - ((scroll * 0.5) % 60), 30, 15, SKY - 30);
    // dirt
    ctx.save(); ctx.translate(-(scroll % 128), 0); ctx.fillStyle = dirt; ctx.fillRect(0, SKY, W + 128, LANES_H); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(0, SKY, W, 6);   // rail shadow
    if (mine.size) {
      ctx.fillStyle = 'rgba(240,199,94,0.10)';
      for (const n of mine) ctx.fillRect(0, SKY + LANE_H * (n - 1), W, LANE_H);
    }
    // apron
    ctx.fillStyle = '#245f30'; ctx.fillRect(0, SKY + LANES_H, W, APRON);
    // inner rail with posts every 4 m
    ctx.fillStyle = '#f5f5f5'; ctx.fillRect(0, SKY - 6, W, 3);
    for (let m = Math.floor((cam.d - anchor / scale) / 4) * 4; X(m) < W + 4; m += 4) ctx.fillRect(X(m), SKY - 6, 1.5, 7);
    // distance poles (meters to go) and the finish
    ctx.font = "600 10px 'Oswald',sans-serif"; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (let m = 200; m < TRACK_M; m += 200) {
      const px = X(m); if (px < -30 || px > W + 30) continue;
      for (let k = 0; k < 6; k++) { ctx.fillStyle = k % 2 ? '#fff' : '#d32f2f'; ctx.fillRect(px - 1.5, SKY - 26 + k * 4, 3, 4); }
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(px + 3, SKY - 27, 34, 12);
      ctx.fillStyle = '#fff'; ctx.fillText(`${TRACK_M - m}m`, px + 5, SKY - 21);
    }
    // starting gate (doors swing open at the break)
    const gx = X(0);
    if (gx > -60 && gx < W + 30) {
      for (let i = 0; i < 6; i++) {
        const y0 = SKY + LANE_H * i;
        ctx.fillStyle = 'rgba(30,90,50,.9)'; ctx.fillRect(gx - 34 * K, y0 + 1, 34 * K, 3);
        ctx.fillStyle = '#1e5a32'; ctx.fillRect(gx - 36 * K, y0, 3, LANE_H); ctx.fillRect(gx, y0, 3, LANE_H);
        ctx.fillStyle = '#e5e7eb';
        if (t <= 0) ctx.fillRect(gx + 1, y0 + 4, 2, LANE_H - 6);
        else { ctx.save(); ctx.translate(gx + 2, y0 + 4); ctx.rotate(-1.1); ctx.fillRect(0, 0, 2, LANE_H - 8); ctx.restore(); }
      }
      ctx.fillStyle = '#1e5a32'; ctx.fillRect(gx - 38 * K, SKY - 10, 38 * K + 6, 8);
      ctx.fillStyle = '#F0C75E'; ctx.fillText('GATE', gx - 32 * K, SKY - 6);
    }
    const fx = X(TRACK_M);
    if (fx > -20 && fx < W + 40) {
      for (let k = 0; k < LANES_H / 6; k++) {
        ctx.fillStyle = k % 2 ? '#000' : '#fff'; ctx.fillRect(fx - 3, SKY + k * 6, 3, 6);
        ctx.fillStyle = k % 2 ? '#fff' : '#000'; ctx.fillRect(fx, SKY + k * 6, 3, 6);
      }
      ctx.fillStyle = '#f5f5f5'; ctx.fillRect(fx - 1, 8, 3, SKY - 10);
      ctx.fillStyle = '#d32f2f'; ctx.beginPath(); ctx.arc(fx + 0.5, 12, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F0C75E'; ctx.fillText('FINISH', Math.min(fx + 9, W - 44), 14);
    }
    // horses, back lane first
    ctx.textAlign = 'center';
    for (let i = 0; i < 6; i++) {
      const h = horses[i], sc = laneScale(i), hx = X(d[i]) - 24 * sc, gy = groundY(i);
      if (hx < -40 || hx > W + 40) continue;
      const moving = running && t > 0 && t < plan.T[i] + 2.5;
      const ph = d[i] * 0.95 + i * 1.3;
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(hx, gy, 14 * sc, 2.6, 0, 0, Math.PI * 2); ctx.fill();
      if (moving) {
        for (let j = 0; j < 4; j++) {
          const q = ((t * 2.4 + j / 4 + i * 0.17) % 1);
          ctx.fillStyle = `rgba(214,180,130,${(0.4 * (1 - q)).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(hx - 16 * sc - q * 26, gy - 2 - q * 6, 1.5 + q * 4, 0, 6.283); ctx.fill();
        }
      }
      if (mine.has(i + 1)) {
        ctx.save(); ctx.shadowColor = '#F0C75E'; ctx.shadowBlur = 10;
        ctx.strokeStyle = '#F0C75E'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.ellipse(hx, gy, 17 * sc, 4, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      horse(hx, gy, sc, ph, moving, COATS[i], h.color, i + 1);
    }
    // outer rail in front
    ctx.fillStyle = '#f5f5f5'; ctx.fillRect(0, SKY + LANES_H + 4, W, 3);
    ctx.fillStyle = '#d1d5db';
    for (let m = Math.floor((cam.d - anchor / scale) / 4) * 4; X(m) < W + 4; m += 4) ctx.fillRect(X(m), SKY + LANES_H + 4, 1.5, 9);
    // YOUR HORSE tags above everything
    for (const n of mine) {
      const i = n - 1, hx = X(d[i]) - 22 * laneScale(i), top = groundY(i) - 44 * laneScale(i);
      if (hx < -40 || hx > W + 40) continue;
      ctx.fillStyle = '#F0C75E'; ctx.strokeStyle = '#111'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(hx - 15, top - 9, 30, 12, 3) : ctx.rect(hx - 15, top - 9, 30, 12); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hx - 3, top + 3); ctx.lineTo(hx + 3, top + 3); ctx.lineTo(hx, top + 7); ctx.fill();
      ctx.fillStyle = '#111'; ctx.font = "700 9px 'Oswald',sans-serif"; ctx.fillText('YOU', hx, top - 2.5);
    }
    ctx.textAlign = 'left';
    oval(fr, mine, horses, t >= Math.max(...plan.T));
    if (flash) {
      ctx.fillStyle = 'rgba(112,72,30,.28)'; ctx.fillRect(0, 0, W, H);
      if (flash.a > 0) { ctx.fillStyle = `rgba(255,255,255,${flash.a.toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(TRACK_M), SKY); ctx.lineTo(X(TRACK_M), SKY + LANES_H); ctx.stroke();
    }
    if (overlay) {
      const ow = Math.min(230, W * 0.56), ocx = W - ow / 2 - 8, ocy = SKY + LANES_H - 34;
      ctx.fillStyle = 'rgba(0,0,0,0.62)'; ctx.fillRect(ocx - ow / 2, ocy - 24, ow, 48);
      ctx.fillStyle = '#F0C75E'; ctx.textAlign = 'center'; ctx.font = "600 17px 'Oswald',sans-serif";
      ctx.fillText(overlay[0], ocx, ocy - 8);
      ctx.fillStyle = '#fff'; ctx.font = `500 ${W < 420 ? 11 : 13}px 'Oswald',sans-serif`;
      ctx.fillText(overlay[1], ocx, ocy + 12); ctx.textAlign = 'left';
    }
  }

  function banner(text) {
    const bw = W - Math.min(104, W * 0.28) - 22;
    ctx.fillStyle = 'rgba(0,0,0,0.78)'; ctx.fillRect(6, SKY - 22, bw, 16);
    ctx.fillStyle = '#F0C75E'; ctx.textAlign = 'center'; ctx.font = "600 12px 'Oswald',sans-serif"; ctx.textBaseline = 'middle';
    ctx.fillText(text, 6 + bw / 2, SKY - 14); ctx.textAlign = 'left';
  }

  let lastText = 0;
  function frame() {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    if (!el.isConnected) { stop(); return; }
    if (!visible()) return;
    if (cv.clientWidth && Math.abs(cv.clientWidth - W) > 1) resize();
    const now = Date.now();
    if (anim) {
      const { v, plan, calls, horsesMine } = anim;
      const tw = Math.max(0, ((now - anim.startLocal) / 1000) * SPEED);
      const t = raceTime(plan, Math.min(tw, plan.total));
      const w = plan.order[0], t0 = plan.T[w - 1];
      const inPhoto = plan.hold && tw >= t0 && tw < t0 + plan.hold;
      draw(v.horses, plan, t, true, horsesMine, null, inPhoto ? { a: Math.max(0, 0.7 - (tw - t0) * 2.5) } : null);
      if (inPhoto) banner('PHOTO FINISH... checking the camera');
      else if (t > t0 + 0.1) banner(`#${w} ${v.horses[w - 1].name} wins!`);
      else if (t < 1.2) banner("AND THEY'RE OFF!");
      if (now - lastText > 200) {
        lastText = now;
        renderLeader(v, plan, t, horsesMine, false);
        const html = calls.filter(c => c.t <= tw).slice(-2).map(c => `<div>${esc(c.text)}</div>`).join('');
        if (commEl.innerHTML !== html) commEl.innerHTML = html;
      }
      if (tw >= plan.total) finishRace();
    } else if (finale && (now < finale.until || !view || view.race_no === finale.v.race_no)) {
      const { v, plan } = finale;
      draw(v.horses, plan, plan.end, false, finale.horsesMine);
      banner(`Winner: #${plan.order[0]} ${v.horses[plan.order[0] - 1].name}`);
      renderLeader(v, plan, plan.end, finale.horsesMine, true);
    } else if (view) {
      finale = null;
      const mineSet = new Set([...myBets(view).flatMap(b => b.horses), ...picks]);
      draw(view.horses, { T: [1, 1, 1, 1, 1, 1], shape: Array.from({ length: 6 }, () => [0]), order: [1, 2, 3, 4, 5, 6] }, 0, false, mineSet,
        ['IN THE GATE', view.phase === 'betting' ? (myBets(view).length ? 'Your tickets are in. Waiting on post time.' : 'Pick a bet type and your horses') : 'Results are in']);
      if (now - lastText > 300) {
        lastText = now;
        const fav = view.horses.reduce((b, h) => (h.num / h.den < b.num / b.den ? h : b));
        const k = 'gate' + view.race_no + [...mineSet].join(',');
        if (leadKey !== k) {
          leadKey = k;
          leadEl.innerHTML = view.horses.map(h => `<div class="chr-lp${mineSet.has(h.n) ? ' chr-me' : ''}"><em>${oddsText(h.num, h.den)}</em>${sw(h)}<span class="n">${esc(h.name)}</span></div>`).join('');
        }
        const html = `<div>Morning line favorite: #${fav.n} ${esc(fav.name)} (${oddsText(fav.num, fav.den)}).</div><div>Welcome to Picky Downs, where the horses are faster than your picks.</div>`;
        if (commEl.innerHTML !== html) commEl.innerHTML = html;
      }
    }
    renderStatus();
  }

  function startPolling() { if (!pollTimer && !dead) pollTimer = setInterval(poll, POLL_MS); }
  function stopPolling() { clearInterval(pollTimer); pollTimer = 0; }
  function stop() {
    dead = true; stopPolling(); cancelAnimationFrame(raf);
    document.removeEventListener('casino:seated', onSeated);
    if (link) { link.close(); link = null; linkId = null; }
    window.removeEventListener('resize', resize);
  }

  makePatterns();
  resize();
  window.addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);
  refresh();
}
