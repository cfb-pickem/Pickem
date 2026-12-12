// js/casino/cineArt.js: the illustrated art for the casino cinematics (2026-12-12).
//
// Two layers, so the motion still works:
//   * plates: one painted background per scene (img/cine/<name>.webp, square,
//     drawn at x -235..595, y -155..675 of the 360x520 stage so it fills a phone
//     top to bottom and a desktop side to side),
//   * sprites: cut-out people and props (transparent WebP) the scenes move around,
// plus hand-built SVG for the gags, the particles and Picky himself (the house
// art from shell.js, never redrawn). Art: FLUX.1-schnell (Apache-2.0), see
// img/cine/CREDITS.md. Every image loads only when its cinematic plays.
// No real casino, brand or person. No em dashes in copy.

const BASE = new URL('../../img/cine/', import.meta.url).href;
export const artUrl = n => `${BASE}${n}.webp`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// width / height of each sprite file
const AR = {
  jet: 820 / 268, butler: 348 / 520, car: 600 / 153, doorman: 194 / 520, guard: 321 / 460, heli: 600 / 408,
  'vault-door': 1, 'gold-vault-door': 1, gold: 380 / 270, diamond: 320 / 258, guest: 221 / 460, waiter: 157 / 460,
};

// The painted background. extra: e.g. a filter for the Evil versions.
export const plate = (n, { cls = '', style = '' } = {}) =>
  `<image class="cv-plate ${cls}" href="${artUrl(n)}" x="-235" y="-155" width="830" height="830" preserveAspectRatio="xMidYMid slice"${style ? ` style="${style}"` : ''}/>`;

// A sprite whose bottom-center sits at (x, y), h stage units tall.
export function sprite(n, x, y, h, { cls = '', style = '' } = {}) {
  const w = h * AR[n];
  return `<image class="cv-sp ${cls}" href="${artUrl(n)}" x="${(x - w / 2).toFixed(1)}" y="${(y - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h}"${style ? ` style="${style}"` : ''}/>`;
}

// Warm the cache for a scene's images before it shows.
export function preload(svg) {
  for (const m of String(svg).matchAll(/href="([^"]+\.webp)"/g)) { const i = new Image(); i.decoding = 'async'; i.src = m[1]; }
}

// A deterministic scatter (no streaks): n points inside a box.
export function scatter(n, x0, y0, w, h, seed = 1) {
  let s = seed * 9301 + 49297;
  const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  return Array.from({ length: n }, () => [x0 + r() * w, y0 + r() * h, r()]);
}

// ---------- particles ----------

export const twinkles = (n, x0, y0, w, h, { seed = 3, color = '#fff' } = {}) => `<g class="cv-twinkles">${scatter(n, x0, y0, w, h, seed).map(([x, y, k]) =>
  `<path class="cv-tw" style="animation-delay:${(k * 2.2).toFixed(2)}s" d="M${x.toFixed(1)} ${(y - 4).toFixed(1)} l1.2 2.8 2.8 1.2 -2.8 1.2 -1.2 2.8 -1.2 -2.8 -2.8 -1.2 2.8 -1.2z" fill="${color}"/>`).join('')}</g>`;

export const sparkles = (n, x0, y0, w, h, seed = 5) => twinkles(n, x0, y0, w, h, { seed, color: '#fff7d6' });

export const confetti = (n, x0, y0, w, seed = 7) => `<g class="cv-confetti">${scatter(n, x0, y0, w, 1, seed).map(([x, y, k], i) =>
  `<rect style="animation-delay:${(k * 1.4).toFixed(2)}s;--dx:${((k - .5) * 90).toFixed(0)}px" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${i % 3 ? 5 : 8}" height="${i % 3 ? 9 : 5}" rx="1" fill="${['#f472b6', '#22d3ee', '#F0C75E', '#ef4444', '#fff', '#a78bfa'][i % 6]}"/>`).join('')}</g>`;

