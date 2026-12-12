// js/casino/vegas.js: PICKY'S CASINO LAS VEGAS, THE PLAYERS CLUBS, THE HEIST AND
// EVIL PICKY'S CASINO (Charlie, 2026-12-12).
//
// The server owns every rule (migration 20261212130000_casino_vegas.sql): the
// invite when a wallet crosses 100,000, the 50,000 gift (once per invite), the
// Vegas room (+2% on wins, Evil -2%), the kick-out under 100,000, the Players
// Clubs' automatic 1,000 reloads, and the heist's roll (1 in 5, drawn in
// Postgres). This module is the show:
//   * the gold invitation (Accept / Not now; Not now asks again next visit),
//   * the trip: jet on the tarmac, the butler, the flight over the Strip, the
//     car, the doorman, the resort lobby, Picky's handshake, a seat and a game,
//   * the Vegas and Evil room looks, and the bar on the main floor,
//   * security's throw-out (once per kick), the curb in the rain, the heist
//     (undercover, the vault, the shootout with Mr. Picky, then the getaway or
//     the jail cell), Evil Picky's welcome, and the club reload toasts.
// Cinematics can be skipped after the first viewing; prefers-reduced-motion gets
// still frames. CSS and inline SVG only. No em dashes in copy.

import { PICKY_SVG } from './shell.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
};

export const VEGAS_ROOMS = ['vegas', 'evil'];
export const INVITE_TEXT = (gift, pct) => `You have been invited on an all-inclusive trip to Picky's Casino in Las Vegas. `
  + `As a token of our gratitude for your loyalty, we would like to offer you ${fmt(gift)} Picky Bucks `
  + `and a ${pct}% boost on every casino game while you are our guest. Would you like to accept?`;
