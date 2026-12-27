// js/casino/poker.js: Picky's Video Poker, solo. Three games on one machine:
// Jacks or Better 9/6, Deuces Wild and Double Double Bonus, 1 to 5 coins, and
// an optional double up (dealer shows a card, pick one of four to beat it).
//
// mount(el, casino) builds the machine inside el. The server deals, draws and
// pays (casino_vpx_state / _deal / _draw / _collect / _double / _pick); this
// file only shows what came back and lets the player toggle holds. A Royal
// Flush on 5 coins of 1,000 or more also wins the Grand Progressive.
//
// The look (2026-12-13, "make it feel like a real machine"): a bar-top cabinet
// in the style of the classic casino floor machines. What sells it, and what
// this file does about each:
//   1. One curved blue CRT behind glass: the paytable and the cards share the
//      screen, with scanlines, a vignette and a glare streak on the glass.
//   2. The paytable is yellow on blue and the column for the coins bet is lit
//      red; the paying row lights on the deal and blinks on the win.
//   3. Pressing Deal or Draw turns the cards face down at once, then they flip
//      over one at a time, left to right, each with its own electronic blip.
//   4. HELD shows on the screen right over the held card.
//   5. A row of HOLD buttons under the glass (brass edge when they can be
//      pressed, filled while held), and a big DEAL / DRAW button.
//   6. WIN, BET and CREDIT meters along the bottom of the screen.
//   7. A win rolls up on the WIN meter credit by credit with the ticking count
//      sound, CREDIT climbing with it (a tap on the machine skips the count).
//   8. A loss says GAME OVER and the machine goes quiet, like the real one.
//   9. Double up: the dealer's card flips first, four face down cards slide
//      in, the card you pick lifts and turns over first, then the rest.
//  10. Coins drop in with a clink per coin on the deal; quads and better ring
//      the bells, shake the cabinet and throw coins off the glass.
// Sound is the casino's synthesized set (js/slotsound.js): opt in, shared with
// the slots, off until the player turns it on.

import { rankText, suitText, isRed } from './pokerLogic.js';
import { freshShell } from './fresh.js';
import { GAMES, GAME_IDS, MAX_COINS } from './vpVariants.js';
import { jackpotBoard, celebrate } from './jackpot.js';
import { historyPanel } from './history.js';
import { quip } from './standing.js';
import { PACE, balanceAfterResult, sleep, reducedMotion } from './pace.js';
import { FX, celebrate as fxCelebrate, shake, flash } from './fx.js';
import { soundEnabled, setSoundEnabled, unlock, pop as soundPop } from '../slotsound.js';

const FLIP_MS = 360;   // one card turning over (the gap between cards is PACE.CARD_MS)

