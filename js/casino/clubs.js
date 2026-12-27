// js/casino/clubs.js: the rooms where you bet things, not chips: the $10 Million Club (tenmItems.js) and the $100 Million Club, where a
// superyacht is pocket change. Every one of them is just a number to the server (casino_take_bet). ui.js builds the bet picker from here.
import { ITEMS, ITEM_SVG, TENM_MIN } from './tenmItems.js';

const g = inner => `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true">${inner}</svg>`;
const L = 'stroke="#23222b" stroke-width="1.300" stroke-linejoin="round" stroke-linecap="round"';
const TOP_SVG = {
  castle: g(`<path d="M5 35V15l2-2h1v3h2v-3h2v3h2v-3h1l2 2v5h8v-5l2-2h1v3h2v-3h2v3h2v-3h1l2 2v20z" fill="#e6e4ec" ${L}/><path d="M16 20v-9h2v2h1v-2h2v2h1v-2h2v9z" fill="#cfccd9" ${L}/>
    <path d="M17 35v-7a3 3 0 0 1 6 0v7z" fill="#3a2a52"/><path d="M9 21v4M31 21v4" stroke="#3a2a52" stroke-width="2.200" stroke-linecap="round"/><path d="M20 11V4l6 2-6 2" fill="#7b4bb3" ${L}/>`),
  stadium: g(`<path d="M3 18C3 8 37 8 37 18v7C37 35 3 35 3 25z" fill="#b9b6c6" ${L}/><ellipse cx="20" cy="18" rx="17" ry="8" fill="#dcd9e6" ${L}/><ellipse cx="20" cy="19" rx="10.500" ry="4.300" fill="#3c8c55" ${L}/>
    <path d="M20 14.800v8.400M15 15.500v7M25 15.500v7" stroke="#e9f3ea" stroke-width="1"/><path d="M6 25v4M12 28v4M20 29v4M28 28v4M34 25v4" stroke="#5f5a75" stroke-width="1.500"/><path d="M4 13V5M36 13V5" ${L}/><path d="M1.500 4h5v3h-5zM33.500 4h5v3h-5z" fill="#fff6cf" ${L}/>`),
  rocket: g(`<path d="M14 27l-5 7 7-2zM26 27l5 7-7-2z" fill="#7b4bb3" ${L}/><path d="M20 2c7 6 8 15 6 27H14C12 17 13 8 20 2z" fill="#f1eff6" ${L}/><path d="M20 2c3 2.500 5 5.500 6 9H14c1-3.500 3-6.500 6-9z" fill="#b3283c" ${L}/>
    <circle cx="20" cy="17" r="3.600" fill="#7fc3ea" ${L}/><path d="M16 29q0 5 4 9 4-4 4-9z" fill="#f2a32c" ${L}/><path d="M18.300 29q0 3 1.700 5.500 1.700-2.500 1.700-5.500z" fill="#fff0b8"/>`),
  country: g(`<circle cx="20" cy="22" r="15" fill="#3f86b8" ${L}/><path d="M10 24q0-7 6-7 2-4 7-3 5-1 6 4 4 2 2 7-3 1-4 5-5 4-10 1-7 1-7-7z" fill="#63a862" ${L}/>
    <path d="M20 22V3" stroke="#23222b" stroke-width="1.600" stroke-linecap="round"/><path d="M20 3h13l-3 3.500 3 3.500H20z" fill="#7b4bb3" ${L}/><path d="M24.500 4.800l.7 1.300 1.500.2-1.100 1 .3 1.500-1.400-.7-1.300.7.200-1.500-1-1 1.400-.2z" fill="#f4e3a6"/>`),
  conference: g(`<path d="M11 6h18v9c0 7-4 11-9 11s-9-4-9-11z" fill="#d9d6e3" ${L}/><path d="M11 9H5c0 7 3 10 7 10M29 9h6c0 7-3 10-7 10" fill="none" ${L}/><path d="M17.500 26h5v4h-5z" fill="#b9b6c6" ${L}/><path d="M11 30h18v6H11z" fill="#3a2a52" ${L}/>
    <ellipse cx="20" cy="14" rx="6" ry="3.600" transform="rotate(-24 20 14)" fill="#8B4A1C" ${L}/><path d="M17.600 15l4.800-2.200M18.900 13.200l1 2.100M20.800 12.300l1 2.100" stroke="#f5efe4" stroke-width="1" stroke-linecap="round"/>`),
  moon: g(`<circle cx="20" cy="20" r="16" fill="#ece9f2" ${L}/><path d="M20 4a16 16 0 0 1 0 32 21 21 0 0 0 0-32z" fill="#c9c5d6"/><circle cx="13" cy="14" r="3.600" fill="#d3cfdf" ${L}/><circle cx="15" cy="26" r="4.600" fill="#d3cfdf" ${L}/><circle cx="24" cy="18" r="2.200" fill="#bdb8cc" ${L}/>
    <path d="M27 34V22" stroke="#23222b" stroke-width="1.500" stroke-linecap="round"/><path d="M27 22h10v6H27z" fill="#8B4A1C" ${L}/><path d="M30 25h4M31 24v2M33 24v2" stroke="#f5efe4" stroke-width=".9"/>`),
};
const TOP = [
  { key: 'castle', value: 1000000, one: 'castle', many: 'castles', short: '1M' },
  { key: 'stadium', value: 5000000, one: 'stadium', many: 'stadiums', short: '5M' },
  { key: 'rocket', value: 10000000, one: 'space program', many: 'space programs', short: '10M' },
  { key: 'country', value: 25000000, one: 'small country', many: 'small countries', short: '25M' },
  { key: 'conference', value: 50000000, one: 'football conference', many: 'football conferences', short: '50M' },
  { key: 'moon', value: 100000000, one: 'moon', many: 'moons', short: '100M' },
];

