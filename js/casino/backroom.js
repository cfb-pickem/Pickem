// js/casino/backroom.js: PICKY'S SECURITY DESK (Charlie, 2026-12-26): what happens to somebody who'd be thrown out of a real casino.
// The fellas walk him to the back room, he sits on the little stool in the tall hat while the board fills up with his line, and
// ten minutes later he's back at the tables. The server decides everything (casino_cases, 20261231000000_casino_security.sql):
// who, for how long, and every word about why. This file only draws it, for the one player it's about.
// Never a lock on the page: he can walk out to the lobby and look around, only new bets wait. Everybody else sees one small tag
// by his name on the Leaderboard for a day, never a reason. Loaded only when there's something to show (shell.js).
// The house's stock guest and guards, no likeness, nobody gets hurt. No em dashes.
import { cinematic } from './vegas.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const art = f => new URL(`../../img/cine/${f}.webp`, import.meta.url).href;
/** Pure: seconds -> "9:59". */
export const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
export const LINES = 7;
const chicago = t => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(t || Date.now()));
/** Pure: how many lines are on the board with this much of the time still to go. One is there from the start, the last comes with the bell. */
export const written = (left, total) => (total > 0 ? Math.min(LINES, Math.max(1, 1 + Math.floor((1 - Math.max(0, left) / total) * (LINES - 1)))) : LINES);

const INK = '#120a1e';
const wall = (floor, body) => `<div class="cbr-room"><svg viewBox="0 0 390 700" aria-hidden="true">
  <rect x="-1500" y="-900" width="3400" height="${900 + floor}" fill="#2f3f38"/><rect x="-1500" y="${floor - 96}" width="3400" height="96" fill="#26332d"/><path d="M-1500 ${floor - 96}H1900" stroke="#1b2520" stroke-width="5"/>
  <rect x="-1500" y="${floor}" width="3400" height="1200" fill="#171f1b"/><path d="M-1500 ${floor}H1900" stroke="#0e1411" stroke-width="5"/>${body}</svg></div>`;
const guard = (x, y, h, flip) => `<image href="${art('guard')}" width="${h * 321 / 460}" height="${h}" transform="translate(${x} ${y})${flip ? ` translate(${h * 321 / 460} 0) scale(-1 1)` : ''}"/>`;
const guest = (x, y, s, b = 262) => `<svg x="${x}" y="${y}" width="${160 * s}" height="${b * s}" viewBox="30 0 160 ${b}"><image href="${art('guest')}" width="221" height="460"/></svg>`;

// Picky as he always looks (shell.js), with his reading glasses on.
const PICKY = `<ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/><ellipse cx="42" cy="26" rx="18" ry="6" fill="#a7622a" opacity=".55"/>
  <path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/>
  <path d="M54 12v9M60 11v9M66 12v9M50 16h20" stroke="#f5efe4" stroke-width="2" stroke-linecap="round"/>
  <circle cx="46" cy="32" r="7" fill="#fff"/><circle cx="74" cy="32" r="7" fill="#fff"/><circle cx="44" cy="34" r="2.800" fill="#111"/><circle cx="72" cy="34" r="2.800" fill="#111"/>
  <g fill="none" stroke="#14100c" stroke-width="2.200"><rect x="35" y="25" width="22" height="16" rx="5"/><rect x="63" y="25" width="22" height="16" rx="5"/><path d="M57 31q3-3 6 0M35 30l-13-4M85 30l13-4"/></g>
  <path d="M34 20L55 24M86 20L65 24" stroke="#2a1708" stroke-width="3.600" stroke-linecap="round"/><path d="M48 55q12-9 24 0" fill="none" stroke="#2a1708" stroke-width="3.200" stroke-linecap="round"/>`;