export const KICK_TEXT = "Security has informed us that you are no longer welcome at Picky's Casino Las Vegas.";
export const EVIL_KICK_TEXT = "Evil Picky's demons have informed us that you are no longer welcome at Evil Picky's Casino.";
export const EVIL_GREETING = name => `Welcome to my casino, Mr. ${name}. I knew you'd be back. Everyone comes back.`;
export const EVIL_SIGN = 'The house always wins. Here it wins a little more.';
export const GREETING = name => `Welcome to my casino, Mr. ${name}. We're very thrilled to have you here.`;
export const clubToast = club => (club === 'evil'
  ? "Evil Picky's Players Club: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club courtesy: $1,000 added. Welcome back.');
export const bailText = club => (club === 'evil'
  ? "Evil Picky's Players Club posted your bail: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club posted your bail: $1,000 added');

// ---------- art ----------

// The house Picky, unchanged; Evil Picky is the same art recolored.
const evilSvg = () => PICKY_SVG
  .replace('#8B4A1C', '#4a0b0b').replace('#4a2810', '#1a0202').replace('#a7622a', '#7f1d1d')
  .replace(/fill="#fff"/g, 'fill="#ffd7d7"').replace(/fill="#111"/g, 'fill="#ff1f1f"');

// Picky as a figure inside a scene's SVG: the house art itself (nested, untouched),
// plus legs and an arm; Evil Picky adds horns, a cape and glowing red eyes.
// pose: 'shake' (arm out to the left), 'blaster' (a toy blaster), 'fist' (raised).
export function pickyFig(x, y, s, { evil = false, cls = '', pose = 'shake' } = {}) {
  const ink = evil ? '#1a0202' : '#2a1708';
  const body = (evil ? evilSvg() : PICKY_SVG).replace('width="100%" height="100%"', 'x="0" y="0" width="120" height="80"');
  const arm = pose === 'fist'
    ? `<g class="cv-pk-arm is-fist"><path d="M14 40 Q-4 30 -8 4" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/><circle cx="-8" cy="0" r="9" fill="#f5efe4" stroke="${ink}" stroke-width="2.5"/></g>`
    : `<g class="cv-pk-arm"><path d="M14 42 Q-4 34 -26 42" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/>
      ${pose === 'blaster' ? '<rect x="-52" y="36" width="24" height="10" rx="2" fill="#22c55e" stroke="#14532d"/><rect x="-58" y="37" width="7" height="8" fill="#f97316"/>' : ''}
      <circle cx="-30" cy="42" r="8" fill="#f5efe4" stroke="${ink}" stroke-width="2.5"/></g>`;
  return `<g class="cv-pk ${cls}" transform="translate(${x} ${y}) scale(${s})" style="--x:${x}px;--y:${y}px;--s:${s}">
    ${evil ? `<path d="M14 22 Q60 6 106 22 L122 124 Q60 108 -2 124 Z" fill="#7f1d1d" stroke="${ink}" stroke-width="3"/><path d="M14 22 Q60 34 106 22" fill="none" stroke="#dc2626" stroke-width="3"/>` : ''}
    <path d="M46 68 L42 108 L28 116 M74 68 L78 108 L92 116" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    ${body}
    ${evil ? `<path d="M28 18 Q16 -6 32 -20 Q32 2 42 14 Z M92 18 Q104 -6 88 -20 Q88 2 78 14 Z" fill="#e5e5e5" stroke="${ink}" stroke-width="2.5"/>
      <circle class="cv-eyeglow" cx="49" cy="27" r="5" fill="#ff1f1f"/><circle class="cv-eyeglow" cx="73" cy="27" r="5" fill="#ff1f1f"/>` : ''}
    ${arm}</g>`;
}

// The player: a guest in a suit (or a waiter, with shades and a fake mustache).
export function guest(x, y, { cls = '', waiter = false, s = 1, arm = false } = {}) {
  const suit = waiter ? '#f8fafc' : '#111827';
  return `<g class="cv-guest ${cls}" transform="translate(${x} ${y}) scale(${s})">
    <g class="cv-guest-in">
      <ellipse cx="0" cy="78" rx="18" ry="4" fill="rgba(0,0,0,.35)"/>
      <path class="cv-leg-a" d="M-6 46 L-8 76" stroke="#0b0b0f" stroke-width="7" stroke-linecap="round"/>
      <path class="cv-leg-b" d="M6 46 L8 76" stroke="#0b0b0f" stroke-width="7" stroke-linecap="round"/>
      <rect x="-14" y="10" width="28" height="40" rx="8" fill="${suit}"/>
      ${waiter ? '<path d="M-4 12 L0 20 L4 12 Z" fill="#111"/><rect x="-14" y="30" width="28" height="4" fill="#111"/>'
        : '<path d="M-5 10 L0 26 L5 10 Z" fill="#f8fafc"/><path d="M-2 13 L0 24 L2 13 Z" fill="#b91c1c"/>'}
      <circle cx="0" cy="0" r="12" fill="#e8b98a"/>
      <path d="M-12 -2 Q0 -18 12 -2 Q8 -10 0 -10 Q-8 -10 -12 -2" fill="#3b2412"/>
      ${arm ? `<g class="cv-g-arm"><path d="M10 18 Q22 22 30 24" stroke="${suit}" stroke-width="7" stroke-linecap="round" fill="none"/><circle cx="34" cy="24" r="5" fill="#e8b98a"/></g>` : ''}
      ${waiter ? '<rect x="-11" y="-3" width="22" height="6" rx="3" fill="#0b0b0f"/><path d="M-9 6 Q0 2 9 6 Q4 9 0 7 Q-4 9 -9 6" fill="#3b2412"/>' : ''}
    </g></g>`;
}

export const SKY = `<defs><linearGradient id="cvSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050816"/><stop offset=".7" stop-color="#1b1f4b"/><stop offset="1" stop-color="#4c1d5f"/></linearGradient>
  <linearGradient id="cvGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff7d6"/><stop offset=".45" stop-color="#F0C75E"/><stop offset=".55" stop-color="#a16207"/><stop offset="1" stop-color="#fff2b8"/></linearGradient></defs>`;
export const stars = n => Array.from({ length: n }, (_, i) =>
  `<circle class="cv-star" style="animation-delay:${((i * 0.37) % 2.4).toFixed(2)}s" cx="${(i * 73) % 360}" cy="${(i * 41) % 200}" r="${i % 3 ? 1 : 1.6}" fill="#fff"/>`).join('');

// An original skyline: plain towers with neon trim (no real casino's shapes or names).
export function skyline(y = 330, evil = false) {
  const towers = [[0, 90, 40], [36, 150, 34], [66, 110, 30], [92, 190, 38], [128, 130, 30], [156, 220, 44], [198, 140, 32], [226, 175, 36], [260, 120, 30], [288, 200, 40], [326, 100, 34]];
  const neon = evil ? ['#ef4444', '#f97316', '#b91c1c'] : ['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'];
  return `<g class="cv-skyline">${towers.map(([x, h, w], i) => `
    <rect x="${x}" y="${y - h}" width="${w}" height="${h}" fill="${evil ? '#140303' : '#0b0d1f'}"/>
    <rect x="${x}" y="${y - h}" width="${w}" height="3" fill="${neon[i % neon.length]}" class="cv-neon" style="animation-delay:${(i * 0.3).toFixed(1)}s"/>
    ${Array.from({ length: Math.floor(h / 22) }, (_, r) => `<rect x="${x + 6}" y="${y - h + 12 + r * 22}" width="${w - 12}" height="4" fill="${neon[(i + r) % neon.length]}" opacity=".35"/>`).join('')}`).join('')}</g>`;
}

const bubble = (text, cls = '') => `<div class="cv-bubble ${cls}" data-testid="casino-cine-bubble">${esc(text)}</div>`;

// ---------- the scenes ----------

const VEGAS_SCENES = [
  { id: 'tarmac', ms: 3600, cap: c => `Your jet is fueled and waiting, Mr. ${c.name}.`, svg: () => `${SKY}
    <rect width="360" height="520" fill="url(#cvSky)"/>${stars(40)}
    <rect y="380" width="360" height="140" fill="#1f2937"/><rect y="378" width="360" height="4" fill="#374151"/>
    ${Array.from({ length: 9 }, (_, i) => `<circle class="cv-blink" style="animation-delay:${i * 0.2}s" cx="${20 + i * 40}" cy="470" r="3" fill="#60a5fa"/>`).join('')}
    <g class="cv-jet-park">
      <path d="M40 330 Q60 300 140 296 L300 296 Q340 300 350 318 Q340 336 300 338 L80 338 Q48 338 40 330 Z" fill="#f8fafc"/>
      <path d="M300 296 L330 250 L346 250 L334 300 Z" fill="#e2e8f0"/><path d="M180 330 L250 370 L272 370 L230 330 Z" fill="#cbd5e1"/>
      ${[0, 1, 2, 3, 4, 5].map(i => `<ellipse cx="${130 + i * 26}" cy="312" rx="7" ry="5" fill="#1e3a5f"/>`).join('')}
      <path d="M44 322 L84 312 L84 330 Z" fill="#1e3a5f"/><rect x="60" y="334" width="250" height="3" fill="url(#cvGold)"/>
      <rect x="120" y="338" width="10" height="40" fill="#475569"/><rect x="270" y="338" width="10" height="40" fill="#475569"/>
      <path d="M92 336 L60 396 L76 396 L106 336 Z" fill="#cbd5e1"/><path d="M95 336 L66 392 L74 392 L101 336 Z" fill="#b91c1c"/></g>
    <rect x="-40" y="396" width="140" height="10" fill="#b91c1c"/>
    ${guest(40, 318, { cls: 'cv-board', s: .9 })}` },
  { id: 'cabin', ms: 3800, bubble: c => `Your seafood and caviar, Mr. ${c.name}.`, svg: () => `${SKY}
    <rect width="360" height="520" fill="#efe4cf"/><rect y="400" width="360" height="120" fill="#7c5a3a"/>
    ${[50, 170, 290].map(x => `<g><ellipse cx="${x}" cy="150" rx="34" ry="46" fill="#cbd5e1"/><ellipse cx="${x}" cy="150" rx="28" ry="40" fill="#7dd3fc"/>
      <g class="cv-clouds"><ellipse cx="${x - 10}" cy="160" rx="16" ry="7" fill="#fff"/><ellipse cx="${x + 14}" cy="140" rx="12" ry="5" fill="#fff"/></g></g>`).join('')}
    <path d="M30 420 L30 280 Q30 250 70 250 L110 250 Q130 250 130 280 L130 360 L200 360 L200 420 Z" fill="#f5ecd9" stroke="#c9b48a" stroke-width="3"/>
    ${guest(110, 300, { s: 1 })}
    <g class="cv-butler" transform="translate(262 260)">
      <rect x="-20" y="18" width="40" height="70" rx="10" fill="#0b0b0f"/><path d="M-7 18 L0 40 L7 18 Z" fill="#fff"/><path d="M-6 22 L0 26 L6 22 L0 18 Z" fill="#111"/>
      <path d="M-10 88 L-12 140 M10 88 L12 140" stroke="#0b0b0f" stroke-width="10" stroke-linecap="round"/>
      <circle cx="0" cy="0" r="16" fill="#e8b98a"/><path d="M-16 -4 Q0 -22 16 -4" fill="#9ca3af"/><path d="M-8 8 Q0 12 8 8" stroke="#3b2412" stroke-width="2" fill="none"/>
      <path d="M-20 36 L-62 30" stroke="#0b0b0f" stroke-width="9" stroke-linecap="round"/><circle cx="-64" cy="30" r="6" fill="#fff"/>
      <ellipse cx="-78" cy="26" rx="34" ry="6" fill="#e5e7eb" stroke="#9ca3af"/>
      <g class="cv-cloche"><path d="M-104 24 Q-78 -10 -52 24 Z" fill="#d1d5db" stroke="#9ca3af"/><circle cx="-78" cy="6" r="3" fill="#9ca3af"/></g>
      <g class="cv-caviar"><ellipse cx="-86" cy="20" rx="9" ry="4" fill="#111"/><path d="M-74 22 Q-64 8 -56 20 Q-62 26 -74 22" fill="#ef4444"/></g></g>` },
  { id: 'flyover', ms: 3600, cap: () => 'Las Vegas, tonight.', svg: () => `${SKY}
    <rect width="360" height="520" fill="url(#cvSky)"/>${stars(60)}<circle cx="290" cy="80" r="26" fill="#fef3c7" opacity=".9"/>
    ${skyline(460)}<rect y="460" width="360" height="60" fill="#05060f"/>
    <g class="cv-fly"><path d="M0 0 Q8 -8 40 -8 L80 -8 Q92 -6 96 0 Q92 6 80 6 L10 6 Q2 6 0 0 Z" fill="#f8fafc"/><path d="M40 0 L58 18 L66 18 L56 0 Z" fill="#cbd5e1"/>
      <path d="M78 -8 L88 -22 L94 -22 L90 -6 Z" fill="#e2e8f0"/><circle class="cv-blink" cx="94" cy="-20" r="2.5" fill="#ef4444"/></g>` },
  { id: 'strip', ms: 3800, cap: () => 'Down the Strip.', svg: () => `${SKY}
    <rect width="360" height="520" fill="url(#cvSky)"/>${stars(24)}
    <g class="cv-signs">${["PICKY'S", 'LUCKY LOSER', 'FUMBLE CLUB', 'BAD BEAT', 'TWO-POINT TRY', "PICKY'S", 'LUCKY LOSER'].map((t, i) => `
      <g transform="translate(${i * 150} ${170 + (i % 2) * 60})"><rect x="0" y="0" width="${t.length * 13 + 20}" height="40" rx="8" fill="#0b0d1f" stroke="${['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'][i % 4]}" stroke-width="3" class="cv-neon"/>
      <text x="10" y="28" font-family="Georgia,serif" font-weight="700" font-size="20" fill="${['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'][i % 4]}">${t}</text></g>`).join('')}</g>
    <rect y="360" width="360" height="160" fill="#111318"/><g class="cv-dashes">${Array.from({ length: 14 }, (_, i) => `<rect x="${i * 50}" y="436" width="26" height="5" fill="#facc15"/>`).join('')}</g>
    <g class="cv-car" transform="translate(110 380)"><path d="M0 40 Q4 22 30 18 L56 2 Q66 -2 96 -2 L120 2 L146 18 Q170 22 172 40 L172 50 L0 50 Z" fill="#050505" stroke="#374151"/>
      <path d="M62 6 L94 4 L116 6 L136 18 L52 18 Z" fill="#1f2937"/><circle cx="36" cy="50" r="13" fill="#111" stroke="#6b7280" stroke-width="3" class="cv-wheel"/>
      <circle cx="138" cy="50" r="13" fill="#111" stroke="#6b7280" stroke-width="3" class="cv-wheel"/><path d="M168 30 L240 18 L240 50 Z" fill="#fef9c3" opacity=".35"/><rect x="164" y="28" width="8" height="6" fill="#fef9c3"/></g>` },
  { id: 'door', ms: 3400, cap: () => "Welcome to Picky's Casino Las Vegas.", svg: c => `${SKY}
    <rect width="360" height="520" fill="#0b0712"/>
    <rect x="30" y="60" width="300" height="70" rx="10" fill="#0b0712" stroke="url(#cvGold)" stroke-width="4"/>
    <text x="180" y="94" text-anchor="middle" font-family="Georgia,serif" font-size="22" font-weight="700" fill="url(#cvGold)" letter-spacing="2">PICKY'S CASINO</text>
    <text x="180" y="118" text-anchor="middle" font-family="Georgia,serif" font-size="14" fill="#F0C75E" letter-spacing="6">LAS VEGAS</text>
    ${[50, 290].map(x => `<rect x="${x}" y="140" width="20" height="260" fill="url(#cvGold)"/>`).join('')}
    <rect x="80" y="160" width="200" height="240" fill="#1a1206"/>
    <rect class="cv-door-l" x="80" y="160" width="100" height="240" fill="#3a2a0e" stroke="url(#cvGold)" stroke-width="3"/>
    <rect class="cv-door-r" x="180" y="160" width="100" height="240" fill="#3a2a0e" stroke="url(#cvGold)" stroke-width="3"/>
    <path d="M150 400 L210 400 L300 520 L60 520 Z" fill="#991b1b"/>
    <g class="cv-doorman" transform="translate(258 330)"><rect x="-16" y="0" width="32" height="64" rx="8" fill="#7f1d1d"/><path d="M-16 20 L16 20" stroke="#F0C75E" stroke-width="3"/>
      <circle cx="0" cy="-12" r="12" fill="#c68b59"/><rect x="-12" y="-36" width="24" height="18" fill="#111"/><rect x="-16" y="-20" width="32" height="4" fill="#111"/>
      <path d="M-6 64 L-8 90 M6 64 L8 90" stroke="#111" stroke-width="8" stroke-linecap="round"/></g>
    ${guest(150, 380, { cls: 'cv-walkin', s: 1.1 })}` },
  { id: 'lobby', ms: 3800, cap: () => 'Marble, gold, and a fountain that never stops showing off.', svg: () => lobbySvg(false) },
  { id: 'greet', ms: 5200, bubble: c => GREETING(c.name), svg: () => lobbySvg(false, true) + handshake(false) },
  { id: 'table', hold: true, cap: () => 'Your table is ready. What are we playing?', svg: () => tableSvg(false) },
];

function lobbySvg(evil, dim = false) {
  const g = evil ? '#7f1d1d' : 'url(#cvGold)';
  return `${SKY}<defs><linearGradient id="cvMarble" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${evil ? '#1a0505' : '#f5f1ea'}"/><stop offset=".5" stop-color="${evil ? '#2b0a0a' : '#e7dfd2'}"/><stop offset="1" stop-color="${evil ? '#0d0202' : '#fbf8f3'}"/></linearGradient>
    <radialGradient id="cvLava" cx=".5" cy="1" r=".8"><stop offset="0" stop-color="#f97316"/><stop offset=".4" stop-color="#b91c1c"/><stop offset="1" stop-color="#120202"/></radialGradient></defs>
  <rect width="360" height="520" fill="${evil ? 'url(#cvLava)' : '#1a1530'}"/>
  ${evil ? `<path d="M0 230 L90 120 L130 150 L180 60 L230 150 L270 120 L360 230 Z" fill="#1a0202"/><path class="cv-lava" d="M170 64 L180 60 L190 64 L200 140 L160 140 Z" fill="#f97316"/>`
    : `<g opacity=".9">${Array.from({ length: 7 }, (_, i) => `<path d="M${i * 60} 0 L${i * 60} 120 M0 ${i * 20} L360 ${i * 20}" stroke="#c7d2fe" stroke-width="1" opacity=".35"/>`).join('')}${stars(30)}</g>`}
  ${[60, 180, 300].map(x => `<g class="cv-chand" transform="translate(${x} 130)"><line x1="0" y1="-20" x2="0" y2="0" stroke="${g}" stroke-width="2"/>
    <path d="M-30 10 Q0 30 30 10" fill="none" stroke="${g}" stroke-width="3"/>${evil
      ? '<circle cx="0" cy="18" r="9" fill="#e5e5e5"/><circle cx="-3" cy="16" r="2" fill="#111"/><circle cx="3" cy="16" r="2" fill="#111"/><path d="M-3 23 L3 23" stroke="#111"/>'
      : [-24, -12, 0, 12, 24].map(d => `<path class="cv-crystal" d="M${d} 18 L${d + 3} 24 L${d} 32 L${d - 3} 24 Z" fill="#f5fbff"/>`).join('')}
    <circle cx="0" cy="12" r="20" fill="${evil ? '#f97316' : '#ffd36b'}" opacity=".25"/></g>`).join('')}
  ${[20, 320].map(x => `<rect x="${x}" y="170" width="20" height="230" fill="${g}"/>`).join('')}
  <rect y="400" width="360" height="120" fill="url(#cvMarble)"/>
  ${Array.from({ length: 6 }, (_, i) => `<path d="M${i * 72 - 40} 520 L${180 + (i - 2.5) * 16} 400" stroke="${evil ? '#450a0a' : '#d6c7a8'}" stroke-width="1.5"/>`).join('')}
  ${evil ? `<g class="cv-flames">${[40, 110, 250, 320].map(x => `<path class="cv-flame" d="M${x} 400 Q${x - 14} 372 ${x} 344 Q${x + 14} 372 ${x} 400" fill="#f97316"/><path class="cv-flame" d="M${x} 400 Q${x - 7} 384 ${x} 366 Q${x + 7} 384 ${x} 400" fill="#fde047"/>`).join('')}</g>
    <text x="180" y="200" text-anchor="middle" font-family="Georgia,serif" font-size="13" fill="#fca5a5" letter-spacing="1">${EVIL_SIGN}</text>`
    : `<g class="cv-fountain"><ellipse cx="180" cy="420" rx="90" ry="16" fill="#93c5fd" stroke="url(#cvGold)" stroke-width="4"/>
    ${[-60, -30, 0, 30, 60].map((d, i) => `<path class="cv-jetw" style="animation-delay:${i * 0.15}s" d="M180 418 Q${180 + d / 2} ${300 - Math.abs(d)} ${180 + d} 416" fill="none" stroke="#e0f2fe" stroke-width="3" stroke-linecap="round"/>`).join('')}</g>`}
  ${dim ? '<rect width="360" height="520" fill="rgba(0,0,0,.25)"/>' : guest(180, 430, { cls: 'cv-stroll', s: 1 })}`;
}

// The guest and Picky meet in the middle of the lobby and shake on it.
function handshake(evil) {
  return `${guest(112, 342, { s: 1.4, arm: true, cls: 'cv-shaker' })}${pickyFig(190, 330, 1.1, { evil, cls: 'cv-walkup' })}`;
}

function tableSvg(evil) {
  return `${SKY}<rect width="360" height="520" fill="${evil ? '#120202' : '#0b0712'}"/>
  <ellipse cx="180" cy="300" rx="170" ry="120" fill="${evil ? '#450a0a' : '#065f46'}" stroke="${evil ? '#7f1d1d' : 'url(#cvGold)'}" stroke-width="10"/>
  <ellipse cx="180" cy="300" rx="140" ry="94" fill="none" stroke="${evil ? '#991b1b' : '#F0C75E'}" stroke-width="1.5" opacity=".6"/>
  ${[[120, 280], [160, 270], [200, 270], [240, 280]].map(([x, y], i) => `<rect class="cv-card" style="animation-delay:${i * 0.2}s" x="${x}" y="${y}" width="28" height="40" rx="4" fill="#fff" stroke="#111"/>`).join('')}
  ${[[90, 340], [270, 340], [180, 360]].map(([x, y]) => `<g>${[0, 1, 2, 3].map(k => `<ellipse cx="${x}" cy="${y - k * 5}" rx="14" ry="5" fill="${evil ? '#78350f' : '#b91c1c'}" stroke="${evil ? '#dc2626' : '#fff'}" stroke-dasharray="3 3"/>`).join('')}</g>`).join('')}`;
}

const HEIST_SCENES = [
  { id: 'undercover', ms: 4400, mission: "Blend in. Don't get spotted.", svg: () => `${SKY}
    <rect width="360" height="520" fill="#1a1530"/><rect y="380" width="360" height="140" fill="#3b0d0d"/>
    ${[30, 90, 270, 330].map(x => `<g transform="translate(${x} 260)"><rect x="-22" y="0" width="44" height="120" rx="6" fill="#4c1d95" stroke="#F0C75E" stroke-width="2"/><rect x="-16" y="16" width="32" height="26" fill="#0b0d1f"/><text x="0" y="35" text-anchor="middle" font-size="14" fill="#facc15">777</text></g>`).join('')}
    <g class="cv-guard" transform="translate(250 300)"><rect x="-24" y="0" width="48" height="80" rx="12" fill="#0b0b0f"/><g class="cv-guard-head"><circle cx="0" cy="-14" r="16" fill="#c68b59"/><rect x="-13" y="-18" width="26" height="7" rx="3" fill="#111"/></g>
      <path d="M-12 80 L-12 120 M12 80 L12 120" stroke="#0b0b0f" stroke-width="12" stroke-linecap="round"/><text x="-14" y="30" font-size="9" fill="#9ca3af" font-family="sans-serif">SECURITY</text></g>
    ${guest(60, 330, { cls: 'cv-sneak', waiter: true, s: 1.1 })}` },
  { id: 'vault', ms: 4400, mission: 'Crack the vault.', svg: () => `${SKY}
    <rect width="360" height="520" fill="#111827"/><rect y="400" width="360" height="120" fill="#1f2937"/>
    <g class="cv-gold-pile">${Array.from({ length: 9 }, (_, i) => `<g transform="translate(${70 + (i % 5) * 50} ${330 + Math.floor(i / 5) * 40})"><path d="M-18 30 Q-22 0 0 -8 Q22 0 18 30 Z" fill="#a16207"/><path d="M-6 -8 L0 -16 L6 -8" fill="#a16207"/><text x="0" y="18" text-anchor="middle" font-size="16" font-weight="700" fill="#fde68a">$</text></g>`).join('')}</g>
    <g class="cv-vault" transform="translate(180 240)"><circle r="120" fill="#6b7280" stroke="#374151" stroke-width="10"/><circle r="92" fill="#9ca3af" stroke="#4b5563" stroke-width="6"/>
      <g class="cv-dial"><circle r="34" fill="#4b5563"/>${[0, 60, 120, 180, 240, 300].map(a => `<rect x="-4" y="-70" width="8" height="40" rx="3" fill="#374151" transform="rotate(${a})"/>`).join('')}</g></g>` },
  { id: 'shootout', ms: 5600, mission: 'Mr. Picky knows.', svg: () => `${SKY}
    <rect width="360" height="520" fill="#1a1530"/><rect y="400" width="360" height="120" fill="#3b0d0d"/>
    ${[30, 330].map(x => `<g transform="translate(${x} 250)"><rect x="-22" y="0" width="44" height="130" rx="6" fill="#4c1d95" stroke="#F0C75E" stroke-width="2"/><g class="cv-spark">${[0, 1, 2, 3].map(k => `<path d="M0 ${20 + k * 8} l${k % 2 ? 12 : -12} -6" stroke="#fde047" stroke-width="2"/>`).join('')}</g></g>`).join('')}
    <g transform="translate(110 360)"><rect x="-70" y="0" width="140" height="50" rx="10" fill="#065f46" stroke="#a16207" stroke-width="6"/><rect x="-70" y="46" width="140" height="40" fill="#5b3a1a"/></g>
    ${guest(90, 300, { cls: 'cv-peek', waiter: true, s: 1 })}
    <g class="cv-flash a" transform="translate(150 320)"><path d="M0 -14 L5 -5 L16 -6 L8 2 L12 12 L0 6 L-12 12 L-8 2 L-16 -6 L-5 -5 Z" fill="#fde047"/></g>
    <g class="cv-flash b" transform="translate(236 300)"><path d="M0 -14 L5 -5 L16 -6 L8 2 L12 12 L0 6 L-12 12 L-8 2 L-16 -6 L-5 -5 Z" fill="#fb923c"/></g>
    ${pickyFig(236, 250, 1, { pose: 'blaster', cls: 'cv-bob' })}
    <g class="cv-confetti-fly">${Array.from({ length: 18 }, (_, i) => `<rect style="animation-delay:${(i * 0.13).toFixed(2)}s" x="${100 + (i * 37) % 180}" y="330" width="${i % 3 ? 6 : 10}" height="${i % 3 ? 10 : 6}" rx="${i % 3 ? 1 : 5}" fill="${['#f472b6', '#22d3ee', '#F0C75E', '#ef4444', '#fff'][i % 5]}"/>`).join('')}</g>`,
  },
];

const GETAWAY = { id: 'helicopter', ms: 5200, mission: 'Getaway. +150,000 Picky Bucks.', svg: () => `${SKY}
  <rect width="360" height="520" fill="url(#cvSky)"/>${stars(40)}${skyline(520)}
  <rect x="40" y="380" width="280" height="140" fill="#1f2937"/><circle cx="180" cy="400" r="40" fill="none" stroke="#facc15" stroke-width="4"/><text x="180" y="410" text-anchor="middle" font-size="28" font-weight="700" fill="#facc15" font-family="sans-serif">H</text>
  <g class="cv-heli"><g class="cv-rotor"><rect x="-90" y="-46" width="180" height="5" rx="2" fill="#9ca3af"/></g><path d="M-50 -20 Q-50 -40 -10 -40 L30 -40 Q60 -30 60 -10 L60 0 L-50 0 Z" fill="#111827"/>
    <path d="M60 -20 L130 -26 L130 -18 L60 -6 Z" fill="#111827"/><path d="M-30 -34 L10 -34 L10 -16 L-36 -16 Z" fill="#7dd3fc"/><path d="M-40 6 L50 6" stroke="#4b5563" stroke-width="4"/>
    ${[-20, 10, 40].map(x => `<line x1="${x}" y1="6" x2="${x}" y2="40" stroke="#9ca3af"/><g transform="translate(${x} 52)"><path d="M-14 20 Q-16 0 0 -8 Q16 0 14 20 Z" fill="#a16207"/><text x="0" y="14" text-anchor="middle" font-size="12" font-weight="700" fill="#fde68a">$</text></g>`).join('')}</g>
  ${pickyFig(60, 300, .8, { pose: 'fist', cls: 'cv-shakefist' })}
  <g class="cv-cash">${Array.from({ length: 16 }, (_, i) => `<rect style="animation-delay:${(i * 0.21).toFixed(2)}s" x="${(i * 53) % 340}" y="120" width="18" height="9" rx="1" fill="#4ade80" stroke="#166534"/>`).join('')}</g>`,
};

const BUSTED = { id: 'busted', ms: 3400, mission: 'Busted.', svg: () => `${SKY}
  <rect width="360" height="520" fill="#1a1530"/><rect y="400" width="360" height="120" fill="#3b0d0d"/>
  <rect class="cv-siren r" width="360" height="520" fill="#ef4444" opacity="0"/><rect class="cv-siren b" width="360" height="520" fill="#3b82f6" opacity="0"/>
  ${[90, 270].map(x => `<g transform="translate(${x} 300)"><rect x="-26" y="0" width="52" height="84" rx="12" fill="#0b0b0f"/><circle cx="0" cy="-14" r="16" fill="#c68b59"/><rect x="-13" y="-18" width="26" height="7" rx="3" fill="#111"/>
    <path d="M-12 84 L-12 120 M12 84 L12 120" stroke="#0b0b0f" stroke-width="12" stroke-linecap="round"/></g>`).join('')}
  ${guest(180, 320, { cls: 'cv-caught', waiter: true, s: 1.1 })}
  <g class="cv-cuffs" transform="translate(180 372)"><circle cx="-10" r="9" fill="none" stroke="#d1d5db" stroke-width="4"/><circle cx="10" r="9" fill="none" stroke="#d1d5db" stroke-width="4"/><path d="M-1 0 L1 0" stroke="#d1d5db" stroke-width="4"/></g>` };

const JAIL = { id: 'jail', hold: true, mission: 'All your Picky Bucks have been seized.', svg: () => `${SKY}
  <rect width="360" height="520" fill="#2b2f36"/><rect y="400" width="360" height="120" fill="#1f2328"/>
  <rect x="40" y="70" width="60" height="40" fill="#111827"/>${[50, 62, 74, 86].map(x => `<rect x="${x}" y="70" width="4" height="40" fill="#6b7280"/>`).join('')}
  <rect x="200" y="330" width="140" height="22" rx="4" fill="#4b5563"/><rect x="200" y="320" width="140" height="12" rx="4" fill="#9ca3af"/>
  ${guest(250, 262, { waiter: true, s: 1 })}
  <g transform="translate(80 392)"><path d="M-10 0 L10 0 L8 18 L-8 18 Z" fill="#9ca3af" stroke="#4b5563"/><path d="M10 4 Q18 8 10 14" fill="none" stroke="#4b5563" stroke-width="2"/></g>
  <g class="cv-bars">${Array.from({ length: 10 }, (_, i) => `<rect x="${i * 38 + 6}" y="0" width="9" height="520" fill="#4b5563" stroke="#1f2937"/>`).join('')}<rect y="40" width="360" height="10" fill="#4b5563"/><rect y="470" width="360" height="10" fill="#4b5563"/></g>` };

const EVIL_SCENES = [
  { id: 'evil-lobby', ms: 3800, cap: () => "Evil Picky's Casino. You broke in. He's been expecting you.", svg: () => lobbySvg(true) },
  { id: 'evil-greet', ms: 5600, bubble: c => EVIL_GREETING(c.name), svg: () => lobbySvg(true, true) + handshake(true) },
  { id: 'evil-table', hold: true, cap: () => `${EVIL_SIGN} What are we losing at?`, svg: () => tableSvg(true) },
];

const KICK_SCENES = evil => [
  { id: 'escort', ms: 3400, cap: () => (evil ? 'Two of his demons would like a word.' : 'Two gentlemen from security would like a word.'), svg: () => `${SKY}
    <rect width="360" height="520" fill="${evil ? '#120202' : '#1a1530'}"/><rect y="400" width="360" height="120" fill="${evil ? '#2b0a0a' : '#e7dfd2'}"/>
    <g class="cv-carry">${[-46, 46].map(dx => `<g transform="translate(${180 + dx} 290)"><rect x="-26" y="0" width="52" height="90" rx="12" fill="${evil ? '#7f1d1d' : '#0b0b0f'}"/>
      <circle cx="0" cy="-14" r="17" fill="${evil ? '#b91c1c' : '#c68b59'}"/>${evil ? '<path d="M-12 -26 L-16 -44 L-4 -30 M12 -26 L16 -44 L4 -30" fill="#e5e5e5" stroke="#1a0202"/>' : '<rect x="-14" y="-19" width="28" height="7" rx="3" fill="#111"/><path d="M15 -12 Q22 -4 16 6" stroke="#9ca3af" fill="none"/>'}
      <path d="M-12 90 L-12 124 M12 90 L12 124" stroke="${evil ? '#450a0a' : '#0b0b0f'}" stroke-width="12" stroke-linecap="round" class="cv-march"/></g>`).join('')}
      ${guest(180, 260, { cls: 'cv-dangle', s: .95 })}</g>` },
  { id: 'toss', ms: 3600, cap: () => (evil ? EVIL_KICK_TEXT : KICK_TEXT), svg: () => `${SKY}
    <rect width="360" height="520" fill="url(#cvSky)"/>${stars(30)}${skyline(300, evil)}
    <rect y="300" width="360" height="40" fill="${evil ? '#1a0202' : '#111'}"/><rect x="250" y="140" width="110" height="200" fill="${evil ? '#450a0a' : '#3a2a0e'}" stroke="${evil ? '#991b1b' : '#F0C75E'}" stroke-width="3"/>
    <rect y="340" width="360" height="180" fill="#6b7280"/><rect y="340" width="360" height="8" fill="#9ca3af"/>
    ${guest(270, 240, { cls: 'cv-thrown', s: 1 })}` },
];

const CURB = evil => ({ id: 'curb', hold: true, cap: () => (evil ? 'Thrown out of the Evil casino too. Impressive.' : 'Down on your luck on the Strip.'), svg: () => `${SKY}
  <rect width="360" height="520" fill="url(#cvSky)"/>${skyline(320, evil)}
  <rect y="320" width="360" height="60" fill="#4b5563"/><rect y="376" width="360" height="8" fill="#9ca3af"/><rect y="384" width="360" height="136" fill="#111318"/>
  <g opacity=".55" transform="translate(0 704) scale(1 -1)">${skyline(320, evil)}</g>
  <rect y="384" width="360" height="136" fill="rgba(17,19,24,.55)"/>
  ${guest(150, 312, { s: 1 })}
  <g class="cv-pigeon" transform="translate(240 366)"><ellipse rx="12" ry="8" fill="#9ca3af"/><circle cx="10" cy="-6" r="5" fill="#6b7280"/><path d="M15 -6 L20 -5 L15 -4" fill="#f59e0b"/><circle cx="11" cy="-7" r="1" fill="#111"/><path d="M-2 8 L-2 12 M4 8 L4 12" stroke="#f59e0b"/></g>
  <g class="cv-rain">${Array.from({ length: 40 }, (_, i) => `<line style="animation-delay:${((i * 0.17) % 1).toFixed(2)}s" x1="${(i * 29) % 360}" y1="0" x2="${(i * 29) % 360 - 6}" y2="18" stroke="#bfdbfe" stroke-width="1.2" opacity=".6"/>`).join('')}</g>` });

// ---------- the cinematic engine ----------

let active = null;

export function cinematic({ key, scenes, ctx = {}, theme = '', onHold, onDone }) {
  if (active) active.finish(true);
  injectOnce();
  const seen = store.get(key) === '1';
  const still = reduced();
  const ov = document.createElement('div');
  ov.className = `cv-cine ${theme ? 'is-' + theme : ''} ${still ? 'is-still' : ''}`;
  ov.dataset.testid = 'casino-cine';
  ov.dataset.cine = key;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.innerHTML = `<div class="cv-stage"></div><div class="cv-ui"></div>
    <button type="button" class="cv-skip" data-testid="casino-cine-skip" ${seen || still ? '' : 'hidden'}>Skip</button>`;
  document.body.appendChild(ov);
  const stage = ov.querySelector('.cv-stage');
  const ui = ov.querySelector('.cv-ui');
  let i = -1;
  let timer = null;
  let done = false;
  const me = {
    el: ov, stage, ui,
    next() { clearTimeout(timer); show(i + 1); },
    finish(silent = false, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      store.set(key, '1');
      ov.remove();
      if (active === me) { active = null; window.__czCineNext = undefined; }
      if (!silent) onDone?.(result);
    },
  };
  function show(n) {
    if (n >= scenes.length) { me.finish(); return; }
    i = n;
    const sc = scenes[n];
    ov.dataset.scene = sc.id;
    stage.innerHTML = `<div class="cv-scene cv-s-${sc.id}" data-scene="${sc.id}">
      <svg class="cv-art" viewBox="0 0 360 520" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${sc.svg(ctx)}</svg>
      ${sc.bubble ? bubble(sc.bubble(ctx), sc.id.startsWith('evil') ? 'is-evil' : '') : ''}</div>`;
    ui.innerHTML = sc.mission
      ? `<div class="cv-mission" data-testid="casino-cine-mission"><small>Objective</small><b>${esc(sc.mission)}</b></div>`
      : sc.cap ? `<p class="cv-cap" data-testid="casino-cine-caption">${esc(sc.cap(ctx))}</p>` : '';
    if (sc.hold) { onHold?.(sc.id, me); return; }
    if (window.__czCineHold === sc.id) return;   // tests: freeze a frame for a screenshot
    const speed = Number(window.__czCineSpeed || 1);
    timer = setTimeout(() => show(n + 1), (still ? Math.max(sc.ms, 2600) : sc.ms) / speed);
  }
  ov.querySelector('.cv-skip').addEventListener('click', () => {
    const h = scenes.findIndex(s => s.hold);
    if (h >= 0 && h > i) { clearTimeout(timer); show(h); } else if (h < 0) me.finish();
  });
  if (still) stage.addEventListener('click', () => { if (!scenes[i]?.hold) me.next(); });
  active = me;
  window.__czCineNext = () => me.next();
  show(0);
  return me;
}

// ---------- the room look and the bar ----------

const GAMES = [['blackjack', 'Blackjack'], ['slots', 'Slots'], ['vp', 'Video poker'], ['holdem', "Hold'em"], ['racing', 'Racing']];

function gamePicker(me, onPick) {
  me.ui.innerHTML += `<div class="cv-picker" data-testid="casino-cine-picker">${GAMES.map(([k, n]) =>
    `<button type="button" class="cv-gold-btn" data-game="${k}">${n}</button>`).join('')}</div>`;
  me.ui.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => onPick(b.dataset.game)));
}

