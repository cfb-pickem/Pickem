// js/casino/palace.js: THE $100 MILLION CLUB (Charlie, 2026-12-26). Loaded only for somebody with ten million or more.
//
// Open while wallet + felt is 100,000,000 or more; Postgres owns the door, the number on the plaque, the 1,000,000 minimum and the
// missing max (20261229004000), and the odds are the ones everybody gets. This is everything around it:
//   * past the rope: the $10 Million Club (and anybody with ten million on the main floor) sees the gates, who's in, and what they bet,
//   * the arrival: trumpets, the gates, the carpet, Picky on his knees, a plaque with a number that's theirs for good,
//   * the room: a marble hall, Picky in a powdered wig as host and dealer, purple velvet, space programs lifting off on a win,
//   * Picky's lines: royalty up here, lunch money down in the $10 Million Club (palaceLines.js). "Enough, Picky" turns those off.
// Reduced motion: still pictures. Off: tools/casino/friends.sh off club100.
import { CLUBS, worth } from './clubs.js';
import { TEASE, ROYAL, draw } from './palaceLines.js';
import { travel, land } from './travel.js';
import { till } from './hold.js';
import { LADDER } from './ladder.js';
import { ranks } from './rank.js';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NAME = 'The $100 Million Club', HUSH = 'cz-tease-off';
const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };

// ---------- pictures
const BALL = '<ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.500"/><ellipse cx="42" cy="28" rx="18" ry="6" fill="#a7622a" opacity=".55"/><path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/><rect x="56" y="35" width="8" height="11" rx="1.500" fill="#f5efe4"/><path d="M52 38.500h16M52 42.500h16" stroke="#f5efe4" stroke-width="1.800" stroke-linecap="round"/>';
// the powdered wig: rolls down both sides, a bow at the back
const WIG = `<g fill="#f4f2f7" stroke="#8d879c" stroke-width="1.600"><path d="M22 26Q24-10 60-11Q96-10 98 26Q80 6 60 6Q40 6 22 26z"/><rect x="8" y="22" width="19" height="9" rx="4.500"/><rect x="6" y="32" width="19" height="9" rx="4.500"/><rect x="8" y="42" width="18" height="9" rx="4.500"/><rect x="93" y="22" width="19" height="9" rx="4.500"/><rect x="95" y="32" width="19" height="9" rx="4.500"/><rect x="94" y="42" width="18" height="9" rx="4.500"/></g><path d="M34 2q10-8 24-8M66-6q12 1 20 9" stroke="#c9c5d6" stroke-width="1.500" fill="none"/>`;
const FACE = '<circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/><path d="M42 23.500a6 6 0 0 1 12 0zM66 23.500a6 6 0 0 1 12 0z" fill="#7a3f16"/><circle cx="49" cy="28" r="2.500" fill="#111"/><circle cx="73" cy="28" r="2.500" fill="#111"/><path d="M50 53Q60 60 70 53" fill="none" stroke="#2a1708" stroke-width="2.400" stroke-linecap="round"/>';
const COAT = '<path d="M34 64Q60 78 86 64L96 118H24z" fill="#4b2a78" stroke="#1d1030" stroke-width="2.500" stroke-linejoin="round"/><path d="M60 70v48" stroke="#d9d6e3" stroke-width="2"/><g fill="#e6e4ec" stroke="#8d879c" stroke-width="1"><circle cx="54" cy="84" r="2.400"/><circle cx="54" cy="96" r="2.400"/><circle cx="54" cy="108" r="2.400"/><circle cx="66" cy="84" r="2.400"/><circle cx="66" cy="96" r="2.400"/><circle cx="66" cy="108" r="2.400"/></g><path d="M46 66l14 4 14-4-4 15-10-6-10 6z" fill="#fbfafd" stroke="#8d879c" stroke-width="1.400" stroke-linejoin="round"/>';
const HOST = `<g>${COAT}<g>${BALL}${FACE}${WIG}</g></g>`;
/** The hall: columns to a far window, the moon in it, a runner down the middle and the chair. */
const hall = (id, w = 390, h = 250, extra = '') => {
  const cx = w / 2, vy = h * .42, col = (x, s) => `<g transform="translate(${x} ${vy}) scale(${s})"><path d="M-13-92h26v184h-26z" fill="url(#${id}m)"/><path d="M-7-88v176M0-88v176M7-88v176" stroke="#a9a4ba" stroke-width="1.400" opacity=".7"/><path d="M-19-104h38l-5 14h-28zM-19 104h38l-5-14h-28z" fill="#f4f2f7" stroke="#8d879c" stroke-width="1.200"/></g>`;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true"><defs>
    <linearGradient id="${id}m" x1="0" x2="1"><stop offset="0" stop-color="#8f8aa3"/><stop offset=".35" stop-color="#f1eff6"/><stop offset=".7" stop-color="#d2cedd"/><stop offset="1" stop-color="#77728c"/></linearGradient>
    <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4d4760"/><stop offset="1" stop-color="#cbc7d6"/></linearGradient>
    <linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1033"/><stop offset="1" stop-color="#3f3a78"/></linearGradient></defs>
    <path d="M0 0h${w}v${h}H0z" fill="#1b1730"/><path d="M0 0L${cx - 46} ${vy - 60}h92L${w} 0z" fill="#262040"/>
    <path d="M${cx - 34} ${vy + 42}V${vy - 34}a34 34 0 0 1 68 0v76z" fill="url(#${id}s)" stroke="#d9d6e3" stroke-width="3"/><circle cx="${cx + 7}" cy="${vy - 26}" r="17" fill="#f4f2fa"/><circle cx="${cx + 1}" cy="${vy - 31}" r="3.500" fill="#d3cfdf"/><circle cx="${cx + 11}" cy="${vy - 19}" r="4.500" fill="#d3cfdf"/>
    <path d="M${cx} ${vy - 67}v109M${cx - 34} ${vy - 4}h68" stroke="#d9d6e3" stroke-width="2"/><g fill="#fff"><circle cx="${cx - 22}" cy="${vy - 38}" r="1"/><circle cx="${cx - 14}" cy="${vy - 16}" r="1.200"/><circle cx="${cx + 26}" cy="${vy - 12}" r="1"/><circle cx="${cx - 24}" cy="${vy + 14}" r="1"/><circle cx="${cx + 16}" cy="${vy + 18}" r="1.200"/></g>
    <path d="M${cx - 50} ${vy + 42}h100L${w + 40} ${h}H-40z" fill="url(#${id}f)"/><path d="M${cx - 30} ${vy + 42}L${-10} ${h}M${cx + 30} ${vy + 42}L${w + 10} ${h}M-40 ${h - 34}H${w + 40}M0 ${h - 62}H${w}" stroke="#8d879c" stroke-width="1" opacity=".55"/>
    <path d="M${cx - 13} ${vy + 42}h26l${w * .2} ${h - vy}H${cx - 13 - w * .2}z" fill="#5a2f92"/><path d="M${cx - 10} ${vy + 42}L${cx - 6 - w * .2} ${h}M${cx + 10} ${vy + 42}L${cx + 6 + w * .2} ${h}" stroke="#e6e4ec" stroke-width="2.200"/>
    <g transform="translate(${cx} ${vy + 34})"><path d="M-15 8V-30q15-15 30 0V8z" fill="#6b3aa8" stroke="#e6e4ec" stroke-width="3"/><path d="M-20 8h40v7h-40z" fill="#4b2a78" stroke="#e6e4ec" stroke-width="2"/><circle cx="-15" cy="-31" r="3.500" fill="#f4f2f7"/><circle cx="15" cy="-31" r="3.500" fill="#f4f2f7"/></g>
    ${col(cx - 72, .72)}${col(cx + 72, .72)}${col(cx - 116, .98)}${col(cx + 116, .98)}${col(cx - 178, 1.4)}${col(cx + 178, 1.4)}${extra}</svg>`;
};
const herald = flip => `<svg viewBox="0 -14 200 140" width="100%" height="100%" aria-hidden="true">${HOST}<g stroke="#23222b" stroke-width="2" stroke-linejoin="round"><path d="M74 50h84l24-17v44l-24-17H74z" fill="#d9d6e3"/><path d="M106 59h40v36l-20-9-20 9z" fill="#6b3aa8"/></g><text transform="translate(126 80)${flip ? ' scale(-1 1)' : ''}" text-anchor="middle" font-family="Oswald,sans-serif" font-size="15" font-weight="700" fill="#f4f2f7">100</text><path d="M84 92Q100 88 98 66" stroke="#f5efe4" stroke-width="9" fill="none" stroke-linecap="round"/></svg>`;
// down on one knee, hand on his heart
const bowing = `<svg viewBox="-6 -20 150 150" width="100%" height="100%" aria-hidden="true"><path d="M22 116q26-16 60-8l34 14H18z" fill="#2b1647" stroke="#1d1030" stroke-width="2.500" stroke-linejoin="round"/><path d="M96 98q26-4 30 24h-26z" fill="#f4f2f7" stroke="#8d879c" stroke-width="2" stroke-linejoin="round"/><g transform="rotate(13 60 80)">${HOST}</g><path d="M92 84Q84 100 62 92" stroke="#1d1030" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M92 84Q84 100 62 92" stroke="#4b2a78" stroke-width="10" fill="none" stroke-linecap="round"/><circle cx="62" cy="92" r="7" fill="#f5efe4" stroke="#8d879c" stroke-width="1.500"/></svg>`;
const ROPE = '<svg class="cpl-rope" viewBox="0 0 390 60" preserveAspectRatio="none" aria-hidden="true"><path d="M30 14Q112 62 195 14Q278 62 360 14" fill="none" stroke="#3d0a1a" stroke-width="11"/><path d="M30 13Q112 61 195 13Q278 61 360 13" fill="none" stroke="#8a1c36" stroke-width="7"/><g fill="#d9d6e3" stroke="#6f6a80" stroke-width="1.500"><path d="M26 12h8v48h-8zM191 12h8v48h-8zM356 12h8v48h-8z"/><circle cx="30" cy="9" r="7"/><circle cx="195" cy="9" r="7"/><circle cx="360" cy="9" r="7"/></g></svg>';
const tray = `<span class="cpl-tray" aria-hidden="true">${CLUBS.club100.items.map(it => `<i title="${it.one}">${CLUBS.club100.svg[it.key]}</i>`).join('')}</span>`;

// ---------- the arrival, once in a lifetime
/** Trumpets, gates, carpet, Picky, the plaque. A tap goes to the plaque; its button ends it. first: nobody was here before. */
export function arrival({ name, no, first }) {
  css();
  return new Promise(done => {
    const el = document.createElement('div'), who = esc(name || 'Moneybags');
    el.className = `cpl-arr cv-cine${still() ? ' is-end' : ''}`; el.dataset.testid = 'casino-palace-arrival';
    for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-label', NAME]]) el.setAttribute(k, v);
    const gate = s => `<i class="cpl-gate ${s}"></i>`;
    el.innerHTML = `<div class="cpl-hall">${hall('cplA', 390, 700)}</div><i class="cpl-dark"></i>${gate('l')}${gate('r')}<b class="cpl-seal">100</b>
      <span class="cpl-her l">${herald()}</span><span class="cpl-her r">${herald(true)}</span>
      <div class="cpl-bow">${bowing}</div>
      <p class="cpl-bub">${first ? `Your Excellency ${who}. You're the first one ever. We built all of this and honestly thought nobody was coming.`
    : `Your Excellency ${who}. I've never been this polite to anybody. Please don't tell the ten million people.`}</p>
      <div class="cpl-plaque" data-testid="casino-palace-plaque"><small>${NAME}</small>${no ? `<b>Member No. ${fmt(no)}</b>` : '<b>Member</b>'}<em>${who}</em>
        <span>${first ? 'The first. Nobody can ever take that one.' : 'Engraved tonight. It stays up whatever the cards do.'}</span><button type="button" data-testid="casino-palace-ok">Take your seat</button></div>`;
    document.body.appendChild(el);
    const end = () => { if (el.classList.contains('is-end')) return; el.classList.add('is-end'); el.querySelector('button').focus({ preventScroll: true }); };
    const t = setTimeout(end, still() ? 0 : 6200);
    el.addEventListener('click', e => { if (e.target.closest('button')) { clearTimeout(t); el.remove(); done(); } else end(); });
    el.addEventListener('keydown', e => { if (e.key === 'Tab') e.preventDefault(); });
    if (still()) el.querySelector('button').focus({ preventScroll: true });
  });
}
async function goIn(casino, btn, c, from) {
  btn.disabled = true;
  const open = () => casino.rpc('casino_room', { p_room: 'club100' });
  try {
    if (c.been) { await travel(from, 'club100', open); return; }
    const r = await open(), k = r.diamond.club100;
    await arrival({ name: r.diamond.vip?.last_name, no: k.no, first: k.no === 1 });
    land(from === 'main' ? 'main' : from, 'club100');
  } catch (e) {
    btn.disabled = false;
    casino.toast(/finish your hand/i.test(e.message) ? 'Finish your hand first. The carpet can wait.' : /100,000,000/.test(e.message) ? 'The gates open at 100,000,000.' : 'The gates are stuck. Try again.');
  }
}

// ---------- the room
let drawn = '', was = null, latest = null, lastBal = null, sting = 0, nextLine = 0;
const members = c => (c.members || []).map(m => `No. ${m.no} ${esc(m.name)}`).join(', ');

/** Every diamond view once there's ten million or more (shell.js), and once more when there no longer is. */
export function palaceUpdate(d, casino, { settled = false } = {}) {
  css(); listen(casino);
  const c = d.club100, inside = d.room === 'club100';
  latest = { d, casino };
  document.body.classList.toggle('cz-club100', inside);
  if (was === 'club100' && !inside && settled) {
    const to = d.room === 'tenm' ? 'tenm' : 'main';
    casino.toast(to === 'tenm' ? "Under 100,000,000. We've had your things sent down to the $10 Million Club." : 'Under 100,000,000. The gates have closed, very politely.');
    setTimeout(() => land('club100', to), 2600);
  }
  was = d.room;
  const bar = document.getElementById('cz-room'), key = [d.room, ranks()?.ladder, c?.open, c?.no, c?.members?.length, ls.get(HUSH)].join('|');
  if (bar && key !== drawn) {
    drawn = key;
    document.getElementById('cz-club100-door')?.remove();
    if (inside) {
      bar.innerHTML = `<div class="cpl-in" data-testid="casino-club100-inside"><div class="cpl-pic">${hall('cplB', 390, 190, `<g transform="translate(262 72) scale(.92)">${HOST}</g>`)}</div>
        <div class="cpl-bar"><div><h2>${NAME}</h2><small>${c?.no ? `Member No. ${fmt(c.no)}. ` : ''}No max bet. The smallest is a castle (1,000,000). The cards, reels and wheels are the ones everybody gets.${ranks()?.ladder ? ` At your own blackjack table: ${LADDER.club100.rule.toLowerCase().replace('. no', ', no')}.` : ''}</small></div>
        <button type="button" class="chh-out" data-testid="casino-club100-leave">Main floor</button></div><div id="cz-club100-games" hidden></div></div>`;
      const out = bar.querySelector('.chh-out');
      out.addEventListener('click', async () => { out.disabled = true; try { await travel('club100', 'main', () => casino.rpc('casino_room', { p_room: 'main' })); } catch (e) { out.disabled = false; casino.toast('Finish your hand first.'); } });
    } else if (c) {
      const w = document.createElement('div'), poor = d.room === 'tenm', quiet = ls.get(HUSH);
      w.id = 'cz-club100-door'; w.dataset.testid = 'casino-club100-door';
      w.innerHTML = `<div class="cpl-door${c.open ? ' is-open' : ''}"><div class="cpl-pic">${hall('cplC', 390, 120)}${c.open ? '' : ROPE}${tray}</div>
        <div class="cpl-bar"><div><h2>${NAME}</h2><small>${c.open ? "The gates are open. Picky's already bowing." : 'Opens at 100,000,000. You can look.'}${c.members ? ` <span>${members(c)}</span>` : ' Nobody has ever been in.'}</small></div>
        ${c.open ? '<button type="button" class="cpl-go" data-testid="casino-club100-enter">Go in</button>' : ''}</div>
        ${poor ? `<p class="cpl-line" data-testid="casino-club100-tease"${quiet ? ' hidden' : ''}></p><button type="button" class="cpl-hush" data-testid="casino-club100-hush">${quiet ? 'Let Picky talk' : 'Enough, Picky'}</button>` : ''}</div>`;
      (document.getElementById('cz-tenm-door') || document.getElementById('cz-vip-door') || bar).after(w);
      w.querySelector('.cpl-go')?.addEventListener('click', e => goIn(casino, e.currentTarget, c, d.room || 'main'));
      w.querySelector('.cpl-hush')?.addEventListener('click', () => { ls.set(HUSH, ls.get(HUSH) ? '' : '1'); drawn = ''; nextLine = 0; palaceUpdate(latest.d, casino); });
    }
  }
  let t = document.getElementById('cz-club-terms');
  if (inside) {
    if (!t) { t = document.createElement('div'); t.id = 'cz-club-terms'; t.className = 'tm-terms is-100'; t.dataset.testid = 'casino-club100-terms'; (document.querySelector('.cpl-in .cpl-bar > div') || bar)?.append(t); }
    t.textContent = `In here you're worth ${worth('club100', casino.balance(), 2)}`;
  }
  talk();
}

/** A line now and then: three to five minutes apart, never with a round on screen, never in the ten minutes after a big loss. */
export const mayTalk = ({ now, next, sting: s, busy, hush }) => !busy && !hush && now >= next && now - s > 600000;
function talk() {
  const { d, casino } = latest, now = Date.now(), up = d.room === 'club100';
  if (!up && !(d.room === 'tenm' && d.club100)) return;
  if (!mayTalk({ now, next: nextLine, sting, busy: till.busy(), hush: !up && ls.get(HUSH) })) return;
  const line = up ? draw(ROYAL, 'cz-royal') : draw(TEASE, 'cz-tease');
  nextLine = now + 180000 + Math.random() * 120000;
  casino.say(line);
  const el = document.querySelector('.cpl-line');
  if (el) el.textContent = line;
}
/** Pure: did that move sting? A tenth of what they had, or more. */
export const stung = (before, after) => before > 0 && after < before * .9;
let on = false;
function listen(casino) {
  if (on) return;
  on = true; lastBal = casino.balance();
  document.addEventListener('casino:balance', e => {
    const n = Number(e.detail), t = document.getElementById('cz-club-terms');
    if (stung(lastBal, n)) sting = Date.now();
    if (document.body.classList.contains('cz-club100')) { if (t) t.textContent = `In here you're worth ${worth('club100', n, 2)}`; if (n > lastBal && !still()) liftoff(); }
    lastBal = n;
  });
}
// A win: space programs go up from the bottom of the page (the $10 Million Club has things falling on it).
function liftoff() {
  for (let i = 0; i < 9; i++) {
    const p = document.createElement('i');
    p.className = 'cpl-up'; p.innerHTML = CLUBS.club100.svg[i % 4 === 3 ? 'moon' : 'rocket'];
    p.style.cssText = `left:${4 + i * 11 + Math.random() * 4}vw;animation-delay:${(Math.random() * .8).toFixed(2)}s;--s:${(.8 + Math.random() * .6).toFixed(2)}`;
    document.body.appendChild(p); setTimeout(() => p.remove(), 3600);
  }
}

// ---------- styles
const MARBLE = 'linear-gradient(115deg,transparent 0 22%,rgba(120,112,145,.28) 22.4% 22.9%,transparent 23.600% 58%,rgba(120,112,145,.2) 58.3% 59%,transparent 59.6%),linear-gradient(62deg,transparent 0 40%,rgba(120,112,145,.22) 40.3% 40.8%,transparent 41.500%),#eceaf1';
const CSS = `
.cpl-in,.cpl-door{overflow:hidden;margin:0 0 .75rem;border-radius:var(--cz-r,10px);border:1px solid #b9b4c9;background:#120f1f;color:#f1eff6}
.cpl-pic{position:relative;height:clamp(150px,44vw,220px);overflow:hidden}.cpl-door .cpl-pic{height:112px}
.cpl-pic>svg:first-child{display:block}
.cpl-bar{display:flex;align-items:center;gap:.75rem;padding:.7rem .8rem;border-top:3px solid #d9d6e3}
.cpl-bar>div{flex:1 1 auto;min-width:0}.cpl-bar h2{margin:0;font:600 1.15rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#f4f2f7}
.cpl-bar small{display:block;margin-top:.25rem;font:400 .82rem/1.35 'Roboto',sans-serif;color:#cbc6da}.cpl-bar small span{color:#f1eff6}
.cpl-bar button{flex:none}.cpl-go{min-height:44px;padding:0 1rem;border:0;border-radius:var(--cz-r-sm,6px);background:#e6e4ec;color:#1b1430;font:600 .9rem 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;cursor:pointer}
.cpl-in .chh-out{border-color:#b9b4c9;color:#f1eff6}
.cpl-rope{position:absolute;left:0;right:0;bottom:-2px;width:100%;height:56px}
.cpl-tray{position:absolute;left:0;right:0;top:8px;display:flex;justify-content:space-between;padding:0 .7rem}.cpl-tray i{width:32px;height:32px}
.cpl-line{margin:0;text-align:center;padding:0 .8rem .1rem;font:500 1.02rem/1.35 'Oswald',sans-serif;color:#f1eff6;min-height:1.4rem}.cpl-line:empty{display:none}
.cpl-hush{display:block;margin:0 auto;min-height:44px;padding:0 .8rem;border:0;background:none;color:#a9a3bd;font:400 .84rem 'Roboto',sans-serif;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
body.cz-club100{background:linear-gradient(180deg,#1f1838,#0e0b1a 70%) fixed,#0e0b1a}
@media (max-width:600px){body.cz-club100 .cz-title{display:none!important}}
body.cz-club100 .cz-hero{border-color:#b9b4c9}body.cz-club100 .cz-title{color:#f1eff6}
body.cz-club100 .cz-panel{padding:.25rem;border-radius:14px;border:9px solid transparent;background:linear-gradient(#1f1738,#130e24) padding-box,${MARBLE} border-box;box-shadow:0 0 0 1px #6f6a80,0 14px 30px rgba(0,0,0,.45)}   /* the table stands in marble */
body.cz-club100 .cz-panel>*{border-radius:8px}
body.cz-club100 .cz-panel>:first-child{background:radial-gradient(ellipse at 50% 18%,#54308a,#33195c 65%,#24113f)}
body.cz-club100 .cbj{--felt:#3f2270}
body.cz-club100 :is(.cbj-table,.crl-felt,.ccr-felt){background:radial-gradient(ellipse 58% 42% at 50% 0%,rgba(255,255,255,.2),rgba(255,255,255,0) 72%),radial-gradient(ellipse at 50% 30%,#6b3fae 0%,#472579 45%,#2a1350 100%)}
body.cz-club100 .cbj-table::after{border-bottom-color:#d9d6e3;box-shadow:0 2px 0 #8d879c,0 6px 10px rgba(0,0,0,.45)}
#cz-club-terms.is-100{margin-top:.35rem;color:#d9d6e3}
@media (max-width:430px){body.cz-club100 .cz-panel{border-width:6px;padding:0}}
body.cz-club100 .cz-tab[aria-selected="true"]{border-bottom-color:#e6e4ec}
@media (min-width:900px){body.cz-club100::before,body.cz-club100::after{content:"";position:fixed;top:0;bottom:0;width:54px;background:linear-gradient(90deg,rgba(60,54,84,.75),transparent 40%,transparent 60%,rgba(60,54,84,.8)),repeating-linear-gradient(90deg,#f1eff6 0 9px,#c3bed2 9px 12px)}body.cz-club100::before{left:10px}body.cz-club100::after{right:10px}}
.cpl-up{position:fixed;bottom:-70px;z-index:300;width:46px;height:46px;pointer-events:none;animation:cplUp 2.700s cubic-bezier(.5,0,.8,.5) both}
.cpl-arr{position:fixed;inset:0;z-index:400;display:block;overflow:hidden;background:#0e0b1a;color:#f1eff6;cursor:pointer}
.cpl-arr .cpl-hall{position:absolute;inset:0;animation:cplPush 6s ease-out both}.cpl-dark{position:absolute;inset:0;background:#0e0b1a;animation:cplOut 1.4s ease-out 2.200s both}
.cpl-gate{position:absolute;top:0;bottom:0;width:50.200%;background:linear-gradient(180deg,transparent 0 7%,#8d879c 7% 8.200%,transparent 8.200% 91%,#8d879c 91% 92.200%,transparent 92.200%),repeating-linear-gradient(90deg,#120f1f 0 15px,#6f6a80 15px 17px,#f4f2f7 17px 20px,#8d879c 20px 22px)}
.cpl-gate.l{left:0;transform-origin:0 50%;border-right:4px solid #f4f2f7;animation:cplGl 1.900s cubic-bezier(.6,0,.3,1) 1.900s both}.cpl-gate.r{right:0;transform-origin:100% 50%;border-left:4px solid #f4f2f7;animation:cplGr 1.900s cubic-bezier(.6,0,.3,1) 1.900s both}
.cpl-seal{position:absolute;left:50%;top:40%;display:grid;place-items:center;width:116px;height:116px;margin:-58px;border:5px solid #f4f2f7;border-radius:50%;background:#4b2a78;font:700 2.700rem/1 'Oswald',sans-serif;color:#f4f2f7;animation:cplSeal .5s ease-in 1.600s both}
.cpl-her{position:absolute;bottom:7%;width:min(48vw,300px);aspect-ratio:200/140}.cpl-her.l{left:-1vw;animation:cplHl .6s cubic-bezier(.2,1.200,.4,1) .2s both,cplToot .28s ease-in-out .9s 4 alternate,cplByeL .5s ease-in 3.300s forwards}
.cpl-her.r{right:-1vw}.cpl-her.r svg{transform:scaleX(-1)}.cpl-her.r{animation:cplHr .6s cubic-bezier(.2,1.200,.4,1) .35s both,cplToot .28s ease-in-out 1s 4 alternate,cplByeR .5s ease-in 3.300s forwards}
.cpl-bow{position:absolute;left:50%;bottom:7%;width:min(62vw,300px);aspect-ratio:1;margin-left:calc(min(62vw,300px)/-2);animation:cplBow .8s cubic-bezier(.2,1.100,.4,1) 3.700s both}
.cpl-bub{position:absolute;left:50%;top:12%;width:min(calc(100% - 2rem),24rem);margin:0;transform:translateX(-50%);padding:.8rem 1rem;border-radius:16px;background:#fffdf8;color:#1b1430;text-align:center;font:500 1.1rem/1.35 'Roboto',sans-serif;animation:cplFade .35s ease-out 4.300s both}
.cpl-plaque{position:absolute;left:50%;top:50%;width:min(calc(100% - 2rem),23rem);display:grid;gap:.4rem;justify-items:center;padding:1.500rem 1.200rem 1.200rem;border-radius:10px;border:3px solid #fff;outline:1px solid #6f6a80;background:${MARBLE};color:#1b1430;text-align:center;box-shadow:0 18px 44px rgba(0,0,0,.6);transform:translate(-50%,-50%);cursor:default;visibility:hidden}
.cpl-plaque small{font:500 .84rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#574f6b}.cpl-plaque b{font:700 clamp(2rem,10vw,2.700rem)/1.05 'Oswald',sans-serif}.cpl-plaque em{font:500 1.300rem/1.200 'Oswald',sans-serif;color:#4b2a78}
.cpl-plaque span{font:400 .95rem/1.4 'Roboto',sans-serif;color:#40394f}.cpl-plaque button{width:100%;min-height:52px;margin-top:.5rem;border:0;border-radius:6px;background:#4b2a78;color:#fff;font:600 1.05rem 'Oswald',sans-serif;letter-spacing:.05em;cursor:pointer}.cpl-plaque button:focus-visible{outline:3px solid #1b1430;outline-offset:2px}
.cpl-arr.is-end :is(.cpl-hall,.cpl-dark,.cpl-gate,.cpl-seal,.cpl-her,.cpl-bow,.cpl-bub){animation:none}.cpl-arr.is-end :is(.cpl-dark,.cpl-gate,.cpl-seal,.cpl-her){display:none}
.cpl-arr.is-end .cpl-bub{top:4%}.cpl-arr.is-end .cpl-bow{bottom:-1%;width:min(48vw,240px);margin-left:calc(min(48vw,240px)/-2)}.cpl-arr.is-end .cpl-plaque{visibility:visible;top:48%;animation:cplCard .45s cubic-bezier(.2,1.100,.4,1) both}
@keyframes cplPush{from{transform:scale(1)}to{transform:scale(1.100)}}@keyframes cplOut{to{opacity:0;visibility:hidden}}@keyframes cplGl{to{transform:perspective(900px) rotateY(-96deg)}}@keyframes cplGr{to{transform:perspective(900px) rotateY(96deg)}}
@keyframes cplSeal{to{transform:scale(1.700);opacity:0}}@keyframes cplHl{from{transform:translateX(-110%)}}@keyframes cplHr{from{transform:translateX(110%)}}@keyframes cplToot{to{transform:rotate(-3deg) translateY(-5px)}}@keyframes cplByeL{to{transform:translateX(-115%)}}@keyframes cplByeR{to{transform:translateX(115%)}}
@keyframes cplBow{from{transform:translateY(120%)}}@keyframes cplFade{from{opacity:0}}@keyframes cplCard{from{opacity:0;transform:translate(-50%,-42%)}}@keyframes cplUp{to{transform:translateY(-118vh) scale(var(--s))}}
@media (max-height:560px){.cpl-arr.is-end .cpl-bow{display:none}.cpl-arr.is-end .cpl-bub{top:2%;font-size:.95rem}}
@media (prefers-reduced-motion:reduce){.cpl-arr *{animation:none!important}}`;
function css() {
  if (document.getElementById('cpl-css')) return;
  document.head.appendChild(Object.assign(document.createElement('style'), { id: 'cpl-css', textContent: CSS }));
}