// Upstairs: the wall of screens, one of them circled, Picky from behind.
const eye = c => {
  const tv = (x, y, n, hot) => `<g transform="translate(${x} ${y})"><rect width="104" height="78" rx="8" fill="#101513" stroke="${INK}" stroke-width="5"/><rect x="7" y="7" width="90" height="64" rx="4" fill="${hot ? '#2c6b4c' : '#1d3a2d'}"/>
    ${hot ? guest(24, 12, .36, 162) : `<path d="M14 58q38-${12 + n * 5} 76 0z" fill="#17704a" opacity=".7"/><circle cx="${28 + (n * 23) % 50}" cy="36" r="8" fill="#0f1a15"/><path d="M${16 + (n * 23) % 50} 62q12-26 24 0z" fill="#0f1a15"/>`}
    <path d="M7 24h90M7 40h90M7 56h90" stroke="#0a0f0c" stroke-width="1.500" opacity=".5"/><text x="13" y="20" font-size="9" fill="#efe8d6">CAM ${n}</text></g>`;
  return wall(520, `<rect x="16" y="128" width="358" height="286" rx="10" fill="#1b2520" stroke="${INK}" stroke-width="5"/>
    ${[[24, 138, 1], [143, 138, 2], [262, 138, 3], [24, 228, 4], [143, 228, 5, 1], [262, 228, 6], [24, 318, 7], [143, 318, 8], [262, 318, 9]].map(a => tv(...a)).join('')}
    <g class="cbr-ring"><ellipse cx="195" cy="266" rx="70" ry="54" fill="none" stroke="#d23b32" stroke-width="7"/></g>
    <path d="M-20 470h430v30H-20z" fill="#5b3b24" stroke="${INK}" stroke-width="5"/>
    <g transform="translate(78 404) scale(1.95)"><ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.500"/><path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/><path d="M34 26q26-9 52 0" fill="none" stroke="#6d3813" stroke-width="2.500"/></g>
    <g class="cbr-point"><path d="M286 470Q300 400 246 326" fill="none" stroke="#2a1708" stroke-width="17" stroke-linecap="round"/><path d="M286 470Q300 400 246 326" fill="none" stroke="#8B4A1C" stroke-width="11" stroke-linecap="round"/>
      <path d="M232 318q-6-14 5-20l-6-24q-1-8 6-8 7 0 9 8l6 22q14 2 13 14-2 14-16 16-12 0-17-8z" fill="#f5efe4" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/></g>`)
    + `<p class="cbr-cam">Upstairs, ${esc(c.day)}</p>`;
};

// The board, the stool, the hat.
const corner = c => wall(548, `<g><rect x="16" y="56" width="358" height="190" rx="4" fill="#5b3b24" stroke="${INK}" stroke-width="5"/><rect x="28" y="68" width="334" height="166" fill="#1d3a2d"/>
      <path d="M44 226h60M210 84h70" stroke="#efe8d6" stroke-width="7" opacity=".05"/>
      ${Array.from({ length: LINES }, (_, i) => { const y = 92 + i * 21; return `<text class="cbr-line" x="44" y="${y}" font-size="17.500" ${String(c.board).length > 32 ? 'textLength="222" lengthAdjust="spacingAndGlyphs"' : ''} transform="rotate(${[-.6, .4, -.3, .8, -.5, .3, -.8][i]} 44 ${y})">${esc(c.board)}</text>`; }).join('')}
      <path d="M28 246h334v11H28z" fill="#7a5030" stroke="${INK}" stroke-width="4"/><path d="M120 242h26v8h-26z" fill="#efe8d6"/></g>
    ${guard(-74, 262, 330)}${guard(234, 262, 330, true)}
    <g class="cbr-sulk">${guest(126, 346, .86, 206)}<path d="M150 520h90v14h-90zM158 534h11v52h-11zM221 534h11v52h-11z" fill="#6b4426" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <g transform="translate(0 10) rotate(5 195 344)"><path d="M194 244L162 350q32 13 64 0z" fill="#efe8d6" stroke="${INK}" stroke-width="4.500" stroke-linejoin="round"/><text x="194" y="341" text-anchor="middle" font-size="13.500" fill="#8e2626">CAUGHT</text><circle cx="194" cy="244" r="9" fill="#b3372f" stroke="${INK}" stroke-width="4"/></g></g>
    <g class="cbr-teach" transform="translate(283 172) scale(.92)"><path d="M46 66v22M74 66v22" stroke="#2a1708" stroke-width="7" stroke-linecap="round"/><path d="M36 95q4-10 13-9t10 9zM66 95q4-10 13-9t10 9z" fill="#f5efe4" stroke="#0b0705" stroke-width="2.500"/>
      <g class="cbr-stick"><path d="M10 46L-50-14" stroke="#d8b06a" stroke-width="5" stroke-linecap="round"/><circle cx="9" cy="45" r="8" fill="#f5efe4" stroke="#0b0705" stroke-width="2.500"/></g>${PICKY}</g>`);

