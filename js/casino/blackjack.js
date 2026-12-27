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
import { cardRank, cardSuit, handTotal, isRed, RANKS, SUITS } from './blackjackLogic.js';
import { LADDER, tableLevel, feltLine } from './ladder.js';
import { freshShell } from './fresh.js';
import { mark } from './pulse.js';
import { tableLink, chips, anim, RING, ringTick, injectLiveCss, face, rollNums, delta } from './live.js';
import { dealerStage, dealerAt, line, clubLine, handoffText } from './dealer.js';
import { plate, tierOf } from './rank.js';
import { getStanding, linesFor } from './standing.js';
import { PACE, balanceAfterResult, reducedMotion } from './pace.js';
import { EASE } from './fx.js';
import { soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';

const CSS = `
.cbj{color:var(--cz-ivory,#efe8d6);background:var(--cz-panel,#131815);border-radius:var(--cz-r,10px);
  border:1px solid var(--cz-line,rgba(233,222,193,.14));padding:.6rem .6rem .8rem;
  max-width:760px;margin:0 auto;overflow:hidden;-webkit-tap-highlight-color:transparent}
.cbj *{box-sizing:border-box}
.cbj-top{display:flex;align-items:center;gap:.5rem;min-height:44px;flex-wrap:wrap}
.cbj-tinfo{flex:1;min-width:0;font:500 .78rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);font-variant-numeric:tabular-nums}
.cbj-tinfo{display:flex;flex-wrap:wrap;column-gap:.7rem;align-items:baseline}
.cbj-tinfo>span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.cbj-tally b{font-weight:600;color:var(--cz-ivory,#efe8d6)}.cbj-tally b.cbj-up{color:var(--cz-win,#7cc48a)}.cbj-run{color:var(--cz-brass-hi,#dfbd6e)}
.cbj-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.cbj-snd{flex:none;width:44px;height:44px;margin:-.45rem -.25rem;border:0;padding:0;background:transparent;color:var(--cz-brass-hi,#dfbd6e);cursor:pointer;touch-action:manipulation;display:inline-flex;align-items:center;justify-content:center}
.cbj-snd[aria-pressed="false"]{color:var(--cz-muted,#a29d8e)}
.cbj-clock{font:500 .85rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.25rem .5rem;white-space:nowrap}
.cbj-clock:empty{display:none}
.cbj-clock.cbj-hurry{color:var(--cz-loss,#e07b6e)}
.cbj-btn{min-height:48px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px);font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;
  color:var(--cz-ivory,#efe8d6);background:transparent;cursor:pointer;touch-action:manipulation;padding:0 .8rem}
.cbj-btn:active:not(:disabled){background:var(--cz-panel-2,#1a201c)}
.cbj-btn:disabled{opacity:.35;cursor:not-allowed}
.cbj-gold{background:var(--cz-brass,#c9a24a);color:#17130a;border:0}
.cbj-gold:active:not(:disabled){background:var(--cz-brass-lo,#a8863a)}
.cbj-btn.cbj-ghost{border-color:var(--cz-line,rgba(233,222,193,.14));color:var(--cz-muted,#a29d8e);font-size:.8rem;min-height:44px}
.cbj-lobby{text-align:center;padding:1.2rem .4rem}
.cbj-lobby h3{font:600 1.4rem/1.1 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);margin:.2rem 0 .4rem;letter-spacing:.04em;text-transform:uppercase}
.cbj-lobby p{margin:.2rem auto .9rem;max-width:30rem;color:var(--cz-ivory,#efe8d6);font-size:.95rem}
.cbj-lobby .cbj-row{max-width:26rem;margin:0 auto}
.cbj-row{display:flex;gap:.5rem}.cbj-row>*{flex:1}
.cbj-area{display:flex;flex-direction:column;align-items:center;gap:.3rem;padding:.3rem 0}
.cbj-label{font:600 .7rem 'Oswald',sans-serif;letter-spacing:.16em;text-transform:uppercase;opacity:.75}
.cbj-total{display:inline-block;min-width:44px;height:27px;line-height:23px;padding:.1rem .6rem;border-radius:999px;background:rgba(0,0,0,.45);font:600 1rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;text-align:center}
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
@keyframes cbj-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.cbj-others{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:.35rem;margin:.2rem 0}
.cbj-others:empty{display:none}
.cbj-seat{background:rgba(0,0,0,.28);border:2px solid transparent;border-radius:.6rem;padding:.3rem .4rem;min-width:0}
.cbj-sname{display:flex;justify-content:space-between;gap:.3rem;font-size:.75rem;font-weight:600}
.cbj-sname b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cbj-sname i{font-style:normal;color:var(--cz-brass-hi,#dfbd6e);white-space:nowrap}
.cbj-shand{display:flex;align-items:center;gap:.25rem;margin-top:.2rem;min-height:30px}
.cbj-mini{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:28px;padding:0 2px;background:#fff;color:#111;
  border-radius:4px;font-weight:800;font-size:.8rem;line-height:1;box-shadow:0 1px 3px rgba(0,0,0,.4)}
.cbj-mini+.cbj-mini{margin-left:-6px}
.cbj-mini.cbj-red{color:#d0142c}
.cbj-mtot{margin-left:auto;font:600 .8rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cbj-res{font:600 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cbj-res.cbj-bad{color:var(--cz-loss,#e07b6e)}
.cbj-swait{font-size:.72rem;opacity:.7;margin-top:.2rem}
.cbj-mine{border-top:1px dashed rgba(255,255,255,.18);margin-top:.3rem;padding-top:.3rem}
.cbj-hands{display:flex;justify-content:center;gap:.5rem;width:100%}
.cbj-hand{display:flex;flex-direction:column;align-items:center;gap:.25rem;padding:.35rem;border-radius:.8rem;border:2px solid transparent;min-width:0}
.cbj-hand.cbj-act{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:rgba(201,162,74,.08)}
.cbj-hbet{font-size:.75rem;opacity:.85;white-space:nowrap}
.cbj-hbet .cbj-res{line-height:0}   /* the result joins the bet line without making it taller: the buttons stay put */
.cbj-msg{text-align:center;font-size:.9rem;opacity:.85;padding:.4rem 0;min-height:1.6rem}
.cbj-result{text-align:center;font:600 1.35rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums;
  min-height:1.7rem;animation:cbj-fade .3s ease-out both}
.cbj-result.cbj-bad{color:var(--cz-loss,#e07b6e)}.cbj-result.cbj-even{color:var(--cz-ivory,#efe8d6)}
.cbj-result:empty{animation:none}
.cbj-ctrl{display:flex;flex-direction:column;gap:.5rem;margin-top:.3rem}
.cbj-betrow{display:flex;flex-direction:column;gap:.5rem;padding:.5rem}
.cbj-club{margin:0;text-align:center;font:500 clamp(.6rem,2.95vw,.8rem)/1.3 'Oswald',sans-serif;letter-spacing:.01em;white-space:nowrap;color:var(--cz-brass-hi,#dfbd6e)}
.cbj-rules{margin:.5rem 0 0;font-size:.72rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.cbj-rules summary{cursor:pointer;text-align:center;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;padding:.25rem 0}
.cbj-rules p{margin:.25rem 0 0}
.cbj-mine .cbj-cards{min-height:82px}
.cbj-sides{display:flex;gap:.5rem;align-items:center;justify-content:center;flex-wrap:wrap;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cbj-sides label{display:flex;align-items:center;gap:.25rem}
.cbj-sides input{width:4.6rem;min-height:40px;background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line,rgba(233,222,193,.14));color:var(--cz-ivory,#efe8d6);border-radius:var(--cz-r-sm,6px);text-align:center;font:500 1rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cbj-sres{font:500 .72rem/1.3 'Oswald',sans-serif;letter-spacing:.05em;color:var(--cz-brass-hi,#dfbd6e);text-align:center;min-height:1em}
.cbj-sres .cbj-bad{color:var(--cz-loss,#e07b6e)}
.cbj-split .cbj-rk{font-size:18px}.cbj-split .cbj-st{top:21px;font-size:13px}.cbj-split .cbj-big{font-size:25px}
/* live table: seats, stacks, betting circles, turns */
.cbj-seat{position:relative}
.cbj-seat.cbj-on{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:rgba(201,162,74,.1)}
.cbj-shead{display:flex;align-items:center;gap:.4rem;min-width:0}
.cbj-av{position:relative;flex:none;width:28px;height:28px;border-radius:50%;background:var(--cz-panel-2,#1a201c);border:2px solid rgba(255,255,255,.28);
  display:flex;align-items:center;justify-content:center;font:600 .66rem 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.cbj-on .cbj-av,.cbj-myturn .cbj-av{border-color:var(--cz-brass,#c9a24a)}
.cbj-who{flex:1;min-width:0;line-height:1.15;text-align:left}
.cbj-who b{display:block;font-size:.76rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cbj-stk{font:600 .72rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
.cbj-spot{display:flex;align-items:center;gap:.4rem;margin-top:.3rem;min-height:44px}
.cbj-circle{position:relative;flex:none;width:44px;height:44px;border-radius:50%;border:2px solid rgba(255,255,255,.3);
  display:flex;align-items:flex-end;justify-content:center;gap:1px;padding-bottom:6px}
.cbj-circle.cbj-hot{border-color:var(--cz-brass,#c9a24a);background:rgba(201,162,74,.1)}
.cbj-circle .lv-chips{width:18px}.cbj-circle .lv-chips i{width:18px;height:8px}
.cbj-sbet{min-width:0;text-align:left;font:600 .76rem/1.2 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cbj-xtra{display:flex;flex-wrap:wrap;gap:.1rem .35rem;font:600 .58rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cbj-sst{font:600 .68rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;min-height:1.2em;margin-top:.2rem;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cbj-ok{color:var(--cz-win,#7cc48a)}.cbj-dim{opacity:.75}.cbj-up{color:var(--cz-win,#7cc48a)}.cbj-down{color:var(--cz-loss,#e07b6e)}
.cbj-seat.cbj-old .cbj-shand{opacity:.45}
.cbj-myplate{position:relative;display:flex;align-items:center;gap:.5rem;width:100%;max-width:24rem;padding:.25rem .45rem;
  border-radius:.7rem;border:2px solid transparent;background:rgba(0,0,0,.2)}
.cbj-myplate.cbj-myturn{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:rgba(201,162,74,.1)}
.cbj-myplate .cbj-spot{margin-top:0;margin-left:auto}
.cbj-msg b{color:var(--cz-brass-hi,#dfbd6e)}
.cbj-ctrl.cbj-notyet .cbj-row:first-child{opacity:.6}
.cbj [hidden]{display:none!important}
.cbj-ctrl>.cbj-row:first-child{flex-wrap:wrap}.cbj-ctrl>.cbj-row:first-child>.cbj-btn{flex:1 0 auto;padding:0 .6rem}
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
  font-weight:500;font-size:.76rem;line-height:24px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  box-shadow:0 2px 6px rgba(0,0,0,.35);transition:opacity .5s}
.cbj-dsay:empty{visibility:hidden}.cbj-dsay.is-old{opacity:.55}
.cbj-dsay.is-long{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:.64rem;line-height:12px;padding:0 .6rem;border-radius:3px 12px 12px 12px}
.cbj-dhand{display:flex;align-items:center;gap:.5rem;min-height:82px}
.cbj-dhand .cbj-cards{justify-content:flex-start}
.cbj-print{display:block;width:100%;max-width:420px;height:28px;margin:-.1rem auto 0;pointer-events:none}
.cbj-print text{font:600 10px 'Oswald',sans-serif;letter-spacing:.22em;fill:rgba(240,199,94,.7)}
.cbj-others{display:flex;flex-wrap:nowrap;justify-content:center;align-items:flex-start;gap:.3rem;margin:.1rem 0 .15rem}
.cbj-others .cbj-seat{flex:1 1 0;max-width:124px;min-width:0;display:flex;flex-direction:column;align-items:center;margin-top:var(--arc,0px);
  padding:.25rem .2rem .3rem;border-radius:var(--cz-r,10px);background:rgba(0,0,0,.22);text-align:center}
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
.cbj-seat:has([data-tier="tenm"],[data-tier="club100"]){box-shadow:inset 0 0 0 1.5px #d9b25a;border-radius:10px;background:linear-gradient(180deg,rgba(20,16,8,.1),rgba(20,16,8,.72))}   /* a $10 Million Club chair */
.cbj-others .cbj-sst{margin-top:0;font-size:.58rem;max-width:100%;min-height:1.1em}
.cbj-av{width:32px;height:32px;font-size:.7rem}
.cbj .cbj-av.lv-face{border:2px solid rgba(255,255,255,.55)}
.cbj-on .cbj-av.lv-face,.cbj-myturn .cbj-av.lv-face{border-color:var(--cz-brass,#c9a24a)}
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
  /* one line: at a shared table my tally drops to a second, hidden line when it doesn't fit */
  .cbj-tinfo{font-size:.62rem;height:1.2em;overflow:hidden}
  .cbj-tinfo.cbj-solo{font-size:.74rem;letter-spacing:.05em;height:auto;max-height:2.4em}.cbj-solo .cbj-run{font-size:.66rem}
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

// ---------- the table's furniture (original SVG, drawn here) ----------
// The shoe sits at the dealer's left (your right), the discard tray at the
// dealer's right, the chip rack in front of the dealer. viewBox numbers are used
// by the motion code (where a card leaves the shoe, where the tray is).
const EDGES = '<pattern id="cbj-edv" width="2" height="4" patternUnits="userSpaceOnUse"><rect width="1.3" height="4" fill="#f8fafc"/><rect x="1.3" width=".7" height="4" fill="#94a3b8"/></pattern>'
  + '<pattern id="cbj-edh" width="4" height="1.6" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="#f1f5f9"/><rect y="1" width="4" height=".6" fill="#7f1d1d"/></pattern>';
const SHOE_SVG = `<svg viewBox="0 0 50 46" aria-hidden="true"><defs>${EDGES}<linearGradient id="cbj-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#334155" stop-opacity=".92"/><stop offset="1" stop-color="#0b1220" stop-opacity=".95"/></linearGradient></defs>
  <ellipse cx="27" cy="43.2" rx="23" ry="2.6" fill="rgba(0,0,0,.4)"/>
  <path d="M6 41 L47 41 L47 9 Q47 6 44 6 L20 6 Q16 6 14.6 9 L4 33 Q2.6 41 6 41 Z" fill="url(#cbj-glass)" stroke="#c99a2e" stroke-width="1.1"/>
  <rect class="cbj-shoe-cards" x="14" y="11" width="31" height="27" fill="url(#cbj-edv)"/>
  <rect class="cbj-shoe-cut" x="20" y="9.6" width="2.2" height="29.4" fill="#e11d48"/>
  <path d="M14.6 9 L4 33" stroke="rgba(255,255,255,.4)" stroke-width="1.1"/><path d="M21 8.2 L44.5 8.2" stroke="rgba(255,255,255,.22)" stroke-width="1"/>
  <path d="M2.8 34 Q3 41 8 41 L14 41 L14 33 Z" fill="#8a6512" stroke="#e6c15a" stroke-width=".7"/><ellipse cx="8.6" cy="36.6" rx="3" ry="1.6" fill="#3b2a07"/>
  <g class="cbj-shoe-out" style="display:none"><rect x="-6" y="19" width="10.5" height="15" rx="1.5" fill="#e11d48" stroke="#fff" stroke-width=".9" transform="rotate(-20 -1 27)"/></g>
</svg>`;
const TRAY_SVG = `<svg viewBox="0 0 26 46" aria-hidden="true">
  <ellipse cx="13" cy="43.6" rx="12.5" ry="2.2" fill="rgba(0,0,0,.4)"/>
  <rect x="2" y="13" width="22" height="29" rx="1.5" fill="rgba(11,18,32,.9)"/>
  <rect class="cbj-tray-cards" x="4" y="41" width="18" height="0" fill="url(#cbj-edh)"/>
  <rect x="2" y="13" width="22" height="29" rx="1.5" fill="rgba(255,255,255,.05)" stroke="#c99a2e" stroke-width="1.1"/>
  <path d="M3.5 15 L3.5 40" stroke="rgba(255,255,255,.3)" stroke-width=".8"/>
</svg>`;
const RACK_SVG = `<svg class="cbj-rack" viewBox="0 0 64 12" aria-hidden="true"><rect x=".5" y=".5" width="63" height="11" rx="2" fill="#2a170b" stroke="#c99a2e" stroke-width=".8"/>
  ${[['#f8fafc', '#475569'], ['#dc2626', '#fee2e2'], ['#15803d', '#dcfce7'], ['#15803d', '#dcfce7'], ['#111827', '#e5e7eb'], ['#111827', '#e5e7eb'], ['#7c3aed', '#ede9fe'], ['#eab308', '#422006']]
    .map(([f, e], i) => `<rect x="${2.2 + i * 7.5}" y="2.2" width="6.6" height="7.8" rx="3.3" fill="${f}"/><path d="M${5.5 + i * 7.5} 2.4 V10" stroke="${e}" stroke-width="5.6" stroke-dasharray=".9 1.3" opacity=".55"/>`).join('')}
</svg>`;
// the printing on the felt, in the arc a real layout uses
const PRINT_SVG = `<svg class="cbj-print" viewBox="0 0 360 74" preserveAspectRatio="xMidYMin meet">
  <path id="cbj-a1" d="M40 10 Q180 44 320 10" fill="none"/><path id="cbj-a2" d="M18 26 Q180 66 342 26" fill="none"/><path id="cbj-a3" d="M20 44 Q180 82 340 44" fill="none"/>
  <text class="cbj-p1"><textPath href="#cbj-a1" startOffset="50%" text-anchor="middle">BLACKJACK PAYS 3 TO 2</textPath></text>
  <path d="M12 19 Q180 59 348 19" fill="none" stroke="rgba(240,199,94,.5)" stroke-width=".9"/><path d="M14 31 Q180 73 346 31" fill="none" stroke="rgba(240,199,94,.5)" stroke-width=".9"/>
  <text class="cbj-p2"><textPath href="#cbj-a2" startOffset="50%" text-anchor="middle">INSURANCE PAYS 2 TO 1</textPath></text>
  <text class="cbj-p3"><textPath href="#cbj-a3" startOffset="50%" text-anchor="middle">DEALER MUST DRAW TO 16 AND STAND ON ALL 17s</textPath></text>
</svg>`;
// hand signals (a sleeve, a cuff, a hand): tap, wave, one finger, a V, a line behind the bet
const SKIN = 'fill="#e4b48a" stroke="#9a6a45" stroke-width=".8"';
const SLEEVE = '<path d="M8 0 H22 V9 H8 Z" fill="#1f2937"/><rect x="8" y="8" width="14" height="2.6" fill="#e5e7eb"/>';
const fingerDown = `<svg viewBox="0 0 30 44">${SLEEVE}<path d="M7 11 H23 Q26 11 26 15 V25 Q26 32 20 33 H11 Q5 32 5 25 V15 Q5 11 7 11 Z" ${SKIN}/>
  <rect x="12.4" y="25" width="5.4" height="18" rx="2.7" ${SKIN}/><path d="M19.5 30.5 Q23 30.4 23.4 27 M7.6 28 Q9 31 12 31" fill="none" stroke="#9a6a45" stroke-width=".8"/></svg>`;
const fingersUp = n => `<svg viewBox="0 0 30 44"><g transform="rotate(180 15 22)">${SLEEVE}<path d="M7 11 H23 Q26 11 26 15 V25 Q26 32 20 33 H11 Q5 32 5 25 V15 Q5 11 7 11 Z" ${SKIN}/>
  ${n === 1 ? `<rect x="12.4" y="25" width="5.4" height="18" rx="2.7" ${SKIN}/>`
    : `<rect x="8.4" y="25" width="5.2" height="17" rx="2.6" ${SKIN} transform="rotate(14 11 27)"/><rect x="16.4" y="25" width="5.2" height="17" rx="2.6" ${SKIN} transform="rotate(-14 19 27)"/>`}</g></svg>`;
const flatHand = `<svg viewBox="0 0 46 30"><path d="M38 6 H46 V24 H38 Z" fill="#1f2937"/><rect x="36" y="6" width="2.6" height="18" fill="#e5e7eb"/>
  <ellipse cx="29" cy="15" rx="8.5" ry="8.2" ${SKIN}/>
  <rect x="7" y="6.2" width="22" height="4.4" rx="2.2" ${SKIN}/><rect x="3.4" y="11" width="25" height="4.4" rx="2.2" ${SKIN}/>
  <rect x="4.6" y="15.8" width="24" height="4.4" rx="2.2" ${SKIN}/><rect x="9" y="20.4" width="19" height="4" rx="2" ${SKIN}/>
  <rect x="23" y="1" width="10" height="4" rx="2" ${SKIN} transform="rotate(-24 28 3)"/></svg>`;
const HANDS = { tap: fingerDown, wave: flatHand, line: flatHand, one: fingersUp(1), vee: fingersUp(2) };
const PEEK_MS = 900;       // the dealer checks under a ten or an ace
const SCOOP_MS = 650;      // last hand into the discard tray before the next deal
const SHUFFLE_MS = 1900;   // a fresh shoe: riffle, riffle, cut card in, into the shoe

// ---------- sound: only if the player turned casino sound on (slotsound.js owns the switch) ----------
// Synthesized, no files: a card sliding off the shoe, a flip, chips clacking, a tap on the felt, the riffle.
let sctx = null, sbus = null, snoise = null;
function audio() {
  if (!soundEnabled()) return null;
  const c = unlock();
  if (!c || c.state !== 'running') return null;
  if (sctx !== c) {
    sctx = c; sbus = c.createGain(); sbus.gain.value = 0.2; sbus.connect(c.destination);
    const n = c.sampleRate >> 2; snoise = c.createBuffer(1, n, c.sampleRate);
    const d = snoise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  return c;
}
function burst(at, { f = 3000, q = 1, peak = 0.5, dur = 0.05, type = 'bandpass', rate = 1 } = {}) {
  const c = audio();
  if (!c) return;
  try {
    const t = c.currentTime + Math.max(0, at);
    const src = c.createBufferSource(); src.buffer = snoise; src.playbackRate.value = rate;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl).connect(g).connect(sbus); src.start(t); src.stop(t + dur + 0.03);
  } catch (_) { /* silence */ }
}
// one soft note (the only pitched sounds at this table: a natural and a long winning run)
function note(at, f, { peak = 0.4, dur = 0.5 } = {}) {
  const c = audio();
  if (!c) return;
  try {
    const t = c.currentTime + Math.max(0, at);
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1600;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(sbus); o.start(t); o.stop(t + dur + 0.03);
  } catch (_) { /* silence */ }
}
const SFX = {
  card: at => { burst(at, { f: 2400, q: 0.7, peak: 0.3, dur: 0.1 }); burst(at + 0.36, { f: 700, q: 1.1, peak: 0.28, dur: 0.05 }); },
  flip: at => burst(at, { f: 4200, q: 1.4, peak: 0.38, dur: 0.04 }),
  chip: at => { for (const [d, f] of [[0, 3600], [0.04, 2900], [0.075, 3300], [0.12, 3100]]) burst(at + d, { f, q: 9, peak: 0.42, dur: 0.05 }); },
  // chips paid to me: they slide over from the rack, then stack up, each a little higher
  pay: at => { burst(at + 0.1, { f: 1500, q: 0.8, peak: 0.14, dur: 0.3 });
    [2500, 2900, 3400, 4000, 4700].forEach((f, i) => burst(at + 0.4 + i * 0.055, { f, q: 12, peak: 0.45, dur: 0.07 })); },
  natural: () => [392, 493.9, 587.3].forEach((f, i) => note(i * 0.15, f, { dur: 0.75 })),
  lift: at => { note(at, 523.3, { peak: 0.26, dur: 0.3 }); note(at + 0.11, 659.3, { peak: 0.26, dur: 0.45 }); },
  tap: at => { burst(at, { f: 240, q: 1, peak: 0.6, dur: 0.06, type: 'lowpass' }); burst(at + 0.3, { f: 240, q: 1, peak: 0.5, dur: 0.06, type: 'lowpass' }); },
  riffle: (at, ms) => { for (let i = 0; i < 30; i++) burst(at + (i / 30) * ms / 1000, { f: 2800 + ((i * 397) % 1600), q: 2, peak: 0.16, dur: 0.022 }); },
};

// The table itself (2026-12-13): felt under a pendant light, the padded rail, the
// printing, the shoe / tray / rack, cards that turn over in flight, hand signals.
const CSS2 = `
.cbj{position:relative}
.cbj-lobby{margin-top:.2rem}
.cbj:has(>.cbj-lobby:not([hidden]))>.cbj-top{display:none}   /* nothing in it until you sit */
.cbj-table{position:relative;margin:.1rem -.15rem 0;padding:.25rem .3rem 1rem;border-radius:16px 16px 50% 50% / 16px 16px 26px 26px;
  background:radial-gradient(ellipse 58% 42% at 50% 0%,rgba(255,238,196,.22),rgba(255,238,196,0) 72%),
    radial-gradient(ellipse 125% 95% at 50% 24%,rgba(0,0,0,0) 55%,rgba(0,0,0,.42) 100%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .22 0 0 0 0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E"),
    radial-gradient(ellipse at 50% 30%,#178a55 0%,#0e6b42 45%,#08482c 100%);
  box-shadow:inset 0 2px 0 rgba(255,255,255,.06),inset 0 0 0 1px rgba(0,0,0,.35)}
.cbj-table::after{content:"";position:absolute;left:-3px;right:-3px;bottom:-8px;height:46px;pointer-events:none;
  border-radius:0 0 50% 50% / 0 0 32px 32px;border-bottom:9px solid #4b2a14;box-shadow:0 2px 0 rgba(201,154,46,.7),0 6px 10px rgba(0,0,0,.45)}
.cbj-table::before{content:"";position:absolute;left:8%;right:8%;bottom:-5px;height:30px;pointer-events:none;
  border-radius:0 0 50% 50% / 0 0 22px 22px;border-bottom:1.5px solid rgba(255,214,150,.25)}
.cbj-mine{border-top:0;margin-top:0;padding-top:0}
.cbj-others,.cbj-mine,.cbj-drow{position:relative;z-index:1}
.cbj-others{flex-direction:row-reverse}
.cbj-result{margin-top:.55rem}
.cbj-drow{align-items:flex-start;gap:.35rem}
.cbj-traybox{flex:none;width:22px;margin-top:2px}.cbj-traybox svg{display:block;width:22px;height:39px}
.cbj-dcol{flex:none;display:flex;flex-direction:column;align-items:center;gap:3px}
.cbj-rack{display:block;width:60px;height:11px;filter:drop-shadow(0 2px 2px rgba(0,0,0,.45))}
.cbj-shoebox{flex:none;display:flex;flex-direction:column;align-items:center;width:46px;margin-top:2px}
.cbj-shoebox svg{display:block;width:46px;height:42px;overflow:visible}
.cbj-shoetxt{margin-top:1px;font:600 .55rem/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6);opacity:.75;text-align:center;white-space:nowrap}
.cbj-printbox{position:relative;height:0;pointer-events:none}
.cbj-rsv{position:absolute;left:50%;top:70%;z-index:1;transform:translate(-50%,-50%);max-width:80%;padding:.45rem 1.4rem .5rem;text-align:center;border-radius:3px;border:1px solid #8f6a1d;color:#17110a;
  background:linear-gradient(178deg,#fff0bd 0 5%,#e3c067 34%,#bf9335 64%,#e9cf86);box-shadow:inset 0 0 0 2px rgba(255,246,214,.5),0 10px 14px rgba(0,0,0,.55)}   /* a brass sign on the felt until the cards come */
.cbj-rsv small{display:block;font:500 .66rem/1.3 'Oswald',sans-serif;letter-spacing:.2em;text-transform:uppercase}
.cbj-rsv b{display:block;font:600 1.3rem/1.1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body.cz-club100 .cbj-rsv{border-color:#77728c;color:#2a1a4a;background:linear-gradient(178deg,#fff 0 5%,#dcd9e6 34%,#b5b0c4 64%,#e6e4ec)}
.cbj-table:has(.cbj-others>*) .cbj-print{opacity:.35}
.cbj-print{position:absolute;left:50%;top:-2px;transform:translateX(-50%);width:100%;max-width:440px;height:auto;overflow:visible}
.cbj-print text{font-family:'Oswald',sans-serif;font-weight:600;fill:rgba(240,199,94,.78)}
.cbj-p1{font-size:13px;letter-spacing:.2em}.cbj-p2{font-size:7.6px;letter-spacing:.32em}.cbj-p3{font-size:6.4px;letter-spacing:.14em;fill:rgba(240,199,94,.55)!important}
.cbj-card{background:linear-gradient(160deg,#fff 0%,#f7f4ec 100%);box-shadow:0 1px 0 rgba(0,0,0,.25),0 4px 8px rgba(0,0,0,.45)}
.cbj-cov{position:absolute;inset:0;border-radius:inherit;opacity:0;pointer-events:none;
  background:repeating-linear-gradient(45deg,#8b0d1e 0 5px,#b3142b 5px 10px);box-shadow:inset 0 0 0 2px #fff,inset 0 0 0 4px #DAA520}
.cbj-mini{position:relative}.cbj-mini .cbj-cov{border-radius:4px;box-shadow:inset 0 0 0 1.5px #fff}
.cbj-dcards{isolation:isolate}
.cbj-dcards .cbj-card{position:relative}
.cbj-dcards .cbj-card.cbj-hole{margin-left:-40px;top:5px;z-index:-1}
.cbj-dcards.cbj-many .cbj-card+.cbj-card{margin-left:-28px}
.cbj-hands.cbj-landing .cbj-total{visibility:hidden}
.cbj-mcards{display:inline-flex}
.cbj-circle{--dx:0px;--dy:-90px;background:radial-gradient(circle,rgba(255,255,255,.05),rgba(0,0,0,0) 70%)}
.cbj-pay{animation:cbj-pay .75s cubic-bezier(.2,.7,.3,1) both;will-change:transform}
@keyframes cbj-pay{0%{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.7) rotate(-24deg)}10%{opacity:1}
  70%{transform:translate(0,-3px) scale(1.04)}85%{transform:translateY(0) scale(1.06,.9)}100%{opacity:1;transform:none}}
.cbj-take{animation:cbj-take .7s cubic-bezier(.5,0,.75,.4) both;will-change:transform}
@keyframes cbj-take{0%{opacity:1;transform:none}14%{transform:translateY(2px) scale(1.06,.9)}100%{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.65) rotate(20deg)}}
.cbj-fxl{position:absolute;inset:0;pointer-events:none;z-index:9;overflow:hidden}
.cbj-fxl>*{position:absolute;left:0;top:0;will-change:transform}
.cbj-ghost{margin:0!important;top:0!important}
.cbj-gest svg{display:block;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 3px 3px rgba(0,0,0,.5))}
.cbj-ripple{width:24px;height:10px;border-radius:50%;border:2px solid rgba(255,255,255,.75)}
.cbj-stack{width:46px;height:32px;border-radius:5px;background:repeating-linear-gradient(45deg,#8b0d1e 0 5px,#b3142b 5px 10px);
  box-shadow:inset 0 0 0 2px #fff,0 2px 0 #e5e7eb,0 4px 0 #cbd5e1,0 6px 0 #e5e7eb,0 8px 10px rgba(0,0,0,.5)}
.cbj-cut{width:46px;height:32px;border-radius:5px;background:#e11d48;box-shadow:inset 0 0 0 2px #fff}
@media (max-width:480px){
  .cbj-drow{gap:.25rem}
  .cbj-shoebox{width:40px}.cbj-shoebox svg{width:40px;height:37px}
  .cbj-traybox{width:19px}.cbj-traybox svg{width:19px;height:34px}
  .cbj-rack{width:54px;height:10px}
  .cbj-dcards .cbj-card.cbj-hole{margin-left:-36px}
  .cbj-dcards.cbj-many .cbj-card+.cbj-card{margin-left:-27px}
  .cbj-table{margin-top:0;padding:2px .25rem 7px}
  .cbj-table::after{bottom:-6px}
  .cbj-result{margin-top:5px}
  .cbj-dside{padding-top:0;gap:2px}
  .cbj-top{min-height:30px}.cbj-top .cbj-ghost{min-height:30px}
  .cbj-others.cbj-many .cbj-shand{position:relative;margin-bottom:9px}
  .cbj-others.cbj-many .cbj-sst{font-size:.52rem;letter-spacing:0}.cbj-others.cbj-many .cbj-sst .lv-dots{display:none}
  .cbj-others.cbj-many .cbj-mtot{position:absolute;left:50%;bottom:-9px;transform:translateX(-50%);margin:0;background:#0c2f1f;line-height:1.25}
}
@media (min-width:640px){
  .cbj-dcards .cbj-card.cbj-hole{margin-left:-54px;top:6px}
  .cbj-dcards.cbj-many .cbj-card+.cbj-card{margin-left:-34px}
  .cbj-shoebox{width:56px}.cbj-shoebox svg{width:56px;height:51px}
  .cbj-traybox{width:26px}.cbj-traybox svg{width:26px;height:46px}
}
@media (prefers-reduced-motion:reduce){.cbj-pay,.cbj-take{animation-duration:.01s}}
/* Split hands (Charlie, 2026-12-24: up to four, "make sure it fits"). Cards close up as a hand
   grows, so it never leaves its share of the felt: --w a card's width, --s the widest step
   between two cards, --g the gaps in this hand (margin percentages are of the hand's width). */
.cbj-split{--w:48px;--s:26px}
.cbj-split .cbj-hand{flex:1 1 0;max-width:50%}
.cbj-split .cbj-cards{width:100%}
.cbj-split .cbj-card{width:var(--w);height:70px}
.cbj-split .cbj-card+.cbj-card{margin-left:min(var(--s) - var(--w),(100% - var(--w))/var(--g) - var(--w))}
.cbj-split .cbj-rk{font-family:'Oswald',sans-serif;font-weight:700;letter-spacing:-.5px;left:4px}.cbj-split .cbj-st{left:4px}
.cbj-hand.cbj-act{border-color:var(--cz-brass,#c9a24a);background:rgba(201,162,74,.2)}
.cbj-split:has(.cbj-act) .cbj-hand:not(.cbj-act){filter:brightness(.7)}
/* three or four: side by side on a wide screen, two rows of two on a phone, the total and bet on one line */
.cbj-split4{--w:42px;--s:22px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.25rem}
.cbj-split4 .cbj-hand{max-width:none;flex-direction:row;flex-wrap:wrap;justify-content:center;align-content:flex-start;gap:.2rem .35rem;padding:.25rem}
.cbj-split4 .cbj-card{height:58px}.cbj-split4 .cbj-big,.cbj-split4 .cbj-bw{display:none}
.cbj-mine .cbj-split4 .cbj-cards{min-height:58px}
.cbj-circle.cbj-piles .lv-chips+.lv-chips{margin-left:-15px}
/* another player's long hand, or three or four of them: the hand in play, then every total */
.cbj-others .cbj-long{width:100%}
.cbj-others .cbj-long .cbj-mcards{display:flex;flex:1 1 0;min-width:0}
.cbj-others .cbj-long .cbj-mini{flex:none;width:24px;padding:0;justify-content:flex-start;padding-left:2px;overflow:hidden}
.cbj-others .cbj-long .cbj-mini+.cbj-mini{margin-left:min(-6px,(100% - 24px)/var(--g) - 24px)}
.cbj-others .cbj-seat.cbj-wide{flex-grow:1.6;max-width:170px}
.cbj-others.cbj-many .cbj-who{max-width:100%}.cbj-others.cbj-many .cbj-who b{display:block}
.cbj-tots{display:flex;justify-content:center;gap:2px;width:100%;margin-top:3px}
.cbj-tots b{flex:1 1 0;min-width:0;max-width:22px;border-radius:4px;border:1px solid transparent;background:rgba(0,0,0,.45);font:600 .66rem/15px 'Oswald',sans-serif;font-variant-numeric:tabular-nums;text-align:center}
.cbj-tots b.cbj-now{border-color:var(--cz-brass,#c9a24a)}
@media (max-width:639px){
  .cbj-split4{grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;--w:36px;--s:20px}
  .cbj-split4 .cbj-hand{padding:1px 3px;gap:0 .3rem}
  .cbj-split4 .cbj-hand:nth-child(3):last-child{grid-column:1/3;justify-self:center;width:50%}
  .cbj-split4 .cbj-card{height:43px;border-radius:5px}.cbj-mine .cbj-split4 .cbj-cards{min-height:43px}
  .cbj-split4 .cbj-rk{font-size:16px;top:2px;left:3px}.cbj-split4 .cbj-st{top:20px;left:3px;font-size:13px}
  .cbj-split .cbj-long{--w:32px}
  .cbj-split .cbj-long .cbj-rk{font-size:14px;left:2px}.cbj-split .cbj-long .cbj-st{font-size:11px;left:2px}
  .cbj-split4 .cbj-total{min-width:26px;height:15px;line-height:15px;padding:0 .35rem;font-size:.74rem}
  .cbj-split4 .cbj-hbet{font-size:.66rem;line-height:15px}
  /* one line under the felt: the move to make, then the result */
  .cbj-quad .cbj-result{min-height:0;height:22px;margin-top:5px;font-size:1rem;line-height:22px;white-space:nowrap}
  .cbj-quad .cbj-msg{min-height:0;height:22px;margin-top:5px;line-height:22px;padding:0}
  .cbj-quad .cbj-printbox,.cbj-others.cbj-many.cbj-tight .cbj-circle{display:none}
  .cbj-others.cbj-many.cbj-tight .cbj-sbet{max-width:100%;text-align:center}
  .cbj-quad .cbj-others .cbj-av,.cbj-quad .cbj-others .cbj-stk{display:none}
  .cbj-quad .cbj-others .cbj-seat{margin-top:0}
}
@media (max-width:380px){.cbj-ctrl>.cbj-row:first-child>.cbj-sur{font-size:.64rem;letter-spacing:0}}
@media (max-width:340px){
  .cbj-ctrl>.cbj-row:first-child>.cbj-btn{font-size:.62rem;letter-spacing:0}
  .cbj-ctrl>.cbj-row:first-child>.cbj-sur{font-size:.56rem}
  .cbj-tight.cbj-many .cbj-shand:not(.cbj-long) .cbj-mini+.cbj-mini{margin-left:-10px}
}
@media (max-width:639px) and (max-height:600px){.cbj-quad .cbj-others .cbj-spot{display:none}}
`;

const rulesText = r => `6-deck shoe with a cut card, new shoe when it comes out. Dealer ${r?.s17 === false ? 'hits' : 'stands on'} soft 17 and peeks for blackjack. ` +
  `Blackjack pays 3:2 (odd chips round down). Insurance pays 2:1, even money on a blackjack. ${r?.surrender === false ? 'No surrender' : 'Late surrender, half back'}. ` +
  'Double any first two cards, after a split too. Split a true pair (K-K, not K-J), up to three times for four hands, another bet each time. Split aces get one card each and can\'t be split again; 21 after a split pays 1:1. ' +
  'Side bets: Perfect Pairs (6, 12, 25 to 1, house edge 6.1%) and 21+3 (5 to 100 to 1, house edge 4.6%). ' +
  `The main game's house edge is ${LADDER[tableLevel(r)].edge}% if you play it right${r?.s17 === false ? `, ${LADDER.main.edge}% on the main floor and at shared tables` : ''}.`;

// About ten each: a line isn't heard twice in one shoe (freshLine). They roast the cards
// and the play, never how much went or how long it's been going.
export const QUIPS = {
  blackjack: {
    any: ['Blackjack. A blind squirrel finds a natural. Do not let it go to your head.',
      'Twenty-one off the deal. First time all year you were dealt anything good.',
      'An ace and a ten. Even you could not find a way to hit that.',
      'Blackjack. No decisions to make, which is when you play your best.',
      'A natural. You did nothing, perfectly.',
      'Two cards, twenty-one. Somebody at the shoe is getting a memo.',
      'Blackjack. A clerical error by the deck, and I have to honor it.',
      'A natural. Upon further review, the call stands. Unfortunately.',
      'Ace, ten, done. The one hand you cannot coach badly.',
      'Blackjack, three to two. I checked the math twice, hoping.'],
    out: ['Blackjack. Shame the pool does not take Picky Bucks, you could use the points.'],
    in: ['Blackjack. Save some of that luck for the playoffs, you are going to need it.',
      'Blackjack. {rival} just felt a chill and does not know why.'],
  },
  bust: {
    any: ['Over 21. Greed is a choice, and you made it.', 'Bust. The house thanks you.',
      'Bust. You asked for a card and the card had opinions.',
      'Over 21. You ran a draw play into a wall.',
      'Too many. The number is twenty-one. It is on the sign.',
      'Bust. Fourth and long, and you went for it.',
      'Over. You tapped the felt like it owed you one.',
      'Over 21. Standing was right there, free of charge.',
      'Bust. Flag on the play: too many cards on the field.',
      'Too high. I have seen better judgment from a replay booth.'],
    out: ['Busted. Most consistent thing you have done all season.',
      'Over 21. You hit like you picked: with your eyes closed.',
      'Bust. Somewhere a playoff team is laughing at you.'],
    in: ['Bust. Do not hit like that in the playoffs.', 'Busted. {rival} would have stood on that.'],
  },
  dealerBust: [
    'Dealer busted. You won by doing nothing, which tracks with your whole draft strategy.',
    'Dealer went over. Even I cannot pin that one on you. Enjoy it.',
    'Dealer bust. You stood there while history happened near you.',
    'The dealer went over. I will be speaking to the dealer.',
    'Dealer bust. A win by forfeit still goes in the book, apparently.',
    'The house tripped on its own shoelaces. You may keep the chips.',
    'Dealer over. Our fumble, your recovery, nobody\'s highlight.',
    'Dealer went over. Take the points and do not make eye contact.',
    'The dealer has to draw to 16. My rule. I regret it.',
    'Dealer bust. You were standing in the right place, for once.',
  ],
  big: {
    any: ['Look who finally won something. Frame it, it will not happen again.',
      'That is a real payout. I had to find the key to the good chips.',
      'Well above your usual. Legal is reviewing the tape.',
      'A big one. I am told I have to smile for this. I am smiling.',
      'Big payout. The commissioner congratulates you through his teeth.',
      'Look at that stack. Somebody get this loser a wheelbarrow.'],
    out: ['Big win. Still not a playoff team though.'],
    in: ['Big win. Save some of that luck for the playoffs.',
      'Big win. Too bad {rival} does not take Picky Bucks.'],
  },
  dealerBj: ['Dealer blackjack. The house sends its regards.',
    'Dealer blackjack. Nothing you could have done, and you did it well.',
    'The dealer has the natural. No coaching fixes that one.',
    'Dealer had the ace and the ten. Rude, but legal.',
    'Blackjack for the dealer. The play was dead before you touched it.'],
  bothBj: ['Your blackjack ran into mine. Push. Even your luck can\'t win.',
    'Two blackjacks, no winner. College football used to end like that.',
    'You had the natural. So did the dealer. Nobody gets a ring.'],
  win: [
    'You won a hand. Do not get used to it.',
    'A win. Write it down, you will want proof later.',
    'Yours by the numbers. I ran them again. Still yours.',
    'You win. The dealer would like it noted they were not trying.',
    'A win. Ugly, but the scoreboard does not grade style.',
    'Your hand was better. I hate saying that.',
    'You win. Act like you have been here before.',
    'Good play. Or a lucky one. I know which I am reporting.',
    'That one is yours. Go ahead, tell everyone. Nobody asked.',
    'Fine, you win. Try to look less surprised.',
  ],
  lose: [
    'Dealer wins. The cards did their job.',
    'Dealer takes it. You played that like a prevent defense.',
    'Short of the sticks. Dealer takes it.',
    'The dealer had the better hand. Also the better plan.',
    'Dealer wins. I have seen punts with more ambition.',
    'House hand. Your cards showed up, they just did not do anything.',
    'Dealer wins that one. Blame the shoe, everybody does.',
    'Dealer has it. A fine effort by the other side.',
    'That hand had two left feet. Dealer wins.',
    'Dealer wins. I would diagram the mistake, but I am out of chalk.',
    'No good. The kick was wide and so was the thinking.',
    'Outplayed by a stranger with a deck of cards. Dealer wins.',
  ],
  push: ['A push. Nobody wins, which is very on brand for you.',
    'Push. All that drama for your own chips back.',
    'A tie. I would send it to overtime, but nobody would watch.',
    'Push. You and the dealer were equally unimpressive.',
    'Even. Great minds, and also you.',
    'Push. Your chips went on a short trip and came home.',
    'Even with somebody who does this for a living. Put it on a mug.',
    'Push. Let the record show that nothing happened.',
    'Dead even. The rulebook has nothing for you.',
    'Push. Both teams leave disappointed.'],
};
/** A line from the pool this player may hear (standing.js) that isn't in `used` yet, or '' when all have been. */
export function freshLine(pool, used, st = getStanding()) {
  const left = linesFor(pool, st).filter(l => !used.includes(l));
  if (!left.length) return '';
  const l = left[Math.floor(Math.random() * left.length)];
  used.push(l);
  return l.replace(/\{rival\}/g, st.rival || '');
}
const LABEL = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust', surrender: 'Surrender', even_money: 'Even money' };
const SIDE_KEY = { mixed: 'Mixed pair', colored: 'Colored pair', perfect: 'Perfect pair', flush: 'Flush', straight: 'Straight', trips: 'Three of a kind', straight_flush: 'Straight flush', suited_trips: 'Suited trips' };
const fmt = n => Number(n || 0).toLocaleString('en-US');
const short = n => (n >= 1e7 ? `${(n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}M` : fmt(n));   // four hands share a phone
const ACT = { hit: 'Hit', stand: 'Stand', double: 'Double', split: 'Split', surrender: 'Surrender', insurance: 'Insurance',
  no_insurance: 'No insurance', even_money: 'Even money', timeout: 'Out of time' };
const actText = a => (a ? (ACT[a.a] || a.a) + (a.amt ? ` ${fmt(a.amt)}` : '') : '');
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// the dealer calls a short name as is, a long team name by its first word
const firstName = n => { const t = String(n || '').trim(); return t.length <= 16 ? t : t.split(/\s+/)[0]; };
const signed = n => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n));

// The result line of a settled seat: what happened and what it paid, all bets in.
export function resultLine(s) {
  const side = s.side_res || {};
  const sum = k => Number((side.pp && side.pp[k]) || 0) + Number((side.t3 && side.t3[k]) || 0);
  const staked = s.hands.reduce((a, h) => a + h.bet, 0) + Number(s.insurance || 0) + sum('amount');
  const net = s.payout - staked;
  const rs = s.hands.map(h => h.result);
  let text;
  if (rs.length === 1) {
    text = { blackjack: 'Blackjack!', win: 'You win', push: 'Push', lose: 'Dealer wins', bust: 'Bust', surrender: 'Surrendered', even_money: 'Even money' }[rs[0]] || LABEL[rs[0]] || '';
    if (rs[0] === 'lose' && Number(s.ins_payout) > 0) text = 'Dealer blackjack, insured';
    else if (net > 0 && ['lose', 'bust', 'surrender'].includes(rs[0])) text += ', side bets pay';
  } else {
    text = rs.map(r => LABEL[r]).join(' / ');
  }
  if (net !== 0) text += ` ${signed(net)}`;
  else if (rs.length > 1 || rs[0] !== 'push') text += ', even';
  return { text, net };
}
// ---------- the shoe as a chapter: my own hands out of it ----------
// { table, shoe, hand, n, won, lost, push, net, run, best, used }. run = hands won in a row, which carries over a
// shuffle; best = the longest inside this shoe; hand = the last one counted; used = Picky's lines so far.
// A loss ends a run; a push is no action and leaves it as it was. A losing run is never counted, here or anywhere.
export function shoeFor(t, table, shoe) {
  if (t && t.table === table && t.shoe === shoe) return t;
  const same = t && t.table === table;
  return { table, shoe, hand: same ? t.hand : 0, n: 0, won: 0, lost: 0, push: 0, net: 0, run: same ? t.run : 0, best: 0, used: [] };
}
/** One settled hand (all of a split is one hand; net = paid minus staked, every bet in). A hand already counted changes nothing. */
export function countHand(t, hand, net) {
  if (hand <= t.hand) return t;
  const won = t.won + (net > 0), run = net > 0 ? t.run + 1 : net < 0 ? 0 : t.run;
  return { ...t, hand, n: t.n + 1, net: t.net + net, won, lost: t.lost + (net < 0), push: t.push + (net === 0),
    run, best: Math.max(t.best, Math.min(run, won)) };
}
export const netText = n => (n ? signed(n) : 'even');
export const shoeLine = t => `Shoe done: ${t.n} ${t.n === 1 ? 'hand' : 'hands'}, ${netText(t.net)}.${t.best > 1 ? ` Best run ${t.best}.` : ''}`;
/** Three times my usual bet or more (the middle one of this session's), whatever that is. */
export function isBig(net, bets) {
  const b = [...bets].sort((x, y) => x - y);
  return net > 0 && net >= 3 * b[b.length >> 1];
}
const RUN_CALLS = { 5: { run: 'five', Run: 'Five' }, 7: { run: 'seven', Run: 'Seven' }, 10: { run: 'ten', Run: 'Ten' } };
const OVER = { 22: 'Twenty-two', 23: 'Twenty-three', 24: 'Twenty-four', 25: 'Twenty-five', 26: 'Twenty-six' };
const stored = k => { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch { return null; } };
const store = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: starts over on a reload */ } };

// The question under the felt when the dealer shows an ace.
export function insuranceAsk(bet, can) {
  if (can.even_money) return 'Dealer shows an ace and you have blackjack. Take even money?';
  const cost = Math.floor((bet || 0) / 2);
  if (cost < 1) return 'Dealer shows an ace. A 1 chip bet is too small to insure.';
  return `Dealer shows an ace. Insurance costs ${fmt(cost)}${can.insurance ? ' and pays 2:1.' : ', more than you have left.'}`;
}

function injectCss() {
  if (document.getElementById('casino-blackjack-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-blackjack-css';
  s.textContent = CSS + CSS2;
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
  let seenHand = null;       // the hand whose cards are on the felt (cards: see "the felt's moving parts")
  const fx = new Map();      // live.js anim() start times: chips, bubbles, payouts
  let clockOffset = 0;       // local clock minus the server's
  let link = null, linkId = null, again = false;
  let rev = null;            // my hand is settled but not up yet: the header waits for it (hold.js)
  let ride = null;           // my hand is out at a shared table, which settles on its own clock
  const together = !casino.closed?.('floor');   // shared tables can be closed for now (casino_games_cfg)

  el.innerHTML = `
    <div class="cbj" data-testid="bj-root">
      <div class="cbj-top">
        <div class="cbj-tinfo"></div>
        <span class="cbj-clock"></span>
        <button type="button" class="cbj-snd" data-testid="bj-sound"></button>
        <button type="button" class="cbj-btn cbj-ghost" data-testid="bj-leave" hidden>Leave</button>
      </div>
      <div class="cbj-lobby">
        <h3>Picky's Blackjack</h3>
        <p>${together ? 'Sit alone with your shame or join a table and lose in front of up to five other losers.' : 'Shared tables are closed for now. Solo tables are open.'}</p>
        <div class="cbj-row">
          <button type="button" class="cbj-btn cbj-gold" data-testid="bj-solo">Play solo</button>
          <button type="button" class="cbj-btn" data-testid="bj-join"${together ? '' : ' hidden'}>Join a table</button>
        </div>
      </div>
      <div class="cbj-felt" hidden>
        <div class="cbj-table">
        <div class="cbj-drow">
          <div class="cbj-traybox" title="Discard tray">${TRAY_SVG}</div>
          <div class="cbj-dcol"><div class="cbj-dealer" data-testid="bj-dealer"></div>${RACK_SVG}</div>
          <div class="cbj-dside">
            <div class="cbj-dsay" data-testid="bj-dealer-says" aria-live="polite"></div>
            <div class="cbj-dhand"><div class="cbj-cards cbj-dcards"></div><div class="cbj-total cbj-dtotal"></div></div>
          </div>
          <div class="cbj-shoebox" data-testid="bj-shoe" hidden>${SHOE_SVG}<span class="cbj-shoetxt"></span></div>
        </div>
        <div class="cbj-printbox" aria-hidden="true">${PRINT_SVG}</div>
        <div class="cbj-others"></div>
        <div class="cbj-rsv" data-testid="bj-reserved" hidden><small>Reserved for</small><b></b></div>
        <div class="cbj-area cbj-mine"><div class="cbj-myplate cbj-mylabel" data-testid="bj-me">You</div><div class="cbj-hands"></div></div>
        </div>
        <div class="cbj-result" data-testid="bj-result"></div>
        <div class="cbj-msg"></div>
        <p class="cbj-club" data-testid="bj-club-rules" hidden></p>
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
      <details class="cbj-rules"><summary>House rules</summary><p></p></details>
      <div class="cbj-fxl" aria-hidden="true"></div>
    </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.cbj');
  const tinfo = $('.cbj-tinfo'), clock = $('.cbj-clock'), leaveBtn = $('[data-testid="bj-leave"]');
  const lobby = $('.cbj-lobby'), felt = $('.cbj-felt');
  const dCards = $('.cbj-dcards'), dTotal = $('.cbj-dtotal'), others = $('.cbj-others');
  const handsEl = $('.cbj-hands'), myLabel = $('.cbj-mylabel'), resultEl = $('[data-testid="bj-result"]'), msg = $('.cbj-msg');
  const dealBtn = $('[data-testid="bj-deal"]');
  const actBtns = [...el.querySelectorAll('[data-act]')];
  let bet = casino.betInput($('.cbj-bet'), { initial: 100, testid: 'bj-bet' });
  let betBy = 'null';
  // at a table that opened up for a guest, the host's limits go for everybody (casino_table_limits)
  function fitLimits() {
    const l = view?.limits || null, by = JSON.stringify(l);
    if (by === betBy) return;
    betBy = by;
    bet = casino.betInput($('.cbj-bet'), { initial: bet.value, testid: 'bj-bet', limits: l });
  }
  const insRow = $('.cbj-insrow'), sres = $('.cbj-sres'), shoeBox = $('.cbj-shoebox');
  const sideIn = k => $(`[data-side="${k}"]`);
  const sideVal = k => Math.max(0, Math.floor(Number(sideIn(k).value) || 0));
  // the dealer (dealer.js): who's dealing, what they say, the arm that deals
  const stage = dealerStage($('[data-testid="bj-dealer"]'), $('[data-testid="bj-dealer-says"]'));
  const said = new Set();     // dealer lines already said (one per event per hand)
  let lastSay = 0, greeted = null;
  let tally = null;           // my hands out of this shoe (shoeFor, countHand)
  let shoeDone = null;        // { hk, text }: what the last shoe came to, said while the new one is shuffled
  let runCall = null;         // { hk, n }: a winning run the dealer remarks on
  const sndBtn = $('[data-testid="bj-sound"]');
  const paintSound = () => {   // the same switch as the slots
    const on = soundEnabled();
    sndBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on
      ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
      : '<path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'}</svg>`;
    sndBtn.setAttribute('aria-pressed', String(on));
    sndBtn.setAttribute('aria-label', on ? 'Sound on, tap to mute' : 'Sound off, tap to turn on');
  };
  paintSound();
  sndBtn.addEventListener('click', () => setSoundEnabled(!soundEnabled()));
  document.addEventListener('casino:sound', paintSound);
  const nums = new Map();     // rollNums() state: stacks counting up and down

  // ---------- the felt's moving parts (2026-12-13, "like you're in a live casino") ----------
  // Every card on the felt is ONE element for the whole hand (keyed, moved between
  // containers, never rebuilt), so a poll landing mid-deal can't restart or cut a
  // card in flight. The dealer works in real order: one card to each seat from
  // first base, the up card, a second round, the hole card tucked under the up
  // card; peeks under a ten or an ace; flips the hole card out from under; draws;
  // pays from third base back; scoops the hand into the discard tray before the
  // next deal; shuffles when the cut card comes out. All of it is drawn from the
  // state the table already polls. Timing: one card every PACE.CARD_MS, the result
  // after the last card lands (pace.js).
  const fxl = $('.cbj-fxl');
  const shoeSvg = shoeBox.querySelector('svg'), traySvg = $('.cbj-traybox svg'), rackEl = $('.cbj-rack');
  const cards = new Map();    // card key -> { el, c, down, at, kind, mini, box }
  let nextSlot = 0;           // performance.now() when the dealer's hands are free for the next card
  let peeked = null;          // hand key whose hole card was already checked
  let cutSeen = null;         // shoe whose cut card already came out on screen
  const gestured = new Set(); // seat:act numbers already signalled at the felt
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, Math.max(0, ms)); timers.add(t); };
  let geoRoot = null;
  const rel = node => {      // a box relative to the table (forces one layout per batch, never per frame)
    if (!geoRoot) geoRoot = root.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    return { x: r.left - geoRoot.left, y: r.top - geoRoot.top, w: r.width, h: r.height };
  };
  const center = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  // where a card leaves the shoe / lands in the tray / chips leave the rack (viewBox points)
  const svgPoint = (svg, vx, vy, [vw, vh]) => { const b = rel(svg); return { x: b.x + (vx / vw) * b.w, y: b.y + (vy / vh) * b.h }; };
  const mouth = () => (shoeBox.hidden ? { x: rel(root).w - 30, y: 40 } : svgPoint(shoeSvg, 7, 34, [50, 46]));
  const trayTop = () => svgPoint(traySvg, 13, 16, [26, 46]);
  const quiet = () => reducedMotion();
  // one card element
  function makeCard(n) {
    const node = document.createElement(n.mini ? 'span' : 'div');
    paintCard(node, n.down ? null : n.c, n.mini);
    node.dataset.k = n.key;
    return node;
  }
  function paintCard(node, c, mini) {
    if (mini) {
      node.className = 'cbj-mini' + (isRed(c) ? ' cbj-red' : '');
      node.innerHTML = `${RANKS[cardRank(c)]}${SUITS[cardSuit(c)]}<i class="cbj-cov"></i>`;
      return;
    }
    if (c === null) { node.className = 'cbj-card cbj-back'; node.setAttribute('aria-label', 'face down'); node.innerHTML = ''; return; }
    const s = SUITS[cardSuit(c)];
    node.className = 'cbj-card' + (isRed(c) ? ' cbj-red' : '');
    node.setAttribute('aria-label', `${RANKS[cardRank(c)]}${s}`);
    node.innerHTML = `<span class="cbj-rk">${RANKS[cardRank(c)]}</span><span class="cbj-st">${s}</span><span class="cbj-big">${s}</span><i class="cbj-cov"></i>`;
  }

  // Plan this render's cards: which are new, in what order the dealer deals them,
  // and when each one lands. Pure data (no DOM), so the markup can use landsAt.
  function schedule(plan, hk, first, dc) {
    const now = performance.now();
    const want = new Set(plan.map(p => p.key));
    const items = [];
    for (const p of plan) {
      let n = cards.get(p.key);
      if (!n) {
        // a split: the second card of the pair is the same card, it slides over to the new hand
        const seatTag = p.box.split(':')[0];
        const moved = !first && p.box !== 'd' && [...cards.values()].find(x => !want.has(x.key) && x.c === p.c && x.box.split(':')[0] === seatTag && x.el);
        if (moved) {
          cards.delete(moved.key);
          n = { ...moved, key: p.key, box: p.box, from: rel(moved.el), kind: 'move' };
          cards.set(p.key, n);
          continue;
        }
        n = { key: p.key, c: p.c, box: p.box, mini: !!p.mini, el: null, at: 0, kind: first ? 'still' : 'deal' };
        // the hole card always goes out face down, even if the server already shows it (a dealer blackjack)
        if (p.box === 'd' && p.j === 1) { n.down = true; n.hole = true; }
        if (p.dbl && !first) { n.down = true; n.dbl = true; }
        cards.set(p.key, n);
        if (first) { if (n.hole && p.c !== null) n.down = false; continue; }
        items.push({ n, kind: 'deal', t: tuple(p, true) });
        // a double lies face down for a beat, whatever it is, and everything else waits for it
        if (n.dbl) items.push({ n, kind: 'flip', t: [...tuple(p), 1], beat: PACE.DOUBLE_DOWN_MS });
        if (n.hole && p.c !== null) items.push({ n, kind: 'flip', t: [3, 1] });
      } else if (n.hole && n.down && p.c !== null && !n.flipping) {
        n.c = p.c;
        if (first) { n.down = false; n.repaint = true; } else items.push({ n, kind: 'flip', t: [3, 1] });
      }
    }
    // the peek: a ten or an ace up, once the table is past insurance
    const up = dc[0];
    const hole = cards.get(`${hk}:d:1`);
    if (first) peeked = hk;
    if (peeked !== hk && hole && dc.length >= 2 && up !== null && up !== undefined && (cardRank(up) === 0 || cardRank(up) >= 9)
      && (view.phase === 'playing' || view.phase === 'done')) {
      peeked = hk;
      items.push({ n: hole, kind: 'peek', t: [1] });
    }
    if (!items.length) return [];
    items.sort((a, b) => { for (let i = 0; i < 6; i++) { const d = (a.t[i] || 0) - (b.t[i] || 0); if (d) return d; } return 0; });
    let t = Math.max(now, nextSlot);
    for (const it of items) {
      t += it.beat || 0;
      it.at = t;
      const ms = it.kind === 'peek' ? PEEK_MS : PACE.CARD_LAND_MS;
      t += it.kind === 'peek' ? PEEK_MS : PACE.CARD_MS;
      if (it.kind === 'deal') it.n.at = it.at;
      if (it.kind === 'flip') it.n.flipping = true;
      if (it.kind !== 'peek') it.n.upAt = it.at + ms;
      landsAt = Math.max(landsAt, it.at + ms);
    }
    nextSlot = t;
    return items;
  }
  // deal order: the opening two rounds (seats from first base, then the dealer), the
  // peek, then each seat's draws in seat order, then the dealer's hole card and draws
  function tuple(p) {
    const dealer = p.box === 'd';
    const opening = p.j < 2 && (dealer || p.i === 0);
    if (opening) return [0, p.j, dealer ? 1 : 0, p.who, p.i];
    if (dealer) return [3, p.j];
    return [2, p.who, p.i, p.j];
  }

  // Put the planned cards into their containers (reusing elements), then start the
  // motion for the new ones. Runs after the markup is in.
  function placeCards(plan, items) {
    geoRoot = null;
    const boxes = new Map();
    for (const p of plan) { if (!boxes.has(p.box)) boxes.set(p.box, []); boxes.get(p.box).push(p.key); }
    const boxEl = id => (id === 'd' ? dCards : felt.querySelector(`[data-box="${id}"]`));
    for (const [id, keys] of boxes) {
      const box = boxEl(id);
      if (!box) continue;
      const els = keys.map(k => { const n = cards.get(k); if (!n.el) n.el = makeCard(n); if (n.repaint) { paintCard(n.el, n.c, n.mini); n.repaint = false; } return n.el; });
      const have = box.children;
      let same = have.length === els.length;
      for (let i = 0; same && i < els.length; i++) if (have[i] !== els[i]) same = false;
      if (!same) box.replaceChildren(...els);
    }
    if (!boxes.has('d')) dCards.replaceChildren();
    for (const n of cards.values()) if (n.el) n.el.classList.toggle('cbj-hole', !!(n.hole && n.down));
    crowd();
    // a split card sliding over
    for (const n of cards.values()) {
      if (n.kind !== 'move' || !n.el || !n.from) continue;
      const to = rel(n.el);
      if (!quiet()) n.el.animate([{ transform: `translate(${n.from.x - to.x}px,${n.from.y - to.y}px)` }, { transform: 'none' }], { duration: 380, easing: EASE.out });
      n.kind = 'still'; n.from = null;
    }
    if (!items.length) return;
    const now = performance.now();
    const o = quiet() ? null : mouth();
    for (const it of items) {
      const n = it.n, wait = it.at - now;
      if (it.kind === 'deal') {
        SFX.card(wait / 1000);
        if (!o || !n.el || !n.el.isConnected) continue;
        const b = center(rel(n.el));
        const flipIt = !n.down;
        n.el.animate(dealFrames(o.x - b.x, o.y - b.y, flipIt, n.mini), { duration: PACE.CARD_LAND_MS, delay: wait, easing: 'linear', fill: 'backwards' });
        const cov = n.el.querySelector('.cbj-cov');
        if (cov && flipIt) cov.animate([{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0, offset: 0.46 }, { opacity: 0 }], { duration: PACE.CARD_LAND_MS, delay: wait, fill: 'backwards' });
      } else if (it.kind === 'peek') {
        later(() => peek(n), wait);
      } else if (it.kind === 'flip') {
        later(() => flipHole(n), wait);
      }
    }
    stage.deal(items.filter(it => it.kind === 'deal').map(it => Math.max(0, it.at - now)));
  }
  function dealFrames(dx, dy, flip, mini) {
    const kf = [], N = 12, lift = 14 + Math.min(40, Math.hypot(dx, dy) * 0.08), s0 = mini ? 0.55 : 0.7;
    for (let i = 0; i <= N; i++) {
      const t = i / N, e = 1 - Math.pow(1 - t, 3);
      const x = dx * (1 - e), y = dy * (1 - e) - lift * 4 * e * (1 - e);
      const u = Math.min(1, Math.max(0, (t - 0.15) / 0.6));
      const sx = flip ? Math.max(0.04, Math.abs(Math.cos(Math.PI * u))) : 1;
      const s = s0 + (1 - s0) * e;
      kf.push({ transform: `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${(-28 * (1 - e)).toFixed(1)}deg) scale(${(s * sx).toFixed(3)},${s.toFixed(3)})`,
        opacity: Math.min(1, t * 12), offset: t * 0.86 });
    }
    kf.push({ transform: 'translate3d(0,1px,0) scale(1.03,.96)', opacity: 1, offset: 0.93 });
    kf.push({ transform: 'none', opacity: 1, offset: 1 });
    return kf;
  }
  // The peek: the hole card's corner lifts under the up card for a look.
  function peek(n) {
    if (!n.el || !n.el.isConnected) return;
    talk(`peek:${seenHand}`, line(stage.id, 'peek', seenHand));
    if (quiet()) return;
    n.el.animate([{ transform: 'none' }, { transform: 'translate(3px,-7px) rotate(7deg) scale(1.03)', offset: 0.3 },
      { transform: 'translate(3px,-7px) rotate(7deg) scale(1.03)', offset: 0.7 }, { transform: 'none' }], { duration: PEEK_MS - 80, easing: EASE.inOut });
    const upEl = dCards.firstElementChild;
    if (upEl && upEl !== n.el) upEl.animate([{ transform: 'none' }, { transform: 'translateY(-3px) rotate(-2deg)', offset: 0.3 }, { transform: 'translateY(-3px) rotate(-2deg)', offset: 0.7 }, { transform: 'none' }], { duration: PEEK_MS - 80, easing: EASE.inOut });
    later(() => { if (n.down && view && view.phase === 'playing') talk(`clear:${seenHand}`, line(stage.id, 'clear', seenHand)); }, PEEK_MS * 0.55);
  }
  // A long dealer hand closes up, but not while the hole card is down: that would tell how many are coming.
  function crowd() {
    const d = [...cards.values()].filter(n => n.box === 'd');
    dCards.classList.toggle('cbj-many', d.length >= 4 && !d.some(n => n.hole && n.down));
  }
  // The reveal: out from under the up card, turned over on the way. (A double's card turns where it lies.)
  function flipHole(n) {
    n.flipping = false;
    if (!n.el || !n.el.isConnected) { n.down = false; return; }
    const before = quiet() ? null : rel(n.el);
    n.down = false;
    paintCard(n.el, n.c, false);
    n.el.classList.remove('cbj-hole');
    crowd();
    SFX.flip(0);
    if (!before) return;
    geoRoot = null;
    const after = rel(n.el), dx = before.x - after.x, dy = before.y - after.y, kf = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, e = 1 - Math.pow(1 - t, 3);
      kf.push({ transform: `translate(${(dx * (1 - e)).toFixed(1)}px,${(dy * (1 - e) - 12 * Math.sin(Math.PI * t)).toFixed(1)}px) scale(${(Math.max(0.04, Math.abs(Math.cos(Math.PI * t))) * (1 + 0.1 * Math.sin(Math.PI * t))).toFixed(3)},${(1 + 0.1 * Math.sin(Math.PI * t)).toFixed(3)})` });
    }
    n.el.animate(kf, { duration: PACE.CARD_LAND_MS, easing: 'linear' });
    const cov = n.el.querySelector('.cbj-cov');
    if (cov) cov.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.51 }, { opacity: 0 }], { duration: PACE.CARD_LAND_MS });
  }

  // The dealer's total counts up as each card lands, never ahead of it.
  function dealerTotal() {
    const now = performance.now();
    const up = [...cards.values()].filter(n => n.box === 'd' && n.c !== null && n.el && n.el.isConnected && !n.down && !n.flipping && (n.upAt || 0) <= now).map(n => n.c);
    dTotal.textContent = up.length ? String(handTotal(up)) : '';
  }

  // The last hand goes into the discard tray before the next deal.
  function scoop() {
    const live = [...cards.values()].filter(n => n.el && n.el.isConnected).slice(0, 16);
    if (!live.length || quiet()) return 0;
    geoRoot = null;
    const tray = trayTop(), pile = center(rel(dCards));
    live.forEach((n, i) => {
      const b = rel(n.el);
      const ghost = n.el.cloneNode(true);
      ghost.classList.add('cbj-ghost');
      ghost.style.width = `${b.w}px`; ghost.style.height = `${b.h}px`;
      fxl.appendChild(ghost);
      const gx = pile.x - b.w / 2 + i * 0.6, gy = pile.y - b.h / 2 - i * 0.6;
      ghost.animate([
        { transform: `translate(${b.x}px,${b.y}px)`, opacity: 1 },
        { transform: `translate(${gx}px,${gy}px) rotate(${(i % 3) - 1}deg)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${gx}px,${gy}px) rotate(0deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${tray.x - b.w / 2}px,${tray.y - b.h / 2}px) rotate(-90deg) scale(.45)`, opacity: 1, offset: 0.9 },
        { transform: `translate(${tray.x - b.w / 2}px,${tray.y - b.h / 2 + 6}px) rotate(-90deg) scale(.4)`, opacity: 0 },
      ], { duration: SCOOP_MS, delay: i * 18, easing: EASE.inOut, fill: 'both' }).finished.catch(() => {}).then(() => ghost.remove());
      const cov = ghost.querySelector('.cbj-cov');
      if (cov) cov.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1, offset: 0.62 }, { opacity: 1 }], { duration: SCOOP_MS, delay: i * 18, fill: 'both' });
    });
    SFX.card(0.05); SFX.card(SCOOP_MS / 1000 - 0.1);
    return SCOOP_MS + live.length * 18;
  }

  // New shoe: riffle twice, the cut card goes in, the stack goes into the shoe.
  function shuffle() {
    talk(`shoe:${seenHand}`, line(stage.id, 'shoe', seenHand));
    if (quiet()) return 0;
    geoRoot = null;
    const mid = center(rel(dCards.parentElement)), o = mouth();
    const mk = cls => { const d = document.createElement('div'); d.className = `cbj-stack ${cls}`; fxl.appendChild(d); return d; };
    const L = mk('cbj-stL'), R = mk('cbj-stR'), C = mk('cbj-stC'), K = mk('cbj-cut');
    const at = (x, y, r = 0, s = 1) => `translate(${(mid.x + x - 23).toFixed(1)}px,${(mid.y + y - 16).toFixed(1)}px) rotate(${r}deg) scale(${s})`;
    const T = SHUFFLE_MS, opt = { duration: T, easing: EASE.inOut, fill: 'both' };
    const half = sgn => [
      { transform: at(sgn * 34, 0), opacity: 0 }, { transform: at(sgn * 34, 0), opacity: 1, offset: 0.06 },
      { transform: at(sgn * 30, -3, sgn * -8), offset: 0.16 }, { transform: at(sgn * 9, 0, sgn * -2), offset: 0.3 },
      { transform: at(sgn * 34, 0), offset: 0.38 }, { transform: at(sgn * 30, -3, sgn * -8), offset: 0.48 },
      { transform: at(sgn * 9, 0, sgn * -2), opacity: 1, offset: 0.62 }, { transform: at(0, 0), opacity: 0, offset: 0.66 }, { transform: at(0, 0), opacity: 0 }];
    const anims = [L.animate(half(-1), opt), R.animate(half(1), opt)];
    const ox = o.x - mid.x, oy = o.y - mid.y;
    anims.push(C.animate([{ transform: at(0, 0), opacity: 0 }, { transform: at(0, 0), opacity: 0, offset: 0.62 }, { transform: at(0, 0), opacity: 1, offset: 0.66 },
      { transform: at(0, 0), opacity: 1, offset: 0.84 }, { transform: at(ox, oy, -12, 0.5), opacity: 0 }], opt));
    anims.push(K.animate([{ transform: at(60, -6, 20), opacity: 0 }, { transform: at(60, -6, 20), opacity: 0, offset: 0.68 }, { transform: at(30, -3, 6), opacity: 1, offset: 0.72 },
      { transform: at(4, 0, 0), opacity: 1, offset: 0.8 }, { transform: at(4, 0, 0), opacity: 1, offset: 0.84 }, { transform: at(ox + 4, oy, -12, 0.5), opacity: 0 }], opt));
    Promise.all(anims.map(a => a.finished.catch(() => {}))).then(() => { L.remove(); R.remove(); C.remove(); K.remove(); });
    SFX.riffle(0.25, 450); SFX.riffle(0.25 + 0.32 * T / 1000, 450);
    return T;
  }

  // Hand signals at the felt: tap = hit, wave = stand, one finger = double, a V = split.
  function gesture(act, target, small = false) {
    const kind = { hit: 'tap', stand: 'wave', double: 'one', split: 'vee', surrender: 'line', timeout: 'wave' }[act];
    if (!kind || !target || quiet() || !target.isConnected) return;
    geoRoot = null;
    const b = rel(target), k = small ? 0.72 : 1;
    const g = document.createElement('div');
    g.className = `cbj-gest cbj-g-${kind}`;
    g.innerHTML = HANDS[kind];
    fxl.appendChild(g);
    const w = (kind === 'wave' || kind === 'line' ? 46 : 30) * k, h = (kind === 'wave' || kind === 'line' ? 30 : 42) * k;
    g.style.width = `${w}px`; g.style.height = `${h}px`;
    const x = b.x + b.w / 2 - w / 2, y = b.y + b.h * (kind === 'tap' ? 0.55 : 0.35) - h;
    const p = (dx, dy, extra = '') => `translate(${(x + dx).toFixed(1)}px,${(y + dy).toFixed(1)}px)${extra}`;
    let kf;
    if (kind === 'tap') {
      kf = [{ transform: p(0, -14), opacity: 0 }, { transform: p(0, -10), opacity: 1, offset: 0.15 }, { transform: p(0, 2), offset: 0.28 }, { transform: p(0, -8), offset: 0.42 },
        { transform: p(0, 2), offset: 0.55 }, { transform: p(0, -10), opacity: 1, offset: 0.8 }, { transform: p(0, -16), opacity: 0 }];
      SFX.tap(0.28 * 1.1);
      for (const at of [0.28, 0.55]) later(() => ripple(x + w / 2, y + h + 2 * k), at * 1100);
    } else if (kind === 'wave' || kind === 'line') {
      const a = kind === 'wave' ? 18 : 22;
      kf = [{ transform: p(-a, 0), opacity: 0 }, { transform: p(-a, 0), opacity: 1, offset: 0.12 }, { transform: p(a, 0), offset: 0.38 },
        ...(kind === 'wave' ? [{ transform: p(-a * 0.8, 0), offset: 0.62 }] : []), { transform: p(a * 0.6, 0), opacity: 1, offset: 0.85 }, { transform: p(a * 0.6, -6), opacity: 0 }];
    } else {
      kf = [{ transform: p(0, 10, ' scale(.7)'), opacity: 0 }, { transform: p(0, -2, ' scale(1.08)'), opacity: 1, offset: 0.25 }, { transform: p(0, 0, ' scale(1)'), offset: 0.4 },
        { transform: p(0, 0, ' scale(1)'), opacity: 1, offset: 0.82 }, { transform: p(0, -8, ' scale(1)'), opacity: 0 }];
    }
    g.animate(kf, { duration: 1100, easing: EASE.inOut, fill: 'both' }).finished.catch(() => {}).then(() => g.remove());
  }
  function ripple(x, y) {
    const r = document.createElement('div');
    r.className = 'cbj-ripple';
    fxl.appendChild(r);
    r.animate([{ transform: `translate(${x - 12}px,${y - 5}px) scale(.3)`, opacity: 0.9 }, { transform: `translate(${x - 12}px,${y - 5}px) scale(1.4)`, opacity: 0 }],
      { duration: 420, easing: EASE.out }).finished.catch(() => {}).then(() => r.remove());
  }
  // a dealer line: once per event per hand
  function talk(key, text, kind) {
    if (said.has(key) || !text) return;
    said.add(key);
    if (said.size > 300) said.clear();
    stage.say(text);
    lastSay = Date.now();
    if (kind) stage.react(kind);
  }
  // Chips that move: start at a set time (the settle order), carry on across re-renders.
  function animAt(key, cls, ms, startAt, doneCls = '', sound = null) {
    if (!fx.has(key)) { fx.set(key, startAt); if (sound && startAt > performance.now() - 500) sound((startAt - performance.now()) / 1000); }
    const age = performance.now() - fx.get(key);
    if (age >= ms) return { cls: doneCls, style: '' };
    return { cls, style: `animation-delay:${(Math.round(-age / 10) / 100)}s;` };
  }
  // The dealer settles from third base (their right) back to first base.
  function settleAt(s) {
    const order = view.seats.filter(x => x.hands.length).map(x => x.seat).sort((a, b) => b - a);
    return landsAt + PACE.RESULT_BEAT_MS + Math.max(0, order.indexOf(s.seat)) * 260;
  }
  // payouts come from the rack and losing bets go back to it: each circle knows the way
  function aimChips() {
    const circles = felt.querySelectorAll('.cbj-circle[data-circle]');
    if (!circles.length) return;
    geoRoot = null;
    const r = center(rel(rackEl));
    circles.forEach(c => {
      const b = center(rel(c));
      c.style.setProperty('--dx', `${Math.round(r.x - b.x)}px`);
      c.style.setProperty('--dy', `${Math.round(r.y - b.y)}px`);
    });
  }
  // the shoe (cards left, the cut card in the stack or out on the felt) and the tray
  function drawShoe(sh, first) {
    const W = 31, x0 = 14, total = Number(sh.total), left = Math.max(0, Number(sh.left) || 0);
    shoeSvg.querySelector('.cbj-shoe-cards').setAttribute('width', (W * left / total).toFixed(2));
    const ahead = sh.cut !== null && sh.cut !== undefined ? Number(sh.cut) - (total - left) : -1;   // cards in front of the cut card
    const cut = shoeSvg.querySelector('.cbj-shoe-cut');
    cut.style.display = ahead > 0 ? '' : 'none';
    if (ahead > 0) cut.setAttribute('x', (x0 + (W * ahead) / total - 1).toFixed(2));
    const out = shoeSvg.querySelector('.cbj-shoe-out');
    out.style.display = sh.past_cut ? '' : 'none';
    const tag = `${view.table_id}:${sh.shoe_no}`;
    if (sh.past_cut && cutSeen !== tag) {
      cutSeen = tag;
      if (!first) {
        talk(`cut:${tag}`, line(stage.id, 'cut', tag));
        if (!quiet()) out.animate([{ transform: 'translate(12px,-6px) rotate(18deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 650, easing: EASE.back });
      }
    }
    const th = Math.min(27, (27 * (Number(sh.discards) || 0)) / (total * 0.75));
    const tray = traySvg.querySelector('.cbj-tray-cards');
    tray.setAttribute('height', th.toFixed(2));
    tray.setAttribute('y', (41 - th).toFixed(2));
    const txt = `${sh.decks} decks, ${fmt(left)} left${sh.past_cut ? ', cut card out' : ''}`;
    shoeBox.querySelector('.cbj-shoetxt').textContent = txt;
    shoeBox.title = `${txt}. The red card is the cut card: when it comes out, the dealer shuffles a new shoe.`;
  }

  // ---------- server ----------
  // stake: what this move puts down. It leaves the header now; the rest waits for the answer.
  async function call(fn, args, { quiet = false, stake = null } = {}) {
    const my = ++seq;
    let bal = stake === null ? null : casino.hold(stake);
    try {
      const data = await casino.rpc(fn, args || {});
      if (data && typeof data.balance === 'number') {
        // a hand that just settled: the header moves after the reveal (render), not before
        if (unrevealed(data) && !rev) { rev = bal || casino.hold(); bal = null; rev.land(data.balance); }
        else if (bal) bal.land(data.balance);
        else if (my >= applied) casino.setBalance(data.balance);
      }
      return { data, my };
    } catch (err) {
      if (!quiet) casino.toast(err.message);
      return { err, my };
    } finally {
      if (bal) bal.release();
    }
  }
  function apply(data, my) { take(data, my); tidy(); }
  // let go of a hold whose hand isn't on this felt any more, and keep one while mine is out
  function tidy() {
    if (rev && !(view && unrevealed(view))) { rev.release(); rev = null; }
    const out = !!view && !view.solo && riding(mySeat());
    if (out && !ride) ride = casino.hold(0, { soft: true });
    else if (!out && ride) { ride.release(); ride = null; }
  }
  function take(data, my) {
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
    // the others' moves don't keep my seat warm either while I'm on another tab (see the timer below)
    if (el.offsetParent === null && !riding(mySeat())) return;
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
  async function act(fn, args, stake = 0) {
    if (busy) return;
    busy = true; render();
    const r = await call(fn, args, { stake });
    busy = false;
    lastPoll = Date.now();
    if (r.data) { apply(r.data, r.my); poke(); }
    else { render(); if (r.err) await refresh(); }   // refused or lost: show the table as the server has it
  }

  // ---------- polling + clock (one timer) ----------
  const timer = setInterval(() => {
    if (!el.isConnected) { clearInterval(timer); view = null; tidy(); stage.close(); timers.forEach(clearTimeout); document.removeEventListener('casino:seated', onSeated); document.removeEventListener('casino:sound', paintSound); if (link) { link.close(); link = null; } return; }
    if (!view || document.hidden) return;
    // Over on another game's tab with nothing riding at a shared table: stop
    // polling so the seat goes idle and the 90 s sweep frees it, instead of a
    // "Thinking..." seat holding up every deal for 12 s forever.
    // A solo table never moves without you, so it doesn't poll from another tab either.
    if (el.offsetParent === null && (view.solo || !riding(mySeat()))) return;
    drawClock();
    // ...and on this tab it only needs a check-in, unless one of its clocks has run out.
    const due = [view.phase_ends_at, view.turn_ends_at].some(t => t && local(t) <= Date.now());
    if (!busy && !polling && (view.solo && !due ? mark(60000) !== mark(60000, lastPoll) : Date.now() - lastPoll >= 1200)) {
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
  let landsAt = 0;           // when the last card on the felt lands (performance.now), this hand
  let landing = false;       // cards are still on their way to the felt
  const stacks = new Map();  // the other seats' stacks as last shown (a settled hand's wait for the cards)
  let sidesUp = null;        // hand key whose side bet results have been shown
  let revealing = false;     // my settled hand is on its way up (until roundOver answers)
  let landTimer = 0;
  // only touch the DOM when the markup changed (polls mostly return the same table)
  const setHTML = (node, html) => { if (node.__html !== html) { node.innerHTML = html; node.__html = html; } };
  const totalText = h => (h.soft && h.total < 21 ? `${h.total - 10}/${h.total}` : String(h.total));

  // ---------- rendering ----------
  function render() {
    // until the first state answer we don't know if you're seated: show
    // neither, so a reload mid-hand doesn't flash the lobby
    lobby.hidden = !!view || !loaded;
    felt.hidden = !view;
    leaveBtn.hidden = !view;
    if (!view) {
      setHTML(tinfo, '');
      clock.textContent = '';
      el.querySelectorAll('[data-testid="bj-solo"],[data-testid="bj-join"]').forEach(b => { b.disabled = busy; });
      return;
    }
    const me = mySeat();
    const hk = `${view.table_id}:${view.hand_no}`;
    const first = firstView;
    root.dataset.hand = view.hand_no;
    leaveBtn.disabled = busy || riding(me);
    drawClock();

    // a new hand: the last one goes into the discard tray first, and a new shoe
    // gets shuffled, then the dealing starts
    if (seenHand !== hk) {
      const now = performance.now();
      if (seenHand !== null && !first) nextSlot = Math.max(nextSlot, now + scoop());
      for (const t of timers) clearTimeout(t);
      timers.clear();
      cards.clear(); landsAt = 0;
      seenHand = hk;
      const was = tally, now_ = shoeTally();
      if (was && was.n && was.table === now_.table && was.shoe === now_.shoe - 1) shoeDone = { hk, text: shoeLine(was) };
      if (!first && view.shoe && view.shoe.new_shoe && view.phase !== 'betting') nextSlot = Math.max(nextSlot, now + shuffle());
      const next = `${view.table_id}:${view.hand_no + 1}:`;
      for (const k of fx.keys()) if (!k.startsWith(hk + ':') && !k.startsWith(next)) fx.delete(k);
    }

    // Every card on the felt this render, where it sits. Between hands the felt
    // keeps the last hand up, but only while someone who played it is still
    // seated: a newcomer to an emptied table gets a clean felt, not a stranger's old cards.
    const dc = view.phase === 'betting' && !view.seats.some(s => s.hands.length) ? [] : view.dealer.cards;
    const plan = dc.map((c, j) => ({ box: 'd', key: `${hk}:d:${j}`, c, who: 99, i: 0, j }));
    for (const s of view.seats) {
      s.hands.forEach((h, i) => h.cards.forEach((c, j) => plan.push(s.me
        ? { box: `m:${i}`, key: `${hk}:s${s.seat}:${i}:${j}:${c}`, c, who: s.seat, i, j, dbl: view.solo && h.doubled && j === 2 }   // a split puts a new card in an old slot
        : { box: `o${s.seat}:${i}`, key: `${hk}:o${s.seat}:${i}:${j}:${c}`, c, who: s.seat, i, j, mini: true })));
    }
    geoRoot = null;
    const items = schedule(plan, hk, first, dc);
    // The table is still dealing: the dealer's total, the result, every stack, the
    // balance and Picky wait for the last card to land, then come up together.
    landing = !firstView && performance.now() < landsAt;
    for (const s of view.seats) if (!(landing && s.payout !== null && stacks.has(s.name))) stacks.set(s.name, s.stack);

    // other seats, on the rail around the felt: cards and betting circle toward the
    // dealer, the player (avatar, name, live stack) at the rail, a smile-shaped arc
    const othersList = view.seats.filter(s => !s.me);
    others.classList.toggle('cbj-many', othersList.length > 3);
    others.classList.toggle('cbj-tight', view.seats.some(s => s.hands.length > 2));
    setHTML(others, othersList.map((s, idx) => {
      const on = view.phase === 'playing' && s.turn;
      const n = othersList.length, k = n > 1 ? (idx - (n - 1) / 2) / ((n - 1) / 2) : 0;
      let body = '';
      const many = s.hands.length > 2;
      const shand = (h, i) => `<div class="cbj-shand${h.cards.length > 3 ? ' cbj-long' : ''}" style="--g:${h.cards.length - 1}"><span class="cbj-mcards" data-box="o${s.seat}:${i}"></span><span class="cbj-mtot">${totalText(h)}</span></div>`;
      if (many) {   // the hand in play, then all the totals
        const i = s.active ?? s.hands.length - 1;
        body = shand(s.hands[i], i) + `<div class="cbj-tots">${s.hands.map((h, j) => `<b class="${j === s.active ? 'cbj-now' : ''}${h.result && !landing ? (h.payout > h.bet ? ' cbj-up' : h.payout < h.bet ? ' cbj-down' : '') : ''}">${h.total}</b>`).join('')}</div>`;
      } else if (s.hands.length) {
        body = s.hands.map((h, i) => shand(h, i) +
          (h.result && !landing && s.hands.length > 1 ? `<div class="cbj-res${h.payout > 0 ? '' : ' cbj-bad'}">${LABEL[h.result]}${h.doubled ? ' (2x)' : ''}</div>` : '')).join('');
      }
      const old = view.phase === 'betting' && s.hands.length > 0;
      return `<div class="cbj-seat${on ? ' cbj-on' : ''}${old ? ' cbj-old' : ''}${many ? ' cbj-wide' : ''}" data-testid="bj-seat" data-seat="${s.seat}" data-name="${esc(s.name)}"`
        + ` data-locked="${s.locked ? 1 : 0}" data-turn="${s.turn ? 1 : 0}" style="--arc:${Math.round((1 - k * k) * 10)}px">`
        + `<div class="cbj-shands">${body}</div>`
        + spot(s, hk, `<div class="cbj-sst ${status(s).cls}" data-testid="bj-seat-status">${status(s).html}</div>`)
        + `<div class="cbj-shead">${avatar(s)}<div class="cbj-who"><b>${plate(s.name)}</b>`
        + `<span class="cbj-stk" data-testid="bj-seat-stack" data-roll="s${s.seat}:${esc(s.name)}" data-v="${stacks.get(s.name)}">${fmt(stacks.get(s.name))}</span></div></div>`
        + `${bubble(s, hk)}${seatDelta(s, hk)}</div>`;
    }).join(''));

    // my hands
    const myTurn = !!(me && view.phase === 'playing' && me.turn && !view.solo);
    const myStack = me ? (landing ? casino.balance() : me.stack) : 0;
    setHTML(myLabel, me ? `${avatar(me)}<div class="cbj-who"><b>${tierOf(me.name) ? plate(me.name) : `${esc(me.name)} (you)`}</b>`
      + `<span class="cbj-stk" data-testid="bj-my-stack" data-roll="me" data-v="${myStack}">${fmt(myStack)}</span></div>${spot(me, hk)}${bubble(me, hk)}${seatDelta(me, hk)}` : 'You');
    myLabel.classList.toggle('cbj-myturn', myTurn);
    const split = me && me.hands.length > 1;
    const quad = !!me && me.hands.length > 2;
    handsEl.className = 'cbj-hands' + (split ? ' cbj-split' : '') + (quad ? ' cbj-split4' : '');
    root.classList.toggle('cbj-quad', quad);
    if (me && me.hands.length) {
      setHTML(handsEl, me.hands.map((h, i) => {
        const on = view.phase === 'playing' && me.active === i && split;
        // a split hand's result rides on its bet line, so the felt doesn't grow a row when the hand settles
        const res = h.result && split && !landing ? ` <span class="cbj-res${h.payout > 0 ? '' : ' cbj-bad'}">${LABEL[h.result]}</span>` : '';
        const dbl = h.doubled ? (split ? ' (2x)' : ' (doubled)') : '';
        const ins = i === 0 && me.insurance > 0 && !quad ? ` &middot; insured ${fmt(me.insurance)}` : '';
        return `<div class="cbj-hand${on ? ' cbj-act' : ''}${h.cards.length > 5 ? ' cbj-long' : ''}" style="--g:${h.cards.length - 1}"><div class="cbj-cards" data-box="m:${i}"></div>` +
          `<div class="cbj-total">${totalText(h)}</div><div class="cbj-hbet"><span class="cbj-bw">Bet </span>${quad ? short(h.bet) : fmt(h.bet)}${dbl}${ins}${res}</div></div>`;
      }).join(''));
    } else {
      // same boxes as a dealt hand (empty total keeps its height) so the controls don't jump on the deal
      setHTML(handsEl, `<div class="cbj-hand"><div class="cbj-cards"></div><div class="cbj-total"></div>` +
        `<div class="cbj-hbet">${me && me.bet ? `In for ${fmt(me.bet)}` : '&nbsp;'}</div></div>`);
    }

    placeCards(plan, items);
    // other players' hand signals, as their moves come in
    for (const s of view.seats) {
      const a = s.last_act;
      if (s.me || !a || !a.n) continue;
      const gk = `${hk}:${s.seat}:${a.n}`;
      if (gestured.has(gk)) continue;
      gestured.add(gk);
      if (gestured.size > 200) gestured.clear();
      if (!first) gesture(a.a, felt.querySelector(`[data-seat="${s.seat}"] .cbj-shands`), true);
    }

    handsEl.classList.toggle('cbj-landing', landing);
    if (me && me.hands.length && me.payout !== null && !firstView && reported !== `${view.table_id}:${view.hand_no}`) revealing = true;
    clearTimeout(landTimer);
    if (landing) landTimer = setTimeout(render, landsAt - performance.now() + PACE.RESULT_BEAT_MS);
    dealerTotal();
    if (landing) for (const n of cards.values()) if (n.box === 'd' && n.upAt > performance.now()) later(dealerTotal, n.upAt - performance.now() + 20);

    // result line + Picky + broke check, once per hand; it stays up until the next deal
    const done = me && me.hands.length > 0 && me.payout !== null && !landing;
    if (done) {
      const { text, net } = resultLine(me);
      resultEl.textContent = text;
      resultEl.className = 'cbj-result' + (net > 0 ? '' : net < 0 ? ' cbj-bad' : ' cbj-even');
      const rk = `${view.table_id}:${view.hand_no}`;
      if (reported !== rk) {
        reported = rk;
        const big = settled(me, net, rk);
        if (!firstView) { quip(me, net, big); cheer(me, net); }
        const bal = rev;
        rev = null;
        (async () => {
          try {
            if (bal) await balanceAfterResult(bal);
            await casino.roundOver();
          } finally { if (bal) bal.release(); revealing = false; }
        })();
      }
    } else {
      resultEl.textContent = '';
      resultEl.className = 'cbj-result';
    }
    firstView = false;
    drawTop();

    // message line: whose turn it is, who the table is waiting on
    const others_ = view.seats.filter(x => !x.me);
    const names = list => list.map(x => `<b>${esc(x.name)}</b>`).join(', ');
    const turnSeat = view.seats.find(x => x.turn);
    let m = '';
    const dealt = view.seats.some(x => x.hands.length && x.last_act);   // the opening deal is behind us
    const summing = landing && !dealt && !!shoeDone && shoeDone.hk === hk;   // the shuffle: what the last shoe came to
    if (landing && (!dealt || view.phase === 'betting' || view.phase === 'done')) m = dealt ? "Dealer's turn." : summing ? shoeDone.text : 'Dealing.';
    else if (view.phase === 'betting') {
      const inNow = view.seats.filter(x => x.locked).length;
      const still = others_.filter(x => !x.locked);
      if (view.can.bet) m = view.solo ? 'Place your bet. The dealer is already bored.'
        : `Place your bets. ${inNow} of ${view.seats.length} locked in.`;
      else if (me && me.locked) m = still.length ? `Bet in. Waiting for ${names(still)}<span class="lv-dots"></span>` : 'Bet in. Dealing.';
      else if (view.balance < 1) m = 'Out of Picky Bucks. Beg Picky for a refill.';
    } else if (view.phase === 'playing') {
      if (view.can.hit) m = split ? `Hand ${me.active + 1} of ${me.hands.length}. Your move.` : 'Your move.';
      else if (!me || !me.hands.length) m = 'Sitting this one out. Next hand soon.';
      else if (turnSeat && !turnSeat.me) {
        const next = view.seats.find(x => !x.turn && x.active !== null && x.active !== undefined);   // seats come in playing order
        m = `Waiting for ${names([turnSeat])}<span class="lv-dots"></span>${next && next.me ? " You're next." : ''}`;
      }
      else if (!done) m = 'Done. Waiting on the table.';
    } else if (view.phase === 'insurance') {
      const deciding = others_.filter(x => x.hands.length && x.insurance === null);
      if (view.can.no_insurance) m = insuranceAsk(me.hands[0].bet, view.can);
      else m = deciding.length ? `Insurance? Waiting for ${names(deciding)}<span class="lv-dots"></span>` : 'Waiting on the table to answer insurance.';
    } else if (view.phase === 'done') {
      m = 'Next hand in a moment.';
    }
    if (view.shoe && view.shoe.new_shoe && view.phase !== 'betting' && !quad && !summing) m = (m ? m + ' ' : '') + 'Fresh shoe, shuffled and cut.';
    setHTML(msg, m);
    // with three or four hands the result takes the message's line, until a shared table asks for bets again
    const swap = quad && !!done && (view.solo || view.phase === 'done');
    resultEl.hidden = quad && !swap;
    msg.hidden = swap;
    $('.cbj-ctrl').classList.toggle('cbj-notyet', view.phase === 'playing' && !view.can.hit && !!(me && me.hands.length && !done));

    // controls
    for (const b of actBtns) b.disabled = busy || landing || !view.can[b.dataset.act];
    insRow.hidden = view.phase !== 'insurance' || landing;
    $('[data-testid="bj-surrender"]').hidden = view.phase === 'insurance' || view.rules?.surrender === false;
    const lv = tableLevel(view.rules);
    if (root.dataset.level !== lv) {   // the rules are on the felt before the bet: the arc, a line over the buttons, the small print
      root.dataset.level = lv;
      $('.cbj-p3 textPath').textContent = lv === 'main' ? 'DEALER MUST DRAW TO 16 AND STAND ON ALL 17s' : `DEALER HITS SOFT 17. HOUSE EDGE ${LADDER[lv].edge}%`;
      $('.cbj-club').textContent = feltLine(view.rules); $('.cbj-club').hidden = lv === 'main';
      $('.cbj-rules p').textContent = rulesText(view.rules);
    }
    const rsv = $('.cbj-rsv');
    rsv.hidden = !(view.solo && me && lv !== 'main' && view.phase === 'betting' && !el.querySelector('.cbj-dcards > *, .cbj-hands .cbj-card'));
    if (!rsv.hidden) rsv.lastElementChild.textContent = me.name;
    if (lv !== 'main') { const say = view.phase === 'betting' && !resultEl.textContent && !me?.bet; $('.cbj-club').hidden = !say; if (say) msg.hidden = true; }   // the rule has the message's line until the bet is in
    // side bet results come up with the deal
    const sr = me && me.side_res;
    const sideBits = [];
    if (!landing) sidesUp = hk;
    if (sr && sidesUp === hk) for (const [k, nm] of [['pp', 'Perfect Pairs'], ['t3', '21+3']]) {
      const x = sr[k];
      if (!x || !Number(x.amount)) continue;
      sideBits.push(x.key ? `${nm}: ${SIDE_KEY[x.key] || x.key}, pays ${fmt(x.payout - x.amount)}` : `<span class="cbj-bad">${nm}: no</span>`);
    }
    setHTML(sres, sideBits.join(' &middot; '));
    const sh = view.shoe;
    shoeBox.hidden = !sh || !sh.total;
    // (not while a double lies face down: the shoe has already lost the dealer's draw)
    if (sh && sh.total && ![...cards.values()].some(n => n.dbl && n.down)) drawShoe(sh, first);
    el.querySelectorAll('[data-side]').forEach(x => { x.disabled = busy || !view.can.bet; });
    rollNums(felt, nums);
    if (isOver(me)) aimChips();
    dealer(me, hk, first, landing, dc);
    dealBtn.textContent = view.solo ? 'Deal' : 'Place bet';
    dealBtn.disabled = busy || landing || !view.can.bet;   // no new hand over one still being dealt
    fitLimits();
    bet.disable(busy || landing || !view.can.bet);
  }

  // ---------- my shoe ----------
  // Kept in sessionStorage, one per table with its shoe number inside, so a reload carries on.
  function shoeTally() {
    const table = view.table_id;
    const t = tally && tally.table === table ? tally : stored(`cz-bj-shoe-${table}`);
    return (tally = shoeFor(t, table, Number(view.shoe?.shoe_no) || 0));
  }
  // My hand's result is on the felt: count it (once, whatever reloads). Says if it was a big one for me.
  function settled(me, net, hk) {
    const was = shoeTally(), bets = stored('cz-bj-bets') || [];
    const big = isBig(net, bets.length ? bets : [me.bet]);
    tally = countHand(was, view.hand_no, net);
    if (tally === was) return big;
    store(`cz-bj-shoe-${tally.table}`, tally);
    store('cz-bj-bets', [...bets, me.bet].slice(-99));
    if (tally.run !== was.run) {
      if (RUN_CALLS[tally.run]) runCall = { hk, n: tally.run };
      document.dispatchEvent(new CustomEvent('casino:bjrun', { detail: { run: tally.run, tableId: tally.table } }));
    }
    return big;
  }
  // Solo: the shoe instead of a table number nobody needs. Shared: the table, and mine if there's room.
  function drawTop() {
    const t = shoeTally(), n = view.seats.length;
    const where = `<span class="${view.solo ? 'cbj-sr' : ''}">${view.solo ? 'Solo table' : '<span class="cbj-tw">Table </span>'}#<span data-testid="bj-table-id">${view.table_id}</span>`
      + ` &middot; <span data-testid="bj-seat-count">${n}</span> <span class="cbj-tw">seated</span><span class="cbj-tn" aria-hidden="true">${n === 1 ? 'seat' : 'seats'}</span></span>`;
    const sum = t.n ? `<b class="${t.net > 0 ? 'cbj-up' : ''}">${netText(t.net)}</b> &middot; <span title="Won ${t.won}, lost ${t.lost}, pushed ${t.push}">${t.won}-${t.lost}-${t.push}</span>` : '';
    tinfo.classList.toggle('cbj-solo', !!view.solo);
    setHTML(tinfo, where + (view.solo ? `<span class="cbj-tally" data-testid="bj-tally">This shoe${sum ? ` ${sum}` : ': no hands yet'}</span>`
      + (t.run >= 3 ? `<span class="cbj-run" data-testid="bj-run">Won ${t.run} in a row</span>` : '')
      : sum && `<span class="cbj-tally" data-testid="bj-tally">${sum}</span>`));
  }

  // ---------- the dealer ----------
  // Who deals follows the server clock (same dealer on every phone at the table);
  // the shift changes only between hands. Lines are one per event per hand,
  // picked from the table + hand so everybody hears the same thing.
  function dealer(me, hk, first, landing, dc) {
    // somebody from the $10 Million Club (or up) at the table: the dealer knows who they are, and says so to everybody
    const vip = view.seats.map(s => s.name).filter(n => ['tenm', 'club100'].includes(tierOf(n))).sort((a, b) => a.localeCompare(b))[0];
    const want = dealerAt(view.table_id, Date.now() - clockOffset, casino.room());
    const d = () => stage.id;
    if (d() < 0) {
      stage.set(want);
      if (first) talk(`hello:${view.table_id}`, line(want, 'hello', view.table_id));
    } else if (want !== d() && view.phase === 'betting' && !landing && !revealing) {
      const from = d();
      stage.set(want, { handoff: true });
      talk(`shift:${hk}:${want}`, handoffText(from, want));
    }
    const seed = `${view.table_id}:${view.hand_no}`;
    if (vip && vip !== greeted) { greeted = vip; talk(`vip:${view.table_id}:${vip}`, clubLine('hello', `${view.table_id}:${vip}`, firstName(vip))); }
    if (!vip) greeted = null;
    if (first) return;   // a reload mid-hand: no stale lines
    if (view.phase === 'insurance' && !landing) talk(`ins:${hk}`, line(d(), 'insurance', seed));
    if (!view.solo && me && view.can.hit && me.turn && !landing) talk(`turn:${hk}:${me.active}`, vip === me.name ? clubLine('turn', seed + me.active, firstName(me.name)) : line(d(), 'turn', seed + me.active, { you: firstName(me.name) }));
    const shown = dc.length >= 2 && !dc.includes(null) && !landing && view.seats.some(x => x.hands.length);
    if (shown && (view.phase === 'done' || view.phase === 'betting')) {
      const t = view.dealer.total;
      const dbj = dc.length === 2 && t === 21;
      const mine = me && me.hands.some(h => h.result === 'blackjack');
      if (runCall && runCall.hk === hk) talk(`res:${hk}`, line(d(), 'run', seed, RUN_CALLS[runCall.n]));
      else if (dbj) talk(`res:${hk}`, line(d(), 'dealer_bj', seed), 'smug');
      else if (t > 21) talk(`res:${hk}`, line(d(), 'bust', seed, { N: OVER[t] || t }), 'oops');
      else if (mine) talk(`res:${hk}`, vip === me.name ? clubLine('player_bj', seed, firstName(me.name)) : line(d(), 'player_bj', seed));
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
    // a move's clock starts once the cards are down: until then it shows its full time
    const cap = view.phase === 'playing' ? view.turn_secs || 20 : view.phase === 'insurance' ? view.insurance_secs || 10 : Infinity;
    const left = Math.min(cap, Math.max(0, Math.ceil((local(view.phase_ends_at) - Date.now()) / 1000)));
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
  // Settled and still on the felt. A solo table is open for bets the moment a hand
  // ends, so its chips stay up (paid or collected) until the next bet.
  const isOver = s => view.phase === 'done' || (view.solo && view.phase === 'betting' && !!s && !s.locked && s.hands.length > 0);
  function spot(s, hk, extra = '') {
    const tid = view.table_id;
    let stacks = [], side = null, ins = 0, total = 0, handKey = hk;
    if (view.phase === 'betting' && !isOver(s)) {
      if (s.locked) { stacks = [s.bet]; side = s.side; total = s.bet; handKey = `${tid}:${view.hand_no + 1}`; }
    } else if (s.hands.length) {
      stacks = s.hands.map(h => h.bet); side = s.side; ins = Number(s.insurance || 0);
      total = stacks.reduce((a, b) => a + b, 0);
    }
    const settled = isOver(s) && !landing && s.net !== null && s.net !== undefined;
    const lost = settled && s.net < 0, won = settled && s.net > 0;
    let inner = stacks.map((b, i) => {
      const a = lost ? animAt(`${handKey}:take${s.seat}:${i}`, 'cbj-take', 700, settleAt(s), 'lv-gone', i ? null : SFX.chip)
        : anim(fx, `${handKey}:b${s.seat}:${i}:${b}`, 'lv-drop', 450);
      return chips(b, { cls: a.cls, style: a.style, testid: i ? '' : 'bj-seat-chips' });
    }).join('');
    if (won) {
      const a = animAt(`${hk}:pay${s.seat}`, 'cbj-pay', 750, settleAt(s), '', s.me ? SFX.pay : SFX.chip);
      inner += chips(s.net, { cls: a.cls, style: a.style });
    }
    const xs = [];
    const pp = Number((side && side.pp) || 0), t3 = Number((side && side.t3) || 0);
    if (pp) xs.push(`<span>PP ${fmt(pp)}</span>`);
    if (t3) xs.push(`<span>21+3 ${fmt(t3)}</span>`);
    if (ins > 0) xs.push(`<span>Ins ${fmt(ins)}</span>`);
    if (stacks.length > 1 && (s.me || stacks.length < 3)) xs.push(`<span>${stacks.length} hands</span>`);
    let amt = total ? fmt(total) : '';
    if (settled) amt = s.net > 0 ? `<span class="cbj-up">+${fmt(s.net)}</span>` : s.net < 0 ? `<span class="cbj-down">-${fmt(-s.net)}</span>` : 'Push';
    return `<div class="cbj-spot"><div class="cbj-circle${total ? ' cbj-hot' : ''}${stacks.length > 2 ? ' cbj-piles' : ''}" data-circle="${s.seat}">${inner}</div>`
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
    if (ph === 'done' && landing) return { cls: '', html: esc(actText(s.last_act)) || 'Done' };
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

  // A natural, or a run of 5 and up, gets a few notes. A loss gets nothing extra.
  function cheer(me, net) {
    if (net <= 0) return;
    const natural = me.hands.some(h => h.result === 'blackjack' || h.result === 'even_money');
    if (natural) SFX.natural();
    if (tally.run >= 5) SFX.lift(natural ? 0.7 : 0);
  }
  function quip(me, net, big) {
    const rs = me.hands.map(h => h.result);
    const dc = view.dealer.cards;
    const dealerBj = dc.length === 2 && view.dealer.total === 21;
    // Always say something about THIS hand, so last hand's line never lingers
    // over a different result ("Dealer went over" under a dealer 17).
    const pool = rs.includes('blackjack') ? QUIPS.blackjack
      : big ? QUIPS.big
      : dealerBj && rs.includes('push') ? QUIPS.bothBj
      : dealerBj && net <= 0 ? QUIPS.dealerBj
      : net > 0 && view.dealer.total > 21 && rs.includes('win') ? QUIPS.dealerBust
      : rs.every(r => r === 'bust') ? QUIPS.bust
      : net > 0 ? QUIPS.win : net < 0 ? QUIPS.lose : QUIPS.push;
    // out of lines for this shoe: just the facts, not a joke you've heard
    casino.say(freshLine(pool, tally.used) || (rs.length === 1 ? `You had ${me.hands[0].total}, the dealer had ${view.dealer.total}.`
      : `${rs.length} hands against a dealer ${view.dealer.total}.`));
    store(`cz-bj-shoe-${tally.table}`, tally);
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
    if (r.data) { poke(); view = null; applied = r.my; tidy(); relink(); tellFloor(); render(); } else render();
  });
  actBtns.forEach(b => b.addEventListener('click', () => {
    unlock();
    // the hand signal goes on the felt the moment you make it (the server still decides what happens)
    const me = mySeat();
    if (me && view && view.can[b.dataset.act] && !busy) gesture(b.dataset.act, handsEl.querySelector(`[data-box="m:${me.active ?? 0}"]`));
    const on = me && me.hands[me.active ?? 0];
    const stake = !on ? 0 : { double: on.bet, split: on.bet, insurance: Math.floor(on.bet / 2) }[b.dataset.act] || 0;
    act('casino_bj_act', { p_action: b.dataset.act }, stake);
  }));
  dealBtn.addEventListener('click', () => {
    const v = bet.value;
    if (!(v >= 1)) { casino.toast('Pick a bet first'); return; }
    const pp = sideVal('pp'), t3 = sideVal('t3');
    if (pp > v || t3 > v) { casino.toast('A side bet can be up to your main bet.'); return; }
    bet.placed(v);
    unlock();
    SFX.chip(0);
    if (pp || t3) act('casino_bj_bet2', { p_bet: v, p_pp: pp, p_t3: t3 }, v + pp + t3);
    else act('casino_bj_bet', { p_bet: v }, v);
  });

  render();
  refresh();
}
