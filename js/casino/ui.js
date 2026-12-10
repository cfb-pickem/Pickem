// js/casino/ui.js: small shared pieces for the casino games.
//
// betInput(el, casino, opts) renders the bet picker every game uses: a number
// box plus chip buttons that add to it, "Clear" and "Max". The value is only a
// suggestion to the server; casino_take_bet() in Postgres is what actually
// refuses a bet the wallet can't cover.

const CSS = `
.cbet{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem;justify-content:center}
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
.cbet-mini{min-height:44px;padding:0 .7rem;border-radius:.5rem;background:transparent;border:1px solid rgba(255,255,255,.2);
  color:#d1d5db;font:600 .75rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.cbet :disabled{opacity:.45;cursor:not-allowed}
`;

function injectOnce() {
  if (document.getElementById('casino-ui-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-ui-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const CHIPS = [10, 50, 100, 500, 1000];

export function betInput(el, casino, { min = 1, initial = 100, testid = 'bet' } = {}) {
  injectOnce();
  el.innerHTML = `
    <div class="cbet">
      <span class="cbet-label">Bet</span>
      <input class="cbet-input" type="number" inputmode="numeric" min="${min}" step="1"
             value="${initial}" aria-label="Bet amount" data-testid="${testid}-amount">
      ${CHIPS.map(v => `<button type="button" class="cbet-chip" data-v="${v}" aria-label="Add ${v}">+${v >= 1000 ? '1K' : v}</button>`).join('')}
      <button type="button" class="cbet-mini" data-act="clear">Clear</button>
      <button type="button" class="cbet-mini" data-act="max" data-testid="${testid}-max">Max</button>
    </div>`;
  const input = el.querySelector('input');
  const clamp = n => {
    n = Math.floor(Number(n) || 0);
    const bal = Math.floor(casino.balance() || 0);
    return Math.max(Math.min(n, bal), Math.min(min, bal));
  };
  el.querySelectorAll('.cbet-chip').forEach(b => b.addEventListener('click', () => {
    input.value = clamp(Number(input.value || 0) + Number(b.dataset.v));
  }));
  el.querySelector('[data-act="clear"]').addEventListener('click', () => { input.value = Math.min(min, casino.balance()); });
  el.querySelector('[data-act="max"]').addEventListener('click', () => { input.value = Math.floor(casino.balance()); });
  input.addEventListener('change', () => { input.value = clamp(input.value); });
  return {
    get value() { return Math.floor(Number(input.value) || 0); },
    set value(n) { input.value = n; },
    disable(on) { el.querySelectorAll('input,button').forEach(x => { x.disabled = !!on; }); },
  };
}

export function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}
