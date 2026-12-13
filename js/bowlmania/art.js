// js/bowlmania/art.js: Picky in costume, and the props that rain down when a game ends.
//
// All drawn here in SVG (parody-style originals: no sponsor logos, no trademarked art).
// Picky is the house art (js/casino/shell.js), unchanged: a costume is SVG layered
// behind (`back`) and over (`front`) him in his own 120x80 space, and the frame is
// widened so hats and props can stick out.

// The house Picky, copied from js/casino/shell.js (PICKY_SVG) so this page doesn't load
// the whole casino. tools/bowlmania/logic.test.mjs fails if the two ever drift apart.
export const PICKY_SVG = `
<svg viewBox="0 0 120 80" width="100%" height="100%" aria-hidden="true">
  <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
  <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
  <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/>
  <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
  <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
  <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
  <circle cx="49" cy="27" r="2.5" fill="#111"/><circle cx="73" cy="27" r="2.5" fill="#111"/>
  <path d="M30 14 L44 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M90 14 L76 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M50 53 Q62 59 70 50" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const PICKY_BODY = PICKY_SVG.replace(/^\s*<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const INK = '#2a1708';

// Recolor Picky's leather for a costume that changes the ball itself (a potato, a peach).
function body(skin) {
  if (!skin) return PICKY_BODY;
  return PICKY_BODY.replace('#8B4A1C', skin.fill).replace('#4a2810', skin.stroke).replace('#a7622a', skin.shine);
}

// ---------- hats (sit on the top of the ball, y ~ 12) ----------
const HATS = {
  cowboy: (c = '#8a5a2b') => `<g><ellipse cx="60" cy="13" rx="40" ry="7" fill="${c}" stroke="${INK}" stroke-width="2"/>
    <path d="M38 13 Q40 -14 60 -10 Q80 -14 82 13 Z" fill="${c}" stroke="${INK}" stroke-width="2"/>
    <path d="M40 6 Q60 10 80 6" stroke="#3b2412" stroke-width="4" fill="none"/></g>`,
  pirate: () => `<g><path d="M22 16 Q60 -30 98 16 Q60 4 22 16 Z" fill="#111" stroke="#000" stroke-width="2"/>
    <circle cx="60" cy="0" r="6" fill="#f5efe4"/><path d="M55 7 L65 -3 M55 -3 L65 7" stroke="#f5efe4" stroke-width="2"/>
    <path d="M22 16 Q60 4 98 16" stroke="#DAA520" stroke-width="2.5" fill="none"/></g>`,
  chef: () => `<g><rect x="42" y="2" width="36" height="12" fill="#fff" stroke="#bbb"/>
    <circle cx="46" cy="-4" r="10" fill="#fff" stroke="#ccc"/><circle cx="60" cy="-9" r="12" fill="#fff" stroke="#ccc"/><circle cx="74" cy="-4" r="10" fill="#fff" stroke="#ccc"/></g>`,
  hardhat: (c = '#f5b800') => `<g><path d="M34 16 Q36 -8 60 -8 Q84 -8 86 16 Z" fill="${c}" stroke="${INK}" stroke-width="2"/>
    <rect x="28" y="13" width="64" height="5" rx="2" fill="${c}" stroke="${INK}" stroke-width="2"/><path d="M60 -8 V14" stroke="${INK}" stroke-width="2"/></g>`,
  firefighter: () => `<g><path d="M30 16 Q32 -10 60 -10 Q88 -10 90 16 Z" fill="#c1121f" stroke="#5a0000" stroke-width="2"/>
    <ellipse cx="60" cy="15" rx="40" ry="5" fill="#c1121f" stroke="#5a0000" stroke-width="2"/>
    <path d="M52 -4 h16 v12 h-16 z" fill="#DAA520" stroke="#7a5a00"/><text x="60" y="6" font-size="8" text-anchor="middle" font-weight="700" fill="#5a0000">1</text></g>`,
  sailor: () => `<g><path d="M36 14 Q38 -2 60 -2 Q82 -2 84 14 Z" fill="#fff" stroke="#9aa" stroke-width="2"/>
    <rect x="36" y="10" width="48" height="5" fill="#0a2a6b"/></g>`,
  army: () => `<g><path d="M30 16 Q32 -10 60 -10 Q88 -10 90 16 Z" fill="#4b5320" stroke="#262b0e" stroke-width="2"/>
    <circle cx="44" cy="2" r="3" fill="#36401a"/><circle cx="70" cy="-2" r="4" fill="#36401a"/><circle cx="58" cy="8" r="2.5" fill="#36401a"/></g>`,
  pilot: () => `<g><path d="M32 16 Q34 -8 60 -8 Q86 -8 88 16 Z" fill="#6b4a2b" stroke="#3a2412" stroke-width="2"/>
    <circle cx="48" cy="8" r="7" fill="#9fd3ff" stroke="#333" stroke-width="2.5"/><circle cx="72" cy="8" r="7" fill="#9fd3ff" stroke="#333" stroke-width="2.5"/>
    <path d="M55 8 h10" stroke="#333" stroke-width="2.5"/></g>`,
  tricorn: () => `<g><path d="M28 14 Q44 -10 60 -6 Q76 -10 92 14 Q60 2 28 14 Z" fill="#14213d" stroke="#000" stroke-width="2"/>
    <path d="M28 14 Q60 2 92 14" stroke="#f5efe4" stroke-width="2" fill="none"/></g>`,
  jester: () => `<g><path d="M36 14 L20 -16 L48 2 L60 -22 L72 2 L100 -16 L84 14 Z" fill="#6a1b9a" stroke="#2b0a3d" stroke-width="2"/>
    <path d="M48 2 L60 -22 L72 2 Z" fill="#2e7d32"/><circle cx="20" cy="-16" r="4" fill="#ffd400"/><circle cx="60" cy="-22" r="4" fill="#ffd400"/><circle cx="100" cy="-16" r="4" fill="#ffd400"/></g>`,
  bucket: (c = '#f4a261') => `<g><path d="M38 14 L42 -4 Q60 -8 78 -4 L82 14 Z" fill="${c}" stroke="${INK}" stroke-width="2"/>
    <ellipse cx="60" cy="14" rx="30" ry="4" fill="${c}" stroke="${INK}" stroke-width="2"/></g>`,
  party: (a = '#e63946', b = '#ffd166') => `<g><path d="M48 14 L60 -26 L72 14 Z" fill="${a}" stroke="${INK}" stroke-width="2"/>
    <path d="M52 2 L68 2 M55 -10 L65 -10" stroke="${b}" stroke-width="3"/><circle cx="60" cy="-27" r="4" fill="${b}"/></g>`,
  coonskin: () => `<g><path d="M36 14 Q36 -8 60 -8 Q84 -8 84 14 Z" fill="#7a5230" stroke="#3a2412" stroke-width="2"/>
    <path d="M84 8 Q104 12 108 30 Q100 28 96 22 Q92 30 86 26" fill="#7a5230" stroke="#3a2412" stroke-width="2"/>
    <path d="M101 22 l4 5 M95 17 l3 5" stroke="#2a1708" stroke-width="3"/></g>`,
  elvis: () => `<g><path d="M30 16 Q24 -6 46 -12 Q70 -20 92 -6 Q80 -8 74 -2 Q96 0 92 16 Q60 6 30 16 Z" fill="#141414" stroke="#000" stroke-width="2"/></g>`,
  crown: (c = '#DAA520') => `<g><path d="M40 14 L40 -6 L50 4 L60 -10 L70 4 L80 -6 L80 14 Z" fill="${c}" stroke="#7a5a00" stroke-width="2"/>
    <circle cx="60" cy="4" r="3" fill="#e63946"/></g>`,
  torch: () => `<g><path d="M36 14 L30 -6 L44 4 L50 -14 L60 2 L70 -14 L76 4 L90 -6 L84 14 Z" fill="#5fa88c" stroke="#2f5e4c" stroke-width="2"/>
    <g class="bm-flame"><path d="M104 -18 Q96 -30 104 -40 Q110 -30 112 -36 Q118 -24 108 -18 Z" fill="#ff9f1c"/></g>
    <rect x="102" y="-18" width="8" height="26" fill="#5fa88c" stroke="#2f5e4c" stroke-width="2"/></g>`,
  sunRays: () => `<g class="bm-spin-slow" style="transform-origin:60px 6px">${Array.from({ length: 12 }, (_, i) =>
    `<path d="M60 6 L57 -22 L63 -22 Z" fill="#ffb703" transform="rotate(${i * 30} 60 6)"/>`).join('')}
    <circle cx="60" cy="6" r="12" fill="#ffd60a"/></g>`,
  flowers: (c = '#d00000') => `<g>${[30, 44, 60, 76, 90].map((x, i) =>
    `<g transform="translate(${x} ${i % 2 ? 10 : 6})">${[0, 72, 144, 216, 288].map(a => `<ellipse cx="0" cy="-6" rx="3.5" ry="6" fill="${c}" transform="rotate(${a})"/>`).join('')}<circle r="2.5" fill="#ffd400"/></g>`).join('')}</g>`,
  onion: () => `<g><path d="M60 -26 Q58 -14 60 -10 Q40 -4 40 10 Q60 18 80 10 Q80 -4 60 -10" fill="#c9a0dc" stroke="#6a3d7a" stroke-width="2"/>
    <path d="M50 -6 Q54 4 52 12 M70 -6 Q66 4 68 12 M60 -10 V14" stroke="#6a3d7a" stroke-width="1.5" fill="none"/>
    <path d="M60 -26 l-4 -10 M60 -26 l4 -10" stroke="#3a7d2b" stroke-width="3"/></g>`,
  orangeSlice: () => `<g><path d="M30 14 A30 30 0 0 1 90 14 Z" fill="#ff8c00" stroke="#b35900" stroke-width="2"/>
    <path d="M36 14 A24 24 0 0 1 84 14 Z" fill="#ffc46b"/>${[20, 50, 80, 110, 140, 160].map(a =>
      `<path d="M60 14 L${60 + 22 * Math.cos(a * Math.PI / 180)} ${14 - 22 * Math.sin(a * Math.PI / 180)}" stroke="#fff3" stroke-width="2"/>`).join('')}</g>`,
  gator: () => `<g class="bm-jaw"><path d="M20 18 Q22 -6 60 -8 Q98 -6 104 4 L100 10 Q60 0 20 18 Z" fill="#3a7d2b" stroke="#1d3f14" stroke-width="2"/>
    ${[34, 46, 58, 70, 82, 94].map(x => `<path d="M${x} ${8 - (x - 20) / 14} l3 6 l3 -6" fill="#fff"/>`).join('')}
    <circle cx="44" cy="-2" r="4" fill="#ffd400" stroke="#1d3f14"/><circle cx="76" cy="-2" r="4" fill="#ffd400" stroke="#1d3f14"/></g>`,
  mayo: () => `<g><rect x="40" y="-22" width="40" height="34" rx="6" fill="#fffbe6" stroke="#bfae5a" stroke-width="2"/>
    <rect x="38" y="-28" width="44" height="9" rx="3" fill="#f2c200" stroke="#8a6d00" stroke-width="2"/>
    <rect x="45" y="-12" width="30" height="14" rx="2" fill="#f2c200"/><text x="60" y="-1" font-size="9" font-weight="700" text-anchor="middle" fill="#3a2f00">MAYO</text></g>`,
  taco: () => `<g><path d="M28 16 A32 26 0 0 1 92 16" fill="#f4c542" stroke="#a87c14" stroke-width="2.5"/>
    <path d="M34 12 q6 -6 12 0 q6 -6 12 0 q6 -6 12 0 q6 -6 12 0" stroke="#4caf50" stroke-width="4" fill="none"/>
    <path d="M40 8 q8 -4 14 0 q8 -4 14 0" stroke="#e63946" stroke-width="3" fill="none"/></g>`,
  leaf: () => `<g><path d="M60 14 Q58 0 62 -6" stroke="#5a3a1a" stroke-width="3" fill="none"/>
    <path d="M62 -4 Q80 -16 92 -6 Q78 4 62 -4 Z" fill="#4caf50" stroke="#2e7d32" stroke-width="2"/></g>`,
  sugar: () => `<g><path d="M44 12 L44 -10 L66 -18 L80 -6 L80 14 Z" fill="#fff" stroke="#aac" stroke-width="2"/>
    <path d="M44 -10 L58 -2 L80 -6 M58 -2 V14" stroke="#aac" stroke-width="1.5" fill="none"/>
    ${[48, 70, 62].map((x, i) => `<circle cx="${x}" cy="${-2 + i * 5}" r="1.5" fill="#dde"/>`).join('')}</g>`,
  cotton: () => `<g><circle cx="44" cy="4" r="12" fill="#ffc8dd" stroke="#e799b8"/><circle cx="60" cy="-6" r="15" fill="#bde0fe" stroke="#86b9e8"/>
    <circle cx="76" cy="4" r="12" fill="#ffc8dd" stroke="#e799b8"/><path d="M60 8 V40" stroke="#c89b6d" stroke-width="3"/></g>`,
  pinata: () => `<g><path d="M44 14 L60 -24 L76 14 Z" fill="#ff006e"/><path d="M47 6 L73 6" stroke="#ffbe0b" stroke-width="5"/>
    <path d="M51 -4 L69 -4" stroke="#3a86ff" stroke-width="5"/><path d="M55 -14 L65 -14" stroke="#8ac926" stroke-width="5"/>
    <path d="M60 -24 q-6 -8 -12 -4 M60 -24 q6 -8 12 -4" stroke="#ffbe0b" stroke-width="2" fill="none"/></g>`,
  beanie: (c = '#0a2a6b') => `<g><path d="M36 14 Q36 -10 60 -10 Q84 -10 84 14 Z" fill="${c}" stroke="#000" stroke-width="2"/>
    <rect x="34" y="8" width="52" height="8" rx="3" fill="#fff"/><circle cx="60" cy="-12" r="6" fill="#fff"/></g>`,
};

// ---------- face / body accessories ----------
const WEAR = {
  shades: () => `<g><rect x="38" y="20" width="18" height="11" rx="4" fill="#111"/><rect x="64" y="20" width="18" height="11" rx="4" fill="#111"/>
    <path d="M56 24 h8" stroke="#111" stroke-width="3"/><path d="M41 22 l6 0" stroke="#fff6" stroke-width="2"/></g>`,
  patch: () => `<g><path d="M30 12 L90 34" stroke="#111" stroke-width="2"/><ellipse cx="72" cy="27" rx="8" ry="7" fill="#111"/></g>`,
  lei: () => `<g>${Array.from({ length: 11 }, (_, i) => {
    const x = 22 + i * 7.6; const y = 60 + Math.sin(i / 10 * Math.PI) * 8;
    return `<circle cx="${x}" cy="${y}" r="5" fill="${['#ff4d6d', '#ffd60a', '#f72585', '#ff9e00'][i % 4]}" stroke="#0002"/>`;
  }).join('')}</g>`,
  beads: () => `<g>${Array.from({ length: 14 }, (_, i) => {
    const x = 26 + i * 5; const y = 58 + Math.sin(i / 13 * Math.PI) * 12;
    return `<circle cx="${x}" cy="${y}" r="3" fill="${['#7b2cbf', '#2e7d32', '#ffd400'][i % 3]}"/>`;
  }).join('')}</g>`,
  chain: () => `<g><path d="M30 56 Q60 80 90 56" stroke="#f2c200" stroke-width="5" fill="none" stroke-dasharray="4 2"/>
    <circle cx="60" cy="70" r="7" fill="#f2c200" stroke="#8a6d00" stroke-width="2"/><text x="60" y="73" font-size="8" text-anchor="middle" font-weight="900" fill="#5a4600">$</text></g>`,
  mirror: () => `<g><path d="M24 22 Q60 6 96 22" stroke="#555" stroke-width="3" fill="none"/><circle cx="60" cy="8" r="9" fill="#dfe7ee" stroke="#555" stroke-width="2"/>
    <circle cx="60" cy="8" r="3" fill="#555"/></g>`,
  stethoscope: () => `<g><path d="M40 52 Q44 70 60 70 Q76 70 80 52" stroke="#333" stroke-width="3" fill="none"/><circle cx="60" cy="72" r="5" fill="#9aa" stroke="#333" stroke-width="2"/></g>`,
  rose: () => `<g><path d="M66 54 L104 44" stroke="#2e7d32" stroke-width="3"/><path d="M84 46 q4 -8 10 -4" stroke="#2e7d32" stroke-width="3" fill="#4caf50"/>
    <circle cx="106" cy="43" r="7" fill="#d00000"/><path d="M102 41 q4 -4 8 0 q-4 4 -8 0" fill="#9d0208"/></g>`,
  pinstripes: () => `<g clip-path="url(#bm-ball)" opacity=".55">${Array.from({ length: 14 }, (_, i) =>
    `<path d="M${10 + i * 8} 8 V74" stroke="#f5efe4" stroke-width="1.4"/>`).join('')}</g>`,
  spots: () => `<g fill="#6b4a22" opacity=".55"><circle cx="24" cy="30" r="3"/><circle cx="92" cy="50" r="4"/><circle cx="36" cy="54" r="2.5"/><circle cx="84" cy="22" r="2.5"/><circle cx="70" cy="60" r="2"/></g>`,
  hoodie: () => `<g><path d="M14 40 Q14 6 60 4 Q106 6 106 40" fill="none" stroke="#222" stroke-width="10"/></g>`,
  frosting: () => `<g><rect x="-6" y="0" width="132" height="80" rx="8" fill="#e8c18f" stroke="#a5743b" stroke-width="3"/>
    <rect x="4" y="8" width="112" height="64" rx="6" fill="#ff8fc7"/>${Array.from({ length: 16 }, (_, i) =>
      `<rect x="${10 + (i * 37) % 100}" y="${12 + (i * 23) % 54}" width="6" height="2.4" rx="1" fill="${['#fff', '#3a86ff', '#ffd400', '#8ac926'][i % 4]}" transform="rotate(${(i * 47) % 180} ${13 + (i * 37) % 100} ${13 + (i * 23) % 54})"/>`).join('')}</g>`,
  peach: () => `<g><path d="M60 12 Q56 40 60 68" stroke="#e76f51" stroke-width="2" fill="none" opacity=".7"/></g>`,
  tears: () => `<g class="bm-tears"><path d="M48 33 q-3 6 0 9 q3 -3 0 -9" fill="#5ec8ff"/><path d="M72 33 q-3 6 0 9 q3 -3 0 -9" fill="#5ec8ff"/></g>`,
  blush: () => `<g fill="#ff4d4d" opacity=".55"><ellipse cx="34" cy="40" rx="7" ry="4"/><ellipse cx="86" cy="40" rx="7" ry="4"/></g>`,
};

// ---------- props (held off to the right, x ~ 104-150, or behind) ----------
const PROPS = {
  flag: () => `<g><path d="M112 60 V-20" stroke="#555" stroke-width="3"/><rect x="112" y="-20" width="34" height="22" fill="#fff"/>
    ${[0, 1, 2, 3].map(i => `<rect x="112" y="${-20 + i * 6}" width="34" height="3" fill="#b22234"/>`).join('')}<rect x="112" y="-20" width="14" height="11" fill="#3c3b6e"/></g>`,
  cutlass: () => `<g><path d="M110 56 Q130 20 118 -14" stroke="#cfd8dc" stroke-width="5" fill="none"/><path d="M104 56 h14" stroke="#DAA520" stroke-width="5"/></g>`,
  pail: () => `<g><path d="M110 40 L114 66 L138 66 L142 40 Z" fill="#ff595e" stroke="#7a1d1f" stroke-width="2"/><path d="M110 40 Q126 20 142 40" stroke="#333" stroke-width="2" fill="none"/>
    <ellipse cx="126" cy="40" rx="16" ry="4" fill="#f4d58d"/></g>`,
  guitar: () => `<g transform="rotate(-30 126 40)"><ellipse cx="126" cy="54" rx="13" ry="11" fill="#c46a2b" stroke="#5a2f10" stroke-width="2"/><ellipse cx="126" cy="40" rx="10" ry="8" fill="#c46a2b" stroke="#5a2f10" stroke-width="2"/>
    <circle cx="126" cy="50" r="4" fill="#2a1708"/><rect x="123" y="-6" width="6" height="40" fill="#5a2f10"/></g>`,
  mower: () => `<g><rect x="104" y="48" width="40" height="16" rx="4" fill="#d62828" stroke="#5a0000" stroke-width="2"/><circle cx="110" cy="66" r="6" fill="#222"/><circle cx="138" cy="66" r="6" fill="#222"/>
    <path d="M140 48 L156 18" stroke="#333" stroke-width="4"/><path d="M150 18 h12" stroke="#333" stroke-width="4"/></g>`,
  cactus: () => `<g><path d="M120 70 V0 Q120 -8 128 -8 Q136 -8 136 0 V70 Z" fill="#2a9d8f" stroke="#135e55" stroke-width="2"/>
    <path d="M120 30 H110 V12" stroke="#2a9d8f" stroke-width="10" stroke-linecap="round" fill="none"/><path d="M136 20 H146 V4" stroke="#2a9d8f" stroke-width="10" stroke-linecap="round" fill="none"/>
    <circle cx="128" cy="-10" r="4" fill="#ff006e"/></g>`,
  surfboard: () => `<g><ellipse cx="130" cy="30" rx="10" ry="42" fill="#00b4d8" stroke="#035" stroke-width="2"/><path d="M130 -10 V70" stroke="#fff" stroke-width="3"/></g>`,
  briefcase: () => `<g><rect x="106" y="40" width="36" height="26" rx="3" fill="#5c3d2e" stroke="#2a1708" stroke-width="2"/><path d="M118 40 v-6 h12 v6" stroke="#2a1708" stroke-width="3" fill="none"/>
    <text x="124" y="58" font-size="12" text-anchor="middle" font-weight="900" fill="#8ac926">$</text></g>`,
  hose: () => `<g><path d="M104 56 Q130 70 132 40" stroke="#c1121f" stroke-width="6" fill="none"/><rect x="128" y="24" width="8" height="18" fill="#DAA520"/></g>`,
  wrench: () => `<g transform="rotate(30 126 30)"><rect x="122" y="10" width="8" height="50" rx="3" fill="#9aa"/><path d="M116 10 a10 10 0 1 1 20 0 l-5 0 l0 -6 l-10 0 l0 6 z" fill="#9aa"/></g>`,
  maracas: () => `<g><ellipse cx="116" cy="20" rx="9" ry="12" fill="#ff006e"/><path d="M116 32 V56" stroke="#8a5a2b" stroke-width="4"/>
    <ellipse cx="138" cy="30" rx="9" ry="12" fill="#ffbe0b"/><path d="M138 42 V64" stroke="#8a5a2b" stroke-width="4"/></g>`,
  mic: () => `<g><path d="M110 60 L126 20" stroke="#333" stroke-width="5"/><circle cx="128" cy="14" r="9" fill="#888" stroke="#333" stroke-width="2"/></g>`,
  balloon: () => `<g><path d="M128 -34 Q104 -34 104 -10 Q104 8 122 18 L134 18 Q152 8 152 -10 Q152 -34 128 -34 Z" fill="#ffbe0b" stroke="#8a5a00" stroke-width="2"/>
    <path d="M114 -30 Q118 0 124 18 M142 -30 Q138 0 132 18" stroke="#e63946" stroke-width="4" fill="none"/><rect x="120" y="24" width="16" height="12" fill="#8a5a2b"/><path d="M122 18 L122 24 M134 18 L134 24" stroke="#333"/></g>`,
  chile: () => `<g><path d="M106 30 Q120 70 146 62 Q128 56 118 30 Z" fill="#d00000" stroke="#6a0000" stroke-width="2"/><path d="M110 30 q-2 -8 6 -10" stroke="#2e7d32" stroke-width="4" fill="none"/></g>`,
  anvil: () => `<g><path d="M104 50 h40 l-6 8 h-28 z" fill="#555"/><rect x="116" y="58" width="16" height="10" fill="#444"/>
    <g class="bm-hammer"><path d="M140 40 L122 4" stroke="#8a5a2b" stroke-width="5"/><rect x="112" y="-4" width="20" height="10" fill="#777" transform="rotate(-25 122 1)"/></g></g>`,
  spatula: () => `<g><path d="M110 60 L136 6" stroke="#333" stroke-width="4"/><rect x="128" y="-10" width="16" height="20" rx="2" fill="#aaa" transform="rotate(25 136 0)"/></g>`,
  plane: () => `<g><path d="M104 20 L156 20 L148 26 L104 26 Z" fill="#8d99ae"/><path d="M128 20 L120 2 L136 20 Z M128 26 L120 42 L136 26 Z" fill="#8d99ae"/><path d="M104 23 L98 14 L104 18Z" fill="#8d99ae"/></g>`,
  sword: () => `<g><path d="M114 60 L140 -10" stroke="#cfd8dc" stroke-width="5"/><path d="M108 48 L128 56" stroke="#DAA520" stroke-width="5"/></g>`,
  steer: () => `<g><path d="M20 10 Q-14 0 -22 -16 Q-8 -6 22 2" fill="#f5efe4" stroke="#8a7a5a" stroke-width="2"/>
    <path d="M100 10 Q134 0 142 -16 Q128 -6 98 2" fill="#f5efe4" stroke="#8a7a5a" stroke-width="2"/></g>`,
  oranges: () => `<g class="bm-juggle">${[0, 1, 2].map(i => `<circle cx="${112 + i * 14}" cy="${-10 + (i % 2) * 14}" r="7" fill="#ff8c00" stroke="#b35900" stroke-width="2"/>`).join('')}</g>`,
  trophy: () => `<g><path d="M112 -10 h28 v10 q0 18 -14 22 q-14 -4 -14 -22 z" fill="#DAA520" stroke="#7a5a00" stroke-width="2"/>
    <rect x="122" y="22" width="8" height="12" fill="#DAA520"/><rect x="114" y="34" width="24" height="8" fill="#5a3a1a"/></g>`,
  foam: () => `<g><path d="M112 66 L112 20 L118 20 L118 -14 Q124 -20 128 -14 L128 20 L140 22 L140 66 Z" fill="#e63946" stroke="#6a0000" stroke-width="2"/>
    <text x="126" y="50" font-size="11" font-weight="900" text-anchor="middle" fill="#fff">#1</text></g>`,
  money: () => `<g><rect x="106" y="30" width="36" height="18" fill="#2a9d8f" stroke="#135e55" stroke-width="2"/><circle cx="124" cy="39" r="5" fill="#8fd3c8"/></g>`,
  potato: () => `<g><ellipse cx="128" cy="44" rx="18" ry="12" fill="#c8a165" stroke="#6b4a22" stroke-width="2"/><path d="M118 36 q10 -10 20 0" fill="#fffbe6"/><rect x="124" y="28" width="9" height="6" fill="#ffd60a"/></g>`,
  shovel: () => `<g><path d="M110 64 L134 -4" stroke="#8a5a2b" stroke-width="4"/><path d="M128 -6 l12 4 l-4 12 z" fill="#888"/></g>`,
  wasabi: () => `<g><path d="M106 56 Q112 30 126 40 Q138 26 146 56 Z" fill="#8bc34a" stroke="#33691e" stroke-width="2"/></g>`,
  wall: () => `<g><rect x="104" y="-30" width="46" height="96" fill="#2e7d32" stroke="#1b4d1e" stroke-width="2"/><text x="127" y="-14" font-size="7" text-anchor="middle" fill="#fff" font-weight="700">GREEN</text>
    ${[0, 1, 2].map(i => `<rect x="${108 + i * 14}" y="0" width="10" height="10" fill="#111"/>`).join('')}</g>`,
  toaster: () => `<g><rect x="-30" y="34" width="180" height="50" rx="14" fill="#cfd8dc" stroke="#607d8b" stroke-width="3"/><rect x="134" y="48" width="8" height="18" fill="#607d8b"/></g>`,
  torchHand: () => '',
  code: () => `<g font-family="monospace" font-size="8" fill="#39ff14">${['01', '10', '11', '00', '01'].map((t, i) => `<text x="${110 + (i % 3) * 12}" y="${-6 + i * 14}">${t}</text>`).join('')}</g>`,
  bbq: () => `<g><ellipse cx="128" cy="40" rx="18" ry="8" fill="#333"/><path d="M114 40 L110 66 M142 40 L146 66" stroke="#333" stroke-width="3"/>
    <path d="M120 30 q-4 -10 2 -18 M132 30 q-4 -10 2 -18" stroke="#bbb" stroke-width="2" fill="none" class="bm-smoke"/></g>`,
};