function enterRoom(game) {
  location.hash = game || 'blackjack';
  location.reload();
}

const bar = () => document.getElementById('cz-room');

function vipDoor(v, casino) {
  // On the main floor: the way back in for a current guest.
  const evil = v.status === 'evil';
  return `<div class="cv-door ${evil ? 'is-evil' : ''}" data-testid="casino-vip-door">
    <div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <p class="cv-line">${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Your suite is ready. Wins pay +${v.vegas_pct}% inside.`}</p></div>
    <button type="button" class="cv-gold-btn" data-testid="casino-vip-enter">${evil ? 'Go back down' : 'Back to Vegas'}</button></div>`;
}

function insideBar(v, room) {
  const evil = room === 'evil';
  return `<div class="cv-inside ${evil ? 'is-evil' : ''}" data-testid="casino-vip-inside" data-room="${room}">
    <div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <small>${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Vegas VIP: wins pay +${v.vegas_pct}%. Max bet 50,000.`}</small></div>
    <button type="button" class="chh-out" data-testid="casino-vip-leave">Main floor</button></div>`;
}

let decorated = '';
function decorate(room) {
  if (decorated === room) return;
  decorated = room;
  document.body.classList.toggle('cz-vegas', room === 'vegas');
  document.body.classList.toggle('cz-evil', room === 'evil');
  document.querySelectorAll('.cv-deco').forEach(x => x.remove());
  if (!room) return;
  const d = document.createElement('div');
  d.className = 'cv-deco';
  d.setAttribute('aria-hidden', 'true');
  d.innerHTML = room === 'evil'
    ? `<div class="cv-deco-flames"></div><svg class="cv-deco-volcano" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 120 L120 30 L160 46 L180 10 L200 46 L240 30 L360 120 Z" fill="#1a0202"/><path class="cv-lava" d="M172 14 L180 10 L188 14 L196 50 L164 50 Z" fill="#f97316"/></svg>`
    : `<div class="cv-deco-skyline"><svg viewBox="0 0 360 200" preserveAspectRatio="none">${skyline(200)}</svg></div><div class="cv-deco-sparkle"></div>`;
  document.body.appendChild(d);
}

