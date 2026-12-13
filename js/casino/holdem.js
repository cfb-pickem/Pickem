// js/casino/holdem.js: No-Limit Texas Hold'em at Picky's Losers Casino.
//
// Solo against 1 to 5 Picky bots (casino_holdem_solo: a private table, bots
// decided in SQL with house money) or real league members at shared tables
// of 2 to 6 (casino_sit('holdem')). The
// server deals, times turns, builds side pots and decides every showdown
// (casino_holdem_* RPCs); this page polls casino_holdem_state about every 1.2 s
// while seated and draws what comes back. Other players' hole cards never reach
// the browser until they show them down. At shared tables a Realtime poke after
// each of my moves makes the other phones fetch at once (live.js); each move
// pops up over the seat that made it, bets sit as chip stacks in front of the
// seats and the pot slides to the winner.

import { describeFull, quickSizes, clampRaise, rankText, suitText, isRed, rank7, category, TURN_SECONDS } from './holdemLogic.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { tableLink, chips, anim, injectLiveCss, hueOf, rollNums } from './live.js';
import { quip } from './standing.js';
import { PACE } from './pace.js';

const POLL_MS = 1200;
const BETTING = ['preflop', 'flop', 'turn', 'river'];

// Seat spots around the oval, by position relative to me (0 = me, bottom center).
const SPOTS = [[50, 87], [13, 70], [13, 28], [50, 11], [87, 28], [87, 70]];
// Phones (the felt is nearly square): side seats pushed above and below the board
// so their plates never cover the cards.
const SPOTS_NARROW = [[50, 87], [12, 76], [12, 20], [50, 11], [88, 20], [88, 76]];
// Where each narrow spot's bet chip sits: clear of the plates, the board and the
// pot/status lines under it.
const CHIPS_NARROW = [[64, 77], [34, 62], [34, 30], [50, 27], [66, 30], [66, 62]];