const bill = (x, y, d, k) => `<g transform="translate(${x} ${y})"><g class="cv-bill" style="animation-delay:${d}s;--dx:${k}px"><rect x="-9" y="-5" width="18" height="10" rx="1.5" fill="#4ade80" stroke="#166534" stroke-width="1"/><circle r="2.6" fill="none" stroke="#166534"/></g></g>`;
// Bills pouring out of a point (moves with whatever group it's in).
export const cashStream = (n, x, y, seed = 11) => `<g class="cv-cashstream">${scatter(n, 0, 0, 1, 1, seed).map(([, , k], i) => bill(x, y, (i * 0.13).toFixed(2), ((k - .5) * 140).toFixed(0))).join('')}</g>`;
// Bills raining over the whole stage.
export const cashRain = (n, seed = 13) => `<g class="cv-cashrain">${scatter(n, -200, -160, 760, 1, seed).map(([x, , k], i) => bill(x.toFixed(0), -160, (k * 2.4).toFixed(2), ((k - .5) * 60).toFixed(0))).join('')}</g>`;

export const rain = (n, seed = 17) => `<g class="cv-rain">${scatter(n, -220, -160, 800, 1, seed).map(([x, , k]) =>
  `<line style="animation-delay:${(-k).toFixed(2)}s" x1="${x.toFixed(0)}" y1="-160" x2="${(x - 6).toFixed(0)}" y2="-140" stroke="#bfdbfe" stroke-width="1.3" opacity=".55"/>`).join('')}</g>`;

// ---------- props and gags ----------

// Champagne flute with rising bubbles.
export const flute = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-6 -40 L6 -40 L4 -14 Q0 -8 -4 -14 Z" fill="#fde68a" opacity=".85" stroke="#fff" stroke-width="1"/>
  <path d="M0 -10 L0 0 M-6 0 L6 0" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
  ${[0, 1, 2, 3, 4].map(i => `<circle class="cv-bubbles" style="animation-delay:${(i * .32).toFixed(2)}s" cx="${-2 + (i % 3) * 2}" cy="-16" r="1.1" fill="#fff"/>`).join('')}</g>`;

// A monocle on a chain (put it on the butler's eye).
export const monocle = (x, y) => `<g class="cv-monocle" transform="translate(${x} ${y})"><circle r="4.6" fill="rgba(220,240,255,.35)" stroke="#F0C75E" stroke-width="1.6"/>
  <path d="M3 4 Q6 16 2 26" fill="none" stroke="#F0C75E" stroke-width=".8"/><circle class="cv-glint" cx="-1.5" cy="-1.5" r="1.2" fill="#fff"/></g>`;

// A neon sign with a Picky pun. w auto from the text.
export function neon(x, y, text, color, { s = 1, cls = '' } = {}) {
  const w = text.length * 8.6 + 16;
  return `<g class="cv-neonsign ${cls}" transform="translate(${x} ${y}) scale(${s})"><rect x="${-w / 2}" y="-14" width="${w}" height="26" rx="6" fill="rgba(8,6,20,.82)" stroke="${color}" stroke-width="2.2"/>
    <text class="cv-neon" x="0" y="4.5" text-anchor="middle" font-family="'Oswald','Arial Narrow',sans-serif" font-weight="700" font-size="14" letter-spacing="1" fill="${color}" style="filter:drop-shadow(0 0 3px ${color})">${esc(text)}</text></g>`;
}

// A tiny street person (silhouette crowd). k: 0..1 variety.
export function pedestrian(x, y, k, { s = 1 } = {}) {
  const coat = ['#312e81', '#7c2d12', '#134e4a', '#4a044e', '#1e293b'][Math.floor(k * 5) % 5];
  const skin = ['#e8b98a', '#c68b59', '#8d5524', '#f1c27d'][Math.floor(k * 4) % 4];
  return `<g transform="translate(${x} ${y}) scale(${s})"><g class="cv-ped" style="animation-delay:${(k * -1.2).toFixed(2)}s"><path d="M-3 0 L-4 -12 M3 0 L4 -12" stroke="#0b0b0f" stroke-width="3" stroke-linecap="round"/>
    <rect x="-6" y="-28" width="12" height="18" rx="4" fill="${coat}"/><circle cy="-33" r="5" fill="${skin}"/>${k > .6 ? `<path d="M-6 -36 Q0 -44 6 -36 Z" fill="#111"/>` : ''}${k < .25 ? '<rect x="6" y="-22" width="3" height="6" fill="#fff" class="cv-phone"/>' : ''}</g></g>`;
}

// A generic Elvis-style lounge impersonator: pompadour, shades, white jumpsuit, hip shake.
export const impersonator = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><g class="cv-swivel">
  <path d="M-4 0 L-6 -16 M4 0 L7 -16" stroke="#f8fafc" stroke-width="5" stroke-linecap="round"/><path d="M-8 2 L-3 -2 M3 -2 L9 2" stroke="#111" stroke-width="3"/>
  <rect x="-9" y="-40" width="18" height="26" rx="5" fill="#f8fafc" stroke="#F0C75E" stroke-width="1.4"/><path d="M-9 -38 L-14 -44 M9 -38 L14 -44" stroke="#f8fafc" stroke-width="3"/>
  <path d="M-3 -40 L0 -30 L3 -40" fill="none" stroke="#F0C75E" stroke-width="1.2"/><rect x="-7" y="-20" width="14" height="3" fill="#F0C75E"/>
  <circle cy="-46" r="6" fill="#e8b98a"/><path d="M-7 -48 Q-6 -60 4 -58 Q10 -56 8 -50 Q2 -54 -7 -48 Z" fill="#0b0b0f"/><rect x="-5" y="-48" width="10" height="3" rx="1" fill="#111"/>
  <path d="M-6 -42 L-6 -38 M6 -42 L6 -38" stroke="#0b0b0f" stroke-width="1.6"/>
  <g class="cv-mic"><path d="M9 -34 L16 -44" stroke="#e8b98a" stroke-width="3" stroke-linecap="round"/><circle cx="17" cy="-46" r="2.4" fill="#374151"/></g></g>
  <g class="cv-notes"><text x="16" y="-56" font-size="10" fill="#F0C75E">♪</text><text x="24" y="-62" font-size="8" fill="#f472b6">♫</text></g></g>`;