async function go(room, btn, casino) {
  btn.disabled = true;
  try {
    await casino.rpc('casino_room', { p_room: room });
    location.reload();
  } catch (e) {
    btn.disabled = false;
    const m = String(e?.message || e || '');
    casino.toast(/finish your hand/i.test(m) ? 'Finish your hand and cash out of your table first.'
      : /invitation only/i.test(m) ? "Picky's Casino Las Vegas is invitation only. Get back over 100,000."
      : /break in/i.test(m) ? "Evil Picky's Casino doesn't take guests." : "The doorman didn't hear you. Try again.");
  }
}

// ---------- the flows ----------

const ctxOf = v => ({ name: v.last_name || v.name || 'Loser' });
let inviteShown = 0;      // the invite number already shown on this page
let kickBusy = false;
let curbShownFor = 0;
let lastAuto = null;

function showInvite(v, casino) {
  inviteShown = v.invite_no;
  injectOnce();
  const m = document.createElement('div');
  m.className = 'cv-modal';
  m.dataset.testid = 'casino-vip-invite';
  m.innerHTML = `<div class="cv-card" role="dialog" aria-modal="true" aria-labelledby="cv-inv-h">
    <div class="cv-card-crest" aria-hidden="true">P</div>
    <p class="cv-card-kicker">By private invitation</p>
    <h2 id="cv-inv-h" class="cv-card-h">Picky's Casino Las Vegas</h2>
    <p class="cv-card-body" data-testid="casino-vip-invite-text">${esc(INVITE_TEXT(v.gift, v.vegas_pct))}</p>
    <ul class="cv-perks"><li>${fmt(v.gift)} Picky Bucks on arrival</li><li>+${v.vegas_pct}% on every win while you stay at or above ${fmt(v.at)}</li>
      <li>Lifetime ${esc(v.club_name)} membership: never type the reload again</li></ul>
    <div class="cv-card-actions"><button type="button" class="cv-gold-btn" data-act="yes" data-testid="casino-vip-accept">Accept</button>
      <button type="button" class="cv-plain-btn" data-act="no" data-testid="casino-vip-later">Not now</button></div>
    <p class="cv-card-err" aria-live="polite"></p></div>`;
  document.body.appendChild(m);
  casino.say("A gold envelope? For you? Somebody in Vegas has terrible judgment. I'd say yes before they check your record.");
  m.querySelector('[data-act="no"]').addEventListener('click', () => {
    m.remove();
    casino.say("Not now? Bold. The jet will wait. The caviar won't.");
  });
  const yes = m.querySelector('[data-act="yes"]');
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    try {
      const r = await casino.rpc('casino_vip_accept');
      casino.setBalance(r.balance);
      m.remove();
      const vv = r.diamond?.vip || v;
      cinematic({
        key: 'cz-cine-vegas', scenes: VEGAS_SCENES, ctx: ctxOf(vv),
        onHold: (id, me) => gamePicker(me, g => { me.finish(true); enterRoom(g); }),
        onDone: () => enterRoom('blackjack'),
      });
    } catch (e) {
      yes.disabled = false;
      m.querySelector('.cv-card-err').textContent = /no invitation/i.test(String(e?.message))
        ? 'This invitation has expired. Win it back over 100,000.' : 'The concierge dropped the call. Try again.';
    }
  });
}

