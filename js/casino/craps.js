// js/casino/craps.js: Picky's craps table.
//
// Pass / Don't Pass, Come / Don't Come, free odds (3-4-5x behind, lay 6x),
// place bets, the field, hardways and the one-roll props. New bets wait on the
// page (checked with crapsLogic.addBet, the server's own rules) and go down
// with the next roll: casino_craps_roll(bets) takes the money, rolls two dice
// with Postgres' secure RNG and settles every bet in one transaction. Place
// bets, hardways and odds can come down between rolls (casino_craps_take_down).
//
// The table (Charlie, 2026-12-13: "make every game feel realistic like you're
// in a live casino"). What makes a real craps game feel real, and what this
// draws for it:
//   1. The tub: a padded leather rail over a wood rim, green felt with the
//      layout printed on it, and the black pyramid rubber on the far end wall.
//   2. One warm pool of light over the felt, the room dark around it.
//   3. The stickman across the table (from the blackjack dealer roster, with
//      the same 20-minute shifts) runs the game with his hooked stick.
//   4. A new shooter gets five dice pushed over and keeps two; the rest go
//      back in the bowl. Between rolls the stick pulls the dice back.
//   5. The dice are real casino dice (translucent red, white pips), thrown
//      the length of the table: they hop on the felt, crack into the pyramids,
//      kick back and tumble to a stop. The server's numbers are what land.
//   6. Stickman calls: "Yo eleven", "Seven out, line away", "Six the hard way",
//      "Winner, pay the line", "Mark it" when a point goes up.
//   7. The puck: black OFF on the Don't Come bar, flipped white ON onto the
//      point, flipped back and taken down when the point is made or sevens out.
//   8. The base dealers take the losers first (swept back to the bank), then
//      pay the winners (chips pushed out of the bank next to the bet), and a
//      come bet travels to its number.
//   9. The center proposition box (hardways and one-roll bets with the dice
//      pictured) sits in front of the stickman, the way it does on a real table.
//  10. A hot hand: the marker board counts the shooter's rolls; a long hand
//      warms the light, embers drift off the rail and the crowd gets loud.
// Sound (when the casino's sound is on): dice on felt, the crack off the back
// wall, chip clacks, the stick on the felt, and a crowd for big moments.
// Everything moves with transform / opacity (WAAPI) or the shared fx canvas, so
// a phone holds 60 fps; prefers-reduced-motion skips straight to the result.

import { POINTS, ODDS_MAX, LAY_MAX, TRUE_ODDS, LAY_ODDS, PLACE, HARD, PROPS, NAMES, addBet, multipleFor } from './crapsLogic.js';
import { freshShell } from './fresh.js';
import { fmt } from './ui.js';
import { historyPanel } from './history.js';
import { scheduleClick, soundEnabled, unlock, fanfare } from '../slotsound.js';
import { quip } from './standing.js';
import { PACE, balanceAfterResult } from './pace.js';
import { FX, flyArc, celebrate } from './fx.js';
import { dealerStage, dealerAt, DEALERS } from './dealer.js';
import { chips as chipStack, injectLiveCss } from './live.js';

export const SEVEN_OUT = {
  any: ['Seven out. The rail takes everything.'],
  out: ['Seven out. The rail takes everything, like your picks.'],
  in: ['Seven out. Better the dice than your playoff run.'],
};

// ---------- the table's geometry (one 400 x 236 world, scaled to the phone) ----------
export const W = 400, H = 236;
const HAND = { x: 200, y: 50 };                    // where the stickman holds the stick
const STICK_L = 300;
const REST_TIP = { x: 92, y: 67 };                // the stick at rest, over the rail
const HOME = [{ x: 30, y: 124 }, { x: 54, y: 127 }];   // the dice between rolls, by the stickman
const BOWL = { x: 40, y: 90 };
const SHOOT = [{ x: 62, y: 206 }, { x: 86, y: 209 }];  // pushed to the shooter
const OFFER = [{ x: 46, y: 204 }, { x: 68, y: 208 }, { x: 90, y: 204 }, { x: 112, y: 208 }, { x: 134, y: 204 }];
export const REST = { x0: 214, x1: 364, y0: 152, y1: 210 };   // where thrown dice come to rest
const STICK_TABLE = 3;                              // the craps pit's slot in the dealer rotation

// The cube turned so face n points up at the camera (faces: 1 front, 6 back, 3 right, 4 left, 2 top, 5 bottom).
export const FACE_ROT = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const FACE_T = { 1: '', 6: 'rotateY(180deg) ', 3: 'rotateY(90deg) ', 4: 'rotateY(-90deg) ', 2: 'rotateX(90deg) ', 5: 'rotateX(-90deg) ' };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Pure: one die's flight, simulated (x, y on the felt, z height), from the shooter to the far wall and back.
 *  k is which die (0 / 1). Returns {pts: [[x, y, z] every 1/120 s], T seconds, wall seconds, hits: [[t, strength]]}. */
export function throwPath(seed, k = 0) {
  const r = rng(seed * 7 + k * 101 + 3);
  const R = (a, b) => a + (b - a) * r();
  let x = 58 + k * 12, y = 224 - k * 6, z = 26;
  let vx = R(560, 660), vy = R(-140, -60), vz = R(120, 190);
  const dt = 1 / 120, g = 1100, pts = [], hits = [];
  let t = 0, wall = null;
  const X1 = 372, X0 = 22, Y0 = 148, Y1 = 212;
  while (t < 3) {
    vz -= g * dt; x += vx * dt; y += vy * dt; z += vz * dt;
    if (z <= 0) {
      z = 0;
      if (vz < -45) { hits.push([t, Math.min(1, -vz / 300)]); vz = -vz * R(0.32, 0.46); vx *= 0.8; vy *= 0.8; } else vz = 0;
    }
    if (x > X1) { x = X1; vx = -vx * R(0.42, 0.55); vy += R(-110, 110); vz = Math.abs(vz) * 0.4 + R(60, 140); if (wall == null) wall = t; hits.push([t, 1.2]); }
    if (x < X0) { x = X0; vx = -vx * 0.5; }
    if (y < Y0) { y = Y0; vy = Math.abs(vy) * 0.5; }
    if (y > Y1) { y = Y1; vy = -Math.abs(vy) * 0.5; }
    if (z === 0) { const sp = Math.hypot(vx, vy); const f = Math.max(0, sp - 420 * dt) / (sp || 1); vx *= f; vy *= f; }
    pts.push([x, y, z]);
    t += dt;
    if (z === 0 && vz === 0 && Math.hypot(vx, vy) < 8) break;
  }
  return { pts, T: t, wall: wall ?? t * 0.5, hits };
}

/** Pure: both dice's throw, ending on the server's faces, apart from each other and inside the landing area.
 *  Returns {ms, wallMs, hits: [[ms, strength]], frames: [[{x, y, z, rx, ry, rz}, {...}], ...] at 60 fps}. */
export function planThrow(seed, dice) {
  const paths = [throwPath(seed, 0), throwPath(seed, 1)];
  const end = paths.map(p => p.pts[p.pts.length - 1]);
  const tgt = end.map(([x, y]) => [clamp(x, REST.x0, REST.x1), clamp(y, REST.y0, REST.y1)]);
  if (Math.hypot(tgt[1][0] - tgt[0][0], tgt[1][1] - tgt[0][1]) < 32) {
    tgt[1] = [tgt[0][0] + (tgt[0][0] < 290 ? 36 : -36), clamp(tgt[0][1] + (tgt[0][1] < 180 ? 10 : -10), REST.y0, REST.y1)];
  }
  const n = Math.max(paths[0].pts.length, paths[1].pts.length);
  const r = rng(seed * 13 + 5);
  const frames = [];
  const spin = paths.map((p, i) => {
    let s = 0; const cum = [0];
    for (let j = 1; j < p.pts.length; j++) { const a = p.pts[j - 1], b = p.pts[j]; s += Math.hypot(b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * 1.5); cum.push(s); }
    const turns = s / 110;
    const [fx, fy] = FACE_ROT[dice[i]] || FACE_ROT[1];
    return { cum, s: s || 1, kx: Math.max(1, Math.round(turns * 0.6)), ky: Math.max(1, Math.round(turns * 0.45)),
      fx, fy, rz: Math.round(r() * 70 - 35), sx: r() < 0.5 ? 1 : -1, sy: r() < 0.5 ? 1 : -1 };
  });
  for (let j = 0; j < n; j += 2) {
    frames.push(paths.map((p, i) => {
      const jj = Math.min(j, p.pts.length - 1);
      const [x, y, z] = p.pts[jj];
      const q = jj / Math.max(1, p.pts.length - 1), steer = q * q * q;
      const sp = spin[i], left = 1 - sp.cum[jj] / sp.s;
      return { x: x + (tgt[i][0] - end[i][0]) * steer, y: y + (tgt[i][1] - end[i][1]) * steer, z,
        rx: sp.fx - sp.sx * 360 * sp.kx * left, ry: sp.fy - sp.sy * 360 * sp.ky * left, rz: sp.rz - 220 * left };
    }));
  }
  const last = frames[frames.length - 1];
  frames.push(last.map((f, i) => ({ ...f, x: tgt[i][0], y: tgt[i][1], z: 0, rx: spin[i].fx, ry: spin[i].fy, rz: spin[i].rz })));
  const T = (n - 1) / 120;
  const ms = Math.max(PACE.DICE_MS, Math.round(T * 1000));
  const k = ms / (T * 1000);
  const hits = [...paths[0].hits, ...paths[1].hits.map(([t, s]) => [t + 0.012, s * 0.8])].map(([t, s]) => [Math.round(t * 1000 * k), s]);
  return { ms, wallMs: Math.round(Math.min(paths[0].wall, paths[1].wall) * 1000 * k), hits, frames };
}

