// js/casino/ui.js: small shared pieces for the casino games.
//
// betInput(el, casino, opts) renders the bet picker every game uses: a number
// box plus chip buttons that add to it, "Clear" and "Max". The value is only a
// suggestion to the server; casino_take_bet() in Postgres is what actually
// refuses a bet the wallet can't cover, or one over the 50,000 max outside the
// High Roller Room. The max is shown under every bet picker (.cbet-cap).
// In the $10 Million Club there are no chips: the picker builds the bet out of
// diamonds, gold bars, watches, keys, AMC shares, island deeds and superyachts (tenmItems.js),
// smallest bet one diamond (100,000), no max.
// The box remembers the bet the player chose and, whenever the balance moves
// (a loss, a broke reload, a club reload, page load), shows the most of it they
// can afford: min(chosen, balance, the room's max). Under the table minimum it
// shows the minimum (the room's own message explains). step: bets that must be
// a multiple (video poker coins, video slot lines) round down to one.
import { CLUBS } from './clubs.js';

const CSS = `
/* Two fixed rows (amount + Clear/Max, then the chips) so nothing is ever left alone on a wrapped line. */
.cbet{display:flex;flex-direction:column;align-items:center;gap:.4rem}
.cbet-top,.cbet-chips{display:flex;flex-wrap:nowrap;align-items:center;justify-content:center;gap:.4rem;max-width:100%}
.cbet-label{font:500 .72rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cbet-input{width:7.5rem;min-height:44px;background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-ivory,#efe8d6);
  font:500 1.05rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;text-align:center;border-radius:var(--cz-r-sm,6px);padding:.3rem .5rem}
.cbet-input:focus{outline:2px solid var(--cz-brass,#c9a24a);outline-offset:1px}
/* Chips are the house set (the same colors as the table stacks in live.js): solid body, edge spots. */
.cbet-chip{min-width:44px;min-height:44px;border-radius:999px;border:3px dashed rgba(255,255,255,.7);
  font:600 .8rem 'Oswald',sans-serif;color:#fff;cursor:pointer;padding:0 .55rem}
.cbet-chip:active{transform:translateY(1px)}
.cbet-chip[data-v="10"]{background:#2a4f8f}.cbet-chip[data-v="50"]{background:#9c2b2b}
.cbet-chip[data-v="100"]{background:#17181a;border-color:var(--cz-brass,#c9a24a)}
.cbet-chip[data-v="500"]{background:#4f2c6e}.cbet-chip[data-v="1000"]{background:#b9892d;color:#1d1606;border-color:rgba(29,22,6,.55)}
/* Vegas / Evil high-roller chips */
.cbet-chip[data-v="5000"]{background:#7a3a1a}.cbet-chip[data-v="10000"]{background:#2f3a7a}
.cbet-chip[data-v="25000"]{background:#7d2142}.cbet-chip[data-v="100000"]{background:#1e5a78}
.cbet-chip[data-v="250000"]{background:#17181a;border-color:var(--cz-brass-hi,#dfbd6e)}
.cbet-mini{min-height:44px;padding:0 .7rem;border-radius:var(--cz-r-sm,6px);background:transparent;border:1px solid var(--cz-line,rgba(233,222,193,.14));
  color:var(--cz-ivory,#efe8d6);font:500 .74rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.cbet :disabled{opacity:.45;cursor:not-allowed}
.cbet-cap{font:500 .66rem/1 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cbet-input.cbet-flash{outline:2px solid var(--cz-loss,#e07b6e);outline-offset:1px;color:var(--cz-loss,#e07b6e)}
/* Two rows: three and three, or with seven things four and then the three big ones. The picture and the value on top, the name under them on one line. */
.cbet-items{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:.35rem;width:min(100%,21rem)}
.cbet-items .cbet-item{grid-column:span 4;display:grid;grid-template-columns:auto auto;grid-template-rows:22px auto;place-content:center;place-items:center;gap:1px .25rem;min-width:0;min-height:44px;padding:.1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;color:var(--cz-ivory,#efe8d6);
  font:500 .62rem/1.15 'Oswald',sans-serif;letter-spacing:0;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  background:var(--cz-panel-2,#1a201c)}
.cbet-items.is-seven .cbet-item:nth-child(-n+4){grid-column:span 3}
.cbet-item i{width:22px;height:22px;display:block}
.cbet-item small{font-size:.74rem;line-height:1;letter-spacing:.02em}
.cbet-item span{grid-column:1/-1;white-space:nowrap}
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
  .cbet-mini,.cbet-chip{position:relative}.cbet-mini::after,.cbet-chip::after{content:"";position:absolute;inset:-3px 0}
  .cbet-cap{font-size:.58rem}
  .cbet-items .cbet-item{min-height:38px;grid-template-rows:20px auto;row-gap:0}.cbet-item i{width:20px;height:20px}
}
@media (max-width:350px){
  .cbet-items{gap:.2rem}.cbet-items .cbet-item{font-size:.56rem;grid-template-rows:18px auto;column-gap:.15rem}
  .cbet-item i{width:18px;height:18px}.cbet-item small{font-size:.66rem;letter-spacing:0}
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
/** Pure: what a chip adds where bets go in steps (so much a line on a slot): whole steps, at least one,
 *  so every tap moves the bet and the label is what it adds. */
export const chipStep = (v, step = 1) => Math.max(1, Math.floor(v / step)) * step;
const chipButtons = (room, step) => roomChips(room).map(v => [v, chipStep(v, step)]).map(([v, add]) =>
  `<button type="button" class="cbet-chip" data-v="${v}" data-add="${add}" aria-label="Add ${fmt(add)}">${chipLabel(add)}</button>`).join('');

/** Pure: what the bet box shows after the balance moves. The chosen bet, cut to
 *  what's affordable (balance and the room's max, down to a multiple of step);
 *  under the table minimum, the minimum. */
export function fitBet({ wanted, balance, cap = Infinity, min = 1, step = 1 }) {
  let top = Math.min(cap, Math.floor(Number(balance) || 0));
  if (top !== Infinity) top = Math.floor(top / step) * step;
  return top < min ? min : Math.max(Math.min(Math.floor(Number(wanted) || 0), top), min);
}
const CAP = 50000;                 // casino_take_bet's max outside the High Roller Room

/** Pure: a bet that goes in whole steps (video poker: the coins). Down to a step, or up when that's under the minimum. */
export function snapBet(n, { step = 1, min = 1, top = Infinity } = {}) {
  const d = Math.floor(n / step) * step;
  return Math.min(d < Math.min(min, top) ? Math.ceil(min / step) * step : d, top);
}

export function betInput(el, casino, { min = 1, initial = 100, testid = 'bet', noCap = false, step = 1, rebet = true, max = 0, limits = null } = {}) {
  // limits: {room, min, max} of the table's host (casino_table_limits), instead of the room I'm in
  if (limits) casino = { ...casino, room: () => limits.room, minBet: () => limits.min, maxBet: () => limits.max ?? Infinity };
  // max: the game's own limits, the same in every room (hold'em): no room minimum, no Club items
  const capNow = () => max || (casino.maxBet ? casino.maxBet() : CAP);   // Infinity in the High Roller Room
  const club = !max && casino.room && CLUBS[casino.room()];
  // the line under the chips names the room you're in (Vegas used to read "High Roller Room");
  // vegas.js repaints it with the room's odds on its next update
  const capText = () => {
    const room = casino.room ? casino.room() : 'main', lo = casino.minBet ? casino.minBet() : 1;
    if (limits) return `Host's table: ${lo > 1 ? `${fmt(lo)} minimum, ` : ''}${limits.max ? `max bet ${fmt(limits.max)}` : 'no max bet'}`;
    if (room === 'vegas' || room === 'evil') return `${room === 'vegas' ? 'Vegas' : "Evil Picky's"}: ${fmt(lo)} minimum, no max bet`;
    return capNow() === Infinity ? 'High Roller Room: no max bet' : `Max bet ${fmt(capNow())}`;
  };
  const roomNow = () => (max || !casino.room ? 'main' : casino.room());
  let chipRoom = roomNow();
  const chipBy = typeof step === 'number' ? step : 1;   // video poker's step moves with the coins: plain chips there
  if (club) { min = Math.max(min, club.min); initial = Math.max(initial, club.min); }
  if (!max) initial = Math.max(initial, casino.minBet ? casino.minBet() : 1);   // Vegas / Evil: the table minimum
  injectOnce();
  el.innerHTML = `
    <div class="cbet">
      <div class="cbet-top">
        <span class="cbet-label">Bet</span>
        <input class="cbet-input" type="number" inputmode="numeric" min="${min}" step="1"${max || limits ? ' data-own' : ''}
               value="${initial}" aria-label="Bet amount" data-testid="${testid}-amount">
        ${rebet ? `<button type="button" class="cbet-mini" data-act="rebet" data-testid="${testid}-rebet" title="Same as your last bet">Rebet</button>
        <button type="button" class="cbet-mini" data-act="double" data-testid="${testid}-double" title="Double your last bet">2x</button>` : ''}
        ${!rebet || club ? '<button type="button" class="cbet-mini" data-act="clear">Clear</button>' : ''}
        <button type="button" class="cbet-mini" data-act="max" data-testid="${testid}-max">Max</button>
      </div>
      ${club ? `<div class="cbet-items${club.items.length > 6 ? ' is-seven' : ''}" data-testid="${testid}-items">
        ${club.items.map(it => `<button type="button" class="cbet-chip cbet-item" data-v="${it.value}" aria-label="Add 1 ${it.one} (${fmt(it.value)})"><i>${club.svg[it.key]}</i><small>${it.short}</small><span>${it.chip || it.one}</span></button>`).join('')}
      </div>` : `<div class="cbet-chips">
        ${chipButtons(chipRoom, chipBy)}
        ${rebet ? '<button type="button" class="cbet-mini" data-act="clear">Clear</button>' : ''}
      </div>`}
      ${noCap ? '' : `<div class="cbet-cap" data-testid="${testid}-cap">${club ? club.cap : capText()}</div>`}
    </div>`;
  const input = el.querySelector('input');
  if (limits) el.querySelector('.cbet-cap')?.setAttribute('data-own', '');   // vegas.js leaves it alone
  const stepNow = () => Math.max(1, Math.floor(Number(typeof step === 'function' ? step() : step) || 1));
  const maxBet = () => {
    const top = Math.min(noCap && !max ? Infinity : capNow(), Math.floor(casino.balance() || 0));
    return top === Infinity ? top : Math.floor(top / stepNow()) * stepNow();
  };
  // the room's table minimum can change while the box is up (walking into Vegas)
  const minNow = () => Math.max(min, !max && casino.minBet ? casino.minBet() : 1);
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
  const toStep = n => (typeof step === 'function' ? snapBet(n, { step: stepNow(), min: minNow(), top: maxBet() }) : n);
  const choose = v => { wanted = v; input.value = toStep(v); cleared = false; };
  // the balance moved: never leave a bet up that the wallet can't cover
  function fit() {
    if (!input.isConnected || casino.balance() == null || document.activeElement === input) return;   // never under their thumb; change clamps it
    input.value = toStep(fitBet({ wanted, balance: casino.balance(), cap: noCap && !max ? Infinity : capNow(), min: minNow(), step: stepNow() }));
  }
  document.addEventListener('casino:balance', fit);
  fit();
  const wireChips = () => el.querySelectorAll('.cbet-chip').forEach(b => b.addEventListener('click', () => {
    choose(clamp((cleared ? 0 : Number(input.value || 0)) + Number(b.dataset.add || b.dataset.v)));
  }));
  wireChips();
  // the room is known (or changes) after the box is drawn: swap in that room's chips
  if (!club) document.addEventListener('casino:room', () => {
    const room = roomNow();
    const row = el.querySelector('.cbet-chips');
    if (!row || !input.isConnected || roomChips(room) === roomChips(chipRoom)) return;
    chipRoom = room;
    row.querySelectorAll('.cbet-chip').forEach(b => b.remove());
    row.insertAdjacentHTML('afterbegin', chipButtons(room, chipBy));
    row.querySelectorAll('.cbet-chip').forEach(b => { b.disabled = input.disabled; });
    wireChips();
  });
  el.querySelector('[data-act="clear"]').addEventListener('click', () => { choose(Math.min(minNow(), casino.balance())); cleared = true; });
  el.querySelector('[data-act="max"]').addEventListener('click', () => { choose(maxBet()); });
  // Rebet: the last bet placed here; 2x: double it. Both fit the wallet and the room.
  const lastKey = `cz-last-bet:${testid}`;
  let last = Math.floor(Number((() => { try { return localStorage.getItem(lastKey); } catch (e) { return 0; } })()) || 0);
  const fitNow = n => fitBet({ wanted: n, balance: casino.balance(), cap: noCap && !max ? Infinity : capNow(), min: minNow(), step: stepNow() });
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
    /** The step changed (more or fewer coins): the bet they chose, in the new step. */
    refit: fit,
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

/** "+500 riding at blackjack" for the room bar. A phone shows two short lines: the amount, "at blackjack". */
export const ridingHtml = (n, where) => `<span>+${fmt(n)}</span> <span><i>riding </i>at ${where.join(', ')}</span>`;
