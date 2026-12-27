// js/casino/racing.js: Picky Downs, the horse racing table.
//
// Everyone seated at a table bets on the SAME race. The server (casino_race_*)
// deals the card with every price (state.odds), draws the finishing order at
// post time and pays every ticket when the race ends. This module polls
// casino_race_state, renders the card and the bet slip (win, place, show,
// exacta, trifecta, boxes, quinella), and shows the minute-long race from
// the stored (order, seed), so every player and every reload sees the same race.
//
// The picture: downs3d.js (WebGL2, with a TV director), or downs2d.js, the flat one, on a phone that can't and
// while the 3D one is being built. Both take the same scenes. The sound is raceSound.js.
import { freshShell } from './fresh.js';
import {
  oddsText, racePlan, raceTime, wallTime, slowFinish, pos, standings, raceCalls, mulberry32, ordinal, TRACK_M, lengthsText,
  BET_TYPES, betType, validPick, normPicks, combos, payoutRange, priceFor, ret, betLabel, paidOf, overMax, ticketNow, favoriteOf,
} from './racingLogic.js';
import { fmt } from './ui.js';
import { tableLink, chips, anim as liveAnim, injectLiveCss, face, rollNums, delta } from './live.js';
import { quip } from './standing.js';
import { soundEnabled, setSoundEnabled, unlock, fanfare } from '../slotsound.js';
import { Broadcast, looksOf, silksSvg, dress, clockOf, raceTimeText, zPost, smooth, TOWEL, TOWEL_INK } from './downs2d.js';
import { Downs, CAMS, CAM_NAMES } from './downs3d.js';
import { raceSound } from './raceSound.js';
import { racePaths } from './downsTrack.js';

const POLL_MS = 1200;
const HOLD_MS = 12000;      // the winner's ride out, the circle and the board; betting, or a tap on a horse, cuts it short