/** Pure: how many rolls the shooter holding the dice has made (a seven-out passes the dice).
 *  Only for a table that has no count from the server yet: the list stops at 20 rolls. */
export function shooterRolls(rolls) {
  let point = null, n = 0;
  for (const d of rolls || []) {
    const s = Number(d[0]) + Number(d[1]);
    n++;
    if (point == null) { if (POINTS.includes(s)) point = s; }
    else if (s === 7) { point = null; n = 0; }
    else if (s === point) point = null;
  }
  return n;
}

const WORD = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve' };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** Pure: the stickman's call for a roll. hadPoint: the point before the roll (null coming out). */
export function callFor(d, hadPoint) {
  const s = d[0] + d[1], hard = d[0] === d[1], w = WORD[s];
  if (s === 7) return hadPoint ? { big: 'Seven out!', sub: "Line away. Pay the don'ts.", tone: 'out' }
    : { big: 'Seven, winner!', sub: 'Front line winner. Pay the line.', tone: 'win' };
  if (s === 11) return { big: 'Yo eleven!', sub: hadPoint ? 'Pay the field.' : 'Winner on the pass line.', tone: hadPoint ? '' : 'win' };
  if (s === 2) return { big: 'Aces!', sub: hadPoint ? 'Craps two. The field pays double.' : 'Craps two. Line away.', tone: hadPoint ? '' : 'out' };
  if (s === 3) return { big: 'Ace-deuce!', sub: hadPoint ? 'Craps three. Pay the field.' : 'Three craps. Line away.', tone: hadPoint ? '' : 'out' };
  if (s === 12) return { big: 'Boxcars!', sub: hadPoint ? 'Midnight. The field pays double.' : "Craps twelve. Bar the don'ts.", tone: hadPoint ? '' : 'out' };
  const how = [4, 6, 8, 10].includes(s) ? (hard ? `${cap(w)} the hard way` : `Easy ${w}`) : cap(w);
  if (hadPoint == null) return { big: `${how}!`, sub: `The point is ${w}. Mark it.`, tone: 'mark' };
  if (s === hadPoint) return { big: `Winner! ${how}!`, sub: 'Winner on the pass line. Pay the line.', tone: 'win' };
  const flavor = { 4: 'Little Joe. Pay the field.', 5: 'No field five.', 6: 'Easy money on the six.', 8: 'Eight on the board.', 9: 'Center field nine.', 10: 'Big ten. Pay the field.' };
  return { big: `${how}.`, sub: hard && [6, 8].includes(s) ? 'Pay the hardway.' : hard ? 'Hardway winner. Pay the field.' : flavor[s], tone: '' };
}

const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const dieHTML = n => Array.from({ length: 9 }, (_, i) => `<i class="${(PIPS[n] || []).includes(i) ? 'on' : ''}"></i>`).join('');
const cubeHTML = () => [1, 2, 3, 4, 5, 6].map(n => `<b class="ccr-face" style="transform:${FACE_T[n]}translateZ(12px)">${dieHTML(n)}</b>`).join('');
// A little die for the proposition box (n pips, 10 px).
const PIPXY = [[2.5, 2.5], [5, 2.5], [7.5, 2.5], [2.5, 5], [5, 5], [7.5, 5], [2.5, 7.5], [5, 7.5], [7.5, 7.5]];
const mini = n => `<svg class="ccr-mini" viewBox="0 0 10 10" aria-hidden="true"><rect x=".4" y=".4" width="9.2" height="9.2" rx="2" fill="#dc2626" stroke="#7f1d1d" stroke-width=".6"/>${PIPS[n].map(i => `<circle cx="${PIPXY[i][0]}" cy="${PIPXY[i][1]}" r=".95" fill="#fff"/>`).join('')}</svg>`;
const PROP_ART = { any7: '<b>Seven</b>', anycraps: '<b>Craps</b>', yo: mini(5) + mini(6), aces: mini(1) + mini(1), boxcars: mini(6) + mini(6), acedeuce: mini(1) + mini(2) };
const short = v => (v >= 1000 ? `${Math.round(v / 100) / 10}K` : String(v));

/** Pure: round a chip down to what this bet accepts (place 6/8 in 6s, odds in their multiples). 0 = can't.
 *  min: the room's table minimum; a 5,000 chip on the 6 goes up to 5,004 in Vegas, not down to a refused 4,998. */
export function fitAmount(kind, num, amount, min = 1) {
  const m = kind === 'place' ? multipleFor(PLACE, num) : kind === 'odds' ? multipleFor(num.lay ? LAY_ODDS : TRUE_ODDS, num.pt) : 1;
  const down = amount - (amount % m);
  return min > 1 && amount >= min && down < min ? down + m : down;
}

/** Pure: a wager on top of the ones waiting for the roll. The same spot adds up (the server takes 30 wagers a roll). */
export function mergeWager(list, w) {
  const i = list.findIndex(p => p.kind === w.kind && p.target === w.target && (p.num ?? null) === (w.num ?? null));
  return i < 0 ? [...list, w] : list.map((p, j) => (j === i ? { ...p, amount: p.amount + w.amount } : p));
}

/** Pure: the most odds that can go behind a bet {k, a, o} on point pt. */
export function oddsRoom(bet, pt) {
  const lay = bet.k === 'dont' || bet.k === 'dcome';
  const max = lay ? LAY_MAX * bet.a : ODDS_MAX[pt] * bet.a;
  const m = multipleFor(lay ? LAY_ODDS : TRUE_ODDS, pt);
  const room = max - (bet.o || 0);
  return room - (room % m);
}

/** Pure: the wagers Rebet puts down: the last ones made in this phase (coming out, or with a point on) that fit
 *  the table now. Place bets, hardways and odds already up are left alone. */
export function rebetWagers(table, last) {
  let t = table;
  const out = [];
  for (const w of last || []) {
    const k = w.kind === 'odds' ? w.target : w.kind;
    const up = table.bets.find(b => b.k === k && (b.n ?? null) === (w.num ?? null));
    if (up && (['place', 'hard'].includes(k) || (w.kind === 'odds' && up.o))) continue;
    try { t = addBet(t, w); out.push({ ...w }); } catch { /* doesn't fit now */ }
  }
  return out;
}

/** Pure: one line for a settled bet result {k, n, result, stake, ret}. */
export function resultLine(r) {
  const name = r.k === 'place' ? `Place ${r.n}` : r.k === 'hard' ? `Hard ${r.n}` : (r.k === 'come' || r.k === 'dcome') && r.n ? `${NAMES[r.k]} ${r.n}` : NAMES[r.k] || r.k;
  if (r.result === 'win') return `${name} wins ${fmt(Number(r.ret) - Number(r.stake))}`;
  if (r.result === 'push') return `${name} pushes`;
  return Number(r.ret) > 0 ? `${name} loses, ${fmt(Number(r.ret))} odds back` : `${name} loses`;   // come odds are off coming out
}


