// js/casino/holdem.js: No-Limit Texas Hold'em at Picky's Losers Casino.
//
// Solo against 1 to 5 Picky bots (casino_holdem_solo: a private table, bots
// decided in SQL with house money) or real league members at shared tables
// of 2 to 6 (casino_sit('holdem')). The
// server deals, times turns, builds side pots and decides every showdown
// (casino_holdem_* RPCs); this page polls casino_holdem_state about every 1.2 s
// while seated and draws what comes back. Other players' hole cards never reach
// the browser until they show them down. At shared tables a Realtime poke after
// each of my moves makes the other phones fetch at once (live.js).
//
// The live poker room (Charlie, 2026-12-13: "make every game feel realistic like
// you're in a live casino"). What a real card room does, and what this page now
// draws from the state it already polls (no new requests, nothing decided here):
//   1. a padded leather rail around a wood racetrack and a lit felt with a betting
//      line, the dealer standing at the top center behind the chip tray and the
//      deck, the seats around the other sides (dealer.js roster and shift changes),
//   2. the dealer button puck sliding to the next player every hand,
//   3. the blinds pushed out before the deal,
//   4. hole cards pitched one at a time, clockwise from the small blind, two rounds,
//   5. a burn card off the top before the flop, the turn and the river,
//   6. the flop dealt as three cards, spread, and turned one at a time,
//   7. bets pushed forward from the stack and left in front of the player, then
//      gathered into the pot when the street closes,
//   8. an action clock ring on whoever is to act (it reddens, and ticks at the end),
//   9. at the showdown the hands turned up (before the run-out when someone is all
//      in), the winning five cards lit and the rest dimmed, then the pot pushed to
//      the winner,
//  10. chip piles in real denominations and colors, and the dealer's calls (flop,
//      turn, river, pot to the winner) plus card, chip and knock sounds when the
//      casino sound is on.
// The beats are timestamps (sched) the render turns into CSS animation delays, so
// a poll that redraws the felt mid-animation carries on instead of restarting.
// The page waits for the show to finish before it asks for the next hand.

import { describeFull, quickSizes, clampRaise, rankText, suitText, isRed, rank7, category, TURN_SECONDS } from './holdemLogic.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { tableLink, anim, injectLiveCss, hueOf, rollNums, chipDiscs } from './live.js';
import { quip } from './standing.js';
import { PACE } from './pace.js';
import { FX } from './fx.js';
import { plate } from './rank.js';
import { dealerStage, dealerAt, handoffText, DEALERS } from './dealer.js';
import { soundEnabled, setSoundEnabled, unlock, scheduleClick } from '../slotsound.js';

const POLL_MS = 1200;
const BETTING = ['preflop', 'flop', 'turn', 'river'];
const STREET = { preflop: 0, flop: 1, turn: 2, river: 3, showdown: 4, waiting: 4 };

// The beats (ms)
const GATHER_MS = 460;     // a bet sliding into the pot
const BURN_MS = 340;       // the burn card off the deck
const FLOP_MS = 900;       // three cards out, held, spread
const CARD_IN_MS = 560;    // the turn or the river out to its spot
const FLIP_MS = 420;       // one card turned over
const PITCH_MS = 300;      // one hole card pitched to a seat
const DEAL_GAP = 140;      // between pitched hole cards
const SLIDE_MS = 380;      // chips pushed forward from a stack
const PUSH_MS = 760;       // the pot pushed to the winner
const SHOW_GAP = 380;      // between hands turned up at the showdown

// The table, in % of its box. k = seats clockwise from mine (k 0 = me). The dealer
// stands top center behind the chip tray, so the six seats sit around the rest.
const NARROW = {
  seats: [[68, 88], [32, 88], [12, 68], [15, 26], [85, 26], [88, 68]],
  bets: [[57, 74], [43, 74], [27, 76], [36, 34], [64, 34], [73, 76]],
  board: 46, pot: 60, deck: [62, 22], burn: [38, 22], tray: 19,
};
const WIDE = {
  seats: [[66, 87], [34, 87], [7, 52], [24, 16], [76, 16], [93, 52]],
  bets: [[60, 72], [40, 72], [20, 52], [33, 30], [67, 30], [80, 52]],
  board: 47, pot: 69, deck: [57.5, 24], burn: [42.5, 24], tray: 21.5,
};