// The things that fall / fly when a game ends (the gag), each ~24x24.
export const ITEMS = {
  confetti: c => `<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="20" rx="2" fill="${c || '#ffd166'}"/></svg>`,
  potato: () => `<svg viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="11" ry="8" fill="#c8a165" stroke="#6b4a22"/><circle cx="8" cy="10" r="1" fill="#6b4a22"/><circle cx="15" cy="14" r="1" fill="#6b4a22"/></svg>`,
  coin: () => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#f2c200" stroke="#8a6d00" stroke-width="2"/><text x="12" y="16" font-size="11" text-anchor="middle" font-weight="900" fill="#8a6d00">$</text></svg>`,
  bead: () => `<svg viewBox="0 0 24 24">${[0, 1, 2, 3].map(i => `<circle cx="${4 + i * 5}" cy="${8 + (i % 2) * 6}" r="3.5" fill="${['#7b2cbf', '#2e7d32', '#ffd400', '#7b2cbf'][i]}"/>`).join('')}</svg>`,
  note: () => `<svg viewBox="0 0 24 24"><path d="M9 18 V4 L19 2 V15" stroke="#fff" stroke-width="2.5" fill="none"/><circle cx="7" cy="18" r="3.5" fill="#fff"/><circle cx="17" cy="16" r="3.5" fill="#fff"/></svg>`,
  orange: () => `<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="9" fill="#ff8c00" stroke="#b35900" stroke-width="1.5"/><path d="M12 4 q3 -3 6 -1" stroke="#2e7d32" stroke-width="2" fill="none"/></svg>`,
  peach: () => `<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="9" fill="#ffb38a" stroke="#e76f51" stroke-width="1.5"/><path d="M12 5 q4 -5 8 -2 q-4 3 -8 2" fill="#4caf50"/></svg>`,
  rose: () => `<svg viewBox="0 0 24 24"><circle cx="12" cy="9" r="7" fill="#d00000"/><path d="M8 8 q4 -4 8 0 q-4 4 -8 0" fill="#9d0208"/><path d="M12 16 V24" stroke="#2e7d32" stroke-width="2"/></svg>`,
  drop: c => `<svg viewBox="0 0 24 24"><path d="M12 2 Q4 14 12 22 Q20 14 12 2 Z" fill="${c || '#fffbe6'}" stroke="#0002"/></svg>`,
  sprinkle: c => `<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="18" rx="3" fill="${c || '#ff8fc7'}" transform="rotate(35 12 12)"/></svg>`,
  flake: () => `<svg viewBox="0 0 24 24"><path d="M12 2 V22 M3 7 L21 17 M3 17 L21 7" stroke="#fff" stroke-width="2"/></svg>`,
  star: c => `<svg viewBox="0 0 24 24"><path d="M12 2 L15 9 L22 9.5 L16.5 14 L18.5 21 L12 17 L5.5 21 L7.5 14 L2 9.5 L9 9 Z" fill="${c || '#ffd60a'}"/></svg>`,
  pepper: () => `<svg viewBox="0 0 24 24"><path d="M4 6 Q8 22 22 18 Q12 16 8 6 Z" fill="#d00000"/><path d="M6 6 q0 -4 4 -4" stroke="#2e7d32" stroke-width="2" fill="none"/></svg>`,
  taco: () => `<svg viewBox="0 0 24 24"><path d="M2 18 A10 10 0 0 1 22 18 Z" fill="#f4c542" stroke="#a87c14"/><path d="M5 14 q3 -3 6 0 q3 -3 6 0" stroke="#4caf50" stroke-width="2" fill="none"/></svg>`,
  water: () => `<svg viewBox="0 0 24 24"><path d="M12 2 Q4 14 12 22 Q20 14 12 2 Z" fill="#5ec8ff"/></svg>`,
  sugar: () => `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2" fill="#fff" stroke="#aac"/></svg>`,
  cotton: () => `<svg viewBox="0 0 24 24"><circle cx="9" cy="10" r="6" fill="#ffc8dd"/><circle cx="15" cy="12" r="6" fill="#bde0fe"/></svg>`,
  onion: () => `<svg viewBox="0 0 24 24"><path d="M12 3 Q4 10 6 18 Q12 22 18 18 Q20 10 12 3 Z" fill="#c9a0dc" stroke="#6a3d7a"/></svg>`,
  leaf: () => `<svg viewBox="0 0 24 24"><path d="M3 20 Q4 4 21 3 Q20 18 3 20 Z" fill="#4caf50"/></svg>`,
  pretzel: () => `<svg viewBox="0 0 24 24"><path d="M6 18 Q2 8 9 6 Q14 6 12 12 Q10 6 15 6 Q22 8 18 18" stroke="#a0522d" stroke-width="3" fill="none"/></svg>`,
  sun: () => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="#ffd60a"/>${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<path d="M12 1 V5" stroke="#ffb703" stroke-width="2" transform="rotate(${a} 12 12)"/>`).join('')}</svg>`,
  zero: () => `<svg viewBox="0 0 24 24"><text x="12" y="18" font-family="monospace" font-size="16" text-anchor="middle" fill="#39ff14">1</text></svg>`,
  flower: () => `<svg viewBox="0 0 24 24">${[0, 72, 144, 216, 288].map(a => `<ellipse cx="12" cy="6" rx="3.5" ry="5.5" fill="#d00000" transform="rotate(${a} 12 12)"/>`).join('')}<circle cx="12" cy="12" r="3" fill="#ffd400"/></svg>`,
  grass: () => `<svg viewBox="0 0 24 24"><path d="M4 22 L6 8 L8 22 M10 22 L12 4 L14 22 M16 22 L18 9 L20 22" stroke="#4caf50" stroke-width="2" fill="none"/></svg>`,
  plane: () => `<svg viewBox="0 0 48 24"><path d="M2 12 L44 12 L38 16 L2 16 Z" fill="#8d99ae"/><path d="M22 12 L14 1 L28 12 Z M22 16 L14 23 L28 16 Z" fill="#8d99ae"/><path d="M4 12 L0 5 L6 10Z" fill="#8d99ae"/><path d="M44 14 L60 14" stroke="#fff8" stroke-width="2"/></svg>`,
  mower: () => `<svg viewBox="0 0 48 32"><rect x="4" y="12" width="30" height="12" rx="3" fill="#d62828"/><circle cx="10" cy="26" r="5" fill="#222"/><circle cx="30" cy="26" r="5" fill="#222"/><path d="M32 12 L44 0" stroke="#333" stroke-width="3"/>${[0, 1, 2].map(i => `<path d="M${2 + i * 3} 30 l-2 -6" stroke="#4caf50" stroke-width="2"/>`).join('')}</svg>`,
  bucket: () => `<svg viewBox="0 0 60 56"><path d="M6 8 L54 8 L48 52 L12 52 Z" fill="#fffdf2" stroke="#3a2f00" stroke-width="3"/>
    <rect x="2" y="2" width="56" height="10" rx="3" fill="#f2c200" stroke="#3a2f00" stroke-width="3"/>
    <rect x="14" y="22" width="32" height="16" rx="3" fill="#0b3d91"/><text x="30" y="34" font-size="11" font-weight="900" text-anchor="middle" fill="#fff">MAYO</text></svg>`,
  splat: () => `<svg viewBox="0 0 120 80"><path d="M10 30 Q14 6 40 10 Q60 -2 82 8 Q112 6 110 30 Q118 48 104 54 L104 70 Q100 76 96 70 L96 58 Q80 62 70 58 L70 76 Q66 82 62 76 L62 60 Q44 64 34 58 L34 66 Q30 72 26 66 L26 54 Q4 50 10 30 Z" fill="#fffbe6" stroke="#e8dca0" stroke-width="2"/>
    <ellipse cx="44" cy="22" rx="10" ry="4" fill="#fff" opacity=".8"/></svg>`,
  puff: () => `<svg viewBox="0 0 24 24"><circle cx="9" cy="14" r="6" fill="#fff9"/><circle cx="15" cy="10" r="7" fill="#fffb"/></svg>`,
  firework: () => `<svg viewBox="0 0 24 24">${[0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => `<path d="M12 12 L12 2" stroke="${['#ff006e', '#ffbe0b', '#3a86ff', '#8ac926'][i % 4]}" stroke-width="2" transform="rotate(${a} 12 12)"/>`).join('')}</svg>`,
};

/**
 * Picky in costume. c = { hat:[name, ...args], wear:[...names], prop:[name], back:[name], skin }
 * Returns a whole <svg>. Size it with CSS.
 */
export function pickyCostume(c = {}, { title = '' } = {}) {
  const call = (table, spec) => {
    if (!spec) return '';
    const [name, ...args] = Array.isArray(spec) ? spec : [spec];
    return table[name] ? table[name](...args) : '';
  };
  const wear = (c.wear || []).map(w => call(WEAR, w));
  const behind = (c.back || []).map(b => call({ ...WEAR, ...PROPS }, b)).join('');
  // Accessories that belong on the ball's face go over it; the pinstripes go on it.
  return `<svg class="bm-picky-svg" viewBox="-26 -42 184 124" width="100%" height="100%" role="img" aria-label="${title || 'Picky'}">
    <defs><clipPath id="bm-ball"><ellipse cx="60" cy="40" rx="52" ry="28"/></clipPath></defs>
    ${behind}
    <g class="bm-pk-body">${body(c.skin)}${wear.join('')}${call(HATS, c.hat)}</g>
    <g class="bm-pk-prop">${call(PROPS, c.prop)}</g>
  </svg>`;
}

export const SKINS = {
  potato: { fill: '#c8a165', stroke: '#6b4a22', shine: '#dcbb84' },
  peach: { fill: '#ffb38a', stroke: '#e76f51', shine: '#ffd0b5' },
  orange: { fill: '#ff8c00', stroke: '#b35900', shine: '#ffb04d' },
  onion: { fill: '#c9a0dc', stroke: '#6a3d7a', shine: '#e2c6ee' },
  navy: { fill: '#1d2b53', stroke: '#0a1124', shine: '#33467a' },
  green: { fill: '#3a7d2b', stroke: '#1d3f14', shine: '#5fa34a' },
  wasabi: { fill: '#9bc53d', stroke: '#4d6b12', shine: '#c1e07a' },
  red: { fill: '#c1121f', stroke: '#5a0000', shine: '#e5383b' },
  gold: { fill: '#d4a017', stroke: '#7a5a00', shine: '#f0c75e' },
  pink: { fill: '#ff8fc7', stroke: '#b3477d', shine: '#ffc2e0' },
};