const CSS = `
.cpk{--cpk-yel:#ffe14d;--cpk-fl:${FLIP_MS}ms;
  max-width:560px;margin:0 auto;color:var(--cz-ivory,#efe8d6);box-sizing:border-box;width:100%}
.cpk *,.cpk *::before,.cpk *::after{box-sizing:border-box}
.cpk-games{display:flex;gap:.3rem;justify-content:center;flex-wrap:wrap;margin-bottom:8px}
.cpk-games button,.cpk-opt{min-height:40px;padding:0 .7rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);font:600 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.cpk-games button[aria-pressed="true"]{background:var(--cz-panel-2,#1a201c);border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e)}
.cpk-games button:disabled,.cpk-opt:disabled{opacity:.45;cursor:not-allowed}

/* the cabinet: gunmetal with a brushed finish and a chrome lip */
.cpk-machine{position:relative;border-radius:20px;padding:10px;
  background:repeating-linear-gradient(90deg,rgba(255,255,255,.025) 0 1px,transparent 1px 3px),linear-gradient(180deg,#2a2b31 0%,#15161a 45%,#0c0c0f 100%);
  border:1px solid #3b3c44;box-shadow:inset 0 1px 0 rgba(255,255,255,.18),inset 0 -2px 0 rgba(0,0,0,.6)}
.cpk-machine::before{content:'';position:absolute;left:14px;right:14px;top:3px;height:2px;border-radius:2px;pointer-events:none;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)}
.cpk-title{text-align:center;font:600 1.15rem/1.1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;
  color:var(--cz-ivory,#efe8d6);margin:0 0 8px;padding:6px 8px;border-radius:var(--cz-r-sm,6px);background:#2a0306;
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cpk-title small{display:block;font:400 .7rem/1.5 Roboto,sans-serif;letter-spacing:0;text-transform:none;color:var(--cz-muted,#a29d8e)}

/* the screen: a blue CRT behind a pane of glass */
.cpk-bezel{border-radius:16px;padding:5px;background:linear-gradient(180deg,#09090b,#000);
  box-shadow:inset 0 0 0 1px #2c2d33,0 0 0 1px #000}
.cpk-glass{position:relative;overflow:hidden;border-radius:12px;padding:6px 6px 4px;
  background:radial-gradient(120% 95% at 50% 42%,#2036e6 0%,#1020bf 50%,#08107e 85%,#050a5c 100%)}
.cpk-glass::before{content:'';position:absolute;inset:0;z-index:6;pointer-events:none;
  background:repeating-linear-gradient(180deg,rgba(0,0,30,.16) 0 1px,transparent 1px 3px)}
.cpk-glass::after{content:'';position:absolute;inset:0;z-index:7;pointer-events:none;border-radius:inherit;
  background:linear-gradient(158deg,rgba(255,255,255,.16) 0%,rgba(255,255,255,.05) 24%,transparent 38%),
    radial-gradient(130% 120% at 50% 50%,transparent 58%,rgba(0,0,20,.6) 100%);
  box-shadow:inset 0 0 18px rgba(0,0,0,.65),inset 0 0 2px rgba(160,190,255,.35)}

/* the paytable, on the screen: yellow on blue, the coins-bet column lit red */
.cpk-pay{width:100%;border-collapse:collapse;border-spacing:0;background:transparent;
  font:600 .8rem/1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;font-variant-numeric:tabular-nums;
  color:var(--cpk-yel)}
.cpk-pay th{font-weight:600;font-size:.62rem;letter-spacing:.16em;color:#cfd6ff;padding:2px 7px 3px;text-align:right}
.cpk-pay th:first-child{text-align:left;opacity:0}
.cpk-pay td{padding:2px 7px;text-align:right;white-space:nowrap}
.cpk-pay td:first-child{text-align:left}
.cpk-pay .cpk-col{background:#c8101e;color:#fff}
.cpk-pay th.cpk-col{color:#fff;opacity:1}
.cpk-pay tr.cpk-on td{color:#0a1590;background:#ffe14d}
.cpk-pay tr.cpk-on td.cpk-col{color:#fff;background:#ff2a3a}
.cpk-pay tr.cpk-win td{animation:cpk-blink .42s steps(1,end) 8}
@keyframes cpk-blink{50%{color:#fff;background:transparent}}
.cpk-screen{position:relative;margin-top:6px;border-top:1px solid rgba(255,225,77,.35);padding-top:4px}
.cpk-status{position:relative;min-height:1.5em;text-align:center}
.cpk-hand,.cpk-du-msg{font:600 1.05rem/1.45 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--cpk-yel)}
.cpk-du-msg{font-size:.82rem;color:#fff}
.cpk-du-msg:empty{display:none}
.cpk-du-msg:not(:empty)+.cpk-hand{display:none}
.cpk-hint{min-height:1.1em;text-align:center;font-size:.76rem;line-height:1.4;color:#cfd6ff;margin-bottom:2px}

/* the cards */
.cpk-cards{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;container-type:inline-size;position:relative;z-index:2}
.cpk-slot{all:unset;display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;min-width:0;
  -webkit-tap-highlight-color:transparent;border-radius:8px}
.cpk-slot:focus-visible{outline:2px solid var(--cpk-yel);outline-offset:2px}
.cpk-slot[aria-disabled="true"]{cursor:default}
.cpk-cw{width:100%;perspective:520px;transition:transform .14s cubic-bezier(.2,.8,.3,1.4)}
.cpk-slot.cpk-held .cpk-cw,.cpk-slot.cpk-picked .cpk-cw{transform:translateY(-3px)}
.cpk-hold{font:600 .78rem/1 'Oswald',sans-serif;letter-spacing:.16em;padding:1px 0 2px;width:100%;height:1.3em;text-align:center;
  color:transparent;background:transparent;user-select:none}
.cpk-slot.cpk-held .cpk-hold{color:#fff}
.cpk-dealer .cpk-hold,.cpk-pickable .cpk-hold,.cpk-picked .cpk-hold{color:var(--cpk-yel)}
.cpk-card{position:relative;width:100%;aspect-ratio:5/7;border-radius:7%;color:#111;overflow:hidden;
  background:linear-gradient(160deg,#fff 0%,#fbfaf4 60%,#ecebe2 100%);
  box-shadow:0 0 0 1px rgba(0,0,0,.35),0 3px 7px rgba(0,0,30,.6);transform-origin:50% 50%;backface-visibility:hidden}
.cpk-slot.cpk-held .cpk-card{box-shadow:0 0 0 2px #fff,0 5px 10px rgba(0,0,30,.6)}
.cpk-red{color:#d0021b}
.cpk-ix{position:absolute;top:3%;left:7%;display:flex;flex-direction:column;align-items:center;line-height:.92}
.cpk-ix b{font:800 8.4cqw/1 'Oswald',sans-serif;letter-spacing:-.06em}
.cpk-ix i{font-style:normal;font-size:5.6cqw;line-height:1}
.cpk-mid{position:absolute;right:7%;bottom:5%;font-size:11.5cqw;line-height:1}
.cpk-ace .cpk-mid{right:0;left:0;bottom:12%;text-align:center;font-size:15cqw}
.cpk-court{position:absolute;left:40%;right:7%;top:31%;bottom:5%;border-radius:8%;display:flex;align-items:flex-end;justify-content:center;
  background:linear-gradient(180deg,#fff7d1,#f1cf6a);border:1.5px solid currentColor;box-shadow:inset 0 0 0 1.5px #fff,inset 0 0 0 2.5px #1e3a8a}
.cpk-court i{font-style:normal;font-size:7.6cqw;line-height:1.05}
.cpk-court::before{content:'\\265B';position:absolute;top:4%;font-size:5.6cqw;line-height:1;color:#b8860b;text-shadow:0 1px 0 #fff}
.cpk-wild{position:absolute;left:0;right:0;bottom:3%;text-align:center;font:600 4.6cqw/1 'Oswald',sans-serif;color:#7c3aed;letter-spacing:.06em}
/* the card back: red lattice, white border */
.cpk-back,.cpk-flip::before{background-color:#a8101d;border:2.5px solid #fff;
  background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.28) 0 1.5px,transparent 1.5px 7px),
    repeating-linear-gradient(-45deg,rgba(255,255,255,.28) 0 1.5px,transparent 1.5px 7px),
    radial-gradient(circle at 50% 50%,#d4232f,#7c0611)}
.cpk-back::after{content:'';position:absolute;inset:10%;border:1px solid rgba(255,235,180,.75);border-radius:6%}
/* the flip: face down, a quarter turn, the face comes round (one at a time: --d per card) */
.cpk-flip{animation:cpk-turn var(--cpk-fl) cubic-bezier(.35,.1,.3,1) var(--d,0ms) both}
.cpk-flip::before{content:'';position:absolute;inset:0;z-index:3;border-radius:inherit;animation:cpk-cover var(--cpk-fl) linear var(--d,0ms) both}
@keyframes cpk-turn{0%{transform:none}49.9%{transform:translateY(-6%) scale(1.06) rotateY(90deg)}50%{transform:translateY(-6%) scale(1.06) rotateY(-90deg)}100%{transform:none}}
@keyframes cpk-cover{0%,49.9%{opacity:1}50%,100%{opacity:0}}
.cpk-in{animation:cpk-in .32s cubic-bezier(.2,.8,.3,1) var(--d,0ms) both}
@keyframes cpk-in{from{transform:translate3d(60%,-10%,0) rotate(8deg);opacity:0}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){.cpk-flip,.cpk-flip::before,.cpk-in{animation-duration:.01s}}

.cpk-result{min-height:1.5em;margin-top:4px;text-align:center;font:600 1.3rem/1.3 'Oswald',sans-serif;
  letter-spacing:.1em;text-transform:uppercase;color:#ff4d5a;font-variant-numeric:tabular-nums}
.cpk-result.cpk-won{color:var(--cpk-yel)}
/* the meters along the bottom of the screen */
.cpk-meters{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-top:2px;padding:2px 2px 0;
  font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#ff5a64}
.cpk-m b{font:600 1.05rem/1 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cpk-yel);margin-left:5px;font-variant-numeric:tabular-nums}
.cpk-m.cpk-hot b{color:#fff}

/* the button deck: a black panel under the glass */
.cpk-deck{margin-top:10px;padding:8px;border-radius:var(--cz-r,10px);background:#0f0f12;border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cpk-holds{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
.cpk-hb,.cpk-go,.cpk-opt{position:relative;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.cpk-hb{min-height:40px;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .8rem/1 'Oswald',sans-serif;letter-spacing:.12em;
  color:var(--cz-muted,#a29d8e);background:transparent;opacity:.5;transition:background .12s,color .12s,border-color .12s}
.cpk-hb.cpk-lit{opacity:1;color:var(--cz-ivory,#efe8d6);border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.cpk-hb.cpk-on{color:#17130a;background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a)}
.cpk-hb:active:not(:disabled){background:var(--cz-panel-2,#1a201c)}
.cpk-hb.cpk-on:active:not(:disabled){background:var(--cz-brass-lo,#a8863a)}
.cpk-hb:disabled{cursor:default}
.cpk-bet{margin-top:8px}
.cpk-coins{display:flex;align-items:center;justify-content:center;gap:.35rem;margin-top:8px;flex-wrap:wrap;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cpk-opt{min-width:38px}
.cpk-opt[aria-pressed="true"]{color:var(--cz-brass-hi,#dfbd6e);background:var(--cz-panel-2,#1a201c);border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.cpk-opt[data-snd]{min-width:40px;padding:0 .5rem;display:inline-flex;align-items:center;justify-content:center}
.cpk-actions{margin-top:10px;display:flex;justify-content:center;gap:4%}
.cpk-go{min-height:56px;width:100%;max-width:340px;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;
  font:600 1.25rem/1 'Oswald',sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#17130a;
  background:var(--cz-brass,#c9a24a)}
.cpk-go:active:not(:disabled){background:var(--cz-brass-lo,#a8863a)}
/* Collect is the go button after a win; Double sits next to it as the secondary choice */
.cpk-go[data-testid="vp-double"]{background:transparent;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cpk-go[data-testid="vp-double"]:active:not(:disabled){background:var(--cz-panel-2,#1a201c)}
.cpk-go:disabled{opacity:.6;cursor:wait}
.cpk-go[hidden],.cpk-actions[hidden]{display:none}
.cpk-machine .cz-fx{border-radius:20px}
@media (min-width:600px){.cpk-pay{font-size:.92rem}.cpk-pay td{padding:3px 12px}.cpk-machine{padding:16px}.cpk-cards{gap:10px}}
/* iPhone portrait: paytable, cards, result, bet and Deal / Draw in one screen (Charlie, 2026-12-12) */
@media (max-width:350px){.cpk-games.cpk-games button{padding:0 .15rem;font-size:.55rem;letter-spacing:0}}
@media (max-width:480px){
  .cpk-games{flex-wrap:nowrap;gap:.25rem;margin-bottom:4px}.cpk-games button{min-height:32px;padding:0 .3rem;font-size:.62rem;flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cpk-jp{display:none}
  .cpk-machine{padding:5px 5px 6px;border-radius:16px}
  .cpk-title{display:none}
  .cpk-bezel{padding:3px;border-radius:13px}.cpk-glass{padding:4px 4px 2px;border-radius:10px}
  .cpk-pay{font-size:.58rem}.cpk-pay thead{display:none}.cpk-pay td{padding:0 4px;line-height:.98}
  .cpk-screen{margin-top:3px;padding-top:2px}
  .cpk-status{min-height:1.25em}.cpk-hand{font-size:.9rem;line-height:1.3}.cpk-du-msg{font-size:.66rem;line-height:1.9}
  .cpk-hint{display:none}
  .cpk-cards{gap:4px;max-width:232px;margin:0 auto}.cpk-hold{font-size:.6rem;padding:0 0 1px}
  .cpk-result{min-height:1.3em;margin-top:1px;font-size:1.02rem;line-height:1.3}
  .cpk-meters{margin-top:0;font-size:.5rem}.cpk-m b{font-size:.98rem;margin-left:3px}
  .cpk-deck{margin-top:5px;padding:5px;border-radius:11px}
  .cpk-holds{gap:4px}.cpk-hb{min-height:28px;font-size:.66rem;letter-spacing:.1em}
  .cpk-bet{margin-top:4px}
  .cpk-coins{margin-top:4px;gap:.2rem;flex-wrap:nowrap;font-size:.58rem;letter-spacing:.06em}.cpk-opt{min-height:28px;min-width:28px;padding:0 .4rem}.cpk-opt[data-du]{padding:0 .45rem;font-size:.64rem}.cpk-opt[data-snd]{min-width:32px;padding:0 .3rem}
  .cpk-hb,.cpk-opt{position:relative}.cpk-hb::after,.cpk-opt::after{content:"";position:absolute;inset:-4px -1px}
  .cpk-actions{margin-top:5px}.cpk-go{min-height:42px;font-size:1.1rem}
}
`;

