// js/casino/tenmItems.js: the $10 Million Club's bet denominations. No chips in
// the Club: you bet with things. Each one is real Picky Bucks on the server
// (casino_take_bet only ever sees the number). Shared by ui.js (the bet picker)
// and tenm.js (the room, the balance in Club terms, the pour on a win).

const g = (inner, vb = '0 0 40 40') => `<svg viewBox="${vb}" width="100%" height="100%" aria-hidden="true">${inner}</svg>`;

export const ITEM_SVG = {
  diamond: g(`<defs><linearGradient id="tiD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#bfe6ff"/><stop offset="1" stop-color="#7cc4f5"/></linearGradient></defs>
    <path d="M8 14 L14 6 L26 6 L32 14 L20 34 Z" fill="url(#tiD)" stroke="#e0f2fe" stroke-width="1.2"/><path d="M8 14 L32 14 M14 6 L18 14 L20 34 M26 6 L22 14 L20 34" fill="none" stroke="#7cc4f5" stroke-width="1"/>`),
  bar: g(`<defs><linearGradient id="tiG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff2b8"/><stop offset=".5" stop-color="#e0b44a"/><stop offset="1" stop-color="#8a5d14"/></linearGradient></defs>
    <path d="M6 30 L11 14 L29 14 L34 30 Z" fill="url(#tiG)" stroke="#7a5212" stroke-width="1.2"/><path d="M11 14 L14 18 L26 18 L29 14 M14 18 L10 30 M26 18 L30 30" fill="none" stroke="#fff7d6" stroke-width=".8" opacity=".8"/>`),
  watch: g(`<rect x="15" y="2" width="10" height="36" rx="3" fill="#b8892b"/><circle cx="20" cy="20" r="11" fill="#e0b44a" stroke="#7a5212" stroke-width="1.5"/>
    <circle cx="20" cy="20" r="8" fill="#0f3d2e"/><path d="M20 20 L20 14 M20 20 L24 22" stroke="#fff7d6" stroke-width="1.5" stroke-linecap="round"/>`),
  key: g(`<rect x="4" y="12" width="16" height="16" rx="5" fill="#b91c1c" stroke="#7f1d1d"/><path d="M12 16 L12 24 M9 20 L15 20" stroke="#facc15" stroke-width="2"/>
    <path d="M20 20 L36 20 L36 24 M30 20 L30 24" fill="none" stroke="#d1d5db" stroke-width="3" stroke-linecap="round"/>`),
  deed: g(`<rect x="6" y="6" width="28" height="28" rx="3" fill="#f5ecd9" stroke="#a16207"/><path d="M10 28 Q20 24 30 28" fill="none" stroke="#38bdf8" stroke-width="2"/>
    <path d="M20 26 Q19 18 22 12" fill="none" stroke="#7c5a3a" stroke-width="2"/><path d="M22 12 Q16 10 13 13 M22 12 Q27 9 29 13 M22 12 Q22 7 25 7" fill="none" stroke="#16a34a" stroke-width="2"/>
    <circle cx="28" cy="10" r="2" fill="#facc15"/>`),
  // a tub of popcorn
  amc: g(`<g fill="#fde68a" stroke="#d9a520" stroke-width=".8"><circle cx="11" cy="14" r="4.5"/><circle cx="29" cy="14" r="4.5"/><circle cx="17" cy="9" r="5"/><circle cx="24" cy="9" r="5"/><circle cx="20" cy="14" r="5"/></g>
    <path d="M8 16 L32 16 L28.5 37 L11.5 37 Z" fill="#f8fafc" stroke="#991b1b" stroke-width="1.2"/><path d="M12.8 16 L17.6 16 L18.4 37 L15 37 Z M22.4 16 L27.2 16 L25 37 L21.6 37 Z" fill="#dc2626"/>`),
  yacht: g(`<path d="M3 24 L37 24 L32 32 L8 32 Z" fill="#f8fafc" stroke="#94a3b8"/><path d="M10 24 L12 17 L28 17 L31 24 Z" fill="#e2e8f0" stroke="#94a3b8"/>
    <path d="M14 17 L16 12 L25 12 L26 17 Z" fill="#cbd5e1"/><path d="M13 21 L28 21" stroke="#0ea5e9" stroke-width="2"/><path d="M2 35 Q8 33 14 35 Q20 37 26 35 Q32 33 38 35" fill="none" stroke="#38bdf8" stroke-width="1.5"/>`),
};

// Smallest first. one/many name the thing in the balance line, chip on its button (one, when there's no chip).
export const ITEMS = [
  { key: 'diamond', value: 100000, one: 'diamond', many: 'diamonds', short: '100K' },
  { key: 'bar', value: 250000, one: 'gold bar', many: 'gold bars', short: '250K' },
  { key: 'watch', value: 500000, one: 'gold watch', many: 'gold watches', short: '500K' },
  { key: 'key', value: 1000000, one: 'supercar key', many: 'supercar keys', short: '1M' },
  { key: 'amc', value: 2500000, one: 'AMC share', many: 'AMC shares', chip: 'AMC shares', short: '2.5M' },   // a joke with a fixed value: no live price, ever
  { key: 'deed', value: 5000000, one: 'private island deed', many: 'private island deeds', chip: 'island deed', short: '5M' },
  { key: 'yacht', value: 10000000, one: 'superyacht', many: 'superyachts', short: '10M' },
];

export const TENM_MIN = 100000;

// "1 superyacht + 4 supercar keys + 1 gold bar" (the biggest three, then "and change"; fewer on a narrow bar).
export function clubTerms(n, most = 3) {
  let left = Math.max(0, Math.floor(Number(n) || 0));
  const parts = [];
  for (const it of [...ITEMS].reverse()) {
    const k = Math.floor(left / it.value);
    if (k > 0) { parts.push(`${k.toLocaleString('en-US')} ${k === 1 ? it.one : it.many}`); left -= k * it.value; }
  }
  if (!parts.length) return 'not even one diamond';
  return parts.slice(0, most).join(' + ') + (parts.length > most || left > 0 ? ' and change' : '');
}
