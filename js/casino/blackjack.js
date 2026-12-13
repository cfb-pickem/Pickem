// js/casino/blackjack.js: the blackjack felt for Picky's Losers Casino.
//
// export default mount(el, casino). Shared tables of 1 to 6 seats (solo is a
// private one-seat table). NOTHING HERE DECIDES ANYTHING: the cards, the timers
// and the money all live in Postgres (20261210150100_casino_blackjack.sql). This
// file sits you down (casino_sit), polls casino_bj_state about every 1.2 s while
// you're seated and the tab is visible, sends bets and moves, and draws whatever
// the server says happened. At a shared table every seat shows its stack, its
// chips in the betting circle, its last move and its result, seats act in turn
// (20261213020000_casino_live_tables.sql), and a Realtime poke after each of my
// moves makes the other phones fetch right away (live.js).
import { cardRank, cardSuit, isRed, RANKS, SUITS } from './blackjackLogic.js';
import { freshShell } from './fresh.js';
import { tableLink, chips, anim, RING, ringTick, injectLiveCss, face, rollNums, delta } from './live.js';
import { dealerStage, dealerAt, line, handoffText } from './dealer.js';
import { quip } from './standing.js';
import { PACE, balanceAfterResult } from './pace.js';

const CSS = `
.cbj{--felt:#0b5d3b;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  background:radial-gradient(ellipse at 50% 20%,#13804f 0%,#0b5d3b 55%,#073d27 100%);border-radius:1rem;
  border:2px solid rgba(218,165,32,.55);box-shadow:inset 0 0 40px rgba(0,0,0,.45);padding:.6rem .6rem .8rem;
  max-width:760px;margin:0 auto;overflow:hidden;-webkit-tap-highlight-color:transparent}
.cbj *{box-sizing:border-box}
.cbj-top{display:flex;align-items:center;gap:.5rem;min-height:44px;flex-wrap:wrap}
.cbj-tinfo{flex:1;min-width:0;font:600 .8rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E)}
.cbj-tinfo span{white-space:nowrap}
.cbj-clock{font:600 .85rem 'Oswald',sans-serif;color:var(--cfp-ivory,#f5f0e0);background:rgba(0,0,0,.35);border-radius:999px;padding:.3rem .7rem;white-space:nowrap}
.cbj-clock:empty{display:none}
.cbj-clock.cbj-hurry{color:#ffb4b4}
.cbj-btn{min-height:48px;border:0;border-radius:.7rem;font:600 1rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;
  color:#fff;background:#1d1d1d;box-shadow:0 3px 0 rgba(0,0,0,.5);cursor:pointer;touch-action:manipulation;padding:0 .8rem}
.cbj-btn:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 rgba(0,0,0,.5)}
.cbj-btn:disabled{opacity:.35;cursor:not-allowed}
.cbj-gold{background:linear-gradient(180deg,var(--cfp-gold-2,#F0C75E),var(--cfp-gold,#DAA520));color:#000}
.cbj-hit{background:#1e9c4a}.cbj-stand{background:#c62a3a}.cbj-dbl{background:#2a6ad1}.cbj-spl{background:#7b2fbf}
.cbj-ghost{background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.25);box-shadow:none;font-size:.8rem;min-height:44px}
.cbj-lobby{text-align:center;padding:1.2rem .4rem}
.cbj-lobby h3{font:700 1.6rem/1.1 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E);margin:.2rem 0 .4rem;letter-spacing:.04em}
.cbj-lobby p{margin:.2rem auto .9rem;max-width:30rem;color:#e5e7eb;font-size:.95rem}
.cbj-lobby .cbj-row{max-width:26rem;margin:0 auto}
.cbj-row{display:flex;gap:.5rem}.cbj-row>*{flex:1}
.cbj-area{display:flex;flex-direction:column;align-items:center;gap:.3rem;padding:.3rem 0}
.cbj-label{font:600 .7rem 'Oswald',sans-serif;letter-spacing:.16em;text-transform:uppercase;opacity:.75}
.cbj-total{display:inline-block;min-width:44px;height:27px;line-height:23px;padding:.1rem .6rem;border-radius:999px;background:rgba(0,0,0,.45);font-weight:800;font-size:1rem;text-align:center}
.cbj-total:empty{visibility:hidden}
.cbj-cards{display:flex;justify-content:center;min-height:82px;perspective:600px}
.cbj-card{position:relative;width:56px;height:80px;border-radius:7px;background:#fff;color:#111;box-shadow:0 3px 8px rgba(0,0,0,.5);flex:none}
.cbj-card+.cbj-card{margin-left:-20px}
.cbj-card.cbj-red{color:#d0142c}
.cbj-rk{position:absolute;top:3px;left:5px;font-size:21px;font-weight:900;line-height:1;letter-spacing:-1px}
.cbj-st{position:absolute;top:24px;left:6px;font-size:15px;line-height:1}
.cbj-big{position:absolute;bottom:4px;right:6px;font-size:30px;line-height:1}
.cbj-back{background:repeating-linear-gradient(45deg,#8b0d1e 0 6px,#b3142b 6px 12px);border:3px solid #fff}
.cbj-back::after{content:"";position:absolute;inset:5px;border:2px solid var(--cfp-gold,#DAA520);border-radius:4px}
@keyframes cbj-in{0%{transform:translate(90px,-140px) rotate(26deg) scale(.8);opacity:0}12%{opacity:1}55%{transform:translate(18px,-46px) rotate(9deg) scale(1.06)}82%{transform:translate(-2px,2px) rotate(-2deg) scale(.99)}100%{transform:none;opacity:1}}
@keyframes cbj-flip{0%{transform:translateY(-6px) rotateY(90deg) scale(1.1)}65%{transform:translateY(-3px) rotateY(-10deg) scale(1.05)}100%{transform:none}}
@keyframes cbj-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.cbj-in{animation:cbj-in .42s cubic-bezier(.25,.75,.35,1) both;will-change:transform}
.cbj-flip{animation:cbj-flip .38s cubic-bezier(.3,.7,.4,1) both;will-change:transform}
.cbj-others{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:.35rem;margin:.2rem 0}
.cbj-others:empty{display:none}
.cbj-seat{background:rgba(0,0,0,.28);border:2px solid transparent;border-radius:.6rem;padding:.3rem .4rem;min-width:0}
.cbj-seat.cbj-on{border-color:rgba(240,199,94,.75)}
.cbj-sname{display:flex;justify-content:space-between;gap:.3rem;font-size:.75rem;font-weight:700}
.cbj-sname b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cbj-sname i{font-style:normal;color:var(--cfp-gold-2,#F0C75E);white-space:nowrap}
.cbj-shand{display:flex;align-items:center;gap:.25rem;margin-top:.2rem;min-height:30px}
.cbj-mini{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:28px;padding:0 2px;background:#fff;color:#111;
  border-radius:4px;font-weight:800;font-size:.8rem;line-height:1;box-shadow:0 1px 3px rgba(0,0,0,.4)}
.cbj-mini+.cbj-mini{margin-left:-6px}
.cbj-mini.cbj-red{color:#d0142c}
.cbj-mtot{margin-left:auto;font-weight:800;font-size:.8rem}
.cbj-res{font:600 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E)}
.cbj-res.cbj-bad{color:#ff9aa5}
.cbj-swait{font-size:.72rem;opacity:.7;margin-top:.2rem}
.cbj-mine{border-top:1px dashed rgba(255,255,255,.18);margin-top:.3rem;padding-top:.3rem}
.cbj-hands{display:flex;justify-content:center;gap:.5rem;width:100%}
.cbj-hand{display:flex;flex-direction:column;align-items:center;gap:.25rem;padding:.35rem;border-radius:.8rem;border:2px solid transparent;min-width:0}
.cbj-hand.cbj-act{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.08)}
.cbj-hbet{font-size:.75rem;opacity:.85;white-space:nowrap}
.cbj-msg{text-align:center;font-size:.9rem;opacity:.85;padding:.4rem 0;min-height:1.6rem}
.cbj-result{text-align:center;font:700 1.35rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cfp-gold-2,#F0C75E);
  min-height:1.7rem;animation:cbj-fade .3s ease-out both}
.cbj-result.cbj-bad{color:#ff9aa5}.cbj-result.cbj-even{color:#fff}
.cbj-result:empty{animation:none}
.cbj-ctrl{display:flex;flex-direction:column;gap:.5rem;margin-top:.3rem}
.cbj-betrow{display:flex;flex-direction:column;gap:.5rem;background:rgba(0,0,0,.25);border-radius:.8rem;padding:.5rem}
.cbj-rules{margin:.6rem 0 0;text-align:center;font-size:.72rem;line-height:1.35;opacity:.75}
.cbj-mine .cbj-cards{min-height:82px}
.cbj-split .cbj-card{width:48px;height:70px}.cbj-split .cbj-card+.cbj-card{margin-left:-22px}
.cbj-split4 .cbj-card{width:40px;height:58px}.cbj-split4 .cbj-card+.cbj-card{margin-left:-20px}.cbj-split4 .cbj-big{display:none}
.cbj-hands.cbj-split4{flex-wrap:wrap}
.cbj-shoebox{display:flex;align-items:flex-end;gap:.45rem;font:600 .62rem/1.1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#d1fae5}
.cbj-shoe{position:relative;width:64px;height:16px;border-radius:3px;background:#3b2412;border:1px solid #8a6510;overflow:hidden}
.cbj-shoe i{position:absolute;left:0;top:0;bottom:0;background:repeating-linear-gradient(90deg,#f8fafc 0 2px,#cbd5e1 2px 3px)}
.cbj-shoe b{position:absolute;top:-1px;bottom:-1px;width:3px;background:#dc2626}
.cbj-tray{width:22px;height:26px;border-radius:2px;border:1px solid #8a6510;background:#2a1a0d;position:relative;overflow:hidden}
.cbj-tray i{position:absolute;left:1px;right:1px;bottom:1px;background:repeating-linear-gradient(0deg,#f8fafc 0 1px,#94a3b8 1px 2px)}
.cbj-sides{display:flex;gap:.35rem;align-items:center;justify-content:center;flex-wrap:wrap;font:600 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.cbj-sides label{display:flex;align-items:center;gap:.25rem}
.cbj-sides input{width:4.6rem;min-height:40px;background:#0a0b0d;border:1px solid rgba(218,165,32,.45);color:#fff;border-radius:.4rem;text-align:center;font:600 1rem 'Oswald',sans-serif}
.cbj-sres{font:600 .72rem/1.3 'Oswald',sans-serif;letter-spacing:.05em;color:#fde68a;text-align:center;min-height:1em}
.cbj-sres .cbj-bad{color:#fca5a5}
.cbj-ins{background:#a16207}.cbj-sur{background:#475569}
.cbj-split .cbj-rk{font-size:18px}.cbj-split .cbj-st{top:21px;font-size:13px}.cbj-split .cbj-big{font-size:25px}
/* live table: seats, stacks, betting circles, turns */
.cbj-seat{position:relative}
.cbj-seat.cbj-on{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.12);animation:cbj-glow 1.4s ease-in-out infinite}
@keyframes cbj-glow{0%,100%{box-shadow:0 0 0 0 rgba(240,199,94,0)}50%{box-shadow:0 0 14px 2px rgba(240,199,94,.55)}}
.cbj-shead{display:flex;align-items:center;gap:.4rem;min-width:0}
.cbj-av{position:relative;flex:none;width:28px;height:28px;border-radius:50%;background:#1f2937;border:2px solid rgba(255,255,255,.28);
  display:flex;align-items:center;justify-content:center;font:600 .66rem 'Oswald',sans-serif;color:#f5f0e0}
.cbj-on .cbj-av,.cbj-myturn .cbj-av{border-color:var(--cfp-gold-2,#F0C75E)}
.cbj-who{flex:1;min-width:0;line-height:1.15;text-align:left}
.cbj-who b{display:block;font-size:.76rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cbj-stk{font:600 .72rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E);font-variant-numeric:tabular-nums}
.cbj-spot{display:flex;align-items:center;gap:.4rem;margin-top:.3rem;min-height:44px}
.cbj-circle{position:relative;flex:none;width:44px;height:44px;border-radius:50%;border:2px solid rgba(255,255,255,.3);
  display:flex;align-items:flex-end;justify-content:center;gap:1px;padding-bottom:6px}
.cbj-circle.cbj-hot{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.1)}
.cbj-circle .lv-chips{width:18px}.cbj-circle .lv-chips i{width:18px;height:8px}
.cbj-sbet{min-width:0;text-align:left;font:600 .76rem/1.2 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cbj-xtra{display:flex;flex-wrap:wrap;gap:.1rem .35rem;font:600 .58rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#d1fae5}
.cbj-sst{font:600 .68rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;min-height:1.2em;margin-top:.2rem;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cbj-ok{color:#86efac}.cbj-dim{opacity:.75}.cbj-up{color:#86efac}.cbj-down{color:#fca5a5}
.cbj-seat.cbj-old .cbj-shand{opacity:.45}
.cbj-mini.cbj-fly{animation:cbj-fly .35s cubic-bezier(.2,.8,.3,1) both}
@keyframes cbj-fly{0%{opacity:0;transform:translateY(-60px) rotate(-10deg) scale(.6)}70%{opacity:1;transform:translateY(3px) rotate(2deg) scale(1.04)}100%{opacity:1;transform:none}}
.cbj-myplate{position:relative;display:flex;align-items:center;gap:.5rem;width:100%;max-width:24rem;padding:.25rem .45rem;
  border-radius:.7rem;border:2px solid transparent;background:rgba(0,0,0,.2)}
.cbj-myplate.cbj-myturn{border-color:var(--cfp-gold-2,#F0C75E);background:rgba(240,199,94,.1);animation:cbj-glow 1.4s ease-in-out infinite}
.cbj-myplate .cbj-spot{margin-top:0;margin-left:auto}
.cbj-msg b{color:var(--cfp-gold-2,#F0C75E)}
.cbj-ctrl.cbj-notyet .cbj-row:first-child{opacity:.6}
.cbj [hidden]{display:none!important}
.cbj-ctrl>.cbj-row:first-child{flex-wrap:wrap}.cbj-ctrl>.cbj-row:first-child>.cbj-btn{flex:1 0 auto;padding:0 .6rem}
@media (prefers-reduced-motion:reduce){.cbj-seat.cbj-on,.cbj-myplate.cbj-myturn{animation:none}.cbj-in,.cbj-flip,.cbj-mini.cbj-fly{animation-duration:.01s}}
@media (min-width:640px){
  .cbj{padding:1rem 1.2rem 1.2rem}
  .cbj-card{width:66px;height:94px}.cbj-rk{font-size:24px}.cbj-st{top:28px;font-size:17px}.cbj-big{font-size:36px}
  .cbj-cards,.cbj-mine .cbj-cards{min-height:96px}
  .cbj-others{grid-template-columns:repeat(auto-fill,minmax(140px,1fr))}
}
/* iPhone portrait: the table, the result, the moves, the bet and Deal in one screen (Charlie, 2026-12-12) */
@media (max-width:480px){
  .cbj{padding:.35rem .4rem .5rem}
  .cbj-top{min-height:32px;gap:.35rem}.cbj-top .cbj-ghost{min-height:32px;padding:0 .6rem}
  .cbj-area{gap:.1rem;padding:.05rem 0}
  .cbj-label{font-size:.58rem}
  .cbj-cards,.cbj-mine .cbj-cards{min-height:66px}
  .cbj-card{width:46px;height:66px;border-radius:6px}.cbj-card+.cbj-card{margin-left:-16px}
  .cbj-rk{font-size:17px;top:3px;left:4px}.cbj-st{top:20px;left:5px;font-size:12px}.cbj-big{font-size:24px;bottom:3px;right:5px}
  .cbj-total{height:21px;line-height:17px;font-size:.85rem;min-width:38px}
  .cbj-mine{margin-top:.15rem;padding-top:.15rem}
  .cbj-myplate{padding:.1rem .4rem;gap:.35rem}.cbj-myplate .cbj-spot{min-height:30px}.cbj-myplate .cbj-circle{width:30px;height:30px;padding-bottom:3px}
  .cbj-who{display:flex;align-items:baseline;gap:.4rem}.cbj-who b{display:inline}
  .cbj-hand{padding:.15rem;gap:.1rem}.cbj-hbet{font-size:.66rem}
  .cbj-result{font-size:1.1rem;min-height:1.4rem}
  .cbj-msg{font-size:.74rem;padding:.05rem 0;min-height:1.1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cbj-ctrl{gap:.3rem;margin-top:.15rem}
  .cbj-ctrl>.cbj-row:first-child{flex-wrap:nowrap;gap:.25rem}.cbj-ctrl>.cbj-row:first-child>.cbj-btn{flex:1 1 0;padding:0 .15rem;min-width:0;font-size:.7rem;letter-spacing:.02em}
  .cbj-btn{min-height:38px}
  .cbj-sres:empty{display:none}
  .cbj-betrow{padding:.3rem;gap:.3rem}
  .cbj-betrow .cbj-gold{min-height:40px}
  .cbj-sides input{min-height:34px;width:3.8rem}
}
/* Table feel (Charlie, 2026-12-13: "it should feel like I'm sitting at the table with someone"):
   the dealer at the top with the shoe, the felt print, every seat on the rail as a pod
   (cards and betting circle toward the dealer, the player at the rail with their stack),
   and your own seat at the bottom. */
.cbj-drow{display:flex;align-items:flex-start;gap:.45rem;padding:.1rem 0 0}
.cbj-dside{flex:1;min-width:0;display:flex;flex-direction:column;gap:.25rem;padding-top:.15rem}
.cbj-tn{display:none}
.cbj-dsay{align-self:flex-start;max-width:100%;height:24px;padding:0 .6rem;border-radius:3px 999px 999px 999px;background:#fffdf5;color:#1a1205;
  font:600 .76rem/24px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  box-shadow:0 2px 6px rgba(0,0,0,.35);transition:opacity .5s}
.cbj-dsay:empty{visibility:hidden}.cbj-dsay.is-old{opacity:.55}
.cbj-dsay.is-long{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:.64rem;line-height:12px;padding:0 .6rem;border-radius:3px 12px 12px 12px}
.cbj-dhand{display:flex;align-items:center;gap:.5rem;min-height:82px}
.cbj-dhand .cbj-cards{justify-content:flex-start}
.cbj-print{display:block;width:100%;max-width:420px;height:28px;margin:-.1rem auto 0;pointer-events:none}
.cbj-print text{font:600 10px 'Oswald',sans-serif;letter-spacing:.22em;fill:rgba(240,199,94,.7)}
.cbj-others{display:flex;flex-wrap:nowrap;justify-content:center;align-items:flex-start;gap:.3rem;margin:.1rem 0 .15rem}
.cbj-others .cbj-seat{flex:1 1 0;max-width:124px;min-width:0;display:flex;flex-direction:column;align-items:center;margin-top:var(--arc,0px);
  padding:.25rem .2rem .3rem;border-radius:.8rem;background:linear-gradient(180deg,rgba(0,0,0,.08),rgba(0,0,0,.32));text-align:center}
.cbj-others .cbj-shands{min-height:30px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;width:100%}
.cbj-others .cbj-shand{justify-content:center;margin-top:0;min-height:30px}
.cbj-others .cbj-mtot{margin-left:.25rem;padding:0 .3rem;border-radius:999px;background:rgba(0,0,0,.45);font-size:.72rem}
.cbj-others .cbj-spot{justify-content:center;gap:.25rem;margin-top:.15rem;min-height:30px}
.cbj-others .cbj-circle{width:30px;height:30px;padding-bottom:3px}
.cbj-others .cbj-circle .lv-chips{width:16px}.cbj-others .cbj-circle .lv-chips i{width:16px;height:7px}
.cbj-others .cbj-sbet{font-size:.7rem;min-width:0;max-width:calc(100% - 34px);text-align:left}
.cbj-others .cbj-who{display:block;min-width:0}
.cbj-others .cbj-shead{margin-top:.2rem;width:100%;justify-content:center}
.cbj-others.cbj-many .cbj-shead{flex-direction:column;gap:.1rem}
.cbj-others.cbj-many .cbj-who{text-align:center}
.cbj-others .cbj-who{flex:0 1 auto}
.cbj-others .cbj-who b{font-size:.72rem}
.cbj-others .cbj-sst{margin-top:0;font-size:.58rem;max-width:100%;min-height:1.1em}
.cbj-av{width:32px;height:32px;font-size:.7rem}
.cbj .cbj-av.lv-face{border:2px solid rgba(255,255,255,.55)}
.cbj-on .cbj-av.lv-face,.cbj-myturn .cbj-av.lv-face{border-color:var(--cfp-gold-2,#F0C75E)}
.cbj-stk{display:block;font-size:.78rem}
.cbj-myplate .cbj-av{width:36px;height:36px;font-size:.8rem}
.cbj-myplate .cbj-stk{font-size:.95rem}
.cbj-mine{display:flex;flex-direction:column;align-items:center}
.cbj-mine .cbj-hands{order:1}.cbj-mine .cbj-myplate{order:2;margin-top:.15rem}
.cbj-seat .lv-say,.cbj-myplate .lv-say{z-index:7}
@media (max-width:480px){
  .cbj-dhand{min-height:66px}
  .cbj-print{height:18px;margin-top:-.2rem}
  .cbj-shoetxt{display:none}
  .cbj-tw{display:none}.cbj-tn{display:inline}
  .cbj-shoe{width:40px}
  .cbj-tinfo{font-size:.62rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cbj-tinfo br{display:none}
  .cbj-others .cbj-shands,.cbj-others .cbj-shand{min-height:28px}
  .cbj-others .cbj-spot{min-height:28px;margin-top:.1rem}
  .cbj-others .cbj-circle{width:26px;height:26px}
  .cbj-others .cbj-shead{margin-top:.1rem;gap:.3rem}
}
/* short phones (iPhone SE, Safari with its bars): a thinner felt print so Deal stays on screen */
@media (max-width:480px) and (max-height:720px){
  .cbj-print{height:13px;margin-bottom:-5px}
  .cbj-others{gap:.2rem}
  .cbj-others .cbj-seat{padding:.15rem .1rem .2rem}
  .cbj-av{width:28px;height:28px;font-size:.62rem}
  .cbj-myplate .cbj-av{width:30px;height:30px}
  .cbj-myplate .cbj-stk{font-size:.9rem}
  .cbj-others .cbj-who b{font-size:.66rem}
  .cbj-stk{font-size:.72rem}
}
`;

