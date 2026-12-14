// js/casino/reelart.js: drawn symbols for the video slot machines (2026-12-13).
//
// Flat two- and three-tone drawings with a dark outline, the way printed reel
// strips look, in place of emoji. Keyed by the symbol ids in machines.js (that
// file stays the rules; this is only the picture on the strip). viewBox 0 0 100 100.

const O = 'stroke="#2a1a0a" stroke-width="3" stroke-linejoin="round"';
const svg = body => `<svg viewBox="0 0 100 100" aria-hidden="true">${body}</svg>`;
const wildBand = (fill = '#b91c1c') => `<rect x="14" y="70" width="72" height="20" rx="4" fill="${fill}" ${O}/>
  <text x="50" y="85.5" text-anchor="middle" font-family="Oswald,Impact,sans-serif" font-weight="700" font-size="15" fill="#fff" letter-spacing="2">WILD</text>`;

const crown = svg(`<path d="M16 72 L20 30 L36 50 L50 22 L64 50 L80 30 L84 72 Z" fill="#e3b23c" ${O}/>
  <rect x="16" y="70" width="68" height="12" rx="2" fill="#c8961a" ${O}/>
  <circle cx="50" cy="56" r="6" fill="#b91c1c" ${O}/><circle cx="31" cy="60" r="4" fill="#1d4ed8" stroke="#2a1a0a" stroke-width="2"/><circle cx="69" cy="60" r="4" fill="#1d4ed8" stroke="#2a1a0a" stroke-width="2"/>`);

const bar = n => {
  const h = 16, gap = 5, total = n * h + (n - 1) * gap, y0 = 50 - total / 2;
  return svg(Array.from({ length: n }, (_, i) => `<rect x="14" y="${y0 + i * (h + gap)}" width="72" height="${h}" rx="3" fill="#1f1f1f" stroke="#000" stroke-width="2"/>
    <text x="50" y="${y0 + i * (h + gap) + 12.5}" text-anchor="middle" font-family="Oswald,Impact,sans-serif" font-weight="700" font-size="13" fill="#f5efe4" letter-spacing="3">BAR</text>`).join(''));
};
const mult = n => svg(`<rect x="12" y="14" width="76" height="52" rx="8" fill="#f5efe4" ${O}/>
  <text x="50" y="56" text-anchor="middle" font-family="Oswald,Impact,sans-serif" font-weight="700" font-size="40" fill="#b91c1c">${n}X</text>${wildBand('#1f1f1f')}`);

