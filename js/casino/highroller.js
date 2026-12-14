// js/casino/highroller.js: THE HIGH ROLLER ROOM (Charlie, 2026-12-12).
//
// Black Diamond members (500 reloads), the current Lord and the commissioner can
// step past the velvet rope. Inside there is no max bet (everywhere else a bet is
// capped at 50,000). The server owns all of it (migration
// 20261212080000_casino_diamond_lord.sql): casino_room('high' | 'main') checks
// the pass and stands the player up from any table, casino_take_bet applies the
// cap, casino_sit only seats players with their own room. The page reloads after
// a room change so every game starts fresh in the right room.
//
// This module is the look: the rope at the entrance (locked, with a teaser, for
// everyone else), and inside, old-money luxury: red velvet drapes framing the
// sides, a crystal chandelier with a warm glow, gold filigree, engraved gold
// lettering, green felt with a gold rim, and the drapes parting as you walk in.
// The door and the room bar themselves are plain panels (the 2026-12-13 de-slop pass).
// CSS and inline SVG only. Honors prefers-reduced-motion. No em dashes in copy.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');

// Velvet: deep folds plus a whisper of SVG noise for the pile.
const NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .5 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E\")";
const FOLDS = 'repeating-linear-gradient(90deg,#2a0409 0,#5e0d18 9px,#8a1424 15px,#5e0d18 21px,#2a0409 30px)';

const CHANDELIER = `
<svg viewBox="0 0 240 150" width="100%" height="100%" aria-hidden="true">
  <defs>
    <linearGradient id="chhBrass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff2b8"/><stop offset=".5" stop-color="#d4a23a"/><stop offset="1" stop-color="#7a5212"/></linearGradient>
    <radialGradient id="chhFlame" cx=".5" cy=".6" r=".6"><stop offset="0" stop-color="#fffbe6"/><stop offset=".5" stop-color="#ffd36b"/><stop offset="1" stop-color="#ff9d00" stop-opacity="0"/></radialGradient>
  </defs>
  <line x1="120" y1="0" x2="120" y2="26" stroke="url(#chhBrass)" stroke-width="3"/>
  <circle cx="120" cy="30" r="6" fill="url(#chhBrass)"/>
  <path d="M30 70 Q120 112 210 70" fill="none" stroke="url(#chhBrass)" stroke-width="5" stroke-linecap="round"/>
  <path d="M55 58 Q120 88 185 58" fill="none" stroke="url(#chhBrass)" stroke-width="4" stroke-linecap="round"/>
  <path d="M120 34 L120 96 M120 36 Q70 40 55 58 M120 36 Q170 40 185 58 M120 36 Q60 46 30 70 M120 36 Q180 46 210 70" fill="none" stroke="url(#chhBrass)" stroke-width="2.4"/>
  <g class="chh-candles">
    ${[30, 55, 87, 120, 153, 185, 210].map((x, i) => {
      const y = [70, 58, 82, 96, 82, 58, 70][i];
      return `<rect x="${x - 3}" y="${y - 16}" width="6" height="14" rx="2" fill="#fff8e1"/>
      <ellipse class="chh-flame" style="animation-delay:${(i * 0.37).toFixed(2)}s" cx="${x}" cy="${y - 21}" rx="5" ry="8" fill="url(#chhFlame)"/>`;
    }).join('')}
  </g>
  <g class="chh-crystals" fill="#f5fbff" stroke="rgba(255,255,255,.9)" stroke-width=".6">
    ${[[38, 82], [48, 92], [62, 98], [78, 104], [96, 110], [120, 116], [144, 110], [162, 104], [178, 98], [192, 92], [202, 82],
       [70, 74], [95, 86], [120, 104], [145, 86], [170, 74], [120, 128], [104, 120], [136, 120]].map(([x, y]) =>
      `<path class="chh-crystal" d="M${x} ${y - 6} L${x + 3.2} ${y} L${x} ${y + 9} L${x - 3.2} ${y} Z"/>`).join('')}
  </g>
</svg>`;