const CSS = `
.che{--felt:#0f6b3f;--felt-2:#0a4f2e;--rail:#5a3a1a;color:var(--cfp-ivory,#f5f0e0);max-width:760px;margin:0 auto;overflow-x:clip;
  font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;-webkit-tap-highlight-color:transparent}
.che *{box-sizing:border-box}
.che-top{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem .75rem;padding:.2rem .25rem .45rem;
  font:500 .78rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cfp-gray,#9ca3af)}
.che-top b{color:var(--cfp-gold-2,#F0C75E);font-weight:600}
.che-wrap{position:relative;width:100%;aspect-ratio:1/1.05;margin:0 auto}
@media (min-width:640px){.che-wrap{aspect-ratio:2/1;max-width:700px}}
.che-oval{position:absolute;inset:7% 4% 9%;border-radius:50%;
  background:radial-gradient(ellipse at 50% 40%,#16834d 0%,var(--felt) 45%,var(--felt-2) 100%);
  border:10px solid var(--rail);box-shadow:inset 0 0 0 2px rgba(218,165,32,.35),inset 0 8px 30px rgba(0,0,0,.45),0 6px 18px rgba(0,0,0,.55)}
.che-logo{position:absolute;left:50%;top:31%;transform:translate(-50%,-50%);font:600 .7rem 'Oswald',sans-serif;
  letter-spacing:.3em;text-transform:uppercase;color:rgba(245,240,224,.18);white-space:nowrap;pointer-events:none}
.che-center{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:78%;text-align:center}
.che-board{display:flex;justify-content:center;gap:4px}
.che-slot{width:clamp(36px,11.5vw,58px);aspect-ratio:5/7;border-radius:6px;border:2px dashed rgba(255,255,255,.16)}
.che-card{position:relative;width:clamp(36px,11.5vw,58px);aspect-ratio:5/7;border-radius:6px;background:#fdfcf8;color:#111;
  box-shadow:0 2px 6px rgba(0,0,0,.5);flex:none;font-family:'Oswald',system-ui,sans-serif;overflow:hidden}
.che-card.red{color:#c8102e}
.che-card .r{position:absolute;top:2px;left:4px;font-weight:700;font-size:clamp(.9rem,4.2vw,1.35rem);line-height:1}
.che-card .s{position:absolute;bottom:1px;right:4px;font-size:clamp(1.05rem,5vw,1.7rem);line-height:1}
.che-card.back{background:repeating-linear-gradient(45deg,#7a1020 0 4px,#a3172c 4px 8px);border:2px solid #fdfcf8}
.che-card.anim{animation:che-in .4s cubic-bezier(.25,.75,.35,1) both}
@keyframes che-in{0%{transform:translate(0,-60px) rotate(-14deg) scale(.8);opacity:0}15%{opacity:1}70%{transform:translateY(3px) rotate(2deg) scale(1.04)}100%{transform:none;opacity:1}}
.che-pot{margin-top:.35rem;font:600 .95rem 'Oswald',sans-serif;letter-spacing:.04em}
.che-pot b{color:var(--cfp-gold-2,#F0C75E);font-size:1.1rem}
.che-side{font-size:.72rem;color:#d1fae5;opacity:.85}
.che-status{margin-top:.15rem;font-size:.78rem;min-height:1.1em;color:#e7f5ec}
.che-seat{position:absolute;z-index:2;transform:translate(-50%,-50%);width:min(27%,118px);text-align:center;transition:opacity .2s}
.che-seat.folded,.che-seat.out{opacity:.45}
.che-av{position:relative;width:46px;height:46px;margin:0 auto;border-radius:50%;background:#1f2937;border:2px solid rgba(255,255,255,.45);
  display:flex;align-items:center;justify-content:center;font:600 .95rem 'Oswald',sans-serif;color:#f5f0e0}
.che-seat.me .che-av{border-color:var(--cfp-gold,#DAA520)}
.che-seat.win .che-av{border-color:#4ade80;box-shadow:0 0 14px rgba(74,222,128,.75)}
.che-ring{position:absolute;inset:-6px;width:54px;height:54px;transform:rotate(-90deg);pointer-events:none}
.che-ring circle{fill:none;stroke:var(--cfp-gold-2,#F0C75E);stroke-width:4;stroke-linecap:round;transition:stroke-dashoffset .2s linear}
.che-ring.low circle{stroke:#ef4444}
.che-dealer{position:absolute;right:-8px;bottom:-4px;width:20px;height:20px;border-radius:50%;background:#fff;color:#111;
  font:700 .7rem/20px 'Oswald',sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.6)}
.che-minis{position:absolute;left:78%;top:-8px;display:flex}
.che-minis .che-card{width:20px;margin-left:-6px;border-radius:3px;border-width:1px;box-shadow:0 1px 3px rgba(0,0,0,.6)}
.che-minis.up{left:60%}.che-minis.up .che-card{width:22px;margin-left:-3px}
.che-minis.up .che-card .r{font-size:.72rem;left:2px;top:1px}.che-minis.up .che-card .s{font-size:.8rem;right:2px}
.che-plate{margin-top:3px;background:rgba(0,0,0,.72);border:1px solid rgba(218,165,32,.3);border-radius:8px;padding:2px 4px}
.che-nm{font-size:.72rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.che-stk{font:600 .82rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E);font-variant-numeric:tabular-nums}
.che-act{font-size:.68rem;min-height:1em;color:#e5e7eb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.che-seat.win .che-act{color:#4ade80;font-weight:700}
.che-open{position:absolute;transform:translate(-50%,-50%);width:46px;height:46px;border-radius:50%;
  border:2px dashed rgba(255,255,255,.18);color:rgba(255,255,255,.3);font:500 .62rem/42px 'Oswald',sans-serif;text-align:center;letter-spacing:.08em}
.che-chip{position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;gap:3px;
  font:600 .78rem 'Oswald',sans-serif;color:#fff;text-shadow:0 1px 2px #000;white-space:nowrap}
.che-chip>i{display:inline-block;width:14px;height:14px;border-radius:50%;background:#b91c1c;border:2px dashed #fff}
.che-result.dim{opacity:.55;font-size:.85rem}
.che-seat.turn .che-av{border-color:var(--cfp-gold-2,#F0C75E);box-shadow:0 0 14px rgba(240,199,94,.7)}
.che-seat.turn .che-plate{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(40,32,8,.9)}
.che-seat .lv-say{top:-10px}
.che-chip .lv-chips{width:20px}.che-chip .lv-chips i{width:20px;height:9px}
.che-won{position:absolute;z-index:3;transform:translate(-50%,-50%);animation:che-won .9s cubic-bezier(.25,.8,.3,1) both}
@keyframes che-won{from{left:50%;top:46%;opacity:.4}}
@media (prefers-reduced-motion:reduce){.che-won,.che-card.anim{animation-duration:.01s}}
.che-result{min-height:1.5em;text-align:center;font:600 1rem 'Oswald',sans-serif;letter-spacing:.03em;color:var(--cfp-gold-2,#F0C75E);margin:.2rem 0}
.che-me{display:flex;align-items:center;gap:.75rem;justify-content:center;min-height:96px;margin:.1rem 0 .35rem}
.che-me .che-hole{display:flex;gap:6px}
.che-me .che-card{width:62px}
.che-me .che-card .r{font-size:1.55rem;top:3px;left:6px}.che-me .che-card .s{font-size:2rem;right:6px}
.che-me .che-card.out{opacity:.4}
.che-meinfo{font-size:.85rem;line-height:1.35;min-width:7.5rem}
.che-meinfo b{display:block;font:600 1.1rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E)}
.che-bar{display:flex;flex-direction:column;gap:.45rem;padding:.55rem;border-radius:.9rem;background:rgba(10,11,13,.85);
  border:1px solid rgba(218,165,32,.25);min-height:72px}
.che-row{display:flex;gap:.45rem}
.che-row>*{flex:1;min-width:0}
.che-btn{min-height:52px;border:0;border-radius:.7rem;font:600 1.02rem 'Oswald',sans-serif;letter-spacing:.04em;color:#fff;
  background:#374151;box-shadow:0 3px 0 rgba(0,0,0,.45);cursor:pointer;padding:0 .4rem;touch-action:manipulation}
.che-btn:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 rgba(0,0,0,.45)}
.che-btn:disabled{opacity:.4;cursor:not-allowed}
.che-fold{background:#b91c1c}.che-call{background:#15803d}.che-raise{background:#1d4ed8}
.che-gold{background:var(--cfp-gold,#DAA520);color:#111}
.che-ghost{background:transparent;border:1px solid rgba(255,255,255,.25);color:#d1d5db;box-shadow:none;min-height:46px;font-size:.88rem}
.che-quick .che-btn{min-height:46px;font-size:.9rem;background:#111827;border:1px solid rgba(218,165,32,.5);color:var(--cfp-gold-2,#F0C75E)}
.che-amt{display:flex;align-items:center;gap:.5rem}
.che-amt input[type=range]{flex:1;min-width:0;height:44px;accent-color:var(--cfp-gold,#DAA520)}
.che-amt input[type=number]{width:6.5rem;min-height:44px;background:#0a0b0d;border:1px solid rgba(218,165,32,.45);color:#f5f0e0;
  font:600 1.05rem 'Oswald',sans-serif;text-align:center;border-radius:.5rem}
.che-msg{text-align:center;font-size:.92rem;color:#d1d5db;line-height:1.4;padding:.2rem}
.che-msg b{color:var(--cfp-gold-2,#F0C75E)}
.che-foot{display:flex;gap:.5rem;margin-top:.5rem}
.che-foot>*{flex:1}
.che-lobby{text-align:center;padding:1.2rem .8rem;border-radius:1rem;background:radial-gradient(ellipse at 50% 30%,#16834d,#0a4f2e);
  border:8px solid #5a3a1a;box-shadow:0 6px 18px rgba(0,0,0,.5)}
.che-lobby h3{margin:.2rem 0 .4rem;font:600 1.5rem 'Oswald',sans-serif;letter-spacing:.06em;color:var(--cfp-gold-2,#F0C75E);text-transform:uppercase}
.che-lobby p{margin:.3rem auto .9rem;max-width:30rem;font-size:.92rem;line-height:1.45}
.che-lobby .che-btn{min-width:12rem}
.che-lobby .che-or{margin:1rem auto .6rem;max-width:22rem;border-top:1px solid rgba(255,255,255,.18)}
.che-bots{display:flex;justify-content:center;gap:.4rem;margin:.2rem 0 .7rem}
.che-bots button{width:48px;height:48px;border-radius:50%;border:2px solid rgba(218,165,32,.5);background:#0a0b0d;color:#f5f0e0;
  font:600 1.1rem 'Oswald',sans-serif;cursor:pointer;touch-action:manipulation}
.che-bots button[aria-pressed="true"]{background:var(--cfp-gold,#DAA520);color:#111;border-color:var(--cfp-gold,#DAA520)}
.che-lbl{font:500 .75rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#d1fae5;margin-top:.3rem}
.che-lobby [data-solo-buy]{max-width:22rem;margin:0 auto .7rem}
.che-bot{position:absolute;left:-6px;bottom:-4px;padding:0 4px;height:16px;border-radius:8px;background:#111827;border:1px solid var(--cfp-gold,#DAA520);
  color:var(--cfp-gold-2,#F0C75E);font:600 .55rem/14px 'Oswald',sans-serif;letter-spacing:.06em}
.che-seat.bot .che-av{background:#2a1f0a}
`;

