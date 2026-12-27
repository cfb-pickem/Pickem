// js/casino/rank.js: what floor somebody belongs to, and how their name looks because of it (docs/casino.md, "Picky Tower").
//
// ONE LOOK PER TIER, defined here and nowhere else. Put data-tier="vegas|tenm|club100" on anything and it gets the tier's
// colors: --tier (the metal), --tier-hi (its bright edge), --tier-lo (its dark edge), --tier-ink (text on the metal).
//   vegas    100 thousand: a brass outline
//   tenm     10 million: a solid gold plate
//   club100  100 million: a solid platinum plate with a double edge
// plate(name) is that name wherever other people see it: the board, who's here, seats at a shared table. Next to it go the
// prizes they own (prizes.js). Nobody is ranked until loadRanks() has answered with the tower on, so off = plain names.
export const TIERS = {
  vegas: { name: 'Vegas', at: 100000, short: '100K' },
  tenm: { name: 'The $10 Million Club', at: 10000000, short: '10M' },
  club100: { name: 'The $100 Million Club', at: 100000000, short: '100M' },
};
const CSS = `
[data-tier="vegas"]{--tier:#c9a24a;--tier-hi:#dfbd6e;--tier-lo:#6d5520;--tier-ink:#efe8d6}
[data-tier="tenm"]{--tier:#e3c067;--tier-hi:#fff0bd;--tier-lo:#8f6a1d;--tier-ink:#17110a}
[data-tier="club100"]{--tier:#c9d3dc;--tier-hi:#ffffff;--tier-lo:#73808c;--tier-ink:#0c0f12}
.rk-plate{display:inline-flex;align-items:center;max-width:100%;vertical-align:middle;border-radius:3px;padding:.12em .5em .1em;font:600 .92em/1.25 'Oswald',sans-serif;letter-spacing:.05em;
  text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--tier-ink);border:1px solid var(--tier)}
.rk-plate[data-tier="tenm"]{border-color:var(--tier-lo);background:linear-gradient(178deg,var(--tier-hi) 0 6%,var(--tier) 34%,#c79b3b 62%,#e9cf86 100%);box-shadow:inset 0 0 0 1px rgba(255,246,214,.55),0 1px 2px rgba(0,0,0,.5);text-shadow:0 1px 0 rgba(255,246,214,.55)}
.rk-plate[data-tier="club100"]{border-color:#fff;background:linear-gradient(178deg,#fff 0 8%,var(--tier) 40%,#93a0ac 66%,#e9eef2 100%);box-shadow:inset 0 0 0 1px #0c0f12,inset 0 0 0 2px #fff,0 1px 3px rgba(0,0,0,.6);padding:.2em .6em .18em;text-shadow:0 1px 0 rgba(255,255,255,.7)}
.rk-own{display:inline-flex;vertical-align:middle;margin-left:.2em}
.rk-own img{max-width:none;width:1.7em;height:1.7em;margin:-.3em 0;object-fit:contain}
`;
function css() {
  if (typeof document === 'undefined' || document.getElementById('casino-rank-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-rank-css'; s.textContent = CSS;
  document.head.appendChild(s);
}
css();

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const st = { view: null, by: new Map(), busy: null };
/** The last casino_prizes() answer, or null. */
export const ranks = () => st.view;
/** A hand at my own blackjack table is waiting for me: nothing of ours goes over it (the till doesn't hold those, they have no clock). */
export const midHand = () => [...document.querySelectorAll('[data-testid="bj-stand"],[data-testid="bj-no-insurance"]')].some(b => b.offsetWidth && !b.disabled);
/** Pure: name -> { floor, items } from a casino_prizes() answer. */
export function index(v) {
  const by = new Map();
  for (const p of (v?.tower && v.people) || []) by.set(p.name, { floor: p.floor, items: [] });
  for (const s of (v?.prizes && v.shelf) || []) {
    if (!s.owner) continue;
    if (!by.has(s.owner)) by.set(s.owner, { floor: null, items: [] });
    by.get(s.owner).items.push(s);
  }
  return by;
}
export function setRanks(v) {
  st.view = v; st.by = index(v);
  document.dispatchEvent(new CustomEvent('casino:ranks', { detail: v }));
  return v;
}
/** Ask again. Two asks at once share one request; a failure leaves names as they were. */
export function loadRanks(casino) {
  st.busy = st.busy || casino.rpc('casino_prizes').then(setRanks, () => st.view).finally(() => { st.busy = null; });
  return st.busy;
}
/** 'vegas' | 'tenm' | 'club100', or null for a plain name. */
export function tierOf(name) { const f = st.by.get(name)?.floor; return TIERS[f] ? f : null; }
export const itemImg = (item, small) => new URL(`../../img/prizes/${item}${small ? '-s' : ''}.webp`, import.meta.url).href;
/** The prizes somebody owns, as little pictures for right after their name. */
export function owned(name) {
  const it = st.by.get(name)?.items || [];
  return it.length ? `<span class="rk-own">${it.map(s => `<img src="${itemImg(s.item, true)}" alt="owns ${esc(s.name)}" title="${esc(s.name)}" loading="lazy">`).join('')}</span>` : '';
}
/** A name as other people see it (HTML). A plain, escaped name when there's nothing to show. */
export function plate(name, { items = true } = {}) {
  const t = tierOf(name);
  return (t ? `<span class="rk-plate" data-tier="${t}">${esc(name)}</span>` : esc(name)) + (items ? owned(name) : '');
}