const ROPE = `
<svg class="chh-rope" viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="chhPost" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7a5212"/><stop offset=".45" stop-color="#fff2b8"/><stop offset="1" stop-color="#8a5d14"/></linearGradient>
    <linearGradient id="chhVel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c0263a"/><stop offset=".5" stop-color="#7d0f1e"/><stop offset="1" stop-color="#3d040c"/></linearGradient>
  </defs>
  <path d="M22 18 Q150 70 278 18" fill="none" stroke="url(#chhVel)" stroke-width="9" stroke-linecap="round"/>
  <path d="M22 16 Q150 66 278 16" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="2"/>
  <g fill="url(#chhPost)"><rect x="14" y="10" width="16" height="56" rx="3"/><circle cx="22" cy="9" r="9"/><rect x="6" y="62" width="32" height="7" rx="3"/>
    <rect x="270" y="10" width="16" height="56" rx="3"/><circle cx="278" cy="9" r="9"/><rect x="262" y="62" width="32" height="7" rx="3"/></g>
</svg>`;

const CSS = `
/* the entrance, on the main floor */
.cz-room{margin:0 0 .75rem}
.chh-door{position:relative;display:grid;grid-template-columns:1fr auto;align-items:center;gap:.5rem .75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.chh-sign{font:600 1.1rem/1.1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;margin:0;color:var(--cz-brass-hi,#dfbd6e)}
.chh-line{color:var(--cz-ivory,#efe8d6);font-size:.84rem;line-height:1.35;margin:.25rem 0 0}
.chh-line b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.chh-rope{display:block;width:100%;height:34px;grid-column:1 / -1;margin-top:.25rem}
.chh-btn{min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;white-space:nowrap;
  font:600 .82rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;border:0;background:var(--cz-brass,#c9a24a)}
.chh-btn:active{background:var(--cz-brass-lo,#a8863a)}
.chh-btn:disabled{opacity:.6;cursor:wait}
.chh-door.is-locked{border-color:var(--cz-line,rgba(233,222,193,.14))}
.chh-door.is-locked .chh-btn{color:var(--cz-ivory,#efe8d6);background:transparent;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.chh-door.is-locked .chh-rope{opacity:.85}

/* inside the room */
body.cz-high{background-color:#14030a;background-image:${NOISE},radial-gradient(130% 70% at 50% 0%,#3d0711,#14030a 70%);background-attachment:fixed}
.chh-drape{position:fixed;top:0;bottom:0;width:clamp(14px,5.5vw,96px);z-index:5;pointer-events:none;
  background:linear-gradient(90deg,rgba(0,0,0,.5),transparent 40%,rgba(0,0,0,.35)),${FOLDS};box-shadow:0 0 26px rgba(0,0,0,.7)}
.chh-drape.l{left:0;border-right:3px solid #b8892b}
.chh-drape.r{right:0;border-left:3px solid #b8892b}
body.cz-high .cz-wrap{position:relative;padding-top:clamp(70px,20vw,118px)}
.chh-chandelier{position:absolute;top:-.4rem;left:50%;width:clamp(150px,44vw,240px);aspect-ratio:240/150;transform:translateX(-50%);pointer-events:none;z-index:1;
  filter:drop-shadow(0 0 14px rgba(255,214,120,.55))}   /* the chandelier's own light (art) */
.chh-glow{position:absolute;top:0;left:50%;width:min(130vw,820px);height:min(90vw,520px);transform:translateX(-50%);pointer-events:none;z-index:0;
  background:radial-gradient(ellipse at 50% 18%,rgba(255,214,120,.3),rgba(255,170,60,.1) 40%,transparent 68%)}
.chh-flame{animation:chhFlicker 2.2s ease-in-out infinite;transform-origin:center bottom;transform-box:fill-box}
body.cz-high .cz-hero,body.cz-high .cz-feed,body.cz-high .cz-lord{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
body.cz-high .cz-panel{position:relative;border-radius:var(--cz-r,10px);padding:.5rem;
  background:radial-gradient(ellipse at 50% 15%,#0f5c3b,#063220 60%,#03170f);border:2px solid #b8892b;
  box-shadow:inset 0 0 0 5px #2a1a0c,inset 0 0 0 7px rgba(240,199,94,.55),inset 0 0 40px rgba(0,0,0,.6)}
body.cz-high .cbj{--felt:#0a4f33}
.chh-inside{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.chh-inside .chh-sign{font-size:1.25rem}
.chh-inside small{display:block;margin-top:.25rem;color:var(--cz-muted,#a29d8e);font-size:.8rem;line-height:1.3}
.chh-out{min-height:44px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;background:transparent;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  font:600 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;white-space:nowrap}

/* the entrance moment: the drapes part, the chandelier lights up */
.chh-curtain{position:fixed;inset:0;z-index:280;pointer-events:none;display:flex}
.chh-curtain i{flex:1;background:linear-gradient(90deg,rgba(0,0,0,.45),transparent 30%,rgba(0,0,0,.4)),${FOLDS};background-size:auto,60px 100%}
.chh-curtain i:first-of-type{border-right:4px solid #b8892b;animation:chhOpenL 1.7s cubic-bezier(.6,0,.3,1) .35s forwards}
.chh-curtain i:last-of-type{border-left:4px solid #b8892b;animation:chhOpenR 1.7s cubic-bezier(.6,0,.3,1) .35s forwards}
.chh-curtain b{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);white-space:nowrap;
  font:600 clamp(1.4rem,7vw,2.25rem)/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);
  text-shadow:0 1px 1px rgba(0,0,0,.8);animation:chhSignOut .5s ease-in .3s forwards}
body.chh-entering .chh-chandelier{animation:chhLight 2.2s ease-out .5s both}
body.chh-entering .chh-glow{animation:chhGlow 2.4s ease-out .7s both}

@keyframes chhFlicker{0%,100%{transform:scale(1);opacity:.95}30%{transform:scale(.92,1.06);opacity:.8}60%{transform:scale(1.05,.95);opacity:1}}
@keyframes chhOpenL{to{transform:translateX(-101%)}}
@keyframes chhOpenR{to{transform:translateX(101%)}}
@keyframes chhSignOut{to{opacity:0;transform:translate(-50%,-60%)}}
@keyframes chhLight{0%{filter:brightness(.25) drop-shadow(0 0 0 transparent)}60%{filter:brightness(1.6) drop-shadow(0 0 26px rgba(255,214,120,.95))}100%{filter:drop-shadow(0 0 14px rgba(255,214,120,.55))}}
@keyframes chhGlow{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){
  .chh-flame{animation:none}
  .chh-curtain{display:none}
  body.chh-entering .chh-chandelier,body.chh-entering .chh-glow{animation:none}
}
`;

