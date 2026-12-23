// js/newyear.js: Picky's New Year's. Self-starting, purely additive decoration.
//
//   2026-12-31 00:00 CT  "Picky's New Year's Eve beach party, live from Aruba" + a live
//                        countdown to midnight in Aruba (UTC-4) = 10:00 PM Central
//   2026-12-31 22:00 CT  "Happy New Year from Aruba!" (fireworks, confetti) until 05:00;
//                        on the casino, the one-time Midnight in Aruba bonus 22:00-22:30
//                        (casino_nye / casino_nye_claim, server-enforced window + budget)
//   2027-01-01 05:00 CT  Picky is... recovering (hangover card) until 1-2 00:00
//
// Dates live in js/newyearLogic.js (America/Chicago, never the viewer's zone).
// Previews: ?ny=nye | nye-midnight | hangover | off, or ?ny_now=<ISO time>.
//
// Safety: nothing imports this file. Everything here runs inside try/catch, the strip sits
// inline at the top of the content (never fixed over buttons), every decoration is
// pointer-events:none, the strip has an x (remembered for the session, per phase), and
// prefers-reduced-motion gets no confetti or fireworks motion. The mascot party hats are
// CSS pseudo-elements, so they survive js/casino/shell.js repainting [data-picky].

import {
  phaseAt, countdownText, bonusOpenAt, nextChangeIn, previewClock, chicagoParts, BONUS_CHIPS, BONUS_END,
} from './newyearLogic.js';

const now = previewClock(location.search) || Date.now;
const page = () => (document.body && document.body.dataset.page) || '';
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
const fmt = n => Number(n || 0).toLocaleString('en-US');
const svgUrl = s => `url("data:image/svg+xml,${encodeURIComponent(s.replace(/\s+/g, ' ').trim())}")`;

// ------------------------------------------------------------------ art
const INK = '#2a1708';

// Picky's ball (the house art, js/casino/shell.js) without his face, so each scene draws its own.
const BALL = `
  <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
  <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
  <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/>
  <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
  <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
  <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>`;

const FACE_PARTY = `
  <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
  <circle cx="49" cy="26" r="2.5" fill="#111"/><circle cx="73" cy="26" r="2.5" fill="#111"/>
  <path d="M32 13 L44 17" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M88 13 L76 17" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M46 50 Q60 62 74 50 Q60 56 46 50 Z" fill="#5a1d10" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;

// party hat: base centered on (0,0), apex up
const hat = (a = '#ff5fa2', b = '#ffd166', c = '#5ee6d0') => `
  <path d="M-12 0 L0 -36 L12 0 Z" fill="${a}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
  <path d="M-8.5 -10 L8.5 -10 M-5 -21 L5 -21" stroke="${b}" stroke-width="3.2"/>
  <circle cx="-3" cy="-5" r="1.6" fill="${c}"/><circle cx="3.5" cy="-15" r="1.4" fill="${c}"/>
  <path d="M-14 0 Q0 4 14 0" stroke="${b}" stroke-width="3" fill="none" stroke-linecap="round"/>
  <g fill="${b}"><circle cx="0" cy="-38" r="4.5"/><path d="M0 -38 l-7 -5 M0 -38 l7 -5 M0 -38 l0 -8" stroke="${b}" stroke-width="2"/></g>`;

const lei = () => Array.from({ length: 13 }, (_, i) => {
  const x = 20 + i * 6.7;
  const y = 58 + Math.sin(i / 12 * Math.PI) * 9;
  const c = ['#ff5fa2', '#ffd166', '#ff8a3d', '#c77dff'][i % 4];
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">${[0, 72, 144, 216, 288].map(r =>
    `<ellipse cx="0" cy="-3" rx="2.2" ry="3.4" fill="${c}" transform="rotate(${r})"/>`).join('')}<circle r="1.4" fill="#fff6c9"/></g>`;
}).join('');

const shades = (lens = '#0b0b0f') => `
  <path d="M36 21 Q36 18 39 18 L55 18 Q57 18 57 21 L56 27 Q55 33 47 33 Q38 33 37 27 Z" fill="${lens}" stroke="#000" stroke-width="1.5"/>
  <path d="M84 21 Q84 18 81 18 L65 18 Q63 18 63 21 L64 27 Q65 33 73 33 Q82 33 83 27 Z" fill="${lens}" stroke="#000" stroke-width="1.5"/>
  <path d="M57 21 Q60 18.5 63 21" stroke="#000" stroke-width="2.2" fill="none"/>
  <path d="M36 21 L22 17 M84 21 L98 17" stroke="#000" stroke-width="2"/>
  <path d="M40 21 l6 0 M67 21 l6 0" stroke="#ffffff70" stroke-width="2" stroke-linecap="round"/>`;

// The mascot overlays (CSS pseudo-elements over [data-picky] and the leaderboard launcher).
const HAT_IMG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -48 32 52">${hat()}</svg>`;
const LEI_IMG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="14 46 92 24">${lei()}</svg>`;
const SHADES_IMG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="20 15 80 20">${shades()}</svg>`;
const SAD_HAT_IMG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -48 32 52">${hat('#9c6b86', '#c9b27a', '#8fb9b2')}</svg>`;