// A slot machine (original), lights blinking. sleeper: a guy asleep on it, Zzz.
export function slot(x, y, { s = 1, k = 0, sleeper = false } = {}) {
  const c = ['#7c3aed', '#be185d', '#0e7490', '#b45309'][Math.round(k * 3) % 4];
  return `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-18" y="-74" width="36" height="74" rx="5" fill="${c}" stroke="#F0C75E" stroke-width="1.6"/>
    <rect x="-13" y="-62" width="26" height="18" rx="2" fill="#0b0d1f"/>${['7', '♣', '7'].map((t, i) => `<text class="cv-reel" style="animation-delay:${(k + i * .15).toFixed(2)}s" x="${-8 + i * 8}" y="-48" text-anchor="middle" font-size="9" font-weight="700" fill="#facc15">${t}</text>`).join('')}
    ${[-12, -6, 0, 6, 12].map((dx, i) => `<circle class="cv-bulb" style="animation-delay:${(i * .16 + k).toFixed(2)}s" cx="${dx}" cy="-70" r="1.8" fill="#fde047"/>`).join('')}
    <rect x="-14" y="-38" width="28" height="6" rx="2" fill="#111827"/><path d="M18 -50 L24 -58" stroke="#d1d5db" stroke-width="2"/><circle cx="25" cy="-60" r="3" fill="#ef4444"/>
    ${sleeper ? `<g class="cv-sleeper"><path d="M-6 0 L-8 -18 M4 0 L4 -18" stroke="#1f2937" stroke-width="5" stroke-linecap="round"/><rect x="-13" y="-36" width="20" height="20" rx="6" fill="#475569" transform="rotate(-18 -3 -26)"/>
      <circle cx="-2" cy="-40" r="7" fill="#e8b98a"/><path d="M-6 -41 Q-4 -39 -2 -41 M1 -41 Q3 -39 5 -41" stroke="#3b2412" stroke-width="1" fill="none"/><path d="M-9 -45 Q-2 -52 5 -45" fill="#9ca3af"/>
      <g class="cv-zzz"><text x="6" y="-50" font-size="8" font-weight="700" fill="#e0f2fe">z</text><text x="12" y="-58" font-size="10" font-weight="700" fill="#e0f2fe">z</text><text x="19" y="-68" font-size="12" font-weight="700" fill="#e0f2fe">Z</text></g></g>` : ''}</g>`;
}