const CSS = `
.cbr-room{position:absolute;inset:0;overflow:hidden;background:#171f1b}
.cbr-room>svg{display:block;width:100%;height:100%;overflow:visible}
.cbr-room text{font-family:'Oswald',sans-serif;font-weight:600;letter-spacing:.02em}
.cbr-room g{transform-box:view-box}
.cbr-room .cbr-line{fill:#efe8d6;font-weight:400;opacity:0;transition:opacity .5s}
.cbr-room .cbr-line.is-on{opacity:.92}
.cbr-cam{position:absolute;left:1rem;top:max(4rem,calc(env(safe-area-inset-top) + 3.6rem));margin:0;font:500 .82rem/1.3 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6)}
.cbr-ring{transform-origin:195px 266px;animation:cbrRing .5s .7s cubic-bezier(.2,1.5,.4,1) both}
@keyframes cbrRing{from{opacity:0;transform:scale(2.2)}to{opacity:1;transform:none}}
.cbr-point{animation:cbrTap .5s 1.2s ease-in-out 5 alternate}
@keyframes cbrTap{to{transform:translate(4px,9px)}}
.cbr-sulk{transform-origin:195px 590px;animation:cbrSulk 3.4s ease-in-out infinite alternate}
@keyframes cbrSulk{from{transform:rotate(-1.200deg)}to{transform:rotate(1.200deg)}}
.cbr-stick{transform-origin:9px 45px;animation:cbrStick 2.6s ease-in-out infinite}
@keyframes cbrStick{0%,70%,100%{transform:none}78%,90%{transform:rotate(-9deg)}84%{transform:rotate(4deg)}}
.is-still .cbr-room *{animation:none!important;transition:none!important}
.cbr-ui{box-sizing:border-box;display:grid;justify-items:center;gap:.45rem;width:min(100%,25rem);margin:0 auto;padding:.8rem 1rem .9rem;border-radius:8px;background:rgba(14,20,17,.94);color:var(--cz-ivory,#efe8d6);text-align:center}
.cbr-ui strong{font:600 1.25rem/1.1 'Oswald',sans-serif;letter-spacing:.03em;color:var(--cz-brass-hi,#dfbd6e)}
.cbr-ui p{margin:0;font:400 .95rem/1.4 'Roboto',sans-serif}
.cbr-ui b{font:600 2.6rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-brass-hi,#dfbd6e)}
.cbr-ui small{font:400 .8rem/1.35 'Roboto',sans-serif;opacity:.82}
@media (max-height:620px){.cbr-ui{gap:.25rem;padding:.55rem .8rem .6rem}.cbr-ui p{font-size:.88rem;line-height:1.3}.cbr-ui b{font-size:1.9rem}}
`;
function style(id, css) {
  let s = document.getElementById(id);
  if (!s) { s = document.createElement('style'); s.id = id; document.head.appendChild(s); }
  if (s.textContent !== css) s.textContent = css;
}

/** The small tag on the Leaderboard, for a day: the same for everybody who sees it, and no reason with it. */
export function paintWatched(teams) {
  const rows = (teams || []).map(Number).filter(Number.isFinite).map(t => `[data-testid="leaderboard-row"][data-team-id="${t}"] .clb-name::after`);
  style('casino-watched-css', rows.length ? `${rows.join(',')}{content:'Supervised';display:inline-block;margin-left:.5rem;padding:.1rem .35rem;border-radius:4px;border:1px dashed currentColor;vertical-align:middle;
    font:500 .68rem/1.3 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;opacity:.85}` : '');
}

let open = null;
/** A warning: Picky at his screens, what he saw, one button. It counts as read when he taps it, and the bet it stopped does not go in by itself. */
let warning = null;
function warn(r, casino, seen) {
  const c = r.case, t = c.told || {}, key = `cz-cine-warn-${c.id}`;
  if (warning && document.querySelector(`.cv-cine[data-cine="${key}"]`)) return warning;
  style('casino-backroom-css', CSS);
  warning = new Promise(resolve => {
    cinematic({
      key, ctx: {}, scenes: [{ id: 'eye', art: true, hold: true, ms: 4000, html: () => eye({ day: chicago(r.now) }) }],
      onHold: (id, me) => {
        me.el.querySelector('.cv-skip').hidden = true;
        me.ui.innerHTML = `<div class="cbr-ui" data-testid="warning"><strong>Warning from Picky</strong><p data-testid="warning-why">${esc(t.why || 'Picky saw that.')}</p>
          <small>This is the only warning. Your chips are safe.</small><button type="button" class="cv-gold-btn" data-testid="warning-ok">Got it</button></div>`;
        const b = me.ui.querySelector('button');
        b.addEventListener('click', () => {
          b.disabled = true;
          seen().then(() => me.finish(), () => { b.disabled = false; b.textContent = 'No signal. Try again'; });
        });
      },
      onDone: () => { casino.say('Picky has one eye on your bets now.'); resolve('That bet didn\'t go in. No chips moved.'); },
    });
  });
  return warning;
}