function showKick(v, casino, evil) {
  kickBusy = true;
  const kickNo = v.kick.no;
  const fin = async () => {
    try { await casino.rpc('casino_vip_seen', { p_kick: kickNo }); } catch (e) { /* plays again next visit */ }
    kickBusy = false;
    showCurb(v, casino, evil);
  };
  cinematic({ key: 'cz-cine-kick', scenes: KICK_SCENES(evil), ctx: ctxOf(v), theme: evil ? 'evil' : '', onDone: fin });
}

function showCurb(v, casino, evil) {
  curbShownFor = v.kick.no;
  cinematic({
    key: 'cz-cine-curb', scenes: [CURB(evil)], ctx: ctxOf(v), theme: evil ? 'evil' : '',
    onHold: (id, me) => {
      me.el.querySelector('.cv-skip').hidden = true;
      const pct = Math.round(Number(v.rob_odds || 0.2) * 100);
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-curb">
        ${v.kick.can_rob ? `<button type="button" class="cv-red-btn" data-act="rob" data-testid="casino-curb-rob">Try to rob the casino</button>
          <small>1 in ${Math.round(100 / pct)} pulls it off and walks away with ${fmt(v.rob_loot)}. Get caught and they seize every Picky Buck you have.</small>` : ''}
        <button type="button" class="cv-plain-btn" data-act="back" data-testid="casino-curb-back">Go back to the regular casino</button></div>`;
      me.ui.querySelector('[data-act="back"]').addEventListener('click', async () => {
        try { await casino.rpc('casino_vip_back'); } catch (e) { /* the curb shows again next visit */ }
        me.finish(true);
        casino.say('Back to the regular floor. The carpet is thinner here, but so are you.');
      });
      me.ui.querySelector('[data-act="rob"]')?.addEventListener('click', async ev => {
        ev.target.disabled = true;
        let r;
        try { r = await casino.rpc('casino_rob'); } catch (e) {
          ev.target.disabled = false;
          casino.toast(/finish your hands/i.test(String(e?.message)) ? 'Finish your hands first. Even robbers have manners.'
            : /one heist/i.test(String(e?.message)) ? 'One try per throw-out. Security remembers your face.' : 'The getaway driver flaked. Try again.');
          return;
        }
        me.finish(true);
        heist(r, v, casino);
      });
    },
  });
}

function heist(r, v, casino) {
  const ctx = ctxOf(v);
  const scenes = [...HEIST_SCENES, ...(r.success ? [GETAWAY, ...EVIL_SCENES] : [BUSTED, JAIL])];
  const vip = r.diamond?.vip || {};
  const auto = !r.success && vip.last_auto && Number(r.balance) > 0 ? vip.last_auto : null;
  if (auto) { lastAuto = auto.id; store.set('cz-club-auto', String(auto.id)); }
  cinematic({
    key: 'cz-cine-heist', scenes, ctx, theme: r.success ? 'evil' : '',
    onHold: (id, me) => {
      if (id === 'evil-table') {
        casino.setBalance(r.balance);
        gamePicker(me, g => { me.finish(true); enterRoom(g); });
        return;
      }
      // the jail cell
      casino.setBalance(r.balance);
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-jail">
        <p class="cv-seized">Seized: ${fmt(r.seized)} Picky Bucks.</p>
        <button type="button" class="${auto ? 'cv-gold-btn' : 'cv-plain-btn'}" data-testid="casino-jail-bail">${auto ? esc(bailText(auto.club)) : 'Post bail'}</button></div>`;
      me.ui.querySelector('button').addEventListener('click', () => {
        me.finish(true);
        if (auto) casino.say('Your club bailed you out. Picky is appalled at the membership standards.');
        else casino.roundOver();   // 0 and nothing riding: the normal reload, statement and all
      });
    },
    onDone: () => (r.success ? enterRoom('blackjack') : casino.roundOver()),
  });
}