// A donut (for the guard), with sprinkles and a bite.
export const donut = (x, y) => `<g class="cv-donut" transform="translate(${x} ${y})"><circle r="7" fill="#d97706"/><path d="M-6 -3 A7 7 0 0 1 6 -3 L4 -1 A4 4 0 0 0 -4 -1 Z" fill="#f472b6"/>
  <circle r="2.4" fill="#1f2937"/><circle cx="6" cy="2" r="2.6" fill="#1f2937"/>${[[-4, -4, '#fff'], [0, -5.5, '#22d3ee'], [3, -4, '#facc15']].map(([a, b, c]) => `<rect x="${a}" y="${b}" width="1.6" height=".9" fill="${c}"/>`).join('')}</g>`;

export const moneyBag = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-14 0 Q-18 -22 -6 -28 L-8 -34 L8 -34 L6 -28 Q18 -22 14 0 Z" fill="#a16207" stroke="#713f12" stroke-width="1.4"/>
  <path d="M-8 -30 Q0 -26 8 -30" stroke="#713f12" stroke-width="2" fill="none"/><text x="0" y="-8" text-anchor="middle" font-size="14" font-weight="800" fill="#fde68a" font-family="Georgia,serif">$</text></g>`;

// Sweeping red security lasers between y0 and y1.
export const lasers = (x0, x1, y0, y1, n = 5) => `<g class="cv-lasers">${Array.from({ length: n }, (_, i) =>
  `<line class="cv-laser" style="animation-delay:${(i * .35).toFixed(2)}s" x1="${x0}" y1="${y0 + (y1 - y0) * i / (n - 1)}" x2="${x1}" y2="${y1 - (y1 - y0) * i / (n - 1)}" stroke="#ff2a2a" stroke-width="1.6"/>`).join('')}</g>`;

export const bat = (x, y, k = 0, sc = 2) => `<g transform="translate(${x} ${y}) scale(${sc})"><g class="cv-bat" style="animation-delay:${(-k * 2).toFixed(2)}s"><g class="cv-batwing">
  <path d="M0 0 Q-6 -6 -14 -4 Q-10 0 -12 4 Q-6 2 0 4 Q6 2 12 4 Q10 0 14 -4 Q6 -6 0 0 Z" fill="#0b0b0f"/></g><circle cx="-1.4" cy="0" r=".9" fill="#ef4444"/><circle cx="1.4" cy="0" r=".9" fill="#ef4444"/></g></g>`;

// A swinging skull chandelier.
export const skullChandelier = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><g class="cv-swing"><line x1="0" y1="-80" x2="0" y2="-10" stroke="#3f0d0d" stroke-width="2"/>
  <path d="M-34 0 Q0 22 34 0" fill="none" stroke="#7f1d1d" stroke-width="3"/>${[-30, -15, 0, 15, 30].map((dx, i) => `<g transform="translate(${dx} ${i % 2 ? 10 : 6})">
  <path d="M-5 0 Q-5 -8 0 -8 Q5 -8 5 0 L3 3 L-3 3 Z" fill="#e7e5e4"/><circle cx="-2" cy="-3" r="1.3" fill="#111"/><circle cx="2" cy="-3" r="1.3" fill="#111"/>
  <path class="cv-flame" d="M0 -9 Q-3 -14 0 -20 Q3 -14 0 -9" fill="#f97316"/></g>`).join('')}</g></g>`;