const BIG = { royal: 1, four_deuces: 1, wild_royal: 1, five_kind: 1, sf: 1, aces_kick: 1, low_kick: 1, aces: 1, low_quads: 1, quads: 1 };
const BELLS = { royal: 1, four_deuces: 1, wild_royal: 1, five_kind: 1, sf: 1 };
export const QUIPS = {
  royal: {
    any: ['A royal flush? In MY casino? Somebody check that deck.'],
    out: ['A royal flush? In MY casino? Somebody check that deck. You are still out of the playoffs though.',
      'Royal flush. Best thing you have done all season, and it does not count for anything.'],
    in: ['Royal flush. Save some of that luck for the playoffs.',
      'Royal flush. {rival} would like a word with whoever is shuffling.'],
  },
  sf: {
    any: ['Straight flush. Even a blind squirrel, I guess.'],
    out: ['Straight flush. Shame you never lined anything up like that on a Saturday.'],
    in: ['Straight flush. Line them up like that in the playoffs.'],
  },
  quads: {
    any: ['Quads. Write it down, it will not happen again.'],
    out: ['Four of a kind. Took you all season to find four of anything.'],
    in: ['Four of a kind. Four teams in the playoffs, and you are hogging the luck.'],
  },
  small: ['Your bet back. Breaking even, the loser dream.', 'Barely a win. Very you.'],
  none: {
    any: ['Another brick. At least you are consistent.', 'Nothing. The house says thanks.'],
    out: ['Nothing. Very on brand for your pick sheet.', 'You held THAT? Bold for someone already eliminated.',
      'That hand looks like your week 9 picks.', 'Zero. Same as your playoff odds.'],
    in: ['You held THAT? Hope your playoff picks are better.', 'Nothing. {rival} is not scared of that hand.'],
  },
};
const pick = quip;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const GAME_KEY = 'cz-vp-game';
const DU_KEY = 'cz-vp-double';