// Every diamond view (casino_enter / casino_status / casino_broke / roundOver).
// settled: the call came after a round finished (or on entry), so a throw-out
// can play without spoiling a hand that's still animating.
export function vipUpdate(d, casino, { settled = false } = {}) {
  const v = d && d.vip;
  if (!v) return;
  injectOnce();
  const room = VEGAS_ROOMS.includes(d.room) ? d.room : '';
  decorate(room);
  const b = bar();
  if (b) {
    const key = [d.room, v.status].join('|');
    if (b.dataset.vipKey !== key) {
      b.dataset.vipKey = key;
      if (room) {
        b.innerHTML = insideBar(v, room);
        const out = b.querySelector('[data-testid="casino-vip-leave"]');
        out.addEventListener('click', () => go('main', out, casino));
      } else {
        document.getElementById('cz-vip-door')?.remove();
        if (['vegas', 'evil'].includes(v.status)) {
          const w = document.createElement('div');
          w.id = 'cz-vip-door';
          w.innerHTML = vipDoor(v, casino);
          b.after(w);
          const btn = w.querySelector('button');
          btn.addEventListener('click', () => go(v.status, btn, casino));
        }
      }
    }
  }
  document.querySelectorAll('.cbet-cap').forEach(x => {
    if (room === 'vegas') x.textContent = `Vegas: +${v.vegas_pct}% on wins. Max bet ${fmt(d.max_bet || 50000)}`;
    if (room === 'evil') x.textContent = `Evil odds: ${v.evil_pct}% on wins. Max bet ${fmt(d.max_bet || 50000)}`;
  });
  // The clubs' automatic 1,000.
  if (v.last_auto && String(v.last_auto.id) !== String(lastAuto ?? store.get('cz-club-auto'))) {
    lastAuto = v.last_auto.id;
    store.set('cz-club-auto', String(v.last_auto.id));
    casino.toast(clubToast(v.last_auto.club));
  }
  if (active || kickBusy || !settled) return;
  if (v.status === 'out' && v.kick.unseen) { showKick(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'out' && v.kick.curb && curbShownFor !== v.kick.no) { showCurb(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'invited' && inviteShown !== v.invite_no && !document.querySelector('.cv-modal')) showInvite(v, casino);
}

// Leaderboard badges (casino_badges, public like the leaderboard).
export function badgeTags(b) {
  if (!b) return [];
  const t = [];
  if (b.vegas) t.push('<span class="clb-tag is-vegas" data-testid="leaderboard-vegas-mark">🎰 Vegas VIP</span>');
  if (b.evil) t.push('<span class="clb-tag is-evil" data-testid="leaderboard-evil-mark">😈 Evil Picky\'s</span>');
  if (b.club) t.push('<span class="clb-tag is-club" data-testid="leaderboard-club-mark">♠ Players Club</span>');
  if (b.evil_club) t.push('<span class="clb-tag is-evil" data-testid="leaderboard-evilclub-mark">🔥 Evil Club</span>');
  if (b.tenm) t.push('<span class="clb-tag is-tenm" data-testid="leaderboard-tenm-mark">💠 $10M Club</span>');
  return t;
}

// ---------- styles ----------

const CSS = `
.cv-cine{position:fixed;inset:0;z-index:400;background:#05060f;display:flex;flex-direction:column;overflow:hidden;color:#f5f0e0}
.cv-cine.is-evil{background:#120202}
.cv-stage{position:relative;flex:1;min-height:0}
.cv-scene{position:absolute;inset:0;animation:cvIn .45s ease-out both}
.cv-art{position:absolute;inset:0;width:100%;height:100%}
.cv-ui{position:absolute;left:0;right:0;bottom:0;padding:1rem 1rem calc(1rem + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:.7rem;
  background:linear-gradient(transparent,rgba(0,0,0,.75) 40%)}
.cv-cap{margin:0;max-width:34rem;text-align:center;font:600 clamp(1rem,4.4vw,1.3rem)/1.3 Georgia,'Times New Roman',serif;color:#fff7d6;text-shadow:0 2px 6px #000}
.cv-mission{display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.5rem 1.1rem;border-left:4px solid #22d3ee;border-right:4px solid #22d3ee;
  background:rgba(8,12,20,.86);transform:skewX(-8deg)}
.cv-mission small{font:700 .66rem/1 'Oswald',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#22d3ee}
.cv-mission b{font:800 clamp(1.05rem,5vw,1.5rem)/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#fff;text-shadow:2px 2px 0 #000}
.cv-skip{position:absolute;top:calc(.7rem + env(safe-area-inset-top));right:.7rem;min-height:44px;padding:0 1rem;border-radius:999px;cursor:pointer;
  background:rgba(0,0,0,.55);color:#fff;border:1px solid rgba(255,255,255,.4);font:600 .8rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-bubble{position:absolute;left:50%;top:9%;transform:translateX(-50%);width:min(86vw,22rem);padding:.8rem 1rem;border-radius:1rem;background:#fffdf5;color:#1a0f02;
  font:600 clamp(.95rem,4vw,1.1rem)/1.35 Georgia,serif;box-shadow:0 8px 24px rgba(0,0,0,.5);animation:cvPop .5s .6s both}
.cv-bubble::after{content:'';position:absolute;bottom:-12px;right:30%;border:12px solid transparent;border-top-color:#fffdf5;border-bottom:0}
.cv-bubble.is-evil{background:#1a0202;color:#fecaca;border:2px solid #dc2626;box-shadow:0 0 24px rgba(220,38,38,.5)}
.cv-bubble.is-evil::after{border-top-color:#dc2626}
.cv-walkup{animation:cvWalkUp 1.8s cubic-bezier(.3,.7,.4,1) both}
.cv-walkup .cv-pk-arm,.cv-shaker .cv-g-arm{animation:cvShake .3s 1.9s ease-in-out 6 alternate both}
.cv-bob{animation:cvBob 1s ease-in-out infinite alternate}
.cv-shakefist .cv-pk-arm{animation:cvShake .25s ease-in-out infinite alternate}
.cv-eyeglow{filter:drop-shadow(0 0 4px #ff1f1f);animation:cvGlow 1.4s ease-in-out infinite}
.cv-star,.cv-blink{animation:cvTwinkle 1.6s ease-in-out infinite}
.cv-neon{animation:cvNeon 2.4s ease-in-out infinite}
.cv-board{animation:cvBoard 3.4s ease-in-out both}
.cv-clouds{animation:cvClouds 3s linear infinite}
.cv-cloche{animation:cvLift 1s 1.1s ease-out both}
.cv-fly{animation:cvFly 3.6s linear both}
.cv-signs{animation:cvScroll 3.8s linear both}
.cv-dashes{animation:cvDash .5s linear infinite}
.cv-wheel{transform-box:fill-box;transform-origin:center;animation:cvSpin .4s linear infinite}
.cv-car{animation:cvCar 3.8s ease-in-out both}
.cv-door-l{transform-box:fill-box;transform-origin:left;animation:cvDoorL 1.6s .6s ease-in-out both}
.cv-door-r{transform-box:fill-box;transform-origin:right;animation:cvDoorR 1.6s .6s ease-in-out both}
.cv-doorman{animation:cvBow 1.2s .3s ease-in-out both}
.cv-walkin{animation:cvWalkIn 3.2s ease-in both}
.cv-stroll{animation:cvStroll 3.8s ease-in-out both}
.cv-jetw{stroke-dasharray:200;animation:cvWater 1.4s ease-in-out infinite}
.cv-crystal{animation:cvTwinkle 2s ease-in-out infinite}
.cv-card{animation:cvDeal .5s ease-out both}
.cv-guest .cv-leg-a{animation:cvStep .5s ease-in-out infinite alternate}
.cv-guest .cv-leg-b{animation:cvStep .5s ease-in-out infinite alternate-reverse}
.cv-sneak{animation:cvSneak 4.4s ease-in-out both}
.cv-guard-head{transform-box:fill-box;transform-origin:center;animation:cvLook 4.4s ease-in-out both}
.cv-dial{animation:cvSpin 1.6s ease-in-out 2}
.cv-vault{animation:cvVault 1.2s 3s ease-in both}
.cv-gold-pile{animation:cvIn .6s 3s both}
.cv-peek{animation:cvPeek .8s ease-in-out infinite alternate}
.cv-flash{opacity:0;animation:cvFlash .5s steps(1) infinite}.cv-flash.b{animation-delay:.25s}
.cv-confetti-fly rect{animation:cvFlyUp 1.6s ease-out infinite}
.cv-spark{animation:cvFlash .3s steps(1) infinite}
.cv-heli{animation:cvLift2 5.2s ease-in both}
.cv-rotor{transform-box:fill-box;transform-origin:center;animation:cvRotor .15s linear infinite}
.cv-cash rect{animation:cvCash 2.4s linear infinite}
.cv-siren.r{animation:cvSirenR .6s steps(1) infinite}.cv-siren.b{animation:cvSirenB .6s steps(1) infinite}
.cv-cuffs{animation:cvIn .3s 1.4s both}
.cv-caught{animation:cvShiver .2s ease-in-out infinite alternate}
.cv-carry{animation:cvCarry 3.4s linear both}
.cv-dangle{animation:cvDangle .4s ease-in-out infinite alternate}
.cv-thrown{animation:cvToss 1.5s cubic-bezier(.3,.6,.5,1) both}
.cv-thrown .cv-guest-in{transform-box:fill-box;transform-origin:center;animation:cvTumble 1.5s ease-out both}
.cv-rain line{animation:cvRain .8s linear infinite}
.cv-pigeon{animation:cvPeck 1s ease-in-out infinite}
.cv-flame{transform-box:fill-box;transform-origin:bottom;animation:cvFlame .5s ease-in-out infinite alternate}
.cv-lava{animation:cvGlow 1.2s ease-in-out infinite}
.cv-cine.is-still *,.cv-cine.is-still *::before,.cv-cine.is-still *::after{animation:none !important}
.cv-cine.is-still .cv-bubble,.cv-cine.is-still .cv-cuffs,.cv-cine.is-still .cv-gold-pile,.cv-cine.is-still .cv-flash{opacity:1}
.cv-cine.is-still .cv-heli{transform:translate(230px,190px)}
.cv-cine.is-still .cv-fly{transform:translate(130px,210px) rotate(-6deg)}
.cv-picker,.cv-choices{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;max-width:30rem}
.cv-choices{flex-direction:column;align-items:center;text-align:center}
.cv-choices small{color:#e5e7eb;font-size:.8rem;max-width:22rem}
.cv-seized{margin:0;font:700 1rem 'Oswald',sans-serif;letter-spacing:.06em;color:#fca5a5}
.cv-gold-btn,.cv-red-btn,.cv-plain-btn{min-height:46px;padding:0 1.1rem;border-radius:.6rem;cursor:pointer;font:700 .85rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-gold-btn{color:#1a0f02;border:1px solid #fff2b8;background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);box-shadow:0 2px 0 #5c3d0a,0 0 16px rgba(240,199,94,.35)}
.cv-red-btn{color:#fff;border:1px solid #fca5a5;background:linear-gradient(180deg,#ef4444,#991b1b);box-shadow:0 2px 0 #450a0a}
.cv-plain-btn{color:#f5f0e0;background:rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.35)}
.cv-gold-btn:disabled,.cv-red-btn:disabled{opacity:.6;cursor:wait}
/* the invitation */
.cv-modal{position:fixed;inset:0;z-index:390;display:grid;place-items:center;padding:1rem;background:rgba(5,4,2,.78);backdrop-filter:blur(3px)}
.cv-card{position:relative;width:min(100%,27rem);max-height:calc(100vh - 2rem);overflow:auto;padding:1.6rem 1.3rem 1.2rem;border-radius:.9rem;text-align:center;
  background:radial-gradient(120% 90% at 50% 0%,#2a2010,#120d06 70%);border:1px solid #b8892b;
  box-shadow:inset 0 0 0 4px #120b06,inset 0 0 0 5px rgba(240,199,94,.6),inset 0 0 0 9px #120b06,inset 0 0 0 10px rgba(240,199,94,.3),0 20px 60px rgba(0,0,0,.7);animation:cvPop .5s both}
.cv-card-crest{width:56px;height:56px;margin:0 auto .4rem;border-radius:50%;display:grid;place-items:center;font:700 1.7rem Georgia,serif;color:#1a0f02;
  background:radial-gradient(circle at 35% 30%,#fff7d6,#F0C75E 45%,#8a5d14);box-shadow:inset 0 -3px 6px rgba(0,0,0,.4),0 0 18px rgba(240,199,94,.5)}
.cv-card-kicker{margin:0;font:600 .7rem 'Oswald',sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#d6b25e}
.cv-card-h,.cv-sign{margin:.2rem 0 .6rem;font:700 clamp(1.3rem,6vw,1.8rem)/1.1 Georgia,'Times New Roman',serif;font-variant:small-caps;letter-spacing:.08em;
  background:linear-gradient(180deg,#fff7d6 0%,#F0C75E 45%,#a16207 55%,#F0C75E 75%,#fff2b8 100%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 1px 0 rgba(0,0,0,.9)) drop-shadow(0 0 8px rgba(240,199,94,.35))}
.cv-card-body{margin:0 0 .7rem;color:#efe3c4;font:400 .98rem/1.5 Georgia,serif}
.cv-perks{list-style:none;margin:0 0 1rem;padding:0;display:grid;gap:.3rem;color:#e7d9b8;font-size:.85rem}
.cv-perks li::before{content:'✦ ';color:#F0C75E}
.cv-card-actions{display:flex;gap:.6rem;justify-content:center;flex-wrap:wrap}
.cv-card-err{min-height:1.2em;margin:.5rem 0 0;color:#fca5a5;font-size:.85rem}
/* the bar and the rooms */
.cv-door,.cv-inside{display:flex;align-items:center;justify-content:space-between;gap:.6rem;padding:.65rem .85rem;border-radius:.9rem;margin:0 0 .75rem;
  background:linear-gradient(160deg,#1c1626,#0b0812 60%,#231a10);border:1px solid #b8892b;box-shadow:inset 0 0 0 3px #120b06,inset 0 0 0 4px rgba(240,199,94,.45)}
.cv-door.is-evil,.cv-inside.is-evil{background:linear-gradient(160deg,#2b0505,#0d0101 60%,#3b0a0a);border-color:#dc2626;box-shadow:inset 0 0 0 3px #120202,inset 0 0 0 4px rgba(220,38,38,.5),0 0 22px rgba(220,38,38,.25)}
.cv-door .cv-sign,.cv-inside .cv-sign{margin:0;font-size:clamp(1.05rem,4.8vw,1.4rem)}
.is-evil .cv-sign{background:linear-gradient(180deg,#fecaca,#ef4444 45%,#7f1d1d 55%,#f87171);-webkit-background-clip:text;background-clip:text}
.cv-line,.cv-inside small{display:block;margin:.2rem 0 0;color:#e7d9b8;font:600 .74rem/1.35 'Oswald',sans-serif;letter-spacing:.08em}
.is-evil .cv-line,.cv-inside.is-evil small{color:#fecaca}
body.cz-vegas{background:radial-gradient(120% 60% at 50% 0%,#2a1f3d,#0b0812 70%) fixed}
body.cz-vegas .cz-panel{border-radius:1.1rem;padding:.6rem;background:radial-gradient(ellipse at 50% 15%,#13684a,#063a28 60%,#031a12);border:2px solid #b8892b;
  box-shadow:inset 0 0 0 5px #2a1a0c,inset 0 0 0 7px rgba(240,199,94,.55),0 12px 34px rgba(0,0,0,.6)}
body.cz-vegas .cz-tab[aria-selected="true"]{background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);color:#1a0f02}
body.cz-evil{background:radial-gradient(120% 60% at 50% 100%,#5c0b0b,#120202 60%,#050000) fixed}
body.cz-evil .cz-panel{border-radius:1.1rem;padding:.6rem;background:radial-gradient(ellipse at 50% 15%,#3b0a0a,#1a0303 60%,#0a0000);border:2px solid #991b1b;
  box-shadow:inset 0 0 0 5px #120202,inset 0 0 0 7px rgba(220,38,38,.45),0 0 30px rgba(220,38,38,.25)}
body.cz-evil .cz-tab[aria-selected="true"]{background:linear-gradient(180deg,#f87171,#b91c1c);color:#fff}
body.cz-evil .cbet-chip{background:radial-gradient(circle at 35% 30%,#a16207,#57300a 60%,#1a0d02);border:2px solid #dc2626;color:#fecaca;text-shadow:0 0 6px #ef4444}
body.cz-evil .cbet-chip::before{content:'☠ ';font-size:.7rem}
.cv-deco{position:fixed;inset:auto 0 0 0;height:22vh;pointer-events:none;z-index:0}
.cv-deco svg{width:100%;height:100%;display:block}
.cv-deco-skyline{position:absolute;inset:0;opacity:.45}
.cv-deco-flames{position:absolute;inset:auto 0 0 0;height:60%;background:linear-gradient(0deg,rgba(249,115,22,.55),rgba(185,28,28,.25) 50%,transparent);animation:cvFlameBg 2.4s ease-in-out infinite alternate}
.cv-deco-volcano{position:absolute;inset:0;opacity:.85}
body.cz-vegas .cz-wrap,body.cz-evil .cz-wrap{position:relative;z-index:1}
.clb-tag.is-vegas{background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);color:#1a0f02}
.clb-tag.is-club{background:#1c1626;color:#F0C75E;border:1px solid #b8892b}
.clb-tag.is-evil{background:#450a0a;color:#fecaca;border:1px solid #dc2626}
.clb-tag.is-tenm{background:linear-gradient(180deg,#fff,#cfefff 50%,#8fd3ff);color:#05070b}
@keyframes cvIn{from{opacity:0}to{opacity:1}}
@keyframes cvPop{from{opacity:0;transform:translateX(-50%) scale(.85)}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-card{animation-name:cvCardPop}
@keyframes cvCardPop{from{opacity:0;transform:scale(.9) translateY(12px)}to{opacity:1;transform:none}}
@keyframes cvTwinkle{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes cvNeon{0%,100%{opacity:1}48%{opacity:1}50%{opacity:.5}52%{opacity:1}}
@keyframes cvBoard{0%{transform:translate(-40px,318px) scale(.9)}55%{transform:translate(70px,318px) scale(.9)}100%{transform:translate(98px,262px) scale(.8);opacity:0}}
@keyframes cvClouds{from{transform:translateX(30px)}to{transform:translateX(-30px)}}
@keyframes cvLift{to{transform:translate(0,-26px) rotate(-14deg)}}
@keyframes cvFly{from{transform:translate(-120px,260px) rotate(-6deg)}to{transform:translate(400px,150px) rotate(-6deg)}}
@keyframes cvScroll{from{transform:translateX(40px)}to{transform:translateX(-560px)}}
@keyframes cvDash{to{transform:translateX(-50px)}}
@keyframes cvSpin{to{transform:rotate(360deg)}}
@keyframes cvCar{0%{transform:translate(-200px,380px)}40%,70%{transform:translate(90px,380px)}100%{transform:translate(420px,380px)}}
@keyframes cvDoorL{to{transform:scaleX(.15)}}
@keyframes cvDoorR{to{transform:scaleX(.15)}}
@keyframes cvBow{0%,100%{transform:translate(258px,330px)}50%{transform:translate(258px,336px) rotate(-12deg)}}
@keyframes cvWalkIn{from{transform:translate(150px,470px) scale(1.4)}to{transform:translate(180px,330px) scale(.6);opacity:.2}}
@keyframes cvStroll{from{transform:translate(180px,500px) scale(1.3)}to{transform:translate(180px,420px) scale(.9)}}
@keyframes cvWater{0%{stroke-dashoffset:200}60%{stroke-dashoffset:0}100%{stroke-dashoffset:-200}}
@keyframes cvDeal{from{transform:translateY(-200px);opacity:0}to{transform:none;opacity:1}}
@keyframes cvStep{from{transform:rotate(-8deg)}to{transform:rotate(8deg)}}
@keyframes cvWalkUp{from{transform:translate(calc(var(--x) + 220px),var(--y)) scale(var(--s))}to{transform:translate(var(--x),var(--y)) scale(var(--s))}}
@keyframes cvShake{from{transform:translateY(-3px)}to{transform:translateY(3px)}}
@keyframes cvBob{from{transform:translate(var(--x),var(--y)) scale(var(--s))}to{transform:translate(var(--x),calc(var(--y) - 10px)) scale(var(--s))}}
@keyframes cvSneak{from{transform:translate(20px,330px) scale(1.1)}to{transform:translate(330px,330px) scale(1.1)}}
@keyframes cvLook{0%,60%{transform:scaleX(-1)}70%,100%{transform:scaleX(1)}}
@keyframes cvVault{to{transform:translate(180px,240px) scaleX(.1);opacity:.2}}
@keyframes cvPeek{from{transform:translate(90px,310px)}to{transform:translate(90px,290px)}}
@keyframes cvFlash{0%{opacity:1}50%{opacity:0}}
@keyframes cvFlyUp{from{transform:translateY(0) rotate(0)}to{transform:translateY(-180px) rotate(320deg);opacity:0}}
@keyframes cvLift2{from{transform:translate(180px,380px)}35%{transform:translate(180px,360px)}to{transform:translate(260px,80px) rotate(-8deg)}}
@keyframes cvRotor{0%{transform:scaleX(1)}50%{transform:scaleX(.2)}100%{transform:scaleX(1)}}
@keyframes cvCash{from{transform:translateY(0) rotate(0)}to{transform:translateY(420px) rotate(540deg)}}
@keyframes cvSirenR{0%{opacity:.25}50%{opacity:0}}
@keyframes cvSirenB{0%{opacity:0}50%{opacity:.25}}
@keyframes cvShiver{from{transform:translate(178px,320px) scale(1.1)}to{transform:translate(182px,320px) scale(1.1)}}
@keyframes cvCarry{from{transform:translateX(-40px)}to{transform:translateX(160px)}}
@keyframes cvDangle{from{transform:translate(180px,256px) scale(.95)}to{transform:translate(180px,262px) scale(.95)}}
@keyframes cvToss{0%{transform:translate(270px,240px)}50%{transform:translate(170px,150px)}85%{transform:translate(90px,300px)}92%{transform:translate(84px,290px)}100%{transform:translate(80px,300px)}}
@keyframes cvTumble{from{transform:rotate(0)}85%{transform:rotate(-520deg)}to{transform:rotate(-540deg)}}
@keyframes cvRain{from{transform:translateY(-30px)}to{transform:translateY(540px)}}
@keyframes cvPeck{0%,70%,100%{transform:translate(240px,366px)}80%{transform:translate(240px,366px) rotate(18deg)}}
@keyframes cvFlame{from{transform:scaleY(.85)}to{transform:scaleY(1.15)}}
@keyframes cvFlameBg{from{opacity:.7}to{opacity:1}}
@keyframes cvGlow{0%,100%{opacity:.7}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){
  .cv-deco-flames,.cv-neon,.cv-star,.cv-lava,.cv-flame{animation:none}
  .cv-card{animation:none}
}
`;

function injectOnce() {
  if (document.getElementById('casino-vegas-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-vegas-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}