const CSS = `
.ccr{position:relative;max-width:640px;margin:0 auto;color:var(--cz-ivory,#efe8d6)}
.ccr-pit{position:relative;max-width:560px;margin:.2rem auto .35rem;height:236px;overflow:hidden;border-radius:var(--cz-r,10px);background:#07050a;
  border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.ccr-world{position:absolute;left:0;top:0;width:400px;height:236px;transform-origin:0 0;perspective:760px;perspective-origin:62% 62%}
.ccr-world>*{position:absolute}
.ccr-bg{left:0;top:0;width:400px;height:236px}
.ccr-wallr{left:382px;top:58px;width:16px;height:168px;will-change:transform}
.ccr-board{left:6px;top:5px;width:142px;height:38px;border-radius:5px;background:linear-gradient(#0a0a0c,#141418);border:1px solid #3a3226;
  box-shadow:inset 0 0 8px rgba(0,0,0,.9);padding:3px 5px;display:flex;flex-direction:column;justify-content:space-between}
.ccr-shoot{font:500 8px/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.ccr-pit.is-hot .ccr-shoot{color:#fb923c}
.ccr-rolls{display:flex;gap:2px;overflow:hidden}
.ccr-rolls span{flex:none;min-width:14px;padding:1px 1px;border-radius:2px;text-align:center;font:600 10px/1.15 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);
  background:rgba(253,230,138,.07);font-variant-numeric:tabular-nums}
.ccr-rolls span.seven{color:var(--cz-loss,#e07b6e);background:rgba(239,68,68,.15)}
.ccr-rolls span:last-child{outline:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.ccr-world .ccr-stman{position:absolute;left:164px;top:-10px;width:72px}
.ccr-world .dl-frame{width:72px;height:68px;background:none}
.ccr-world .dl-name{position:absolute;left:50%;top:56px;transform:translateX(-50%);font-size:7px;padding:0 5px;z-index:3}
.ccr-world .dl-card{display:none}
.ccr-railf{left:0;top:50px;width:400px;height:12px;background:linear-gradient(#3b2414,#1c120a 45%,#0d0906);box-shadow:0 2px 3px rgba(0,0,0,.6)}
.ccr-railf::after{content:"";position:absolute;left:0;right:0;top:1px;height:3px;background:linear-gradient(90deg,transparent,rgba(255,220,170,.25),transparent)}
.ccr-call{left:244px;top:4px;width:150px;min-height:40px;padding:3px 6px;border-radius:var(--cz-r-sm,6px);background:rgba(10,8,6,.86);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  color:var(--cz-ivory,#efe8d6);text-align:left;opacity:.55;transition:opacity .4s}
.ccr-call::before{content:"";position:absolute;left:-6px;top:14px;border:5px solid transparent;border-left:0;border-right-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.ccr-call b{display:block;font:600 13px/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.ccr-call small{display:block;margin-top:2px;font:400 8.5px/1.2 'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6)}
.ccr-call.is-in{opacity:1;animation:ccrCall .5s cubic-bezier(.2,1.4,.4,1) both}
.ccr-call.t-out b{color:var(--cz-loss,#e07b6e)}.ccr-call.t-win b{color:var(--cz-win,#7cc48a)}
@keyframes ccrCall{0%{transform:scale(.7) translateX(-10px);opacity:0}100%{transform:none;opacity:1}}
.ccr-props{left:70px;top:72px;width:264px;display:grid;gap:3px;padding:3px;border:1.5px solid rgba(253,224,71,.75);border-radius:4px;background:rgba(0,0,0,.12)}
.ccr-hw{display:grid;grid-template-columns:repeat(4,1fr);gap:3px}
.ccr-pr{display:grid;grid-template-columns:repeat(6,1fr);gap:3px}
.ccr-props .ccr-box{min-height:0;height:27px;padding:2px 1px 0;border:1px solid rgba(253,224,71,.6);border-radius:3px;font:600 9px/1 'Oswald',sans-serif;
  letter-spacing:.04em;text-transform:uppercase;color:#fef9c3;background:rgba(0,0,0,.1)}
.ccr-props .ccr-box small{font-size:7px;line-height:1.1;color:#fde68a;letter-spacing:.02em}
.ccr-props .ccr-box b{font-size:9px}
.ccr-mini{display:inline-block;width:10px;height:10px;margin:0 .5px;vertical-align:-1px}
.ccr-props .ccr-chip{position:absolute;right:-2px;bottom:-3px;min-width:15px;height:12px;padding:0 2px;font-size:7px;line-height:9px;border-width:1px}
.ccr-props .ccr-chip.new{right:auto;left:-2px}
.ccr-props .ccr-x{position:absolute;right:-5px;top:-6px;margin:0;min-width:16px;min-height:16px;font-size:8px;padding:0;z-index:2}
.ccr-props .ccr-x::after{content:"";position:absolute;inset:-7px}   /* a thumb-sized target: a near miss used to add chips */
.ccr-rack{left:337px;top:72px;width:44px;height:64px}
.ccr-rackpt{left:359px;top:104px;width:1px;height:1px}
.ccr-msg{left:14px;top:142px;width:188px;height:76px;display:flex;flex-direction:column;justify-content:flex-start;text-align:left;
  font:600 13px/1.15 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-ivory,#efe8d6);text-shadow:0 1px 1px rgba(0,0,0,.8);overflow:hidden;pointer-events:none;font-variant-numeric:tabular-nums}
.ccr-msg.won{color:var(--cz-brass-hi,#dfbd6e)}
.ccr-msg small{display:block;margin-top:2px;font:400 9.5px/1.25 'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6);letter-spacing:0}
.ccr-heat{left:0;top:0;width:400px;height:236px;pointer-events:none;opacity:0;transition:opacity 1.2s;
  background:radial-gradient(60% 70% at 60% 70%,rgba(255,140,40,.22),rgba(255,80,0,0) 70%)}
.ccr-pit.is-hot .ccr-heat{opacity:1}
.ccr-die,.ccr-spare{left:0;top:0;width:24px;height:24px;margin:-12px 0 0 -12px;will-change:transform}
.ccr-die{transform-style:preserve-3d;z-index:4}
.ccr-face{position:absolute;inset:0;border-radius:3.5px;display:grid;grid-template:repeat(3,1fr)/repeat(3,1fr);padding:3px;backface-visibility:hidden;
  -webkit-backface-visibility:hidden;background:radial-gradient(circle at 30% 25%,#ff6b6b,#d0142c 52%,#8e0b1f);box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),inset 0 -2px 3px rgba(0,0,0,.25)}
.ccr-face i,.ccr-spare i{width:4.6px;height:4.6px;border-radius:50%;background:#fff;place-self:center;visibility:hidden;box-shadow:inset 0 -1px 0 rgba(0,0,0,.2)}
.ccr-face i.on,.ccr-spare i.on{visibility:visible}
.ccr-spare{border-radius:3.5px;display:grid;grid-template:repeat(3,1fr)/repeat(3,1fr);padding:3px;opacity:0;z-index:3;
  background:radial-gradient(circle at 30% 25%,#ff6b6b,#d0142c 52%,#8e0b1f);box-shadow:0 2px 3px rgba(0,0,0,.5)}
.ccr-shadow{left:0;top:0;width:26px;height:26px;margin:-11px 0 0 -12px;border-radius:5px;background:rgba(0,0,0,.55);filter:blur(2px);will-change:transform,opacity;z-index:2}
.ccr-stickclip{left:0;top:58px;width:400px;height:178px;overflow:hidden;z-index:5;pointer-events:none}
.ccr-stick{position:absolute;left:0;top:-58px;width:${STICK_L}px;height:16px;margin-top:-8px;transform-origin:0 50%;z-index:5;pointer-events:none;will-change:transform}
.ccr-props,.ccr-board,.ccr-call{z-index:3}
.ccr-stick svg{width:100%;height:100%;overflow:visible}
.ccr-felt{position:relative;background:radial-gradient(120% 100% at 50% 0%,#14703a,#0b3d21);border:3px solid #5b3a1a;border-radius:14px;padding:8px;
  box-shadow:inset 0 0 30px rgba(0,0,0,.5)}
.ccr-lay{display:grid;gap:5px}
.ccr-pts{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px}
.ccr-box{position:relative;min-height:54px;border:1px solid rgba(255,255,255,.6);border-radius:5px;padding:3px 2px;text-align:center;cursor:pointer;
  font:600 1.05rem/1.1 'Oswald',sans-serif;color:#fff;background:rgba(0,0,0,.12);user-select:none}
.ccr-box small{display:block;font:500 .58rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;color:#d1fae5;text-transform:uppercase;font-variant-numeric:tabular-nums}
.ccr-box.on{box-shadow:inset 0 0 0 3px var(--cz-brass-hi,#dfbd6e)}
.ccr-puk{opacity:0;left:0;top:0;width:28px;height:28px;margin:-14px 0 0 -14px;position:absolute;z-index:4;pointer-events:none;perspective:200px;will-change:transform}
.ccr-puk-in{position:absolute;inset:0;transform-style:preserve-3d}
.ccr-puk-in b{position:absolute;inset:0;border-radius:50%;display:flex;align-items:center;justify-content:center;backface-visibility:hidden;-webkit-backface-visibility:hidden;
  font:600 9px/1 'Oswald',sans-serif;letter-spacing:.08em;box-shadow:0 2px 3px rgba(0,0,0,.5)}
.ccr-puk-in .on{background:radial-gradient(circle at 35% 30%,#fff,#e5e7eb 70%,#9ca3af);color:#111;border:2px solid #111}
.ccr-puk-in .off{background:radial-gradient(circle at 35% 30%,#3f3f46,#111 70%);color:#fff;border:2px solid #e5e7eb;transform:rotateY(180deg)}
.ccr-wide{min-height:46px;display:flex;align-items:center;justify-content:center;gap:.4rem;font-size:.95rem;letter-spacing:.08em;text-transform:uppercase}
.ccr-two{display:grid;grid-template-columns:1fr 1fr;gap:4px}
.ccr-field{font-size:.82rem}
.ccr-chip{display:inline-block;min-width:22px;height:20px;padding:0 4px;border-radius:999px;background:#fde68a;color:#000;border:2px dashed #7a5a0a;
  font:700 .62rem/16px 'Oswald',sans-serif;box-shadow:0 2px 0 #5b4508,0 4px 0 #3d2f05;vertical-align:middle}
.ccr-chip.new{background:#93c5fd;border-color:#1e3a8a}
.ccr-chip.odds{background:#fca5a5;border-color:#7f1d1d}
.ccr-x{margin-left:3px;min-width:26px;min-height:26px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:rgba(0,0,0,.45);color:var(--cz-ivory,#efe8d6);
  font:500 .7rem 'Oswald',sans-serif;cursor:pointer;vertical-align:middle}
.ccr-oddsbtn{margin-top:2px;min-height:26px;padding:0 6px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:rgba(0,0,0,.45);color:var(--cz-brass-hi,#dfbd6e);
  font:500 .6rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.ccr-fly{position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:9}
.ccr-fc{position:absolute;margin:-8px 0 0 -12px;will-change:transform,opacity}
.ccr-fc b{position:absolute;left:26px;top:-4px;white-space:nowrap;padding:0 4px;border-radius:4px;background:rgba(6,20,12,.9);color:var(--cz-win,#7cc48a);
  font:600 .66rem/1.3 'Oswald',sans-serif;border:1px solid var(--cz-line,rgba(233,222,193,.14));font-variant-numeric:tabular-nums}
.ccr-row{display:flex;gap:.45rem;justify-content:center;flex-wrap:wrap;margin-top:.6rem}
.ccr-go{min-height:54px;min-width:9rem;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 1.25rem 'Oswald',sans-serif;letter-spacing:.08em;
  text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a)}
.ccr-go:active{background:var(--cz-brass-lo,#a8863a)}
.ccr-go:disabled{opacity:.55;cursor:wait}
.ccr-sm{min-height:44px;padding:0 .8rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);
  font:500 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.ccr-tot{text-align:center;font:500 .8rem 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-muted,#a29d8e);margin-top:.35rem;font-variant-numeric:tabular-nums}
.ccr-help{margin-top:.5rem;font-size:.76rem;line-height:1.45;color:var(--cz-muted,#a29d8e)}
.ccr-help summary{cursor:pointer;min-height:32px;display:flex;align-items:center;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
@media (max-width:480px){
  .ccr-pit{margin:0 auto .2rem;border-radius:10px}
  .ccr-bet{margin-bottom:.25rem}
  .ccr-felt{padding:4px;border-width:2px;border-radius:10px}
  .ccr-lay{gap:3px}
  .ccr-pts,.ccr-two{gap:3px}
  .ccr-box{min-height:32px;padding:1px;font-size:.8rem;line-height:1.1}.ccr-box small{font-size:.5rem;line-height:1.1}
  .ccr-wide{min-height:30px;font-size:.75rem;gap:.25rem}.ccr-field{font-size:.62rem}
  .ccr-chip{min-width:16px;height:15px;padding:0 2px;font-size:.5rem;line-height:11px;border-width:1px}
  .ccr-x{min-width:22px;min-height:22px}.ccr-oddsbtn{min-height:22px}
  .ccr-puk{width:22px;height:22px;margin:-11px 0 0 -11px}.ccr-puk-in b{font-size:7px}
  .ccr-tot{margin-top:.15rem;font-size:.66rem}
  .ccr-row{flex-wrap:nowrap;gap:.3rem;margin-top:.2rem;position:sticky;bottom:0;z-index:5;padding:4px 0;background:var(--cz-bg,#0c0f0d)}
  .ccr-sm{min-height:40px;padding:0 .5rem;font-size:.6rem}.ccr-go{min-height:42px;min-width:0;flex:1;font-size:1.05rem}
}
`;

