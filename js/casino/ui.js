// js/casino/ui.js: small shared pieces for the casino games.
//
// betInput(el, casino, opts) renders the bet picker every game uses: a number
// box plus chip buttons that add to it, "Clear" and "Max". The value is only a
// suggestion to the server; casino_take_bet() in Postgres is what actually
// refuses a bet the wallet can't cover, or one over the 50,000 max outside the
// High Roller Room. The max is shown under every bet picker (.cbet-cap).
// In the $10 Million Club there are no chips: the picker builds the bet out of
// diamonds, gold bars, watches, keys, island deeds and superyachts (tenmItems.js),
// smallest bet one diamond (100,000), no max.
// The box remembers the bet the player chose and, whenever the balance moves
// (a loss, a broke reload, a club reload, page load), shows the most of it they
// can afford: min(chosen, balance, the room's max). Under the table minimum it
// shows the minimum (the room's own message explains). step: bets that must be
// a multiple (video poker coins, video slot lines) round down to one.
import { ITEMS, ITEM_SVG, TENM_MIN } from './tenmItems.js';

const CSS = `
/* Two fixed rows (amount + Clear/Max, then the chips) so nothing is ever left alone on a wrapped line. */
.cbet{display:flex;flex-direction:column;align-items:center;gap:.4rem}
.cbet-top,.cbet-chips{display:flex;flex-wrap:nowrap;align-items:center;justify-content:center;gap:.4rem;max-width:100%}
.cbet-label{font:600 .75rem/1 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#9ca3af}
.cbet-input{width:7.5rem;min-height:44px;background:#0a0b0d;border:1px solid rgba(218,165,32,.45);color:var(--cfp-ivory,#f5f0e0);
  font:600 1.05rem 'Oswald',sans-serif;text-align:center;border-radius:.5rem;padding:.3rem .5rem}
.cbet-input:focus{outline:2px solid var(--cfp-gold-2,#F0C75E);outline-offset:1px}
.cbet-chip{min-width:44px;min-height:44px;border-radius:999px;border:2px dashed rgba(255,255,255,.55);
  font:700 .8rem 'Oswald',sans-serif;color:#fff;cursor:pointer;padding:0 .55rem;box-shadow:0 2px 0 rgba(0,0,0,.4)}
.cbet-chip:active{transform:translateY(1px)}
.cbet-chip[data-v="10"]{background:#1d4ed8}.cbet-chip[data-v="50"]{background:#b91c1c}
.cbet-chip[data-v="100"]{background:#111;border-color:var(--cfp-gold,#DAA520)}
.cbet-chip[data-v="500"]{background:#6d28d9}.cbet-chip[data-v="1000"]{background:#a16207}
/* Vegas / Evil high-roller chips: the same house colors as the table stacks (live.js DENOMS) */
.cbet-chip[data-v="5000"]{background:#9a3412}.cbet-chip[data-v="10000"]{background:#4338ca}
.cbet-chip[data-v="25000"]{background:#db2777}.cbet-chip[data-v="100000"]{background:#0284c7;border-color:#e0f2fe}
.cbet-chip[data-v="250000"]{background:#c2410c;border-color:var(--cfp-gold,#DAA520)}
.cbet-mini{min-height:44px;padding:0 .7rem;border-radius:.5rem;background:transparent;border:1px solid rgba(255,255,255,.2);
  color:#d1d5db;font:600 .75rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.cbet :disabled{opacity:.45;cursor:not-allowed}
.cbet-cap{font:600 .68rem/1 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#9ca3af}
.cbet-input.cbet-flash{outline:2px solid #f87171;outline-offset:1px;color:#fca5a5}
.cbet-items{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.35rem;width:min(100%,21rem)}
.cbet-item{display:flex;align-items:center;gap:.3rem;min-height:44px;padding:.2rem .45rem;border-radius:.6rem;cursor:pointer;color:#fff7d6;
  font:700 .74rem/1.05 'Oswald',sans-serif;letter-spacing:.04em;text-align:left;border:1px solid rgba(255,242,184,.55);
  background:linear-gradient(160deg,rgba(255,247,214,.16),rgba(0,0,0,.35));box-shadow:inset 0 0 0 1px rgba(0,0,0,.4),0 2px 0 rgba(0,0,0,.4)}
.cbet-item i{flex:0 0 26px;height:26px;display:block}
.cbet-item small{display:block;font-weight:600;font-size:.62rem;color:#e7d9b8;letter-spacing:.06em}
.cbet-item:active{transform:translateY(1px)}
/* iPhone portrait: two tight rows so the game above and its Deal / Spin still fit one screen */
@media (max-width:480px){
  .cbet{gap:.25rem}
  .cbet-top,.cbet-chips{gap:.25rem}
  .cbet-label{display:none}
  .cbet-input{width:5.6rem;min-height:38px;font-size:1rem;padding:.2rem .3rem}
  .cbet-mini{min-height:38px;padding:0 .5rem;font-size:.7rem;letter-spacing:.06em}
  .cbet-chip{min-width:40px;min-height:38px;padding:0 .4rem;font-size:.74rem}
  .cbet-chip[data-v="100000"],.cbet-chip[data-v="250000"]{padding:0 .25rem;font-size:.68rem}   /* +100K fits the slot cabinet */
  .cz-vegas .cbet-chips,.cz-evil .cbet-chips{gap:.15rem}
  .cbet-cap{font-size:.58rem}
}
`;