export const QUIPS = {
  win: {
    any: ['Look at you, winning a pot. Too bad it does not count in the standings.',
      'Big pot. Do not spend it all in one place.'],
    out: ['Big pot for a guy who could not pick a winner all season.',
      'Enjoy it. This is the closest you will get to a playoff win.'],
    in: ['Big pot. Save some of that luck for the playoffs.',
      'Nice pot. {rival} is still ahead of you where it counts.'],
  },
  beat: {
    any: ['{hand} and you still lost. That is the most you thing that has ever happened.',
      'You had {hand} and the deck said no.'],
    out: ['Bad beat. Feels familiar, right? Like every Saturday this fall.',
      'You had {hand} and the deck said no. The deck has seen your picks.'],
    in: ['Bad beat. Better here than in the playoffs.'],
  },
  other: [
    '{name} just raked {amt}. The rest of you are funding that like it is your job.',
    '{amt} to {name}. I have seen better reads from a coin flip.',
  ],
  bust: {
    any: ['Felted. Buy back in or go sit in the corner.'],
    out: ['Busted. Buy back in or go sit in the corner with your bracket.',
      'Felted. You play cards like you picked games.'],
    in: ['Felted. Hope you guard your playoff lead better than that stack.'],
  },
  solo: {
    any: ['Heads up against my bot. It does not blink.'],
    out: ['Heads up against my bot. It has better reads than you did all season.'],
    in: ['Heads up against my bot. Consider it a playoff scrimmage.'],
  },
  buyin: {
    any: ['Chips are down. Try to last a few hands.'],
    out: ['Chips are down. Try to last longer than your playoff hopes did.'],
    in: ['Chips are down. Try to last longer than {rival} does in the playoffs.'],
  },
};
const pick = (list, vars = {}) => quip(list).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

