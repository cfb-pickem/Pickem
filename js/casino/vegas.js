// js/casino/vegas.js: PICKY'S CASINO LAS VEGAS, THE PLAYERS CLUBS, THE HEIST AND
// EVIL PICKY'S CASINO (Charlie, 2026-12-12).
//
// The server owns every rule (migration 20261212130000_casino_vegas.sql): the
// invite when a wallet crosses 100,000, the 50,000 gift (once per invite), the
// Vegas room (+2% on wins, Evil -2%), the kick-out under 100,000, the Players
// Clubs' automatic 1,000 reloads, and the heist's roll (drawn in Postgres; the
// odds are a house secret and never reach the page). This module is the show:
//   * the gold invitation (Accept / Not now; Not now asks again next visit),
//   * the trip: jet on the tarmac, the butler, the flight over the Strip, the
//     car, the doorman, the resort lobby, Picky's handshake, a seat and a game,
//   * the Vegas and Evil room looks, and the bar on the main floor,
//   * security's throw-out (once per kick), the curb in the rain, the heist
//     (undercover, the vault, the shootout with Mr. Picky, then the getaway or
//     the jail cell), Evil Picky's welcome, and the club reload toasts.
// Cinematics can be skipped after the first viewing; prefers-reduced-motion gets
// still frames. Painted plates and cut-out sprites (cineArt.js, img/cine) under
// inline SVG and CSS. No em dashes in copy.

import { PICKY_SVG } from './shell.js';
import { FX, EASE, shake } from './fx.js';
import { plate, sprite, preload, scatter, twinkles, sparkles, confetti, cashStream, cashRain, rain, flute, monocle, neon,
  pedestrian, impersonator, slot, donut, moneyBag, lasers, bat, skullChandelier, cellmate, tally, nameCard } from './cineArt.js';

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
// The gift already paid for this invitation (Picky's apology tops the wallet up
// instead): the same card without the money it won't pay.
export const INVITE_TEXT_PAID = pct => `You have been invited on an all-inclusive trip to Picky's Casino in Las Vegas. `
  + `As our guest you get a ${pct}% boost on every casino game. Would you like to accept?`;