// What each dealer says at hold'em (dealer.js has their blackjack lines). Short:
// one line in the bubble on a phone. {n} = a player, {h} = a hand.
const CALLS = {
  vinnie: { blinds: ['Blinds in. Ten, twenty.', "Shufflin' up. Blinds, please."], flop: ['Flop.', "Here's your flop."],
    turn: ['Turn.', 'Fourth street.'], river: ['River.', 'And the river.'], allin: ['All in and a call. Cards up, fellas.'],
    show: ['{n}, {h}. Ship it.', '{h}. Pot to {n}.'], take: ['Pot to {n}.', '{n} drags it.'] },
  lola: { blinds: ['Blinds in, darlings.', 'Blinds up. Cards coming.'], flop: ['Flop.', 'Your flop, darlings.'],
    turn: ['Turn.', 'The turn.'], river: ['River.', 'River card.'], allin: ['All in. Turn them up, darlings.'],
    show: ['{h} wins it. {n}, darling.', '{n} with {h}.'], take: ['Pot to {n}.', '{n}, darling. Yours.'] },
  gus: { blinds: ['Blinds in. Kickoff.', 'Blinds posted. Here we go.'], flop: ['Flop. First down.', 'Flop.'],
    turn: ['Turn. Third quarter.', 'Turn.'], river: ['River. Fourth quarter.', 'River.'], allin: ['All in. Show me the playbook.'],
    show: ['{n} with {h}. Touchdown.', '{h}. {n} scores.'], take: ['Pot to {n}. Clock runs out.', '{n} takes it.'] },
  dot: { blinds: ['Blinds in, sweeties.', 'Blinds please, hon.'], flop: ['Here comes the flop, hon.', 'Flop.'],
    turn: ['The turn, dears.', 'Turn.'], river: ['River, sweetie.', 'River.'], allin: ['All in! Show your cards, dears.'],
    show: ['{n} wins with {h}. Good for you, hon.', '{h}, sweetie. Pot to {n}.'], take: ['Pot to {n}, hon.', 'Here you go, {n}.'] },
  picky: { blinds: ['Blinds in, losers.', 'Post your blinds. Then lose.'], flop: ['Flop. Already bad for you.', 'Flop.'],
    turn: ['Turn. Still bad.', 'Turn.'], river: ['River. Read it and weep.', 'River.'], allin: ['All in. Cards up, let us see the damage.'],
    show: ['{n}, {h}. Fine. Take it.', '{h}. {n} wins. Ugh.'], take: ['Pot to {n}. Nobody wanted it.', '{n} drags it. Ugh.'] },
};
function dcall(dealer, ev, seed, vars = {}) {
  const set = (CALLS[(DEALERS[dealer] || {}).id] || CALLS.vinnie)[ev] || [];
  if (!set.length) return '';
  let h = 0;
  for (const c of `${seed}:${ev}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const t = set[h % set.length].replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ''));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const CSS = `
.che{color:var(--cz-ivory,#efe8d6);max-width:760px;margin:0 auto;overflow-x:clip;-webkit-tap-highlight-color:transparent}
.che *{box-sizing:border-box}
.che-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.25rem .75rem;padding:.2rem .25rem .45rem;
  font:500 .78rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);font-variant-numeric:tabular-nums}
.che-top b{color:var(--cz-ivory,#efe8d6);font-weight:500}
.che-snd{min-width:44px;min-height:44px;margin:-.4rem 0;border:0;background:transparent;color:var(--cz-brass-hi,#dfbd6e);cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;touch-action:manipulation}
.che-snd svg{width:20px;height:20px}.che-snd[aria-pressed="false"]{color:var(--cz-muted,#a29d8e)}
.che-wrap{position:relative;width:100%;aspect-ratio:1/1.08;margin:0 auto;contain:layout}
@media (min-width:640px){.che-wrap{aspect-ratio:2/1;max-width:700px}}
.che-layer{position:absolute;inset:0;z-index:3}
.che-flyl{z-index:8;pointer-events:none}
/* the table: leather rail, wood racetrack, lit felt, betting line */
.che-table{position:absolute;inset:11% 2% 5%;z-index:0}
@media (min-width:640px){.che-table{inset:13% 2% 5%}}
.che-rail{position:absolute;inset:0;border-radius:50%;
  background:radial-gradient(ellipse at 50% 22%,#4a3428 0%,#2a1a12 45%,#120a06 80%);
  box-shadow:inset 0 2px 1px rgba(255,236,200,.22),inset 0 -4px 8px rgba(0,0,0,.7),0 14px 30px rgba(0,0,0,.65),0 2px 0 rgba(0,0,0,.6)}
.che-rail::before{content:"";position:absolute;inset:5px;border-radius:50%;border:1px dashed rgba(255,230,190,.16)}
.che-felt{position:absolute;inset:13px;border-radius:50%;overflow:hidden;
  background:radial-gradient(ellipse at 50% 34%,#1d9a5b 0%,#13764a 38%,#0b5534 72%,#073d25 100%);
  box-shadow:0 0 0 4px #6e4320,0 0 0 5px rgba(240,199,94,.6),inset 0 0 26px 6px rgba(0,0,0,.55)}
.che-felt::before{content:"";position:absolute;inset:0;opacity:.07;
  background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='90' height='90'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='90' height='90' filter='url(%23n)' opacity='.55'/%3E%3C/svg%3E")}
.che-felt::after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse 60% 45% at 50% 38%,rgba(255,248,214,.16),rgba(255,248,214,0) 70%)}
.che-line{position:absolute;inset:16% 13% 15%;border-radius:50%;border:1.5px solid rgba(240,199,94,.28)}
.che-print{position:absolute;left:50%;bottom:9%;transform:translateX(-50%);white-space:nowrap;text-align:center;
  font:600 .56rem/1.25 'Oswald',sans-serif;letter-spacing:.34em;text-transform:uppercase;color:rgba(255,248,214,.2)}
.che-print b{display:block;font-size:.8rem;letter-spacing:.26em;color:rgba(240,199,94,.3)}
@media (max-width:639px){.che-print{display:none}}
/* the dealer at the top, the chip tray and deck in front */
.che-dl{position:absolute;left:50%;top:0;transform:translateX(-50%);z-index:2}
.che-dl .dl-frame{background:radial-gradient(ellipse at 50% 30%,rgba(255,236,179,.3),rgba(0,0,0,0) 72%)}
.che-dsay{position:absolute;left:57%;top:1.5%;z-index:9;max-width:31%;padding:.22rem .5rem;border-radius:10px 10px 10px 2px;background:#fdfcf8;color:#111;
  font:600 .66rem/1.2 'Oswald',sans-serif;letter-spacing:.03em;box-shadow:0 3px 10px rgba(0,0,0,.45);transition:opacity .4s;pointer-events:none}
.che-dsay:empty{display:none}.che-dsay.is-old{opacity:0}
@media (min-width:640px){.che-dsay{left:55.5%;max-width:15%;top:3%}}
.che-tray{position:absolute;left:50%;top:19%;transform:translate(-50%,-50%);z-index:2;width:66px;height:15px;border-radius:3px;
  background:#1a120c;box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 2px 4px rgba(0,0,0,.6);display:flex;gap:1px;padding:2px}
.che-tray i{flex:1;border-radius:2px;background:repeating-linear-gradient(90deg,var(--c) 0 2px,rgba(0,0,0,.35) 2px 3px)}
.che-deck{position:absolute;z-index:2;width:22px;transform:translate(-50%,-50%)}
.che-deck .che-card{--cw:22px;box-shadow:1px 1px 0 #ddd,2px 2px 0 #bbb,3px 3px 0 #999,3px 4px 6px rgba(0,0,0,.5)}
.che-puck{position:absolute;z-index:5;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;
  background:radial-gradient(circle at 40% 35%,#fff,#e5e7eb 60%,#9ca3af);color:#111;font:700 .7rem/22px 'Oswald',sans-serif;text-align:center;
  box-shadow:0 2px 0 #6b7280,0 3px 5px rgba(0,0,0,.6);opacity:0;pointer-events:none}
.che-puck.on{opacity:1}.che-puck.go{transition:left .7s cubic-bezier(.3,.8,.3,1),top .7s cubic-bezier(.3,.8,.3,1),opacity .3s}
/* cards */
.che-card{--cw:40px;position:relative;width:var(--cw);aspect-ratio:5/7;border-radius:calc(var(--cw)*.1);background:linear-gradient(160deg,#fff,#f1ede2);color:#111;
  box-shadow:0 1px 0 rgba(0,0,0,.25),0 3px 8px rgba(0,0,0,.45);flex:none;font-family:'Oswald',sans-serif;overflow:hidden;
  -webkit-backface-visibility:hidden;backface-visibility:hidden}
.che-card.red{color:#c8102e}
.che-card .r{position:absolute;top:4%;left:9%;font-weight:700;font-size:calc(var(--cw)*.36);line-height:1;letter-spacing:-.04em}
.che-card .u{position:absolute;top:42%;left:9%;font-size:calc(var(--cw)*.25);line-height:1}
.che-card .p{position:absolute;right:7%;bottom:3%;font-size:calc(var(--cw)*.56);line-height:1}
.che-card.back,.che-card .bk{background:radial-gradient(circle,#F0C75E 0 8%,rgba(240,199,94,0) 9%),
  repeating-linear-gradient(45deg,rgba(255,255,255,.13) 0 1.5px,rgba(255,255,255,0) 1.5px 5px),
  repeating-linear-gradient(-45deg,rgba(255,255,255,.13) 0 1.5px,rgba(255,255,255,0) 1.5px 5px),#8d1024;
  box-shadow:inset 0 0 0 calc(var(--cw)*.06) #f8f5ec,0 2px 5px rgba(0,0,0,.5)}
.che-card .bk{position:absolute;inset:0;border-radius:inherit}
.che-cw{perspective:420px;flex:none}
.che-board{position:absolute;left:50%;transform:translate(-50%,-50%);display:flex;gap:5px;--cw:clamp(36px,10.6vw,56px)}
.che-board .che-card,.che-board .che-slot{--cw:inherit}
.che-slot{width:var(--cw);aspect-ratio:5/7;border-radius:calc(var(--cw)*.1);border:1.5px solid rgba(255,248,214,.12)}
.che-burn{position:absolute;z-index:2;width:20px;transform:translate(-50%,-50%)}
.che-burn .che-cw{position:absolute;left:0;top:0}
.che-burn .che-card{--cw:20px}
/* chips: piles in real denominations, edge spots and all */
.che-pile{display:inline-flex;align-items:flex-end;gap:1px;vertical-align:bottom}
.che-col{position:relative;width:20px;height:calc(var(--n)*3px + 8px)}
.che-col i{position:absolute;left:0;width:20px;height:8px;border-radius:50%;
  background:radial-gradient(closest-side,var(--f) 50%,var(--e) 52% 60%,var(--f) 62% 76%,rgba(0,0,0,0) 78%),
    repeating-conic-gradient(var(--e) 0 13deg,var(--f) 13deg 45deg);
  box-shadow:0 2px 0 rgba(0,0,0,.38),0 2px 0 var(--f),0 3px 3px rgba(0,0,0,.35)}
.che-bet{position:absolute;z-index:4;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:1px;pointer-events:none;
  font:600 .74rem/1 'Oswald',sans-serif;color:#fff;text-shadow:0 1px 1px rgba(0,0,0,.85);white-space:nowrap;font-variant-numeric:tabular-nums}
.che-bet.won{color:var(--cz-win,#7cc48a);font-size:.82rem}
.che-pot{position:absolute;left:50%;transform:translate(-50%,-50%);z-index:3;display:flex;flex-direction:column;align-items:center;gap:2px;text-align:center;white-space:nowrap}
.che-pot .t{font:600 .92rem/1 'Oswald',sans-serif;letter-spacing:.04em;font-variant-numeric:tabular-nums;text-shadow:0 1px 1px rgba(0,0,0,.85)}
.che-pot .t b{color:var(--cz-brass-hi,#dfbd6e);font-size:1.05rem}
.che-side{font-size:.68rem;color:var(--cz-ivory,#efe8d6);opacity:.9}
.che-status{position:absolute;left:50%;transform:translateX(-50%);z-index:3;font-size:.78rem;min-height:1.1em;color:var(--cz-ivory,#efe8d6);white-space:nowrap;text-shadow:0 1px 1px rgba(0,0,0,.85)}
/* seats */
.che-seat{position:absolute;z-index:4;transform:translate(-50%,-50%);width:min(24%,108px);text-align:center;transition:opacity .25s}
.che-seat.folded,.che-seat.out{opacity:.45}
.che-av{position:relative;width:46px;height:46px;margin:0 auto;border-radius:50%;border:2px solid rgba(255,255,255,.45);
  display:flex;align-items:center;justify-content:center;font:600 .95rem 'Oswald',sans-serif;color:#f5f0e0;box-shadow:0 3px 8px rgba(0,0,0,.55)}
.che-seat.me .che-av{border-color:var(--cz-brass,#c9a24a)}
.che-seat.win .che-av{border-color:var(--cz-win,#7cc48a)}
.che-seat.turn .che-av{border-color:var(--cz-brass-hi,#dfbd6e)}
.che-ring{position:absolute;inset:-6px;width:54px;height:54px;transform:rotate(-90deg);pointer-events:none}
.che-ring .bgc{fill:none;stroke:rgba(0,0,0,.45);stroke-width:4}
.che-ring .fg{fill:none;stroke:var(--cz-win,#7cc48a);stroke-width:4;stroke-linecap:round;transition:stroke-dashoffset .2s linear,stroke .4s}
.che-ring.mid .fg{stroke:var(--cz-brass,#c9a24a)}
.che-ring.low .fg{stroke:var(--cz-loss,#e07b6e)}
.che-think{position:absolute;inset:-6px;border-radius:50%;border:3px solid rgba(201,162,74,.15);border-top-color:var(--cz-brass,#c9a24a);animation:che-spin .9s linear infinite;pointer-events:none}
@keyframes che-spin{to{transform:rotate(360deg)}}
.che-minis{position:absolute;left:62%;top:-10px;display:flex;z-index:1}
.che-minis .che-cw+.che-cw{margin-left:-7px}
.che-minis .che-card{--cw:20px;box-shadow:0 1px 3px rgba(0,0,0,.6)}
.che-minis.up{left:50%;top:-34px;transform:translateX(-50%)}
.che-minis.up-r{left:calc(100% + 4px);top:2px;transform:none}.che-minis.up-l{left:auto;right:calc(100% + 4px);top:2px;transform:none}.che-minis.up .che-card{--cw:27px}.che-minis.up .che-cw+.che-cw{margin-left:-4px}
.che-minis .che-card .p{display:none}.che-minis .che-card .u{top:46%}
.che-plate{position:relative;margin-top:3px;background:rgba(12,15,13,.9);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:2px 4px}
.che-nm{font-size:.7rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.che-stk{font:600 .8rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
.che-act{font-size:.66rem;min-height:1em;color:var(--cz-ivory,#efe8d6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 1px rgba(0,0,0,.85)}
.che-seat.win .che-act{color:var(--cz-win,#7cc48a);font-weight:600}
.che-seat.turn .che-plate{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.che-seat .lv-say{top:-12px;z-index:6}
.che-open{position:absolute;z-index:3;transform:translate(-50%,-50%);width:46px;height:46px;border-radius:50%;
  border:2px dashed rgba(255,255,255,.2);color:rgba(255,255,255,.32);font:500 .6rem/42px 'Oswald',sans-serif;text-align:center;letter-spacing:.08em;background:rgba(0,0,0,.2)}
.che-bot{position:absolute;left:-6px;bottom:-4px;padding:0 4px;height:16px;border-radius:4px;background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  color:var(--cz-brass-hi,#dfbd6e);font:500 .55rem/14px 'Oswald',sans-serif;letter-spacing:.08em;z-index:2}
.che-seat.bot .che-av{background:#2a1f0a}
/* the moves */
.che-fly{animation:che-fly var(--ms,500ms) cubic-bezier(.2,.75,.3,1) both}
@keyframes che-fly{0%{transform:translate(var(--dx),var(--dy)) rotate(var(--r,-24deg)) scale(var(--s0,.75));opacity:0}
  12%{opacity:1}100%{transform:none;opacity:1}}
.che-in{animation:che-in var(--ms,560ms) cubic-bezier(.25,.7,.3,1) both}
@keyframes che-in{0%{transform:translate(var(--dx),var(--dy)) rotate(-16deg) scale(.72);opacity:0}8%{opacity:1}
  42%,60%{transform:translate(var(--sx),0) rotate(0) scale(1);opacity:1}100%{transform:none;opacity:1}}
.che-flip{animation:che-flip ${FLIP_MS}ms ease-in-out both}
@keyframes che-flip{0%{transform:none}50%{transform:translateY(-7px) rotateY(90deg) scale(1.1)}100%{transform:none}}
.che-flip .bk{animation:che-bk ${FLIP_MS}ms linear both}
@keyframes che-bk{0%,49.9%{opacity:1}50%,100%{opacity:0}}
.che-hi{transform:translateY(-5px);box-shadow:0 0 0 2px var(--cz-brass-hi,#dfbd6e),0 6px 10px rgba(0,0,0,.5)}
.che-hi-a{animation:che-hi .5s cubic-bezier(.3,1.5,.5,1) both}
@keyframes che-hi{from{transform:none;box-shadow:0 3px 8px rgba(0,0,0,.45)}}
.che-lo{opacity:.42;transition:opacity .4s}
.che-gh{position:absolute;transform:translate(-50%,-50%);animation:che-go var(--ms,460ms) cubic-bezier(.5,0,.3,1) both}
@keyframes che-go{0%{transform:translate(-50%,-50%);opacity:1}80%{opacity:1}
  100%{transform:translate(calc(-50% + var(--tx)),calc(-50% + var(--ty))) scale(var(--s1,.85)) rotate(var(--r,0deg));opacity:0}}
.che-knock{animation:che-knock .42s ease-out}
@keyframes che-knock{0%,100%{transform:none}20%{transform:translateY(3px) scale(.97)}38%{transform:none}58%{transform:translateY(3px) scale(.97)}}
.che-bump{animation:che-bump .45s cubic-bezier(.3,1.6,.5,1)}
@keyframes che-bump{0%{transform:scale(1)}40%{transform:scale(1.12)}100%{transform:none}}
@media (prefers-reduced-motion:reduce){.che-fly,.che-in,.che-flip,.che-flip .bk,.che-gh,.che-knock,.che-bump,.che-hi-a,.che-think{animation-duration:.01s!important;animation-delay:0s!important}
  .che-puck.go{transition:none}}
.che-result{min-height:1.5em;text-align:center;font:600 1rem 'Oswald',sans-serif;letter-spacing:.03em;color:var(--cz-brass-hi,#dfbd6e);margin:.2rem 0}
.che-result.dim{opacity:.55;font-size:.85rem}
.che-me{display:flex;align-items:center;gap:.75rem;justify-content:center;min-height:96px;margin:.1rem 0 .35rem}
.che-me .che-hole{display:flex;gap:6px}
.che-me .che-card{--cw:62px}
.che-me .che-card.out{opacity:.4}
.che-peek{animation:che-peek .62s cubic-bezier(.3,.7,.3,1) both}
@keyframes che-peek{0%{transform:translateY(26px) scale(.85);opacity:0}25%{opacity:1;transform:translateY(-4px)}55%{transform:translateY(-8px) rotateY(90deg) scale(1.06)}100%{transform:none}}
.che-peek .bk{animation:che-bk .62s linear both;animation-name:che-bk55}
@keyframes che-bk55{0%,54.9%{opacity:1}55%,100%{opacity:0}}
.che-meinfo{font-size:.85rem;line-height:1.35;min-width:7.5rem}
.che-meinfo b{display:block;font:600 1.1rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
.che-bar{display:flex;flex-direction:column;gap:.45rem;padding:.55rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);
  border:1px solid var(--cz-line,rgba(233,222,193,.14));min-height:72px}
.che-row{display:flex;gap:.45rem}
.che-row>*{flex:1;min-width:0}
.che-btn{min-height:52px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px);font:600 1.02rem 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-ivory,#efe8d6);
  background:transparent;cursor:pointer;padding:0 .4rem;touch-action:manipulation}
.che-btn:active:not(:disabled){background:var(--cz-panel-2,#1a201c)}
.che-btn:disabled{opacity:.4;cursor:not-allowed}
.che-gold{background:var(--cz-brass,#c9a24a);color:#17130a;border:0}
.che-gold:active:not(:disabled){background:var(--cz-brass-lo,#a8863a)}
.che-ghost{border-color:var(--cz-line,rgba(233,222,193,.14));color:var(--cz-muted,#a29d8e);min-height:46px;font-size:.88rem}
.che-quick .che-btn{min-height:46px;font-size:.9rem;border-color:var(--cz-line,rgba(233,222,193,.14))}
.che-amt{display:flex;align-items:center;gap:.5rem}
.che-amt input[type=range]{flex:1;min-width:0;height:44px;accent-color:var(--cz-brass,#c9a24a)}
.che-amt input[type=number]{width:6.5rem;min-height:44px;background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line,rgba(233,222,193,.14));color:var(--cz-ivory,#efe8d6);
  font:500 1.05rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;text-align:center;border-radius:var(--cz-r-sm,6px)}
.che-msg{text-align:center;font-size:.92rem;color:var(--cz-ivory,#efe8d6);line-height:1.4;padding:.2rem}
.che-msg b{color:var(--cz-brass-hi,#dfbd6e)}
.che-foot{display:flex;gap:.5rem;margin-top:.5rem}
.che-foot>*{flex:1}
/* short phones (Safari's bars showing): cards, amounts and Fold / Call / Raise on screen together */
@media (max-width:480px) and (max-height:720px){
  .che-wrap{aspect-ratio:1/.9}
  .che-top{margin-bottom:0}
  .che-result{margin:0;font-size:.9rem;min-height:1.4em}
  .che-me{min-height:70px;margin:0 0 .2rem}
  .che-me .che-card{--cw:46px}
  .che-bar{flex-flow:row wrap;padding:.4rem;gap:.35rem}
  .che-bar>*{flex:1 0 100%}
  .che-bar .che-amt{flex:0 0 5.4rem}
  .che-amt input[type=range]{display:none}
  .che-amt input[type=number]{width:100%}
  .che-bar .che-quick{flex:1 0 0}
  .che-btn,.che-quick .che-btn{min-height:44px}
}
.che-lobby{text-align:center;padding:1.2rem 1rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.che-lobby h3{margin:.2rem 0 .4rem;font:600 1.4rem 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-brass-hi,#dfbd6e);text-transform:uppercase}
.che-lobby p{margin:.3rem auto .9rem;max-width:30rem;font-size:.92rem;line-height:1.45}
.che-lobby .che-btn{min-width:12rem;text-transform:uppercase}
.che-lobby .che-or{margin:1rem auto .75rem;max-width:22rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.che-bots{display:flex;justify-content:center;gap:.4rem;margin:.2rem 0 .7rem}
.che-bots button{width:48px;height:48px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);
  font:500 1.1rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;cursor:pointer;touch-action:manipulation}
.che-bots button[aria-pressed="true"]{background:var(--cz-panel-2,#1a201c);color:var(--cz-brass-hi,#dfbd6e);border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.che-lbl{font:500 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);margin-top:.25rem}
.che-lobby [data-solo-buy]{max-width:22rem;margin:0 auto .7rem}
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
const reduced = () => !!(globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

// A card: c null = face down. flip: delay (ms) of a turn-over in progress; cls/style on the card.
function cardHtml(c, { cls = '', style = '', flip = null } = {}) {
  if (c === null || c === undefined) return `<div class="che-card back ${cls}"${style ? ` style="${style}"` : ''}></div>`;
  const s = suitText(c);
  const fl = flip !== null ? ` che-flip` : '';
  const st = (flip !== null ? `animation-delay:${flip}ms;` : '') + style;
  return `<div class="che-card${isRed(c) ? ' red' : ''}${fl} ${cls}"${st ? ` style="${st}"` : ''} aria-label="${rankText(c)}${s}">` +
    `<span class="r">${rankText(c)}</span><span class="u">${s}</span><span class="p">${s}</span>` +
    (flip !== null ? `<span class="bk" style="animation-delay:${flip}ms"></span>` : '') + '</div>';
}

// A pile of chips in real denominations: up to three columns, biggest chips first.
export function pile(amount, { cols: maxCols = 3, tall = 7 } = {}) {
  const ds = chipDiscs(amount).slice().reverse();
  if (!ds.length) return '';
  const cols = [];
  for (const d of ds) {
    let c = cols.find(x => x.v === d[0]);
    if (!c) { if (cols.length === maxCols) continue; c = { v: d[0], f: d[1], e: d[2], n: 0 }; cols.push(c); }
    c.n++;
  }
  return `<span class="che-pile" aria-hidden="true">${cols.map(c => {
    const n = Math.min(c.n, tall);
    let h = `<span class="che-col" style="--n:${n}">`;
    for (let i = 0; i < n; i++) h += `<i style="bottom:${i * 3}px;--f:${c.f};--e:${c.e}"></i>`;
    return h + '</span>';
  }).join('')}</span>`;
}

// The best five of a player's seven, for lighting the winning hand (display only;
// the server already decided who won). Returns the five cards.
export function best5(cards) {
  const n = cards.length;
  if (n <= 5) return cards.slice();
  let best = null, score = -1;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const five = cards.filter((_, i) => i !== a && i !== b);
    const s = rank7(five);
    if (s > score) { score = s; best = five; }
  }
  return best;
}

/** Text for the last hand's result from my point of view. */
// "Raise to 2000" -> "Raise to 2,000" for the pop-up over the seat
export const actionText = a => String(a || '').replace(/\d{4,}/g, n => fmt(Number(n)));

export function resultText(view) {
  const lh = view && view.last_hand;
  if (!lh || !lh.winners || !lh.winners.length) return '';
  // me by seat and name: somebody else may have won this hand from the chair I just took
  const my = view.me && (view.seats || []).find(s => s.seat === view.me.seat && s.me);
  const mine = w => !!my && w.seat === my.seat && w.name === my.name;
  const name = w => (mine(w) ? 'You' : w.name);
  const pots = lh.pots || [];
  // side pots with different winners: everybody who took something, the biggest first
  if (pots.length > 1 && lh.winners.length > 1) {
    return lh.winners.map((w, i) => `${name(w)} won ${fmt(w.amount)}${!i && w.hand_name ? ` with ${w.hand_name}` : ''}`).join(' \u00b7 ');
  }
  // a pot split between two or more players is called out by name
  const split = pots.find(p => p.winners && p.winners.length > 1);
  if (split) {
    const ws = split.winners.map(s => lh.winners.find(w => w.seat === s)).filter(Boolean);
    const hn = ws[0] && ws[0].hand_name;
    return `Split pot: ${ws.map(name).join(', ')}${hn ? ` with ${hn}` : ''}`;
  }
  const w = lh.winners.find(mine) || lh.winners[0];
  return `${name(w)} won ${fmt(w.amount)}${w.hand_name ? ` with ${w.hand_name}` : ''}`;
}

// ------------------------------------------------------------- sound
// Built on the casino's synthesized set (slotsound.js, off until the player turns
// it on): chips clack, a card pitched is a short swish, a check is two knocks.
let sOut = null, sNoise = null;
function sfx(kind, inMs = 0) {
  if (!soundEnabled()) return;
  const at = Math.max(0, inMs) / 1000;
  try {
    if (kind === 'chip') { scheduleClick(at, 0.85, 0); scheduleClick(at + 0.05, 0.5, 0.12); return; }
    if (kind === 'riffle') { for (let i = 0; i < 9; i++) scheduleClick(at + i * 0.03 + Math.random() * 0.012, 0.3 + Math.random() * 0.35, 0.1); return; }
    if (kind === 'tick') { scheduleClick(at, 0.55, 0.75); return; }
    const c = unlock();
    if (!c || c.state !== 'running') return;
    if (!sOut) { sOut = c.createGain(); sOut.gain.value = 0.2; sOut.connect(c.destination); }
    if (!sNoise || sNoise.sampleRate !== c.sampleRate) {
      sNoise = c.createBuffer(1, c.sampleRate / 2, c.sampleRate);
      const d = sNoise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = c.currentTime + at;
    const env = (t0, peak, a, dcy) => {
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dcy);
      return g;
    };
    const swish = (t0, f, peak, dcy) => {
      const s = c.createBufferSource(); s.buffer = sNoise; s.playbackRate.value = 1 + Math.random() * 0.3;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(f, t0); bp.frequency.exponentialRampToValueAtTime(f * 1.8, t0 + dcy); bp.Q.value = 0.9;
      s.connect(bp).connect(env(t0, peak, 0.006, dcy)).connect(sOut); s.start(t0); s.stop(t0 + dcy + 0.05);
    };
    if (kind === 'card') swish(t, 2200, 0.7, 0.075);
    else if (kind === 'shuffle') { for (let i = 0; i < 26; i++) swish(t + i * 0.022, 3000 + Math.random() * 800, 0.18 + Math.random() * 0.12, 0.02); }
    else if (kind === 'knock') {
      for (const dt of [0, 0.12]) {
        const o = c.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(170, t + dt); o.frequency.exponentialRampToValueAtTime(70, t + dt + 0.07);
        o.connect(env(t + dt, 0.9, 0.003, 0.09)).connect(sOut); o.start(t + dt); o.stop(t + dt + 0.12);
      }
    }
  } catch { /* sound is best-effort */ }
}
const SPEAKER = on => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/>${on ? '<path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>' : '<path d="m22 9-6 6M16 9l6 6"/>'}</svg>`;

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
  let formHand = null, formUntil = 0;   // the top-up form: my bots wait up to a minute for it
  let nBots = 3;
  let lastHandSeen = undefined, lastStack = null;
  let reqSeq = 0, appliedSeq = 0;
  const keys = {};
  const fx = new Map();       // live.js anim() start times
  const nums = new Map();     // live.js rollNums() state
  let link = null, linkId = null;
  // the show
  const sched = new Map();    // beat key -> start (performance.now ms)
  let ghosts = [];            // chips and cards on their way somewhere (the fly layer)
  let gid = 0, epoch = 0;
  let holdUntil = 0;          // don't ask for the next state before the show is done
  let showUntil = 0;          // a showdown on screen: a new hand waits for it
  let pending = null, pendT = null;
  let leaving = null;         // all in and standing up: a hold till the hand is over (hold.js)
  let potHold = null;         // {hn, until, amt}: the pot before the bets land in it
  let stackHold = null;       // {hn, until, map}: winners' stacks before the push
  let shows = null;           // {hn, revealAt, hiAt, pushAt, resultAt, best, winners}
  let box = { w: 360, h: 396 };
  let stage = null, sfxLayer = null, puck = null, ro = null;
  let lastTick = -1;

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
    clearTimeout(pendT);
    leaving?.release(); leaving = null;
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('casino:seated', onSeated);
    if (link) { link.close(); link = null; linkId = null; }
    teardownTable();
  }
  function teardownTable() {
    if (sfxLayer) { sfxLayer.destroy(); sfxLayer = null; }
    if (stage) { stage.close(); stage = null; }
    if (ro) { ro.disconnect(); ro = null; }
    puck = null;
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
  // A bot thinks 1 to 2 s: poll right when it is due (never faster than 400 ms),
  // but not before the cards and chips on screen have landed (at most 6 s more).
  function nextPollMs() {
    let ms = POLL_MS;
    if (V) {
      const now = Date.now() - clockOffset;
      let due = null;
      const ta = BETTING.includes(V.phase) && V.seats && V.seats.find(z => z.seat === V.to_act);
      if (ta && ta.bot && V.turn_ends_at) due = Date.parse(V.turn_ends_at);
      else if (V.phase === 'showdown' && V.next_hand_at) due = Date.parse(V.next_hand_at);
      if (due !== null) ms = Math.max(400, Math.min(POLL_MS, due - now + 80));
      else if (V.solo && ta && ta.me && V.turn_ends_at) ms = Math.max(400, Math.min(5000, Date.parse(V.turn_ends_at) - now + 80));   // bots only: nothing moves until I do
    }
    const hold = holdUntil - performance.now();
    return hold > ms ? (V && V.solo ? hold + 30 : Math.min(hold + 30, 6000)) : ms;   // nobody else waits at a bot table
  }
  function onVis() {
    if (document.visibilityState === 'visible' && seated() && !pollTimer) poll();
  }

  // a bot table deals when it's asked: not while I'm typing a top up
  const toppingUp = () => !!(V && V.solo && buyOpen && !BETTING.includes(V.phase) && V.me && V.me.stack > 0
    && formHand === V.hand_no && Date.now() < formUntil);
  async function poll() {
    pollTimer = null;
    if (!alive()) return;
    if (busy || toppingUp()) { schedule(); return; }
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
    const now = performance.now();
    // the next hand came (or my seat is gone) while the last showdown is still on the felt: finish the show first
    if (V && now < showUntil && (v.table_id !== V.table_id || v.hand_no !== V.hand_no)) {
      pending = v;
      clearTimeout(pendT);
      pendT = setTimeout(() => { const p = pending; pending = null; if (p && alive()) { apply(p); schedule(); } }, showUntil - now + 20);
      return;
    }
    if (!v.table_id) { leaving?.release(); leaving = null; }
    if (v.balance !== undefined && v.balance !== null) casino.setBalance(v.balance);
    if (!v.table_id) {
      const was = seated();
      V = null; buyOpen = false; betCtl = null; lastHandSeen = undefined; lastStack = null;
      relink(); tellFloor();
      render();
      if (was) { casino.toast('You left the table'); casino.roundOver(); }   // a deferred stand-up finished
      return;
    }
    pending = null;
    const prev = V;
    V = v;
    relink(); tellFloor();
    if (v.server_now) clockOffset = Date.now() - Date.parse(v.server_now);
    if (keys.mode === 'table') choreograph(prev, v);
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
      buyOpen = false; betCtl = null;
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
      leaving ||= casino.hold(0, { soft: true });   // the cash-out lands when the hand ends: not before the show
      apply(r);
      return;
    }
    casino.setBalance(r.balance);
    const out = Number(r.cashed_out || 0);
    V = null; buyOpen = false; betCtl = null; lastHandSeen = undefined; lastStack = null;
    clearTimeout(pollTimer); pollTimer = null;
    relink(); tellFloor();   // off the table's channel, and off its seat count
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
      const board = lh.board || V.board || [];
      const lines = [];
      if (mine && mine.amount >= 1000) lines.push(pick(QUIPS.win));
      else if (!mine && me && me.hand_name && me.cards && category(rank7([...me.cards, ...board])) >= 2) {
        lines.push(pick(QUIPS.beat, { hand: me.hand_name }));
      } else if (!mine && total >= 2000 && lh.winners[0]) {
        lines.push(pick(QUIPS.other, { name: lh.winners[0].name, amt: fmt(lh.winners[0].amount) }));
      }
      if (stack === 0 && lastStack > 0) lines.push(pick(QUIPS.bust));
      // Picky talks (and the shell's after-round check runs: the Vegas invite and
      // throw-out play here) once the pot has been pushed on screen
      const wait = shows && shows.hn === V.hand_no ? Math.max(0, shows.resultAt - performance.now()) : 0;
      const go = () => { if (!alive()) return; lines.forEach(l => casino.say(l)); casino.roundOver(); };
      if (wait > 0) setTimeout(go, wait); else go();
    }
    lastStack = stack;
  }

  // ------------------------------------------------------------- the show
  const narrow = () => root.clientWidth < 640;
  const LAY = () => (narrow() ? NARROW : WIDE);
  const P = ([x, y]) => [x / 100 * box.w, y / 100 * box.h];
  const base = () => { const me = meSeat(); return me ? me.seat : 1; };
  const kOf = seat => (seat - base() + 6) % 6;
  const seatPt = seat => LAY().seats[kOf(seat)];
  const betPt = seat => LAY().bets[kOf(seat)];
  const cardW = () => (narrow() ? Math.min(56, Math.max(36, innerWidth * 0.106)) : 56);
  const slotPx = i => [box.w / 2 + (i - 2) * (cardW() + 5), LAY().board / 100 * box.h];
  // where a seat's little cards sit (the avatar is 46 px, the seat box about 98 px tall)
  const miniPx = (seat, j) => { const [x, y] = P(seatPt(seat)); return [x - 9 + j * 13, y - 50]; };
  const deckPx = () => P(LAY().deck);
  const dealerPx = () => [box.w / 2, box.h * 0.08];
  const potPx = () => [box.w / 2, LAY().pot / 100 * box.h];
  const puckPx = seat => { const [x, y] = P(seatPt(seat)); return [x + (x < box.w / 2 ? 32 : -32), y - 30]; };

  function at(k, t) { if (!sched.has(k)) sched.set(k, t); return sched.get(k); }
  // the delay (ms) to put on a beat's animation, or null when it's over (draw it landed)
  function beat(k, ms) {
    const t = sched.get(k);
    if (t === undefined) return null;
    const d = t - performance.now();
    return d + ms <= 0 ? null : Math.round(d);
  }
  function wakeAt(t) {
    const d = t - performance.now();
    if (d <= 0) return;
    setTimeout(() => { if (!alive()) return; epoch++; render(); }, d + 8);
  }
  // the showdown is still playing on the felt: nothing under it may tell how it ends
  const settling = () => !!(shows && V && shows.hn === V.hand_no && (V.phase === 'showdown' || V.phase === 'waiting') && performance.now() < shows.resultAt);
  // the board cards that have turned over on screen
  function boardUp() {
    const b = V.board || [], now = performance.now();
    let n = 0;
    while (n < b.length) { const f = sched.get(`${V.hand_no}:f${n}`); if (f !== undefined && now < f + FLIP_MS - 20) break; n++; }
    return b.slice(0, n);
  }
  const later = (t, fn) => { const d = t - performance.now(); if (d <= 0) fn(); else setTimeout(() => { if (alive()) fn(); }, d); };
  const hold = t => { holdUntil = Math.max(holdUntil, t); };
  const center = v => Math.max(0, Number(v.pot_total || 0) - (v.seats || []).reduce((s, z) => s + Number(z.bet || 0), 0));
  function ghost(x, y, html, { t, ms, tx, ty, s1 = 0.85, r = 0 }) {
    ghosts.push({ id: ++gid, x, y, html, t, ms, tx, ty, s1, r });
  }
  function talk(t, text) { if (text) later(t, () => stage && stage.say(text)); }
  const dealer = () => (stage ? stage.id : 0);

  // A dealer change only between hands, on the server clock (the same dealer on every phone).
  function shiftDealer(force) {
    if (!stage || !V) return;
    const want = dealerAt(V.table_id, Date.now() - clockOffset);
    if (stage.id < 0) { stage.set(want); return; }
    if (want !== stage.id && force) {
      const from = stage.id;
      stage.set(want, { handoff: true });
      stage.say(handoffText(from, want));
    }
  }

  function choreograph(p, v) {
    const now = performance.now();
    if (sched.size > 600) for (const k of sched.keys()) if (!k.startsWith(`${v.hand_no}:`)) sched.delete(k);
    if (!p || p.table_id !== v.table_id || reduced()) { shiftDealer(false); return; }
    const hn = v.hand_no;
    if (hn !== p.hand_no) { newHand(p, v, now); return; }
    const ps = STREET[p.phase] ?? 0, vs = STREET[v.phase] ?? 0;
    const bySeat = new Map((p.seats || []).map(s => [s.seat, s]));
    // moves inside the street: chips pushed out, a knock, cards to the muck
    for (const s of v.seats || []) {
      const o = bySeat.get(s.seat);
      if (!o) continue;
      if (vs === ps && s.bet > o.bet) sfx('chip');
      if (s.last_action !== o.last_action && /^Check/.test(s.last_action || '') && vs === ps) sfx('knock');
      if (s.folded && !o.folded && s.in_hand) {
        const [mx, my] = miniPx(s.seat, 0), [dx, dy] = dealerPx();
        ghost(mx + 6, my, `${cardHtml(null, { style: '--cw:20px' })}`, { t: now, ms: 520, tx: dx - mx, ty: dy - my, s1: 0.6, r: 40 });
        sfx('card');
      }
    }
    let t = now;
    if (vs > ps) {
      // the street is over: every bet slides into the pot
      const bets = BETTING.includes(p.phase) ? (p.seats || []).filter(s => s.bet > 0) : [];
      if (bets.length) {
        const [px0, py0] = potPx();
        bets.forEach((s, i) => {
          const [bx, by] = P(betPt(s.seat));
          ghost(bx, by, pile(s.bet), { t: t + i * 50, ms: GATHER_MS, tx: px0 - bx, ty: py0 - 12 - by, s1: 0.9 });
        });
        sfx('riffle', 120);
        t += GATHER_MS + 50 * (bets.length - 1) + 60;
      }
      potHold = { hn, until: t, amt: center(p) };
      wakeAt(t);
    }
    const pb = (p.board || []).length, nb = (v.board || []).length;
    const showdown = vs === 4 && ps < 4;
    const lh = v.last_hand && v.last_hand.hand_no === hn ? v.last_hand : null;
    const shownSeats = showdown ? (v.seats || []).filter(s => s.hand_name && s.cards) : [];
    let revealAt = null;
    const reveal = () => {
      revealAt = t;
      const order = shownSeats.slice().sort((a, b) => ((a.seat - v.button + 5) % 6) - ((b.seat - v.button + 5) % 6));
      order.forEach((s, i) => { at(`${hn}:rv${s.seat}`, t + i * SHOW_GAP); sfx('card', t + i * SHOW_GAP - now); });
      t += order.length * SHOW_GAP + FLIP_MS;
    };
    // all in before the river: the hands are turned up, then the board runs out
    if (showdown && shownSeats.length >= 2 && nb > pb) {
      talk(t, dcall(dealer(), 'allin', `${v.table_id}:${hn}`));
      reveal();
      t += 300;
    }
    // the streets: burn, then the cards
    const runout = showdown && nb > pb;
    for (let i = pb; i < nb;) {
      const n = i === 0 ? Math.min(3, nb) : 1;
      const burnNo = i === 0 ? 1 : i - 1;
      at(`${hn}:burn${burnNo}`, t);
      sfx('card', t - now);
      stage && stage.deal([t - now]);
      t += BURN_MS;
      const ms = n === 3 ? FLOP_MS : CARD_IN_MS;
      for (let j = 0; j < n; j++) {
        at(`${hn}:b${i + j}`, t + j * 90);
        sfx('card', t + j * 90 - now);
        at(`${hn}:f${i + j}`, t + ms + j * PACE.CARD_MS);
      }
      stage && stage.deal([...Array(n)].map((_, j) => t + j * 90 - now));
      const ev = i === 0 ? 'flop' : i === 3 ? 'turn' : 'river';
      talk(t + ms, dcall(dealer(), ev, `${v.table_id}:${hn}:${i}`));
      t += ms + (n - 1) * PACE.CARD_MS + FLIP_MS;
      wakeAt(t);
      if (runout && i + n < nb) t += 650;   // a run-out breathes between streets
      i += n;
    }
    if (showdown && lh) {
      const winners = (v.seats || []).filter(s => Number(s.won) > 0);
      let hiAt = null;
      let best = new Set();
      if (lh.shown && shownSeats.length) {
        if (revealAt === null) { t += 150; reveal(); }
        hiAt = t + 120;
        const w = winners.find(s => s.cards) || null;
        if (w && v.board && v.board.length) best = new Set(best5([...w.cards, ...v.board]));
        wakeAt(hiAt);
        talk(hiAt, dcall(dealer(), 'show', `${v.table_id}:${hn}`, { n: w ? (w.me ? 'you' : w.name) : '', h: w ? w.hand_name : '' }));
        t = hiAt + 900;
      } else {
        const w = winners[0];
        talk(t, dcall(dealer(), 'take', `${v.table_id}:${hn}`, { n: w ? (w.me ? 'you' : w.name) : '' }));
        t += 200;
      }
      const pushAt = t;
      winners.forEach(() => sfx('riffle', pushAt - now));
      wakeAt(pushAt);
      wakeAt(pushAt + PUSH_MS);
      stackHold = { hn, until: pushAt + PUSH_MS, map: new Map(winners.map(s => [s.seat, Number(s.stack) - Number(s.won)])) };
      shows = { hn, hiAt, pushAt, resultAt: pushAt + PUSH_MS * 0.6, best, winners: new Set(winners.map(s => s.seat)) };
      // coins jump at the winner's spot when the pot lands
      later(pushAt + PUSH_MS - 60, () => {
        if (!sfxLayer || !V || V.hand_no !== hn) return;
        for (const s of winners) {
          const [x, y] = P(betPt(s.seat));
          if (s.me) {
            const n = Math.min(26, 6 + Math.round(Number(s.won) / 250));
            sfxLayer.burst('coin', x, y, n, { speed: 420, spread: Math.PI * 0.9, ground: y + 26, life: 1.6, scale: 0.8 });
            sfxLayer.burst('spark', x, y, 18, { speed: 380, spread: Math.PI * 2 });
          } else sfxLayer.burst('glint', x, y - 8, 5, { scale: 0.8 });
        }
      });
      t = pushAt + PUSH_MS;
      showUntil = t + 1300;
      hold(showUntil);
      wakeAt(shows.resultAt);
    }
    hold(t);
  }

  function newHand(p, v, now) {
    const hn = v.hand_no;
    let t = now;
    // the dealer pulls the last board and the cards in
    const pbd = p.board || [];
    if (pbd.length) {
      const [dx, dy] = dealerPx();
      pbd.forEach((c, i) => {
        const [x, y] = slotPx(i);
        ghost(x, y, cardHtml(c, { style: `--cw:${cardW()}px` }), { t: t + i * 40, ms: 420, tx: dx - x, ty: dy - y, s1: 0.5, r: -30 });
      });
      t += 380;
    }
    shiftDealer(true);
    stackHold = null; potHold = null;
    sfx('shuffle', t - now);
    t += 380;                 // the button slides over meanwhile (CSS transition)
    // the blinds go in
    const posted = (v.seats || []).filter(s => s.in_hand && s.bet > 0).sort((a, b) => a.bet - b.bet);
    posted.forEach((s, i) => { at(`${hn}:preflop:bet${s.seat}:${s.bet}`, t + i * 160); sfx('chip', t + i * 160 - now); });
    talk(t, dcall(dealer(), 'blinds', `${v.table_id}:${hn}`));
    t += posted.length * 160 + 260;
    // two rounds of hole cards, one at a time, clockwise from the small blind
    const order = (v.seats || []).filter(s => s.in_hand)
      .sort((a, b) => ((a.seat - (v.button || 0) + 5) % 6) - ((b.seat - (v.button || 0) + 5) % 6));
    const delays = [];
    let mine = null;
    for (let j = 0; j < 2; j++) {
      order.forEach((s, i) => {
        const tt = t + (j * order.length + i) * DEAL_GAP;
        at(`${hn}:d${s.seat}:${j}`, tt);
        sfx('card', tt - now);
        delays.push(tt - now);
        if (s.me && j === 1) mine = tt;
      });
    }
    stage && stage.deal(delays);
    if (mine !== null) at(`${hn}:peek`, mine + PITCH_MS + 120);
    t += order.length * 2 * DEAL_GAP + PITCH_MS;
    wakeAt(t);
    hold(t);
  }

  // ------------------------------------------------------------- render
  function region(name, html, key) {
    if (keys[name] === key) return false;
    keys[name] = key;
    const node = root.querySelector(`[data-r="${name}"]`);
    if (node) node.innerHTML = html;
    return true;
  }

  function buildTable() {
    teardownTable();
    root.innerHTML = `<div data-r="top"></div>
      <div class="che-wrap">
        <div class="che-table" aria-hidden="true"><div class="che-rail"></div><div class="che-felt"><div class="che-line"></div>
          <div class="che-print"><b>Picky's Losers</b>No limit hold'em</div></div></div>
        <div class="che-dl" data-testid="holdem-dealer"></div>
        <div class="che-dsay" data-testid="holdem-dealer-says" aria-live="polite"></div>
        <div class="che-tray" aria-hidden="true">${['#0ea5e9', '#db2777', '#9a3412', '#eab308', '#7c3aed', '#111827', '#15803d', '#dc2626', '#f8fafc']
          .map(c => `<i style="--c:${c}"></i>`).join('')}</div>
        <div class="che-deck" aria-hidden="true">${cardHtml(null)}</div>
        <div class="che-layer" data-r="felt"></div>
        <div class="che-layer che-flyl" data-r="fly"></div>
        <div class="che-puck" aria-hidden="true">D</div>
      </div>
      <div class="che-result" data-r="result" data-testid="holdem-result" aria-live="polite"></div>
      <div data-r="me"></div><div class="che-bar" data-r="bar"></div><div class="che-foot" data-r="foot"></div>`;
    const wrap = root.querySelector('.che-wrap');
    const r = wrap.getBoundingClientRect();
    if (r.width) box = { w: r.width, h: r.height };
    stage = dealerStage(root.querySelector('.che-dl'), root.querySelector('.che-dsay'));
    sfxLayer = new FX(wrap, { z: 9, max: 160, size: { width: box.w, height: box.h } });
    puck = root.querySelector('.che-puck');
    ro = globalThis.ResizeObserver ? new ResizeObserver(es => {
      const c = es[es.length - 1].contentRect;
      if (Math.abs(c.width - box.w) > 1 || Math.abs(c.height - box.h) > 1) { box = { w: c.width, h: c.height }; if (alive() && seated()) render(true); }
    }) : null;
    ro?.observe(wrap);
    shiftDealer(false);
  }

  function render(force) {
    if (!alive()) return;
    if (force) for (const k of Object.keys(keys)) if (k !== 'mode') keys[k] = null;
    if (!seated()) {
      if (keys.mode !== 'lobby') {
        teardownTable();
        keys.mode = 'lobby';
        for (const k of Object.keys(keys)) if (k !== 'mode') keys[k] = null;
        root.innerHTML = `
          <div class="che-lobby">
            <h3>Picky's Hold'em</h3>
            <p>No-limit Texas Hold'em. Blinds 10/20. Everybody buys in for 400 to 10,000,
               whatever room they're in. You get ${TURN_SECONDS} seconds a turn,
               then Picky checks or folds for you.</p>
            <div class="che-lbl">Play my bots</div>
            <div class="che-bots" role="group" aria-label="How many bots">${[1, 2, 3, 4, 5].map(n =>
              `<button type="button" data-bots="${n}" aria-pressed="${n === nBots}" data-testid="holdem-bots-${n}">${n}</button>`).join('')}</div>
            <div data-solo-buy></div>
            <button type="button" class="che-btn che-gold" data-a="solo" data-testid="holdem-solo">Deal me in</button>
            <div class="che-or"></div>
            <p>Or sit with the other losers, up to 6 at a table.</p>
            <button type="button" class="che-btn" data-a="join" data-testid="holdem-join">Join a table</button>
          </div>`;
        soloCtl = casino.betInput(root.querySelector('[data-solo-buy]'),
          { min: 400, initial: Math.max(400, Math.min(2000, Math.floor(casino.balance()))), testid: 'holdem-solo-buyin', noCap: true, rebet: false, max: 10000 });
      }
      root.querySelectorAll('[data-testid="holdem-join"],[data-testid="holdem-solo"]').forEach(b => { b.disabled = busy; });
      return;
    }
    if (keys.mode !== 'table') {
      keys.mode = 'table';
      for (const k of Object.keys(keys)) if (k !== 'mode') keys[k] = null;
      buildTable();
      casino.intoView?.(root);   // my cards and Fold / Call / Raise on one screen with the felt
      // sat down to a fresh hand: deal it on screen
      if (V.phase === 'preflop' && !(V.board || []).length && Number(V.pot_total) <= 30 && !reduced()) newHand({ board: [] }, V, performance.now());
    }
    root.dataset.phase = V.phase;
    renderTop(); renderFelt(); renderFly(); renderPuck(); renderResult(); renderMe(); renderBar(); renderFoot();
    updateClock();
    if (!ticker) ticker = setInterval(() => { if (alive()) updateClock(); }, 200);
  }

  function renderTop() {
    const n = V.seats.length;
    const on = soundEnabled();
    region('top', `<div class="che-top">
        <span>Table <b data-testid="holdem-table-id">${V.table_id}</b></span>
        <span>${V.solo ? `<b data-testid="holdem-seat-count">${n - 1}</b> bot${n === 2 ? '' : 's'}` : `<b data-testid="holdem-seat-count">${n}</b> seated`}</span>
        <span>Hand <b data-testid="holdem-hand-no">${V.hand_no}</b></span>
        <span>Blinds <b>${V.blinds ? V.blinds.join('/') : '10/20'}</b></span>
        <button type="button" class="che-snd" data-a="snd" aria-pressed="${on}" aria-label="Table sound ${on ? 'on' : 'off'}" data-testid="holdem-sound">${SPEAKER(on)}</button></div>`,
      [V.table_id, n, V.hand_no, V.solo, on].join('|'));
  }

  function renderPuck() {
    if (!puck) return;
    const L = LAY();
    const deck = root.querySelector('.che-deck'), tray = root.querySelector('.che-tray');
    if (deck) { deck.style.left = `${L.deck[0]}%`; deck.style.top = `${L.deck[1]}%`; }
    if (tray) tray.style.top = `${L.tray}%`;
    const on = V.button && V.hand_no > 0 && V.seats.some(s => s.seat === V.button);
    puck.classList.toggle('on', !!on);
    if (!on) return;
    const [x, y] = puckPx(V.button);
    puck.style.left = `${x.toFixed(1)}px`; puck.style.top = `${y.toFixed(1)}px`;
    if (!puck.classList.contains('go')) requestAnimationFrame(() => puck && puck.classList.add('go'));
  }

  function renderFelt() {
    const now = performance.now();
    const hn = V.hand_no;
    const L = LAY();
    const betting = BETTING.includes(V.phase);
    const showing = V.phase === 'showdown' || V.phase === 'waiting';
    const sh = shows && shows.hn === hn && showing ? shows : null;
    const pushed = !sh || now >= sh.pushAt;
    const lit = sh && sh.hiAt !== null && now >= sh.hiAt;
    const key = JSON.stringify([V.phase, hn, V.board, V.pots, V.pot_total, V.to_act, V.seats, V.last_hand && V.last_hand.hand_no,
      epoch, narrow(), Math.round(box.w), Math.round(box.h)]);
    if (keys.felt === key) return;
    if (fx.size > 300) fx.clear();
    const [dkx, dky] = deckPx();
    let h = '';
    const taken = new Set(V.seats.map(s => s.seat));
    for (let seat = 1; seat <= 6; seat++) {
      const k = kOf(seat);
      const [x, y] = L.seats[k];
      const s = V.seats.find(z => z.seat === seat);
      if (!taken.has(seat)) { if (!V.solo) h += `<div class="che-open" style="left:${x}%;top:${y}%">OPEN</div>`; continue; }
      const win = showing && s.won > 0 && pushed;
      const cls = ['che-seat', s.me && 'me', s.bot && 'bot', s.folded && s.in_hand && 'folded', (s.sitting_out || (!s.in_hand && hn > 0)) && 'out',
        win && 'win', betting && V.to_act === seat && 'turn'].filter(Boolean).join(' ');
      // the two cards in front of the seat: pitched in from the deck, turned up at a showdown
      let minis = '';
      if (s.in_hand && !s.folded && hn > 0) {
        const up = showing && s.cards && s.hand_name;
        const rv = up ? beat(`${hn}:rv${seat}`, FLIP_MS + 120) : null;
        // shown cards sit above the seat, or beside it for the seats along the top rail
        const side = up && y < 40 ? (x < 50 ? ' up-r' : ' up-l') : '';
        minis = `<div class="che-minis${up ? ' up' : ''}${side}">${[0, 1].map(j => {
          const d = beat(`${hn}:d${seat}:${j}`, PITCH_MS);
          let w = '<div class="che-cw"';
          if (d !== null) {
            const [mx, my] = miniPx(seat, j);
            w = `<div class="che-cw che-fly" style="--dx:${(dkx - mx).toFixed(0)}px;--dy:${(dky - my).toFixed(0)}px;--ms:${PITCH_MS}ms;--r:-160deg;--s0:.8;animation-delay:${d}ms"`;
          }
          let c;
          if (up) {
            const hi = lit && sh.winners.has(seat) && sh.best.has(s.cards[j]);
            c = cardHtml(s.cards[j], { flip: rv !== null ? rv + j * 120 : null, cls: hi ? `che-hi ${anim(fx, `${hn}:hi${seat}:${j}`, 'che-hi-a', 500).cls}` : '' });
          } else c = cardHtml(null);
          return `${w}>${c}</div>`;
        }).join('')}</div>`;
      }
      let act = '';
      const revealed = !sh || sh.hiAt === null || now >= sh.hiAt;
      if (showing && s.won > 0 && pushed) act = `+${fmt(s.won)}${s.hand_name ? ` ${esc(s.hand_name)}` : ''}`;
      else if (showing && s.hand_name && revealed) act = esc(s.hand_name);
      else if (s.sitting_out) act = 'Sitting out';
      else if (!s.in_hand && hn > 0 && betting) act = 'Next hand';
      else if (s.allin && s.in_hand) act = 'All in';
      else if (s.last_action && !showing) act = esc(s.last_action);
      const turn = betting && V.to_act === seat;
      const ring = turn && !s.bot
        ? '<svg class="che-ring" viewBox="0 0 54 54"><circle class="bgc" cx="27" cy="27" r="24"/><circle class="fg" cx="27" cy="27" r="24" stroke-dasharray="150.8" stroke-dashoffset="0"/></svg>'
        : turn ? '<span class="che-think" aria-hidden="true"></span>' : '';
      // the move this seat just made, popping up for a moment (a check knocks the table)
      let say = '', knock = '';
      if (s.last_action && betting) {
        const f = anim(fx, `${hn}:${V.phase}:${seat}:${s.last_action}`, 'lv-say', 1800);
        if (f.cls) say = `<span class="${f.cls}${/^(Raise|Bet|All in)/.test(s.last_action) ? ' lv-up' : /^Fold/.test(s.last_action) ? ' lv-bad' : ''}" style="${f.style}" data-testid="holdem-seat-act">${esc(actionText(s.last_action))}</span>`;
        if (/^Check/.test(s.last_action)) knock = anim(fx, `${hn}:${V.phase}:${seat}:knock`, 'che-knock', 420).cls;
      }
      const held = stackHold && stackHold.hn === hn && now < stackHold.until && stackHold.map.has(seat) ? stackHold.map.get(seat) : s.stack;
      h += `<div class="${cls}" style="left:${x}%;top:${y}%" data-seat="${seat}" data-testid="holdem-seat" data-name="${esc(s.name)}">${say}
          <div class="che-av lv-face ${knock}" style="--hue:${hueOf(s.name)}">${esc(initials(s.name))}${ring}${s.bot ? '<span class="che-bot">BOT</span>' : ''}${minis}</div>
          <div class="che-plate"><div class="che-nm">${s.me ? 'You' : plate(s.name)}</div><div class="che-stk" data-roll="h${seat}:${esc(s.name)}" data-v="${held}">${fmt(held)}</div></div>
          <div class="che-act">${act}</div></div>`;
      const [bx, by] = L.bets[k];
      if (betting && s.bet > 0) {
        // pushed out from the stack, and left in front of the seat until the street ends
        const bk = `${hn}:${V.phase}:bet${seat}:${s.bet}`;
        at(bk, now);
        const d = beat(bk, SLIDE_MS);
        const [sx, sy] = P([x, y]), [bpx, bpy] = P([bx, by]);
        const st = d !== null ? ` class="che-fly" style="--dx:${(sx - bpx).toFixed(0)}px;--dy:${(sy - 20 - bpy).toFixed(0)}px;--ms:${SLIDE_MS}ms;--r:0deg;--s0:.9;animation-delay:${d}ms"` : '';
        h += `<div class="che-bet" style="left:${bx}%;top:${by}%" data-testid="holdem-seat-bet" data-seat="${seat}" data-bet="${s.bet}"><span${st}>${pile(s.bet)}</span>${fmt(s.bet)}</div>`;
      }
      if (showing && s.won > 0) {
        // the pot pushed over to the winner
        if (sh) at(`${hn}:push`, sh.pushAt);
        const pd = beat(`${hn}:push`, PUSH_MS);
        const [ppx, ppy] = potPx(), [bpx, bpy] = P([bx, by]);
        const st = pd !== null ? ` class="che-fly" style="--dx:${(ppx - bpx).toFixed(0)}px;--dy:${(ppy - bpy).toFixed(0)}px;--ms:${PUSH_MS}ms;--r:0deg;--s0:1;animation-delay:${pd}ms"` : '';
        h += `<div class="che-bet won" style="left:${bx}%;top:${by}%" data-testid="holdem-seat-won"><span${st}>${pile(s.won, { tall: 9 })}</span><span${st}>+${fmt(s.won)}</span></div>`;
      }
    }
    // the board: burn, then each card out from the deck and turned over
    const board = V.board || [];
    let bh = '';
    const cw = cardW();
    const [s0x] = slotPx(0);
    for (let i = 0; i < 5; i++) {
      if (i >= board.length) { bh += '<div class="che-slot"></div>'; continue; }
      const flop = i < 3;
      const d = beat(`${hn}:b${i}`, flop ? FLOP_MS : CARD_IN_MS);
      const f = beat(`${hn}:f${i}`, FLIP_MS);
      const [sx, sy] = slotPx(i);
      const wst = d !== null ? ` che-in" style="--dx:${(dkx - sx).toFixed(0)}px;--dy:${(dky - sy).toFixed(0)}px;--sx:${flop ? (s0x - sx).toFixed(0) : 0}px;--ms:${flop ? FLOP_MS : CARD_IN_MS}ms;animation-delay:${d}ms` : '';
      let cls = '';
      if (lit) {
        if (sh.best.size && sh.best.has(board[i])) cls = `che-hi ${anim(fx, `${hn}:hib${i}`, 'che-hi-a', 500).cls}`;
        else if (sh.best.size) cls = 'che-lo';
      }
      bh += `<div class="che-cw${wst}">${cardHtml(board[i], { flip: f, cls })}</div>`;
    }
    h += `<div class="che-board" style="top:${L.board}%;--cw:${cw.toFixed(1)}px">${bh}</div>`;
    // burn cards, face down by the deck
    const burns = board.length >= 5 ? 3 : board.length === 4 ? 2 : board.length >= 3 ? 1 : 0;
    if (burns) {
      const [bx, by] = L.burn;
      const [bpx, bpy] = P([bx, by]);
      let bb = '';
      for (let k = 1; k <= burns; k++) {
        const d = beat(`${hn}:burn${k}`, BURN_MS);
        const tr = `transform:translate(${(k - 1) * 3}px,${-(k - 1) * 2}px) rotate(${(k * 9) - 14}deg)`;
        const inner = d !== null
          ? `<div class="che-fly" style="--dx:${(dkx - bpx - (k - 1) * 3).toFixed(0)}px;--dy:${(dky - bpy).toFixed(0)}px;--ms:${BURN_MS}ms;--r:30deg;--s0:1;animation-delay:${d}ms">${cardHtml(null)}</div>`
          : cardHtml(null);
        bb += `<div class="che-cw" style="${tr}">${inner}</div>`;
      }
      h += `<div class="che-burn" style="left:${bx}%;top:${by}%" aria-hidden="true">${bb}</div>`;
    }
    // the pot in the middle: what's been gathered (bets in front of the seats are not in it yet)
    const pots = V.pots || [];
    let amt = betting ? center(V) : (pushed ? 0 : Number(V.pot_total || 0));
    if (potHold && potHold.hn === hn && now < potHold.until) amt = potHold.amt;
    let potLine = '';
    if (betting) {
      potLine = V.pot_total > 0 ? `Pot <b>${fmt(V.pot_total)}</b>` : '';
      if (pots.length > 1) potLine += `<div class="che-side">${pots.map((p, i) => `${i ? 'Side' : 'Main'} ${fmt(p.amount)}`).join(' &middot; ')}</div>`;
    } else if (V.pot_total > 0 && !pushed) {
      potLine = `Pot <b>${fmt(V.pot_total)}</b>`;
    }
    const bump = potHold && potHold.hn === hn && now >= potHold.until && amt > 0 ? anim(fx, `${hn}:${V.phase}:potbump`, 'che-bump', 450).cls : '';
    h += `<div class="che-pot" style="top:${L.pot}%"><div class="${bump}">${amt > 0 ? pile(amt, { cols: 4, tall: 8 }) : ''}</div><div class="t">${potLine}</div></div>`;
    if (!narrow()) {
      let status = '';
      if (betting) {
        const ta = V.seats.find(z => z.seat === V.to_act);
        status = ta ? (ta.me ? 'Your turn' : ta.bot ? `${esc(ta.name)} is thinking<span class="lv-dots"></span>` : `Waiting for ${esc(ta.name)}<span class="lv-dots"></span>`) : '';
      } else if (V.seats.filter(s => s.stack > 0 && !s.sitting_out).length < 2) {
        status = 'Waiting for another loser with chips';
      }
      h += `<div class="che-status" style="top:${L.pot + 10}%">${status}</div>`;
    }
    region('felt', h, key);
    rollNums(root, nums);   // stacks count up / down as pots move
  }

  function renderFly() {
    const now = performance.now();
    ghosts = ghosts.filter(g => g.t + g.ms > now);
    const key = ghosts.map(g => g.id).join(',') + `|${Math.round(box.w)}`;
    if (keys.fly === key) return;
    region('fly', ghosts.map(g => `<div class="che-gh" style="left:${g.x.toFixed(0)}px;top:${g.y.toFixed(0)}px;--tx:${g.tx.toFixed(0)}px;--ty:${g.ty.toFixed(0)}px;--ms:${g.ms}ms;--s1:${g.s1};--r:${g.r}deg;animation-delay:${Math.round(g.t - now)}ms">${g.html}</div>`).join(''), key);
  }

  function renderResult() {
    const sh = shows && shows.hn === V.hand_no && (V.phase === 'showdown' || V.phase === 'waiting') ? shows : null;
    const t = sh && performance.now() < sh.resultAt ? '' : resultText(V);
    region('result', esc(t), t);
    const node = root.querySelector('[data-r="result"]');
    if (node) node.classList.toggle('dim', BETTING.includes(V.phase));
  }

  function renderMe() {
    const me = meSeat();
    const cards = me && me.cards;
    const label = cards ? describeFull([...cards, ...boardUp()]) : '';
    const sh = shows && shows.hn === V.hand_no && V.phase === 'showdown' ? shows : null;
    const lit = !!(sh && sh.hiAt !== null && performance.now() >= sh.hiAt && sh.winners.has(me && me.seat));
    // my stack waits for the pot to land, like the plate on the felt
    const myStack = me && stackHold && stackHold.hn === V.hand_no && performance.now() < stackHold.until && stackHold.map.has(me.seat) ? stackHold.map.get(me.seat) : (me ? me.stack : 0);
    const key = JSON.stringify([cards, label, myStack, me && me.folded, V.me && V.me.sitting_out, V.hand_no, lit, epoch]);
    let h;
    if (cards) {
      const out = me.folded ? 'out' : '';
      const pk = beat(`${V.hand_no}:peek`, 620 + 120);
      h = `<div class="che-me"><div class="che-hole">${cards.map((c, j) => {
        const hi = lit && sh.best.has(c) ? `che-hi ${anim(fx, `${V.hand_no}:mehi${j}`, 'che-hi-a', 500).cls}` : '';
        if (pk === null) return `<div class="che-cw">${cardHtml(c, { cls: `${out} ${hi}` })}</div>`;
        return `<div class="che-cw"><div class="che-card${isRed(c) ? ' red' : ''} che-peek ${out}" style="animation-delay:${pk + j * 120}ms" aria-label="${rankText(c)}${suitText(c)}">`
          + `<span class="r">${rankText(c)}</span><span class="u">${suitText(c)}</span><span class="p">${suitText(c)}</span>`
          + `<span class="bk" style="animation-delay:${pk + j * 120}ms"></span></div></div>`;
      }).join('')}</div>
        <div class="che-meinfo">${me.folded ? '<b>Folded</b>' : `<b>${esc(label)}</b>`}Stack ${fmt(myStack)}</div></div>`;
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
    if (me && me.in_hand && !me.folded && settling()) {
      const lh = V.last_hand;
      region('bar', `<div class="che-msg">${lh && lh.shown === false ? 'Everybody folded.' : me.allin ? 'All in. Dealing it out.' : 'Showdown.'}</div>`, `settling|${me.allin}`);
      return;
    }
    if (V.me && V.me.leaving && !betting) {
      region('bar', '<div class="che-msg">That was your last hand. Cashing you out.</div>', 'leaving');
      return;
    }
    const needChips = me && me.stack === 0 && !(betting && me.in_hand && !me.folded);
    if (needChips) buyOpen = true;
    else if (me && me.stack >= 10000) buyOpen = false;
    const canTopUp = me && !(betting && me.in_hand) && me.stack < 10000;

    if (buyOpen && canTopUp) {
      const key = `buy|${me.stack}|${busy}`;
      if (keys.bar === key) return;
      const max = 10000 - me.stack;
      if (formHand !== V.hand_no) { formHand = V.hand_no; formUntil = Date.now() + 60000; }
      const typed = betCtl ? betCtl.value : 0;   // a hand came in between, or the server said no: their amount stays
      region('bar', `<div class="che-msg">${me.stack === 0 ? 'Buy in to play: <b>400</b> to <b>10,000</b>.' : `Top up to as much as <b>10,000</b> on the table (you have ${fmt(me.stack)}).`}</div>
        <div data-buy></div>
        <div class="che-row"><button type="button" class="che-btn che-gold" data-a="buy" data-testid="holdem-buyin-go"${busy ? ' disabled' : ''}>${me.stack === 0 ? 'Buy in' : 'Top up'}</button>
        ${me.stack > 0 ? '<button type="button" class="che-btn che-ghost" data-a="buy-cancel">Not now</button>' : ''}</div>`, key);
      const slot = root.querySelector('[data-buy]');
      const min = me.stack === 0 ? 400 : 1;
      betCtl = casino.betInput(slot, { min, initial: Math.max(min, Math.min(typed || (me.stack === 0 ? 2000 : max), max, Math.floor(casino.balance()))), testid: 'holdem-buyin', noCap: true, rebet: false, max });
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
        h += `<div class="che-amt"><input type="range" min="${can.min}" max="${can.max}" step="20" value="${raiseTo}" aria-label="Raise amount">
              <input type="number" inputmode="numeric" min="${can.min}" max="${can.max}" value="${raiseTo}" data-testid="holdem-amount" aria-label="Raise to"></div>
          <div class="che-row che-quick">
            <button type="button" class="che-btn" data-q="${qs.half}"${d}>1/2 Pot</button>
            <button type="button" class="che-btn" data-q="${qs.pot}"${d}>Pot</button>
            <button type="button" class="che-btn" data-q="${can.max}" data-testid="holdem-allin"${d}>All in</button></div>`;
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
    } else if (V.seats.filter(s => s.stack > 0 && !s.sitting_out).length < 2) {
      key = 'alone';
      msg = '<div class="che-msg">Waiting for another loser with chips.</div>';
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
    const showing = settling() && me && me.in_hand && !me.folded;
    const inHand = betting && me && me.in_hand;
    // tapped during a hand, the form comes up when it's over
    const canTopUp = me && me.stack > 0 && me.stack < 10000 && !leaving && !showing && (inHand || !buyOpen);
    const label = leaving ? 'Leaving after this hand'
      : live ? (me.allin ? 'Stand up after this hand' : 'Fold and stand up') : `Stand up${me && me.stack > 0 && !showing ? ` (${fmt(me.stack)})` : ''}`;
    const key = `${label}|${canTopUp}|${inHand && buyOpen}|${busy}`;
    region('foot', `${canTopUp ? `<button type="button" class="che-btn che-ghost" data-a="topup" aria-pressed="${!!(inHand && buyOpen)}" data-testid="holdem-topup"${busy ? ' disabled' : ''}>${inHand && buyOpen ? 'Top up after this hand' : 'Top up'}</button>` : ''}
      <button type="button" class="che-btn che-ghost" data-a="stand" data-testid="holdem-stand"${busy ? ' disabled' : ''}
        title="Cash out and leave">${label}</button>`, key);
  }

  // the action clock: green, then gold at half, red and ticking at the end
  function updateClock() {
    if (!V || !V.turn_ends_at || !BETTING.includes(V.phase)) return;
    const left = Math.max(0, Date.parse(V.turn_ends_at) - (Date.now() - clockOffset));
    const frac = Math.min(1, left / (TURN_SECONDS * 1000));
    const ring = root.querySelector('.che-seat.turn .che-ring');
    if (ring) {
      ring.querySelector('.fg').setAttribute('stroke-dashoffset', String(150.8 * (1 - frac)));
      ring.classList.toggle('mid', left < TURN_SECONDS * 500 && left >= 7000);
      ring.classList.toggle('low', left < 7000);
    }
    if (myTurn() && left > 0 && left < 5500) {
      const sec = Math.ceil(left / 1000);
      if (sec !== lastTick) { lastTick = sec; sfx('tick'); }
    } else lastTick = -1;
  }

  // ------------------------------------------------------------- input
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (!V || !V.me || !V.me.can || !(t.type === 'range' || t.dataset.testid === 'holdem-amount')) return;
    const can = V.me.can;
    // the slider moves by the big blind; its last step is all in
    raiseTo = t.type === 'range' ? (can.max - Number(t.value) < 20 ? can.max : Number(t.value)) : Math.floor(Number(t.value) || 0);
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
    if (!t || t.disabled) return;
    if (t.dataset.a === 'snd') { setSoundEnabled(!soundEnabled()); if (soundEnabled()) sfx('chip'); render(); return; }
    if (busy) return;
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
    else if (a === 'buy-cancel') { buyOpen = false; betCtl = null; render(true); }
    else if (a === 'topup') { buyOpen = !buyOpen; betCtl = null; formHand = null; render(true); }
    else if (a === 'stand') { if (!(V && V.me && V.me.leaving)) stand(); }
    else if (a === 'back') act('back');
    else if (a === 'bet' || a === 'raise') act(a, clampRaise(raiseTo, V.me.can));
    else if (a === 'allin' || a === 'fold' || a === 'check' || a === 'call') act(a);
  });
  document.addEventListener('visibilitychange', onVis);

  // resume whatever is open (a reload mid-hand loses nothing)
  poll();
}