const RULES = 'House rules: 6-deck shoe with a cut card, new shoe when it comes out. Dealer stands on soft 17 and peeks for blackjack. ' +
  'Blackjack pays 3:2 (odd chips round down). Insurance pays 2:1, even money on a blackjack. Late surrender, half back. ' +
  'Double any first two cards, after a split too. Split a true pair (K-K, not K-J), re-split to 4 hands; split aces get one card. ' +
  'Side bets: Perfect Pairs (6, 12, 25 to 1) and 21+3 (5 to 100 to 1).';

export const QUIPS = {
  blackjack: {
    any: ['Blackjack. A blind squirrel finds a natural. Do not let it go to your head.',
      'Twenty-one off the deal. First time all year you were dealt anything good.'],
    out: ['Blackjack. Shame the pool does not take Picky Bucks, you could use the points.'],
    in: ['Blackjack. Save some of that luck for the playoffs, you are going to need it.',
      'Blackjack. {rival} just felt a chill and does not know why.'],
  },
  bust: {
    any: ['Over 21. Greed is a choice, and you made it.', 'Bust. The house thanks you.'],
    out: ['Busted. Most consistent thing you have done all season.',
      'Over 21. You hit like you picked: with your eyes closed.',
      'Bust. Somewhere a playoff team is laughing at you.'],
    in: ['Bust. Do not hit like that in the playoffs.', 'Busted. {rival} would have stood on that.'],
  },
  dealerBust: [
    'Dealer busted. You won by doing nothing, which tracks with your whole draft strategy.',
    'Dealer went over. Even I cannot pin that one on you. Enjoy it.',
  ],
  big: {
    any: ['Look who finally won something. Frame it, it will not happen again.'],
    out: ['Big win. Still not a playoff team though.'],
    in: ['Big win. Save some of that luck for the playoffs.',
      'Big win. Too bad {rival} does not take Picky Bucks.'],
  },
  dealerBj: ['Dealer blackjack. The house sends its regards.'],
  bothBj: ['Your blackjack ran into mine. Push. Even your luck can\'t win.'],
  win: [
    'You won a hand. Do not get used to it.',
    'A win. Write it down, you will want proof later.',
  ],
  lose: [
    'Dealer wins. As is tradition.',
    'Another one for the house. You are very generous.',
  ],
  push: ['A push. Nobody wins, which is very on brand for you.'],
};
const pick = quip;
const LABEL = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust', surrender: 'Surrender', even_money: 'Even money' };
const SIDE_KEY = { mixed: 'Mixed pair', colored: 'Colored pair', perfect: 'Perfect pair', flush: 'Flush', straight: 'Straight', trips: 'Three of a kind', straight_flush: 'Straight flush', suited_trips: 'Suited trips' };
const fmt = n => Number(n || 0).toLocaleString('en-US');
const ACT = { hit: 'Hit', stand: 'Stand', double: 'Double', split: 'Split', surrender: 'Surrender', insurance: 'Insurance',
  no_insurance: 'No insurance', even_money: 'Even money', timeout: 'Out of time' };