export const KICK_TEXT = "Security has informed us that you are no longer welcome at Picky's Casino Las Vegas.";
export const EVIL_KICK_TEXT = "Evil Picky's demons have informed us that you are no longer welcome at Evil Picky's Casino.";
export const EVIL_GREETING = name => `Welcome to my casino, Mr. ${name}. I knew you'd be back. Everyone comes back.`;
export const EVIL_SIGN = 'The house always wins. Here it wins a little more.';
export const GREETING = name => `Welcome to my casino, Mr. ${name}. We're very thrilled to have you here.`;
export const clubToast = club => (club === 'evil'
  ? "Evil Picky's Players Club: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club courtesy: $1,000 added. Welcome back.');
// the same reload as one thin banner line, the full line behind a tap
export const clubNotice = (club, amount) => ({ icon: club === 'evil' ? '🔥' : '♠', amount: Number(amount) || 1000, key: 'club-reload',
  text: club === 'evil' ? "Evil Picky's Club" : 'Players Club', detail: clubToast(club) });
export const bailText = club => (club === 'evil'
  ? "Evil Picky's Players Club posted your bail: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club posted your bail: $1,000 added');

// ---------- art ----------
// Painted plates and cut-out sprites (cineArt.js) under hand-built SVG gags and
// particles. Picky is always the house art from shell.js, never redrawn.

// The house Picky, unchanged; Evil Picky is the same art recolored.
const evilSvg = () => PICKY_SVG
  .replace('#8B4A1C', '#4a0b0b').replace('#4a2810', '#1a0202').replace('#a7622a', '#7f1d1d')
  .replace(/fill="#fff"/g, 'fill="#ffd7d7"').replace(/fill="#111"/g, 'fill="#ff1f1f"');

// Picky as a figure inside a scene's SVG: the house art itself (nested, untouched),
// plus legs, an arm and blinking lids; Evil Picky adds horns, a cape and glowing red eyes.
// pose: 'shake' (arm out to the left), 'blaster' (a toy blaster), 'fist' (raised).
export function pickyFig(x, y, s, { evil = false, cls = '', pose = 'shake' } = {}) {
  const ink = evil ? '#1a0202' : '#2a1708';
  const skin = evil ? '#4a0b0b' : '#8B4A1C';
  const body = (evil ? evilSvg() : PICKY_SVG).replace('width="100%" height="100%"', 'x="0" y="0" width="120" height="80"');
  const arm = pose === 'fist'
    ? `<g class="cv-pk-arm is-fist"><path d="M14 40 Q-4 30 -8 4" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/><circle cx="-8" cy="0" r="9" fill="#f5efe4" stroke="${ink}" stroke-width="2.5"/></g>`
    : `<g class="cv-pk-arm"><path d="M14 42 Q-4 34 -26 42" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/>
      ${pose === 'blaster' ? '<rect x="-52" y="36" width="24" height="10" rx="2" fill="#22c55e" stroke="#14532d"/><rect x="-58" y="37" width="7" height="8" fill="#f97316"/>' : ''}
      <circle cx="-30" cy="42" r="8" fill="#f5efe4" stroke="${ink}" stroke-width="2.5"/></g>`;
  return `<g class="cv-pk ${cls}" transform="translate(${x} ${y}) scale(${s})" style="--x:${x}px;--y:${y}px;--s:${s}">
    ${evil ? `<path d="M14 22 Q60 6 106 22 L122 124 Q60 108 -2 124 Z" fill="#7f1d1d" stroke="${ink}" stroke-width="3"/><path d="M14 22 Q60 34 106 22" fill="none" stroke="#dc2626" stroke-width="3"/>` : ''}
    <ellipse cx="60" cy="118" rx="44" ry="6" fill="rgba(0,0,0,.35)"/>
    <path d="M46 68 L42 108 L28 116 M74 68 L78 108 L92 116" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    ${body}
    <g class="cv-lids"><ellipse cx="48" cy="26" rx="6.6" ry="6.6" fill="${skin}"/><ellipse cx="72" cy="26" rx="6.6" ry="6.6" fill="${skin}"/></g>
    ${evil ? `<path d="M28 18 Q16 -6 32 -20 Q32 2 42 14 Z M92 18 Q104 -6 88 -20 Q88 2 78 14 Z" fill="#e5e5e5" stroke="${ink}" stroke-width="2.5"/>
      <circle class="cv-eyeglow" cx="49" cy="27" r="5" fill="#ff1f1f"/><circle class="cv-eyeglow" cx="73" cy="27" r="5" fill="#ff1f1f"/>` : ''}
    ${arm}</g>`;
}

// The player: a guest in a tuxedo (or the waiter disguise: white jacket, shades,
// fake mustache). Local coords: feet at y 80, head top at y -16, centered on x 0.
// arm: an arm out for the handshake. hat: a fedora (it flies off in the toss).
export function guest(x, y, { cls = '', waiter = false, s = 1, arm = false, hat = false } = {}) {
  return `<g class="cv-guest ${cls}" transform="translate(${x} ${y}) scale(${s})">
    <g class="cv-guest-in">
      <ellipse cx="0" cy="80" rx="20" ry="4" fill="rgba(0,0,0,.35)"/>
      ${sprite(waiter ? 'waiter' : 'guest', 0, 82, 98)}
      ${arm ? `<g class="cv-g-arm"><path d="M8 12 Q22 18 32 22" stroke="#0b0b14" stroke-width="7.5" stroke-linecap="round" fill="none"/><path d="M29 19 L33 25" stroke="#f8fafc" stroke-width="3"/><circle cx="36" cy="23" r="4.6" fill="#e8b98a"/></g>` : ''}
      ${hat ? `<g class="cv-hat"><path d="M-13 -12 Q0 -16 13 -12 L10 -14 Q9 -26 0 -26 Q-9 -26 -10 -14 Z" fill="#1f2937"/><rect x="-10" y="-17" width="20" height="3" fill="#b91c1c"/></g>` : ''}
    </g></g>`;
}

export const SKY = `<defs><linearGradient id="cvSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050816"/><stop offset=".7" stop-color="#1b1f4b"/><stop offset="1" stop-color="#4c1d5f"/></linearGradient>
  <linearGradient id="cvGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff7d6"/><stop offset=".45" stop-color="#F0C75E"/><stop offset=".55" stop-color="#a16207"/><stop offset="1" stop-color="#fff2b8"/></linearGradient>
  <radialGradient id="cvWarm" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3c4" stop-opacity=".95"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
  <linearGradient id="cvBeam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <radialGradient id="cvShadow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".6" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>`;
// Stars, scattered (they used to line up in streaks).
export const stars = (n, seed = 2) => scatter(n, 0, 0, 360, 200, seed).map(([x, y, k]) =>
  `<circle class="cv-star" style="animation-delay:${(k * 2.4).toFixed(2)}s" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${k > .7 ? 1.6 : 1}" fill="#fff"/>`).join('');

// An original skyline: plain towers with neon trim (no real casino's shapes or names). The room decor uses it.
export function skyline(y = 330, evil = false) {
  const towers = [[0, 90, 40], [36, 150, 34], [66, 110, 30], [92, 190, 38], [128, 130, 30], [156, 220, 44], [198, 140, 32], [226, 175, 36], [260, 120, 30], [288, 200, 40], [326, 100, 34]];
  const neonC = evil ? ['#ef4444', '#f97316', '#b91c1c'] : ['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'];
  return `<g class="cv-skyline">${towers.map(([x, h, w], i) => `
    <rect x="${x}" y="${y - h}" width="${w}" height="${h}" fill="${evil ? '#140303' : '#0b0d1f'}"/>
    <rect x="${x}" y="${y - h}" width="${w}" height="3" fill="${neonC[i % neonC.length]}" class="cv-neon" style="animation-delay:${(i * 0.3).toFixed(1)}s"/>
    ${Array.from({ length: Math.floor(h / 22) }, (_, r) => `<rect x="${x + 6}" y="${y - h + 12 + r * 22}" width="${w - 12}" height="4" fill="${neonC[(i + r) % neonC.length]}" opacity=".35"/>`).join('')}`).join('')}</g>`;
}

const bubble = (text, cls = '') => `<div class="cv-bubble ${cls}" data-testid="casino-cine-bubble">${esc(text)}</div>`;
const EVIL_PLATE = 'filter:sepia(.9) hue-rotate(-35deg) saturate(2.6) brightness(.72)';
const dim = (a = .3) => `<rect x="-300" y="-200" width="960" height="920" fill="rgba(0,0,0,${a})"/>`;
const flash = (x, y, d) => `<g class="cv-pap" style="animation-delay:${d}s" transform="translate(${x} ${y})"><circle r="16" fill="url(#cvWarm)"/><path d="M0 -12 L3 -3 L12 0 L3 3 L0 12 L-3 3 L-12 0 L-3 -3 Z" fill="#fff"/></g>`;
const glove = (x, y) => `<g class="cv-wands" transform="translate(${x} ${y})"><path d="M-4 0 L-5 -22 M4 0 L5 -22" stroke="#1f2937" stroke-width="5" stroke-linecap="round"/>
  <rect x="-8" y="-46" width="16" height="26" rx="4" fill="#facc15"/><rect x="-8" y="-38" width="16" height="3" fill="#e5e7eb"/><circle cy="-52" r="6" fill="#c68b59"/><path d="M-7 -55 Q0 -64 7 -55 Z" fill="#f97316"/>
  <g class="cv-wand-l"><path d="M-8 -42 L-18 -54" stroke="#facc15" stroke-width="3"/><rect x="-24" y="-74" width="5" height="22" rx="2" fill="#fb923c" transform="rotate(-25 -21 -63)" style="filter:drop-shadow(0 0 4px #fb923c)"/></g>
  <g class="cv-wand-r"><path d="M8 -42 L18 -54" stroke="#facc15" stroke-width="3"/><rect x="19" y="-74" width="5" height="22" rx="2" fill="#fb923c" transform="rotate(25 21 -63)" style="filter:drop-shadow(0 0 4px #fb923c)"/></g></g>`;
const cards = (pts, cls = 'cv-deal') => pts.map(([x, y, r], i) => `<g transform="translate(${x} ${y}) rotate(${r || 0})"><g class="${cls}" style="animation-delay:${(i * 0.22).toFixed(2)}s">
  <rect x="-11" y="-15" width="22" height="30" rx="3" fill="#fff" stroke="#111" stroke-width=".8"/><text x="0" y="5" text-anchor="middle" font-size="12" font-weight="700" fill="${i % 2 ? '#111' : '#dc2626'}">${['A', 'K', 'Q', 'J', '10'][i % 5]}</text></g></g>`).join('');
const chips = (x, y, n, c) => `<g transform="translate(${x} ${y})">${Array.from({ length: n }, (_, k) => `<ellipse cy="${-k * 3.4}" rx="10" ry="3.6" fill="${c}" stroke="#fff" stroke-width=".8" stroke-dasharray="2.5 2.5"/>`).join('')}</g>`;
const pickyPortrait = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-22" y="-17" width="44" height="34" rx="2" fill="#2a1a0c" stroke="url(#cvGold)" stroke-width="3"/>
  <svg x="-18" y="-12" width="36" height="24" viewBox="0 0 120 80">${PICKY_SVG.replace(/^\s*<svg[^>]*>|<\/svg>\s*$/g, '')}</svg></g>`;

// ---------- the scenes ----------
// Every scene: id, ms (or hold), cam (a camera move), cap / bubble / mission, svg(ctx).

const VEGAS_SCENES = [
  { id: 'tarmac', ms: 4400, cam: 'push', cap: c => `Your jet is fueled and waiting, Mr. ${c.name}.`, svg: c => `${SKY}
    ${plate('tarmac')}
    ${twinkles(18, -200, -140, 760, 260, { seed: 4 })}
    <rect x="-60" y="400" width="296" height="9" fill="#b91c1c"/><rect x="-60" y="400" width="296" height="2" fill="#ef4444"/>
    <g class="cv-jet-park">
      ${sprite('jet', 176, 402, 104)}
      <g transform="translate(70 312)"><ellipse rx="7" ry="4" fill="#8B4A1C" stroke="#4a2810"/><path d="M-3 0 L3 0 M-1.5 -1.5 L-1.5 1.5 M1.5 -1.5 L1.5 1.5" stroke="#f5efe4" stroke-width=".9"/></g>
      <text x="62" y="330" transform="rotate(-8 62 330)" font-family="'Oswald',sans-serif" font-size="5.5" font-weight="700" fill="#7c2d12" textLength="${Math.min(38, 8 + String(c.name).length * 3.4)}" lengthAdjust="spacingAndGlyphs">N-${esc(String(c.name).toUpperCase())}</text>
      <text x="168" y="363" font-family="Georgia,serif" font-size="7.5" font-style="italic" font-weight="700" fill="#fff7d6">Picky Air</text>
      <path d="M246 362 L258 362 L242 402 L228 402 Z" fill="#d1d5db" stroke="#6b7280" stroke-width="1"/>
      ${[0, 1, 2, 3, 4, 5].map(i => `<path d="M${229 + i * 2.6} ${398 - i * 6.4} L${241 + i * 2.6} ${398 - i * 6.4}" stroke="#6b7280" stroke-width="1"/>`).join('')}
      <path d="M244 362 L226 402" stroke="#9ca3af" stroke-width="1.4"/>
    </g>
    ${glove(330, 460)}
    ${guest(-30, 354, { cls: 'cv-board', s: .62 })}` },
  { id: 'cabin', ms: 5200, cam: 'push', bubble: c => `Your seafood and caviar, Mr. ${c.name}.`, svg: c => `${SKY}
    ${plate('cabin')}
    ${pickyPortrait(180, 120, 1.2)}
    ${flute(150, 300, 1)}${flute(166, 300, 1)}
    ${guest(140, 352, { s: 1.45 })}
    ${flute(176, 436, 1.25)}
    <g class="cv-butler" transform="translate(278 470)">${sprite('butler', 0, 0, 206)}${monocle(31, -182)}
      <g transform="translate(-18 -132) rotate(-8)"><path d="M-10 0 L10 0 L13 22 L-13 22 Z" fill="#fff" stroke="#d6c7a8"/><ellipse cx="0" cy="13" rx="5" ry="2.6" fill="#8B4A1C"/><path d="M-2 13 L2 13" stroke="#fff" stroke-width=".8"/></g></g>
    <text class="cv-sfx" x="232" y="250" font-family="Georgia,serif" font-style="italic" font-size="13" fill="#fff7d6">*ahem*</text>` },
  { id: 'flyover', ms: 4400, cam: 'pan', cap: c => `Las Vegas, tonight. Picky's Casino has your name on the marquee.`, svg: () => `${SKY}
    ${plate('flyover')}
    <g class="cv-beams">${[[60, 0], [300, .9]].map(([x, d]) => `<path class="cv-searchlight" style="animation-delay:${d}s" d="M${x} 470 L${x - 30} 60 L${x + 30} 60 Z" fill="url(#cvBeam)" opacity=".5"/>`).join('')}</g>
    ${twinkles(40, -220, 330, 800, 200, { seed: 9, color: '#fde68a' })}
    <g class="cv-fly"><path class="cv-trail" d="M-150 -12 L-62 -14" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".5"/>
      ${sprite('jet', 0, 12, 46)}<circle class="cv-strobe" cx="-60" cy="-24" r="2.2" fill="#ef4444"/><circle class="cv-strobe" style="animation-delay:.5s" cx="40" cy="-3" r="1.8" fill="#22c55e"/></g>` },
  { id: 'strip', ms: 5200, cam: 'pan', cap: () => 'Down the Strip.', svg: c => `${SKY}
    ${plate('strip')}
    <g class="cv-signlayer">
      ${[[70, 82], [286, 52], [-60, 172], [410, 162], [250, 196], [110, 265]].map(([x, y]) => `<rect x="${x - 1.5}" y="${y}" width="3" height="${392 - y}" fill="#141024"/><rect x="${x - 5}" y="388" width="10" height="5" rx="1" fill="#141024"/>`).join('')}
      ${neon(70, 70, "PICKY'S PALACE", '#F0C75E', { s: 1.05 })}
      ${neon(286, 40, 'THE FUMBLE INN', '#22d3ee')}
      ${neon(-60, 160, 'BAD BEAT BUFFET', '#f472b6')}
      ${neon(410, 150, 'HAIL MARY HOTEL', '#a78bfa')}
      ${neon(250, 186, 'COVER THE SPREAD SPA', '#4ade80', { s: .8 })}
      <g transform="translate(110 250)"><rect x="-70" y="-15" width="140" height="30" rx="4" fill="#0b0712" stroke="url(#cvGold)" stroke-width="2"/>
        <text x="0" y="-3" text-anchor="middle" font-family="'Oswald',sans-serif" font-size="7" letter-spacing="2" fill="#F0C75E">TONIGHT ONLY</text>
        <text x="0" y="9" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="10" fill="#fff7d6" textLength="${Math.min(128, 40 + String(c.name).length * 6)}" lengthAdjust="spacingAndGlyphs">MR. ${esc(String(c.name).toUpperCase())}</text>
        ${[-64, -48, -32, -16, 0, 16, 32, 48, 64].map((x, i) => `<circle class="cv-bulb" style="animation-delay:${(i * .12).toFixed(2)}s" cx="${x}" cy="-15" r="1.8" fill="#fde047"/>`).join('')}</g>
    </g>
    ${twinkles(30, -200, -100, 760, 320, { seed: 21, color: '#fde68a' })}
    <g class="cv-crowd">${[...scatter(8, -160, 420, 260, 14, 31), ...scatter(6, 318, 420, 200, 14, 37)].map(([x, y, k]) => pedestrian(x.toFixed(0), y.toFixed(0), k, { s: 1.35 })).join('')}
      ${impersonator(276, 440, 1.3)}<text x="276" y="356" text-anchor="middle" font-size="8" font-family="Georgia,serif" font-style="italic" fill="#fff7d6">thank you very much</text></g>
    <g class="cv-car" transform="translate(110 462)">${sprite('car', 0, 0, 64)}<path d="M120 -30 L230 -48 L230 0 Z" fill="#fef9c3" opacity=".28"/></g>` },
  { id: 'door', ms: 4600, cam: 'push', sweep: true, cap: c => `Welcome to Picky's Casino Las Vegas, Mr. ${c.name}.`, svg: () => `${SKY}
    ${plate('door')}
    <g transform="translate(180 50)"><rect x="-120" y="-26" width="240" height="56" rx="10" fill="#0b0712" stroke="url(#cvGold)" stroke-width="3"/>
      <text x="0" y="2" text-anchor="middle" font-family="Georgia,serif" font-size="21" font-weight="700" fill="url(#cvGold)" letter-spacing="2">PICKY'S CASINO</text>
      <text x="0" y="22" text-anchor="middle" font-family="Georgia,serif" font-size="11" fill="#F0C75E" letter-spacing="6">LAS VEGAS</text>
      ${Array.from({ length: 16 }, (_, i) => `<circle class="cv-bulb" style="animation-delay:${(i * .08).toFixed(2)}s" cx="${-112 + i * 15}" cy="-26" r="2.2" fill="#fde047"/>`).join('')}</g>
    <rect class="cv-doorglow" x="100" y="150" width="160" height="230" fill="url(#cvWarm)" opacity="0"/>
    ${flash(30, 300, .4)}${flash(330, 270, 1.1)}${flash(20, 240, 1.9)}${flash(345, 330, 2.6)}
    <g class="cv-doorman" transform="translate(292 452)">${sprite('doorman', 0, 0, 150)}</g>
    ${guest(150, 380, { cls: 'cv-walkin', s: 1.1 })}` },
  { id: 'lobby', ms: 4600, cam: 'pan', cap: () => 'Marble, gold, and a fountain that never stops showing off.', svg: () => lobbySvg(false) },
  { id: 'greet', ms: 5600, cam: 'push', bubble: c => GREETING(c.name), svg: () => lobbySvg(false, true) + handshake(false) },
  { id: 'table', hold: true, cam: 'push', cap: () => 'Your table is ready. What are we playing?', svg: c => tableSvg(false, c) },
];

// The lobby (Vegas) or Evil Picky's (evil). dim: the greeting's backdrop.
function lobbySvg(evil, dim2 = false) {
  if (evil) {
    return `${SKY}${plate('evil-lobby')}
      ${skullChandelier(180, 40, 1.2)}
      ${[[40, 70, 0], [300, 110, .7], [140, 150, 1.3], [-40, 120, .4], [380, 60, 1.8]].map(([x, y, k]) => bat(x, y, k)).join('')}
      <g transform="translate(180 128)"><rect x="-150" y="-12" width="300" height="20" rx="4" fill="rgba(26,2,2,.85)" stroke="#dc2626"/>
        <text x="0" y="2" text-anchor="middle" font-family="Georgia,serif" font-size="10.5" fill="#fca5a5" letter-spacing=".5">${EVIL_SIGN}</text></g>
      ${sparkles(16, -200, 380, 760, 80, 41).replace(/#fff7d6/g, '#f97316')}
      ${dim2 ? dim(.25) : guest(180, 520, { cls: 'cv-stroll', s: 1.2 })}`;
  }
  return `${SKY}${plate('lobby')}
    ${sparkles(26, -200, -120, 760, 230, 43)}
    <g class="cv-fountain" transform="translate(180 330)">${[-44, -22, 0, 22, 44].map((d, i) => `<path class="cv-jetw" style="animation-delay:${i * 0.18}s" d="M0 0 Q${d / 2} ${-70 - (2 - Math.abs(i - 2)) * 18} ${d} -2" fill="none" stroke="#e0f2fe" stroke-width="2.6" stroke-linecap="round" opacity=".85"/>`).join('')}</g>
    ${slot(-40, 470, { s: 1.1, k: .7 })}${slot(28, 470, { s: 1.1, k: .1, sleeper: true })}${slot(330, 470, { s: 1.1, k: .5 })}${slot(378, 470, { s: 1.1, k: .8 })}${slot(424, 470, { s: 1.1, k: .3 })}
    <g class="cv-coins" transform="translate(330 400)">${Array.from({ length: 8 }, (_, i) => `<circle style="animation-delay:${(i * .18).toFixed(2)}s;--dx:${(i - 4) * 9}px" r="3.4" fill="#facc15" stroke="#a16207"/>`).join('')}</g>
    ${dim2 ? dim(.22) : guest(180, 520, { cls: 'cv-stroll', s: 1.2 })}`;
}

// The guest and Picky meet in the middle of the lobby and shake on it.
function handshake(evil) {
  return `${guest(108, 334, { s: 1.4, arm: true, cls: 'cv-shaker' })}${pickyFig(190, 330, 1.1, { evil, cls: 'cv-walkup' })}
    ${confetti(34, 150, 360, 70, evil ? 61 : 7, { delay: 2 })}`;
}

function tableSvg(evil, c = {}) {
  return `${SKY}${plate(evil ? 'evil-table' : 'table')}
    ${evil ? [[30, 80, 0], [320, 60, .8]].map(([x, y, k]) => bat(x, y, k)).join('') : sparkles(18, -200, -120, 760, 200, 47)}
    ${cards([[142, 412, -8], [166, 406, -3], [190, 406, 3], [214, 412, 8]])}
    ${chips(110, 452, 5, evil ? '#78350f' : '#b91c1c')}${chips(250, 452, 7, evil ? '#111' : '#1d4ed8')}${chips(270, 440, 4, evil ? '#7f1d1d' : '#15803d')}
    ${nameCard(180, 470, evil ? 'RESERVED FOREVER FOR' : 'RESERVED FOR', `MR. ${String(c.name || '').toUpperCase()}`, { w: 118, color: evil ? '#f87171' : '#F0C75E', bg: evil ? '#1a0202' : '#120b06' })}`;
}

const HEIST_SCENES = [
  { id: 'undercover', ms: 5000, cam: 'pan', mission: "Blend in. Don't get spotted.", svg: () => `${SKY}
    ${plate('floor')}
    ${slot(44, 452, { s: 1.2, k: .2, sleeper: true })}
    <g class="cv-guard1" transform="translate(272 462)">${sprite('guard', 0, 0, 150)}
      <g class="cv-munch"><g transform="translate(-30 -84) scale(1.9)">${donut(0, 0)}</g></g><g class="cv-crumbs">${[0, 1, 2].map(i => `<circle style="animation-delay:${i * .4}s" cx="${-14 + i * 5}" cy="-104" r="1.6" fill="#d97706"/>`).join('')}</g>
      <text class="cv-huh" x="26" y="-160" font-family="Georgia,serif" font-weight="700" font-size="28" fill="#fff7d6">?</text></g>
    <g class="cv-sneak" transform="translate(150 340)"><g transform="scale(1.4)">${guest(0, 0, { waiter: true })}
      <g transform="translate(-22 30)"><ellipse rx="16" ry="3" fill="#d1d5db"/>${flute(-6, -2, .55)}${flute(6, -2, .55)}</g></g></g>` },
  { id: 'vault', ms: 5200, cam: 'push', sweep: true, mission: 'Crack the vault.', svg: () => `${SKY}
    ${plate('vault')}
    ${sparkles(20, 20, 140, 320, 200, 51)}
    <g class="cv-gold-pile">${sprite('gold', 120, 470, 70)}${sprite('gold', 250, 474, 58)}${moneyBag(60, 470, 1.1)}${moneyBag(312, 470, .95)}${moneyBag(190, 478, .8)}</g>
    <g class="cv-vault" transform="translate(180 260)"><g class="cv-vault-door">${sprite('vault-door', 0, 140, 280)}</g></g>
    ${lasers(-220, 580, 150, 430, 6)}
    <g class="cv-stetho" transform="translate(52 300)"><path d="M0 0 Q30 -40 60 -20" stroke="#9ca3af" stroke-width="2.4" fill="none"/><circle cx="62" cy="-20" r="5" fill="#d1d5db" stroke="#6b7280"/></g>
    <text class="cv-click" x="226" y="170" font-family="'Oswald',sans-serif" font-weight="700" font-size="14" fill="#fde047">click.</text>` },
  { id: 'shootout', ms: 5800, cam: 'shake', mission: 'Mr. Picky knows.', svg: () => `${SKY}
    ${plate('floor')}
    ${guest(70, 318, { cls: 'cv-peek', waiter: true, s: 1.3 })}
    <g transform="translate(86 440)"><rect x="-84" y="-34" width="168" height="40" rx="12" fill="#065f46" stroke="#a16207" stroke-width="6"/><rect x="-84" y="2" width="168" height="40" fill="#5b3a1a"/>
      <path d="M-70 -24 L70 -24" stroke="#fff" stroke-width="1" opacity=".5"/><text x="-40" y="-10" font-size="9" fill="#fde68a" font-family="Georgia,serif" opacity=".8">PASS LINE</text>
      <g class="cv-dice"><rect x="30" y="-22" width="10" height="10" rx="2" fill="#fff"/><rect x="44" y="-18" width="10" height="10" rx="2" fill="#fff"/><circle cx="35" cy="-17" r="1.3"/><circle cx="47" cy="-15" r="1.3"/><circle cx="51" cy="-11" r="1.3"/></g></g>
    ${pickyFig(232, 300, 1, { pose: 'blaster', cls: 'cv-dive' })}
    <g transform="translate(272 448)"><rect x="-80" y="-32" width="160" height="38" rx="12" fill="#065f46" stroke="#a16207" stroke-width="6"/><rect x="-80" y="2" width="160" height="40" fill="#5b3a1a"/></g>
    <g class="cv-flash a" transform="translate(150 360)"><path d="M0 -14 L5 -5 L16 -6 L8 2 L12 12 L0 6 L-12 12 L-8 2 L-16 -6 L-5 -5 Z" fill="#fde047"/></g>
    <g class="cv-flash b" transform="translate(196 330)"><path d="M0 -14 L5 -5 L16 -6 L8 2 L12 12 L0 6 L-12 12 L-8 2 L-16 -6 L-5 -5 Z" fill="#fb923c"/></g>
    <g class="cv-darts">${[0, 1, 2, 3].map(i => `<g transform="translate(180 ${334 + i * 6})"><g class="cv-dart" style="animation-delay:${(i * .5).toFixed(2)}s"><rect x="0" y="-1.6" width="14" height="3.2" rx="1.6" fill="#f97316"/><rect x="10" y="-2.4" width="5" height="4.8" rx="2" fill="#22c55e"/></g></g>`).join('')}</g>
    ${confetti(20, 120, 380, 160, 71)}
    <text class="cv-pew" x="250" y="250" font-family="'Oswald',sans-serif" font-weight="800" font-size="20" fill="#fde047" stroke="#7c2d12" stroke-width="1">PEW!</text>`,
  },
];

const GETAWAY = { id: 'helicopter', ms: 5600, cam: 'pull', mission: 'Getaway. +150,000 Picky Bucks.', svg: () => `${SKY}
  ${plate('helipad')}
  ${twinkles(20, -200, -140, 760, 260, { seed: 53 })}
  ${pickyFig(14, 344, .8, { pose: 'fist', cls: 'cv-shakefist' })}
  <text class="cv-sfx" x="10" y="320" font-family="Georgia,serif" font-weight="700" font-size="12" fill="#fff7d6">Come back here!</text>
  <g class="cv-heli" transform="translate(190 456)">
    <ellipse class="cv-heli-shadow" cx="0" cy="4" rx="70" ry="6" fill="rgba(0,0,0,.45)"/>
    ${sprite('heli', 0, 0, 112)}
    <ellipse class="cv-rotor" cx="-4" cy="-98" rx="96" ry="5" fill="rgba(229,231,235,.35)"/>
    <g transform="translate(6 0)">${[-26, 0, 26].map(x => `<line x1="${x}" y1="0" x2="${x}" y2="30" stroke="#9ca3af"/>${moneyBag(x, 52, .7)}`).join('')}</g>
    ${cashStream(14, 18, -40)}
  </g>
  ${cashRain(18)}` };

const BUSTED = { id: 'busted', ms: 3800, cam: 'shake', mission: 'Busted.', svg: c => `${SKY}
  ${plate('floor')}
  <rect class="cv-siren r" x="-300" y="-200" width="960" height="920" fill="#ef4444" opacity="0"/><rect class="cv-siren b" x="-300" y="-200" width="960" height="920" fill="#3b82f6" opacity="0"/>
  ${sprite('guard', 74, 470, 160)}<g transform="translate(74 470)"><g transform="translate(40 -96) scale(1.8)">${donut(0, 0)}</g></g>
  ${sprite('guard', 290, 470, 160)}
  ${guest(182, 340, { cls: 'cv-caught', waiter: true, s: 1.45 })}
  <g class="cv-cuffs" transform="translate(184 404)"><circle cx="-8" r="7" fill="none" stroke="#e5e7eb" stroke-width="3.4"/><circle cx="8" r="7" fill="none" stroke="#e5e7eb" stroke-width="3.4"/><path d="M-1 0 L1 0" stroke="#e5e7eb" stroke-width="3"/></g>
  <text class="cv-sfx" x="110" y="300" font-family="Georgia,serif" font-style="italic" font-size="12" fill="#fff7d6">Nice mustache, ${esc(c.name)}.</text>` };

const JAIL = { id: 'jail', hold: true, cam: 'push', mission: 'All your Picky Bucks have been seized.', svg: c => `${SKY}
  ${plate('jail')}
  ${tally(20, 200, 9)}
  ${nameCard(126, 270, 'INMATE', String(c.name || '').toUpperCase(), { w: 90, color: '#e5e7eb', bg: '#1f2937' })}
  ${cellmate(276, 452, 1.05)}
  ${guest(140, 344, { waiter: true, s: 1.4 })}
  <g class="cv-bars">${Array.from({ length: 18 }, (_, i) => `<rect x="${i * 50 - 236}" y="-200" width="9" height="920" fill="#4b5563" stroke="#1f2937"/>`).join('')}<rect x="-300" y="40" width="960" height="10" fill="#4b5563"/><rect x="-300" y="470" width="960" height="10" fill="#4b5563"/></g>
  <g class="cv-sfx"><rect x="196" y="286" width="96" height="20" rx="8" fill="#fffdf5"/><text x="244" y="300" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-size="11" fill="#1a0f02">Top bunk's mine.</text></g>` };

const EVIL_SCENES = [
  { id: 'evil-lobby', ms: 4400, cam: 'pan', cap: () => "Evil Picky's Casino. You broke in. He's been expecting you.", svg: () => lobbySvg(true) },
  { id: 'evil-greet', ms: 5800, cam: 'push', bubble: c => EVIL_GREETING(c.name), svg: () => lobbySvg(true, true) + handshake(true) },
  { id: 'evil-table', hold: true, cam: 'push', cap: () => `${EVIL_SIGN} What are we losing at?`, svg: c => tableSvg(true, c) },
];

const horns = (x, y) => `<path transform="translate(${x} ${y})" d="M-14 0 L-20 -18 L-6 -4 M14 0 L20 -18 L6 -4" fill="#e5e5e5" stroke="#1a0202" stroke-width="1.6"/>`;
const KICK_SCENES = evil => [
  { id: 'escort', ms: 3800, cam: 'pan', cap: () => (evil ? 'Two of his demons would like a word.' : 'Two gentlemen from security would like a word.'), svg: () => `${SKY}
    ${plate(evil ? 'evil-lobby' : 'floor')}
    ${evil ? '' : slot(20, 452, { s: 1.1, k: .3, sleeper: true })}
    <g class="cv-carry">
      ${[-62, 62].map(dx => `<g transform="translate(${180 + dx} 470)">${sprite('guard', 0, 0, 160, { style: evil ? 'filter:sepia(1) hue-rotate(-50deg) saturate(4) brightness(.75)' : '' })}${evil ? horns(0, -150) : ''}</g>`).join('')}
      ${guest(180, 318, { cls: 'cv-dangle', s: 1.15, hat: true })}
      <text class="cv-sfx" x="150" y="300" font-family="Georgia,serif" font-style="italic" font-size="12" fill="#fff7d6">I can walk!</text>
    </g>` },
  { id: 'toss', ms: 3800, cam: 'shake', cap: () => (evil ? EVIL_KICK_TEXT : KICK_TEXT), svg: () => `${SKY}
    ${plate('curb', { style: evil ? EVIL_PLATE : '' })}
    ${rain(26, 19)}
    <g class="cv-pigeon2" transform="translate(70 452)"><ellipse rx="12" ry="8" fill="#9ca3af"/><circle cx="10" cy="-6" r="5" fill="#6b7280"/><path d="M15 -6 L20 -5 L15 -4" fill="#f59e0b"/><circle cx="11" cy="-7" r="1" fill="#111"/></g>
    ${guest(148, 396, { cls: 'cv-thrown', s: 1 })}
    <g class="cv-hatfly" transform="translate(40 452)"><path d="M-13 4 Q0 0 13 4 L10 2 Q9 -10 0 -10 Q-9 -10 -10 2 Z" fill="#1f2937"/><rect x="-10" y="-1" width="20" height="3" fill="#b91c1c"/></g>
    <text class="cv-sfx cv-oof" x="118" y="384" font-family="'Oswald',sans-serif" font-weight="800" font-size="22" fill="#fde047" stroke="#111" stroke-width="1">OOF.</text>` },
];

const CURB = evil => ({ id: 'curb', hold: true, cam: 'push', cap: () => (evil ? 'Thrown out of the Evil casino too. Impressive.' : 'Down on your luck on the Strip.'), svg: () => `${SKY}
  ${plate('curb', { style: evil ? EVIL_PLATE : '' })}
  ${guest(150, 372, { s: 1 })}
  <g transform="translate(196 454)"><path d="M-13 4 Q0 0 13 4 L10 2 Q9 -10 0 -10 Q-9 -10 -10 2 Z" fill="#1f2937" transform="rotate(180 0 -3)"/><circle class="cv-tip" cx="0" cy="-60" r="3.4" fill="#facc15" stroke="#a16207"/></g>
  <g class="cv-pigeon" transform="translate(262 452)"><ellipse rx="12" ry="8" fill="#9ca3af"/><circle cx="10" cy="-6" r="5" fill="#6b7280"/><path d="M15 -6 L20 -5 L15 -4" fill="#f59e0b"/><circle cx="11" cy="-7" r="1" fill="#111"/><path d="M-2 8 L-2 12 M4 8 L4 12" stroke="#f59e0b"/></g>
  <g class="cv-raincloud" transform="translate(150 334)"><ellipse rx="30" ry="12" fill="#1f2937"/><ellipse cx="-18" cy="4" rx="18" ry="10" fill="#1f2937"/><ellipse cx="20" cy="4" rx="19" ry="10" fill="#1f2937"/><ellipse cx="-6" cy="-6" rx="14" ry="8" fill="#374151"/>
    ${[-20, -8, 4, 16].map((x, i) => `<line class="cv-drip" style="animation-delay:${(i * .2).toFixed(1)}s" x1="${x}" y1="14" x2="${x - 3}" y2="24" stroke="#93c5fd" stroke-width="1.6"/>`).join('')}</g>
  ${rain(30, 23)}` });

// ---------- the cinematic engine ----------

let active = null;

// The camera: every scene drifts (bg at about half the speed of fg, so the
// painted plate reads as far away), on top of its named move. Web Animations on
// HTML layers: the compositor runs them, nothing repaints.
const CAMS = {
  push: { from: [1, 0, 0], to: [1.13, 0, -1.5] },
  pull: { from: [1.18, 0, 2], to: [1, 0, 0] },
  pan: { from: [1.08, 4.5, 0], to: [1.08, -4.5, 0] },
  shake: { from: [1.05, 0, 0], to: [1.1, 0, -1] },
  drift: { from: [1.02, 1, 0], to: [1.06, -1, -1] },
};
const camKf = ([s, x, y], k) => `translate3d(${(x * k).toFixed(2)}%,${(y * k).toFixed(2)}%,0) scale(${(1 + (s - 1) * k).toFixed(4)})`;
function camera(layer, cam, ms, k) {
  const c = CAMS[cam] || CAMS.drift;
  return layer.animate([{ transform: camKf(c.from, k) }, { transform: camKf(c.to, k) }],
    { duration: ms, easing: cam === 'pan' ? 'cubic-bezier(.45,.05,.55,.95)' : 'cubic-bezier(.33,.1,.3,1)', fill: 'both' });
}

// Captions arrive a word at a time. textContent stays the exact sentence.
const words = text => esc(text).split(/(\s+)/).map((w, i) => (/^\s+$/.test(w) || !w ? w
  : `<span class="cv-w" style="--i:${i >> 1}">${w}</span>`)).join('');

// Film grain: one small noise tile, made once.
let grainUrl = '';
function grain() {
  if (grainUrl) return grainUrl;
  try {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), d = g.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 26; }
    g.putImageData(d, 0, 0);
    grainUrl = c.toDataURL();
  } catch (e) { grainUrl = 'none'; }
  return grainUrl;
}

// Stage (360 x 520, meet) -> px inside a layer of size w x h.
function stageMap(w, h) {
  const s = Math.min(w / 360, h / 520), ox = (w - 360 * s) / 2, oy = (h - 520 * s) / 2;
  const m = (x, y) => [ox + x * s, oy + y * s];
  m.s = s; m.box = (x, y, bw, bh) => ({ x: ox + x * s, y: oy + y * s, w: bw * s, h: bh * s });
  return m;
}

// The particle markers (cineArt.js) -> canvas emitters.
function wireMarkers(f, fg, svg, m) {
  svg.querySelectorAll('.cv-fxm').forEach(el => {
    const kind = el.dataset.fx, n = Number(el.dataset.n || 10), delay = Number(el.dataset.delay || 0) * 1000;
    const bx = m.box(+el.getAttribute('x'), +el.getAttribute('y'), +el.getAttribute('width'), +el.getAttribute('height'));
    // a moving marker: read it at most every 120 ms (each read forces a layout) and glide between reads
    let lastAt = 0, a0 = bx, a1 = bx;
    const read = () => {
      const L = fg.querySelector('.cv-l-fg').getBoundingClientRect(), r = el.getBoundingClientRect(), k = innerWidth / (L.width || 1);
      return { x: (r.left - L.left) * k, y: (r.top - L.top) * k, w: r.width * k, h: r.height * k };
    };
    const track = el.dataset.track ? () => {
      const now = performance.now();
      if (now - lastAt > 120) { a0 = a1; a1 = read(); lastAt = now; }
      const t = Math.min(1, (now - lastAt) / 120);
      return { x: a0.x + (a1.x - a0.x) * t, y: a0.y + (a1.y - a0.y) * t, w: a1.w, h: a1.h };
    } : bx;
    const ground = m(0, 470)[1];
    if (kind === 'glint') f.emit('glint', track, { rate: n / 1.3, prewarm: Math.round(n * 0.6), color: el.dataset.color, scale: m.s * 0.9 });
    else if (kind === 'confetti') {
      at(f, delay, () => f.burst('confetti', bx.x + bx.w / 2, bx.y, n * 1.6, { speed: 620, spread: 1.6, scale: m.s }));
      f.emit('confetti', { x: bx.x, y: bx.y - 10, w: bx.w, h: 4 }, { rate: n / 2.2, delay: delay + 400, speed: 420, spread: 1.2, scale: m.s });
    } else if (kind === 'bill') f.emit('bill', track, { rate: n / 1.6, speed: 160, angle: Math.PI / 2, spread: 2.4, scale: m.s });
    else if (kind === 'billrain') f.emit('bill', bx, { rate: n / 2.2, rain: true, scale: m.s, prewarm: 0 });
    else if (kind === 'rain') f.emit('rain', { x: bx.x - 40, y: -20, w: bx.w + 80, h: 1 }, { rate: n * 3.2, ground, wind: -70 });
  });
}

// Extra effects per scene: (fx, map, scene element) at the right beats.
const at = (f, ms, fn) => { const n = f.scene; setTimeout(() => { if (!f.dead && f.scene === n) fn(); }, ms); };
const SCENE_FX = {
  tarmac: (f, m) => { const [x, y] = m(250, 392); f.emit('smoke', { x, y, w: 10, h: 6 }, { rate: 5, vx: 40, vy: -8, tone: '210,215,230', alpha: .5, scale: m.s }); },
  door: (f, m) => [400, 1100, 1900, 2600].forEach(t => at(f, t, () => { const [x, y] = m([30, 330, 20, 345][[400, 1100, 1900, 2600].indexOf(t)], 290); f.burst('glint', x, y, 1, { scale: m.s * 2.6, life: .5 }); })),
  table: (f, m) => { const b = m.box(100, 380, 200, 80); f.emit('glint', b, { rate: 4, color: '#fff7d6', scale: m.s }); },
  vault: (f, m) => {
    const [x, y] = m(180, 260);
    at(f, 2000, () => f.burst('spark', x + 40 * m.s, y - 30 * m.s, 26, { speed: 420, spread: 6.28, scale: m.s }));
    at(f, 3100, () => { f.burst('smoke', x, y + 60 * m.s, 10, { vy: -20, tone: '180,170,150', alpha: .6, scale: m.s * 1.3 }); f.burst('ring', x, y, 1, { r1: 220 * m.s, color: 'rgba(255,230,150,1)' }); });
    at(f, 3400, () => f.emit('glint', m.box(60, 400, 260, 80), { rate: 14, ms: 2400, color: '#fff7d6', scale: m.s * 1.2 }));
  },
  shootout: (f, m) => {
    const shots = [[232, 300, 600], [150, 360, 1150], [196, 330, 1500], [232, 300, 2100], [150, 360, 2600], [196, 330, 3300], [232, 300, 3900]];
    shots.forEach(([sx, sy, t]) => at(f, t, () => { const [x, y] = m(sx, sy); f.burst('spark', x, y, 18, { speed: 520, spread: 6.28, scale: m.s }); f.burst('smoke', x, y, 3, { tone: '220,220,220', alpha: .55, scale: m.s }); }));
  },
  helicopter: (f, m) => { const g = m.box(110, 446, 160, 14); f.emit('smoke', g, { rate: 16, ms: 1600, vx: 0, vy: -12, tone: '190,175,150', alpha: .55, scale: m.s, grow: 2.2 }); },
  toss: (f, m) => at(f, 1340, () => { const [x, y] = m(150, 440); f.burst('smoke', x, y, 8, { vy: -16, tone: '170,170,185', alpha: .7, scale: m.s }); f.burst('drop', x, y, 22); }),
  'evil-lobby': (f, m) => f.emit('ember', m.box(-200, 380, 760, 140), { rate: 22, prewarm: 20, scale: m.s }),
  'evil-greet': (f, m) => f.emit('ember', m.box(-200, 380, 760, 140), { rate: 18, prewarm: 16, scale: m.s }),
  'evil-table': (f, m) => f.emit('ember', m.box(-200, 400, 760, 120), { rate: 14, prewarm: 12, scale: m.s }),
  greet: (f, m) => at(f, 2000, () => { const [x, y] = m(150, 330); f.burst('ring', x, y, 1, { r1: 160 * m.s }); f.burst('spark', x, y, 24, { speed: 520, spread: 6.28, scale: m.s }); }),
};
SCENE_FX['evil-greet'] = (f, m) => { SCENE_FX.greet(f, m); f.emit('ember', m.box(-200, 380, 760, 140), { rate: 18, prewarm: 16, scale: m.s }); };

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
  ov.innerHTML = `<div class="cv-stage"></div><div class="cv-fxl"></div><div class="cv-grain" style="background-image:url(${still ? 'none' : grain()})"></div>
    <div class="cv-lb cv-lb-t"></div><div class="cv-lb cv-lb-b"></div><div class="cv-ui"></div>
    <button type="button" class="cv-skip" data-testid="casino-cine-skip" ${seen || still ? '' : 'hidden'}>Skip</button>`;
  document.body.appendChild(ov);
  // Slow phone? If the first second runs under 40 fps, thin the particles and drop glow filters.
  if (!still) {
    let frames = 0; const t0 = performance.now();
    const tick = (t) => { frames++; if (t - t0 < 1000) requestAnimationFrame(tick); else if (frames < 40) ov.classList.add('is-lite'); };
    requestAnimationFrame(tick);
    requestAnimationFrame(() => ov.classList.add('is-on'));
  }
  const stage = ov.querySelector('.cv-stage');
  const ui = ov.querySelector('.cv-ui');
  const fxl = ov.querySelector('.cv-fxl');
  // One particle canvas for the whole cinematic (the overlay is fixed and full
  // screen, so the viewport is its size: no layout read). It rides the same camera
  // as the scene in front, and particles live on across a cut.
  const size = { width: innerWidth, height: innerHeight };
  const fx = still ? null : new FX(fxl, { z: 1, size });
  if (fx && window.__czNoFx) fx.off = true;
  const map = stageMap(size.width, size.height);
  let fxCam = null;
  let i = -1;
  let timer = null;
  let done = false;
  let cur = null;
  const prepared = new Map();
  const me = {
    el: ov, stage, ui,
    next() { clearTimeout(timer); show(i + 1); },
    finish(silent = false, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      store.set(key, '1');
      fx?.destroy();
      ov.remove();
      if (active === me) { active = null; window.__czCineNext = undefined; }
      if (!silent) onDone?.(result);
    },
  };
  // Build a scene's DOM (detached). The painted plate goes on its own layer (it
  // was the big repaint), the rest stays SVG.
  function prepare(n) {
    if (prepared.has(n)) return prepared.get(n);
    const sc = scenes[n];
    const plates = [];
    const body = sc.svg(ctx).replace(/<image class="cv-plate[^>]*\/>/g, m => { plates.push(m); return ''; });
    const el = document.createElement('div');
    el.className = `cv-scene cv-s-${sc.id}`;
    el.dataset.scene = sc.id;
    el.style.setProperty('--ms', `${sc.ms || 6500}ms`);
    const VB = 'viewBox="0 0 360 520" preserveAspectRatio="xMidYMid meet" aria-hidden="true"';
    el.innerHTML = `<div class="cv-rig"><div class="cv-l cv-l-bg"><svg class="cv-art" ${VB}>${plates.join('')}</svg></div>
      <div class="cv-l cv-l-fg"><svg class="cv-art" ${VB}><g class="cv-cam">${body}</g></svg></div></div>
      <div class="cv-grade"></div>${sc.sweep ? '<div class="cv-sweep"></div>' : ''}
      ${sc.bubble ? bubble(sc.bubble(ctx), sc.id.startsWith('evil') ? 'is-evil' : '') : ''}`;
    prepared.set(n, el);
    preload(plates.join('') + body);
    return el;
  }
  // The next scene is parsed while this one plays (idle time), not at the cut.
  const idle = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 900 }) : setTimeout(fn, 350));
  function leave(old) {
    if (!old) return;
    old.querySelector('.cv-bubble')?.remove();
    old.classList.add('is-leaving');
    if (still || !old.animate) { old.remove(); return; }
    old.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.045)' }], { duration: 560, easing: EASE.inOut, fill: 'forwards' })
      .finished.catch(() => {}).then(() => old.remove());
  }
  function show(n) {
    const perf = window.__czPerf, b0 = perf ? performance.now() : 0;
    build(n);
    if (perf) (perf.build ||= []).push(performance.now() - b0);
  }
  function build(n) {
    if (n >= scenes.length) { me.finish(); return; }
    i = n;
    const sc = scenes[n];
    const ms = sc.ms || 6500;
    ov.dataset.scene = sc.id;
    ov.classList.toggle('is-hold', !!sc.hold);
    const el = prepare(n);
    prepared.delete(n);
    stage.appendChild(el);
    const prev = cur;
    cur = el;
    leave(prev);
    if (!still) {
      camera(el.querySelector('.cv-l-bg'), sc.cam, ms, 0.55);
      camera(el.querySelector('.cv-l-fg'), sc.cam, ms, 1);
      fxCam?.cancel();
      fxCam = camera(fxl, sc.cam, ms, 1);
      if (prev) el.animate([{ opacity: 0, transform: 'scale(1.06)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 620, easing: EASE.out });
      if (sc.cam === 'shake') [1100, 1550, 2000].forEach(t => setTimeout(() => !done && i === n && shake(el.querySelector('.cv-rig'), { px: 7, ms: 380 }), t));
      if (fx && !fx.off) {
        fx.ems = [];                       // the last scene's emitters stop; its particles finish their fall
        fx.scene = n;
        wireMarkers(fx, el, el.querySelector('.cv-l-fg svg'), map);
        SCENE_FX[sc.id]?.(fx, map, el);
      }
    }
    ui.innerHTML = sc.mission
      ? `<div class="cv-mission" data-testid="casino-cine-mission"><small>Objective</small><b>${words(sc.mission)}</b></div>`
      : sc.cap ? `<p class="cv-cap" data-testid="casino-cine-caption">${words(sc.cap(ctx))}</p>` : '';
    if (scenes[n + 1]) idle(() => { if (!done && i === n) prepare(n + 1); });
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
      <small>${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Vegas VIP: wins pay +${v.vegas_pct}%. No max bet.`}</small></div>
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
    <p class="cv-card-body" data-testid="casino-vip-invite-text">${esc(v.paid ? INVITE_TEXT_PAID(v.vegas_pct) : INVITE_TEXT(v.gift, v.vegas_pct))}</p>
    <ul class="cv-perks">${v.paid ? '' : `<li>${fmt(v.gift)} Picky Bucks on arrival</li>`}<li>+${v.vegas_pct}% on every win while you stay at or above ${fmt(v.at)}</li>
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
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-curb">
        ${v.kick.can_rob ? `<button type="button" class="cv-red-btn" data-act="rob" data-testid="casino-curb-rob">Try to rob the casino</button>
          <small>Pull it off and walk away with ${fmt(v.rob_loot)}. The odds are a house secret. Get caught and they seize every Picky Buck you have.</small>` : ''}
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

// ---------- after the hand ----------
// The server flips the status the moment the money moves (casino_vip_sync), but
// the player sees the round first: every card flipped, the result up, the chips
// swept. Then, for a throw-out, security walks over: the table stays on screen,
// locked (no more bets), at least HOLD_MIN, until Continue (or HOLD_MAX passes).
// An invite just waits for the table to come to rest plus a beat.
const HOLD_MIN = 5000, HOLD_MAX = 15000, INVITE_BEAT = 2500;
let holding = false;
let heldView = null;      // the newest diamond view that came in during the hold
export const vipHolding = () => holding;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Every finite animation on the casino floor (card flips and deals, chip sweeps,
// result banners) has finished, or capMs passed. Re-checks after each wave
// because a re-render can start new ones.
async function tableAtRest(capMs = 8000) {
  const end = Date.now() + capMs;
  while (Date.now() < end) {
    const busy = (document.getAnimations?.() || []).filter(a => {
      const t = a.effect?.target;
      return a.playState !== 'finished' && a.playState !== 'idle' && t?.closest?.('.cz-wrap')
        && Number.isFinite(a.effect.getComputedTiming().endTime);
    });
    if (!busy.length) return;
    await Promise.race([Promise.allSettled(busy.map(a => a.finished)), sleep(end - Date.now())]);
    await sleep(50);
  }
}

function securityHold() {
  return new Promise(resolve => {
    const m = document.createElement('div');
    m.className = 'cv-hold';
    m.dataset.testid = 'casino-vip-security';
    m.setAttribute('role', 'status');
    m.innerHTML = `<div><b>Security is walking over...</b><small>Take a last look at the table. You're done betting in here.</small></div>
      <button type="button" class="cv-gold-btn" data-testid="casino-vip-security-go" disabled>Continue</button>`;
    document.body.appendChild(m);
    const go = m.querySelector('button');
    let timer = 0;
    const done = () => { clearTimeout(timer); m.remove(); resolve(); };
    setTimeout(() => { go.disabled = false; }, HOLD_MIN);
    timer = setTimeout(done, HOLD_MAX);
    go.addEventListener('click', done);
  });
}

async function afterTheHand(d, casino, kick) {
  holding = true;
  heldView = d;
  const table = document.querySelector('.cz-wrap');
  if (kick && table) table.inert = true;   // no more bets while the hand plays out
  try {
    await tableAtRest();
    if (kick) await securityHold();
    else await sleep(INVITE_BEAT);
  } finally {
    if (table) table.inert = false;
    holding = false;
  }
  const latest = heldView;
  heldView = null;
  vipUpdate(latest, casino);   // the room look and bar catch up now
  const v = latest.vip;
  if (kick) showKick(v, casino, v.kick.from === 'evil');
  else if (v.status === 'invited' && !document.querySelector('.cv-modal')) showInvite(v, casino);
}

// Every diamond view (casino_enter / casino_status / casino_broke / roundOver).
// settled: the call came after a round finished (or on entry), so a throw-out
// can play without spoiling a hand that's still animating. afterRound: a game's
// round just ended on screen, so the throw-out or invite waits for it (above).
export function vipUpdate(d, casino, { settled = false, afterRound = false } = {}) {
  const v = d && d.vip;
  if (!v) return;
  injectOnce();
  if (holding) { heldView = d; return; }
  if (settled && afterRound && !active && !kickBusy) {
    const kick = v.status === 'out' && v.kick.unseen;
    const invite = v.status === 'invited' && inviteShown !== v.invite_no && !document.querySelector('.cv-modal');
    if (kick || invite) { afterTheHand(d, casino, kick); return; }
  }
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
  // the rooms' table minimum (casino_take_bet): on every bet box and in every box's caption
  const min = Number(d.min_bet || 1);
  document.querySelectorAll('.cbet-cap').forEach(x => {
    if (room === 'vegas') x.textContent = `Vegas: +${v.vegas_pct}% on wins. Table minimum ${fmt(min)}, no max`;
    if (room === 'evil') x.textContent = `Evil odds: ${v.evil_pct}% on wins. Table minimum ${fmt(min)}, no max`;
  });
  if (room) {
    document.querySelectorAll('.cbet-input').forEach(i => {
      i.min = String(min);
      if (Number(i.value) < min) i.value = String(min);
    });
  }
  // The clubs' automatic 1,000.
  if (v.last_auto && String(v.last_auto.id) !== String(lastAuto ?? store.get('cz-club-auto'))) {
    lastAuto = v.last_auto.id;
    store.set('cz-club-auto', String(v.last_auto.id));
    casino.notify(clubNotice(v.last_auto.club, v.last_auto.amount));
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
.cv-scene{position:absolute;inset:0;overflow:hidden;animation:cvIn .5s ease-out both}
.cv-art{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.cv-rig,.cv-l{position:absolute;inset:0}
.cv-l{will-change:transform;transform-origin:50% 56%;backface-visibility:hidden}
.cv-fxl{position:absolute;inset:0;z-index:2;pointer-events:none;transform-origin:50% 56%;will-change:transform}
.cv-grade{position:absolute;inset:0;pointer-events:none;z-index:2;
  background:radial-gradient(ellipse 90% 72% at 50% 46%,transparent 50%,rgba(0,0,0,.6) 100%),linear-gradient(180deg,rgba(12,8,40,.28),transparent 26%,transparent 72%,rgba(0,0,0,.4))}
.cv-cine.is-evil .cv-grade{background:radial-gradient(ellipse 90% 72% at 50% 46%,transparent 44%,rgba(50,0,0,.72) 100%),linear-gradient(180deg,rgba(60,0,0,.3),transparent 30%)}
.cv-sweep{position:absolute;inset:-25%;pointer-events:none;z-index:2;background:linear-gradient(105deg,transparent 42%,rgba(255,240,200,.16) 50%,transparent 58%);
  transform:translate3d(-70%,0,0);animation:cvSweepLight 2.6s .4s cubic-bezier(.45,.05,.55,.95) both}
@keyframes cvSweepLight{to{transform:translate3d(70%,0,0)}}
.cv-grain{position:absolute;inset:-64px;pointer-events:none;z-index:3;opacity:.9;will-change:transform;animation:cvGrain .42s steps(1) infinite}
@keyframes cvGrain{0%{transform:translate3d(0,0,0)}25%{transform:translate3d(-23px,17px,0)}50%{transform:translate3d(19px,-31px,0)}75%{transform:translate3d(-11px,-9px,0)}}
.cv-lb{position:absolute;left:0;right:0;height:6.5vh;background:#000;z-index:4;pointer-events:none;transition:transform 1s cubic-bezier(.16,1,.3,1)}
.cv-lb-t{top:0;transform:translate3d(0,-100%,0)}.cv-lb-b{bottom:0;transform:translate3d(0,100%,0)}
.cv-cine.is-on:not(.is-hold) .cv-lb{transform:none}
.cv-cine .cv-ui,.cv-cine .cv-skip{z-index:5}
.cv-w{display:inline-block;opacity:0;transform:translate3d(0,.5em,0);animation:cvWord .55s cubic-bezier(.16,1,.3,1) both;animation-delay:calc(.3s + var(--i) * 60ms)}
@keyframes cvWord{to{opacity:1;transform:none}}
.cv-mission{animation:cvMission .75s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cvMission{from{opacity:0;transform:skewX(-8deg) translate3d(-48px,0,0) scaleX(1.25)}to{opacity:1;transform:skewX(-8deg)}}
.cv-sp.is-person{}
@keyframes cvBreath{50%{transform:scale(1.006,1.016)}}
.cv-cine.is-still .cv-grain,.cv-cine.is-still .cv-lb,.cv-cine.is-still .cv-sweep{display:none}
.cv-cine.is-still .cv-w{opacity:1;transform:none}
.cv-ui{position:absolute;left:0;right:0;bottom:0;padding:1rem 1rem calc(1rem + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:.7rem;
  background:linear-gradient(transparent,rgba(0,0,0,.75) 40%)}
.cv-cap{margin:0;max-width:34rem;text-align:center;font:600 clamp(1rem,4.4vw,1.3rem)/1.3 Georgia,'Times New Roman',serif;color:#fff7d6;text-shadow:0 2px 6px #000}
.cv-mission{display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.5rem 1.1rem;border-left:4px solid #22d3ee;border-right:4px solid #22d3ee;
  background:rgba(8,12,20,.86);transform:skewX(-8deg)}
.cv-mission small{font:700 .66rem/1 'Oswald',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#22d3ee}
.cv-mission b{font:800 clamp(1.05rem,5vw,1.5rem)/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#fff;text-shadow:2px 2px 0 #000}
.cv-skip{position:absolute;top:calc(.7rem + env(safe-area-inset-top));right:.7rem;min-height:44px;padding:0 1rem;border-radius:999px;cursor:pointer;
  background:rgba(0,0,0,.55);color:#fff;border:1px solid rgba(255,255,255,.4);font:600 .8rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-bubble{position:absolute;left:50%;top:9%;z-index:3;transform:translateX(-50%);transform-origin:70% 130%;width:min(86vw,22rem);padding:.8rem 1rem;border-radius:1rem;background:#fffdf5;color:#1a0f02;
  font:600 clamp(.95rem,4vw,1.1rem)/1.35 Georgia,serif;box-shadow:0 14px 34px rgba(0,0,0,.55),0 2px 0 rgba(0,0,0,.2);animation:cvBubbleIn .8s .55s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cvBubbleIn{from{opacity:0;transform:translateX(-50%) translate3d(0,26px,0) scale(.35)}30%{opacity:1}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-bubble::after{content:'';position:absolute;bottom:-12px;right:30%;border:12px solid transparent;border-top-color:#fffdf5;border-bottom:0}
.cv-bubble.is-evil{background:#1a0202;color:#fecaca;border:2px solid #dc2626;box-shadow:0 0 24px rgba(220,38,38,.5)}
.cv-bubble.is-evil::after{border-top-color:#dc2626}
.cv-cam{transform-box:view-box;transform-origin:180px 300px}
.cam-push{animation:cvCamPush var(--ms) ease-out both}
.cam-pull{animation:cvCamPull var(--ms) ease-out both}
.cam-pan{animation:cvCamPan var(--ms) ease-in-out both}
.cam-shake{animation:cvCamShake .45s 1.1s ease-in-out 3}
.cv-walkup{animation:cvWalkUp 1.8s cubic-bezier(.3,.7,.4,1) both}
.cv-walkup .cv-pk-arm,.cv-shaker .cv-g-arm{animation:cvShake .3s 1.9s ease-in-out 6 alternate both}
.cv-lids{transform-box:fill-box;transform-origin:center;transform:scaleY(0);animation:cvBlink 3.4s .8s infinite}
.cv-shakeburst{opacity:0;animation:cvIn .2s 2s both}
.cv-shakefist .cv-pk-arm{animation:cvShake .25s ease-in-out infinite alternate}
.cv-eyeglow{filter:drop-shadow(0 0 4px #ff1f1f);animation:cvGlow 1.4s ease-in-out infinite}
.cv-star,.cv-blink,.cv-strobe{animation:cvTwinkle 1.2s ease-in-out infinite}
.cv-tw{transform-box:fill-box;transform-origin:center;animation:cvTw 2.2s ease-in-out infinite backwards}
.cv-neon{animation:cvNeon 2.4s ease-in-out infinite}
.cv-bulb{animation:cvBulb .9s steps(1) infinite}
.cv-reel{animation:cvReel .5s steps(1) infinite}
.cv-confetti rect{transform-box:fill-box;transform-origin:center;opacity:0;animation:cvConf 2s ease-out infinite}
.cv-bill{transform-box:fill-box;transform-origin:center;opacity:0;animation:cvBill 1.9s linear infinite}
.cv-cashrain .cv-bill{animation-name:cvBillRain;animation-duration:2.6s}
.cv-rain line{animation:cvRain .9s linear infinite}
.cv-bubbles{animation:cvBubble 1.6s ease-in infinite backwards}
.cv-sfx{opacity:0;animation:cvSfx 2.4s 1.4s ease-out both}
.cv-glint{animation:cvTwinkle 1.4s ease-in-out infinite}
/* tarmac */
.cv-board{animation:cvBoard 4.2s ease-in-out both}
.cv-board .cv-guest-in,.cv-walkin .cv-guest-in,.cv-stroll .cv-guest-in{transform-box:fill-box;transform-origin:50% 100%;animation:cvWalk .3s ease-in-out infinite alternate}
.cv-wand-l{transform-box:fill-box;transform-origin:100% 100%;animation:cvWandL .5s ease-in-out infinite alternate}
.cv-wand-r{transform-box:fill-box;transform-origin:0% 100%;animation:cvWandR .5s ease-in-out infinite alternate}
/* cabin */
.cv-butler{animation:cvButler 2.2s ease-out both}
/* flyover */
.cv-fly{animation:cvFly 4.4s cubic-bezier(.3,.1,.6,1) both}
.cv-searchlight{transform-box:fill-box;transform-origin:50% 100%;animation:cvSweep 2.6s ease-in-out infinite alternate}
/* strip */
.cv-signlayer{animation:cvParaSlow var(--ms) linear both}
.cv-crowd{animation:cvParaFast var(--ms) linear both}
.cv-ped{transform-box:fill-box;transform-origin:50% 100%;animation:cvWalk .36s ease-in-out infinite alternate}
.cv-swivel{transform-box:fill-box;transform-origin:50% 100%;animation:cvSwivel .45s ease-in-out infinite alternate}
.cv-notes{animation:cvNotes 1.6s ease-out infinite}
.cv-mic{animation:cvTwinkle .9s infinite}
.cv-car{animation:cvCar 5.2s cubic-bezier(.45,.05,.55,.95) both}
/* door */
.cv-doorglow{animation:cvDoorGlow 1.6s 1.1s ease-out both}
.cv-pap{opacity:0;animation:cvPap 2.6s ease-out infinite}
.cv-doorman{transform-box:fill-box;transform-origin:50% 100%;animation:cvBow 1.4s .3s ease-in-out both}
.cv-walkin{animation:cvWalkIn 4s ease-in both}
/* lobby */
.cv-stroll{animation:cvStroll 4s ease-out both}
.cv-jetw{stroke-dasharray:200;animation:cvWater 1.4s ease-in-out infinite}
.cv-coins circle{opacity:0;animation:cvCoin 1.3s ease-out infinite}
.cv-sleeper{animation:cvBreathe 2.2s ease-in-out infinite}
.cv-zzz text{opacity:0;animation:cvZ 2.4s ease-out infinite}.cv-zzz text:nth-child(2){animation-delay:.5s}.cv-zzz text:nth-child(3){animation-delay:1s}
/* table */
.cv-deal{animation:cvDeal .62s cubic-bezier(.2,.75,.3,1) both}
/* heist */
.cv-sneak{animation:cvSneak 5s ease-in-out both}
.cv-sneak .cv-guest-in{transform-box:fill-box;transform-origin:50% 100%;animation:cvTiptoe .4s ease-in-out infinite alternate}
.cv-munch{animation:cvMunch 1.6s ease-in-out infinite}
.cv-crumbs circle{opacity:0;animation:cvCrumb 1.6s ease-in infinite}
.cv-huh{opacity:0;animation:cvHuh 5s both}
.cv-laser{animation:cvLaser .9s ease-in-out infinite alternate}
.cv-lasers{animation:cvOut .25s 1.9s both}
.cv-stetho{animation:cvOut .4s 2.2s both}
.cv-click{opacity:0;animation:cvSfx 1.4s 2s both}
.cv-vault-door{transform-box:fill-box;transform-origin:center;animation:cvVaultDoor 5.2s ease-in-out both}
.cv-gold-pile{opacity:0;animation:cvIn .6s 3.4s both}
.cv-peek{animation:cvPeek .8s ease-in-out infinite alternate}
.cv-dive{animation:cvDive 5.8s ease-in-out both}
.cv-dart{opacity:0;animation:cvDart 1s linear infinite}
.cv-pew{opacity:0;animation:cvPew 1s .3s steps(1) 3}
.cv-flash{opacity:0;animation:cvFlash .5s steps(1) 4}.cv-flash.b{animation-delay:.25s}
.cv-heli{animation:cvHeli 5.6s cubic-bezier(.5,0,.6,1) both}
.cv-heli-shadow{animation:cvOut 1s 1.4s both}
.cv-rotor{transform-box:fill-box;transform-origin:center;animation:cvRotor .12s linear infinite}
.cv-siren.r{animation:cvSirenR .6s steps(1) infinite}.cv-siren.b{animation:cvSirenB .6s steps(1) infinite}
.cv-cuffs{opacity:0;animation:cvIn .3s 1.2s both}
.cv-caught{animation:cvShiver .2s ease-in-out infinite alternate}
.cv-wave{transform-box:fill-box;transform-origin:0% 100%;animation:cvWave .5s ease-in-out infinite alternate}
.cv-s-busted .cv-sfx,.cv-s-jail .cv-sfx{animation-delay:1.6s;animation-fill-mode:both;animation-duration:30s}
/* evil */
.cv-bat{animation:cvBatFly 4s ease-in-out infinite}
.cv-batwing{transform-box:fill-box;transform-origin:center;animation:cvFlap .16s ease-in-out infinite alternate}
.cv-swing{transform-box:fill-box;transform-origin:50% 0%;animation:cvSwing 2.2s ease-in-out infinite alternate}
.cv-flame{transform-box:fill-box;transform-origin:bottom;animation:cvFlame .5s ease-in-out infinite alternate}
.cv-lava{animation:cvGlow 1.2s ease-in-out infinite}
/* kick-out */
.cv-carry{animation:cvCarry 3.8s linear both}
.cv-dangle{animation:cvDangle .35s ease-in-out infinite alternate}
.cv-thrown{animation:cvToss 1.6s cubic-bezier(.3,.6,.5,1) both}
.cv-thrown .cv-guest-in{transform-box:fill-box;transform-origin:center;animation:cvTumble 1.6s ease-out both}
.cv-hatfly{animation:cvHatFly 2s cubic-bezier(.3,.6,.5,1) both}
.cv-hatfly path,.cv-hatfly rect{transform-box:fill-box;transform-origin:center;animation:cvSpin .3s linear 6}
.cv-oof{animation:cvSfx 2s 1.5s ease-out both}
.cv-pigeon2{animation:cvPigeonFly 3.8s ease-in both}
.cv-pigeon{animation:cvPeck 1s ease-in-out infinite}
.cv-tip{opacity:0;animation:cvTip 3.4s 1.2s ease-in infinite}
.cv-raincloud{animation:cvBob 1.6s ease-in-out infinite alternate}
.cv-drip{animation:cvDrip .6s linear infinite}
.cv-cine.is-still *,.cv-cine.is-still *::before,.cv-cine.is-still *::after{animation:none !important}
.cv-cine.is-still .cv-bubble,.cv-cine.is-still .cv-cuffs,.cv-cine.is-still .cv-gold-pile,.cv-cine.is-still .cv-huh,.cv-cine.is-still .cv-sfx,.cv-cine.is-still .cv-click,.cv-cine.is-still .cv-shakeburst{opacity:1}
.cv-cine.is-still .cv-doorglow{opacity:.6}
.cv-cine.is-lite .cv-twinkles>:nth-child(2n),.cv-cine.is-lite .cv-confetti>:nth-child(2n),.cv-cine.is-lite .cv-cashrain>:nth-child(2n),.cv-cine.is-lite .cv-rain>:nth-child(2n),.cv-cine.is-lite .cv-cashstream>:nth-child(2n){display:none}
.cv-cine.is-lite .cv-neon,.cv-cine.is-lite .cv-eyeglow,.cv-cine.is-lite [class^="cv-wand"] rect{filter:none!important}
.cv-cine.is-still .cv-confetti,.cv-cine.is-still .cv-pap,.cv-cine.is-still .cv-flash,.cv-cine.is-still .cv-lasers,.cv-cine.is-still .cv-cashrain,.cv-cine.is-still .cv-hatfly{display:none}
.cv-cine.is-still .cv-heli{transform:translate(260px,250px) rotate(6deg)}
.cv-cine.is-still .cv-fly{transform:translate(150px,200px) rotate(-6deg)}
.cv-cine.is-still .cv-thrown .cv-guest-in{transform:rotate(-90deg);transform-box:fill-box;transform-origin:center}
.cv-picker,.cv-choices{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;max-width:30rem}
.cv-choices{flex-direction:column;align-items:center;text-align:center}
.cv-choices small{color:#e5e7eb;font-size:.8rem;max-width:22rem}
.cv-seized{margin:0;font:700 1rem 'Oswald',sans-serif;letter-spacing:.06em;color:#fca5a5}
.cv-gold-btn,.cv-red-btn,.cv-plain-btn{min-height:46px;padding:0 1.1rem;border-radius:.6rem;cursor:pointer;font:700 .85rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-gold-btn{color:#1a0f02;border:1px solid #fff2b8;background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);box-shadow:0 2px 0 #5c3d0a,0 0 16px rgba(240,199,94,.35)}
.cv-red-btn{color:#fff;border:1px solid #fca5a5;background:linear-gradient(180deg,#ef4444,#991b1b);box-shadow:0 2px 0 #450a0a}
.cv-plain-btn{color:#f5f0e0;background:rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.35)}
.cv-gold-btn:disabled,.cv-red-btn:disabled{opacity:.6;cursor:wait}
/* security walking over (after the hand, before the throw-out): the table stays visible above it */
.cv-hold{position:fixed;left:50%;bottom:max(1rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:385;width:min(calc(100% - 1.5rem),27rem);
  display:flex;align-items:center;gap:.8rem;padding:.8rem .9rem;border-radius:.8rem;color:#f5f0e0;background:rgba(12,9,4,.94);border:1px solid #b8892b;
  box-shadow:0 12px 40px rgba(0,0,0,.6);animation:cvPop .4s both}
.cv-hold div{flex:1;display:grid;gap:.2rem;text-align:left}
.cv-hold b{font:700 1rem Georgia,serif;color:#F0C75E}
.cv-hold small{font-size:.8rem;opacity:.85}
.cv-hold .cv-gold-btn:disabled{cursor:default;opacity:.45}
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
body.cz-vegas .cz-hero{border:1px solid #b8892b;background:linear-gradient(160deg,#2a1f3d,#0b0812 60%,#3a2a12)}
body.cz-evil .cz-hero{border:1px solid #991b1b;background:linear-gradient(160deg,#3b0a0a,#0a0000 60%,#2b0505)}
body.cz-evil .cz-title{color:#fca5a5}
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
@keyframes cvTw{0%,100%{opacity:0;transform:scale(.3)}50%{opacity:1;transform:scale(1)}}
@keyframes cvNeon{0%,100%{opacity:1}48%{opacity:1}50%{opacity:.45}52%{opacity:1}}
@keyframes cvBulb{0%{opacity:1}50%{opacity:.25}}
@keyframes cvReel{0%{opacity:1}50%{opacity:.5}}
@keyframes cvCamPush{from{transform:scale(1)}to{transform:scale(1.07)}}
@keyframes cvCamPull{from{transform:scale(1.1)}to{transform:scale(1)}}
@keyframes cvCamPan{from{transform:translateX(16px) scale(1.05)}to{transform:translateX(-16px) scale(1.05)}}
@keyframes cvCamShake{0%,100%{transform:none}25%{transform:translate(-4px,2px)}50%{transform:translate(4px,-2px)}75%{transform:translate(-2px,-3px)}}
@keyframes cvConf{0%{opacity:0;transform:translate(0,0) rotate(0)}8%{opacity:1}100%{opacity:0;transform:translate(var(--dx),-150px) rotate(420deg)}}
@keyframes cvBill{0%{opacity:0;transform:translate(0,0) rotate(0)}10%{opacity:1}100%{opacity:0;transform:translate(var(--dx),240px) rotate(540deg)}}
@keyframes cvBillRain{0%{opacity:0;transform:translate(0,0) rotate(0)}8%{opacity:1}100%{opacity:.8;transform:translate(var(--dx),720px) rotate(720deg)}}
@keyframes cvRain{from{transform:translateY(0)}to{transform:translateY(820px)}}
@keyframes cvBubble{from{transform:translateY(0);opacity:1}to{transform:translateY(-22px);opacity:0}}
@keyframes cvSfx{0%{opacity:0;transform:translateY(8px)}12%,82%{opacity:1;transform:none}100%{opacity:0}}
@keyframes cvBoard{0%{transform:translate(-50px,354px) scale(.62)}58%{transform:translate(226px,354px) scale(.62)}88%{transform:translate(248px,314px) scale(.6);opacity:1}100%{transform:translate(252px,312px) scale(.56);opacity:0}}
@keyframes cvWalk{from{transform:translateY(0) rotate(-2deg)}to{transform:translateY(-3px) rotate(2deg)}}
@keyframes cvWandL{from{transform:rotate(-25deg)}to{transform:rotate(20deg)}}
@keyframes cvWandR{from{transform:rotate(25deg)}to{transform:rotate(-20deg)}}
@keyframes cvButler{0%{transform:translate(450px,470px)}8%{transform:translate(458px,470px)}48%{transform:translate(268px,470px) rotate(-1.5deg)}60%{transform:translate(281px,470px) rotate(.6deg)}70%,100%{transform:translate(278px,470px)}}
@keyframes cvFly{0%{transform:translate(-160px,250px) rotate(-3deg)}35%{transform:translate(70px,196px) rotate(-8deg)}60%{transform:translate(230px,170px) rotate(-5deg)}100%{transform:translate(470px,118px) rotate(-10deg) scale(.86)}}
@keyframes cvSweep{from{transform:rotate(-22deg)}to{transform:rotate(22deg)}}
@keyframes cvParaSlow{from{transform:translateX(18px)}to{transform:translateX(-18px)}}
@keyframes cvParaFast{from{transform:translateX(40px)}to{transform:translateX(-40px)}}
@keyframes cvSwivel{from{transform:rotate(-7deg)}to{transform:rotate(7deg)}}
@keyframes cvNotes{from{transform:translate(0,0);opacity:1}to{transform:translate(8px,-18px);opacity:0}}
@keyframes cvCar{0%{transform:translate(-280px,462px)}50%{transform:translate(180px,461px)}52%{transform:translate(200px,462.5px)}100%{transform:translate(640px,462px)}}
@keyframes cvDoorGlow{from{opacity:0}to{opacity:.85}}
@keyframes cvPap{0%{opacity:0}4%{opacity:1}18%,100%{opacity:0}}
@keyframes cvBow{0%,100%{transform:translate(292px,452px)}45%,60%{transform:translate(292px,452px) rotate(-9deg)}}
@keyframes cvWalkIn{from{transform:translate(150px,400px) scale(1.4)}to{transform:translate(180px,322px) scale(.6);opacity:.15}}
@keyframes cvStroll{from{transform:translate(180px,440px) scale(1.4)}to{transform:translate(180px,346px) scale(1.08)}}
@keyframes cvWater{0%{stroke-dashoffset:200}60%{stroke-dashoffset:0}100%{stroke-dashoffset:-200}}
@keyframes cvCoin{0%{opacity:0;transform:translate(0,0)}10%{opacity:1}45%{transform:translate(calc(var(--dx) * .6),-46px)}100%{opacity:0;transform:translate(var(--dx),40px)}}
@keyframes cvBreathe{0%,100%{transform:translateY(0)}50%{transform:translateY(1.5px)}}
@keyframes cvZ{0%{opacity:0;transform:translate(0,0)}20%{opacity:1}100%{opacity:0;transform:translate(8px,-14px)}}
@keyframes cvDeal{0%{transform:translate(70px,-280px) rotate(-210deg) scale(.55);opacity:0}12%{opacity:1}68%{transform:translate(0,3px) rotate(5deg) scale(1.06)}84%{transform:translate(0,-1px) rotate(-2deg) scale(.98)}100%{transform:none;opacity:1}}
@keyframes cvSneak{0%{transform:translate(-70px,340px)}34%{transform:translate(118px,340px)}40%{transform:translate(124px,336px)}56%{transform:translate(128px,340px)}100%{transform:translate(430px,340px)}}
@keyframes cvTiptoe{from{transform:translateY(0) rotate(-3deg)}to{transform:translateY(-5px) rotate(3deg)}}
@keyframes cvMunch{0%,30%,100%{transform:translate(0,0)}50%,60%{transform:translate(26px,-24px)}}
@keyframes cvCrumb{0%,55%{opacity:0;transform:translate(0,0)}60%{opacity:1}100%{opacity:0;transform:translate(4px,60px)}}
@keyframes cvHuh{0%,52%{opacity:0;transform:translateY(6px)}58%,100%{opacity:1;transform:none}}
@keyframes cvLaser{from{opacity:.35}to{opacity:1}}
@keyframes cvOut{to{opacity:0}}
@keyframes cvVaultDoor{0%{transform:rotate(0)}40%{transform:rotate(250deg)}52%{transform:rotate(220deg)}62%{transform:rotate(220deg)}100%{transform:translateX(-150px) scaleX(.12) rotate(220deg);opacity:.85}}
@keyframes cvPeek{from{transform:translate(70px,318px) scale(1.3)}to{transform:translate(70px,346px) scale(1.3)}}
@keyframes cvDive{0%,36%{transform:translate(232px,300px)}44%{transform:translate(250px,262px) rotate(-18deg)}56%,76%{transform:translate(262px,420px) rotate(-70deg)}88%,100%{transform:translate(232px,300px)}}
@keyframes cvDart{from{opacity:1;transform:translateX(0)}to{opacity:1;transform:translateX(-120px)}}
@keyframes cvPew{0%{opacity:1}50%{opacity:0}}
@keyframes cvFlash{0%{opacity:1}50%{opacity:0}}
@keyframes cvHeli{0%{transform:translate(190px,456px)}10%{transform:translate(190px,460px) scale(1.02,.97)}30%{transform:translate(188px,418px) rotate(-4deg)}42%{transform:translate(196px,404px) rotate(-6deg)}100%{transform:translate(330px,150px) rotate(10deg) scale(.62)}}
@keyframes cvRotor{0%{transform:scaleX(1)}50%{transform:scaleX(.25)}100%{transform:scaleX(1)}}
@keyframes cvSirenR{0%{opacity:.25}50%{opacity:0}}
@keyframes cvSirenB{0%{opacity:0}50%{opacity:.25}}
@keyframes cvShiver{from{transform:translate(180px,340px) scale(1.45)}to{transform:translate(184px,340px) scale(1.45)}}
@keyframes cvWave{from{transform:rotate(-12deg)}to{transform:rotate(12deg)}}
@keyframes cvBatFly{0%,100%{transform:translate(0,0)}50%{transform:translate(-70px,24px)}}
@keyframes cvFlap{from{transform:scaleY(1)}to{transform:scaleY(.3)}}
@keyframes cvSwing{from{transform:rotate(-6deg)}to{transform:rotate(6deg)}}
@keyframes cvFlame{from{transform:scaleY(.85)}to{transform:scaleY(1.15)}}
@keyframes cvCarry{from{transform:translateX(-50px)}to{transform:translateX(230px)}}
@keyframes cvDangle{from{transform:translate(180px,314px) scale(1.15) rotate(-5deg)}to{transform:translate(180px,322px) scale(1.15) rotate(5deg)}}
@keyframes cvToss{0%{transform:translate(430px,240px)}45%{transform:translate(290px,100px);animation-timing-function:cubic-bezier(.5,0,1,.6)}84%{transform:translate(160px,396px) scale(1.08,.86)}90%{transform:translate(153px,380px) scale(.96,1.05)}95%{transform:translate(150px,398px) scale(1.03,.97)}100%{transform:translate(148px,396px)}}
@keyframes cvTumble{from{transform:rotate(0)}84%{transform:rotate(-430deg)}to{transform:rotate(-450deg)}}
@keyframes cvHatFly{0%{transform:translate(430px,226px)}50%{transform:translate(230px,40px)}100%{transform:translate(36px,452px)}}
@keyframes cvSpin{to{transform:rotate(360deg)}}
@keyframes cvPigeonFly{0%,48%{transform:translate(70px,452px)}100%{transform:translate(-60px,260px)}}
@keyframes cvPeck{0%,70%,100%{transform:translate(262px,452px)}80%{transform:translate(262px,452px) rotate(18deg)}}
@keyframes cvTip{0%{opacity:0;transform:translateY(0)}10%{opacity:1}40%{opacity:1;transform:translateY(56px)}45%,100%{opacity:0;transform:translateY(56px)}}
@keyframes cvBob{from{transform:translate(150px,334px)}to{transform:translate(150px,328px)}}
@keyframes cvDrip{from{transform:translateY(0);opacity:1}to{transform:translateY(24px);opacity:0}}
@keyframes cvWalkUp{from{transform:translate(calc(var(--x) + 220px),var(--y)) scale(var(--s))}to{transform:translate(var(--x),var(--y)) scale(var(--s))}}
@keyframes cvShake{from{transform:translateY(-3px)}to{transform:translateY(3px)}}
@keyframes cvBlink{0%,90%,100%{transform:scaleY(0)}94%{transform:scaleY(1)}}
@keyframes cvFlameBg{from{opacity:.7}to{opacity:1}}
@keyframes cvGlow{0%,100%{opacity:.7}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){
  .cv-deco-flames,.cv-neon,.cv-star,.cv-lava,.cv-flame{animation:none}
  .cv-card,.cv-hold{animation:none}
}
`;

function injectOnce() {
  if (document.getElementById('casino-vegas-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-vegas-css';
  s.textContent = CSS;
  document.head.appendChild(s);
  document.documentElement.style.setProperty('--cz-spring', EASE.spring);
}

// Every scene list, for the frame-capture harness (tools/casino/cine/shots.mjs).
export const CINE_SCENES = { VEGAS_SCENES, HEIST_SCENES, GETAWAY, BUSTED, JAIL, EVIL_SCENES, KICK_SCENES, CURB };