function injectOnce() {
  if (document.getElementById('casino-highroller-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-highroller-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

let entered = false;   // the drapes part once per visit
let lastKey = '';
let lastInside = null;

function decorate(on) {
  const wrap = document.querySelector('.cz-wrap');
  document.body.classList.toggle('cz-high', on);
  document.querySelectorAll('.chh-chandelier,.chh-glow,.chh-drape').forEach(x => x.remove());
  if (!on || !wrap) return;
  for (const side of ['l', 'r']) {
    const dr = document.createElement('div');
    dr.className = 'chh-drape ' + side;
    dr.setAttribute('aria-hidden', 'true');
    document.body.appendChild(dr);
  }
  const glow = document.createElement('div');
  glow.className = 'chh-glow';
  const ch = document.createElement('div');
  ch.className = 'chh-chandelier';
  ch.dataset.testid = 'casino-room-chandelier';
  ch.innerHTML = CHANDELIER;
  wrap.prepend(ch);
  wrap.prepend(glow);
  if (entered) return;
  entered = true;
  if (reduced()) return;
  document.body.classList.add('chh-entering');
  const c = document.createElement('div');
  c.className = 'chh-curtain';
  c.setAttribute('aria-hidden', 'true');
  c.innerHTML = '<i></i><i></i><b>High Roller Room</b>';
  document.body.appendChild(c);
  setTimeout(() => { c.remove(); document.body.classList.remove('chh-entering'); }, 3000);
}

async function go(room, btn, casino) {
  btn.disabled = true;
  try {
    await casino.rpc('casino_room', { p_room: room });
    location.reload();
  } catch (e) {
    btn.disabled = false;
    const m = String(e?.message || e || '');
    if (/finish your hand/i.test(m)) casino.toast('Finish your hand and cash out of your table first. Then the rope opens.');
    else if (/Black Diamond only/i.test(m)) casino.toast('Black Diamond only: 500 reloads. The rope stays up.');
    else casino.toast("The doorman didn't hear you. Try again.");
  }
}

// Called with every diamond view (casino_enter / casino_status / casino_broke).
export function roomUpdate(d, casino) {
  const bar = document.getElementById('cz-room');
  if (!bar || !d) return;
  injectOnce();
  // Vegas, Evil Picky's and the $10 Million Club draw their own bar (vegas.js).
  if (['vegas', 'evil', 'tenm'].includes(d.room)) {
    if (lastInside) { lastInside = false; decorate(false); }
    lastKey = '';
    return;
  }
  const inside = d.room === 'high';
  const key = [d.room, d.high_ok, d.reloads, d.black_at].join('|');
  if (inside !== lastInside) { lastInside = inside; decorate(inside); }
  document.querySelectorAll('.cbet-cap').forEach(x => {
    x.textContent = inside ? 'High Roller Room: no max bet' : `Max bet ${fmt(d.max_bet || 50000)}`;
  });
  if (key === lastKey) return;
  lastKey = key;
  const blackAt = Number(d.black_at || 500);
  if (inside) {
    bar.innerHTML = `<div class="chh-inside" data-testid="casino-room-inside">
      <div><h2 class="chh-sign">High Roller Room</h2><small>No max bet. Your wallet is the limit.</small></div>
      <button type="button" class="chh-out" data-testid="casino-room-leave">Main floor</button></div>`;
    const b = bar.querySelector('.chh-out');
    b.addEventListener('click', () => go('main', b, casino));
    return;
  }
  if (d.high_ok) {
    bar.innerHTML = `<div class="chh-door" data-testid="casino-room-door">
      <div><h2 class="chh-sign">High Roller Room</h2>
        <p class="chh-line">Red velvet, a chandelier and <b>no max bet</b>. Your name is on the list.</p></div>
      <button type="button" class="chh-btn" data-testid="casino-room-enter">Step inside</button>
      ${ROPE}</div>`;
    const b = bar.querySelector('.chh-btn');
    b.addEventListener('click', () => go('high', b, casino));
    return;
  }
  const left = Math.max(0, blackAt - Number(d.reloads || 0));
  bar.innerHTML = `<div class="chh-door is-locked" data-testid="casino-room-locked">
    <div><h2 class="chh-sign">High Roller Room</h2>
      <p class="chh-line"><b>Black Diamond only: ${fmt(blackAt)} reloads.</b> No max bet inside. You are ${fmt(left)} reloads away.</p></div>
    <button type="button" class="chh-btn" data-testid="casino-room-teaser">Velvet rope</button>
    ${ROPE}</div>`;
  bar.querySelector('.chh-btn').addEventListener('click', () =>
    casino.toast(`Black Diamond only: ${fmt(blackAt)} reloads. ${fmt(left)} to go. Get begging.`));
}