// A cellmate in orange, picking his teeth, waving.
export const cellmate = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-12 0 L-14 -26 M10 0 L12 -26" stroke="#c2410c" stroke-width="10" stroke-linecap="round"/>
  <rect x="-22" y="-64" width="42" height="42" rx="12" fill="#f97316"/><text x="-1" y="-40" text-anchor="middle" font-size="7" font-weight="700" fill="#7c2d12" font-family="sans-serif">0042</text>
  <path d="M-20 -56 Q-34 -40 -26 -30" stroke="#f97316" stroke-width="9" fill="none" stroke-linecap="round"/><g class="cv-wave"><path d="M18 -56 Q32 -66 30 -82" stroke="#f97316" stroke-width="9" fill="none" stroke-linecap="round"/><circle cx="30" cy="-86" r="5" fill="#c68b59"/></g>
  <circle cx="0" cy="-76" r="14" fill="#c68b59"/><path d="M-14 -80 Q0 -96 14 -80" fill="#3b2412"/><circle cx="-5" cy="-77" r="1.6" fill="#111"/><circle cx="5" cy="-77" r="1.6" fill="#111"/>
  <path d="M-6 -69 Q0 -66 6 -69" stroke="#3b2412" stroke-width="1.4" fill="none"/><path d="M-16 -62 Q-10 -58 -6 -62" stroke="#1e3a8a" stroke-width="1"/><text x="-14" y="-50" font-size="6" fill="#1e3a8a">♥</text></g>`;

export const tally = (x, y, groups = 7) => `<g transform="translate(${x} ${y})" stroke="#e5e7eb" stroke-width="1.4" opacity=".75" stroke-linecap="round">${Array.from({ length: groups }, (_, g) => {
  const gx = (g % 4) * 22, gy = Math.floor(g / 4) * 20;
  return `${[0, 1, 2, 3].map(i => `<line x1="${gx + i * 4}" y1="${gy}" x2="${gx + i * 4}" y2="${gy + 14}"/>`).join('')}<line x1="${gx - 2}" y1="${gy + 11}" x2="${gx + 15}" y2="${gy + 3}"/>`;
}).join('')}</g>`;

// A dealer covered in diamonds ($10M Club).
export const diamondDealer = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-18" y="-58" width="36" height="58" rx="10" fill="#0b0b0f"/>
  <path d="M-6 -58 L0 -40 L6 -58 Z" fill="#f8fafc"/><path d="M-5 -54 L0 -50 L5 -54 L0 -58 Z" fill="#a5f3fc"/>
  ${scatter(16, -16, -56, 32, 50, 23).map(([a, b]) => `<path class="cv-tw" style="animation-delay:${((a + b) % 2).toFixed(2)}s" d="M${a.toFixed(1)} ${(b - 2).toFixed(1)} l2 2 -2 2 -2 -2z" fill="#e0f2fe"/>`).join('')}
  <circle cy="-70" r="12" fill="#e8b98a"/><path d="M-12 -74 Q0 -88 12 -74 Q6 -80 0 -80 Q-6 -80 -12 -74" fill="#d1d5db"/>
  <path d="M-12 -79 L-8 -86 L-4 -80 L0 -88 L4 -80 L8 -86 L12 -79 Z" fill="#cffafe" stroke="#67e8f9" stroke-width=".8"/>
  <circle cx="-4" cy="-70" r="1.4" fill="#111"/><circle cx="4" cy="-70" r="1.4" fill="#111"/><path d="M-4 -63 Q0 -65 4 -63" stroke="#3b2412" stroke-width="1.2" fill="none"/>
  <g class="cv-deal-arm"><path d="M16 -46 Q30 -42 38 -30" stroke="#0b0b0f" stroke-width="7" fill="none" stroke-linecap="round"/><circle cx="40" cy="-28" r="4" fill="#fff"/></g></g>`;

// A name card ("RESERVED: MR. X") that fits any name.
export const nameCard = (x, y, label, name, { w = 96, color = '#F0C75E', bg = '#120b06' } = {}) => `<g transform="translate(${x} ${y})"><rect x="${-w / 2}" y="-20" width="${w}" height="24" rx="3" fill="${bg}" stroke="${color}" stroke-width="1.2"/>
  <text x="0" y="-11" text-anchor="middle" font-family="'Oswald',sans-serif" font-size="6" letter-spacing="1.4" fill="${color}">${esc(label)}</text>
  <text x="0" y="-1" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="9" fill="#fff7d6" textLength="${Math.min(w - 10, String(name).length * 6 + 18)}" lengthAdjust="spacingAndGlyphs">${esc(name)}</text></g>`;