/** room key -> what's bet in there, its smallest bet and the line under the picker. */
export const CLUBS = {
  tenm: { items: ITEMS, svg: ITEM_SVG, min: TENM_MIN, cap: 'The $10 Million Club: no max bet, one diamond minimum' },
  club100: { items: TOP, svg: TOP_SVG, min: 1000000, cap: 'The $100 Million Club: no max bet, one castle minimum' },
};
/** Pure: "1 moon + 2 small countries and change" (the biggest few; only the biggest once there are a hundred of those). */
export function worth(room, n, most = 3) {
  let left = Math.max(0, Math.floor(Number(n) || 0));
  const parts = [];
  for (const it of [...CLUBS[room].items].reverse()) {
    const k = Math.floor(left / it.value);
    if (k > 0) { parts.push(`${k.toLocaleString('en-US')} ${k === 1 ? it.one : it.many}`); left -= k * it.value; }
  }
  if (n >= CLUBS[room].items.at(-1).value * 100) return parts[0];
  return parts.length ? parts.slice(0, most).join(' + ') + (parts.length > most || left > 0 ? ' and change' : '') : `not even one ${CLUBS[room].items[0].one}`;
}

/** The balance in things: under it on a wide screen, a line of its own across the bar on a phone (tenm.js has the rows), where it's
 *  as many things as fit on one line. say(most) = the words with at most that many things. */
let again = null, watched = null, eyes = null;
export function showTerms(t, say) {
  const phone = matchMedia('(max-width:480px)').matches;
  const home = document.querySelector(phone ? '#cz-casino .cz-hero' : '#cz-casino .cz-bal');
  if (home && t.parentNode !== home) { if (phone) home.append(t); else document.getElementById('cz-balance').after(t); }
  for (let most = 3; most > 0; most--) {
    t.textContent = say(most);
    if (!phone || t.scrollWidth <= t.clientWidth) break;
  }
  const first = !again;
  again = () => { if (t.isConnected) showTerms(t, say); };
  if (first) { addEventListener('resize', () => again()); document.fonts?.addEventListener?.('loadingdone', () => again()); }   // measured in the stand-in font: once more in its own
  if (watched !== t) { watched = t; eyes?.disconnect(); eyes = new ResizeObserver(() => again()); eyes.observe(t); }   // the casino wasn't on screen yet, or the bar changed
}