function injectOnce() {
  if (document.getElementById('casino-ui-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-ui-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// The chip row per room. Vegas and Evil are high rollers (5,000 table minimum,
// no max, wallets 100,000+), so their chips go up to match; the main floor and
// the High Roller Room keep the small set. The $10M Club has items, not chips.
export const CHIP_SETS = {
  main: [10, 50, 100, 500, 1000],
  vegas: [1000, 5000, 10000, 25000, 100000],
  evil: [5000, 10000, 25000, 100000, 250000],
};
export const roomChips = room => CHIP_SETS[room] || CHIP_SETS.main;
export const chipLabel = v => `+${v >= 1000 ? `${v / 1000}K` : v}`;
const chipButtons = room => roomChips(room).map(v =>
  `<button type="button" class="cbet-chip" data-v="${v}" aria-label="Add ${fmt(v)}">${chipLabel(v)}</button>`).join('');

/** Pure: what the bet box shows after the balance moves. The chosen bet, cut to
 *  what's affordable (balance and the room's max, down to a multiple of step);
 *  under the table minimum, the minimum. */
export function fitBet({ wanted, balance, cap = Infinity, min = 1, step = 1 }) {
  let top = Math.min(cap, Math.floor(Number(balance) || 0));
  if (top !== Infinity) top = Math.floor(top / step) * step;
  return top < min ? min : Math.max(Math.min(Math.floor(Number(wanted) || 0), top), min);
}
const CAP = 50000;                 // casino_take_bet's max outside the High Roller Room

export function betInput(el, casino, { min = 1, initial = 100, testid = 'bet', noCap = false, step = 1, rebet = true } = {}) {
  const capNow = () => (casino.maxBet ? casino.maxBet() : CAP);   // Infinity in the High Roller Room
  const club = casino.room && casino.room() === 'tenm';
  // the line under the chips names the room you're in (Vegas used to read "High Roller Room");
  // vegas.js repaints it with the room's odds on its next update
  const capText = () => {
    const room = casino.room ? casino.room() : 'main', lo = casino.minBet ? casino.minBet() : 1;
    if (room === 'vegas' || room === 'evil') return `${room === 'vegas' ? 'Vegas' : "Evil Picky's"}: ${fmt(lo)} minimum, no max bet`;
    return capNow() === Infinity ? 'High Roller Room: no max bet' : `Max bet ${fmt(capNow())}`;
  };
  let chipRoom = casino.room ? casino.room() : 'main';
  if (club) { min = Math.max(min, TENM_MIN); initial = Math.max(initial, TENM_MIN); }
  initial = Math.max(initial, casino.minBet ? casino.minBet() : 1);   // Vegas / Evil: the table minimum
  injectOnce();
  el.innerHTML = `
    <div class="cbet">
      <div class="cbet-top">
        <span class="cbet-label">Bet</span>
        <input class="cbet-input" type="number" inputmode="numeric" min="${min}" step="1"
               value="${initial}" aria-label="Bet amount" data-testid="${testid}-amount">
        ${rebet ? `<button type="button" class="cbet-mini" data-act="rebet" data-testid="${testid}-rebet" title="Same as your last bet">Rebet</button>
        <button type="button" class="cbet-mini" data-act="double" data-testid="${testid}-double" title="Double your last bet">2x</button>` : ''}
        ${!rebet || club ? '<button type="button" class="cbet-mini" data-act="clear">Clear</button>' : ''}
        <button type="button" class="cbet-mini" data-act="max" data-testid="${testid}-max">Max</button>
      </div>
      ${club ? `<div class="cbet-items" data-testid="${testid}-items">
        ${ITEMS.map(it => `<button type="button" class="cbet-chip cbet-item" data-v="${it.value}" aria-label="Add a ${it.one} (${fmt(it.value)})"><i>${ITEM_SVG[it.key]}</i><span>${it.one}<small>${it.short}</small></span></button>`).join('')}
      </div>` : `<div class="cbet-chips">
        ${chipButtons(chipRoom)}
        ${rebet ? '<button type="button" class="cbet-mini" data-act="clear">Clear</button>' : ''}
      </div>`}
      ${noCap ? '' : `<div class="cbet-cap" data-testid="${testid}-cap">${club ? 'The $10 Million Club: no max bet, one diamond minimum' : capText()}</div>`}
    </div>`;
  const input = el.querySelector('input');
  const stepNow = () => Math.max(1, Math.floor(Number(typeof step === 'function' ? step() : step) || 1));
  const maxBet = () => {
    const top = Math.min(noCap ? Infinity : capNow(), Math.floor(casino.balance() || 0));
    return top === Infinity ? top : Math.floor(top / stepNow()) * stepNow();
  };
  // the room's table minimum can change while the box is up (walking into Vegas)
  const minNow = () => Math.max(min, casino.minBet ? casino.minBet() : 1);
  const clamp = n => {
    n = Math.floor(Number(n) || 0);
    const top = maxBet();
    return Math.max(Math.min(n, top), Math.min(minNow(), top));
  };
  // A typed bet over the max is cut down where the player can see it, and the
  // tap that blurred the box (usually Spin / Deal) is swallowed once, so a typo
  // never quietly bets the whole wallet. The next tap bets the shown amount.
  let holdUntil = 0;
  document.addEventListener('click', e => {
    if (Date.now() >= holdUntil || !el.isConnected || el.contains(e.target)) return;
    const scope = el.closest('[data-sub-panel], .cz-panel') || el.parentElement;
    if (!scope?.contains(e.target) || !e.target.closest?.('button,[role="button"]')) return;
    holdUntil = 0;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  let wanted = Math.floor(Number(initial) || 0);   // the bet the player chose
  // After Clear the box shows the table minimum, but the next chip starts the
  // stack from zero: in Vegas Clear then +25K bets 25,000, not 30,000.
  let cleared = false;
  const choose = v => { wanted = v; input.value = v; cleared = false; };
  // the balance moved: never leave a bet up that the wallet can't cover
  function fit() {
    if (!input.isConnected || casino.balance() == null || document.activeElement === input) return;   // never under their thumb; change clamps it
    input.value = fitBet({ wanted, balance: casino.balance(), cap: noCap ? Infinity : capNow(), min: minNow(), step: stepNow() });
  }
  document.addEventListener('casino:balance', fit);
  fit();
  const wireChips = () => el.querySelectorAll('.cbet-chip').forEach(b => b.addEventListener('click', () => {
    choose(clamp((cleared ? 0 : Number(input.value || 0)) + Number(b.dataset.v)));
  }));
  wireChips();
  // the room is known (or changes) after the box is drawn: swap in that room's chips
  if (!club) document.addEventListener('casino:room', () => {
    const room = casino.room();
    const row = el.querySelector('.cbet-chips');
    if (!row || !el.isConnected || roomChips(room) === roomChips(chipRoom)) return;
    chipRoom = room;
    row.querySelectorAll('.cbet-chip').forEach(b => b.remove());
    row.insertAdjacentHTML('afterbegin', chipButtons(room));
    row.querySelectorAll('.cbet-chip').forEach(b => { b.disabled = input.disabled; });
    wireChips();
  });
  el.querySelector('[data-act="clear"]').addEventListener('click', () => { choose(Math.min(minNow(), casino.balance())); cleared = true; });
  el.querySelector('[data-act="max"]').addEventListener('click', () => { choose(maxBet()); });
  // Rebet: the last bet placed here; 2x: double it. Both fit the wallet and the room.
  const lastKey = `cz-last-bet:${testid}`;
  let last = Math.floor(Number((() => { try { return localStorage.getItem(lastKey); } catch (e) { return 0; } })()) || 0);
  const fitNow = n => fitBet({ wanted: n, balance: casino.balance(), cap: noCap ? Infinity : capNow(), min: minNow(), step: stepNow() });
  el.querySelector('[data-act="rebet"]')?.addEventListener('click', () => {
    if (!last) { casino.toast?.('No last bet yet. Place one first.'); return; }
    choose(fitNow(last));
  });
  el.querySelector('[data-act="double"]')?.addEventListener('click', () => { choose(fitNow(2 * (last || Math.floor(Number(input.value) || 0)))); });
  input.addEventListener('change', () => {
    const raw = Math.floor(Number(input.value) || 0);
    const v = clamp(raw);
    choose(v);
    if (raw > v) {
      holdUntil = Date.now() + 1500;
      input.classList.add('cbet-flash');
      setTimeout(() => input.classList.remove('cbet-flash'), 1500);
      casino.toast?.(`Max bet here is ${fmt(v)}. Bet set to ${fmt(v)}; tap again to bet it.`);
    }
  });
  return {
    /** True for a moment after a typed bet was cut down to the max. */
    get held() { return Date.now() < holdUntil; },
    get value() { return Math.floor(Number(input.value) || 0); },
    set value(n) { choose(n); },
    /** The game took this bet: Rebet and 2x work from it. */
    placed(n) {
      last = Math.floor(Number(n) || 0);
      try { localStorage.setItem(lastKey, String(last)); } catch (e) { /* private mode */ }
    },
    disable(on) { el.querySelectorAll('input,button').forEach(x => { x.disabled = !!on; }); },
  };
}

export function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}