/** Plays a case for the player it's about. Resolves true once he may bet again, or what to tell him if he went for a walk with time left. */
export function playBackroom(r, casino) {
  const c = r?.case;
  if (!c) return Promise.resolve(true);
  const t = c.told || {};
  const seen = () => casino.rpc('casino_backroom', { p_seen: c.id });
  if (c.scene === 'warn') return warn(r, casino, seen);
  // Nothing to sit out: Picky says it, and that's all.
  if (!c.minutes) {
    return seen().then(() => { const line = t.why || 'Picky has his eye on you.'; casino.say(line); casino.notify(line); return true; }, () => true);
  }
  if (open) return open;
  style('casino-backroom-css', CSS);
  const ctx = { board: t.board || 'I will play fair.', day: chicago(r.now) };
  const total = c.minutes * 60;
  // The server's clock, not the phone's: how much is left, counted down from when we heard it.
  let end = c.until ? Date.now() + (new Date(c.until) - new Date(r.now)) : null;
  const scenes = [
    { id: 'eye', art: true, ms: 5200, html: () => eye(ctx), cap: () => t.eye || 'Upstairs, Picky is watching TV. "Fellas. That one."' },
    { id: 'grab', clip: 'escort', ms: 3800, cam: 'pan', cap: () => '"Walk with us." It is not a question.' },
    { id: 'corner', art: true, hold: true, ms: 4000, html: () => corner(ctx) },
  ];
  open = new Promise(resolve => {
    let tick = null, free = false;
    cinematic({
      key: `cz-cine-backroom-${c.id}`, scenes: c.seen ? scenes.slice(2) : scenes, ctx, skippable: true,
      onHold: (id, me) => {
        me.el.querySelector('.cv-skip').hidden = true;
        me.ui.innerHTML = `<div class="cbr-ui" data-testid="backroom"><p data-testid="backroom-why">${esc(t.why || 'Picky saw that.')}</p><b role="timer" data-testid="backroom-clock"></b>
          <small>${c.taken > 0 ? `Picky took back ${Number(c.taken).toLocaleString('en-US')}. ` : 'Your chips are safe. '}Wrong guy? Tell the commissioner and it comes right off.</small>
          <button type="button" class="cv-gold-btn" data-testid="backroom-out"></button></div>`;
        const b = me.ui.querySelector('b'), out = me.ui.querySelector('button');
        const paint = () => {
          const left = end === null ? total : Math.max(0, Math.ceil((end - Date.now()) / 1000));
          free = left === 0;
          b.textContent = free ? 'Class dismissed' : clock(left);
          out.textContent = free ? 'Back to the tables' : 'Go stand in the lobby';
          const on = written(left, total);
          me.el.querySelectorAll('.cbr-line').forEach((l, i) => l.classList.toggle('is-on', i < on));
          if (free) clearInterval(tick);
        };
        paint();
        tick = setInterval(paint, 1000);
        // the ten minutes start when he's in the chair, once, whatever phone or tab asks
        if (end === null) seen().then(x => { end = Date.now() + (x?.case?.until ? new Date(x.case.until) - new Date(x.now) : 0); paint(); }).catch(() => { /* asked again next time */ });
        out.addEventListener('click', () => me.finish(), { once: true });
      },
      onDone: () => {
        clearInterval(tick);
        open = null;
        casino.say(free ? 'Picky is watching you with one eye. The other one is on the game.' : 'Look, don\'t touch. The fellas have a stopwatch.');
        resolve(free || `Back at the tables in ${Math.max(1, Math.ceil(((end ?? Date.now() + total * 1000) - Date.now()) / 60000))} min.`);
      },
    });
  });
  return open;
}