const actText = a => (a ? (ACT[a.a] || a.a) + (a.amt ? ` ${fmt(a.amt)}` : '') : '');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// the dealer calls a short name as is, a long team name by its first word
const firstName = n => { const t = String(n || '').trim(); return t.length <= 16 ? t : t.split(/\s+/)[0]; };
const signed = n => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n));

function injectCss() {
  if (document.getElementById('casino-blackjack-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-blackjack-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  injectLiveCss();
  let view = null;           // last table view, or null when not seated
  let busy = false;          // a user action is in flight
  let seq = 0, applied = 0;  // drop poll answers older than the newest one shown
  let polling = false;
  let lastPoll = 0;
  let reported = null;       // "table:hand" whose result we already announced
  let firstView = true;
  let loaded = false;        // first casino_bj_state answered
  // card key -> { at, cls }: when its deal (or flip) animation starts. Only new
  // cards animate. A re-render while a card is still flying (a poll landing
  // right after a move) re-emits the animation with a negative delay so it
  // carries on from where it was instead of snapping into place.
  const seen = new Map();
  let seenHand = null;
  const fx = new Map();      // live.js anim() start times: chips, bubbles, payouts
  let clockOffset = 0;       // local clock minus the server's
  let link = null, linkId = null, again = false;

  el.innerHTML = `
    <div class="cbj" data-testid="bj-root">
      <div class="cbj-top">
        <div class="cbj-tinfo"></div>
        <div class="cbj-shoebox" data-testid="bj-shoe" hidden><div><div class="cbj-shoe" title="Cards left in the shoe, red line is the cut card"><i></i><b></b></div><span class="cbj-shoetxt"></span></div><div class="cbj-tray" title="Discard tray"><i></i></div></div>
        <span class="cbj-clock"></span>
        <button type="button" class="cbj-btn cbj-ghost" data-testid="bj-leave" hidden>Leave</button>
      </div>
      <div class="cbj-lobby">
        <h3>Picky's Blackjack</h3>
        <p>Sit alone with your shame or join a table and lose in front of up to five other losers.</p>
        <div class="cbj-row">
          <button type="button" class="cbj-btn cbj-gold" data-testid="bj-solo">Play solo</button>
          <button type="button" class="cbj-btn cbj-gold" data-testid="bj-join">Join a table</button>
        </div>
      </div>
      <div class="cbj-felt" hidden>
        <div class="cbj-drow">
          <div class="cbj-dealer" data-testid="bj-dealer"></div>
          <div class="cbj-dside">
            <div class="cbj-dsay" data-testid="bj-dealer-says" aria-live="polite"></div>
            <div class="cbj-dhand"><div class="cbj-cards cbj-dcards"></div><div class="cbj-total cbj-dtotal"></div></div>
          </div>
        </div>
        <svg class="cbj-print" viewBox="0 0 360 30" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <path id="cbj-arc1" d="M30 6 Q180 34 330 6" fill="none"/>
          <path d="M10 2 Q180 40 350 2" fill="none" stroke="rgba(240,199,94,.35)" stroke-width="1"/>
          <text><textPath href="#cbj-arc1" startOffset="50%" text-anchor="middle">BLACKJACK PAYS 3 TO 2 · INSURANCE PAYS 2 TO 1</textPath></text>
        </svg>
        <div class="cbj-others"></div>
        <div class="cbj-area cbj-mine"><div class="cbj-myplate cbj-mylabel" data-testid="bj-me">You</div><div class="cbj-hands"></div></div>
        <div class="cbj-result" data-testid="bj-result"></div>
        <div class="cbj-msg"></div>
        <div class="cbj-ctrl">
          <div class="cbj-row">
            <button type="button" class="cbj-btn cbj-hit" data-act="hit" data-testid="bj-hit" disabled>Hit</button>
            <button type="button" class="cbj-btn cbj-stand" data-act="stand" data-testid="bj-stand" disabled>Stand</button>
            <button type="button" class="cbj-btn cbj-dbl" data-act="double" data-testid="bj-double" disabled>Double</button>
            <button type="button" class="cbj-btn cbj-spl" data-act="split" data-testid="bj-split" disabled>Split</button>
            <button type="button" class="cbj-btn cbj-sur" data-act="surrender" data-testid="bj-surrender" disabled>Surrender</button>
          </div>
          <div class="cbj-row cbj-insrow" hidden>
            <button type="button" class="cbj-btn cbj-ins" data-act="insurance" data-testid="bj-insurance" disabled>Insurance</button>
            <button type="button" class="cbj-btn cbj-ins" data-act="even_money" data-testid="bj-even-money" disabled>Even money</button>
            <button type="button" class="cbj-btn cbj-ghost" data-act="no_insurance" data-testid="bj-no-insurance" disabled>No thanks</button>
          </div>
          <div class="cbj-sres" data-testid="bj-side-result"></div>
          <div class="cbj-betrow">
            <div class="cbj-bet"></div>
            <button type="button" class="cbj-btn cbj-gold" data-testid="bj-deal" disabled>Deal</button>
          </div>
          <div class="cbj-sides" aria-label="Side bets">
            <span>Side bets</span>
            <label>Perfect Pairs <input type="number" inputmode="numeric" min="0" step="1" value="0" data-side="pp" data-testid="bj-pp"></label>
            <label>21+3 <input type="number" inputmode="numeric" min="0" step="1" value="0" data-side="t3" data-testid="bj-t3"></label>
          </div>
        </div>
      </div>
      <p class="cbj-rules">${RULES}</p>
    </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.cbj');
  const tinfo = $('.cbj-tinfo'), clock = $('.cbj-clock'), leaveBtn = $('[data-testid="bj-leave"]');
  const lobby = $('.cbj-lobby'), felt = $('.cbj-felt');
  const dCards = $('.cbj-dcards'), dTotal = $('.cbj-dtotal'), others = $('.cbj-others');
  const handsEl = $('.cbj-hands'), myLabel = $('.cbj-mylabel'), resultEl = $('[data-testid="bj-result"]'), msg = $('.cbj-msg');
  const dealBtn = $('[data-testid="bj-deal"]');
  const actBtns = [...el.querySelectorAll('[data-act]')];
  const bet = casino.betInput($('.cbj-bet'), { initial: 100, testid: 'bj-bet' });
  const insRow = $('.cbj-insrow'), sres = $('.cbj-sres'), shoeBox = $('.cbj-shoebox');
  const sideIn = k => $(`[data-side="${k}"]`);
  const sideVal = k => Math.max(0, Math.floor(Number(sideIn(k).value) || 0));
  // the dealer (dealer.js): who's dealing, what they say, the arm that deals
  const stage = dealerStage($('[data-testid="bj-dealer"]'), $('[data-testid="bj-dealer-says"]'));
  const said = new Set();     // dealer lines already said (one per event per hand)
  let lastSay = 0;
  let deals = [];             // ms delays of the cards that started flying this render
  const nums = new Map();     // rollNums() state: stacks counting up and down

  // ---------- server ----------
  async function call(fn, args, { quiet = false } = {}) {
    const my = ++seq;
    try {
      const data = await casino.rpc(fn, args || {});
      // a hand that just settled: the header moves after the reveal (render), not before
      if (data && typeof data.balance === 'number' && !unrevealed(data)) casino.setBalance(data.balance);
      return { data, my };
    } catch (err) {
      if (!quiet) casino.toast(err.message);
      return { err, my };
    }
  }
  function apply(data, my) {
    // Vegas security is walking over: the busted hand stays on the felt (the
    // server already took the seat) until the throw-out starts
    if (casino.held?.()) return;
    // a settled hand still being revealed (cards landing, result, balance, the
    // after-round check) keeps the felt even if the server already took the seat
    if (revealing && (!data || data.table === null || data.table_id == null)) return;
    if (my < applied) return;
    applied = my;
    if (!data || data.table === null || data.table_id == null) { view = null; relink(); tellFloor(); render(); return; }
    view = data;
    if (data.server_now) clockOffset = Date.now() - Date.parse(data.server_now);
    relink();
    tellFloor();
    render();
  }
  // one Realtime channel per shared table I sit at (none solo)
  function relink() {
    const want = view && !view.solo ? view.table_id : null;
    if (want === linkId) return;
    if (link) link.close();
    link = null; linkId = want;
    if (want !== null) link = tableLink('bj', want, pokeRefresh);
  }
  // what the floor sees: which table I'm at and how full it is (presence.js)
  function tellFloor() {
    casino.here?.('blackjack', view ? { table: view.table_id, solo: !!view.solo, seats: (view.seats || []).length, max: view.max_seats || 6 } : null);
  }
  // seated from somewhere else (a Join tap, a host letting me in): this screen
  // only polls while seated, so look now
  const onSeated = e => { if (el.isConnected && e.detail && e.detail.game === 'blackjack') refresh(); };
  document.addEventListener('casino:seated', onSeated);
  function pokeRefresh() {
    if (busy || !view) return;
    if (polling) { again = true; return; }
    polling = true; lastPoll = Date.now();
    refresh().finally(() => { polling = false; if (again) { again = false; pokeRefresh(); } });
  }
  const poke = () => { if (link) link.poke(); };
  async function refresh() {
    const r = await call('casino_bj_state', {}, { quiet: true });
    if (r.data) apply(r.data, r.my);
    if (!loaded) { loaded = true; render(); }
  }
  async function act(fn, args) {
    if (busy) return;
    busy = true; render();
    const r = await call(fn, args);
    busy = false;
    lastPoll = Date.now();
    if (r.data) { apply(r.data, r.my); poke(); }
    else if (r.err && /sit down|no hand/.test(r.err.message)) await refresh();
    else render();
  }

  // ---------- polling + clock (one timer) ----------
  const timer = setInterval(() => {
    if (!el.isConnected) { clearInterval(timer); stage.close(); document.removeEventListener('casino:seated', onSeated); if (link) { link.close(); link = null; } return; }
    if (!view || document.hidden) return;
    // Over on another game's tab with nothing riding at a shared table: stop
    // polling so the seat goes idle and the 90 s sweep frees it, instead of a
    // "Thinking..." seat holding up every deal for 12 s forever.
    // A solo table never moves without you, so it doesn't poll from another tab either.
    if (el.offsetParent === null && (view.solo || !riding(mySeat()))) return;
    drawClock();
    if (!busy && !polling && Date.now() - lastPoll >= 1200) {
      polling = true; lastPoll = Date.now();
      refresh().finally(() => { polling = false; });
    }
  }, 250);

  // ---------- helpers ----------
  const mySeat = () => (view ? view.seats.find(s => s.me) : null) || null;
  function unrevealed(d) {
    const s = d && d.seats && d.seats.find(x => x.me);
    return !!(s && s.hands && s.hands.length && s.payout !== null && reported !== `${d.table_id}:${d.hand_no}` && !firstView);
  }
  function riding(s) {
    if (!s || !s.bet) return false;
    return s.hands.length === 0 || s.payout === null;
  }
  const ANIM_MS = PACE.CARD_LAND_MS;
  let landsAt = 0;           // when the last card in flight lands (performance.now)
  let revealing = false;     // my settled hand is on its way up (until roundOver answers)
  let landTimer = 0;
  function bigCard(c, key, delay, extra = '') {
    let a = seen.get(key);
    if (!a) { a = { at: performance.now() + delay * 1000, cls: extra || ' cbj-in' }; seen.set(key, a); deals.push(delay * 1000); }
    landsAt = Math.max(landsAt, a.at + ANIM_MS);
    const age = performance.now() - a.at;
    const cls = age < ANIM_MS ? a.cls : '';
    const d = Math.round(-age / 10) / 100;
    const style = cls && d ? ` style="animation-delay:${d}s"` : '';
    if (c === null) return `<div class="cbj-card cbj-back${cls}"${style} aria-label="face down"></div>`;
    const s = SUITS[cardSuit(c)];
    return `<div class="cbj-card${isRed(c) ? ' cbj-red' : ''}${cls}"${style} aria-label="${RANKS[cardRank(c)]}${s}">` +
      `<span class="cbj-rk">${RANKS[cardRank(c)]}</span><span class="cbj-st">${s}</span><span class="cbj-big">${s}</span></div>`;
  }
  // only touch the DOM when the markup changed (polls mostly return the same table)
  const setHTML = (node, html) => { if (node.__html !== html) { node.innerHTML = html; node.__html = html; } };
  const mini = (c, cls = '', style = '') => `<span class="cbj-mini${isRed(c) ? ' cbj-red' : ''}${cls ? ' ' + cls : ''}"${style ? ` style="${style}"` : ''}>${RANKS[cardRank(c)]}${SUITS[cardSuit(c)]}</span>`;
  const totalText = h => (h.soft && h.total < 21 ? `${h.total - 10}/${h.total}` : String(h.total));

  function resultLine(s) {
    const side = s.side_res || {};
    const staked = s.hands.reduce((a, h) => a + h.bet, 0) + Number(s.insurance || 0)
      + Number((side.pp && side.pp.amount) || 0) + Number((side.t3 && side.t3.amount) || 0);
    const net = s.payout - staked;
    const rs = s.hands.map(h => h.result);
    let text;
    if (rs.length === 1) {
      text = { blackjack: 'Blackjack!', win: 'You win', push: 'Push', lose: 'Dealer wins', bust: 'Bust', surrender: 'Surrendered', even_money: 'Even money' }[rs[0]] || LABEL[rs[0]] || '';
    } else {
      text = rs.map(r => LABEL[r]).join(' / ');
    }
    if (net !== 0) text += ` ${signed(net)}`;
    else if (rs.length > 1) text += ', even';
    return { text, net };
  }

  // ---------- rendering ----------
  function render() {
    // until the first state answer we don't know if you're seated: show
    // neither, so a reload mid-hand doesn't flash the lobby
    lobby.hidden = !!view || !loaded;
    felt.hidden = !view;
    leaveBtn.hidden = !view;
    if (!view) {
      tinfo.innerHTML = '';
      clock.textContent = '';
      el.querySelectorAll('[data-testid="bj-solo"],[data-testid="bj-join"]').forEach(b => { b.disabled = busy; });
      return;
    }
    const me = mySeat();
    const hk = `${view.table_id}:${view.hand_no}`;
    const first = firstView;
    deals = [];
    root.dataset.hand = view.hand_no;
    tinfo.innerHTML = `<span><span class="cbj-tw">${view.solo ? 'Solo table' : 'Table'} </span>#<span data-testid="bj-table-id">${view.table_id}</span></span>` +
      ` &middot; <span><span data-testid="bj-seat-count">${view.seats.length}</span> <span class="cbj-tw">seated</span><span class="cbj-tn" aria-hidden="true">${view.seats.length === 1 ? 'seat' : 'seats'}</span></span>`;
    leaveBtn.disabled = busy || riding(me);
    drawClock();

    // card animation order: dealer first, then seats in seat order, one at a
    // time (PACE.CARD_MS apart), so a dealer's draws come one by one
    let n = 0;
    const delay = () => (n++) * PACE.CARD_MS / 1000;
    landsAt = 0;
    if (seenHand !== hk) {
      seenHand = hk;
      for (const k of seen.keys()) if (!k.startsWith(hk + ':')) seen.delete(k);
      const next = `${view.table_id}:${view.hand_no + 1}:`;
      for (const k of fx.keys()) if (!k.startsWith(hk + ':') && !k.startsWith(next)) fx.delete(k);
    }

    // dealer. Between hands the felt keeps the last hand up, but only while
    // someone who played it is still seated: a newcomer to an emptied table
    // gets a clean felt, not a stranger's old cards.
    const dc = view.phase === 'betting' && !view.seats.some(s => s.hands.length) ? [] : view.dealer.cards;
    setHTML(dCards, dc.map((c, i) => {
      if (i === 1) {
        if (c === null) { const k = `${hk}:d:1:down`; return bigCard(null, k, seen.has(k) ? 0 : delay()); }
        const k = `${hk}:d:1:up`;
        if (!seen.has(k) && seen.has(`${hk}:d:1:down`)) return bigCard(c, k, 0, ' cbj-flip');
        return bigCard(c, k, seen.has(k) ? 0 : delay());
      }
      const k = `${hk}:d:${i}`;
      return bigCard(c, k, seen.has(k) ? 0 : delay());
    }).join(''));

    // other seats, on the rail around the felt: cards and betting circle toward the
    // dealer, the player (avatar, name, live stack) at the rail, a smile-shaped arc
    const othersList = view.seats.filter(s => !s.me);
    others.classList.toggle('cbj-many', othersList.length > 3);
    setHTML(others, othersList.map((s, idx) => {
      const on = view.phase === 'playing' && s.turn;
      const n = othersList.length, k = n > 1 ? (idx - (n - 1) / 2) / ((n - 1) / 2) : 0;
      let body = '';
      if (s.hands.length) {
        body = s.hands.map((h, i) => `<div class="cbj-shand">${h.cards.map((c, j) => {
          const key = `${hk}:o${s.seat}:${i}:${j}:${c}`;
          if (!fx.has(key)) deals.push(0);
          const a = anim(fx, key, 'cbj-fly', 350);
          return mini(c, a.cls, a.style);
        }).join('')}<span class="cbj-mtot">${totalText(h)}</span></div>` +
          (h.result && s.hands.length > 1 ? `<div class="cbj-res${h.payout > 0 ? '' : ' cbj-bad'}">${LABEL[h.result]}${h.doubled ? ' (2x)' : ''}</div>` : '')).join('');
      }
      const old = view.phase === 'betting' && s.hands.length > 0;
      return `<div class="cbj-seat${on ? ' cbj-on' : ''}${old ? ' cbj-old' : ''}" data-testid="bj-seat" data-seat="${s.seat}" data-name="${esc(s.name)}"`
        + ` data-locked="${s.locked ? 1 : 0}" data-turn="${s.turn ? 1 : 0}" style="--arc:${Math.round((1 - k * k) * 10)}px">`
        + `<div class="cbj-shands">${body}</div>`
        + spot(s, hk, `<div class="cbj-sst ${status(s).cls}" data-testid="bj-seat-status">${status(s).html}</div>`)
        + `<div class="cbj-shead">${avatar(s)}<div class="cbj-who"><b>${esc(s.name)}</b>`
        + `<span class="cbj-stk" data-testid="bj-seat-stack" data-roll="s${s.seat}:${esc(s.name)}" data-v="${s.stack}">${fmt(s.stack)}</span></div></div>`
        + `${bubble(s, hk)}${seatDelta(s, hk)}</div>`;
    }).join(''));

    // my hands
    const myTurn = !!(me && view.phase === 'playing' && me.turn && !view.solo);
    setHTML(myLabel, me ? `${avatar(me)}<div class="cbj-who"><b>${esc(me.name)} (you)</b>`
      + `<span class="cbj-stk" data-testid="bj-my-stack" data-roll="me" data-v="${me.stack}">${fmt(me.stack)}</span></div>${spot(me, hk)}${bubble(me, hk)}${seatDelta(me, hk)}` : 'You');
    myLabel.classList.toggle('cbj-myturn', myTurn);
    const split = me && me.hands.length > 1;
    handsEl.className = 'cbj-hands' + (split ? ' cbj-split' : '') + (me && me.hands.length > 2 ? ' cbj-split4' : '');
    if (me && me.hands.length) {
      setHTML(handsEl, me.hands.map((h, i) => {
        const on = view.phase === 'playing' && me.active === i && split;
        const cards = h.cards.map((c, j) => {
          const key = `${hk}:s${me.seat}:${i}:${j}:${c}`;  // a split puts a new card in an old slot
          return bigCard(c, key, seen.has(key) ? 0 : delay());
        }).join('');
        // a split hand's result rides on its bet line, so the felt doesn't grow a row when the hand settles
        const res = h.result && split ? ` <span class="cbj-res${h.payout > 0 ? '' : ' cbj-bad'}">${LABEL[h.result]}</span>` : '';
        const dbl = h.doubled ? (split ? ' (2x)' : ' (doubled)') : '';
        const ins = i === 0 && me.insurance > 0 ? ` &middot; insured ${fmt(me.insurance)}` : '';
        return `<div class="cbj-hand${on ? ' cbj-act' : ''}"><div class="cbj-cards">${cards}</div>` +
          `<div class="cbj-total">${totalText(h)}</div><div class="cbj-hbet">Bet ${fmt(h.bet)}${dbl}${ins}${res}</div></div>`;
      }).join(''));
    } else {
      // same boxes as a dealt hand (empty total keeps its height) so the controls don't jump on the deal
      setHTML(handsEl, `<div class="cbj-hand"><div class="cbj-cards"></div><div class="cbj-total"></div>` +
        `<div class="cbj-hbet">${me && me.bet ? `In for ${fmt(me.bet)}` : '&nbsp;'}</div></div>`);
    }

    // The table is still dealing: the dealer's total, the result, the balance
    // and Picky wait for the last card to land, then come up together.
    const landing = !firstView && performance.now() < landsAt;
    if (me && me.hands.length && me.payout !== null && !firstView && reported !== `${view.table_id}:${view.hand_no}`) revealing = true;
    clearTimeout(landTimer);
    if (landing) landTimer = setTimeout(render, landsAt - performance.now() + PACE.RESULT_BEAT_MS);
    dTotal.textContent = dc.length && !landing ? String(view.dealer.total) : '';

    // result line + Picky + broke check, once per hand; it stays up until the next deal
    const done = me && me.hands.length > 0 && me.payout !== null && !landing;
    if (done) {
      const { text, net } = resultLine(me);
      resultEl.textContent = text;
      resultEl.className = 'cbj-result' + (net > 0 ? '' : net < 0 ? ' cbj-bad' : ' cbj-even');
      const rk = `${view.table_id}:${view.hand_no}`;
      if (reported !== rk) {
        reported = rk;
        if (!firstView) quip(me, net);
        const settle = view.balance;
        (async () => {
          try {
            if (typeof settle === 'number') await balanceAfterResult(casino, settle);
            await casino.roundOver();
          } finally { revealing = false; }
        })();
      }
    } else {
      resultEl.textContent = '';
      resultEl.className = 'cbj-result';
    }
    firstView = false;

    // message line: whose turn it is, who the table is waiting on
    const others_ = view.seats.filter(x => !x.me);
    const names = list => list.map(x => `<b>${esc(x.name)}</b>`).join(', ');
    const turnSeat = view.seats.find(x => x.turn);
    let m = '';
    if (view.phase === 'betting') {
      const inNow = view.seats.filter(x => x.locked).length;
      const still = others_.filter(x => !x.locked);
      if (view.can.bet) m = view.solo ? 'Place your bet. The dealer is already bored.'
        : `Place your bets. ${inNow} of ${view.seats.length} locked in.`;
      else if (me && me.locked) m = still.length ? `Bet in. Waiting for ${names(still)}<span class="lv-dots"></span>` : 'Bet in. Dealing.';
      else if (view.balance < 1) m = 'Out of Picky Bucks. Beg Picky for a refill.';
    } else if (view.phase === 'playing') {
      if (view.can.hit) m = split ? `Hand ${me.active + 1} of ${me.hands.length}. Your move.` : 'Your move.';
      else if (!me || !me.hands.length) m = 'Sitting this one out. Next hand soon.';
      else if (turnSeat && !turnSeat.me) m = `Waiting for ${names([turnSeat])}<span class="lv-dots"></span>`;
      else if (!done) m = 'Done. Waiting on the table.';
    } else if (view.phase === 'insurance') {
      const deciding = others_.filter(x => x.hands.length && x.insurance === null);
      if (view.can.even_money) m = 'Dealer shows an ace and you have blackjack. Take even money?';
      else if (view.can.insurance || view.can.no_insurance) m = `Dealer shows an ace. Insurance costs ${fmt(Math.floor(((me && me.hands[0] && me.hands[0].bet) || 0) / 2))} and pays 2:1.`;
      else m = deciding.length ? `Insurance? Waiting for ${names(deciding)}<span class="lv-dots"></span>` : 'Waiting on the table to answer insurance.';
    } else if (view.phase === 'done') {
      m = 'Next hand in a moment.';
    }
    if (view.shoe && view.shoe.new_shoe && view.phase !== 'betting') m = (m ? m + ' ' : '') + 'Fresh shoe, shuffled and cut.';
    setHTML(msg, m);
    $('.cbj-ctrl').classList.toggle('cbj-notyet', view.phase === 'playing' && !view.can.hit && !!(me && me.hands.length && !done));

    // controls
    for (const b of actBtns) b.disabled = busy || landing || !view.can[b.dataset.act];
    insRow.hidden = view.phase !== 'insurance';
    $('[data-testid="bj-surrender"]').hidden = view.phase === 'insurance';
    // side bet results come up with the deal
    const sr = me && me.side_res;
    const sideBits = [];
    if (sr) for (const [k, nm] of [['pp', 'Perfect Pairs'], ['t3', '21+3']]) {
      const x = sr[k];
      if (!x || !Number(x.amount)) continue;
      sideBits.push(x.key ? `${nm}: ${SIDE_KEY[x.key] || x.key}, pays ${fmt(x.payout)}` : `<span class="cbj-bad">${nm}: no</span>`);
    }
    setHTML(sres, sideBits.join(' &middot; '));
    const sh = view.shoe;
    shoeBox.hidden = !sh || !sh.total;
    if (sh && sh.total) {
      shoeBox.querySelector('.cbj-shoe i').style.width = `${(100 * sh.left) / sh.total}%`;
      shoeBox.querySelector('.cbj-shoe b').style.left = sh.cut ? `${(100 * (sh.total - sh.cut)) / sh.total}%` : '-9px';
      shoeBox.querySelector('.cbj-tray i').style.height = `${Math.min(100, (100 * sh.discards) / sh.total)}%`;
      shoeBox.querySelector('.cbj-shoetxt').textContent = `${sh.decks} decks, ${fmt(sh.left)} left${sh.past_cut ? ', cut card out' : ''}`;
    }
    el.querySelectorAll('[data-side]').forEach(x => { x.disabled = busy || !view.can.bet; });
    rollNums(felt, nums);
    dealer(me, hk, first, landing, dc);
    dealBtn.textContent = view.solo ? 'Deal' : 'Place bet';
    dealBtn.disabled = busy || landing || !view.can.bet;   // no new hand over one still being dealt
    bet.disable(busy || landing || !view.can.bet);
  }

  // ---------- the dealer ----------
  // Who deals follows the server clock (same dealer on every phone at the table);
  // the shift changes only between hands. Lines are one per event per hand,
  // picked from the table + hand so everybody hears the same thing.
  function dealer(me, hk, first, landing, dc) {
    const want = dealerAt(view.table_id, Date.now() - clockOffset);
    const d = () => stage.id;
    const talk = (key, text, kind) => {
      if (said.has(key) || !text) return;
      said.add(key);
      if (said.size > 300) said.clear();
      stage.say(text);
      lastSay = Date.now();
      if (kind) stage.react(kind);
    };
    if (d() < 0) {
      stage.set(want);
      if (first) talk(`hello:${view.table_id}`, line(want, 'hello', view.table_id));
    } else if (want !== d() && view.phase === 'betting' && !landing && !revealing) {
      const from = d();
      stage.set(want, { handoff: true });
      talk(`shift:${hk}:${want}`, handoffText(from, want));
    }
    if (!first && deals.length) stage.deal(deals);
    const seed = `${view.table_id}:${view.hand_no}`;
    if (first) return;   // a reload mid-hand: no stale lines
    if (view.shoe && view.shoe.new_shoe && view.phase !== 'betting') talk(`shoe:${hk}`, line(d(), 'shoe', seed));
    if (view.phase === 'insurance') talk(`ins:${hk}`, line(d(), 'insurance', seed));
    if (!view.solo && me && view.can.hit && me.turn) talk(`turn:${hk}:${me.active}`, line(d(), 'turn', seed + me.active, { you: firstName(me.name) }));
    const shown = dc.length >= 2 && !dc.includes(null) && !landing && view.seats.some(x => x.hands.length);
    if (shown && (view.phase === 'done' || view.phase === 'betting')) {
      const t = view.dealer.total;
      const dbj = dc.length === 2 && t === 21;
      const mine = me && me.hands.some(h => h.result === 'blackjack');
      if (dbj) talk(`res:${hk}`, line(d(), 'dealer_bj', seed), 'smug');
      else if (t > 21) talk(`res:${hk}`, line(d(), 'bust', seed), 'oops');
      else if (mine) talk(`res:${hk}`, line(d(), 'player_bj', seed));
      else talk(`res:${hk}`, line(d(), 'total', seed, { n: t }));
    }
    if (!view.solo && view.phase === 'betting' && view.can.bet && Date.now() - lastSay > 3500) talk(`bets:${view.hand_no}`, line(d(), 'bets', seed));
  }

  // "+2,500" / "-1,000" floating off a seat as its hand settles
  function seatDelta(s, hk) {
    if (!['done', 'betting'].includes(view.phase) || s.net === null || s.net === undefined || !s.hands.length) return '';
    if (performance.now() < landsAt) return '';   // the dealer's cards are still landing
    return delta(fx, `${hk}:delta${s.seat}`, s.net, { testid: 'bj-seat-delta' });
  }

  // server time -> local ms
  const local = iso => (iso ? Date.parse(iso) + clockOffset : 0);

  function drawClock() {
    if (!view || !view.phase_ends_at) { clock.textContent = view && view.phase === 'betting' && !view.solo ? 'Place your bets' : ''; ringTick(root, Date.now()); return; }
    const left = Math.max(0, Math.ceil((local(view.phase_ends_at) - Date.now()) / 1000));
    const me = mySeat();
    const ts = view.seats.some(x => x.turn);
    let label;
    if (view.phase === 'betting') label = `Bets close ${left}s`;
    else if (view.phase === 'playing') label = view.can.hit ? `Your move: ${left}s` : ts ? `Waiting ${left}s` : `Table: ${left}s`;
    else if (view.phase === 'insurance') label = `Insurance: ${left}s`;
    else label = `Next hand ${left}s`;
    clock.textContent = label;
    clock.classList.toggle('cbj-hurry', left <= 5 && view.phase === 'playing' && !!(me && view.can.hit));
    ringTick(root, Date.now());
  }

  // ---------- live seat pieces ----------
  // The avatar with a countdown ring while this seat is the one the table waits on.
  function avatar(s) {
    let ends = null, total = 0;
    if (!view.solo) {
      if (view.phase === 'playing' && s.turn) { ends = view.turn_ends_at; total = view.turn_secs || 20; }
      else if (view.phase === 'insurance' && s.hands.length && s.insurance === null) { ends = view.phase_ends_at; total = view.insurance_secs || 10; }
      else if (view.phase === 'betting' && !s.locked && view.phase_ends_at) { ends = view.phase_ends_at; total = view.bet_secs || 12; }
    }
    const clockAttr = ends ? ` data-ends="${local(ends)}" data-total="${total}"` : '';
    return face(s.name, { cls: 'cbj-av', attrs: clockAttr, inner: ends ? RING : '' });
  }

  // The betting circle: main bet (a stack per hand after a split, doubles
  // included), side bets and insurance next to it, payouts sliding in from
  // the dealer and lost chips sliding off to the dealer.
  function spot(s, hk, extra = '') {
    const tid = view.table_id;
    let stacks = [], side = null, ins = 0, total = 0, handKey = hk;
    if (view.phase === 'betting') {
      if (s.locked) { stacks = [s.bet]; side = s.side; total = s.bet; handKey = `${tid}:${view.hand_no + 1}`; }
    } else if (s.hands.length) {
      stacks = s.hands.map(h => h.bet); side = s.side; ins = Number(s.insurance || 0);
      total = stacks.reduce((a, b) => a + b, 0);
    }
    const settled = view.phase === 'done' && s.net !== null && s.net !== undefined;
    const lost = settled && s.net < 0, won = settled && s.net > 0;
    let inner = stacks.map((b, i) => {
      const a = lost ? anim(fx, `${handKey}:take${s.seat}:${i}`, 'lv-take', 800, 'lv-gone')
        : anim(fx, `${handKey}:b${s.seat}:${i}:${b}`, 'lv-drop', 450);
      return chips(b, { cls: a.cls, style: a.style, testid: i ? '' : 'bj-seat-chips' });
    }).join('');
    if (won) {
      const a = anim(fx, `${hk}:pay${s.seat}`, 'lv-pay', 800);
      inner += chips(s.net, { cls: a.cls, style: a.style });
    }
    const xs = [];
    const pp = Number((side && side.pp) || 0), t3 = Number((side && side.t3) || 0);
    if (pp) xs.push(`<span>PP ${fmt(pp)}</span>`);
    if (t3) xs.push(`<span>21+3 ${fmt(t3)}</span>`);
    if (ins > 0) xs.push(`<span>Ins ${fmt(ins)}</span>`);
    if (stacks.length > 1) xs.push(`<span>${stacks.length} hands</span>`);
    let amt = total ? fmt(total) : '';
    if (settled) amt = s.net > 0 ? `<span class="cbj-up">+${fmt(s.net)}</span>` : s.net < 0 ? `<span class="cbj-down">-${fmt(-s.net)}</span>` : 'Push';
    return `<div class="cbj-spot"><div class="cbj-circle${total ? ' cbj-hot' : ''}">${inner}</div>`
      + `<div class="cbj-sbet"><span data-testid="bj-seat-bet" data-bet="${total}">${amt}</span>`
      + (xs.length ? `<div class="cbj-xtra">${xs.join('')}</div>` : '') + extra + '</div></div>';
  }

  function status(s) {
    const ph = view.phase;
    if (ph === 'betting') return s.locked ? { cls: 'cbj-ok', html: 'Locked in' } : { cls: 'cbj-dim', html: 'Betting<span class="lv-dots"></span>' };
    if (!s.hands.length) return { cls: 'cbj-dim', html: 'Sitting out' };
    if (ph === 'insurance') {
      if (s.insurance === null) return { cls: 'cbj-dim', html: 'Deciding<span class="lv-dots"></span>' };
      return { cls: '', html: s.insurance > 0 ? 'Insured' : esc(actText(s.last_act)) || 'No insurance' };
    }
    if (ph === 'playing') {
      if (s.turn) return { cls: 'cbj-ok', html: 'Thinking<span class="lv-dots"></span>' };
      if (s.active === null) return { cls: '', html: esc(actText(s.last_act)) || 'Done' };
      return { cls: 'cbj-dim', html: 'Waiting' };
    }
    if (ph === 'done' && s.net !== null && s.net !== undefined) {   // the amount is right above it on the felt
      return s.net > 0 ? { cls: 'cbj-up', html: 'Won' } : s.net < 0 ? { cls: 'cbj-down', html: 'Lost' } : { cls: '', html: 'Push' };
    }
    return { cls: '', html: '' };
  }

  // The move this seat just made, popping up over it for a couple of seconds.
  function bubble(s, hk) {
    const a = s.last_act;
    if (!a || !a.n || view.solo) return '';
    const f = anim(fx, `${hk}:say${s.seat}:${a.n}`, 'lv-say', 1800);
    if (!f.cls) return '';
    const tone = a.a === 'timeout' || a.a === 'surrender' ? ' lv-bad' : a.a === 'double' || a.a === 'split' ? ' lv-up' : '';
    return `<span class="${f.cls}${tone}" style="${f.style}" data-testid="bj-seat-act">${esc(actText(a))}</span>`;
  }

  function quip(me, net) {
    const rs = me.hands.map(h => h.result);
    const dc = view.dealer.cards;
    const dealerBj = dc.length === 2 && view.dealer.total === 21;
    // Always say something about THIS hand, so last hand's line never lingers
    // over a different result ("Dealer went over" under a dealer 17).
    if (rs.includes('blackjack')) casino.say(pick(QUIPS.blackjack));
    else if (net >= 1000) casino.say(pick(QUIPS.big));
    else if (dealerBj && rs.includes('push')) casino.say(pick(QUIPS.bothBj));
    else if (dealerBj) casino.say(pick(QUIPS.dealerBj));
    else if (view.dealer.total > 21 && rs.some(r => r === 'win')) casino.say(pick(QUIPS.dealerBust));
    else if (rs.every(r => r === 'bust')) casino.say(pick(QUIPS.bust));
    else casino.say(pick(net > 0 ? QUIPS.win : net < 0 ? QUIPS.lose : QUIPS.push));
  }

  // ---------- controls ----------
  async function sit(solo) {
    if (busy) return;
    busy = true; render();
    const r = await call('casino_sit', { p_game: 'blackjack', p_solo: solo });
    busy = false;
    if (r.data) {
      if (!solo) casino.say('Pull up a chair. Everybody at this table is about to lose, so you will fit right in.');
      await refresh();
      poke();
    } else render();
  }
  $('[data-testid="bj-solo"]').addEventListener('click', () => sit(true));
  $('[data-testid="bj-join"]').addEventListener('click', () => sit(false));
  leaveBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true; render();
    const r = await call('casino_leave', { p_game: 'blackjack' });
    busy = false;
    if (r.data) { poke(); view = null; applied = r.my; relink(); render(); } else render();
  });
  actBtns.forEach(b => b.addEventListener('click', () => act('casino_bj_act', { p_action: b.dataset.act })));
  dealBtn.addEventListener('click', () => {
    const v = bet.value;
    if (!(v >= 1)) { casino.toast('Pick a bet first'); return; }
    const pp = sideVal('pp'), t3 = sideVal('t3');
    if (pp > v || t3 > v) { casino.toast('A side bet can be up to your main bet.'); return; }
    bet.placed(v);
    if (pp || t3) act('casino_bj_bet2', { p_bet: v, p_pp: pp, p_t3: t3 });
    else act('casino_bj_bet', { p_bet: v });
  });

  render();
  refresh();
}