const CSS = `
.chr-wrap{color:var(--cz-ivory,#efe8d6);max-width:680px;margin:0 auto;padding:.25rem .1rem 1.5rem;box-sizing:border-box}
.chr-wrap *{box-sizing:border-box}
.chr-wrap [hidden]{display:none!important}
.chr-credit{margin:.9rem 0 .3rem;font-size:.68rem;opacity:.6;text-align:center}.chr-credit a{color:inherit;text-decoration:underline}
.chr-h{font:600 1.35rem/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);margin:0}
.chr-sub{font-size:.8rem;color:var(--cz-muted,#a29d8e);margin-top:.15rem}
.chr-sub b{color:var(--cz-ivory,#efe8d6)}
.chr-top{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.5rem}
.chr-btn{min-height:48px;padding:0 1.1rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;
  color:var(--cz-ivory,#efe8d6);font:600 1rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.chr-btn.chr-gold{background:var(--cz-brass,#c9a24a);border-color:var(--cz-brass,#c9a24a);color:#17130a}
.chr-btn.chr-gold:active{background:var(--cz-brass-lo,#a8863a)}
.chr-btn:disabled{opacity:.4;cursor:not-allowed}
.chr-btn.chr-small{min-height:44px;padding:0 .8rem;font-size:.8rem;font-weight:500;border-color:var(--cz-line,rgba(233,222,193,.14));color:var(--cz-muted,#a29d8e)}
.chr-lobby{text-align:center;padding:1rem;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815)}
.chr-lobby p{color:var(--cz-ivory,#efe8d6);font-size:.95rem;margin:.6rem 0 1rem;line-height:1.4}
.chr-lobby-btns{display:flex;flex-direction:column;gap:.5rem;max-width:320px;margin:0 auto}
.chr-status{text-align:center;font:500 1rem 'Oswald',sans-serif;letter-spacing:.04em;padding:.45rem;border-radius:var(--cz-r-sm,6px);
  margin-bottom:.4rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));font-variant-numeric:tabular-nums}
.chr-status.chr-live{background:var(--cz-red,#8e2626);border-color:var(--cz-red,#8e2626)}
.chr-screen{position:relative;border-radius:var(--cz-r,10px);padding:2px;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.chr-canvas{width:100%;display:block;border-radius:8px;background:#101626}
.chr-gl{display:none}
.is-3d .chr-gl{display:block;position:absolute;left:2px;top:2px;width:calc(100% - 4px);border-radius:8px;background:#101626}
.is-3d .chr-canvas{position:relative;background:none}
.is-live .chr-board,.is-live .chr-betbox{display:none}
.chr-cams{display:none;grid-template-columns:repeat(4,1fr);gap:.3rem;margin:.35rem 0 0}
.is-3d.is-race .chr-cams{display:grid}
.chr-camb{min-height:44px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);
  font:500 .78rem/1.05 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;cursor:pointer;padding:.2rem;-webkit-tap-highlight-color:transparent}
.chr-camb[aria-pressed="true"]{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e);background:var(--cz-panel-2,#1a201c)}
.chr-ride{margin:.35rem 0;background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px);padding:.35rem .55rem;font-size:.82rem}
.chr-ride-h{display:flex;justify-content:space-between;align-items:baseline;gap:.5rem;font:500 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.chr-ride-h b{font:600 1.05rem 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-muted,#a29d8e);font-variant-numeric:tabular-nums;text-transform:none}
.chr-ride-h b.up{color:var(--cz-win,#7cc48a)}
.chr-ride-t{display:flex;align-items:center;gap:.5rem;min-height:1.7rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.chr-ride-t span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-ride-t em{font-style:normal;color:var(--cz-muted,#a29d8e);white-space:nowrap}
.chr-ride-t.on em{color:var(--cz-win,#7cc48a);font-weight:500}
.chr-snd{position:absolute;right:4px;bottom:4px;width:44px;height:44px;border:0;border-radius:var(--cz-r-sm,6px);background:rgba(6,8,12,.45);color:var(--cz-brass-hi,#dfbd6e);
  display:flex;align-items:center;justify-content:center;cursor:pointer;-webkit-tap-highlight-color:transparent}
.chr-snd[aria-pressed="false"]{color:var(--cz-muted,#a29d8e)}
.chr-silk{flex:none;filter:drop-shadow(0 1px 1px rgba(0,0,0,.6))}
.chr-status.chr-live::before{content:'';display:inline-block;width:.5em;height:.5em;border-radius:50%;background:#fff;margin-right:.45em;vertical-align:.08em}
.chr-prices{margin:.4rem 0 .2rem;background:#050507;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.3rem .45rem;font-size:.78rem}
.chr-pr-h,.chr-pr-r{display:grid;grid-template-columns:1fr 3.6rem 3.6rem 3.6rem;gap:.2rem;align-items:center}
.chr-pr-h{font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));padding-bottom:.15rem}
.chr-pr-h span+span,.chr-pr-r b{text-align:right}
.chr-pr-r span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-pr-r b,.chr-pr-x b{font-family:ui-monospace,Menlo,Consolas,monospace;color:#ffb02e;font-weight:600}
.chr-pr-x{margin-top:.2rem;color:var(--cz-ivory,#efe8d6);font-size:.72rem;line-height:1.45}
.chr-stamp{animation:chr-lamp .5s steps(2,jump-none) 4}
@keyframes chr-lamp{50%{background:#14532d;color:#fff}}
.chr-comm{position:relative;padding-left:3.6rem!important}
.chr-comm::before{content:'CALL';position:absolute;left:.45rem;top:.35rem;font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;color:var(--cz-brass-hi,#dfbd6e);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:4px;padding:.05rem .3rem}
.chr-comm div:last-child{animation:chr-type .45s ease-out}
@keyframes chr-type{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
/* room for the longest call, so the box never changes size in a race (measured: e2e/race-call.mjs) */
.chr-wrap.is-race .chr-comm{box-sizing:border-box;height:6.1rem}
@media (max-width:539px){.chr-wrap.is-race .chr-comm{height:7.5rem}}
@media (max-width:480px){.chr-wrap.is-race .chr-comm{height:2.9rem}}
@media (max-width:379px){.chr-wrap.is-race .chr-comm{height:3.9rem}}
@media (prefers-reduced-motion:reduce){.chr-comm div:last-child{animation:none}}
.chr-lead{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.25rem;margin:.35rem 0;min-height:4.1rem}
@media (min-width:560px){.chr-lead{grid-template-columns:repeat(6,minmax(0,1fr));min-height:2.1rem}}
.chr-wrap .chr-lead.is-order{display:block;position:relative;height:calc(6 * 2.05rem);min-height:0;margin:.35rem 0}
.chr-wrap .is-order .chr-lp{position:absolute;left:0;right:0;top:0;height:1.9rem;font-size:.84rem;gap:.5rem;padding:0 .55rem;transform:translateY(calc(var(--r) * 2.05rem));transition:transform .38s cubic-bezier(.3,.8,.3,1)}
.chr-wrap .is-order .chr-lp em{width:1.9rem;font-size:.85rem}
.chr-wrap .is-order .chr-sw{width:22px;height:22px;font-size:.82rem;line-height:20px}
.chr-wrap .is-order .n{flex:1}
.chr-lp .g{flex:none;color:var(--cz-muted,#a29d8e);font-variant-numeric:tabular-nums}
/* the odds he went off at stay up all race, the favorite's in brass; then how far back he is */
.chr-lp .o{flex:none;color:var(--cz-ivory,#efe8d6);font-weight:600;font-variant-numeric:tabular-nums}.chr-lp .o.is-fav{color:var(--cz-brass-hi,#dfbd6e)}.chr-lp .o i{font:600 .58rem 'Oswald',sans-serif;letter-spacing:.04em;margin-right:.25rem;opacity:.85}
.chr-wrap .is-order .g{width:4.3rem;text-align:right;white-space:nowrap}
.chr-lp.is-first .g{color:var(--cz-brass-hi,#dfbd6e)}
@media (prefers-reduced-motion:reduce){.chr-wrap .is-order .chr-lp{transition:none}}
.chr-lp{display:flex;align-items:center;gap:.3rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.15rem .3rem;font-size:.72rem;min-width:0;height:1.9rem}
.chr-lp em{font:600 .75rem 'Oswald',sans-serif;font-style:normal;color:var(--cz-muted,#a29d8e);flex:none;font-variant-numeric:tabular-nums}
.chr-lp span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-lp.chr-me{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.chr-lp.chr-me em{color:var(--cz-brass-hi,#dfbd6e)}
.chr-sw{width:16px;height:16px;border-radius:3px;border:1px solid #000;flex:none;font:600 .7rem/14px 'Oswald',sans-serif;text-align:center}
.chr-comm{background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.35rem .5rem;font-size:.82rem;min-height:3.1rem}
.chr-comm div{color:var(--cz-muted,#a29d8e)}.chr-comm div:last-child{color:var(--cz-ivory,#efe8d6);font-weight:500;font-size:.92rem}
.chr-result{margin:.6rem 0;border-radius:var(--cz-r,10px);padding:.75rem 1rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.chr-result-h{display:flex;justify-content:space-between;align-items:center;font:500 .8rem 'Oswald',sans-serif;letter-spacing:.08em;color:var(--cz-muted,#a29d8e)}
.chr-stamp{color:var(--cz-brass-hi,#dfbd6e);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));padding:.1rem .35rem;border-radius:4px}
.chr-podium{margin:.45rem 0;display:grid;gap:.25rem}
.chr-pod{display:flex;align-items:center;gap:.45rem;font-size:.9rem}
.chr-pod em{font-style:normal;font:600 .85rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);width:2.1rem}
.chr-mine{font:600 1.15rem/1.25 'Oswald',sans-serif;text-align:center;margin-top:.35rem;font-variant-numeric:tabular-nums}
.chr-tix{font-size:.8rem;text-align:center;margin-top:.2rem;line-height:1.5}
.chr-win{color:var(--cz-win,#7cc48a)}.chr-lose{color:var(--cz-loss,#e07b6e)}
.chr-payouts{font-size:.78rem;color:var(--cz-muted,#a29d8e);text-align:center;margin-top:.25rem}
.chr-board{margin-top:.6rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);padding:.75rem}
.chr-board-h{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:.4rem;gap:.5rem}
.chr-types{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.3rem;margin-bottom:.5rem}
.chr-type{min-height:44px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);font:500 .78rem/1.05 'Oswald',sans-serif;
  letter-spacing:.06em;text-transform:uppercase;cursor:pointer;padding:.2rem}
.chr-type[aria-pressed="true"]{border-color:var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-brass-hi,#dfbd6e);background:var(--cz-panel-2,#1a201c)}
.chr-type:disabled{opacity:.4}
.chr-row{display:flex;align-items:center;gap:.5rem;width:100%;min-height:54px;padding:.3rem .45rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));
  background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit;-webkit-tap-highlight-color:transparent;position:relative}
.chr-row+.chr-row{margin-top:.3rem}
.chr-row.chr-sel{border-color:var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c)}
.chr-row.chr-mybet{box-shadow:inset 2px 0 0 var(--cz-brass,#c9a24a)}
.chr-row.chr-won{border-color:var(--cz-win,#7cc48a)}
.chr-row:disabled{cursor:default}
.chr-num{width:34px;height:34px;border-radius:4px;display:flex;align-items:center;justify-content:center;font:600 1rem 'Oswald',sans-serif;flex:none;border:2px solid #000}
.chr-mid{flex:1;min-width:0}
.chr-name{display:block;font-weight:500;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers{display:block;font-size:.72rem;color:var(--cz-muted,#a29d8e);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-backers b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.chr-badge{flex:none;font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:4px;padding:.1rem .35rem}
.chr-odds{text-align:right;flex:none;font-variant-numeric:tabular-nums}
.chr-odds b{display:block;font:600 1.1rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e)}
.chr-odds span{font-size:.7rem;color:var(--cz-muted,#a29d8e);white-space:nowrap}
.chr-betbox{margin-top:.6rem;display:grid;gap:.55rem}
.chr-quote{font-size:.85rem;line-height:1.35;background:var(--cz-panel-2,#1a201c);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.45rem .55rem;min-height:2.6rem}
.chr-quote b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.chr-acts{display:grid;grid-template-columns:1fr 1.4fr;gap:.5rem}
.chr-go{width:100%;min-height:52px;font-size:1.05rem}
.chr-slip{display:grid;gap:.3rem}
.chr-slip:empty{display:none}
.chr-tick{display:flex;align-items:center;gap:.4rem;background:var(--cz-panel-2,#1a201c);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r-sm,6px);padding:.2rem .2rem .2rem .55rem;font-size:.82rem;min-height:44px}
.chr-tick span{flex:1;min-width:0}
.chr-tick small{color:var(--cz-muted,#a29d8e)}
.chr-x{min-width:44px;min-height:40px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-muted,#a29d8e);font-size:1.1rem;cursor:pointer}
.chr-note{font-size:.75rem;color:var(--cz-muted,#a29d8e);text-align:center}
.chr-rail{margin-top:.6rem;font-size:.8rem;color:var(--cz-ivory,#efe8d6);line-height:1.5}
@media (max-width:480px){
  .chr-top{margin-bottom:.2rem}.chr-top .chr-h{font-size:1rem}.chr-sub{font-size:.66rem}.chr-btn.chr-small{min-height:34px;font-size:.66rem;padding:0 .6rem}
  .chr-status{font-size:.78rem;padding:.2rem;margin-bottom:.2rem}
  .chr-lead{grid-template-columns:repeat(6,minmax(0,1fr));min-height:1.5rem;margin:.2rem 0;gap:.15rem}
  .chr-lp{height:1.5rem;font-size:.58rem;padding:0 .15rem;gap:.15rem}.chr-lp em{font-size:.6rem}.chr-sw{width:12px;height:12px;font-size:.5rem;line-height:10px}
  .chr-wrap:not(.is-race) .chr-lead{display:none}   /* the card says it all until they load; the result says it after */
  .chr-comm{min-height:0;font-size:.7rem;padding:.2rem .4rem;padding-left:2.7rem!important}.chr-comm::before{top:.22rem;font-size:.5rem}
  .chr-prices{font-size:.68rem;padding:.2rem .35rem}.chr-pr-h,.chr-pr-r{grid-template-columns:1fr 3rem 3rem 3rem}.chr-pr-x{font-size:.62rem}.chr-comm div{display:none}.chr-comm div:last-child{display:block;font-size:.74rem}
  .chr-result{margin:.3rem 0;padding:.4rem .5rem}.chr-mine{font-size:1rem}
  .chr-board{margin-top:.3rem;padding:.35rem}
  .chr-types{gap:.25rem;margin-bottom:.3rem}.chr-type{min-height:32px;font-size:.62rem;letter-spacing:.03em;padding:0 .2rem}   /* two rows: every bet type in sight, no hidden sideways scroll */
  .chr-board-h{margin-bottom:.2rem}
  .chr-row{min-height:40px;padding:.15rem .35rem}.chr-row+.chr-row{margin-top:.2rem}.chr-num{width:28px;height:28px;font-size:.85rem}
  .chr-name{font-size:.82rem}.chr-backers{font-size:.62rem}.chr-odds b{font-size:.95rem}
  .chr-betbox{position:sticky;bottom:0;z-index:5;margin-top:.3rem;gap:.25rem;padding:.35rem .3rem calc(.35rem + env(safe-area-inset-bottom,0px));
    background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-bottom:0;border-radius:var(--cz-r,10px) var(--cz-r,10px) 0 0}
  .chr-quote{font-size:.68rem;min-height:0;padding:.2rem .4rem;line-height:1.3}.chr-quote:empty{display:none}
  .chr-acts{gap:.3rem}.chr-acts .chr-btn{min-height:40px;font-size:.8rem}.chr-go{min-height:40px}
  .chr-slip{max-height:5.5rem;overflow-y:auto}.chr-tick{min-height:34px;font-size:.7rem}.chr-x{min-height:30px;min-width:34px}
  .chr-note{font-size:.62rem}.chr-note:empty{display:none}
  /* until you pick a horse the bet panel is one line, so the whole card can be read and tapped above it */
  .chr-betbox.is-idle .chr-bet,.chr-betbox.is-idle [data-act="add"],.chr-betbox.is-bare .chr-acts,.chr-betbox.is-bare .chr-note{display:none}
  .chr-betbox.is-idle .chr-acts{grid-template-columns:1fr}.chr-betbox.is-bare{padding-top:.3rem}
  /* the race on one screen: picture, cameras, call, your bets, all six horses */
  .chr-wrap .chr-lead.is-order{height:calc(6 * 1.72rem)}.chr-wrap .is-order .chr-lp{height:1.6rem;font-size:.78rem;gap:.35rem;padding:0 .45rem;transform:translateY(calc(var(--r) * 1.72rem))}
  .chr-wrap .is-order .chr-sw{width:19px;height:19px;font-size:.74rem;line-height:17px}
  .chr-wrap .is-order .chr-lp em{width:1.6rem}.chr-wrap .is-order .g{width:4rem;font-size:.72rem}
  .is-order .y{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}   /* no room beside the odds: the brass row says it, and a screen reader still does */
  .chr-ride{margin:.25rem 0;padding:.25rem .5rem}.chr-ride-t{min-height:1.45rem}.chr-camb{min-height:40px}
  .chr-wrap{padding-bottom:.3rem}.chr-credit{margin:.7rem 0 .2rem}
}
@media (min-width:380px) and (max-width:424px){.chr-wrap.is-race .chr-comm{padding-left:2.5rem!important}.chr-wrap.is-race .chr-comm div:last-child{font-size:.7rem;line-height:1.32}}
.chr-rail b{color:var(--cz-brass-hi,#dfbd6e);font:500 .75rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.chr-seats{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:.35rem;margin-top:.3rem}
.chr-seat{position:relative;display:flex;align-items:center;gap:.4rem;padding:.3rem .45rem;border-radius:var(--cz-r-sm,6px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));min-width:0}
.chr-av{flex:none;width:28px;height:28px;font:600 .62rem 'Oswald',sans-serif;border:2px solid rgba(255,255,255,.5)}
.chr-seat .lv-say{top:-4px}
.chr-seat.is-ready{border-color:var(--cz-win,#7cc48a)}
.chr-seat .lv-chips{width:20px}.chr-seat .lv-chips i{width:20px;height:9px}
.chr-sw2{flex:1;min-width:0;line-height:1.2}
.chr-sw2 b{display:block;color:var(--cz-ivory,#efe8d6);font:500 .74rem 'Roboto',sans-serif;letter-spacing:0;text-transform:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chr-stk{color:var(--cz-brass-hi,#dfbd6e);font:500 .7rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.chr-sst{font:500 .64rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chr-sst.ok,.chr-sst.up{color:var(--cz-win,#7cc48a)}.chr-sst.down{color:var(--cz-loss,#e07b6e)}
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
const SPK_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const SPK_ON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k] ?? '');
const pick = quip;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sw = h => `<span class="chr-sw" style="background:${TOWEL[h.n - 1]};color:${TOWEL_INK[h.n - 1]}">${h.n}</span>`;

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
  const onSeated = e => { if (!dead && e.detail && e.detail.game === 'race') { leaving = false; refresh(); } };
  document.addEventListener('casino:seated', onSeated);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEED = reduced ? 3 : 1;

  const together = !casino.closed?.('floor');   // shared tables can be closed for now (casino_games_cfg)
  el.innerHTML = `
  <div class="chr-wrap">
    <section class="chr-lobby" hidden>
      <h2 class="chr-h">Picky Downs</h2>
      <p>Six nags, six furlongs, one very loud grandstand. Win, place, show, exactas, trifectas, boxes. Watch it on TV, from the blimp, or from the saddle. ${together ? 'Race solo or lose money alongside the other losers.' : 'Racing together is closed for now. Solo races are open.'}</p>
      <div class="chr-lobby-btns">
        <button class="chr-btn chr-gold" data-testid="race-join" data-act="join"${together ? '' : ' hidden'}>Join a race</button>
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
      <div class="chr-screen"><canvas class="chr-gl" aria-hidden="true"></canvas><canvas class="chr-canvas" aria-label="Race track, live"></canvas>
        <button type="button" class="chr-snd" data-act="sound" data-testid="race-sound" aria-label="Race sound" aria-pressed="false"></button></div>
      <div class="chr-cams" role="group" aria-label="Camera">${CAMS.map(c => `<button type="button" class="chr-camb" data-cam="${c}" data-testid="race-cam-${c}" aria-pressed="false">${CAM_NAMES[c]}</button>`).join('')}</div>
      <div class="chr-comm" aria-live="polite"></div>
      <div class="chr-ride" data-testid="race-ride" hidden></div>
      <div class="chr-lead" data-testid="race-leaderboard" aria-label="Running order"></div>
      <div class="chr-result" hidden>
        <div class="chr-result-h"><span class="chr-result-title">OFFICIAL</span><span class="chr-stamp">RACE <span class="chr-result-no"></span></span></div>
        <div class="chr-podium"></div>
        <div class="chr-prices" data-testid="race-prices"></div>
        <div class="chr-mine" data-testid="race-result"></div>
        <div class="chr-tix" data-testid="race-tickets"></div>
        <div class="chr-payouts"></div>
        <button type="button" class="chr-btn chr-small chr-replay" data-act="replay" data-testid="race-replay" hidden>Watch the finish again</button>
      </div>
      <div class="chr-board">
        <div class="chr-types" role="group" aria-label="Bet type">
          ${BET_TYPES.map(t => `<button type="button" class="chr-type" data-type="${t.key}" data-testid="race-type-${t.key}" aria-pressed="false">${t.label}</button>`).join('')}
        </div>
        <div class="chr-board-h"><h3 class="chr-h" style="font-size:1rem">The card</h3></div>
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
      <p class="chr-credit">Horse model: <a href="https://sketchfab.com/3d-models/horse-running-cd75d662c61e47be9b7eed198bbc4653" target="_blank" rel="noopener">"Horse running"</a> by verena stabel, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, modified.</p>
    </section>
  </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.chr-wrap'), lobby = $('.chr-lobby'), table = $('.chr-table');
  const statusEl = $('.chr-status'), leadEl = $('.chr-lead'), commEl = $('.chr-comm');
  const resultEl = $('.chr-result'), rowsEl = $('.chr-rows'), goBtn = $('.chr-go'), addBtn = $('[data-testid="race-add"]');
  const rideEl = $('.chr-ride');
  const noteEl = $('.chr-note'), quoteEl = $('.chr-quote'), slipEl = $('.chr-slip'), boxEl = $('.chr-betbox');
  const leaveBtn = $('[data-testid="race-leave"]'), railEl = $('.chr-rail');
  const cv = $('.chr-canvas'), sndBtn = $('.chr-snd');
  // sound saved as on: the first tap starts it. An iPhone only counts the end of a tap, never pointerdown.
  for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click']) el.addEventListener(ev, () => { if (soundEnabled()) unlock(); }, { passive: true });
  const paintSnd = () => { const on = soundEnabled(); sndBtn.setAttribute('aria-pressed', String(on)); sndBtn.innerHTML = on ? SPK_ON : SPK_OFF; sndBtn.title = on ? 'Sound on' : 'Sound off'; };
  let bet = casino.betInput($('.chr-bet'), { initial: 100, testid: 'race-bet' });
  let betBy = 'null';
  // at a table that opened up for a guest, the host's limits go for everybody (casino_table_limits)
  function fitLimits() {
    const l = view?.limits || null, by = JSON.stringify(l);
    if (by === betBy) return;
    betBy = by;
    bet = casino.betInput($('.chr-bet'), { initial: bet.value, testid: 'race-bet', limits: l });
  }
  const maxBet = () => (view?.limits ? view.limits.max ?? Infinity : casino.maxBet());
  paintSnd();

  let view = null;          // last applied table view
  let pending = null;       // view that arrived mid-animation
  let anim = null;          // { v, plan, calls, startLocal, mine, horsesMine }
  let finale = null;        // { v, plan, until } final frame kept on the track
  let ran = null, replay = null;   // the last race run on this page, and { a, start, from } while its stretch is shown again
  let tableId = null;       // race numbers restart on every table
  let finished = 0;         // race_no (at tableId) of the last race we showed a result for
  let btype = 'win', picks = [], heroN = 0, heroAt = 0;   // heroN: the horse just tapped, the parade camera goes to it
  let busy = false, offset = 0, boardKey = '', lastErr = '', leadKey = '';
  let pollTimer = 0, raf = 0, dead = false, roundOverDue = false, leaving = false;

  const visible = () => !table.hidden && el.offsetParent !== null;
  const rich = v => !!(v && v.odds && v.race_secs);   // server with bet types + long races
  const raceSecs = v => (v && v.race_secs) || 8;
  // The server's racing phase is 64 s: 4.6 s at the gate (loading, the flag, the bell), a 53 s race, slow motion
  // into the wire, the photo, the gallop-out. The finishing order is the server's either way; this only paces the show.
  const INTRO = 4.6, RUN_SECS = 53, PHOTO_HOLD = 2.4;
  const planSecs = v => (rich(v) ? RUN_SECS : 7);
  const introOf = v => (rich(v) ? INTRO : 0);
  // Only the visible tab writes the shell's balance: a hidden race table must not
  // overwrite a slot spin or a hand that is still being revealed.
  // My tickets are in and the race isn't up and paid yet: the shell's own reads wait (hold.js).
  let ride = null;
  function tidyRide(v) {
    const out = !dead && visible() && !!(v && v.table !== null && myResult(v)) && (!!anim || v.phase === 'betting' || v.settled === false);
    if (out && !ride) ride = casino.hold(0, { soft: true });
    else if (!out && ride) { ride.release(); ride = null; }
  }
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
  let inflight = false, lastPoll = 0;
  async function poll() {
    if (dead) return;
    if (!el.isConnected) { stop(); return; }
    if (document.hidden || inflight || busy) return;
    inflight = true;
    try { await refresh(); } finally { inflight = false; }
  }

  // The timer's look. With the phase's end known, only a shared table taking bets can change before it
  // (and a poke brings that at once): otherwise a check-in every 30 s, and right when the phase ends.
  function tick() {
    const left = view && view.phase_ends_at ? Date.parse(view.phase_ends_at) - offset - Date.now() : 0;
    if (left > 0 && (view.solo || view.phase !== 'betting') && Date.now() - lastPoll < 30000) return;
    lastPoll = Date.now();
    poll();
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
    const b = e.target.closest('[data-act],[data-horse],[data-type],[data-cancel],[data-cam]');
    if (!b || b.disabled) return;
    if (b.dataset.type) {
      btype = b.dataset.type;
      const t = betType(btype);
      picks = picks.slice(0, t.max);
      renderAll(); return;
    }
    if (b.dataset.act === 'replay') { replayStretch(); return; }
    if (b.dataset.horse) { if (finale && view && view.race_no !== finale.v.race_no) finale.until = 0; replay = null; heroN = +b.dataset.horse; heroAt = Date.now(); tapHorse(heroN); renderAll(); return; }
    if (b.dataset.cam) { setCam(b.dataset.cam); return; }
    if (b.dataset.cancel !== undefined) {
      busy = true; renderControls();
      const v = await call('casino_race_cancel', { p_idx: +b.dataset.cancel });
      busy = false;
      if (v) { apply(v); poke(); } else renderControls();
      return;
    }
    const act = b.dataset.act;
    if (act === 'sound') { setSoundEnabled(!soundEnabled()); if (soundEnabled()) unlock(); else { raceSound.crowd(0); raceSound.hush(); } paintSnd(); return; }
    if (act === 'solo' || act === 'join') {
      leaving = false;
      busy = true; lobby.querySelectorAll('button').forEach(x => { x.disabled = true; });
      const r = await call('casino_sit', { p_game: 'race', p_solo: act === 'solo' });
      busy = false; lobby.querySelectorAll('button').forEach(x => { x.disabled = false; });
      if (r) { await refresh(); poke(); }
    } else if (act === 'leave') {
      busy = true; renderControls();
      const r = await call('casino_leave', { p_game: 'race' });
      busy = false;
      if (r) { poke(); anim = null; finale = null; leaving = true; await refresh(); } else renderControls();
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
  const myPayout = v => paidOf(myResult(v));

  function apply(v) { take(v); tidyRide(v); }
  function take(v) {
    if (v.server_now) offset = Date.parse(v.server_now) - Date.now();
    relink(v.table === null ? null : v);
    tellFloor(v.table === null ? null : v);
    if (v.table === null) {
      // stood up while the tab was hidden, or off the room's list: the race I had money on is still mine to read
      const r = leaving ? null : v.last_result, unseen = r && tableId !== null && !(r.table_id === tableId && r.race_no <= finished);
      view = null; anim = null; finale = null; pending = null; tableId = null;
      lobby.hidden = false; table.hidden = true;
      setBal(v.balance);
      if (r) { showResult(r, null); $('.chr-result-title').textContent = 'YOUR LAST RACE'; lobby.append(resultEl); } else resultEl.hidden = true;
      if (unseen) casino.roundOver();
      stopPolling();
      return;
    }
    if (v.table_id !== tableId) {
      // a different table: its race numbers start over, so forget what we showed
      tableId = v.table_id; finished = 0; anim = null; finale = null; ran = null; replay = null; pending = null; picks = [];
      resultEl.hidden = true;
      $('.chr-board').before(resultEl);   // back from the lobby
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
      if (view && view.race_no !== v.race_no) { picks = []; heroN = 0; }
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
    const intro = introOf(v);
    if (rich(v)) { if (plan.hold) { plan.hold = PHOTO_HOLD; plan.total = plan.end + plan.hold; } slowFinish(plan); }   // a longer look at the wire (display only)
    const t0 = plan.T[plan.order[0] - 1], clock = clockOf(plan, v.seed);
    // the caller: the gate first, then the race (raceCalls' times are from the break)
    const name = n => `#${n} ${v.horses[n - 1].name}`;
    const paths = racePaths(plan, v.seed);
    const calls = (intro ? [
      { t: 0.1, text: `Race ${v.race_no} at Picky Downs, six furlongs on the dirt. They're at the gate.`, say: ['load'] },
      { t: 1.0, text: `${name(1)} is the first one in.` },
      { t: 2.3, text: `${name(6)} walks in, the last to load.` },
      { t: intro - 1.1, text: 'The flag is up...', say: ['flag'] },
      { t: intro - 0.45, text: 'They\'re all in line...' },
    ] : []).concat(raceCalls(plan, v.horses, mulberry32((Number(v.seed) ^ 0x5bd1e995) >>> 0), paths.lane).map(c => ({ ...c, t: wallTime(plan, c.t) + intro })));
    if (intro) {
      calls.push({ t: intro + wallTime(plan, t0) + (plan.hold ? plan.hold + 0.4 : 2), text: `The final time, ${raceTimeText(t0 * clock)}.` });
      calls.sort((a, b) => a.t - b.t);
    }
    let startLocal;
    if (v.phase === 'racing' && v.phase_ends_at) startLocal = Date.parse(v.phase_ends_at) - raceSecs(v) * 1000 - offset;
    else startLocal = Date.now() - 1e7;     // already over: jump to the finish
    const mine = myResult(v);
    const horsesMine = new Set((mine && mine.bets ? mine.bets.flatMap(b => b.horses) : mine ? [mine.horse] : []).map(Number));
    anim = { v, plan, calls, startLocal, mine, horsesMine, intro, paths };
    dress(anim); anim.wire = wallTime(plan, t0);
    finale = null; replay = null; leadKey = '';
    resultEl.hidden = true;
    root.dataset.finalOrder = '';
    // show the post-bet number until the finish (an old server already paid)
    setBal(Number(v.balance) - (v.settled === false ? 0 : myPayout(v)));
    const elapsed = (Date.now() - startLocal) / 1000;
    if (elapsed < intro + 3) {
      // the card and the bet slip push the track off a phone's screen. They fold away first, or the page shrinks
      // under a scroll that's still moving; and the second look catches a phone that dropped the first
      root.classList.add('is-live', 'is-race');
      const a = anim;
      toTrack(reduced ? 'auto' : 'smooth');
      setTimeout(() => { if (anim === a && !handled) toTrack('auto'); }, 900);
      let handled = false; for (const e of ['touchmove', 'wheel']) window.addEventListener(e, () => { handled = true; }, { once: true, passive: true });
    }
  }
  // the picture at the top of the screen: under the bar and the tabs that stay there, not behind them
  function toTrack(behavior) {
    let under = 0;
    for (const e of document.querySelectorAll('.cz-hero, .cz-tabs')) if (getComputedStyle(e).position === 'sticky') under += e.offsetHeight;
    const r = $('.chr-screen').getBoundingClientRect();
    if (visible() && (r.top < under || r.bottom > window.innerHeight - 120)) window.scrollBy({ top: r.top - under - 2, behavior });
  }

  // the last quarter mile again: from the air with the winner's name on him, then the wire in slow motion. This phone only.
  function replayStretch() {
    if (!ran || anim) return;
    const { plan } = ran, w = ran.v.order[0] - 1; let lo = 0, hi = plan.T[w]; for (let k = 0; k < 30; k++) { const c = (lo + hi) / 2; if (pos(plan, w, c) * TRACK_M < 930) lo = c; else hi = c; }
    replay = { a: { ...ran, replay: true, talk: { hold: Infinity } }, start: Date.now(), from: wallTime(plan, hi) }; if (finale) finale.until = 0;
    toTrack(reduced ? 'auto' : 'smooth');
  }

  function finishRace() {
    renderRide(null);
    const { v, plan, mine } = anim;
    const final = standings(plan, plan.end);
    root.dataset.finalOrder = final.join(',');
    root.dataset.finalRace = v.race_no;
    finished = v.race_no;
    const a = anim, endT = plan.end, z = a.lat || [0, 1, 2, 3, 4, 5].map(zPost);
    const m0 = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, endT) * TRACK_M);
    const v0 = [0, 1, 2, 3, 4, 5].map(i => (pos(plan, i, endT) - pos(plan, i, endT - 0.1)) / 0.1 * TRACK_M);
    const w0 = plan.order[0], t0 = plan.T[w0 - 1], clock = a.clock || clockOf(plan, v.seed);
    finale = { v, plan, until: Date.now() + HOLD_MS, horsesMine: a.horsesMine,
      F: { start: Date.now(), m0, v0, z: z.slice(), ph: [0, 0, 0, 0, 0, 0], mine: a.horsesMine, time: t0 * clock,
        fracs: (a.fracs || []).map(f => raceTimeText(f.s)).join('  ') || ' ',
        tote: { race: `RACE ${v.race_no}`, right: raceTimeText(t0 * clock), lamp: 'OFFICIAL', cols: v.horses.map(h => ({ n: h.n, bot: oddsText(h.num, h.den), hot: a.horsesMine.has(h.n) })),
          foot: `1ST ${v.order[0]}   2ND ${v.order[1]}   3RD ${v.order[2]}` } } };
    finale.talk = a.talk; ran = a; anim = null;
    raceSound.crowd(0.6);
    showResult(v, plan);
    const latest = pending && pending.table_id === v.table_id && pending.race_no === v.race_no ? pending : v;
    setBal(Number(latest.balance) + (latest.settled === false ? myPayout(v) : 0));
    const w = v.horses[v.order[0] - 1];
    if (mine) {
      casino.say(mine.payout > 0 ? pick(END_WIN) : fill(pick(END_LOSE), { winner: w.name }));
      if (mine.payout > 0 && soundEnabled()) try { fanfare(); } catch {}
      // the shell's broke check reads the server balance: wait until the race is paid
      if (latest.settled === false) roundOverDue = true; else casino.roundOver();
    }
    const p = pending; pending = null;
    if (p) apply(p); else { tidyRide(v); renderAll(); }
  }

  function showResult(r, plan) {
    const horses = r.horses, order = r.order, w = horses[order[0] - 1];
    $('.chr-result-title').textContent = plan && plan.photo ? 'PHOTO FINISH · OFFICIAL' : 'OFFICIAL';
    $('.chr-result-no').textContent = r.race_no;
    $('.chr-podium').innerHTML = order.slice(0, 3).map((n, i) => {
      const h = horses[n - 1];
      return `<div class="chr-pod"><em>${ordinal(i + 1)}</em><span class="chr-num" style="background:${TOWEL[n - 1]};color:${TOWEL_INK[n - 1]};width:26px;height:26px;font-size:.8rem">${n}</span>${silksSvg(looksOf(h, n), 22)}
        <span>${esc(h.name)}</span><span style="margin-left:auto;color:#9ca3af">${oddsText(h.num, h.den)}</span></div>`;
    }).join('');
    // the tote's payout board: what a $2 ticket returns at this card's fixed prices
    const odds = r.odds || (view && view.race_no === r.race_no && view.table_id === r.table_id ? view.odds : null);
    const pr = $('.chr-prices');
    if (odds && odds.win) {
      const d2 = mult => (mult ? `$${(2 * mult / 100).toFixed(2)}` : '');
      const [a, b, c] = order;
      pr.innerHTML = `<div class="chr-pr-h"><span>$2 prices</span><span>Win</span><span>Place</span><span>Show</span></div>`
        + [a, b, c].map((n, i) => `<div class="chr-pr-r"><span>${n} ${esc(horses[n - 1].name)}</span><b>${i === 0 ? d2(odds.win[n]) : ''}</b><b>${i < 2 ? d2(odds.place[n]) : ''}</b><b>${d2(odds.show[n])}</b></div>`).join('')
        + `<div class="chr-pr-x">Exacta ${a}-${b} <b>${d2(odds.exacta[`${a}-${b}`])}</b> · Trifecta ${a}-${b}-${c} <b>${d2(odds.trifecta[`${a}-${b}-${c}`])}</b> · Quinella ${Math.min(a, b)}-${Math.max(a, b)} <b>${d2(odds.quinella[`${Math.min(a, b)}-${Math.max(a, b)}`])}</b></div>`;
      pr.hidden = false;
    } else { pr.innerHTML = ''; pr.hidden = true; }
    const mine = (r.bets || []).find(b => b.me);
    const mineEl = $('.chr-mine'), tixEl = $('.chr-tix');
    tixEl.innerHTML = '';
    if (mine) {
      const tix = mine.bets || [{ type: 'win', horses: [mine.horse], cost: mine.bet, payout: mine.payout }];
      const cashed = paidOf(mine), net = cashed - Number(mine.bet);
      if (mine.payout > 0) {
        mineEl.textContent = net >= 0 ? `You cash ${fmt(cashed)}! +${fmt(net)}` : `You cash ${fmt(cashed)} back on ${fmt(mine.bet)}.`;
        mineEl.className = 'chr-mine chr-win';
      } else {
        const single = tix.length === 1 && tix[0].horses.length === 1;
        mineEl.textContent = single
          ? `${w.name} won. Your horse finished ${ordinal(order.indexOf(tix[0].horses[0]) + 1)}.`
          : `${w.name} won. Every ticket missed. -${fmt(mine.bet)}`;
        mineEl.className = 'chr-mine chr-lose';
      }
      tixEl.innerHTML = tix.map(t => `${esc(betLabel(t))} <span class="${t.payout > 0 ? 'chr-win' : 'chr-lose'}">${t.payout > 0 ? 'pays ' + fmt(t.payout) : '-' + fmt(t.cost)}</span>`)
        .concat(Number(mine.bonus) ? `${mine.bonus > 0 ? 'Bonus' : "Evil Picky's cut"} <span class="${mine.bonus > 0 ? 'chr-win' : 'chr-lose'}">${mine.bonus > 0 ? '+' : '-'}${fmt(Math.abs(mine.bonus))}</span>` : []).join('<br>');
    } else {
      mineEl.textContent = `${w.name} won. You sat this one out.`;
      mineEl.className = 'chr-mine';
    }
    const others = (r.bets || []).filter(b => !b.me);
    $('.chr-payouts').innerHTML = others.length
      ? others.map(b => { const net = paidOf(b) - Number(b.bet); return `${esc(b.name)} <span class="${net >= 0 ? 'chr-win' : 'chr-lose'}">${net >= 0 ? '+' : '-'}${fmt(Math.abs(net))}</span>`; }).join(' · ')
      : '';
    $('.chr-replay').hidden = !(plan && rich(r));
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
        <span class="chr-num" style="background:${TOWEL[h.n - 1]};color:${TOWEL_INK[h.n - 1]}">${h.n}</span>${silksSvg(looksOf(h, h.n))}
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
      + (cost > casino.balance() ? ' <span class="chr-lose">More than you have.</span>' : overMax(cost, n, maxBet()) ? ` <span class="chr-lose">${overMax(cost, n, maxBet())}</span>` : '');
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
        const net = paidOf(b) - amt;
        st = net > 0 ? `Won ${fmt(net)}` : net < 0 ? `Lost ${fmt(-net)}` : 'Even';
        cls = net > 0 ? 'up' : net < 0 ? 'down' : '';
      } else {   // on the track right now
        const run = anim && anim.running && rich(v) && b.bets ? b.bets.reduce((x, y) => x + ticketNow({ type: y.type, horses: y.horses.map(Number), unit: Number(y.unit) }, anim.running, v.odds).pays, 0) : 0;
        st = run > 0 ? `Cashing ${fmt(run)}` : 'Riding'; cls = run > 0 ? 'up' : '';
      }
      const f = liveAnim(fx, `${v.table_id}:${v.race_no}:${s.seat}:${amt}`, 'lv-drop', 450);
      // a new bet pops up over the seat ("Bet 500"), and the result floats off it
      let pop = '';
      if (betting && amt && !s.me) {
        const p = liveAnim(fx, `${v.table_id}:${v.race_no}:say${s.seat}:${amt}`, 'lv-say', 1800);
        if (p.cls) pop = `<span class="${p.cls} lv-up" style="${p.style}" data-testid="race-seat-act">Bet ${fmt(amt)}</span>`;
      }
      const net = over && b ? paidOf(b) - amt : 0;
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
    fitLimits();
    bet.disable(busy || closed); const idle = !picks.some(Boolean); boxEl.classList.toggle('is-idle', idle); boxEl.classList.toggle('is-bare', idle && !mine.length);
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
      } else txt = v.solo ? 'Place your bets' : 'Waiting for the first bet';
    } else if (v.phase === 'done' && v.phase_ends_at) {
      const s = Math.max(0, Math.ceil((Date.parse(v.phase_ends_at) - offset - Date.now()) / 1000));
      txt = `Official. Next card in ${s}s`;
    } else txt = 'Official. Next card coming';
    if (statusEl.textContent !== txt) statusEl.textContent = txt;
    statusEl.classList.toggle('chr-live', live);
  }

  // The running order: one row a horse, sliding past each other as they do on the track.
  let gapAt = 0, gapLead = 0;
  // At the gate: the same six rows by post, with their odds, so nothing below shifts when they break.
  function renderLeader(v, plan, t, mineSet, official, gate) {
    const st = gate ? v.horses.map(h => h.n) : official ? plan.order : standings(plan, t), key = `o${v.race_no}:${[...mineSet].join(',')}`;
    if (leadKey !== key) {
      leadKey = key; gapAt = 0;
      leadEl.className = 'chr-lead is-order';
      const fav = favoriteOf(v.horses);
      leadEl.innerHTML = v.horses.map(h => `<div class="chr-lp${mineSet.has(h.n) ? ' chr-me' : ''}" data-n="${h.n}"><em></em>${sw(h)}${silksSvg(looksOf(h, h.n), 20)}<span class="n">${mineSet.has(h.n) ? '<span class="y">YOU: </span>' : ''}${esc(h.name)}</span><span class="o${h.n === fav ? ' is-fav' : ''}">${h.n === fav ? '<i>FAV</i>' : ''}${oddsText(h.num, h.den)}</span><span class="g"></span></div>`).join('');
    }
    const now = Date.now(), gaps = !gate && (official || now - gapAt > 600 || st[0] !== gapLead);
    if (gaps) { gapAt = now; gapLead = st[0]; }
    const end = official ? plan.T[plan.order[0] - 1] : t, lead = pos(plan, st[0] - 1, end);
    st.forEach((n, r) => {
      const row = leadEl.children[n - 1], put = (sel, x) => { const e = row.querySelector(sel); if (e.textContent !== x) e.textContent = x; };
      row.style.setProperty('--r', r); row.classList.toggle('is-first', r === 0 && !gate);
      if (gate) { put('em', ''); put('.g', ''); return; }
      put('em', ordinal(r + 1));
      if (gaps) put('.g', r === 0 ? (official ? 'Winner' : 'Leader') : `${lengthsText(Math.max(0, lead - pos(plan, n - 1, end)))}`);
    });
  }

  // My tickets while they run: what they'd cash if the race ended right now. Reads the order on the screen, no more.
  let rideKey = '';
  function renderRide(a, st) {
    const odds = a && a.v.odds, tix = a && a.mine && a.mine.bets;
    if (!a || !odds || !tix || !tix.length) { if (!rideEl.hidden) { rideEl.hidden = true; rideKey = ''; } return; }
    const key = a.v.race_no + ':' + (st || []).join('');
    if (key === rideKey) return;
    rideKey = key; rideEl.hidden = false;
    const now = tix.map(b => ({ b, ...(st ? ticketNow({ type: b.type, horses: b.horses.map(Number), unit: Number(b.unit) }, st, odds) : { pays: 0, at: [] }) }));
    const total = now.reduce((x, y) => x + y.pays, 0);
    rideEl.innerHTML = `<div class="chr-ride-h"><span>If it ended now</span><b class="${total > 0 ? 'up' : ''}">${total > 0 ? `You cash ${fmt(total)}` : 'Nothing yet'}</b></div>`
      + now.slice(0, 5).map(({ b, pays, at }) => `<div class="chr-ride-t${pays > 0 ? ' on' : ''}"><span>${esc(betLabel(b))}</span><em>${pays > 0 ? `cashing ${fmt(pays)}` : !at.length || at.length > 3 ? 'not yet' : at.map(([n, r]) => `#${n} is ${ordinal(r)}`).join(', ')}</em></div>`).join('')
      + (now.length > 5 ? `<div class="chr-ride-t"><span>and ${now.length - 5} more</span></div>` : '');
  }

  // ---------------- the picture ----------------
  // The flat broadcast is up at once; the 3D one takes over when it's built. No WebGL2, or only a software one
  // (a slideshow): the flat one stays. A lost graphics context falls back too.
  let tv = new Broadcast(cv);
  let glcv = $('.chr-gl');
  // the phone took the GPU back (iOS does, for a page left in the background): flat for now, then 3D again
  let lostGpu = 0;
  function flat() {
    if (!tv.is3d) return;
    root.classList.remove('is-3d'); tv = new Broadcast(cv); tv.resize();
    if (++lostGpu < 4) setTimeout(() => { if (dead) return; const fresh = glcv.cloneNode(); glcv.replaceWith(fresh); glcv = fresh; go3d(); }, 4000);
  }
  async function go3d() {
    let d = null;
    try {
      d = new Downs(cv, glcv, { onLost: flat, next: () => view });
      if (d.software()) throw new Error('software gl');
      await d.build3d();
      if (dead) { d.destroy(); return; }
      root.classList.add('is-3d'); tv = d; setCam(cam); d.resize();
    } catch (e) { if (d) d.destroy(); if (!/webgl2|software|lost/.test(String(e && e.message))) console.warn('racing 3d', e); }
  }
  let cam = 'tv';
  try { cam = localStorage.getItem('casino:race-cam') || 'tv'; } catch {}
  if (!CAMS.includes(cam)) cam = 'tv';
  function setCam(c) {
    cam = c; tv.mode = c;
    el.querySelectorAll('.chr-camb').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cam === c)));
    try { localStorage.setItem('casino:race-cam', c); } catch {}
  }
  function moneyOn(v) {   // the real money down at this table, per horse (every ticket that names it)
    const out = [0, 0, 0, 0, 0, 0];
    for (const b of v.bets || []) for (const t of (b.bets || [{ horses: [b.horse], cost: b.bet }])) {
      const hs = (t.horses || []).map(Number).filter(n => n >= 1 && n <= 6);
      for (const n of hs) out[n - 1] += Number(t.cost || 0) / hs.length;
    }
    return out;
  }
  const cash = n => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n).toLocaleString('en-US')}`);
  function mtp(v) {
    if (v.phase === 'betting' && v.phase_ends_at) {
      const s = Math.max(0, Math.ceil((Date.parse(v.phase_ends_at) - offset - Date.now()) / 1000));
      return `MTP ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
    if (v.phase === 'betting') return v.solo ? 'POST: YOUR CALL' : 'MTP --';
    return 'OFFICIAL';
  }
  function paradeTote(v, mine) {
    const pool = moneyOn(v), total = pool.reduce((a, b) => a + b, 0);
    return { race: `RACE ${v.race_no}`, right: mtp(v), lamp: '',
      cols: v.horses.map(h => ({ n: h.n, bot: oddsText(h.num, h.den), hot: mine.has(h.n) })),
      foot: total ? `MONEY DOWN ${cash(total)}` : 'FIXED ODDS · WIN PLACE SHOW EXOTICS' };
  }

  function gateList(v, mineSet) {
    const k = 'gate' + v.race_no + [...mineSet].join(',');
    if (leadKey === k) return;
    leadKey = k;
    leadEl.className = 'chr-lead';
    leadEl.innerHTML = v.horses.map(h => `<div class="chr-lp${mineSet.has(h.n) ? ' chr-me' : ''}"><em>${oddsText(h.num, h.den)}</em>${sw(h)}<span class="n">${esc(h.name)}</span></div>`).join('');
  }

  const NOW = new Set(['load', 'off', 'stretch', 'camera', 'photo', 'win']);   // the calls that cut in on another
  // rebuilt only for a new call: read back, innerHTML never matches a line with an apostrophe, and each rebuild wipes it in again
  let commHtml = '';
  function callBox(html) { if (commHtml !== html) { commHtml = html; commEl.innerHTML = html; } }
  // The track announcer before the race, once a card: the horses are out, each one as the camera gets to him, the favorite, post time.
  let card = { race: -1 };
  function announce(v, now, post, n) {
    if (!soundEnabled()) return;
    if (card.race !== v.race_no) card = { race: v.race_no, q: [['track', 'race']], seen: new Set(), at: now + 6500 };   // the bugler first
    if (post && !card.post) { card.post = 1; card.q = [['post', 'race']]; }
    if (!post && n && now > card.at && !card.seen.has(n) && !card.q.length) {
      card.seen.add(n); card.q.push(['n' + n, 'race'], ['p', v.horses[n - 1].name]);
      if (favoriteOf(v.horses) === n) card.q.push(['fav', v.horses[n - 1].name]);
    }
    if (card.q.length && (now > card.at || post) && raceSound.say(...card.q[0])) card.q.shift();
  }
  let lastText = 0, quietSince = 0, skip = false, bugled = -1;
  function frame() {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    if (!el.isConnected) { stop(); return; }
    if (!visible()) { raceSound.crowd(0); raceSound.quiet(); raceSound.hush(); return; }
    const live = !!anim || !!(finale && view && view.phase !== 'betting' && view.race_no === finale.v.race_no);
    root.classList.toggle('is-live', live); root.classList.toggle('is-race', !!anim);
    tv.big = live;
    if (!anim && !replay && tv.is3d && (skip = !skip)) return;   // the parade is a walk: 30 frames a second is plenty, and easy on the battery
    tv.resize();
    const now = Date.now();
    if (anim) {
      const a = anim, { v, plan, calls, horsesMine } = a;
      const tw = Math.max(0, ((now - a.startLocal) / 1000) * SPEED);
      const t0 = plan.T[plan.order[0] - 1];
      if (!a.sfx) a.sfx = {};
      if (a.said == null) a.said = 0;
      for (; a.said < calls.length && calls[a.said].t <= tw; a.said++) {   // out loud, unless this page came in late
        const c = calls[a.said]; if (c.say && tw - c.t < 0.6) { if (c.say[0] === 'win' || c.say[0] === 'photo') a.talk = { ...a.talk, over: 1, then: c.then }; raceSound.say(c.say[0], c.say[1] && v.horses[c.say[1] - 1].name, NOW.has(c.say[0])); }
      }
      if (tw < a.intro) {
        raceSound.stalls(tw);
        tv.gateScene(v, now, tw, a.intro, { mine: horsesMine, tote: { race: `RACE ${v.race_no}`, right: tw > a.intro - 1.1 ? 'FLAG UP' : 'LOADING', lamp: '', cols: v.horses.map(h => ({ n: h.n, bot: oddsText(h.num, h.den), hot: horsesMine.has(h.n) })), foot: 'BETTING CLOSED' } });
        raceSound.crowd(0.12);
      } else {
        const rt = tw - a.intro;
        if (!a.sfx.bell) {
          a.sfx.bell = 1;
          if (rt < 1.5) {
            raceSound.bell();
            const m = a.mine, first = m && m.bets ? m.bets[0] : m ? { type: 'win', horses: [m.horse] } : null;
            casino.say(first ? fill(pick(START_BET), { bet: fmt(m.bet), name: v.horses[first.horses[0] - 1].name }) : pick(START_NOBET));
          }
        }
        tv.raceScene(v, now, rt, a, plan);
        raceSound.race(a, rt, v, plan, horsesMine, tv);
      }
      if (now - lastText > 200) {
        lastText = now;
        raceSound.callers(v.horses.map(h => h.name));   // sound may come on mid race
        if (tw < a.intro) renderLeader(v, plan, 0, horsesMine, false, true);
        else {
          const t = raceTime(plan, Math.min(tw - a.intro, plan.total));
          renderLeader(v, plan, t, horsesMine, false);
        }
        const st = tw < a.intro + 2 ? null : standings(plan, raceTime(plan, Math.min(tw - a.intro, plan.total)));
        renderRide(a, st);
        if (st && a.lastSt !== st.join()) { a.lastSt = st.join(); a.running = st; renderRail(a.v.table_id === (pending || a.v).table_id ? pending || a.v : a.v); }
        const html = calls.filter(c => c.t <= tw).slice(-2).map(c => `<div>${esc(c.text)}</div>`).join('');
        callBox(html);
      }
      if (tw >= a.intro + plan.total) finishRace();
      quietSince = now;
    } else if (replay) {
      const { a, start, from } = replay, rt = from + (now - start) / 1000;
      if (rt > a.wire + (a.plan.hold || 0) + 1.6 || !view) { replay = null; raceSound.quiet(); raceSound.crowd(0); } else { tv.raceScene(a.v, now, rt, a, a.plan); raceSound.race(a, rt, a.v, a.plan, a.horsesMine, tv); }
      quietSince = now;
    } else if (finale && (now < finale.until || !view || view.race_no === finale.v.race_no)) {
      const { v, plan } = finale;
      raceSound.quiet(); tv.finaleScene(v, now, finale.F, plan, finale);
      raceSound.crowd(Math.max(0, 0.45 - (now - finale.F.start) / 9000));
      if (finale.talk && !finale.said) { raceSound.call(finale.talk, v.horses, plan.order, [1201, 1201, 1201, 1201, 1201, 1201], -1); if (now - finale.F.start > 5600 && raceSound.say('official')) finale.said = 1; }
      renderLeader(v, plan, plan.end, finale.horsesMine, true);
    } else if (view) {
      finale = null;
      if (now - quietSince > 600) { raceSound.quiet(); if (view.phase !== 'betting') raceSound.crowd(0); }
      const mineSet = new Set([...myBets(view).flatMap(b => b.horses), ...picks]);
      const live = view.phase === 'betting', left = live && view.phase_ends_at ? (Date.parse(view.phase_ends_at) - offset - now) / 1000 : 99;
      const info = { mine: mineSet, tote: paradeTote(view, mineSet), pick: now - heroAt < 12000 ? heroN : 0,
        bug: [`RACE ${view.race_no} · 6 FURLONGS · DIRT`, live ? mtp(view) : 'OFFICIAL', live ? 'POST PARADE' : 'NEXT CARD COMING'] };
      const post = left < 9 && tv.is3d; if (post) tv.toGate(view, now, left, info); else tv.paradeScene(view, now, info);
      if (live) announce(view, now, post, post ? 0 : tv.onHorse);
      if (now - lastText > 300) {
        lastText = now;
        gateList(view, mineSet);
        raceSound.callers(view.horses.map(h => h.name));   // the announcer reads up on the field
        if (live) { if (bugled !== view.race_no && raceSound.bugle()) bugled = view.race_no; raceSound.crowd(0.05); }   // the call to the post, over the people coming back to the rail
        const fav = view.horses.reduce((b, h) => (h.num / h.den < b.num / b.den ? h : b));
        const html = left < 9 ? `<div>It's post time. ${Math.max(0, Math.ceil(left))} seconds to bet.</div><div>They're heading behind the gate.</div>` : `<div>Morning line favorite: #${fav.n} ${esc(fav.name)} (${oddsText(fav.num, fav.den)}).</div><div>The horses are on the track for the post parade. Welcome to Picky Downs.</div>`;
        callBox(html);
      }
    }
    renderStatus();
  }

  function startPolling() { if (!pollTimer && !dead) pollTimer = setInterval(tick, POLL_MS); }
  function stopPolling() { clearInterval(pollTimer); pollTimer = 0; }
  function stop() {
    dead = true; tidyRide(null); stopPolling(); cancelAnimationFrame(raf);
    document.removeEventListener('casino:seated', onSeated);
    if (link) { link.close(); link = null; linkId = null; }
    raceSound.crowd(0); raceSound.stop();
    if (tv.is3d) tv.destroy();
  }

  tv.resize();
  go3d();
  raf = requestAnimationFrame(frame);
  refresh();
}