function injectCss() {
  if (document.getElementById('casino-poker-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-poker-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function cardFace(c, wild) {
  if (c == null) return '<div class="cpk-card cpk-back" aria-hidden="true"></div>';
  const r = rankText(c), s = suitText(c), k = c % 13;
  // the machine's cards: a big index top left, the suit big bottom right, a framed court for J Q K
  const mid = k >= 10 ? `<span class="cpk-court"><i>${s}</i></span>` : `<span class="cpk-mid">${s}</span>`;
  return `<div class="cpk-card${isRed(c) ? ' cpk-red' : ''}${k === 0 ? ' cpk-ace' : ''}"><span class="cpk-ix"><b>${r}</b><i>${s}</i></span>${mid}` +
    `${wild && k === 1 ? '<span class="cpk-wild">WILD</span>' : ''}</div>`;
}

const CARD_NAME = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_NAME = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
const cardAria = c => (c == null ? 'Face down card' : `${CARD_NAME[c % 13]} of ${SUIT_NAME[Math.floor(c / 13)]}`);

/** Pure: coins a paytable row pays at n coins. */
export const rowPay = (row, n) => (n === MAX_COINS && row[3] ? row[3] : row[2]) * n;

/** Pure: split a total bet into coins x coin value, or null if it does not split evenly. */
export function splitBet(total, coins) {
  if (!Number.isInteger(total) || total < coins || total % coins) return null;
  return { coins, coin: total / coins };
}

/** Pure: how long a win counts up on the meter (ms): longer for bigger wins, capped. */
export const rollMs = credits => Math.round(Math.min(3600, 380 + 95 * Math.sqrt(Math.max(0, credits))));

// ---------------------------------------------------------------- the machine's voice
// Square-wave blips and bells, like the real cabinets. Best effort: silence on failure.
let out = null;
function ac() {
  if (!soundEnabled()) return null;
  const c = unlock();
  if (!c || c.state !== 'running') return null;
  if (!out || out.context !== c) { out = c.createGain(); out.gain.value = 0.16; out.connect(c.destination); }
  return c;
}
function tone(c, t, f, len, { type = 'square', peak = 0.4, to = 0, attack = 0.004 } = {}) {
  try {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
  } catch { /* silence */ }
}
const SND = {
  // a card turning over: a quick rising electronic chirp
  flips(n, gapMs = PACE.CARD_MS) {
    const c = ac(); if (!c) return;
    for (let k = 0; k < n; k++) {
      const t = c.currentTime + (k * gapMs + FLIP_MS * 0.45) / 1000;
      tone(c, t, 620, 0.07, { to: 1240, peak: 0.32 });
      tone(c, t + 0.012, 1860, 0.03, { type: 'triangle', peak: 0.12 });
    }
  },
  hold(on) { const c = ac(); if (!c) return; const t = c.currentTime; tone(c, t, on ? 1175 : 587, 0.07, { peak: 0.3 }); if (on) tone(c, t + 0.05, 1568, 0.06, { peak: 0.22 }); },
  coins(n) {   // coins dropping in, one clink each
    const c = ac(); if (!c) return;
    for (let i = 0; i < n; i++) { const t = c.currentTime + i * 0.06; tone(c, t, 2093, 0.05, { type: 'triangle', peak: 0.35 }); tone(c, t + 0.004, 3136, 0.04, { type: 'sine', peak: 0.18 }); }
  },
  tick(i) { const c = ac(); if (!c) return; tone(c, c.currentTime, 880 + (i % 8) * 55, 0.035, { peak: 0.24 }); },
  win() { const c = ac(); if (!c) return; [784, 988, 1175, 1568].forEach((f, i) => tone(c, c.currentTime + i * 0.07, f, 0.12, { peak: 0.3 })); },
  bells() {
    const c = ac(); if (!c) return;
    for (let k = 0; k < 10; k++) [1319, 1568, 2093].forEach((f, i) => tone(c, c.currentTime + k * 0.16 + i * 0.045, f, 0.14, { type: 'triangle', peak: 0.34 }));
  },
  lose() { const c = ac(); if (!c) return; const t = c.currentTime; tone(c, t, 220, 0.32, { type: 'sawtooth', to: 90, peak: 0.28 }); },
  push() { const c = ac(); if (!c) return; tone(c, c.currentTime, 660, 0.1, { peak: 0.22 }); },
};

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  let game = GAME_IDS.includes(localStorage.getItem(GAME_KEY)) ? localStorage.getItem(GAME_KEY) : 'job';
  let coins = MAX_COINS;
  let landing = false, landT = 0;   // cards still turning over
  let doubleOn = localStorage.getItem(DU_KEY) === '1';
  el.innerHTML = `
    <div class="cpk">
      <div class="cpk-games" role="group" aria-label="Game">${GAME_IDS.map(g => `<button type="button" data-g="${g}" data-testid="vp-game-${g}">${GAMES[g].name}</button>`).join('')}</div>
      <div class="cpk-jp"></div>
      <div class="cpk-machine">
        <div class="cpk-title"><span data-title></span><small data-sub></small></div>
        <div class="cpk-bezel"><div class="cpk-glass">
          <table class="cpk-pay" aria-label="Paytable"><thead></thead><tbody></tbody></table>
          <div class="cpk-screen">
            <div class="cpk-status"><div class="cpk-du-msg" data-testid="vp-double-msg"></div><div class="cpk-hand" aria-live="polite"></div></div>
            <div class="cpk-hint"></div>
            <div class="cpk-cards">${[0, 1, 2, 3, 4].map(i => `
              <div class="cpk-slot" role="button" tabindex="0" aria-pressed="false" aria-disabled="true"
                   data-i="${i}" data-testid="vp-card-${i}"><span class="cpk-hold">HELD</span><div class="cpk-cw">${cardFace(null)}</div></div>`).join('')}
            </div>
            <div class="cpk-result" data-testid="vp-result" aria-live="polite"></div>
            <div class="cpk-meters" aria-hidden="true">
              <span class="cpk-m" data-mw>Win<b data-testid="vp-win-meter">0</b></span>
              <span class="cpk-m">Bet<b data-mb>0</b></span>
              <span class="cpk-m" data-mc>Credit<b data-testid="vp-credit-meter">0</b></span>
            </div>
          </div>
        </div></div>
        <div class="cpk-deck">
          <div class="cpk-holds">${[0, 1, 2, 3, 4].map(i => `<button type="button" class="cpk-hb" data-h="${i}" data-testid="vp-hold-${i}" disabled>HOLD</button>`).join('')}</div>
          <div class="cpk-bet"></div>
          <div class="cpk-coins"><span>Coins</span>${[1, 2, 3, 4, 5].map(n => `<button type="button" class="cpk-opt" data-coins="${n}" data-testid="vp-coins-${n}">${n}</button>`).join('')}
            <button type="button" class="cpk-opt" data-du data-testid="vp-double-toggle">Double up</button>
            <button type="button" class="cpk-opt" data-snd data-testid="vp-sound"></button></div>
          <div class="cpk-actions">
            <button type="button" class="cpk-go" data-testid="vp-deal">Deal</button>
            <button type="button" class="cpk-go cpk-draw" data-testid="vp-draw" hidden>Draw</button>
          </div>
          <div class="cpk-actions" data-won hidden>
            <button type="button" class="cpk-go" data-testid="vp-collect" style="max-width:48%">Collect</button>
            <button type="button" class="cpk-go cpk-draw" data-testid="vp-double" style="max-width:48%">Double</button>
          </div>
        </div>
      </div>
      <div class="cpk-hist"></div>
    </div>`;

  const $ = s => el.querySelector(s);
  const slots = [...el.querySelectorAll('.cpk-slot')];
  const holdBtns = [...el.querySelectorAll('.cpk-hb')];
  const machine = $('.cpk-machine'), glass = $('.cpk-glass');
  const handEl = $('.cpk-hand'), hintEl = $('.cpk-hint'), resultEl = $('.cpk-result'), duMsg = $('.cpk-du-msg');
  const winM = $('[data-testid="vp-win-meter"]'), betM = $('[data-mb]'), creditM = $('[data-testid="vp-credit-meter"]');
  const dealBtn = $('[data-testid="vp-deal"]'), drawBtn = $('[data-testid="vp-draw"]');
  const wonRow = $('[data-won]'), collectBtn = $('[data-testid="vp-collect"]'), doubleBtn = $('[data-testid="vp-double"]');
  const sndBtn = $('[data-snd]');
  const betBox = $('.cpk-bet');
  const bet = casino.betInput(betBox, { initial: 100, testid: 'vp-bet', step: () => coins });
  jackpotBoard($('.cpk-jp'), { compact: true, testid: 'vp-jackpots', bet: () => bet.value });
  const hist = historyPanel($('.cpk-hist'), casino, 'poker', { testid: 'vp-history' });

  let view = null;        // the open round's view, or null
  let cards = [null, null, null, null, null];
  let held = new Set();
  let busy = false;
  let seenJp = 0;
  let picked = -1;        // the double-up card the player just chose
  let duCards = false;    // the screen shows the double-up cards (dealer + four), not the poker hand
  let credit = Number(casino.balance()) || 0;   // what the CREDIT meter shows
  let rolling = null;     // the win count-up running now: { skip() }
  let fx = null;

  const phase = () => (view && view.status === 'open' ? (view.legacy ? 'deal' : view.phase) : null);
  const curGame = () => (view && view.game) || game;

  // ------------------------------------------------------------ meters
  function paintMeters() {
    if (!rolling && !busy && !phase()) credit = Number(casino.balance()) || credit;
    if (!rolling) creditM.textContent = fmt(credit);
    betM.textContent = fmt(view && view.bet ? view.bet : bet.value);
  }
  // count a win up on the WIN meter (from -> to) while CREDIT climbs with it
  function rollup(from, to, { creditTo = null, coinValue = 1 } = {}) {
    if (rolling) rolling.skip();
    const c0 = credit, c1 = creditTo == null ? credit : creditTo;
    const ms = rollMs(Math.max(to - from, c1 - c0) / Math.max(1, coinValue));
    winM.parentElement.classList.add('cpk-hot');
    if (reducedMotion() || (to <= from && c1 === c0)) {
      winM.textContent = fmt(to); credit = c1; creditM.textContent = fmt(c1);
      winM.parentElement.classList.remove('cpk-hot');
      return Promise.resolve();
    }
    return new Promise(res => {
      const t0 = performance.now(); let lastTick = 0, n = 0, raf = 0;
      const end = () => {
        cancelAnimationFrame(raf); rolling = null;
        winM.textContent = fmt(to); credit = c1; creditM.textContent = fmt(c1);
        winM.parentElement.classList.remove('cpk-hot');
        res();
      };
      const step = now => {
        const k = Math.min(1, (now - t0) / ms);
        winM.textContent = fmt(Math.round(from + Math.max(0, to - from) * k));
        creditM.textContent = fmt(Math.round(c0 + (c1 - c0) * k));
        if (now - lastTick > 62) { lastTick = now; SND.tick(n++); }
        if (k < 1) raf = requestAnimationFrame(step); else end();
      };
      rolling = { skip: end };
      raf = requestAnimationFrame(step);
    });
  }
  const skipRoll = () => { if (rolling) rolling.skip(); };

  function paintPaytable(key, win) {
    const g = GAMES[curGame()];
    const c = view && view.coins ? Number(view.coins) : coins;
    $('[data-title]').textContent = `Picky's ${g.name}`;
    $('[data-sub]').textContent = `${g.short} · ${(g.rtp * 100).toFixed(2)}% with perfect play on max coins`;
    $('.cpk-pay thead').innerHTML = `<tr><th>Hand</th>${[1, 2, 3, 4, 5].map(n => `<th class="${n === c ? 'cpk-col' : ''}">${n}</th>`).join('')}</tr>`;
    $('.cpk-pay tbody').innerHTML = g.table.map(row => `<tr data-key="${row[0]}" class="${row[0] === key ? 'cpk-on' + (win ? ' cpk-win' : '') : ''}"><td>${row[1]}</td>`
      + [1, 2, 3, 4, 5].map(n => `<td class="${n === c ? 'cpk-col' : ''}">${fmt(rowPay(row, n))}</td>`).join('') + '</tr>').join('');
    el.querySelectorAll('[data-g]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === curGame())));
    el.querySelectorAll('[data-coins]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.coins) === c)));
    $('[data-du]').setAttribute('aria-pressed', String(doubleOn));
    paintMode();
  }

  function paintCards(flip = []) {
    const dbl = phase() === 'double' || duCards;
    slots.forEach((s, i) => {
      const key = String(cards[i]) + (dbl ? 'd' : '');
      const k = flip.indexOf(i);
      if (s.dataset.c !== key || k >= 0) {
        s.querySelector('.cpk-cw').innerHTML = cardFace(cards[i], curGame() === 'deuces' && !dbl);
        s.dataset.c = key;
      }
      s.classList.toggle('cpk-held', !dbl && held.has(i));
      s.classList.toggle('cpk-dealer', dbl && i === 0);
      s.classList.toggle('cpk-pickable', phase() === 'double' && i > 0 && picked < 0);
      s.classList.toggle('cpk-picked', dbl && i === picked);
      s.querySelector('.cpk-hold').textContent = dbl ? (i === 0 ? 'DEALER' : picked === i ? 'PICKED' : phase() === 'double' ? 'PICK' : '') : 'HELD';
      s.setAttribute('aria-pressed', String(held.has(i)));
      const live = (phase() === 'deal') || (phase() === 'double' && i > 0);
      s.setAttribute('aria-disabled', String(!live || busy));
      s.setAttribute('aria-label', cardAria(cards[i]) + (held.has(i) ? ', held' : ''));
      const hb = holdBtns[i];
      hb.disabled = !live || busy;
      hb.textContent = dbl ? (i === 0 ? 'DEALER' : 'PICK') : 'HOLD';
      hb.classList.toggle('cpk-lit', live && !busy);
      hb.classList.toggle('cpk-on', live && ((!dbl && held.has(i)) || (dbl && i === picked)));
      if (k >= 0) {
        const card = s.querySelector('.cpk-card');
        if (cards[i] == null) { card.classList.add('cpk-in'); card.style.setProperty('--d', `${k * 70}ms`); }   // face down, slid in
        else { card.classList.add('cpk-flip'); card.style.setProperty('--d', `${k * PACE.CARD_MS}ms`); }       // one at a time
      }
    });
  }

  // every card in the list turns face down right now (the machine pulls them before it deals)
  function faceDown(idx) {
    clearTimeout(landT); landing = false;
    idx.forEach(i => { cards[i] = null; });
    paintCards();
  }

  function paintMode() {
    const ph = phase();
    // a won hand still turning over: the Draw button stays, dead, until the last card is up
    const turning = landing && ph === 'won';
    dealBtn.hidden = ph === 'deal' || ph === 'won' || ph === 'double';
    drawBtn.hidden = ph !== 'deal' && !(turning && !duCards);
    wonRow.hidden = ph !== 'won' || turning;
    doubleBtn.disabled = busy || !(view && view.can_double);
    dealBtn.disabled = collectBtn.disabled = busy;
    drawBtn.disabled = busy || turning;
    bet.disable(!!ph || busy);
    // the game, coin and double-up selectors lock while a hand is out (and come back the moment it is over)
    el.querySelectorAll('[data-g],[data-coins]').forEach(b => { b.disabled = !!ph || busy; });
    $('[data-du]').disabled = busy;
    paintMeters();
  }

  function paintSound() {
    const on = soundEnabled();
    sndBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">`
      + '<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>' + (on ? '<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>') + '</svg>';
    sndBtn.setAttribute('aria-pressed', String(on));
    sndBtn.setAttribute('aria-label', on ? 'Sound on, tap to mute' : 'Sound off, tap to turn on');
  }

  function jackpots(v) {
    const list = (v && v.jackpots) || [];
    const fresh = list.slice(seenJp);
    seenJp = list.length;
    return celebrate(fresh, casino);
  }

  // the flipped cards have all landed (one at a time, PACE.CARD_MS apart)
  const landMs = flip => (flip.length ? (flip.length - 1) * PACE.CARD_MS + FLIP_MS + PACE.RESULT_BEAT_MS : 0);
  const realFlips = flip => flip.filter(i => cards[i] != null).length;

  // a big hand: bells, the cabinet jolts, coins come off the glass
  function bigWin(k) {
    if (BELLS[k]) SND.bells(); else soundPop();
    if (reducedMotion()) return;
    fx ||= new FX(machine, { z: 8 });
    const g = glass.getBoundingClientRect(), m = machine.getBoundingClientRect();
    const x = g.left + g.width / 2 - m.left, y = g.top + g.height * 0.62 - m.top;
    const big = BELLS[k] ? 1.6 : 1;
    fxCelebrate(fx, x, y, { coins: Math.round(22 * big), confetti: Math.round(30 * big), sparks: Math.round(26 * big), ring: true });
    if (BELLS[k]) fx.emit('coin', { x: 0, y: -20, w: m.width, h: 1 }, { rate: 16, ms: 1600, delay: 250, rain: true });
    shake(machine, { px: 6, ms: 460, rot: 0.6 });
    flash(glass, { color: '#fff7c2', peak: 0.55, ms: 380 });
  }

  function show(v, flip = []) {
    view = v && v.status === 'open' ? v : null;
    const ph = phase();
    // what the hand is worth waits for the cards: its name, the lit row, the message and the buttons
    clearTimeout(landT);
    landing = flip.length > 0 && (ph === 'deal' || ph === 'won');
    handEl.textContent = '';
    let landed = null;
    duCards = ph === 'double' || !!(ph === 'won' && v.double && v.double.result && v.double.cards);
    if (ph === 'double') {
      const d = v.double || {};
      cards = [d.dealer, ...(d.cards || [null, null, null, null])];
      duMsg.textContent = 'Double up: pick a card that beats the dealer';
      hintEl.textContent = `Win ${fmt(v.pending)} doubles to ${fmt(2 * v.pending)}`;
      resultEl.textContent = '';
      resultEl.classList.remove('cpk-won');
    } else if (ph === 'won') {
      cards = v.cards.slice();
      held = new Set(v.held || []);
      const d = v.double;
      duMsg.textContent = '';
      if (d && d.result && d.cards) cards = [d.dealer, ...d.cards];
      hintEl.textContent = '';
      resultEl.textContent = '';
      const t = `${v.hand_name || 'Win'}! +${fmt(v.pending)}`;
      const was = Number(String(winM.textContent).replace(/,/g, '')) || 0;
      landed = () => {
        duMsg.textContent = d && d.result ? (d.result === 'win' ? `Doubled! ${v.doubles} of 5` : 'Push, same card. Your win stands') : '';
        handEl.textContent = v.hand_name || '';
        hintEl.textContent = v.can_double ? 'Collect it, or double it' : 'Collect your win';
        resultEl.textContent = t; resultEl.classList.add('cpk-won');
        if (d && d.result === 'push') SND.push();
        else if (d && d.result === 'win') SND.win();
        else if (BIG[v.hand]) bigWin(v.hand); else SND.win();
        rollup(d && d.result ? was : 0, Number(v.pending), { coinValue: Number(v.bet) / Math.max(1, Number(v.coins) || 1) });
      };
    } else if (ph === 'deal') {
      cards = v.cards.slice();
      held = new Set();
      landed = () => { handEl.textContent = v.hand_name || (v.legacy ? v.hand : '') || ''; };
      hintEl.textContent = 'Tap cards to hold, then Draw';
      duMsg.textContent = '';
      resultEl.textContent = '';
      resultEl.classList.remove('cpk-won');
    }
    paintCards(flip);
    SND.flips(realFlips(flip));
    const up = () => {
      landing = false;
      landed?.();
      paintPaytable(ph === 'deal' || ph === 'won' ? v.hand : null, ph === 'won');
      paintMode();
    };
    if (!landing) { up(); return; }
    paintPaytable(null, false);
    paintMode();
    landT = setTimeout(up, landMs(flip));
  }

  async function showDone(v, flip) {
    view = null;
    const d = v.double;
    const lostDouble = d && d.result === 'lose';
    duCards = !!(lostDouble && d.cards);
    if (duCards) cards = [d.dealer, ...d.cards];
    else { cards = (v.cards || cards).slice(); held = new Set(v.held || []); }
    const pay = Number(v.payout || 0);
    const won = pay > 0;
    const name = v.hand_name || '';
    // the cards land first, then the result (it stays until the next deal)
    resultEl.textContent = ''; handEl.textContent = '';
    paintCards(flip);
    SND.flips(realFlips(flip));
    await sleep(landMs(flip));
    handEl.textContent = won ? name : '';
    duMsg.textContent = lostDouble ? 'Dealer wins the double. Gone.' : '';
    hintEl.textContent = 'Deal again?';
    resultEl.textContent = won ? `${name || 'Win'}! +${fmt(pay)}` : lostDouble ? 'Lost the double' : 'Game over';
    resultEl.classList.toggle('cpk-won', won);
    paintCards();
    paintPaytable(won && !lostDouble ? v.hand : null, won);
    paintMode();
    const k = v.hand;
    if (lostDouble) SND.lose();
    else if (won && d && d.result) SND.win();
    else if (won && BIG[k]) bigWin(k);
    else if (won) SND.win();
    if (won) {
      // a win already counted up on the meter (collected after the double up screen) just banks into CREDIT
      const was = Number(String(winM.textContent).replace(/,/g, '')) || 0;
      rollup(was, pay, { creditTo: casino.balance() + pay, coinValue: Number(v.bet) / Math.max(1, Number(v.coins) || 1) });
    } else {
      winM.textContent = '0';
      credit = casino.balance(); creditM.textContent = fmt(credit);
    }
    if (lostDouble) casino.say('Greedy. I respect it. I also keep it.');
    else if (BIG[k]) casino.say(pick(k === 'royal' ? QUIPS.royal : k === 'sf' ? QUIPS.sf : QUIPS.quads));
    else if (won && pay <= Number(v.bet) && Math.random() < 0.25) casino.say(pick(QUIPS.small));
    else if (!won && Math.random() < 0.3) casino.say(pick(QUIPS.none));
  }

  // bal: the round's hold (hold.js). The server's balance stays off the header until it's released.
  async function call(fn, args, bal) {
    const v = await casino.rpc(fn, args);
    bal.land(v.balance);
    return v;
  }
  // the hand goes on: a jackpot it just hit shows once the cards are up, and the header after it
  async function letGo(v, flip, bal) {
    if (((v && v.jackpots) || []).length > seenJp) { await sleep(landMs(flip)); await jackpots(v); }
    bal.release();
  }

  async function finishRound(v, flip, bal) {
    // no double up wanted: bank the win right away, like a real machine
    if (v.status === 'open' && v.phase === 'won' && !doubleOn) v = await call('casino_vpx_collect', {}, bal);
    if (v.status === 'open') { show(v, flip); letGo(v, flip, bal); }
    else {
      await showDone(v, flip);
      await jackpots(v);
      await balanceAfterResult(bal);
      hist.refresh(); casino.roundOver();
    }
  }

  async function deal() {
    if (busy || phase()) return;
    if (bet.held) return;
    skipRoll();
    const sp = splitBet(bet.value, coins);
    if (!sp) { casino.toast(`Bet has to split evenly into ${coins} coin${coins > 1 ? 's' : ''}.`); return; }
    bet.placed(bet.value);
    busy = true; paintMode();
    SND.coins(sp.coins);
    held = new Set(); picked = -1; duCards = false;
    winM.textContent = '0';
    resultEl.textContent = ''; resultEl.classList.remove('cpk-won'); handEl.textContent = ''; duMsg.textContent = '';
    faceDown([0, 1, 2, 3, 4]);
    const bal = casino.hold(sp.coins * sp.coin);
    try {
      seenJp = 0;
      const v = await call('casino_vpx_deal', { p_game: game, p_coins: sp.coins, p_coin: sp.coin }, bal);
      credit = casino.balance();
      busy = false;
      show(v, [0, 1, 2, 3, 4]);
      letGo(v, [0, 1, 2, 3, 4], bal);
    } catch (err) {
      bal.release();
      casino.toast(err.message);
      await resume();
    } finally {
      busy = false; paintMode(); if (!landing) paintPaytable(view ? view.hand : null, false);
    }
  }

  async function draw() {
    if (busy || phase() !== 'deal') return;
    busy = true; paintMode();
    const before = cards.slice();
    handEl.textContent = '';
    paintPaytable(null, false);
    faceDown([0, 1, 2, 3, 4].filter(i => !held.has(i)));
    const bal = casino.hold();
    try {
      const v = await call('casino_vpx_draw', { p_holds: [...held].sort() }, bal);
      const after = v.cards || [];
      await finishRound(v, [0, 1, 2, 3, 4].filter(i => !held.has(i) || before[i] !== after[i]), bal);
    } catch (err) {
      bal.release();
      casino.toast(err.message);
      await resume();
    } finally {
      busy = false; paintMode(); paintCards();
    }
  }

  async function collect() {
    if (busy || phase() !== 'won') return;
    busy = true; paintMode();
    const bal = casino.hold();
    try { const v = await call('casino_vpx_collect', {}, bal); await finishRound(v, [], bal); } catch (err) { bal.release(); casino.toast(err.message); await resume(); }
    busy = false; paintMode();
  }

  async function double() {
    if (busy || phase() !== 'won') return;
    skipRoll();
    busy = true; paintMode();
    try {
      const v = await casino.rpc('casino_vpx_double', {});
      casino.setBalance(v.balance);
      busy = false; picked = -1;
      handEl.textContent = '';
      // the dealer's card turns over, the four face down cards slide in
      show(v, [0, 1, 2, 3, 4]);
    } catch (err) { casino.toast(err.message); await resume(); }
    busy = false; paintMode(); paintCards();
  }

  async function pickCard(i) {
    if (busy || phase() !== 'double' || i < 1) return;
    busy = true; picked = i; paintMode(); paintCards();
    SND.hold(true);
    const bal = casino.hold();
    try {
      const v = await call('casino_vpx_pick', { p_idx: i - 1 }, bal);
      await sleep(reducedMotion() ? 0 : 350);   // a beat of suspense on the lifted card
      // the card picked turns over first, then the rest
      await finishRound(v, [i, ...[1, 2, 3, 4].filter(j => j !== i)], bal);
    } catch (err) { bal.release(); casino.toast(err.message); await resume(); }
    busy = false; paintMode(); paintCards();
  }

  function toggle(i) {
    if (phase() === 'double') { pickCard(i); return; }
    if (phase() !== 'deal' || busy) return;
    if (held.has(i)) held.delete(i); else held.add(i);
    SND.hold(held.has(i));
    paintCards();
  }

  async function resume() {
    try {
      const v = await casino.rpc('casino_vpx_state', {});
      casino.setBalance(v.balance);
      credit = casino.balance() || credit;
      seenJp = ((v && v.jackpots) || []).length;
      if (v.status === 'open') {
        if (v.coins) coins = Number(v.coins);
        bet.value = v.bet;
        show(v, []);
      } else {
        view = null;
        paintMode(); paintCards(); paintPaytable(null, false);
        if (!cards.some(c => c != null)) hintEl.textContent = 'Pick a game, a bet and hit Deal';
      }
    } catch (err) {
      casino.toast(err.message);
    }
  }

  slots.forEach((s, i) => {
    s.addEventListener('click', () => toggle(i));
    s.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(i); }
    });
  });
  holdBtns.forEach((b, i) => b.addEventListener('click', () => toggle(i)));
  el.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => {
    if (phase() || busy) return;
    game = b.dataset.g;
    try { localStorage.setItem(GAME_KEY, game); } catch { /* fine */ }
    paintPaytable(null, false); paintCards();
  }));
  el.querySelectorAll('[data-coins]').forEach(b => b.addEventListener('click', () => {
    if (phase() || busy) return;
    coins = Number(b.dataset.coins);
    bet.refit();
    SND.coins(1);
    paintPaytable(null, false);
  }));
  $('[data-du]').addEventListener('click', () => {
    doubleOn = !doubleOn;
    try { localStorage.setItem(DU_KEY, doubleOn ? '1' : '0'); } catch { /* fine */ }
    paintPaytable(view && view.hand, false);
    casino.toast(doubleOn ? 'Double up on: after a win you can collect or double it.' : 'Double up off: wins go straight to your balance.');
  });
  sndBtn.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); paintSound(); SND.hold(true); });
  // a tap anywhere on the screen finishes the count-up, like hitting a button on the real thing
  glass.addEventListener('pointerdown', skipRoll);
  // the BET meter follows the bet box
  const betSync = () => requestAnimationFrame(paintMeters);
  betBox.addEventListener('input', betSync); betBox.addEventListener('change', betSync); betBox.addEventListener('click', betSync);
  // the CREDIT meter follows the wallet between rounds (a daily chest, a bonus)
  const sync = setInterval(() => { if (!el.isConnected) { clearInterval(sync); fx?.destroy(); return; } paintMeters(); }, 1000);
  dealBtn.addEventListener('click', deal);
  drawBtn.addEventListener('click', draw);
  collectBtn.addEventListener('click', collect);
  doubleBtn.addEventListener('click', double);

  paintSound();
  paintPaytable(null, false);
  paintMode();
  resume();
}