function injectCss() {
  if (document.getElementById('casino-craps-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-craps-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// The tub, drawn once: the room, the wood rim and padded rail, the felt under one warm light, the printed
// layout, the dice bowl, the bank's chip rack and the end walls (the far one is its own layer so it can shudder).
const PYR = `<pattern id="ccrPyr" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#0c0c0e"/>
  <path d="M0 0 L4 4 L0 8 Z" fill="#2a2a30"/><path d="M0 0 L8 0 L4 4 Z" fill="#3c3c44"/><path d="M8 0 L8 8 L4 4 Z" fill="#141418"/><path d="M0 8 L8 8 L4 4 Z" fill="#070708"/></pattern>`;
const BG = `<svg class="ccr-bg" viewBox="0 0 400 236" aria-hidden="true"><defs>
  <radialGradient id="ccrFelt" cx="58%" cy="62%" r="70%"><stop offset="0" stop-color="#1f8f4e"/><stop offset=".55" stop-color="#11633a"/><stop offset="1" stop-color="#06311b"/></radialGradient>
  <linearGradient id="ccrRoom" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#120c08"/><stop offset="1" stop-color="#050406"/></linearGradient>
  <linearGradient id="ccrWood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b3f1d"/><stop offset=".5" stop-color="#3d2210"/><stop offset="1" stop-color="#1e1008"/></linearGradient>
  <linearGradient id="ccrLeather" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1a10"/><stop offset=".35" stop-color="#140c07"/><stop offset="1" stop-color="#050302"/></linearGradient>
  <radialGradient id="ccrLight" cx="60%" cy="62%" r="55%"><stop offset="0" stop-color="#fff4d6" stop-opacity=".2"/><stop offset="1" stop-color="#fff4d6" stop-opacity="0"/></radialGradient>
  ${PYR}</defs>
  <rect width="400" height="236" fill="url(#ccrRoom)"/>
  <ellipse cx="200" cy="10" rx="120" ry="40" fill="#f59e0b" opacity=".06"/>  <rect x="0" y="54" width="400" height="182" rx="8" fill="url(#ccrWood)"/>
  <rect x="10" y="60" width="374" height="166" fill="url(#ccrFelt)"/>
  <rect x="10" y="60" width="374" height="166" fill="url(#ccrLight)"/>
  <g fill="none" stroke="#fde047" stroke-opacity=".38" stroke-width="1.2">
    <path d="M16 218 L378 218"/><path d="M16 200 Q16 144 70 142 L212 142"/></g>
  <text x="300" y="215" text-anchor="middle" font-family="Oswald,sans-serif" font-weight="700" font-size="10" letter-spacing="6" fill="#fde047" fill-opacity=".32">PASS LINE</text>
  <text x="290" y="182" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-size="15" fill="#F0C75E" fill-opacity=".13">Picky's Losers Casino</text>
  <g transform="translate(${BOWL.x} ${BOWL.y})"><ellipse rx="22" ry="14" fill="#2b170a" stroke="#7a4a22" stroke-width="2"/><ellipse rx="17" ry="9.5" fill="#0e3d22"/>
    <rect x="-12" y="-6" width="9" height="9" rx="2" fill="#c8102e" transform="rotate(-14)"/><rect x="-1" y="-3" width="9" height="9" rx="2" fill="#b30e29" transform="rotate(10)"/>
    <rect x="6" y="-7" width="9" height="9" rx="2" fill="#d0142c" transform="rotate(30)"/>
    <g fill="#fff"><circle cx="-8" cy="-2" r="1"/><circle cx="3.5" cy="1.4" r="1"/><circle cx="10" cy="-2.6" r="1"/></g></g>
  <g transform="translate(337 72)"><rect width="44" height="64" rx="3" fill="#1a0f07" stroke="#5b3a1a" stroke-width="1.4"/>
    ${[['#111827', '#e5e7eb'], ['#15803d', '#dcfce7'], ['#dc2626', '#fee2e2'], ['#7c3aed', '#ede9fe'], ['#eab308', '#422006'], ['#f8fafc', '#475569']]
      .map(([f, e], i) => `<rect x="3" y="${3 + i * 10}" width="38" height="8" rx="3" fill="${f}"/><path d="M5 ${7 + i * 10} H39" stroke="${e}" stroke-width="1.6" stroke-dasharray="1.6 2.2"/>`).join('')}</g>
  <rect x="0" y="224" width="400" height="12" fill="url(#ccrLeather)"/><path d="M0 225.5 H400" stroke="rgba(255,220,170,.22)" stroke-width="1"/>
  <rect x="2" y="58" width="8" height="168" fill="url(#ccrPyr)" opacity=".8"/>
</svg>`;
const WALL = `<svg class="ccr-wallr" viewBox="0 0 16 168" aria-hidden="true"><defs>${PYR.replace('ccrPyr', 'ccrPyr2')}</defs>
  <rect width="16" height="168" fill="url(#ccrPyr2)"/><rect width="2" height="168" fill="#5b3a1a"/></svg>`;
const STICK = `<svg viewBox="0 0 ${STICK_L} 16" aria-hidden="true"><path d="M0 7 L290 7" stroke="#5a3214" stroke-width="3.4" stroke-linecap="round"/>
  <path d="M0 6.2 L290 6.2" stroke="#b07a45" stroke-width="1" stroke-opacity=".6"/>
  <path d="M288 7 Q298 7 299 15" fill="none" stroke="#5a3214" stroke-width="3.4" stroke-linecap="round"/></svg>`;

// ---------- sound: dice, wall, chips, stick, crowd (Web Audio noise, no files) ----------
let nbuf = null;
function actx() {
  if (!soundEnabled()) return null;
  const c = unlock();
  return c && c.state !== 'closed' ? c : null;
}
function noiseBuf(c) {
  if (nbuf && nbuf.sampleRate === c.sampleRate) return nbuf;
  const n = Math.floor(c.sampleRate * 0.6);
  nbuf = c.createBuffer(1, n, c.sampleRate);
  const d = nbuf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return nbuf;
}
function burst(c, at, { f = 1500, q = 1.2, g = 0.3, dec = 0.05, type = 'bandpass', rate = 1, atk = 0.002, loop = false } = {}) {
  try {
    const t = c.currentTime + Math.max(0, at);
    const s = c.createBufferSource();
    s.buffer = noiseBuf(c); s.playbackRate.value = rate; s.loop = loop;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(Math.max(0.0002, g), t + atk);
    e.gain.exponentialRampToValueAtTime(0.0001, t + atk + dec);
    s.connect(fl).connect(e).connect(c.destination);
    s.start(t, Math.random() * 0.3); s.stop(t + atk + dec + 0.05);
  } catch { /* sound is a garnish */ }
}
const SFX = {
  felt(at, k = 1) { const c = actx(); if (!c) return; burst(c, at, { f: 650, q: 0.8, g: 0.2 * k, dec: 0.06 }); burst(c, at + 0.004, { f: 3400, q: 5, g: 0.07 * k, dec: 0.014 }); },
  wall(at) { const c = actx(); if (!c) return; burst(c, at, { f: 1150, q: 1.5, g: 0.34, dec: 0.07 }); burst(c, at + 0.008, { f: 2700, q: 4, g: 0.16, dec: 0.03 }); burst(c, at + 0.045, { f: 900, q: 1.2, g: 0.12, dec: 0.06 }); },
  chips(at, n = 4) { const c = actx(); if (!c) return; for (let i = 0; i < n; i++) burst(c, at + i * 0.034 + Math.random() * 0.012, { f: 4600 + Math.random() * 1500, q: 9, g: 0.11, dec: 0.026 }); },
  stick(at, ms = 400) { const c = actx(); if (!c) return; burst(c, at, { f: 520, q: 0.5, g: 0.05, dec: ms / 1000, atk: 0.06, type: 'lowpass' }); },
  crowd(at, big = 1) {
    const c = actx(); if (!c) return;
    burst(c, at, { f: 850, q: 0.4, g: 0.14 * big, dec: 1.5, atk: 0.22, type: 'lowpass', rate: 0.55, loop: true });
    for (let i = 0; i < 55 * big; i++) burst(c, at + Math.pow(Math.random(), 1.7) * 1.7, { f: 1700 + Math.random() * 2000, q: 2, g: 0.035 + Math.random() * 0.05, dec: 0.018 });
  },
  groan(at) { const c = actx(); if (!c) return; burst(c, at, { f: 380, q: 0.6, g: 0.09, dec: 0.9, atk: 0.12, type: 'lowpass', rate: 0.45, loop: true }); },
};

const reduced = () => !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dieT = (p, s = 1) => `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) scale(${s.toFixed(3)}) rotateZ(${(p.rz || 0).toFixed(1)}deg) rotateX(${(p.rx || 0).toFixed(1)}deg) rotateY(${(p.ry || 0).toFixed(1)}deg)`;
const shadowT = (p, z = 0) => `translate3d(${(p.x + z * 0.35).toFixed(1)}px,${(p.y + z * 0.5).toFixed(1)}px,0) scale(${(1 + z / 70).toFixed(3)})`;
const flatT = p => `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) rotate(${(p.rz || 0).toFixed(1)}deg)`;
function stickT(tip) {
  const dx = tip.x - HAND.x, dy = tip.y - HAND.y;
  return `translate3d(${HAND.x}px,${HAND.y}px,0) rotate(${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(2)}deg) translateX(${(Math.hypot(dx, dy) - STICK_L + 2).toFixed(1)}px)`;
}
const mid = ps => ({ x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length });
const unit = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1; return { x: dx / d, y: dy / d }; };
const along = (p, u, d) => ({ x: p.x + u.x * d, y: p.y + u.y * d });

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  injectLiveCss();
  let table = { point: null, bets: [] };    // what the server says is on the felt
  let pending = [];                          // new wagers waiting for the next roll
  const lastBets = { out: [], on: [] };      // what Rebet repeats: the last new bets coming out, and with a point on
  let rolls = [];
  let hand = 0;                              // how many rolls this shooter has made
  let busy = false;
  let lost = null;                           // the bets of a roll that got no answer (it may have gone in)
  let newShooter = true;                     // the next roll is a new shooter's first (five dice offered)
  let lastPull = Promise.resolve();
  let puck = null;                           // {x, y, on} where the puck sits
  let fx = null, embers = null;
  // the dice: where they sit and which way up (a 5 and a 2 to start)
  let pos = HOME.map((p, i) => ({ x: p.x, y: p.y, rx: FACE_ROT[i ? 2 : 5][0], ry: FACE_ROT[i ? 2 : 5][1], rz: i ? 8 : -6 }));

  el.innerHTML = `<div class="ccr" data-testid="craps">
    <div class="ccr-pit" data-testid="craps-pit"><div class="ccr-world">
      ${BG}${WALL}
      <div class="ccr-board"><b class="ccr-shoot" data-testid="craps-shooter">New shooter</b><div class="ccr-rolls" aria-label="Last rolls"></div></div>
      <div class="ccr-stman"></div>
      <div class="ccr-railf"></div>
      <div class="ccr-call" aria-hidden="true"><b>Coming out</b><small>Pass line or don't?</small></div>
      <div class="ccr-props"></div>
      <div class="ccr-heat"></div>
      <div class="ccr-msg" data-testid="craps-result" aria-live="polite">Coming out. Pass line or don't?</div>
      <i class="ccr-rackpt"></i>
      ${[0, 1, 2].map(i => `<div class="ccr-spare">${dieHTML([3, 4, 6][i])}</div>`).join('')}
      <i class="ccr-shadow"></i><i class="ccr-shadow"></i>
      <div class="ccr-die" data-testid="craps-die-1" role="img" aria-label="Die showing 5">${cubeHTML()}</div>
      <div class="ccr-die" data-testid="craps-die-2" role="img" aria-label="Die showing 2">${cubeHTML()}</div>
      <div class="ccr-stickclip"><div class="ccr-stick">${STICK}</div></div>
      <span class="ccr-say" hidden></span>
    </div></div>
    <div class="ccr-bet"></div>
    <div class="ccr-felt"><div class="ccr-lay"></div><div class="ccr-puk" aria-hidden="true"><div class="ccr-puk-in"><b class="on">ON</b><b class="off">OFF</b></div></div></div>
    <div class="ccr-tot" data-testid="craps-total"></div>
    <div class="ccr-row">
      <button type="button" class="ccr-sm" data-act="clear" data-testid="craps-clear">Clear new bets</button>
      <button type="button" class="ccr-sm" data-act="rebet" data-testid="craps-rebet">Rebet</button>
      <button type="button" class="ccr-go" data-testid="craps-roll">Roll</button>
    </div>
    <details class="ccr-help"><summary>How it pays</summary>
      <p>Pass Line wins on 7 or 11 coming out, loses on 2, 3 or 12; then hit the point before a 7. Don't Pass is the opposite (12 pushes).
      Come and Don't Come work the same once there is a point. Odds behind the line pay true odds (2 to 1 on 4 and 10, 3 to 2 on 5 and 9,
      6 to 5 on 6 and 8): up to 3x, 4x, 5x the flat bet; lay up to 6x behind Don't. Place 4 or 10 pays 9 to 5, 5 or 9 pays 7 to 5, 6 or 8 pays 7 to 6.
      Field pays even money on 3, 4, 9, 10, 11 and double on 2 and 12. Hard 4 and 10 pay 7 to 1, hard 6 and 8 pay 9 to 1.
      Props are one roll: Any Seven 4 to 1, Any Craps 7 to 1, Yo and Ace-Deuce 15 to 1, Aces and Boxcars 30 to 1.
      Place bets, hardways and come odds are off on the come-out roll.</p></details>
    <div class="ccr-hist"></div>
    <div class="ccr-fly"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const root = $('.ccr');
  const chip = casino.betInput($('.ccr-bet'), { initial: 60, testid: 'craps-chip', rebet: false });   // a chip size, not a bet
  const pit = $('.ccr-pit'), world = $('.ccr-world');
  const lay = $('.ccr-lay'), props = $('.ccr-props'), msg = $('.ccr-msg'), rollBtn = $('.ccr-go');
  const dice = [...el.querySelectorAll('.ccr-die')], shadows = [...el.querySelectorAll('.ccr-shadow')], spares = [...el.querySelectorAll('.ccr-spare')];
  const stick = $('.ccr-stick'), wallEl = $('.ccr-wallr'), callEl = $('.ccr-call'), puckEl = $('.ccr-puk'), puckIn = $('.ccr-puk-in');
  const hist = historyPanel($('.ccr-hist'), casino, 'craps', { testid: 'craps-history' });

  // the world is drawn at 400 x 236 and scaled to the phone
  let k = 0.9;
  const fit = w => { if (!w) return; k = w / W; world.style.transform = `scale(${k.toFixed(4)})`; pit.style.height = `${(H * k).toFixed(1)}px`; };
  fit(pit.clientWidth);
  if (globalThis.ResizeObserver) new ResizeObserver(es => fit(es[es.length - 1].contentRect.width)).observe(pit);

  // the stickman: the blackjack roster and its shifts, with a stick instead of a shoe
  const man = dealerStage($('.ccr-stman'), $('.ccr-say'));
  man.set(dealerAt(STICK_TABLE, Date.now()));
  function call(big, sub = '', tone = '') {
    man.say(big);
    callEl.className = `ccr-call ${tone ? `t-${tone}` : ''}`;
    callEl.innerHTML = `<b>${esc(big)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
    void callEl.offsetWidth;
    callEl.classList.add('is-in');
  }

  // ---------- the dice and the stick ----------
  function place() {
    dice.forEach((d, i) => { d.style.transform = dieT(pos[i]); });
    shadows.forEach((s, i) => { s.style.transform = shadowT(pos[i]); s.style.opacity = '.5'; });
  }
  stick.style.transform = stickT(REST_TIP);
  place();
  if (globalThis.ResizeObserver) new ResizeObserver(() => placePuck()).observe(el.querySelector('.ccr-felt'));

  // Slide things with the stick: tip goes out to `grab`, then carries the items from `from` to `to`.
  function stickCarry(items, grab, drop, ms) {
    const total = ms + 320, g = (0.36 * ms) / total, dr = (0.9 * ms) / total;
    stick.style.transform = stickT(REST_TIP);
    stick.animate([{ transform: stickT(REST_TIP), easing: 'cubic-bezier(.3,.6,.3,1)' }, { transform: stickT(grab), offset: g, easing: 'cubic-bezier(.45,0,.3,1)' },
      { transform: stickT(drop), offset: dr, easing: 'ease-in' }, { transform: stickT(REST_TIP) }], { duration: total });
    for (const it of items) {
      it.el.style.transform = it.tf(it.to);
      it.el.animate([{ transform: it.tf(it.from) }, { transform: it.tf(it.from), offset: g, easing: 'cubic-bezier(.45,0,.3,1)' },
        { transform: it.tf(it.to), offset: dr }, { transform: it.tf(it.to) }], { duration: total });
      if (it.sh) {
        it.sh.style.transform = shadowT(it.to);
        it.sh.animate([{ transform: shadowT(it.from) }, { transform: shadowT(it.from), offset: g, easing: 'cubic-bezier(.45,0,.3,1)' },
          { transform: shadowT(it.to), offset: dr }, { transform: shadowT(it.to) }], { duration: total });
      }
    }
    man.deal([0, g * total]);
    SFX.stick(g * total / 1000, (dr - g) * total);
    return sleep(Math.round(dr * total));
  }

  // The stick pushes the two dice over to the shooter.
  function pushOut() {
    const to = SHOOT.map((s, i) => ({ ...pos[i], x: s.x, y: s.y, rz: pos[i].rz + (i ? 14 : -10) }));
    const u = unit(mid(pos), mid(to));
    const p = stickCarry(dice.map((d, i) => ({ el: d, sh: shadows[i], from: pos[i], to: to[i], tf: dieT })), along(mid(pos), u, -16), along(mid(to), u, -16), 560);
    pos = to;
    return p;
  }

  // A new shooter: five dice pushed over from the bowl, the shooter keeps two, the stick takes three back.
  async function offerFive() {
    const fromS = [0, 1, 2].map(i => ({ x: BOWL.x - 8 + i * 8, y: BOWL.y - 2 + (i % 2) * 4, rz: i * 20 }));
    const toS = [OFFER[0], OFFER[2], OFFER[4]].map((p, i) => ({ ...p, rz: [-12, 8, 20][i] }));
    const to = [OFFER[1], OFFER[3]].map((p, i) => ({ ...pos[i], ...p, rz: i ? 10 : -6 }));
    spares.forEach(s => { s.style.opacity = '1'; });
    const items = [...dice.map((d, i) => ({ el: d, sh: shadows[i], from: pos[i], to: to[i], tf: dieT })),
      ...spares.map((s, i) => ({ el: s, from: fromS[i], to: toS[i], tf: flatT }))];
    const u = unit(mid([BOWL, ...pos]), mid(to));
    await stickCarry(items, along(mid([BOWL, ...pos]), u, -18), along(mid(to), u, -18), 640);
    pos = to;
    // the shooter picks two
    dice.forEach((d, i) => d.animate([{ transform: dieT(pos[i]) }, { transform: dieT(pos[i], 1.28), offset: 0.5 }, { transform: dieT(pos[i], 1.12) }],
      { duration: 360, delay: i * 120, easing: 'ease-out' }));
    await sleep(420);
    // three go back in the bowl (the stick takes them while the dice fly)
    spares.forEach((s, i) => {
      s.animate([{ transform: flatT(toS[i]), opacity: 1 }, { transform: flatT(toS[i]), opacity: 1, offset: 0.3 }, { transform: flatT(fromS[i]), opacity: 1, offset: 0.85 }, { transform: flatT(fromS[i]), opacity: 0 }],
        { duration: 900, easing: 'ease-in-out' });
      s.style.opacity = '0';
    });
    stick.animate([{ transform: stickT(REST_TIP) }, { transform: stickT(along(toS[2], { x: 1, y: 0 }, 14)), offset: 0.3 }, { transform: stickT(along(BOWL, { x: 1, y: 0.6 }, 22)), offset: 0.85 }, { transform: stickT(REST_TIP) }],
      { duration: 1100, easing: 'ease-in-out' });
  }

  // The throw: the server's dice, flying the length of the table into the pyramids and back.
  async function throwDice(d) {
    const plan = planThrow((Math.random() * 1e9) | 0, d);
    const n = plan.frames.length;
    const lift = 0.1;   // the first tenth: from the felt into the shooter's hand
    dice.forEach((die, i) => {
      const kf = [{ transform: dieT(pos[i]), offset: 0 }];
      plan.frames.forEach((f, j) => kf.push({ transform: dieT(f[i], 1 + f[i].z / 80), offset: lift + (1 - lift) * (j / (n - 1)) }));
      const fin = plan.frames[n - 1][i];
      die.style.transform = dieT(fin);
      die.animate(kf, { duration: plan.ms / (1 - lift), easing: 'linear' });
      const sk = [{ transform: shadowT(pos[i]), opacity: 0.5, offset: 0 }];
      plan.frames.forEach((f, j) => sk.push({ transform: shadowT(f[i], f[i].z), opacity: Math.max(0.12, 0.5 - f[i].z / 120), offset: lift + (1 - lift) * (j / (n - 1)) }));
      shadows[i].style.transform = shadowT(fin);
      shadows[i].animate(sk, { duration: plan.ms / (1 - lift), easing: 'linear' });
      die.setAttribute('aria-label', `Die showing ${d[i]}`);
      die.dataset.face = String(d[i]);
    });
    const pre = plan.ms / (1 - lift) * lift;
    wallEl.animate([{ transform: 'none' }, { transform: 'translateX(1.6px) scaleX(.9)', offset: 0.25 }, { transform: 'translateX(-.6px)', offset: 0.6 }, { transform: 'none' }],
      { duration: 220, delay: pre + plan.wallMs, easing: 'ease-out' });
    for (const [t, s] of plan.hits) (s > 1 ? SFX.wall((pre + t) / 1000) : SFX.felt((pre + t) / 1000, s));
    SFX.felt((pre + plan.ms - 60) / 1000, 0.3);
    pos = plan.frames[n - 1].map(f => ({ x: f.x, y: f.y, rx: f.rx, ry: f.ry, rz: f.rz }));
    await sleep(Math.round(pre + plan.ms));
  }

  // After the call, the stick hooks the dice and brings them back.
  function pullHome() {
    const to = HOME.map((h, i) => ({ ...pos[i], x: h.x, y: h.y }));
    const u = unit(mid(pos), mid(to));
    const p = stickCarry(dice.map((d, i) => ({ el: d, sh: shadows[i], from: pos[i], to: to[i], tf: dieT })), along(mid(pos), u, -18), along(mid(to), u, -18), 820);
    pos = to;
    return p.then(() => sleep(340));
  }

  // ---------- the felt ----------
  // The felt with pending bets applied (so validation sees both).
  function projected() {
    let t = { point: table.point, bets: table.bets.map(b => ({ ...b })) };
    for (const w of pending) t = addBet(t, w);
    return t;
  }

  const chipsFor = (k, n) => {
    const out = [];
    for (const b of table.bets) if (b.k === k && (b.n ?? null) === (n ?? null)) {
      out.push(`<span class="ccr-chip">${short(b.a)}</span>`);
      if (b.o) out.push(`<span class="ccr-chip odds" title="odds">${short(b.o)}</span>`);
    }
    const p = pending.filter(w => w.kind === k && (w.num ?? null) === (n ?? null)).reduce((a, w) => a + w.amount, 0);
    if (p) out.push(`<span class="ccr-chip new" title="goes down on the next roll">+${short(p)}</span>`);
    const po = pending.filter(w => w.kind === 'odds' && w.target === k && (w.num ?? null) === (n ?? null)).reduce((a, w) => a + w.amount, 0);
    if (po) out.push(`<span class="ccr-chip new odds">+${short(po)}</span>`);
    return out.join(' ');
  };

  function paint() {
    const pt = table.point;
    const comeOn = n => table.bets.filter(b => (b.k === 'come' || b.k === 'dcome') && b.n === n);
    lay.innerHTML = `
      <div class="ccr-pts">${POINTS.map(n => `<div class="ccr-box ${pt === n ? 'on' : ''}" data-bet="place" data-num="${n}" data-testid="craps-place-${n}" role="button" tabindex="0">
        ${n === 6 ? 'SIX' : n === 9 ? 'NINE' : n}<small>place ${PLACE[n][0]}:${PLACE[n][1]}</small>
        ${chipsFor('place', n)}${table.bets.some(b => b.k === 'place' && b.n === n) ? `<button type="button" class="ccr-x" data-down="place" data-num="${n}" aria-label="Take down place ${n}">x</button>` : ''}
        ${comeOn(n).map(b => `<div><small>${b.k === 'come' ? 'come' : "don't come"}</small>${chipsFor(b.k, n)}
          <button type="button" class="ccr-oddsbtn" data-odds="${b.k}" data-num="${n}">odds</button>
          ${b.o ? `<button type="button" class="ccr-x" data-down="${b.k}_odds" data-num="${n}" aria-label="Take odds down">x</button>` : ''}</div>`).join('')}
      </div>`).join('')}</div>
      <div class="ccr-two">
        <div class="ccr-box ccr-wide" data-bet="come" data-testid="craps-come" role="button" tabindex="0">Come ${chipsFor('come', null)}</div>
        <div class="ccr-box ccr-wide" data-bet="dcome" data-testid="craps-dcome" role="button" tabindex="0">Don't Come ${chipsFor('dcome', null)}</div>
      </div>
      <div class="ccr-box ccr-wide ccr-field" data-bet="field" data-testid="craps-field" role="button" tabindex="0">Field 2 · 3 · 4 · 9 · 10 · 11 · 12 (2 and 12 pay double) ${chipsFor('field', null)}</div>
      <div class="ccr-two">
        <div class="ccr-box ccr-wide" data-bet="dont" data-testid="craps-dont" role="button" tabindex="0">Don't Pass ${chipsFor('dont', null)}
          ${pt && table.bets.some(b => b.k === 'dont') ? `<button type="button" class="ccr-oddsbtn" data-odds="dont">lay odds</button>` : ''}
          ${table.bets.some(b => b.k === 'dont' && b.o) ? `<button type="button" class="ccr-x" data-down="dont_odds" aria-label="Take odds down">x</button>` : ''}</div>
        <div class="ccr-box ccr-wide" data-bet="pass" data-testid="craps-pass" role="button" tabindex="0">Pass Line ${chipsFor('pass', null)}
          ${pt && table.bets.some(b => b.k === 'pass') ? `<button type="button" class="ccr-oddsbtn" data-odds="pass" data-testid="craps-pass-odds">odds</button>` : ''}
          ${table.bets.some(b => b.k === 'pass' && b.o) ? `<button type="button" class="ccr-x" data-down="pass_odds" aria-label="Take odds down">x</button>` : ''}</div>
      </div>`;
    // the center proposition box, in front of the stickman
    props.innerHTML = `<div class="ccr-hw">${[4, 6, 8, 10].map(n => `<div class="ccr-box" data-bet="hard" data-num="${n}" data-testid="craps-hard-${n}" role="button" tabindex="0" aria-label="Hard ${n}, ${HARD[n][0]} to 1">
        ${mini(n / 2)}${mini(n / 2)}<small>${HARD[n][0]} to 1</small>${chipsFor('hard', n)}${table.bets.some(b => b.k === 'hard' && b.n === n) ? `<button type="button" class="ccr-x" data-down="hard" data-num="${n}" aria-label="Take down hard ${n}">x</button>` : ''}</div>`).join('')}</div>
      <div class="ccr-pr">${Object.entries(PROPS).map(([k, p]) => `<div class="ccr-box" data-bet="${k}" data-testid="craps-${k}" role="button" tabindex="0" aria-label="${esc(p.name)}, ${p.pays} to 1">
        ${PROP_ART[k]}<small>${p.pays} to 1</small>${chipsFor(k, null)}</div>`).join('')}</div>`;
    for (const host of [lay, props]) {
      host.querySelectorAll('[data-bet]').forEach(b => {
        const go = e => { if (e.target.closest('button')) return; bet(b.dataset.bet, b.dataset.num ? Number(b.dataset.num) : null); };
        b.addEventListener('click', go);
        b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
      });
      host.querySelectorAll('[data-odds]').forEach(b => b.addEventListener('click', () => odds(b.dataset.odds, b.dataset.num ? Number(b.dataset.num) : null)));
      host.querySelectorAll('[data-down]').forEach(b => b.addEventListener('click', () => takeDown(b.dataset.down, b.dataset.num ? Number(b.dataset.num) : null)));
    }
    const riding = table.bets.reduce((a, b) => a + b.a + (b.o || 0), 0);
    const newer = pending.reduce((a, w) => a + w.amount, 0);
    $('.ccr-tot').textContent = `${fmt(riding)} on the felt${newer ? `, ${fmt(newer)} going down on the next roll` : ''}${pt ? `. Point is ${pt}` : '. Coming out'}`;
    board();
    placePuck();
  }

  // The marker board: the last rolls and how long this shooter has had the dice.
  function board() {
    $('.ccr-rolls').innerHTML = rolls.slice(-8).map(d => { const s = d[0] + d[1]; return `<span class="${s === 7 ? 'seven' : ''}">${s}</span>`; }).join('');
    const n = hand, hot = n >= 8;
    $('.ccr-shoot').textContent = !n ? 'New shooter' : hot ? `Hot hand · ${n} rolls` : `Shooter · ${n} roll${n === 1 ? '' : 's'}`;
    pit.classList.toggle('is-hot', hot);
    if (hot && !embers && !reduced()) {
      fx = fx || new FX(pit, { z: 6, max: 160 });
      embers = fx.emit('ember', () => ({ x: 0, y: pit.clientHeight - 10, w: pit.clientWidth, h: 4 }), { rate: 7, life: 2.4 });
    } else if (!hot && embers) { embers.stop(); embers = null; }
  }

  // The puck: OFF (black) on the Don't Come bar, ON (white) on the point. It flips as it moves.
  function placePuck() {
    const f = el.querySelector('.ccr-felt').getBoundingClientRect();
    if (!f.width) return;
    const on = table.point != null;
    const box = on ? lay.querySelector(`[data-bet="place"][data-num="${table.point}"]`) : lay.querySelector('[data-bet="dcome"]');
    if (!box) return;
    const r = box.getBoundingClientRect();
    const to = on ? { x: r.left - f.left + r.width / 2, y: r.top - f.top + 2, on } : { x: r.right - f.left - 16, y: r.top - f.top + 3, on };
    const move = `translate3d(${to.x.toFixed(1)}px,${to.y.toFixed(1)}px,0)`;
    const turn = on ? 'rotateY(0deg)' : 'rotateY(180deg)';
    if (puck && puck.on !== on && !reduced()) {
      const from = `translate3d(${puck.x.toFixed(1)}px,${puck.y.toFixed(1)}px,0)`;
      const lift = `translate3d(${((puck.x + to.x) / 2).toFixed(1)}px,${(Math.min(puck.y, to.y) - 18).toFixed(1)}px,0) scale(1.4)`;
      puckEl.animate([{ transform: from }, { transform: lift, offset: 0.5 }, { transform: move }], { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)' });
      puckIn.animate([{ transform: puck.on ? 'rotateY(0deg)' : 'rotateY(180deg)' }, { transform: puck.on ? 'rotateY(180deg)' : 'rotateY(360deg)' }], { duration: 620, easing: 'ease-in-out' });
      SFX.chips(0.58, 1);
    }
    puckEl.style.transform = move;
    puckEl.style.opacity = '1';
    puckIn.style.transform = turn;
    puck = to;
  }

  // ---------- the base dealers: take the losers, pay the winners ----------
  const fly = $('.ccr-fly');
  const at = node => { const a = node.getBoundingClientRect(), b = root.getBoundingClientRect(); return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 }; };
  function boxFor(r) {
    const n = r.n == null ? null : Number(r.n);
    if (r.k === 'place' || ((r.k === 'come' || r.k === 'dcome') && n)) return el.querySelector(`[data-bet="place"][data-num="${n}"]`);
    if (r.k === 'hard') return el.querySelector(`[data-bet="hard"][data-num="${n}"]`);
    return el.querySelector(`[data-bet="${r.k}"]`);
  }
  function flyStack(amount, from, to, { delay = 0, label = '', stay = 0, ms = 560 } = {}) {
    const html = chipStack(amount);
    if (!html) return Promise.resolve();
    const d = document.createElement('div');
    d.className = 'ccr-fc';
    d.style.left = `${to.x}px`; d.style.top = `${to.y}px`;
    d.innerHTML = html + (label ? `<b>${esc(label)}</b>` : '');
    fly.appendChild(d);
    return flyArc(d, { dx: from.x - to.x, dy: from.y - to.y, lift: 36, spin: 0, scale: 0.85, ms, delay }).then(() => {
      if (!stay) { d.remove(); return; }
      setTimeout(() => d.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px)' }], { duration: 400, fill: 'forwards' }).finished.catch(() => {}).then(() => d.remove()), stay);
    });
  }
  function settleChips(res, beforeBets) {
    if (reduced()) return Promise.resolve();
    const bank = at($('.ccr-rackpt'));
    const jobs = [];
    let i = 0;
    for (const r of res.filter(x => x.result === 'lose')) {
      const b = boxFor(r);
      if (!b) continue;
      jobs.push(flyStack(Number(r.stake), at(b), bank, { delay: i * 70, ms: 480 }));
      SFX.chips(i * 0.07 + 0.42, 3);
      i++;
    }
    let j = 0;
    const payAt = i ? 520 : 120;
    for (const r of res.filter(x => x.result === 'win')) {
      const b = boxFor(r);
      const won = Number(r.ret) - Number(r.stake);
      if (!b || won <= 0) continue;
      const p = at(b);
      jobs.push(flyStack(won, bank, { x: p.x + 14, y: p.y - 4 }, { delay: payAt + j * 90, label: `+${short(won)}`, stay: 1500 }));
      SFX.chips((payAt + j * 90 + 480) / 1000, 4);
      j++;
    }
    // a come bet travels to its number
    for (const b of table.bets) {
      if ((b.k !== 'come' && b.k !== 'dcome') || b.n == null) continue;
      if (beforeBets.some(x => x.k === b.k && x.n === b.n)) continue;
      const from = el.querySelector(`[data-bet="${b.k}"]`), to = el.querySelector(`[data-bet="place"][data-num="${b.n}"]`);
      if (from && to) jobs.push(flyStack(b.a, at(from), at(to), { delay: 200, ms: 620 }));
    }
    return Promise.all(jobs).then(() => {});
  }

  // ---------- betting ----------
  function tryAdd(w) {
    try { addBet(projected(), w); } catch (e) { casino.toast(e.message.replace(/^./, c => c.toUpperCase()) + '.'); return false; }
    pending = mergeWager(pending, w);
    unlock();
    if (soundEnabled()) scheduleClick(0, 0.6, 0);
    paint();
    return true;
  }

  function bet(kind, num) {
    if (busy) return;
    let amount = chip.value;
    if (!Number.isInteger(amount) || amount < 1) { casino.toast('Pick a chip amount first.'); return; }
    if (kind === 'place') {
      amount = fitAmount('place', num, amount, casino.minBet?.());
      if (amount < 1) { casino.toast(`Place the ${num} in multiples of ${multipleFor(PLACE, num)}.`); return; }
    }
    tryAdd({ kind, amount, ...(num != null ? { num } : {}) });
  }

  function odds(target, num) {
    if (busy) return;
    const t = projected();
    const b = t.bets.find(x => x.k === target && (target === 'pass' || target === 'dont' ? true : x.n === num));
    if (!b) return;
    const pt = target === 'pass' || target === 'dont' ? t.point : b.n;
    const room = oddsRoom(b, pt);
    let amount = Math.min(chip.value, room);
    amount = fitAmount('odds', { lay: target === 'dont' || target === 'dcome', pt }, amount, casino.minBet?.());
    if (amount < 1) { casino.toast(room < 1 ? 'Odds are maxed out there.' : `Odds on the ${pt} go in multiples of ${multipleFor(target === 'dont' || target === 'dcome' ? LAY_ODDS : TRUE_ODDS, pt)}.`); return; }
    tryAdd({ kind: 'odds', target, amount, ...(target === 'come' || target === 'dcome' ? { num } : {}) });
  }

  async function takeDown(kind, num) {
    if (busy) return;
    busy = true;
    try {
      const v = await casino.rpc('casino_craps_take_down', { p_kind: kind, p_num: num });
      apply(v);
      casino.setBalance(v.balance);
    } catch (e) { casino.toast(e.message); await resync(); }
    busy = false;
    paint();
  }

  function apply(v) {
    table = { point: v.point == null ? null : Number(v.point), bets: (v.bets || []).map(b => ({ k: b.k, n: b.n == null ? null : Number(b.n), a: Number(b.a), o: Number(b.o || 0) })) };
    rolls = v.rolls || [];
    hand = v.hand == null ? shooterRolls(rolls) : Number(v.hand);
    // pending bets that no longer fit (the point moved) are dropped with a note
    const keep = [];
    let t = { point: table.point, bets: table.bets };
    for (const w of pending) { try { t = addBet(t, w); keep.push(w); } catch { /* dropped */ } }
    if (keep.length < pending.length) casino.toast('Some new bets no longer fit the table and were taken back.');
    pending = keep;
  }

  // What's on the felt right now, said out loud (coming back to the table, or after an error).
  function sayPoint() {
    newShooter = !hand;
    if (table.point) { call(`The point is ${table.point}`, 'Shooter has the dice.'); msg.textContent = `Point is ${table.point}. Shooter has the dice.`; }
    else msg.textContent = "Coming out. Pass line or don't?";
  }

  // Something failed: show the table the server has. A roll whose answer got lost may have gone in all the
  // same (the list of rolls moved): its bets are down, so they must not go down again.
  // Returns true if that roll went in, false if not, null if there's still no signal.
  async function resync() {
    let v;
    try { v = await casino.rpc('casino_craps_state', {}); } catch { return null; }
    const moved = JSON.stringify(v.rolls || []) !== JSON.stringify(rolls);
    const wentIn = !!lost && moved;
    if (wentIn) pending = [];
    apply(v);
    casino.setBalance(v.balance);
    lost = null;
    if (moved) {
      sayPoint();
      const d = rolls[rolls.length - 1];
      if (d) {
        pos = HOME.map((h, i) => ({ x: h.x, y: h.y, rx: FACE_ROT[d[i]][0], ry: FACE_ROT[d[i]][1], rz: i ? 8 : -6 }));
        dice.forEach((die, i) => { die.setAttribute('aria-label', `Die showing ${d[i]}`); die.dataset.face = String(d[i]); });
        place();
      }
      if (wentIn && d) {
        msg.innerHTML = `${d[0]} + ${d[1]} = ${d[0] + d[1]}${table.point ? `. Point is ${table.point}` : ''}<small>That roll went in while the connection was out. The felt and your balance are up to date.</small>`;
        hist.refresh();
      }
    }
    paint();
    return wentIn;
  }

  // ---------- a roll ----------
  async function roll() {
    if (busy) return;
    if (chip.held) return;
    if (lost) {                               // first find out what became of the last one
      busy = true; rollBtn.disabled = true;
      const wentIn = await resync();
      busy = false; rollBtn.disabled = false;
      if (wentIn === null) { casino.toast('Still no connection. Your last roll will show here when it is back.'); return; }
      if (wentIn) return;
    }
    if (!pending.length && !table.bets.length) { casino.toast('Put a bet down first. Pass Line is the classic.'); return; }
    busy = true; rollBtn.disabled = true;
    unlock();
    await lastPull;                           // the stick is done bringing the dice back
    const motion = !reduced();
    const fresh = newShooter;
    const sent = pending.slice();
    const held = casino.hold(sent.reduce((a, w) => a + w.amount, 0));   // the new bets leave the header now; the rest waits for the dice (hold.js)
    const req = casino.rpc('casino_craps_roll', { p_bets: sent }).then(v => ({ v }), e => ({ e }));
    if (fresh) call('New shooter!', 'Five dice out. Shooter picks two.');
    else call(table.point ? 'Dice are out' : 'Coming out!', table.point ? `The point is ${table.point}. Hands up.` : 'Hands up, dice are out.');
    const prep = motion ? (fresh ? offerFive() : pushOut()) : Promise.resolve();
    const [{ v, e }] = await Promise.all([req, prep]);
    if (e) {
      held.release();
      casino.toast(e.message);
      call('No roll', 'Try that again.');
      if (motion) await (lastPull = pullHome());
      if (!/^[0-9A-Z]{5}$/.test(e.code || '')) { lost = sent; await sleep(400); }   // not a refusal from the database: no answer
      await resync();
      busy = false; rollBtn.disabled = false;
      return;
    }
    if (sent.length) lastBets[table.point ? 'on' : 'out'] = sent;
    pending = [];
    held.land(v.balance);
    try { await perform(v, motion, held); }
    finally { held.release(); busy = false; rollBtn.disabled = false; }
    hist.refresh();
    casino.roundOver();
  }

  async function perform(v, motion, held) {
    const last = v.last || {};
    const d = (last.dice || [1, 1]).map(Number);
    const ret = Number(last.ret || 0);
    if (motion) await throwDice(d);
    else {
      const plan = planThrow(7, d);
      pos = plan.frames[plan.frames.length - 1].map(f => ({ x: f.x, y: f.y, rx: f.rx, ry: f.ry, rz: f.rz }));
      dice.forEach((die, i) => { die.setAttribute('aria-label', `Die showing ${d[i]}`); die.dataset.face = String(d[i]); });
      place();
    }
    await sleep(motion ? PACE.RESULT_BEAT_MS : 80);   // the dice land, then the result
    const hadPoint = table.point;
    const before = table.bets;
    const handLen = hand + 1;
    apply(v);
    const sum = d[0] + d[1];
    const sevenOut = hadPoint != null && sum === 7;
    newShooter = sevenOut;
    const res = last.results || [];
    const won = res.filter(r => r.result === 'win');
    const head = `${d[0]} + ${d[1]} = ${sum}${d[0] === d[1] && [4, 6, 8, 10].includes(sum) ? ' (hard)' : ''}${sevenOut ? '. Seven out' : table.point ? `. Point is ${table.point}` : ''}`;
    msg.className = won.length ? 'ccr-msg won' : 'ccr-msg';
    msg.innerHTML = `${head}<small>${ret ? `Paid ${fmt(ret)} &middot; ` : ''}${res.length ? [...won, ...res.filter(r => r.result !== 'win')].map(resultLine).join(' &middot; ') : 'No decision'}</small>`;
    const c = callFor(d, hadPoint);
    if (sevenOut && handLen >= 8) call('Seven out!', `Give the shooter a hand. ${handLen} rolls.`, 'out');
    else if (!sevenOut && hand === 8 && c.tone !== 'win') call(c.big, "Shooter's on fire. Keep 'em coming.", 'win');
    else call(c.big, c.sub, c.tone);
    if (c.tone === 'out') man.react('oops'); else if (c.tone === 'win') man.react('smug');
    paint();
    const chipsDone = settleChips(res, before);
    // the crowd and the fireworks
    const madePoint = hadPoint != null && sum === hadPoint;
    if (motion && (madePoint || won.some(r => Number(r.ret) - Number(r.stake) >= 10 * Math.max(1, Number(r.stake))))) {
      fx = fx || new FX(pit, { z: 6, max: 260 });
      const m = mid(pos);
      if (madePoint) celebrate(fx, m.x * k, m.y * k, { coins: 0, confetti: 36, sparks: 28, ring: true });
      else fx.burst('spark', m.x * k, m.y * k, 26, { speed: 520, spread: Math.PI * 2 });
    }
    if (madePoint || (sevenOut && handLen >= 8)) SFX.crowd(0.05, pit.classList.contains('is-hot') || handLen >= 8 ? 1.4 : 1);
    else if (sevenOut) SFX.groan(0.05);
    if (won.some(r => Number(r.ret) - Number(r.stake) >= 15 * Math.max(1, Number(r.stake))) && soundEnabled()) fanfare();
    if (sevenOut && res.some(r => r.result === 'lose') && Math.random() < 0.4) casino.say(quip(SEVEN_OUT));
    lastPull = motion ? sleep(900).then(pullHome) : Promise.resolve();
    await Promise.all([balanceAfterResult(held), chipsDone]);   // the header moves after the result is up
    // a stick change happens between rolls, for everyone at once
    const nowMan = dealerAt(STICK_TABLE, Date.now());
    if (nowMan !== man.id) {
      const was = man.id;
      man.set(nowMan, { handoff: true });
      setTimeout(() => call('Stick change', `${DEALERS[was] ? DEALERS[was].name : 'The stickman'} is on break. ${DEALERS[nowMan].name} has the stick.`), 1400);
    }
  }

  $('[data-act="clear"]').addEventListener('click', () => { if (!busy) { pending = []; paint(); } });
  $('[data-act="rebet"]').addEventListener('click', () => {
    if (busy) return;
    const next = rebetWagers(table, lastBets[table.point ? 'on' : 'out']);
    if (!next.length) { casino.toast(table.point ? 'No bets to repeat with a point on.' : 'Nothing to rebet yet.'); return; }
    pending = next;
    paint();
  });
  rollBtn.addEventListener('click', roll);
  paint();
  casino.rpc('casino_craps_state', {}).then(v => {
    apply(v);
    casino.setBalance(v.balance);
    paint();
    sayPoint();
  }).catch(e => casino.toast(e.message));
}
