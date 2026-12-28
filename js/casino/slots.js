// js/casino/slots.js: Picky's slot machine for the Losers Casino.
//
// THE SERVER DECIDES, THE REELS PERFORM. casino_slots_spin draws the stops and
// settles the money before this file animates anything; each reel is then
// spun onto the stop it was handed (same strips as slotsLogic.js, which mirrors
// the SQL). Nothing here can change an outcome.
//
// The reel itself borrows from js/slots.js: a column of symbols in an
// overflow-hidden window, animated on `top` (Safari will not animate a transform
// and a filter on one element together) with blur peaking mid-spin, each reel
// with its own duration so they land left to right, and a small detent bounce
// at the end. Sound is the leaderboard's synthesized set from slotsound.js, off
// by default, toggled here.

import { STRIPS, SYMBOLS, PAYTABLE, gridFor, resultText, rtp } from './slotsLogic.js';
import { freshShell } from './fresh.js';
import { scheduleClick, scheduleStop, lever, winStop, soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';
import { jackpotBoard, celebrate, SIZES_NOTE } from './jackpot.js';
import { historyPanel } from './history.js';
import { quip } from './standing.js';
import { balanceAfterResult } from './pace.js';
import { FX } from './fx.js';
import { bonusBox, setBonus } from './bonus.js';
import { loadRanks } from './rank.js';
import { injectReelCss, spinColumn, smear, anticipate, meters as makeMeters, ladder, ring, bigWin, smallWin, windowY, paidOut } from './reelfx.js';

// --- symbols ---------------------------------------------------------------

const SVG = {
  // Picky: the mascot from js/picky.js, centered in a square.
  picky: `<svg viewBox="4 -6 112 92" aria-hidden="true"><g>
    <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
    <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
    <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity=".9"/>
    <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity=".9"/>
    <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
    <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
    <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
    <circle cx="49" cy="27" r="2.5" fill="#111"/><circle cx="73" cy="27" r="2.5" fill="#111"/>
    <path d="M42 18 L54 21 M78 18 L66 21" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M52 52 Q60 58 68 52" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  </g></svg>`,
  trophy: `<svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M30 18h40v14c0 16-8 28-20 30-12-2-20-14-20-30z" fill="#E8B923" stroke="#8a6410" stroke-width="2.5"/>
    <path d="M30 24H18c0 14 6 20 14 22M70 24h12c0 14-6 20-14 22" fill="none" stroke="#C8961A" stroke-width="5" stroke-linecap="round"/>
    <rect x="45" y="61" width="10" height="12" fill="#C8961A"/>
    <rect x="32" y="73" width="36" height="9" rx="2" fill="#7a4a1c" stroke="#3d240c" stroke-width="2"/>
    <ellipse cx="42" cy="30" rx="4" ry="8" fill="#fff6c8" opacity=".7"/>
    <path d="M50 30l3 6 6 1-4.5 4 1 6-5.5-3-5.5 3 1-6-4.5-4 6-1z" fill="#fff6c8"/>
  </svg>`,
  helmet: `<svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M18 58c-2-24 14-40 36-40 18 0 30 12 30 30v8H62l-4 10H28c-6 0-10-3-10-8z" fill="#9b1c1c" stroke="#4a0d0d" stroke-width="2.5"/>
    <path d="M30 22c10-4 24-4 34 2" stroke="#f5f0e0" stroke-width="5" fill="none" stroke-linecap="round"/>
    <circle cx="44" cy="50" r="5" fill="#2a0a0a"/>
    <path d="M62 56h26M66 56v14M76 56v14M62 70h28" stroke="#d1d5db" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M60 46h24" stroke="#4a0d0d" stroke-width="2"/>
  </svg>`,
  football: `<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(-35 50 50)">
    <ellipse cx="50" cy="50" rx="40" ry="22" fill="#7a3e14" stroke="#3d1f0a" stroke-width="2.5"/>
    <path d="M17 50 Q23 40 23 50 Q23 60 17 50M83 50 Q77 40 77 50 Q77 60 83 50" fill="#f5efe4"/>
    <line x1="34" y1="50" x2="66" y2="50" stroke="#f5efe4" stroke-width="3" stroke-linecap="round"/>
    <path d="M38 44v12M44 44v12M50 44v12M56 44v12M62 44v12" stroke="#f5efe4" stroke-width="2.5" stroke-linecap="round"/>
  </g></svg>`,
  goalpost: `<svg viewBox="0 0 100 100" aria-hidden="true">
    <rect x="12" y="84" width="76" height="6" rx="3" fill="#2f7d32"/>
    <path d="M50 86V56M22 56h56M22 56V12M78 56V12" stroke="#F2C230" stroke-width="7" stroke-linecap="round" fill="none"/>
    <path d="M50 86V56M22 56h56M22 56V12M78 56V12" stroke="#a37f0e" stroke-width="1.5" stroke-linecap="round" fill="none" opacity=".6"/>
    <path d="M30 24c6-10 14-12 20-6" stroke="#7a3e14" stroke-width="0" fill="none"/>
    <ellipse cx="50" cy="28" rx="9" ry="5.5" fill="#7a3e14" transform="rotate(-25 50 28)"/>
  </svg>`,
  finger: `<svg viewBox="0 0 100 100" aria-hidden="true">
    <rect x="44" y="8" width="16" height="38" rx="8" fill="#5b21b6" stroke="#2e1065" stroke-width="2.5"/>
    <path d="M26 46c0-6 4-8 8-8h30c6 0 10 4 10 10v20c0 14-8 22-22 22S26 82 26 68z" fill="#6d28d9" stroke="#2e1065" stroke-width="2.5"/>
    <path d="M30 46c4-3 8-3 12 0M30 54c4-3 8-3 12 0" stroke="#2e1065" stroke-width="2" fill="none"/>
    <text x="57" y="74" font-family="Oswald,Impact,sans-serif" font-weight="700" font-size="22" text-anchor="middle" fill="#F0C75E">#1</text>
  </svg>`,
  hotdog: `<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(-20 50 50)">
    <path d="M12 54c0-8 6-12 12-12h52c6 0 12 4 12 12 0 10-8 14-14 14H26c-6 0-14-4-14-14z" fill="#E3A857" stroke="#8a5a1c" stroke-width="2.5"/>
    <rect x="8" y="42" width="84" height="14" rx="7" fill="#b5401f" stroke="#5a1d0c" stroke-width="2.5"/>
    <path d="M16 49c5-5 9 5 14 0s9 5 14 0 9 5 14 0 9 5 14 0 9 5 14 0" stroke="#F7D21E" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M14 58c0 6 6 10 12 10h48c6 0 12-4 12-10" fill="#d99a4a" stroke="#8a5a1c" stroke-width="2.5"/>
  </g></svg>`,
};

const symHTML = id => `<div class="csl-sym csl-s-${id}" data-sym="${id}" title="${SYMBOLS[id].name}">${SVG[id]}</div>`;
// the same symbol going past at full speed (blurred and smeared; js/casino/reelfx.js)
const fastHTML = id => `<div class="csl-sym csl-s-${id} crx-fast" data-sym="${id}">${SVG[id]}</div>`;

// --- Picky's mouth -----------------------------------------------------------

export const QUIPS = {
  jackpot: {
    any: ['PICKY JACKPOT! Three of me. Somebody call security.'],
    out: ['PICKY JACKPOT! Three of me. First time all year you picked right.',
      'Three Pickys! Frame it. This is your national title.'],
    in: ['PICKY JACKPOT! Save some of that luck for the playoffs.',
      'Three Pickys! {rival} is going to hear about this.'],
  },
  big: {
    any: ['A real win! Don\'t worry, I\'ll get it back by halftime.',
      'Even a loser hits one sometimes. Do not get used to it.'],
    out: ['Closest you will ever get to a trophy. Enjoy it.'],
    in: ['Big hit. Save some of that luck for the playoffs.'],
  },
  mid: {
    any: ['Look at you, winning at the kids\' table.',
      'A win! Somebody check the reels, that can\'t be right.'],
    out: ['Nice. Now do that with your picks next season.'],
    in: ['Nice. Now do that with your playoff picks.'],
  },
  hotdog: [
    'A hot dog. Congrats, you won lunch.',
    'Mustard on the payline. That\'s about your ceiling.',
  ],
  twoPicky: {
    any: ['Two of me. One short. So close.'],
    out: ['Two of me. One short. Story of your season.'],
    in: ['Two of me. One short. Do not finish one short of {rival}.'],
  },
  loss: {
    any: ['The house thanks you for your donation.',
      'Keep pulling. I\'ll keep laughing.',
      'Not even a hot dog. Brutal.'],
    out: ['Missed the playoffs and the payline. Consistent.',
      'Spinning reels, same as your picks: all wrong.',
      'That\'s the most consistent thing you\'ve done all season.'],
    in: ['Made the playoffs, missed the payline. Can\'t have everything.',
      'Burning luck in here while {rival} studies the lines. Bold.'],
  },
};
const pick1 = quip;

export function quipFor(win) {
  if (!win) return Math.random() < 0.15 ? pick1(QUIPS.loss) : null;   // the same odds every time, never more on a losing run
  if (win.name === 'Picky Jackpot') return pick1(QUIPS.jackpot);
  if (win.name === 'Two Pickys') return pick1(QUIPS.twoPicky);
  if (win.multiplier >= 25) return pick1(QUIPS.big);
  if (win.name === 'Hot Dog' || win.name === 'Two Hot Dogs') return Math.random() < 0.5 ? pick1(QUIPS.hotdog) : null;
  return pick1(QUIPS.mid);
}

// --- styles ------------------------------------------------------------------

const CSS = `
.csl{position:relative;max-width:460px;margin:0 auto;padding:.25rem 36px 1rem 4px;color:var(--cfp-ivory,#f5f0e0);overflow:hidden;--csl-h:clamp(64px,19vw,88px)}
.csl *{box-sizing:border-box}
.csl-cab{position:relative;margin:0 auto;padding:.7rem .7rem .9rem;border-radius:1.4rem;border:3px solid transparent;
  background:linear-gradient(180deg,#2a1d10 0%,#140d07 55%,#0b0806 100%) padding-box,
    linear-gradient(160deg,#fff4c2 0%,#b8860b 18%,#ffe9a0 32%,#7a5410 52%,#f0c75e 70%,#8a6410 86%,#fff1b8 100%) border-box;
  box-shadow:0 0 0 2px #000,0 0 0 5px rgba(218,165,32,.3),inset 0 2px 0 rgba(255,255,255,.14),inset 0 -6px 14px rgba(0,0,0,.6),0 18px 40px rgba(0,0,0,.6)}

.csl-marquee{position:relative;text-align:center;padding:.45rem .5rem .55rem;margin:0 .2rem .6rem;border-radius:.9rem;overflow:hidden;
  background:radial-gradient(ellipse at 50% 0%,#7a1a12 0%,#3a0806 55%,#1e0303 100%);border:2px solid var(--cfp-gold-2,#F0C75E);
  box-shadow:inset 0 2px 0 rgba(255,255,255,.25),inset 0 -3px 6px rgba(0,0,0,.35)}
/* the lit topper's plastic face: a soft sheen across it */
.csl-marquee::after{content:'';position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(115deg,rgba(255,255,255,0) 20%,rgba(255,255,255,.16) 30%,rgba(255,255,255,0) 42%),linear-gradient(180deg,rgba(255,255,255,.14),rgba(255,255,255,0) 45%)}
.csl-title{font:700 clamp(1.05rem,5.4vw,1.45rem)/1.05 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;
  color:#fff3c4;text-shadow:0 2px 0 #3a0a00}
.csl-sub{font:600 .72rem/1.2 'Oswald',sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#f5d9a0;opacity:.8;margin-top:.15rem}
.csl-bulbs{display:flex;justify-content:space-between;padding:0 .3rem;margin-top:.35rem}
.csl-bulbs i{width:7px;height:7px;border-radius:50%;background:#7a5a10;box-shadow:none}
.csl-bulbs i.on{background:#ffe9a8;box-shadow:0 0 6px 2px rgba(255,214,102,.8)}
.csl-window{position:relative;display:flex;gap:.4rem;padding:.45rem;border-radius:.9rem;--crx-fill:#0a0705;
  border:2px solid #6b4f12;box-shadow:inset 0 4px 12px rgba(0,0,0,.9),0 2px 0 rgba(255,255,255,.08)}
.csl-reel{position:relative;flex:1;height:calc(var(--csl-h) * 3);overflow:hidden;border-radius:.55rem;
  background:linear-gradient(180deg,#bfb6a0 0%,#fbf7ec 22%,#fffdf6 50%,#fbf7ec 78%,#bfb6a0 100%)}
.csl-reel::before{content:'';position:absolute;inset:0;pointer-events:none;z-index:3;
  background:linear-gradient(180deg,rgba(0,0,0,.62),rgba(0,0,0,.08) 24%,rgba(0,0,0,0) 40%,rgba(0,0,0,0) 60%,rgba(0,0,0,.08) 76%,rgba(0,0,0,.62)),
    linear-gradient(90deg,rgba(0,0,0,.18),rgba(0,0,0,0) 14%,rgba(0,0,0,0) 86%,rgba(0,0,0,.18))}
/* The column moves on transform (no layout per frame, no layout shift); the blur
   sits on its own wrapper because Safari won't animate a transform and a filter
   on one element together. */
.csl-blur{position:absolute;inset:0}
/* Motion smear: a washed-out band over the spinning column (opacity only, cheap on iPhone; a live blur filter repaints every frame). */
.csl-smear{position:absolute;inset:0;pointer-events:none;opacity:0;will-change:opacity;
  background:repeating-linear-gradient(180deg,rgba(255,253,246,.15) 0,rgba(255,253,246,.92) calc(var(--csl-h) * .5),rgba(255,253,246,.15) var(--csl-h)),
  repeating-linear-gradient(90deg,rgba(0,0,0,0) 0 9%,rgba(120,100,60,.12) 9% 10%)}
.csl-col{position:absolute;left:0;right:0;top:0;will-change:transform}
.csl-sym{height:var(--csl-h);display:flex;align-items:center;justify-content:center;padding:10%}
.csl-sym svg{width:100%;height:100%;max-width:78px;filter:drop-shadow(0 2px 1px rgba(0,0,0,.25))}
.csl-s-picky svg{max-width:96px}
.csl-payline{position:absolute;left:.15rem;right:.15rem;top:50%;height:calc(var(--csl-h) + 4px);transform:translateY(-50%);
  border-top:2px solid rgba(218,165,32,.85);border-bottom:2px solid rgba(218,165,32,.85);pointer-events:none;border-radius:.3rem}
.csl-payline::before,.csl-payline::after{content:'';position:absolute;top:50%;width:0;height:0;border:8px solid transparent;transform:translateY(-50%)}
.csl-payline::before{left:-.5rem;border-left-color:var(--cfp-gold,#DAA520)}
.csl-payline::after{right:-.5rem;border-right-color:var(--cfp-gold,#DAA520)}
.csl-payline{z-index:4}
.csl-win .csl-payline{border-color:#ffe28a;border-width:3px 0}
.csl-win .csl-sym:not(.crx-hit){opacity:.4;transition:opacity .3s}
.csl-jackpot .csl-cab{animation:csl-shake .09s linear 10}
@keyframes csl-shake{0%{transform:translateX(-2px)}50%{transform:translateX(2px)}100%{transform:translateX(0)}}
.csl-result{min-height:2.4rem;margin:.3rem 0 .5rem;text-align:center;font:700 1.25rem/2.4rem 'Oswald',sans-serif;letter-spacing:.04em;
  color:#d1d5db;background:#050505;border:1px solid #3a2b0c;border-radius:.6rem;text-transform:uppercase;font-variant-numeric:tabular-nums}
.csl-result.is-win{color:#ffe28a}
.csl-result.is-loss{color:#9ca3af}
.csl-bet{margin:.25rem 0 .6rem}
.csl-row{display:flex;align-items:stretch;gap:.6rem}
.csl-spin{flex:1;min-height:64px;border:0;border-radius:999px;cursor:pointer;
  font:700 1.6rem/1 'Oswald',sans-serif;letter-spacing:.14em;color:#2a1600;text-transform:uppercase;
  background:radial-gradient(ellipse at 50% 30%,#fff1b8 0%,#F0C75E 35%,#DAA520 70%,#a8770f 100%);
  box-shadow:0 5px 0 #6b4a06,0 8px 18px rgba(0,0,0,.55),inset 0 2px 0 rgba(255,255,255,.6)}
.csl-spin:active:not(:disabled){transform:translateY(3px);box-shadow:0 2px 0 #6b4a06,0 4px 10px rgba(0,0,0,.5),inset 0 2px 0 rgba(255,255,255,.6)}
.csl-spin:disabled{filter:grayscale(.55) brightness(.7);cursor:not-allowed}
.csl-spin:focus-visible,.csl-mute:focus-visible,.csl-pay summary:focus-visible{outline:3px solid #fff;outline-offset:2px}
.csl-mute{width:56px;min-height:64px;border-radius:1rem;border:1px solid rgba(218,165,32,.5);background:#0a0b0d;color:var(--cfp-gold-2,#F0C75E);
  font-size:1.4rem;cursor:pointer}
.csl-lever{position:absolute;right:-34px;top:20%;width:30px;height:140px;z-index:2;--pull:0;cursor:grab;
  touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
.csl-lever::before{content:'';position:absolute;left:-14px;right:-6px;top:-10px;bottom:-6px}
.csl-lever.is-drag{cursor:grabbing}
.csl-lv-mount{position:absolute;left:-7px;bottom:-4px;width:26px;height:36px;border-radius:6px 11px 11px 6px;
  background:linear-gradient(90deg,#3a2b0c,#8a6410 40%,#F0C75E 58%,#6b4f12);border:2px solid #000;box-shadow:0 3px 6px rgba(0,0,0,.6)}
.csl-lv-mount::after{content:'';position:absolute;left:8px;top:6px;width:6px;height:20px;border-radius:3px;background:#120c05}
.csl-lv-rod{position:absolute;left:12px;top:15px;bottom:14px;width:6px;border-radius:3px;
  background:linear-gradient(90deg,#6b7280,#f3f4f6 45%,#9ca3af);transform-origin:50% 100%;
  transform:scaleY(calc(1 - var(--pull) * .865));transition:transform .45s cubic-bezier(.3,1.45,.5,1)}
.csl-lv-knob{position:absolute;left:0;top:0;width:30px;height:30px;border-radius:50%;
  background:radial-gradient(circle at 35% 30%,#ffd6d6 0,#ff6b6b 18%,#b91c1c 58%,#5a0b0b 100%);
  box-shadow:0 3px 6px rgba(0,0,0,.55),inset 0 -3px 4px rgba(0,0,0,.35);
  transform:translateY(calc(var(--pull) * 96px));transition:transform .45s cubic-bezier(.3,1.45,.5,1)}
.csl-lever.is-drag .csl-lv-rod,.csl-lever.is-drag .csl-lv-knob{transition:none}
.csl-pulled .csl-lever{--pull:1}
.csl-lever.is-off{cursor:not-allowed}.csl-lever.is-off .csl-lv-knob{filter:grayscale(.7) brightness(.7)}
.csl-lever:focus-visible{outline:3px solid #fff;outline-offset:6px;border-radius:8px}
.csl-pay{margin:.9rem auto 0;border:1px solid rgba(218,165,32,.4);border-radius:.8rem;background:#0b0b0d}
.csl-pay summary{min-height:48px;display:flex;align-items:center;justify-content:space-between;padding:0 1rem;cursor:pointer;list-style:none;
  font:600 .9rem 'Oswald',sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E)}
.csl-pay summary::-webkit-details-marker{display:none}
.csl-pay summary::after{content:'+';font-size:1.3rem}.csl-pay[open] summary::after{content:'\\2212'}
.csl-pay table{width:100%;border-collapse:collapse;font:500 .95rem 'Oswald',sans-serif}
.csl-pay td{padding:.3rem .6rem;border-top:1px solid #1f1f22;vertical-align:middle}
.csl-pay td:last-child{text-align:right;color:var(--cfp-gold-2,#F0C75E);font-weight:700;white-space:nowrap}
.csl-pay .csl-mini{display:inline-flex;gap:2px;vertical-align:middle;margin-right:.4rem}
.csl-pay .csl-mini span{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;background:#f6f1e3;border-radius:5px;padding:2px}
.csl-pay .csl-mini span.any{background:#26262a;color:#9ca3af;font-size:.7rem}
.csl-pay .csl-mini svg{width:100%;height:100%}
.csl-pay-name{color:#e5e7eb;font-size:.85rem}
.csl-pay p{margin:0;padding:.55rem .9rem .8rem;color:#9ca3af;font:400 .8rem/1.4 system-ui,sans-serif}
.csl-coins{position:absolute;inset:0;pointer-events:none;overflow:hidden}
@media (min-width:700px){.csl{--csl-h:96px}}
@media (prefers-reduced-motion:reduce){.csl-jackpot .csl-cab{animation:none}
  .csl-lv-rod,.csl-lv-knob{transition:none}}
/* iPhone portrait: reels, result, bet and Spin in one screen (Charlie, 2026-12-12) */
@media (max-width:480px){
  .csl{--csl-h:min(19vw,52px);padding-bottom:.4rem}
  .csl-jp .cjp{margin-bottom:.3rem}.csl-jp .cjp-m{padding:.2rem .2rem .15rem}.csl-jp .cjp-s{display:none}.csl-jp .cjp-v{font-size:.95rem}
  .csl-cab{padding:.45rem .5rem .55rem}
  .csl-marquee{padding:.25rem .4rem;margin-bottom:.35rem}.csl-sub{display:none}
  .csl-result{min-height:1.6rem;margin:.25rem 0;font-size:1rem;line-height:1.6rem}
  .crx-meters{margin-top:.3rem}.crx-m b{font-size:.9rem}
  .csl-row{gap:.4rem}.csl-spin{min-height:50px}.csl-mute{min-height:50px;width:48px}
  .csl-lever{height:110px}
}
/* a short phone (iPhone SE class): shorter reels so Spin stays on screen */
@media (max-width:480px) and (max-height:740px){.csl{--csl-h:min(17vw,45px)}}
`;

function injectCss() {
  if (document.getElementById('casino-slots-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-slots-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// --- reel motion ---------------------------------------------------------------

const EASE = [0.15, 0.55, 0.22, 1];              // quick start, long slow finish

function bezAt(t, a, b) { const u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t; }
/** Fraction of the TIME at which the reel has covered fraction y of its distance. */
function timeOfProgress(y) {
  const [x1, y1, x2, y2] = EASE;
  let lo = 0, hi = 1, t = y;
  for (let i = 0; i < 22; i++) { t = (lo + hi) / 2; if (bezAt(t, y1, y2) < y) lo = t; else hi = t; }
  return bezAt(t, x1, x2);
}

function scheduleReelSound(turns, ms, offsetMs) {
  if (!soundEnabled()) return;
  const MIN_GAP = 0.05;
  let last = -1;
  for (let k = 1; k < turns; k++) {
    const at = (offsetMs + timeOfProgress(k / turns) * ms) / 1000;
    const gap = at - last;
    if (last >= 0 && gap < MIN_GAP) continue;
    scheduleClick(at, Math.min(1, 0.4 + gap * 3), Math.max(0, Math.min(1, (gap - 0.08) / 0.5)));
    last = at;
  }
  scheduleStop((offsetMs + ms) / 1000);
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;

// --- mount ---------------------------------------------------------------------

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  injectReelCss();
  const odds = rtp();
  const fmt = n => Number(n || 0).toLocaleString('en-US');

  el.innerHTML = `
    <div class="csl" data-state="idle">
      <div class="csl-jp"></div>
      <div class="csl-cab">
        <div class="csl-lever" data-testid="slots-lever" role="button" tabindex="0" aria-label="Pull the lever to spin"><span class="csl-lv-mount"></span><span class="csl-lv-rod"></span><span class="csl-lv-knob"></span></div>
        <div class="csl-marquee">
          <div class="csl-title">Picky's Loser Slots</div>
          <div class="csl-sub">Three Pickys pays 250x</div>
          <div class="csl-bulbs" aria-hidden="true">${'<i></i>'.repeat(14)}</div>
        </div>
        <div class="csl-window crx-chrome" role="img" aria-label="Slot reels">
          ${[0, 1, 2].map(r => `<div class="csl-reel" data-testid="slots-reel-${r}" data-reel="${r}"><div class="csl-blur"><div class="csl-col"></div></div><div class="csl-smear"></div></div>`).join('')}
          <div class="csl-payline" aria-hidden="true"></div>
          <div class="crx-glass" aria-hidden="true"></div>
        </div>
        <div class="csl-meters"></div>
        <div class="csl-result" data-testid="slots-result" aria-live="polite">Pull it, loser</div>
        <div class="csl-bonus"></div>
        <div class="csl-bet"></div>
        <div class="csl-row">
          <button type="button" class="csl-spin" data-testid="slots-spin">Spin</button>
          <button type="button" class="csl-mute" data-testid="slots-mute" aria-pressed="false"></button>
        </div>
      </div>
      <details class="csl-pay" data-testid="slots-paytable">
        <summary>Paytable</summary>
        <table><tbody>
          ${PAYTABLE.map(p => `<tr><td><span class="csl-mini">${p.show.map(s => s
            ? `<span>${SVG[s]}</span>` : '<span class="any">any</span>').join('')}</span>
            <span class="csl-pay-name">${p.name}${p.any ? ' (any spot)' : ''}</span></td><td>${p.multiplier}x</td></tr>`).join('')}
        </tbody></table>
        <p>Center line only. Pays are total returned, bet included. Every spin also feeds the progressive Mini and Minor, which must drop before they reach their cap. ${SIZES_NOTE} One pay per spin, the biggest. Returns ${(odds.rtp * 100).toFixed(1)}% over the long run and about 1 spin in ${(1 / odds.hitRate).toFixed(1)} pays something. The house always wins. So does Picky.</p>
      </details>
      <div class="csl-coins" aria-hidden="true"></div>
      <div class="csl-hist"></div>
    </div>`;

  const root = el.querySelector('.csl');
  const reels = [...root.querySelectorAll('.csl-reel')];
  const cols = reels.map(r => r.querySelector('.csl-col'));
  const smears = reels.map(r => r.querySelector('.csl-smear'));
  const resultEl = root.querySelector('.csl-result');
  const spinBtn = root.querySelector('.csl-spin');
  const muteBtn = root.querySelector('.csl-mute');
  const coins = root.querySelector('.csl-coins');
  const bulbs = [...root.querySelectorAll('.csl-bulbs i')];
  const bet = casino.betInput(root.querySelector('.csl-bet'), { initial: 100, testid: 'slots-bet' });
  jackpotBoard(root.querySelector('.csl-jp'), { compact: true, testid: 'slots-jackpots', bet: () => bet.value });
  const hist = historyPanel(root.querySelector('.csl-hist'), casino, 'slots', { testid: 'slots-history' });
  const meter = makeMeters(root.querySelector('.csl-meters'), casino, { testid: 'slots-meters' });
  meter.bet(bet.value);
  let bonus = null;                      // bonus bets (bonus.js): the stake is Picky's, a win is real chips
  const stake = () => (bonus?.on ? bonus.stake : bet.value);
  const cab = root.querySelector('.csl-cab');
  const payline = root.querySelector('.csl-payline');

  // Idle face: a fixed, non-paying line.
  let current = [1, 5, 9];
  gridFor(current).forEach((cells, r) => { cols[r].innerHTML = cells.map(symHTML).join(''); });

  // Marquee bulbs: a slow chase, fast while spinning or winning.
  let chase = 0, chaseFast = false;
  const tick = () => {
    // Nothing to chase on a hidden tab or a game tab nobody is looking at.
    if (document.hidden || root.offsetParent === null) return;
    chase++;
    bulbs.forEach((b, i) => b.classList.toggle('on', (i + chase) % 3 === 0));
  };
  let bulbTimer = null;
  const setChase = fast => {
    if (reducedMotion()) { bulbs.forEach((b, i) => b.classList.toggle('on', i % 2 === 0)); return; }
    if (bulbTimer && fast === chaseFast) return;
    clearInterval(bulbTimer);
    chaseFast = fast;
    bulbTimer = setInterval(tick, fast ? 90 : 450);
  };
  setChase(false);

  const paintMute = () => {
    const on = soundEnabled();
    muteBtn.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on
      ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
      : '<path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'}</svg>`;
    muteBtn.setAttribute('aria-pressed', String(on));
    muteBtn.setAttribute('aria-label', on ? 'Sound on, tap to mute' : 'Sound off, tap to unmute');
  };
  paintMute();
  muteBtn.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); });
  document.addEventListener('casino:sound', paintMute);   // Video Slots has the same switch

  /** Spin reel r from `from` to `to`, landing after ms. */
  function spinReel(r, from, to, minTurns, ms) {
    const strip = STRIPS[r], n = strip.length;
    const h = reels[r].clientHeight / 3;
    // Symbols fall downward: the column, read top to bottom, ends (at top 0)
    // showing to-1, to, to+1 and starts `turns` rows further down showing
    // from-1, from, from+1. The rows in between go past at full speed, so they
    // are drawn blurred (crisp for the first few out and the last few in, where
    // the reel is slow enough to read).
    const turns = minTurns + (((from - to - minTurns) % n) + n) % n;
    const crispIn = Math.max(5, Math.round(turns * 0.2));
    const items = [];
    for (let j = 0; j <= turns + 2; j++) {
      const id = strip[(((to - 1 + j) % n) + n) % n];
      items.push(j >= crispIn && j < turns - 2 && !reducedMotion() ? fastHTML(id) : symHTML(id));
    }
    cols[r].innerHTML = items.join('');
    smear(smears[r], ms);
    return spinColumn(cols[r], h, -turns * h, ms, { easing: `cubic-bezier(${EASE.join(',')})`, bounce: 0.09 });
  }

  let fx = null;
  function burstCoins(mult) {
    if (reducedMotion()) return;
    fx ||= new FX(coins, { z: 1 });
    const r = coins.getBoundingClientRect(), w = reels[1].getBoundingClientRect();
    smallWin(fx, w.left + w.width / 2 - r.left, w.top + w.height / 2 - r.top, mult);
  }

  function highlight(line, win) {
    if (!win) return;
    let idx = [0, 1, 2];
    if (win.name === 'Two Pickys') idx = idx.filter(i => line[i] === 'picky');
    else if (win.name === 'Two Hot Dogs' || win.name === 'Hot Dog') idx = idx.filter(i => line[i] === 'hotdog');
    for (const i of idx) cols[i].children[1]?.classList.add('crx-hit');
    // the payline blinks, the way the lamp behind it flashes on a hit
    if (payline.animate && !reducedMotion()) {
      payline.animate([{ opacity: 1 }, { opacity: 0.15 }], { duration: 520, iterations: 4, easing: 'steps(1, end)' });
    }
  }

  let spinning = false;
  let keys = false;

  // Same guard for the button and the lever: not while the reels run, not
  // broke, not without a bet. The server still refuses anything bad.
  const ready = () => !spinning && (bonus?.on || Math.floor(casino.balance() || 0) >= 1) && stake() >= 1;
  const leverEl = root.querySelector('.csl-lever');
  function paintReady() {
    const ok = ready();
    if (!spinning) meter.bet(stake());
    if (!spinning) spinBtn.disabled = !ok;
    leverEl.classList.toggle('is-off', !ok);
    leverEl.setAttribute('aria-disabled', String(!ok));
  }
  const betHost = root.querySelector('.csl-bet');
  ['input', 'change', 'click'].forEach(ev => betHost.addEventListener(ev, () => setTimeout(paintReady, 0)));
  document.addEventListener('casino:balance', paintReady);
  bonus = bonusBox(root.querySelector('.csl-bonus'), { chips: betHost, testid: 'slots-bonus', note: 'No jackpots on these.', change: paintReady });

  async function doSpin() {
    if (!ready()) { paintReady(); return; }
    const amount = stake(), free = bonus.on;
    if (!free) bet.placed(amount);
    keys = document.activeElement === spinBtn;   // Space or Enter spins again without a new click
    spinning = true;
    spinBtn.disabled = true;
    bet.disable(true);
    bonus.busy(true);
    paintReady();
    root.dataset.state = 'spinning';
    root.classList.remove('csl-win', 'csl-jackpot');
    root.classList.add('csl-pulled');
    setTimeout(() => root.classList.remove('csl-pulled'), 380);
    const prev = [resultEl.className, resultEl.textContent];
    resultEl.className = 'csl-result';
    resultEl.textContent = 'Spinning...';
    unlock();
    winStop();
    lever();
    setChase(true);

    let res;
    const held = casino.hold(free ? 0 : amount);   // the bet leaves the header now; the rest waits for the reels (hold.js)
    try {
      // casino_slot_spin('classic') = the same strips and paytable, plus the progressive slice
      res = free ? await casino.rpc('casino_bonus_bet', { p_game: 'slots', p_bet: amount })
        : await casino.rpc('casino_slot_spin', { p_machine: 'classic', p_bet: amount });
    } catch (err) {
      held.release();
      casino.toast(err.message);
      [resultEl.className, resultEl.textContent] = prev;
      if (free) loadRanks(casino);   // no answer: it may have gone in, so ask what's left (the shell asks for the balance)
      else if (!err.code) hist.lost('spin');   // no answer: it may have gone through
      finish();
      return;
    }

    held.land(res.balance);
    try { await perform(res, amount, held); }
    finally { held.release(); if (free) setBonus(res.bonus); finish(); }
    casino.roundOver();
  }

  async function perform(res, amount, held) {
    const quick = reducedMotion();
    const plan = quick
      ? [{ turns: 3, ms: 260 }, { turns: 4, ms: 380 }, { turns: 5, ms: 500 }]
      : [{ turns: 23, ms: 1300 }, { turns: 32, ms: 1800 }, { turns: 41, ms: 2350 }];
    // ANTICIPATION: the first two reels have landed two Pickys (the jackpot is
    // one away) or two Trophies on the line, so the last reel glows and crawls
    // in a second and a half later. It reads only the two reels already showing,
    // never the third reel's stop: honest reels, no near-miss logic.
    const line = res.line || [];
    const close = !quick && line[0] && line[0] === line[1] && (line[0] === 'picky' || line[0] === 'trophy');
    if (close) plan[2] = { turns: plan[2].turns + 30, ms: plan[2].ms + 1600 };
    meter.bet(amount);
    meter.win(0);
    meter.ahead(false);
    plan.forEach(p => scheduleReelSound(p.turns, p.ms, 0));
    let unAntic = null;
    const anticT = close ? setTimeout(() => { unAntic = anticipate(reels[2], plan[2].ms - plan[1].ms); }, plan[1].ms + 120) : 0;
    await Promise.all(res.stops.map((s, r) => spinReel(r, current[r], s, plan[r].turns, plan[r].ms)));
    clearTimeout(anticT);
    unAntic?.();
    current = res.stops.slice();

    const jackpotParty = !!(res.jackpots && res.jackpots.length);
    const party = jackpotParty ? celebrate(res.jackpots, casino) : null;
    if (!bonus.on) hist?.refresh(true, res.history);
    // Everything about the result plays at its real size: what the reels paid against the bet (reelfx.js ladder)
    const pay = paidOut(res);
    const rung = ladder(pay, amount);
    resultEl.textContent = jackpotParty && !res.win ? 'Jackpot!' : rung.win || !res.win ? resultText({ ...res, payout: pay }) : `${res.win.name}. ${rung.text}`;
    const q = quipFor(res.win);
    if (q && !(jackpotParty && !res.win)) casino.say(q);
    if (rung.win) {
      resultEl.classList.add('is-win');
      root.classList.add('csl-win');
      highlight(res.line, res.win);
      meter.ahead(true);
      setChase(true);
      if (res.win.name === 'Picky Jackpot') root.classList.add('csl-jackpot');
    } else if (jackpotParty) resultEl.classList.add('is-win');
    else if (pay < amount) resultEl.classList.add('is-loss');
    if (pay > 0) {
      const credTo = casino.balance() + pay;
      const count = (ms, ticks) => meter.roll(0, pay, credTo - pay, credTo, ms, { ticks });
      if (rung.takeover && !jackpotParty && !quick) {
        const roll = count(rung.ms * 0.72, false);   // the card's own count ticks
        await bigWin(cab, { amount: pay, tier: rung, sub: res.win.name, y: windowY(cab, root.querySelector('.csl-window')) });
        roll.skip();
        await roll.done;
      } else {
        if (rung.coins) burstCoins(pay / amount);
        if (!jackpotParty) ring(rung);   // a progressive has its own fanfare
        await count(quick ? 0 : rung.ms, rung.ticks).done;
      }
    }
    await party;
    await balanceAfterResult(held);   // the header moves after the result is up
  }

  function finish() {
    spinning = false;
    bonus.busy(false);
    meter.bet(stake());
    bet.disable(false);
    root.dataset.state = 'idle';
    setChase(false);
    paintReady();
    if (keys && document.activeElement === document.body) spinBtn.focus({ preventScroll: true });
  }

  spinBtn.addEventListener('click', doSpin);
  paintReady();

  // THE LEVER. Grab the handle, drag it down past the catch and let go to spin;
  // let go short of it and it springs back with nothing spent. Pointer events
  // cover mouse, pen and touch; touch-action:none on the lever keeps a pull from
  // scrolling the page or starting pull-to-refresh.
  const TRAVEL = 96;          // px the knob can travel (matches the CSS)
  const CATCH = 0.6;          // fraction of TRAVEL that counts as a pull
  let drag = null;
  const setPull = p => leverEl.style.setProperty('--pull', p.toFixed(3));
  const letGo = () => { leverEl.classList.remove('is-drag'); leverEl.style.removeProperty('--pull'); };
  leverEl.addEventListener('pointerdown', e => {
    if (drag || e.button > 0) return;
    e.preventDefault();
    if (!ready()) { if (!spinning && Math.floor(casino.balance() || 0) < 1) casino.toast('No Picky Bucks, no pull.'); return; }
    drag = { id: e.pointerId, y: e.clientY, pull: 0 };
    try { leverEl.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    leverEl.classList.add('is-drag');
    setPull(0);
  });
  leverEl.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    drag.pull = Math.max(0, Math.min(1, (e.clientY - drag.y) / TRAVEL));
    setPull(drag.pull);
  });
  const release = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const pulled = !cancelled && drag.pull >= CATCH;
    drag = null;
    letGo();
    if (pulled && !bet.held) doSpin();   // a just-clamped bet waits for the next pull
  };
  leverEl.addEventListener('pointerup', e => release(e, false));
  leverEl.addEventListener('pointercancel', e => release(e, true));
  leverEl.addEventListener('lostpointercapture', e => release(e, true));
  leverEl.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    doSpin();
  });
}