export const REEL_ART = {
  // Tailgate Inferno
  grill: svg(`<path d="M18 40 Q50 6 82 40 Z" fill="#2b2b2b" ${O}/><rect x="14" y="40" width="72" height="8" rx="3" fill="#4a4a4a" ${O}/>
    <path d="M24 48 Q50 70 76 48 Z" fill="#2b2b2b" ${O}/><path d="M34 62 L26 72 M66 62 L74 72 M50 66 V72" stroke="#2a1a0a" stroke-width="4" stroke-linecap="round"/>
    <path d="M50 10 q-6 8 0 14 q6 -6 0 -14z" fill="#e85d1c" stroke="#7a2a08" stroke-width="2"/>${wildBand()}`),
  cooler: svg(`<rect x="14" y="34" width="72" height="50" rx="5" fill="#c62828" ${O}/><rect x="14" y="28" width="72" height="14" rx="4" fill="#f5efe4" ${O}/>
    <path d="M36 28 V20 H64 V28" fill="none" stroke="#2a1a0a" stroke-width="4"/><rect x="40" y="52" width="20" height="8" rx="2" fill="#f5efe4" stroke="#2a1a0a" stroke-width="2"/>`),
  crown,
  ribs: svg(`<path d="M14 40 Q50 22 86 40 L82 70 Q50 58 18 70 Z" fill="#8a3b12" ${O}/>
    ${[26, 38, 50, 62, 74].map(x => `<path d="M${x} 34 V${x < 50 ? 66 : 66}" stroke="#5a240a" stroke-width="3"/><rect x="${x - 3}" y="24" width="6" height="10" rx="3" fill="#f5efe4" stroke="#2a1a0a" stroke-width="2"/>`).join('')}`),
  burger: svg(`<path d="M16 44 Q50 8 84 44 Z" fill="#d9963c" ${O}/><path d="M14 50 H86 L80 56 L70 50 L60 56 L50 50 L40 56 L30 50 L20 56 Z" fill="#4caf50" stroke="#1b5e20" stroke-width="2"/>
    <rect x="14" y="54" width="72" height="12" rx="5" fill="#5a2d12" ${O}/><path d="M18 52 H82 L74 60 Z" fill="#f2c230" stroke="#a37f0e" stroke-width="1.5"/>
    <path d="M16 70 H84 Q84 84 70 84 H30 Q16 84 16 70 Z" fill="#d9963c" ${O}/>`),
  hotdog: svg(`<g transform="rotate(-20 50 50)"><path d="M12 54c0-8 6-12 12-12h52c6 0 12 4 12 12 0 10-8 14-14 14H26c-6 0-14-4-14-14z" fill="#e3a857" ${O}/>
    <rect x="8" y="42" width="84" height="14" rx="7" fill="#b5401f" ${O}/><path d="M16 49c5-5 9 5 14 0s9 5 14 0 9 5 14 0 9 5 14 0 9 5 14 0" stroke="#f7d21e" stroke-width="3.5" fill="none" stroke-linecap="round"/></g>`),
  corn: svg(`<path d="M50 12 C66 20 68 66 50 86 C32 66 34 20 50 12 Z" fill="#f2c230" ${O}/>
    <path d="M42 22 V76 M50 16 V84 M58 22 V76 M38 34 H62 M36 46 H64 M36 58 H64 M40 70 H60" stroke="#c8961a" stroke-width="2"/>
    <path d="M50 88 C30 80 22 58 26 40 C34 56 40 70 50 88 Z M50 88 C70 80 78 58 74 40 C66 56 60 70 50 88 Z" fill="#4caf50" stroke="#1b5e20" stroke-width="2.5" stroke-linejoin="round"/>`),
  pretzel: svg(`<path d="M50 74 C20 92 8 52 30 36 C46 24 62 46 50 58 C38 46 54 24 70 36 C92 52 80 92 50 74 Z" fill="none" stroke="#2a1a0a" stroke-width="16" stroke-linejoin="round"/>
    <path d="M50 74 C20 92 8 52 30 36 C46 24 62 46 50 58 C38 46 54 24 70 36 C92 52 80 92 50 74 Z" fill="none" stroke="#9a5a1c" stroke-width="10" stroke-linejoin="round"/>
    <circle cx="28" cy="52" r="1.8" fill="#fff"/><circle cx="70" cy="46" r="1.8" fill="#fff"/><circle cx="52" cy="80" r="1.8" fill="#fff"/>`),
  soda: svg(`<path d="M28 30 H72 L66 88 H34 Z" fill="#c62828" ${O}/><rect x="24" y="24" width="52" height="8" rx="3" fill="#f5efe4" ${O}/>
    <path d="M56 24 L64 8" stroke="#2a1a0a" stroke-width="5" stroke-linecap="round"/><path d="M56 24 L64 8" stroke="#f5efe4" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M36 48 H64 L62 66 H38 Z" fill="#f5efe4" stroke="#2a1a0a" stroke-width="2"/>`),
  // Prospector's Gold
  dynamite: svg(`<g ${O}><rect x="24" y="22" width="16" height="46" rx="3" fill="#c62828"/><rect x="42" y="18" width="16" height="50" rx="3" fill="#c62828"/><rect x="60" y="22" width="16" height="46" rx="3" fill="#c62828"/></g>
    <rect x="22" y="40" width="56" height="8" fill="#2a1a0a"/><path d="M50 18 Q52 8 60 8" fill="none" stroke="#2a1a0a" stroke-width="3"/><circle cx="61" cy="8" r="3" fill="#f2c230"/>${wildBand('#1f1f1f')}`),
  bag: svg(`<path d="M38 26 L32 14 H68 L62 26 Z" fill="#c8a36a" ${O}/><path d="M38 26 C14 40 14 88 50 88 C86 88 86 40 62 26 Z" fill="#c8a36a" ${O}/>
    <rect x="36" y="24" width="28" height="6" rx="2" fill="#7a5a2a" stroke="#2a1a0a" stroke-width="2"/>
    <text x="50" y="74" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="32" fill="#2f5d1e">$</text>`),
  crown2: crown,
  nugget: svg(`<path d="M20 60 L30 34 L52 24 L74 32 L84 56 L70 76 L40 78 Z" fill="#e3b23c" ${O}/>
    <path d="M30 34 L46 50 L52 24 M46 50 L74 32 M46 50 L40 78 M46 50 L84 56" stroke="#a37f0e" stroke-width="2" fill="none"/><path d="M34 40 L44 48" stroke="#fff6c8" stroke-width="3" stroke-linecap="round"/>`),
  pickaxe: svg(`<path d="M28 84 L64 30" stroke="#2a1a0a" stroke-width="11" stroke-linecap="round"/><path d="M28 84 L64 30" stroke="#9a5a1c" stroke-width="6" stroke-linecap="round"/>
    <path d="M30 26 Q58 10 86 34 Q60 24 40 34 Z" fill="#9ca3af" ${O}/>`),
  lantern: svg(`<path d="M40 16 Q50 6 60 16" fill="none" stroke="#2a1a0a" stroke-width="3"/><rect x="34" y="16" width="32" height="8" rx="2" fill="#4a4a4a" ${O}/>
    <path d="M32 24 H68 L64 74 H36 Z" fill="#f2c230" ${O}/><path d="M50 36 q-7 12 0 20 q7 -8 0 -20z" fill="#e85d1c"/>
    <path d="M42 24 V74 M58 24 V74" stroke="#2a1a0a" stroke-width="2.5"/><rect x="30" y="74" width="40" height="10" rx="2" fill="#4a4a4a" ${O}/>`),
  boot: svg(`<path d="M30 12 H58 L60 58 Q86 60 86 78 V86 H20 V70 Q28 60 28 40 Z" fill="#8a4a1c" ${O}/>
    <path d="M30 22 H58 M20 78 H86" stroke="#5a2d12" stroke-width="3"/><path d="M36 34 Q44 40 52 34" fill="none" stroke="#c8961a" stroke-width="2.5"/>`),
  cactus: svg(`<path d="M42 88 V22 Q50 10 58 22 V88 Z" fill="#3f8f3a" ${O}/><path d="M42 58 H30 Q22 58 22 48 V34 Q28 28 34 34 V48 H42" fill="#3f8f3a" ${O}/>
    <path d="M58 48 H68 V30 Q74 24 80 30 V46 Q80 58 70 58 H58" fill="#3f8f3a" ${O}/><path d="M50 26 V84" stroke="#2c6a28" stroke-width="2"/><rect x="30" y="86" width="40" height="6" rx="2" fill="#c8a36a" stroke="#2a1a0a" stroke-width="2"/>`),
  horseshoe: svg(`<path d="M28 86 L22 46 Q22 14 50 14 Q78 14 78 46 L72 86 H58 L62 48 Q62 30 50 30 Q38 30 38 48 L42 86 Z" fill="#9ca3af" ${O}/>
    ${[[27, 60], [26, 44], [33, 26], [73, 60], [74, 44], [67, 26]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5" fill="#2a1a0a"/>`).join('')}`),
  // Neon 7s
  x3: mult(3),
  x2: mult(2),
  seven: svg(`<text x="50" y="84" text-anchor="middle" font-family="Oswald,Impact,sans-serif" font-weight="700" font-size="84" fill="#c62828" stroke="#2a1a0a" stroke-width="3" paint-order="stroke">7</text>`),
  bar3: bar(3),
  bar2: bar(2),
  bar1: bar(1),
  cherry: svg(`<path d="M34 64 Q40 34 62 16 M66 60 Q62 36 62 16" fill="none" stroke="#2f5d1e" stroke-width="4" stroke-linecap="round"/>
    <path d="M62 16 Q78 12 84 22 Q72 26 62 16 Z" fill="#4caf50" stroke="#1b5e20" stroke-width="2"/>
    <circle cx="32" cy="70" r="16" fill="#c62828" ${O}/><circle cx="66" cy="66" r="16" fill="#c62828" ${O}/>
    <circle cx="27" cy="64" r="4" fill="#fff" opacity=".7"/><circle cx="61" cy="60" r="4" fill="#fff" opacity=".7"/>`),
  blank: '',
};
REEL_ART.crown = crown;
delete REEL_ART.crown2;

/** The picture for a machine's symbol (falls back to the machine's own art). */
export const reelArt = (m, s) => (s in REEL_ART ? REEL_ART[s] : (m.symbols[s] ? m.symbols[s].art : ''));