function fireworks(list) {
  return list.map(([cx, cy, r, color, delay, rays = 12], k) => {
    const lines = Array.from({ length: rays }, (_, i) => {
      const a = (i / rays) * Math.PI * 2 + k;
      const x1 = cx + Math.cos(a) * r * 0.28, y1 = cy + Math.sin(a) * r * 0.28;
      const x2 = cx + Math.cos(a) * r, y2 = cy + Math.sin(a) * r;
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`
        + `<circle cx="${(cx + Math.cos(a) * r * 1.16).toFixed(1)}" cy="${(cy + Math.sin(a) * r * 1.16).toFixed(1)}" r="0.9"/>`;
    }).join('');
    return `<g class="ny-fw" style="animation-delay:${delay}s" stroke="${color}" fill="${color}" stroke-width="1.3" stroke-linecap="round">${lines}<circle cx="${cx}" cy="${cy}" r="1.6"/></g>`;
  }).join('');
}

const palm = (x, y, h, lean, s = 1) => {
  const tx = x + lean, ty = y - h;
  const fronds = [[-26, -4], [-20, 10], [-6, 16], [22, 6], [26, -6], [8, -10], [-10, -10]].map(([dx, dy], i) =>
    `<path d="M${tx} ${ty} Q${tx + dx * 0.5} ${ty + dy * 0.4 - 10} ${tx + dx} ${ty + dy}" stroke="${i % 2 ? '#1f7a45' : '#2a9a58'}" stroke-width="${5 * s}" fill="none" stroke-linecap="round"/>`).join('');
  return `<g><path d="M${x} ${y} Q${x + lean * 0.2} ${y - h * 0.55} ${tx} ${ty}" stroke="#5a3a1e" stroke-width="${4.5 * s}" fill="none" stroke-linecap="round"/>
    <path d="M${x} ${y} Q${x + lean * 0.2} ${y - h * 0.55} ${tx} ${ty}" stroke="#7a5230" stroke-width="${4.5 * s}" fill="none" stroke-dasharray="1.5 4"/>
    ${fronds}<circle cx="${tx + 2}" cy="${ty + 3}" r="${2.4 * s}" fill="#4a2e14"/><circle cx="${tx - 2}" cy="${ty + 4}" r="${2.2 * s}" fill="#5a3a1e"/></g>`;
};

const stringLights = (x1, y1, x2, y2, sag, n) => {
  const mx = (x1 + x2) / 2, my = Math.max(y1, y2) + sag;
  const pt = t => [((1 - t) ** 2) * x1 + 2 * (1 - t) * t * mx + t * t * x2, ((1 - t) ** 2) * y1 + 2 * (1 - t) * t * my + t * t * y2];
  const bulbs = Array.from({ length: n }, (_, i) => {
    const [x, y] = pt((i + 1) / (n + 1));
    const c = ['#ffd166', '#ff5fa2', '#5ee6d0', '#ff8a3d'][i % 4];
    return `<circle class="ny-bulb" style="animation-delay:${(i % 3) * 0.5}s" cx="${x.toFixed(1)}" cy="${(y + 2.5).toFixed(1)}" r="2" fill="${c}"/>`;
  }).join('');
  return `<path d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" stroke="#1b1b2b" stroke-width="0.9" fill="none"/>${bulbs}`;
};

function partyScene(midnight) {
  const fw = midnight
    ? [[42, 24, 15, '#F0C75E', 0], [86, 14, 8, '#c77dff', 2.3, 10], [156, 15, 10, '#ffffff', 0.7, 10], [198, 26, 16, '#ff6fb5', 1.2], [224, 60, 9, '#5ee6d0', 0.4, 10], [170, 56, 7, '#ff8a3d', 1.8, 10]]
    : [[64, 30, 14, '#F0C75E', 0.2], [184, 26, 15, '#ff6fb5', 1.4], [214, 56, 9, '#5ee6d0', 2.4, 10]];
  return `<svg viewBox="0 0 240 120" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="ny-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070b26"/><stop offset=".55" stop-color="#22134a"/><stop offset="1" stop-color="#6d2a60"/></linearGradient>
    <linearGradient id="ny-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b3f73"/><stop offset="1" stop-color="#081530"/></linearGradient>
    <linearGradient id="ny-sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0d39a"/><stop offset="1" stop-color="#c99a5a"/></linearGradient>
  </defs>
  <rect width="240" height="90" fill="url(#ny-sky)"/>
  <g fill="#fff" opacity=".75"><circle cx="14" cy="12" r=".8"/><circle cx="98" cy="8" r=".7"/><circle cx="140" cy="36" r=".6"/><circle cx="226" cy="14" r=".9"/><circle cx="30" cy="44" r=".6"/><circle cx="160" cy="8" r=".7"/></g>
  ${fireworks(fw)}
  ${midnight ? '<text class="ny-2027" x="122" y="52" text-anchor="middle" font-family="Teko, Oswald, sans-serif" font-weight="700" font-size="25" fill="#ffd76a" stroke="#5a3a00" stroke-width=".7" paint-order="stroke">2027</text>' : ''}
  <rect y="86" width="240" height="34" fill="url(#ny-sea)"/>
  <g stroke-linecap="round" stroke-width="1.4" opacity=".55">
    <path d="M52 94 h18 M58 100 h10" stroke="#F0C75E"/><path d="M172 92 h22 M178 99 h12 M182 106 h8" stroke="#ff6fb5"/>
    <path d="M206 96 h14 M210 103 h8" stroke="#5ee6d0"/><path d="M120 110 h30 M90 114 h20" stroke="#ffffff30"/>
  </g>
  <path d="M0 120 L0 98 Q34 86 82 90 Q118 93 140 106 Q150 112 156 120 Z" fill="url(#ny-sand)"/>
  ${palm(20, 104, 58, 10, 1)}
  ${palm(130, 108, 44, 6, 0.85)}
  ${stringLights(30, 48, 136, 66, 4, 9)}
  <g transform="translate(50 64) scale(.5)">
    <ellipse cx="60" cy="74" rx="46" ry="6" fill="#00000033"/>
    ${BALL}${FACE_PARTY}
    <g transform="translate(60 14) rotate(12)">${hat()}</g>
    ${lei()}
  </g>
  <g transform="translate(118 98)">
    <ellipse cx="0" cy="6" rx="8" ry="2" fill="#00000030"/>
    <circle cx="0" cy="0" r="6.5" fill="#7a4a22" stroke="#3b2210" stroke-width="1.2"/>
    <path d="M-6.4 -1 Q0 -4 6.4 -1" fill="#f6efe0" stroke="#3b2210" stroke-width="1"/>
    <path d="M2 -3 L7 -16" stroke="#ff5fa2" stroke-width="1.4"/>
    <path d="M-1 -2 L-6 -14" stroke="#9a7b4f" stroke-width="1"/><path d="M-12 -14 Q-6 -21 0 -14 Z" fill="#5ee6d0" stroke="#1f7a6a" stroke-width=".8"/>
  </g>
</svg>`;
}

function hangoverScene() {
  const bits = [[30, 108, '#d88aa5', 20], [58, 114, '#c9b27a', -30], [96, 116, '#8fb9b2', 60], [168, 114, '#c9b27a', 15], [186, 104, '#d88aa5', -50],
    [210, 116, '#8fb9b2', 35], [140, 118, '#b49ad1', -10], [74, 104, '#b49ad1', 80]].map(([x, y, c, r]) =>
    `<rect x="${x}" y="${y}" width="4" height="2" rx=".5" fill="${c}" transform="rotate(${r} ${x + 2} ${y + 1})" opacity=".85"/>`).join('');
  return `<svg viewBox="0 0 240 120" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="nyh-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#55627a"/><stop offset="1" stop-color="#b9ada0"/></linearGradient>
    <linearGradient id="nyh-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5e7c8c"/><stop offset="1" stop-color="#425a68"/></linearGradient>
    <linearGradient id="nyh-sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9c29a"/><stop offset="1" stop-color="#b39b72"/></linearGradient>
  </defs>
  <rect width="240" height="88" fill="url(#nyh-sky)"/>
  <circle cx="196" cy="40" r="15" fill="#f3e2c0" opacity=".45"/>
  <g fill="#8e94a3" opacity=".75"><ellipse cx="180" cy="44" rx="34" ry="7"/><ellipse cx="206" cy="38" rx="20" ry="6"/><ellipse cx="60" cy="22" rx="30" ry="6"/><ellipse cx="82" cy="18" rx="16" ry="5"/></g>
  <rect y="76" width="240" height="20" fill="url(#nyh-sea)"/>
  <path d="M0 120 V90 Q60 80 124 86 Q184 92 240 84 V120 Z" fill="url(#nyh-sand)"/>
  <g transform="translate(10 80) rotate(-8)">
    <path d="M10 4 Q4 -10 14 -14 Q24 -16 22 -4 Q20 6 12 8 Z" fill="#b5677d" stroke="#6e3546" stroke-width="1.2"/>
    <path d="M12 8 q-4 10 4 16 q6 6 0 14" stroke="#6e3546" stroke-width="1" fill="none"/>
  </g>
  <path d="M34 102 L178 94 L196 110 L44 120 Z" fill="#e9e2d0" stroke="#9d9584" stroke-width="1"/>
  <g fill="#c96f6f" opacity=".85">
    <path d="M52 101 L72 100 L83 118 L62 119 Z"/><path d="M100 98 L120 97 L133 116 L112 117 Z"/><path d="M146 96 L164 95 L180 112 L160 113 Z"/>
  </g>
  ${bits}
  <g class="nyh-picky" transform="translate(54 70) scale(.62) rotate(-5 60 40)">
    <ellipse cx="60" cy="70" rx="50" ry="5" fill="#0000002a"/>
    ${BALL}
    ${shades()}
    <path d="M46 54 q4.5 -4 9 0 q4.5 4 9 0 q4.5 -4 9 0" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <path d="M30 15 L44 20" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M90 13 L76 19" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M94 26 q-3 5 0 7 q3 -2 0 -7" fill="#9fd8ff" stroke="#4a8fbf" stroke-width=".8"/>
    <g transform="translate(16 24) rotate(-64)">${hat('#9c6b86', '#c9b27a', '#8fb9b2')}</g>
    <g>
      <path d="M38 13 Q34 -4 52 -8 Q66 -11 78 -5 Q88 1 82 13 Q60 21 38 13 Z" fill="#a9d6f0" stroke="#3f7fa8" stroke-width="2" stroke-linejoin="round"/>
      <path d="M46 2 q6 -3 10 1 M60 -3 q6 -2 10 2 M50 10 q8 -3 14 0" stroke="#ffffffaa" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      <path d="M80 -4 l9 -8 M80 -4 l11 -1" stroke="#3f7fa8" stroke-width="2.2" stroke-linecap="round"/>
    </g>
  </g>
  <g transform="translate(150 80)">
    <ellipse cx="5" cy="28" rx="8" ry="2" fill="#0000002a"/>
    <rect x="0" y="4" width="10" height="24" rx="3" fill="#cfe9fb" stroke="#6a9cc4" stroke-width="1"/>
    <rect x="0" y="12" width="10" height="7" fill="#ffffff" opacity=".9"/><path d="M2 15.5 h6" stroke="#6a9cc4" stroke-width="1"/>
    <rect x="2.5" y="0" width="5" height="4.5" rx="1" fill="#3a86ff"/>
  </g>
  <g transform="translate(206 112)">
    <path d="M0 0 V-46" stroke="#7a5a2b" stroke-width="3"/>
    <g transform="rotate(5 0 -50)">
      <rect x="-24" y="-64" width="48" height="26" rx="2" fill="#e5cc96" stroke="#7a5a2b" stroke-width="1.5"/>
      <text x="0" y="-53" text-anchor="middle" font-family="Oswald, sans-serif" font-weight="700" font-size="8.5" fill="#5a3a1a">DO NOT</text>
      <text x="0" y="-43" text-anchor="middle" font-family="Oswald, sans-serif" font-weight="700" font-size="8.5" fill="#5a3a1a">DISTURB</text>
    </g>
  </g>
  <g class="nyh-z" font-family="Oswald, sans-serif" font-weight="700" fill="#f1ece2">
    <text x="128" y="62" font-size="8" opacity=".8">z</text><text x="136" y="53" font-size="10" opacity=".7">z</text><text x="146" y="42" font-size="13" opacity=".6">z</text>
  </g>
</svg>`;
}

// ------------------------------------------------------------------ styles
function css() {
  const hatBg = svgUrl(HAT_IMG), leiBg = svgUrl(LEI_IMG), shadesBg = svgUrl(SHADES_IMG), sadHat = svgUrl(SAD_HAT_IMG);
  const wire = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 16"><path d="M0 2 Q16 12 32 2 Q48 12 64 2" stroke="#0b0b10" stroke-width="1.4" fill="none"/>
    <rect x="14.5" y="5.6" width="3" height="2.6" fill="#333"/><rect x="46.5" y="5.6" width="3" height="2.6" fill="#333"/>
    <ellipse cx="16" cy="10.6" rx="2.6" ry="3.4" fill="#ffd166"/><ellipse cx="48" cy="10.6" rx="2.6" ry="3.4" fill="#ff5fa2"/></svg>`);
  const glow = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 16"><circle cx="16" cy="10.6" r="6" fill="#ffd16655"/><circle cx="48" cy="10.6" r="6" fill="#ff5fa255"/></svg>`);
  const dead = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 16"><path d="M0 2 Q16 12 32 2 Q48 12 64 2" stroke="#0b0b10" stroke-width="1.4" fill="none"/>
    <rect x="14.5" y="5.6" width="3" height="2.6" fill="#333"/><rect x="46.5" y="5.6" width="3" height="2.6" fill="#333"/>
    <ellipse cx="16" cy="10.6" rx="2.6" ry="3.4" fill="#5d5a55"/><ellipse cx="48" cy="10.6" rx="2.6" ry="3.4" fill="#6b5f63"/></svg>`);
  return `
.ny-strip{position:relative;display:grid;grid-template-columns:210px minmax(0,1fr);grid-template-areas:"art head" "art body";
  align-items:center;column-gap:.95rem;margin:0 0 .85rem;padding:.55rem 2.75rem .55rem .55rem;
  border-radius:.9rem;overflow:hidden;color:#f5f0e0;isolation:isolate;
  background:linear-gradient(100deg,#0a1033 0%,#21134a 55%,#4a1a4a 100%);border:1px solid rgba(240,199,94,.45);
  box-shadow:0 8px 24px rgba(0,0,0,.35)}
.ny-strip.ny-midnight{background:radial-gradient(120% 160% at 100% 0%,rgba(240,199,94,.22),transparent 55%),linear-gradient(100deg,#0a1033 0%,#2a1450 55%,#5b1f4f 100%);
  border-color:rgba(240,199,94,.7)}
.ny-strip.ny-hangover{background:linear-gradient(100deg,#1d2128 0%,#2a2e35 60%,#37322f 100%);border-color:rgba(170,176,186,.32);color:#e7e2d8;box-shadow:none}
.ny-sky{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden}
.ny-art{grid-area:art;width:100%;aspect-ratio:2/1;border-radius:.6rem;overflow:hidden;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
.ny-art svg{display:block}
.ny-head{grid-area:head;align-self:end;min-width:0}
.ny-body{grid-area:body;align-self:start;min-width:0}
.ny-kicker{font:600 .72rem/1.2 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#F0C75E;margin:0}
.ny-hangover .ny-kicker{color:#9aa3ad}
.ny-title{font:700 1.35rem/1.1 'Oswald',sans-serif;letter-spacing:.02em;margin:.15rem 0 0;color:#fff}
.ny-hangover .ny-title{color:#e9e3d6;font-weight:600}
.ny-count{margin:.2rem 0 0;font:500 .95rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:#e9e4f5}
.ny-count b{font:600 1.65rem/1 'Teko','Oswald',sans-serif;color:#F0C75E;font-variant-numeric:tabular-nums;letter-spacing:.04em;margin-left:.15rem}
.ny-sub{margin:.25rem 0 0;font-size:.84rem;line-height:1.3;color:#d9d3e8}
.ny-hangover .ny-sub{color:#b9b4aa}
.ny-x{position:absolute;top:.3rem;right:.3rem;width:40px;height:40px;border:0;border-radius:999px;background:transparent;color:inherit;
  opacity:.7;font:400 1.5rem/1 system-ui,sans-serif;cursor:pointer}
.ny-x:hover,.ny-x:focus-visible{opacity:1;background:rgba(255,255,255,.1)}
.ny-bonus:empty{display:none}
.ny-bonus{margin-top:.45rem;display:flex;flex-wrap:wrap;align-items:center;gap:.4rem .7rem}
.ny-pop{min-height:44px;padding:0 1.05rem;border:0;border-radius:999px;cursor:pointer;color:#1a1000;
  font:700 .95rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;
  background:linear-gradient(180deg,#ffe08a,#DAA520);box-shadow:0 0 0 2px rgba(240,199,94,.35),0 6px 18px rgba(218,165,32,.35)}
.ny-pop:disabled{opacity:.6;cursor:wait}
.ny-note{font-size:.8rem;color:#d9d3e8}
.ny-done{font:600 .9rem/1.3 'Oswald',sans-serif;letter-spacing:.04em;color:#F0C75E}
.ny-msg{font-size:.85rem;color:#ffd6a5}
.ny-msg:empty{display:none}
.ny-c{position:absolute;top:-12px;width:5px;height:8px;border-radius:1px;opacity:.55;animation:nyDrift linear infinite}
@keyframes nyDrift{to{transform:translateY(190px) rotate(540deg)}}
.ny-fw{transform-box:fill-box;transform-origin:center;animation:nyBurst 3.2s ease-out infinite}
@keyframes nyBurst{0%{transform:scale(.15);opacity:0}12%{opacity:1}60%{transform:scale(1);opacity:.95}100%{transform:scale(1.12);opacity:0}}
.ny-bulb{animation:nyTwinkle 1.6s ease-in-out infinite}
@keyframes nyTwinkle{50%{opacity:.35}}
.ny-2027{animation:nyGlow 2.4s ease-in-out infinite}
@keyframes nyGlow{50%{opacity:.82}}
.nyh-z text{animation:nyZ 3.6s ease-in-out infinite}
.nyh-z text:nth-child(2){animation-delay:.6s}.nyh-z text:nth-child(3){animation-delay:1.2s}
@keyframes nyZ{0%,100%{opacity:.15;transform:translateY(2px)}50%{opacity:.85;transform:translateY(-2px)}}
.ny-bit{position:fixed;top:-14px;width:8px;height:13px;z-index:70;pointer-events:none;border-radius:1px;animation:nyFall 2.8s cubic-bezier(.2,.6,.4,1) forwards}
@keyframes nyFall{to{transform:translateY(105vh) rotate(720deg);opacity:.6}}
@media (max-width:600px){
  .ny-strip{grid-template-columns:124px minmax(0,1fr);grid-template-areas:"art head" "body body";column-gap:.65rem;row-gap:.1rem;
    padding:.45rem .5rem .55rem .45rem}
  .ny-head{align-self:center;padding-right:1.9rem}
  .ny-body{padding:0 .1rem}
  .ny-kicker{font-size:.62rem;letter-spacing:.1em}
  .ny-title{font-size:1.06rem}
  .ny-count{font-size:.82rem}.ny-count b{font-size:1.35rem}
  .ny-sub{font-size:.76rem}
  .ny-x{top:.1rem;right:.1rem}
  .ny-pop{font-size:.84rem;padding:0 .85rem}
}
@media (prefers-reduced-motion:reduce){
  .ny-c,.ny-bit{display:none}
  .ny-fw,.ny-bulb,.ny-2027,.nyh-z text,.ny-lights-b{animation:none}
  .ny-fw{opacity:.95}
}
/* Picky in the party hat (CSS overlays: shell.js repaints [data-picky] with innerHTML). */
html.ny-party [data-picky],html.ny-party .pk-mascot,html.ny-hangover [data-picky],html.ny-hangover .pk-mascot,html.ny-hangover .bm-hero-picky{position:relative}
html.ny-party .pk-mascot::before,html.ny-hangover .pk-mascot::before{content:'';position:absolute;pointer-events:none;background:${hatBg} center/contain no-repeat;
  left:41%;top:-30%;width:22%;height:52%;transform:rotate(14deg);transform-origin:50% 100%}
html.ny-party .pk-mascot::after{content:'';position:absolute;pointer-events:none;background:${leiBg} center/contain no-repeat;left:15%;top:62%;width:70%;height:24%}
html.ny-party [data-picky]:not(:has(.bm-picky-svg))::before,html.ny-hangover [data-picky]:not(:has(.bm-picky-svg))::before{content:'';position:absolute;pointer-events:none;
  background:${hatBg} center/contain no-repeat;left:40%;top:-34%;width:22%;height:52%;transform:rotate(14deg);transform-origin:50% 100%}
html.ny-party [data-picky]:not(:has(.bm-picky-svg))::after{content:'';position:absolute;pointer-events:none;background:${leiBg} center/contain no-repeat;left:15%;top:62%;width:70%;height:24%}
html.ny-hangover .pk-mascot::before{background-image:${sadHat};left:4%;top:-12%;transform:rotate(-58deg)}
html.ny-hangover [data-picky]:not(:has(.bm-picky-svg))::before{background-image:${sadHat};left:4%;top:-14%;transform:rotate(-58deg)}
html.ny-hangover .pk-mascot::after{content:'';position:absolute;pointer-events:none;background:${shadesBg} center/contain no-repeat;left:18%;top:20%;width:64%;height:24%}
html.ny-hangover [data-picky]:not(:has(.bm-picky-svg))::after{content:'';position:absolute;pointer-events:none;background:${shadesBg} center/contain no-repeat;left:17%;top:19%;width:66%;height:25%}
html.ny-hangover .bm-hero-picky::after{content:'';position:absolute;pointer-events:none;background:${shadesBg} center/contain no-repeat;left:25.5%;top:45%;width:43.5%;height:16%}
/* The casino hero: string lights and confetti (party), the lights out and the confetti swept into a corner (hangover). */
html.ny-on .cz-hero{position:relative;isolation:isolate}
.ny-hero-deco{position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;overflow:hidden}
.ny-lights{position:absolute;left:0;right:0;top:0;height:16px;background:${wire} 0 0/64px 16px repeat-x}
.ny-lights-b{background:${glow} 0 0/64px 16px repeat-x;animation:nyTwinkle 1.8s ease-in-out infinite}
.ny-hero-deco.is-out .ny-lights{background-image:${dead}}
.ny-hero-deco.is-out .ny-lights-b{display:none}
.ny-hero-confetti{position:absolute;inset:0;opacity:.55;background:
  radial-gradient(circle at 12% 80%,#ff5fa2 0 2px,transparent 3px),radial-gradient(circle at 28% 30%,#ffd166 0 2px,transparent 3px),
  radial-gradient(circle at 46% 88%,#5ee6d0 0 2px,transparent 3px),radial-gradient(circle at 63% 26%,#ff8a3d 0 2px,transparent 3px),
  radial-gradient(circle at 78% 76%,#c77dff 0 2px,transparent 3px),radial-gradient(circle at 92% 40%,#ffd166 0 2px,transparent 3px)}
.ny-hero-deco.is-out .ny-hero-confetti{opacity:.3;filter:saturate(.4)}
@media (max-width:600px){.ny-lights,.ny-lights-b{top:-2px;height:10px;background-size:40px 10px}}
`;
}

// ------------------------------------------------------------------ copy
function copy(ph, t) {
  const casino = page() === 'casino';
  if (ph === 'nye') {
    return {
      kicker: "Picky's New Year's Eve beach party",
      title: 'Live from Aruba',
      count: true,
      sub: casino
        ? 'Be on the casino floor at 10:00 PM Central: Picky pops the bubbly, 2,027 Picky Bucks each, until 10:30 or until it runs out.'
        : "That's 10:00 PM Central. Ring it in with Picky and still make bedtime.",
    };
  }
  if (ph === 'nye-midnight') {
    const afterCentral = chicagoParts(t).h < 22;
    return {
      kicker: "Picky's beach party, live from Aruba",
      title: 'Happy New Year from Aruba!',
      sub: afterCentral ? "It's 2027 everywhere now. Picky is still dancing." : "It's 2027 on Picky's beach. Central catches up at midnight.",
    };
  }
  return {
    kicker: 'January 1, 2027',
    title: 'Picky is... recovering.',
    sub: casino ? 'The casino is open. Picky is not. Bowl games all day.' : 'Bowl games all day. Please text quietly.',
  };
}

// ------------------------------------------------------------------ the strip
const state = { phase: null, strip: null, tick: null, timer: null, bonus: null, bonusBusy: false, bonusMsg: '', casinoReady: false };
const hideKey = ph => 'ny_hide_' + ph;
const hidden = ph => { try { return sessionStorage.getItem(hideKey(ph)) === '1'; } catch (e) { return false; } };

function ensureCss() {
  if (document.getElementById('ny-css')) return;
  const s = document.createElement('style');
  s.id = 'ny-css';
  s.textContent = css();
  document.head.appendChild(s);
}

function mountPoint() {
  const p = page();
  if (p === 'casino') { const m = document.querySelector('main.cz-wrap'); if (m) return { el: m, how: 'afterbegin' }; }
  if (p === 'bowlmania') { const m = document.querySelector('main.bm-wrap'); if (m) return { el: m, how: 'afterbegin' }; }
  const nav = document.getElementById('site-nav');
  return nav ? { el: nav, how: 'afterend' } : null;
}

function confettiBits(n) {
  if (reduced()) return '';
  const colors = ['#F0C75E', '#ff5fa2', '#5ee6d0', '#ff8a3d', '#c77dff', '#ffffff'];
  return Array.from({ length: n }, (_, i) => {
    const left = ((i * 37) % 100) + (i % 3) * 0.7;
    const dur = 5 + (i % 5) * 1.3;
    const delay = -((i * 0.9) % dur);
    return `<i class="ny-c" style="left:${left.toFixed(1)}%;background:${colors[i % colors.length]};animation-duration:${dur.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s"></i>`;
  }).join('');
}

function renderStrip(ph) {
  const t = now();
  const c = copy(ph, t);
  const el = document.createElement('section');
  el.className = 'ny-strip ' + (ph === 'nye' ? 'ny-countdown' : ph === 'nye-midnight' ? 'ny-midnight' : 'ny-hangover');
  el.setAttribute('aria-label', ph === 'hangover' ? "Picky's New Year's Day" : "Picky's New Year's Eve beach party");
  el.dataset.testid = 'ny-strip';
  el.dataset.phase = ph;
  el.innerHTML = `
    <div class="ny-sky" aria-hidden="true">${ph === 'hangover' ? '' : confettiBits(ph === 'nye' ? 10 : 18)}</div>
    <div class="ny-art" aria-hidden="true">${ph === 'hangover' ? hangoverScene() : partyScene(ph === 'nye-midnight')}</div>
    <div class="ny-head">
      <p class="ny-kicker"></p>
      <h2 class="ny-title" data-testid="ny-title"></h2>
      ${c.count ? '<p class="ny-count" data-testid="ny-count">Midnight in Aruba in <b data-ny-count></b></p>' : ''}
    </div>
    <div class="ny-body">
      <p class="ny-sub" data-testid="ny-sub"></p>
      <div class="ny-bonus" data-testid="ny-bonus" aria-live="polite"></div>
    </div>
    <button type="button" class="ny-x" aria-label="Hide the New Year's banner" data-testid="ny-close">&times;</button>`;
  el.querySelector('.ny-kicker').textContent = c.kicker;
  el.querySelector('.ny-title').textContent = c.title;
  el.querySelector('.ny-sub').textContent = c.sub;
  el.querySelector('.ny-x').addEventListener('click', () => {
    try { sessionStorage.setItem(hideKey(ph), '1'); } catch (e) { /* hides for this page view only */ }
    el.remove();
    state.strip = null;
  });
  return el;
}

function paintCount() {
  const b = state.strip && state.strip.querySelector('[data-ny-count]');
  if (b) b.textContent = countdownText(now());
}

// The casino hero: string lights, confetti.
function heroDeco(ph) {
  const hero = document.querySelector('.cz-hero');
  let d = document.querySelector('.ny-hero-deco');
  if (ph === 'off' || !hero) { if (d) d.remove(); return; }
  if (!d) {
    d = document.createElement('div');
    d.className = 'ny-hero-deco';
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = '<i class="ny-hero-confetti"></i><i class="ny-lights"></i><i class="ny-lights ny-lights-b"></i>';
    hero.insertBefore(d, hero.firstChild);
  }
  d.classList.toggle('is-out', ph === 'hangover');
}

// A short confetti shower over the page (decoration: pointer-events none, removed after 4 s).
function burst(n = 60) {
  if (reduced()) return;
  const colors = ['#F0C75E', '#ff5fa2', '#5ee6d0', '#ff8a3d', '#c77dff', '#ffffff'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.className = 'ny-bit';
    c.style.left = Math.round(Math.random() * 100) + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = (Math.random() * 0.7).toFixed(2) + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 4200);
  }
}

// ------------------------------------------------------------------ the casino bonus
let supa = null;
async function client() {
  if (!supa) supa = (await import('./supabaseClient.js')).supabase;
  return supa;
}

function casinoIn() {
  const c = document.getElementById('cz-casino');
  return !!c && !c.hidden;
}

async function loadBonus() {
  if (page() !== 'casino' || state.bonus || !casinoIn()) return;
  if (Date.now() < (state.bonusAsk || 0)) return;   // the tick is every second: a refused or slow read tries again in 10
  state.bonusAsk = Date.now() + 10000;
  try {
    const { data, error } = await (await client()).rpc('casino_nye');
    if (!error && data) state.bonus = data;
  } catch (e) { /* decoration: no button */ }
  paintBonus();
}

function paintBonus() {
  const box = state.strip && state.strip.querySelector('.ny-bonus');
  if (!box) return;
  const t = now();
  const b = state.bonus;
  const x = state.strip.querySelector('.ny-x');
  let html = '';
  let showX = true;
  if (page() === 'casino' && state.phase === 'nye-midnight' && b) {
    if (b.claimed) {
      html = `<span class="ny-done" data-testid="ny-bonus-done">Bubbly popped: +${fmt(b.paid)} Picky Bucks. Happy New Year.</span>`;
    } else if (bonusOpenAt(t)) {
      showX = false;   // the bonus is the point for these 30 minutes
      html = `<button type="button" class="ny-pop" data-testid="ny-bonus-claim">Pop the bubbly: +${fmt(b.amount || BONUS_CHIPS)}</button>
        <span class="ny-note">Until 10:30 PM Central or until it runs out. Once each.</span>`;
    }
  }
  html += `<span class="ny-msg" data-testid="ny-bonus-msg"></span>`;
  box.innerHTML = html;
  box.querySelector('.ny-msg').textContent = state.bonusMsg;
  if (x) x.hidden = !showX;
  const pop = box.querySelector('.ny-pop');
  if (pop) pop.addEventListener('click', claim);
}

function picky(line) {
  const says = document.getElementById('cz-says');
  if (says) { says.textContent = line; says.title = line; }
}

async function claim(ev) {
  if (state.bonusBusy) return;
  state.bonusBusy = true;
  const btn = ev && ev.currentTarget;
  if (btn) btn.disabled = true;
  state.bonusMsg = '';
  try {
    const { data, error } = await (await client()).rpc('casino_nye_claim');
    if (error) {
      const m = String(error.message || '');
      state.bonusMsg = /failed to fetch|load failed|network/i.test(m) ? 'Lost the connection. Check your signal and try again.'
        : m.replace(/^casino:\s*/i, '').replace(/^./, ch => ch.toUpperCase());
    } else if (data && data.ok && Number(data.paid) > 0 && !data.already) {
      state.bonus = data;
      burst(90);
      picky(`Happy New Year from Aruba. ${fmt(data.paid)} Picky Bucks, on the house. The house wants them back by 10:31.`);
    } else if (data) {
      if (data.claimed) state.bonus = data;
      state.bonusMsg = data.already ? '' : (data.message || '');
    }
    // the header balance comes from the server (shell.js listens for this)
    document.dispatchEvent(new CustomEvent('casino:resync'));
  } catch (e) {
    state.bonusMsg = 'Lost the connection. Check your signal and try again.';
  } finally {
    state.bonusBusy = false;
    paintBonus();
  }
}

// ------------------------------------------------------------------ phases
function setPhase(ph) {
  const root = document.documentElement;
  root.classList.toggle('ny-on', ph !== 'off');
  root.classList.toggle('ny-party', ph === 'nye' || ph === 'nye-midnight');
  root.classList.toggle('ny-hangover', ph === 'hangover');
  if (state.strip && state.strip.dataset.phase !== ph) { state.strip.remove(); state.strip = null; }
  const was = state.phase;
  state.phase = ph;
  if (ph === 'off') { heroDeco('off'); return; }
  ensureCss();
  if (page() === 'casino') heroDeco(ph);
  if (!state.strip && !hidden(ph)) {
    const at = mountPoint();
    if (at) {
      state.strip = renderStrip(ph);
      at.el.insertAdjacentElement(at.how, state.strip);
    }
  }
  paintCount();
  paintBonus();
  if (was === 'nye' && ph === 'nye-midnight') burst(80);   // the flip, live
}

// The countdown ticks every second; the casino also ticks through the bonus half hour
// (the button shows at 22:00 and goes at 22:30). Otherwise one timer to the next phase.
function schedule() {
  clearInterval(state.tick);
  clearTimeout(state.timer);
  const t = now();
  const ph = state.phase;
  if (ph === 'nye' || (ph === 'nye-midnight' && page() === 'casino' && t < BONUS_END)) {
    state.tick = setInterval(step, 1000);
    return;
  }
  const left = nextChangeIn(t);
  if (left !== null && left < 2 ** 31 - 1) state.timer = setTimeout(step, left + 50);
}

function step() {
  try {
    const t = now();
    const ph = phaseAt(t);
    if (ph !== state.phase) { setPhase(ph); schedule(); }
    paintCount();
    if (page() === 'casino' && ph === 'nye-midnight') {
      if (!state.bonus && casinoIn()) loadBonus();
      const btn = state.strip && state.strip.querySelector('.ny-pop');
      if ((btn && !bonusOpenAt(t)) || (!btn && bonusOpenAt(t) && state.bonus && !state.bonus.claimed)) paintBonus();
      if (t >= BONUS_END) schedule();
    }
    if (page() === 'casino') heroDeco(state.phase);   // the hero shows once the shell lets this member in
  } catch (e) {
    console.warn('newyear tick failed:', e);
  }
}

function start() {
  setPhase(phaseAt(now()));
  schedule();
  // The casino hero and the bonus wait for the shell to let this member in.
  if (page() === 'casino' && state.phase !== 'off') {
    let tries = 0;
    const wait = setInterval(() => {
      if (casinoIn() || ++tries > 120) { clearInterval(wait); step(); }
    }, 500);
  }
}

try {
  start();
} catch (e) {
  console.warn('newyear failed:', e);
}