function injectCss() {
  if (document.getElementById('casino-holdem-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-holdem-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

function cardHtml(c, extra = '', style = '') {
  if (c === null || c === undefined) return `<div class="che-card back ${extra}"></div>`;
  return `<div class="che-card ${isRed(c) ? 'red' : ''} ${extra}"${style ? ` style="${style}"` : ''} aria-label="${rankText(c)}${suitText(c)}">` +
    `<span class="r">${rankText(c)}</span><span class="s">${suitText(c)}</span></div>`;
}

/** Text for the last hand's result from my point of view. */
// "Raise to 2000" -> "Raise to 2,000" for the pop-up over the seat
export const actionText = a => String(a || '').replace(/\d{4,}/g, n => fmt(Number(n)));

export function resultText(view) {
  const lh = view && view.last_hand;
  if (!lh || !lh.winners || !lh.winners.length) return '';
  const meSeat = view.me && view.seats && view.seats.some(s => s.seat === view.me.seat && s.me) ? view.me.seat : null;
  const name = w => (w.seat === meSeat ? 'You' : w.name);
  const pots = lh.pots || [];
  // a pot split between two or more players is called out by name
  const split = pots.find(p => p.winners && p.winners.length > 1);
  if (split) {
    const ws = split.winners.map(s => lh.winners.find(w => w.seat === s)).filter(Boolean);
    const hn = ws[0] && ws[0].hand_name;
    return `Split pot: ${ws.map(name).join(', ')}${hn ? ` with ${hn}` : ''}`;
  }
  const w = lh.winners.find(x => x.seat === meSeat) || lh.winners[0];
  return `${name(w)} won ${fmt(w.amount)}${w.hand_name ? ` with ${w.hand_name}` : ''}`;
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  injectLiveCss();
  let V = null;               // last view from the server
  let busy = false;           // an action is in flight
  let pollTimer = null, ticker = null, stopped = false, everConnected = false;
  let clockOffset = 0;        // Date.now() - server now
  let raiseTo = null, raiseKey = '';
  let buyOpen = false, betCtl = null, soloCtl = null;
  let nBots = 3;
  let lastHandSeen = undefined, lastStack = null;
  let reqSeq = 0, appliedSeq = 0;
  const seenCards = new Set();
  const keys = {};
  const fx = new Map();       // live.js anim() start times
  const nums = new Map();     // live.js rollNums() state
  let link = null, linkId = null;

  el.innerHTML = '<div class="che"><div class="che-msg">Shuffling up...</div></div>';
  const root = el.firstElementChild;

  // ------------------------------------------------------------- server
  const seated = () => !!(V && V.table_id);
  const meSeat = () => (V && V.seats ? V.seats.find(s => s.me) : null);
  const myTurn = () => !!(V && V.me && BETTING.includes(V.phase) && V.to_act === V.me.seat);

  function alive() {
    if (el.isConnected) everConnected = true;
    if (everConnected && !el.isConnected) { stop(); return false; }
    return !stopped;
  }
  function stop() {
    stopped = true;
    clearTimeout(pollTimer); pollTimer = null;
    clearInterval(ticker); ticker = null;
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('casino:seated', onSeated);
    if (link) { link.close(); link = null; linkId = null; }
  }
  // one Realtime channel per shared table (bots don't need pokes)
  function relink() {
    const want = V && V.table_id && !V.solo ? V.table_id : null;
    if (want === linkId) return;
    if (link) link.close();
    link = null; linkId = want;
    if (want !== null) link = tableLink('holdem', want, () => { if (!busy && alive()) { clearTimeout(pollTimer); poll(); } });
  }
  // what the floor sees (presence.js), and a Join tap elsewhere seating me
  function tellFloor() {
    casino.here?.('holdem', V && V.table_id ? { table: V.table_id, solo: !!V.solo, seats: (V.seats || []).length, max: V.max_seats || 6 } : null);
  }
  const onSeated = e => { if (alive() && e.detail && e.detail.game === 'holdem') { clearTimeout(pollTimer); poll(); } };
  document.addEventListener('casino:seated', onSeated);
  const poke = () => { if (link) link.poke(); };
  function schedule() {
    clearTimeout(pollTimer); pollTimer = null;
    if (!alive() || !seated() || document.visibilityState === 'hidden') return;
    pollTimer = setTimeout(poll, nextPollMs());
  }
  // A bot thinks 1 to 2 s: poll right when it is due (never faster than 400 ms).
  function nextPollMs() {
    if (!V) return POLL_MS;
    const now = Date.now() - clockOffset;
    let due = null;
    const ta = BETTING.includes(V.phase) && V.seats && V.seats.find(z => z.seat === V.to_act);
    if (ta && ta.bot && V.turn_ends_at) due = Date.parse(V.turn_ends_at);
    else if (V.phase === 'showdown' && V.next_hand_at) due = Date.parse(V.next_hand_at);
    if (due === null) return POLL_MS;
    return Math.max(400, Math.min(POLL_MS, due - now + 80));
  }
  function onVis() {
    if (document.visibilityState === 'visible' && seated() && !pollTimer) poll();
  }

  async function poll() {
    pollTimer = null;
    if (!alive()) return;
    if (busy) { schedule(); return; }
    const mine = ++reqSeq;
    try {
      const v = await casino.rpc('casino_holdem_state');
      if (mine > appliedSeq) { appliedSeq = mine; apply(v); }   // never let a stale poll undo a newer answer
    } catch (e) {
      console.warn('holdem poll', e && e.message);
    }
    schedule();
  }

  function apply(v) {
    if (casino.held?.()) return;   // Vegas security is walking over: the last hand stays up
    if (!v) return;
    if (v.balance !== undefined && v.balance !== null) casino.setBalance(v.balance);
    if (!v.table_id) {
      const was = seated();
      V = null; buyOpen = false; lastHandSeen = undefined; lastStack = null;
      relink(); tellFloor();
      render();
      if (was) { casino.toast('You left the table'); casino.roundOver(); }   // a deferred stand-up finished
      return;
    }
    V = v;
    relink(); tellFloor();
    if (v.server_now) clockOffset = Date.now() - Date.parse(v.server_now);
    quips();
    render();
  }

  async function call(fn, args) {
    if (busy) return null;
    busy = true; render();
    const mine = ++reqSeq;
    try {
      const r = await casino.rpc(fn, args);
      appliedSeq = Math.max(appliedSeq, mine);
      return r;
    } catch (e) {
      casino.toast(e.message || 'Something broke');
      return null;
    } finally {
      busy = false;
    }
  }

  async function act(action, amount) {
    const r = await call('casino_holdem_act', { p_action: action, p_amount: amount ?? null });
    raiseTo = null;
    if (r) { apply(r); poke(); } else render(true);
  }

  async function join() {
    const r = await call('casino_sit', { p_game: 'holdem', p_solo: false, p_table: null });
    if (r) { buyOpen = true; await poll(); poke(); } else render(true);
  }

  async function solo() {
    const amt = soloCtl ? soloCtl.value : 2000;
    const r = await call('casino_holdem_solo', { p_bots: nBots, p_buyin: amt });
    if (r) {
      casino.say(nBots === 1 ? pick(QUIPS.solo)
        : `${nBots} of my bots. They already know you fold to pressure.`);
      apply(r); schedule();
    } else render(true);
  }

  async function buy() {
    const amt = betCtl ? betCtl.value : 0;
    const r = await call('casino_holdem_buyin', { p_amount: amt });
    if (r) {
      buyOpen = false;
      poke();
      casino.say(amt >= 5000 ? `${fmt(amt)} on the felt. Bold, for somebody with your track record.` : pick(QUIPS.buyin));
      apply(r);
    } else render(true);
  }

  async function stand() {
    const r = await call('casino_holdem_stand', {});
    if (!r) { render(true); return; }
    poke();
    if (r.table_id) {   // all in: we leave when this hand ends
      casino.toast('You will leave after this hand');
      apply(r);
      return;
    }
    casino.setBalance(r.balance);
    const out = Number(r.cashed_out || 0);
    V = null; buyOpen = false; lastHandSeen = undefined; lastStack = null;
    clearTimeout(pollTimer); pollTimer = null;
    casino.toast(out > 0 ? `Cashed out ${fmt(out)}` : 'You stood up');
    render(true);
    casino.roundOver();
  }

  // ------------------------------------------------------------- Picky
  function quips() {
    const lh = V.last_hand;
    const hn = lh ? lh.hand_no : null;
    if (lastHandSeen === undefined) { lastHandSeen = hn; lastStack = V.me ? V.me.stack : null; return; }
    const stack = V.me ? V.me.stack : null;
    if (hn !== null && hn !== lastHandSeen) {
      lastHandSeen = hn;
      const me = meSeat();
      const total = (lh.pots || []).reduce((s, p) => s + Number(p.amount || 0), 0);
      const mine = me && lh.winners.find(w => w.seat === me.seat);
      if (mine && mine.amount >= 1000) casino.say(pick(QUIPS.win));
      else if (!mine && me && me.hand_name && me.cards && category(rank7([...me.cards, ...(lh.board || V.board || [])])) >= 2) {
        casino.say(pick(QUIPS.beat, { hand: me.hand_name }));
      } else if (!mine && total >= 2000 && lh.winners[0]) {
        casino.say(pick(QUIPS.other, { name: lh.winners[0].name, amt: fmt(lh.winners[0].amount) }));
      }
      if (stack === 0 && lastStack > 0) casino.say(pick(QUIPS.bust));
      // a hand is settled: the shell's after-round check (the Vegas invite and
      // throw-out play here, not only when you stand up)
      casino.roundOver();
    }
    lastStack = stack;
  }

  // ------------------------------------------------------------- render
  function region(name, html, key) {
    if (keys[name] === key) return false;
    keys[name] = key;
    const node = root.querySelector(`[data-r="${name}"]`);
    if (node) node.innerHTML = html;
    return true;
  }

  function render(force) {
    if (!alive()) return;
    if (force) for (const k of Object.keys(keys)) keys[k] = null;
    if (!seated()) {
      if (keys.mode !== 'lobby') {
        keys.mode = 'lobby';
        for (const k of Object.keys(keys)) if (k !== 'mode') keys[k] = null;
        root.innerHTML = `
          <div class="che-lobby">
            <h3>Picky's Hold'em</h3>
            <p>No-limit Texas Hold'em. Blinds 10/20, buy in 400 to 10,000. You get ${TURN_SECONDS} seconds a turn,
               then Picky checks or folds for you.</p>
            <div class="che-lbl">Play my bots</div>
            <div class="che-bots" role="group" aria-label="How many bots">${[1, 2, 3, 4, 5].map(n =>
              `<button type="button" data-bots="${n}" aria-pressed="${n === nBots}" data-testid="holdem-bots-${n}">${n}</button>`).join('')}</div>
            <div data-solo-buy></div>
            <button type="button" class="che-btn che-gold" data-a="solo" data-testid="holdem-solo">Deal me in</button>
            <div class="che-or"></div>
            <p>Or sit with the other losers, up to 6 at a table.</p>
            <button type="button" class="che-btn che-ghost" data-a="join" data-testid="holdem-join">Join a table</button>
          </div>`;
        soloCtl = casino.betInput(root.querySelector('[data-solo-buy]'),
          { min: 400, initial: Math.max(400, Math.min(2000, Math.floor(casino.balance()))), testid: 'holdem-solo-buyin', noCap: true, rebet: false });
      }
      root.querySelectorAll('[data-testid="holdem-join"],[data-testid="holdem-solo"]').forEach(b => { b.disabled = busy; });
      return;
    }
    if (keys.mode !== 'table') {
      keys.mode = 'table';
      root.innerHTML = `<div data-r="top"></div><div class="che-wrap" data-r="felt"></div>
        <div class="che-result" data-r="result" data-testid="holdem-result" aria-live="polite"></div>
        <div data-r="me"></div><div class="che-bar" data-r="bar"></div><div class="che-foot" data-r="foot"></div>`;
    }
    renderTop(); renderFelt(); renderResult(); renderMe(); renderBar(); renderFoot();
    updateClock();
    if (!ticker) ticker = setInterval(() => { if (alive()) updateClock(); }, 200);
  }

  function renderTop() {
    const n = V.seats.length;
    region('top', `<div class="che-top">
        <span>Table <b data-testid="holdem-table-id">${V.table_id}</b></span>
        <span>${V.solo ? `<b data-testid="holdem-seat-count">${n - 1}</b> bots` : `<b data-testid="holdem-seat-count">${n}</b> seated`}</span>
        <span>Hand <b data-testid="holdem-hand-no">${V.hand_no}</b></span>
        <span>Blinds <b>${V.blinds ? V.blinds.join('/') : '10/20'}</b></span></div>`,
      [V.table_id, n, V.hand_no, V.solo].join('|'));
  }

  function renderFelt() {
    const me = meSeat();
    const base = me ? me.seat : 1;
    const betting = BETTING.includes(V.phase);
    const showing = V.phase === 'showdown' || V.phase === 'waiting';
    const key = JSON.stringify([V.phase, V.hand_no, V.board, V.pots, V.pot_total, V.to_act, V.button, V.seats, V.last_hand && V.last_hand.hand_no]);
    if (keys.felt === key) return;
    if (fx.size > 300) fx.clear();
    let h = '<div class="che-oval"></div><div class="che-logo">Picky\'s Losers</div>';
    const taken = new Set(V.seats.map(s => s.seat));
    for (let seat = 1; seat <= 6; seat++) {
      const k = (seat - base + 6) % 6;
      const narrow = root.clientWidth < 640;
      const [x, y] = (narrow ? SPOTS_NARROW : SPOTS)[k];
      const s = V.seats.find(z => z.seat === seat);
      if (!taken.has(seat)) { h += `<div class="che-open" style="left:${x}%;top:${y}%">OPEN</div>`; continue; }
      const cls = ['che-seat', s.me && 'me', s.bot && 'bot', s.folded && s.in_hand && 'folded', (s.sitting_out || (!s.in_hand && V.hand_no > 0)) && 'out',
        showing && s.won > 0 && 'win', betting && V.to_act === seat && 'turn'].filter(Boolean).join(' ');
      let minis = '';
      if (!s.me && s.in_hand && !s.folded) {
        minis = s.cards ? `<div class="che-minis up">${s.cards.map(c => cardHtml(c)).join('')}</div>`
                        : '<div class="che-minis"><div class="che-card back"></div><div class="che-card back"></div></div>';
      } else if (!s.me && s.cards) {
        minis = `<div class="che-minis up">${s.cards.map(c => cardHtml(c)).join('')}</div>`;
      }
      let act = '';
      if (showing && s.won > 0) act = `+${fmt(s.won)}${s.hand_name ? ` ${esc(s.hand_name)}` : ''}`;
      else if (showing && s.hand_name) act = esc(s.hand_name);
      else if (s.sitting_out) act = 'Sitting out';
      else if (!s.in_hand && V.hand_no > 0 && betting) act = 'Next hand';
      else if (s.allin && s.in_hand) act = 'All in';
      else if (s.last_action) act = esc(s.last_action);
      const ring = betting && V.to_act === seat && !s.bot
        ? '<svg class="che-ring" viewBox="0 0 54 54"><circle cx="27" cy="27" r="24" stroke-dasharray="150.8" stroke-dashoffset="0"/></svg>' : '';
      const dealer = V.button === seat && V.hand_no > 0 ? '<span class="che-dealer">D</span>' : '';
      // the move this seat just made, popping up for a moment
      let say = '';
      if (s.last_action && betting) {
        const f = anim(fx, `${V.hand_no}:${V.phase}:${seat}:${s.last_action}`, 'lv-say', 1800);
        if (f.cls) say = `<span class="${f.cls}${/^(Raise|Bet|All in)/.test(s.last_action) ? ' lv-up' : /^Fold/.test(s.last_action) ? ' lv-bad' : ''}" style="${f.style}" data-testid="holdem-seat-act">${esc(actionText(s.last_action))}</span>`;
      }
      h += `<div class="${cls}" style="left:${x}%;top:${y}%" data-seat="${seat}" data-testid="holdem-seat" data-name="${esc(s.name)}">${say}
          <div class="che-av lv-face" style="--hue:${hueOf(s.name)}">${esc(initials(s.name))}${ring}${dealer}${s.bot ? '<span class="che-bot">BOT</span>' : ''}${minis}</div>
          <div class="che-plate"><div class="che-nm">${s.me ? 'You' : esc(s.name)}</div><div class="che-stk" data-roll="h${seat}:${esc(s.name)}" data-v="${s.stack}">${fmt(s.stack)}</div></div>
          <div class="che-act">${act}</div></div>`;
      const [bx, by] = narrow ? CHIPS_NARROW[k] : [x + (50 - x) * 0.3, y + (50 - y) * 0.3];
      if (betting && s.bet > 0) {
        const f = anim(fx, `${V.hand_no}:${V.phase}:bet${seat}:${s.bet}`, 'lv-drop', 450);
        h += `<div class="che-chip" style="left:${bx}%;top:${by}%" data-testid="holdem-seat-bet" data-seat="${seat}" data-bet="${s.bet}">`
          + `${chips(s.bet, { cls: f.cls, style: f.style })}${fmt(s.bet)}</div>`;
      }
      if (showing && s.won > 0) {
        // the pot slides over to the winner (once per hand; a redraw carries on)
        const f = anim(fx, `${V.hand_no}:won${seat}`, 'che-won', 900);
        h += `<div class="che-chip${f.cls ? ' che-won' : ''}" style="left:${bx}%;top:${by}%;${f.style}" data-testid="holdem-seat-won">${chips(s.won)}+${fmt(s.won)}</div>`;
      }
    }
    const board = V.board || [];
    let bh = '';
    let fresh = 0;   // a flop (or an all-in run-out) turns one card at a time
    for (let i = 0; i < 5; i++) {
      if (i < board.length) {
        const id = `${V.hand_no}:${board[i]}`;
        bh += seenCards.has(id) ? cardHtml(board[i]) : cardHtml(board[i], 'anim', `animation-delay:${(fresh++) * PACE.CARD_MS}ms`);
        seenCards.add(id);
      } else bh += '<div class="che-slot"></div>';
    }
    const pots = V.pots || [];
    let potLine = '';
    if (betting) {
      potLine = V.pot_total > 0 ? `Pot <b>${fmt(V.pot_total)}</b>` : '';
      if (pots.length > 1) potLine += `<div class="che-side">${pots.map((p, i) => `${i ? 'Side' : 'Main'} ${fmt(p.amount)}`).join(' &middot; ')}</div>`;
    } else if (V.pot_total > 0) {
      potLine = `Pot <b>${fmt(V.pot_total)}</b>`;
    }
    let status = '';
    if (betting) {
      const ta = V.seats.find(z => z.seat === V.to_act);
      status = ta ? (ta.me ? 'Your turn' : ta.bot ? `${esc(ta.name)} is thinking<span class="lv-dots"></span>` : `Waiting for ${esc(ta.name)}<span class="lv-dots"></span>`) : '';
    } else if (V.seats.filter(s => s.stack > 0 && !s.sitting_out).length < 2) {
      status = 'Waiting for another loser with chips';
    } else {
      status = 'Next hand coming up';
    }
    h += `<div class="che-center"><div class="che-board">${bh}</div><div class="che-pot">${potLine}</div>
          <div class="che-status">${status}</div></div>`;
    region('felt', h, key);
    rollNums(root, nums);   // stacks count up / down as pots move
  }

  function renderResult() {
    const t = resultText(V);
    region('result', esc(t), t);
    const node = root.querySelector('[data-r="result"]');
    if (node) node.classList.toggle('dim', BETTING.includes(V.phase));
  }

  function renderMe() {
    const me = meSeat();
    const cards = me && me.cards;
    const label = cards ? describeFull([...cards, ...(V.board || [])]) : '';
    const key = JSON.stringify([cards, label, me && me.stack, me && me.folded, V.me && V.me.sitting_out, V.hand_no]);
    let h;
    if (cards) {
      const out = me.folded ? 'out' : '';
      h = `<div class="che-me"><div class="che-hole">${cards.map(c => {
        const id = `h${V.hand_no}:${c}`; const a = seenCards.has(id) ? '' : 'anim'; seenCards.add(id);
        return cardHtml(c, `${a} ${out}`);
      }).join('')}</div>
        <div class="che-meinfo">${me.folded ? '<b>Folded</b>' : `<b>${esc(label)}</b>`}Stack ${fmt(me.stack)}</div></div>`;
    } else {
      h = `<div class="che-me"><div class="che-meinfo" style="text-align:center"><b>${fmt(me ? me.stack : 0)}</b>${
        me && me.stack > 0 ? (BETTING.includes(V.phase) ? 'You are in next hand' : 'Waiting for the deal') : 'No chips on the table'}</div></div>`;
    }
    region('me', h, key);
  }

  function renderBar() {
    const me = meSeat();
    const can = V.me && V.me.can;
    const betting = BETTING.includes(V.phase);
    const needChips = me && me.stack === 0 && !(betting && me.in_hand && !me.folded);
    if (needChips) buyOpen = true;
    const canTopUp = me && !(betting && me.in_hand) && me.stack < 10000;

    if (buyOpen && canTopUp) {
      const key = `buy|${me.stack}|${busy}`;
      if (keys.bar === key) return;
      const max = 10000 - me.stack;
      region('bar', `<div class="che-msg">${me.stack === 0 ? 'Buy in to play: <b>400</b> to <b>10,000</b>.' : `Top up to as much as <b>10,000</b> on the table (you have ${fmt(me.stack)}).`}</div>
        <div data-buy></div>
        <div class="che-row"><button type="button" class="che-btn che-gold" data-a="buy" data-testid="holdem-buyin-go"${busy ? ' disabled' : ''}>${me.stack === 0 ? 'Buy in' : 'Top up'}</button>
        ${me.stack > 0 ? '<button type="button" class="che-btn che-ghost" data-a="buy-cancel">Not now</button>' : ''}</div>`, key);
      const slot = root.querySelector('[data-buy]');
      const min = me.stack === 0 ? 400 : 1;
      betCtl = casino.betInput(slot, { min, initial: Math.max(min, Math.min(me.stack === 0 ? 2000 : max, max, Math.floor(casino.balance()))), testid: 'holdem-buyin', noCap: true, rebet: false });
      return;
    }
    if (myTurn() && can && can.fold) {
      const rk = `${V.hand_no}|${V.phase}|${V.cur_bet}|${me.bet}`;
      if (rk !== raiseKey || raiseTo === null) { raiseKey = rk; raiseTo = can.min; }
      raiseTo = clampRaise(raiseTo, can);
      const key = `turn|${JSON.stringify(can)}|${rk}|${busy}|${V.pot_total}`;
      if (keys.bar === key) return;
      const d = busy ? ' disabled' : '';
      const sizing = can.bet || can.raise;
      const qs = sizing ? quickSizes({ potTotal: V.pot_total, curBet: V.cur_bet, bet: me.bet, can }) : null;
      let h = '';
      if (sizing) {
        h += `<div class="che-amt"><input type="range" min="${can.min}" max="${can.max}" step="1" value="${raiseTo}" aria-label="Raise amount">
              <input type="number" inputmode="numeric" min="${can.min}" max="${can.max}" value="${raiseTo}" data-testid="holdem-amount" aria-label="Raise to"></div>
          <div class="che-row che-quick">
            <button type="button" class="che-btn" data-q="${qs.half}"${d}>1/2 Pot</button>
            <button type="button" class="che-btn" data-q="${qs.pot}"${d}>Pot</button>
            <button type="button" class="che-btn" data-a="allin" data-testid="holdem-allin"${d}>All in</button></div>`;
      }
      h += `<div class="che-row">
          <button type="button" class="che-btn che-fold" data-a="fold" data-testid="holdem-fold"${d}>Fold</button>
          ${can.check ? `<button type="button" class="che-btn che-call" data-a="check" data-testid="holdem-check"${d}>Check</button>`
                      : `<button type="button" class="che-btn che-call" data-a="call" data-testid="holdem-call"${d}>${can.call_amount >= me.stack ? 'All in ' : 'Call '}${fmt(can.call_amount)}</button>`}
          ${can.bet ? `<button type="button" class="che-btn che-raise" data-a="bet" data-testid="holdem-bet"${d}>${betLabel()}</button>` : ''}
          ${can.raise ? `<button type="button" class="che-btn che-raise" data-a="raise" data-testid="holdem-raise"${d}>${betLabel()}</button>` : ''}
        </div>`;
      region('bar', h, key);
      return;
    }
    let msg, key;
    if (V.me && V.me.sitting_out) {
      key = 'out';
      msg = `<div class="che-msg">You timed out twice, so Picky benched you. Typical.</div>
        <div class="che-row"><button type="button" class="che-btn che-gold" data-a="back" data-testid="holdem-back">I'm back</button></div>`;
    } else if (betting && me && me.in_hand && !me.folded) {
      const ta = V.seats.find(z => z.seat === V.to_act);
      key = `wait|${V.to_act}|${me.allin}`;
      msg = `<div class="che-msg">${me.allin ? 'You are all in. Pray.' : `Waiting for <b>${esc(ta ? ta.name : 'the table')}</b><span class="lv-dots"></span>`}</div>`;
    } else if (betting) {
      const ta = V.seats.find(z => z.seat === V.to_act);
      key = `sitting|${V.to_act}`;
      msg = `<div class="che-msg">Sit tight. You are in the next hand.${ta && !ta.me ? ` Waiting for <b>${esc(ta.name)}</b><span class="lv-dots"></span>` : ''}</div>`;
    } else {
      key = 'between';
      msg = '<div class="che-msg">Shuffling. Next hand in a moment.</div>';
    }
    region('bar', msg, key);
  }

  function betLabel() {
    const can = V.me.can;
    if (raiseTo >= can.max) return `All in ${fmt(can.max)}`;
    return `${can.bet ? 'Bet' : 'Raise to'} ${fmt(raiseTo)}`;
  }

  function renderFoot() {
    const me = meSeat();
    const betting = BETTING.includes(V.phase);
    const leaving = !!(V.me && V.me.leaving);
    const live = betting && me && me.in_hand && !me.folded;
    const canTopUp = me && me.stack > 0 && me.stack < 10000 && !(betting && me.in_hand) && !buyOpen;
    const label = leaving ? 'Leaving after this hand'
      : live ? 'Fold and stand up' : `Stand up${me && me.stack > 0 ? ` (${fmt(me.stack)})` : ''}`;
    const key = `${label}|${canTopUp}|${busy}`;
    region('foot', `${canTopUp ? `<button type="button" class="che-btn che-ghost" data-a="topup" data-testid="holdem-topup"${busy ? ' disabled' : ''}>Top up</button>` : ''}
      <button type="button" class="che-btn che-ghost" data-a="stand" data-testid="holdem-stand"${busy ? ' disabled' : ''}
        title="Cash out and leave">${label}</button>`, key);
  }

  function updateClock() {
    if (!V || !V.turn_ends_at || !BETTING.includes(V.phase)) return;
    const left = Math.max(0, Date.parse(V.turn_ends_at) - (Date.now() - clockOffset));
    const frac = Math.min(1, left / (TURN_SECONDS * 1000));
    const ring = root.querySelector('.che-seat.turn .che-ring');
    if (ring) {
      ring.querySelector('circle').setAttribute('stroke-dashoffset', String(150.8 * (1 - frac)));
      ring.classList.toggle('low', left < 7000);
    }
  }

  // ------------------------------------------------------------- input
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (!V || !V.me || !V.me.can || !(t.type === 'range' || t.dataset.testid === 'holdem-amount')) return;
    const can = V.me.can;
    raiseTo = t.type === 'range' ? Number(t.value) : Math.floor(Number(t.value) || 0);
    const other = root.querySelector(t.type === 'range' ? '[data-testid="holdem-amount"]' : '.che-amt input[type=range]');
    if (other) other.value = clampRaise(raiseTo, can);
    const b = root.querySelector('[data-testid="holdem-bet"],[data-testid="holdem-raise"]');
    if (b) { const keep = raiseTo; raiseTo = clampRaise(raiseTo, can); b.textContent = betLabel(); raiseTo = keep; }
  });
  root.addEventListener('change', (e) => {
    if (e.target.dataset.testid === 'holdem-amount' && V && V.me && V.me.can) {
      raiseTo = clampRaise(e.target.value, V.me.can);
      e.target.value = raiseTo;
    }
  });
  root.addEventListener('click', (e) => {
    const bb = e.target.closest('[data-bots]');
    if (bb) {
      nBots = Number(bb.dataset.bots);
      root.querySelectorAll('[data-bots]').forEach(x => x.setAttribute('aria-pressed', String(x === bb)));
      return;
    }
    const t = e.target.closest('[data-a],[data-q]');
    if (!t || t.disabled || busy) return;
    if (t.dataset.q) {
      raiseTo = clampRaise(t.dataset.q, V.me.can);
      root.querySelectorAll('.che-amt input').forEach(i => { i.value = raiseTo; });
      const b = root.querySelector('[data-testid="holdem-bet"],[data-testid="holdem-raise"]');
      if (b) b.textContent = betLabel();
      return;
    }
    const a = t.dataset.a;
    if (a === 'join') join();
    else if (a === 'solo') solo();
    else if (a === 'buy') buy();
    else if (a === 'buy-cancel') { buyOpen = false; render(true); }
    else if (a === 'topup') { buyOpen = true; render(true); }
    else if (a === 'stand') { if (!(V && V.me && V.me.leaving)) stand(); }
    else if (a === 'back') act('back');
    else if (a === 'bet' || a === 'raise') act(a, clampRaise(raiseTo, V.me.can));
    else if (a === 'allin' || a === 'fold' || a === 'check' || a === 'call') act(a);
  });
  document.addEventListener('visibilitychange', onVis);

  // resume whatever is open (a reload mid-hand loses nothing)
  poll();
}
