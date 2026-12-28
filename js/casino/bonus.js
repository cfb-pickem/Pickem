// js/casino/bonus.js: bonus bets, what a share of Tax the Rich is paid in (Charlie, 2026-12-28). docs/casino.md, "Bonus bets".
// Not chips: they aren't in the balance, they can only go down as a bet, and they're gone at the next 5 AM. A win pays real chips, the stake
// too. Good on Picky's Loser Slots and on one roulette spot a spin (casino_bonus_bet does all of it). This is the row in the lobby, and the
// box a game shows instead of its own bet box while I'm betting bonus money. What I have arrives with casino_prizes() (rank.js).

const fmt = n => Number(n || 0).toLocaleString('en-US');
const CAP = 50000;   // casino_bet_cap()
const st = { left: 0, until: 0, use: false, timer: 0 };
const tell = () => document.dispatchEvent(new CustomEvent('casino:bonus'));

/** Pure: "Wed 5 AM Central", whatever clock the phone is on. */
export function when(iso) {
  const p = o => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', ...o });
  return `${p({ weekday: 'short' })} ${p({ hour: 'numeric' })} Central`;
}
/** Pure: what the box opens on (a fifth: it's meant to last a few spins), and what it's cut to. */
export const opening = left => Math.min(CAP, Math.max(1, Math.floor(left / 5)));
export const fitStake = (n, left) => Math.max(1, Math.min(Math.floor(Number(n) || 0), left, CAP));

export const bonusLeft = () => (st.until > Date.now() ? st.left : 0);
/** What the server says I have: { left, until }, or nothing. */
export function setBonus(b) {
  st.left = Number(b?.left || 0); st.until = b ? new Date(b.until).getTime() : 0;
  if (!bonusLeft()) st.use = false;
  clearTimeout(st.timer);
  if (bonusLeft()) st.timer = setTimeout(() => setBonus(null), Math.min(st.until - Date.now(), 2 ** 31 - 1));
  tell();
}
/** Off to a game with the bonus box open. */
export function useBonus(casino, tab = 'slots/classic') {
  st.use = bonusLeft() > 0;
  casino.openTab(tab);
  tell();
}

const CSS = `
.cbo{display:flex;align-items:center;justify-content:center;gap:.4rem;margin:.15rem 0 .4rem;color:var(--cz-ivory,#efe8d6);font:400 .8rem/1.25 'Roboto',sans-serif}
.cbo[hidden],#cz-bonus[hidden]{display:none}
.cbo b{font:600 .95rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-brass-hi,#dfbd6e)}
.cbo.is-on{flex-direction:column;gap:.3rem}
.cbo-row{display:flex;align-items:center;justify-content:center;gap:.4rem}
.cbo.is-on p{margin:0;text-align:center;font-size:.76rem;color:var(--cz-ivory,#efe8d6)}
.cbo input{width:6.5rem;min-height:44px;background:var(--cz-input,#0a0c0b);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));color:var(--cz-ivory,#efe8d6);
  font:500 1.05rem 'Oswald',sans-serif;font-variant-numeric:tabular-nums;text-align:center;border-radius:var(--cz-r-sm,6px)}
.cbo button,#cz-bonus button{min-height:44px;padding:0 .8rem;border-radius:var(--cz-r-sm,6px);background:transparent;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  color:var(--cz-ivory,#efe8d6);font:500 .74rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer;white-space:nowrap}
.cbo :disabled{opacity:.45}
#cz-bonus{display:flex;align-items:center;gap:.5rem;margin:0 0 .6rem;padding:.55rem .7rem;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);color:var(--cz-ivory,#efe8d6);font:400 .82rem/1.35 'Roboto',sans-serif}
#cz-bonus div{flex:1 1 auto;min-width:0}
#cz-bonus b{display:block;font:600 1.05rem/1.2 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
@media (max-width:480px){.cbo{font-size:.76rem;margin:0 0 .25rem}.cbo-row{gap:.25rem}.cbo input,.cbo button{min-height:38px}.cbo input{width:5.2rem}.cbo button{padding:0 .5rem;letter-spacing:.03em}
  .cbo:not(.is-on) button{min-height:30px;position:relative}.cbo:not(.is-on) button::after{content:"";position:absolute;inset:-7px 0}#cz-bonus button{padding:0 .6rem}}
`;
function css() {
  if (document.getElementById('casino-bonus-css')) return;
  const s = document.createElement('style'); s.id = 'casino-bonus-css'; s.textContent = CSS; document.head.appendChild(s);
}

/** A game's bonus box. chips: the game's own bet box, hidden while bonus money is going down. note: this game's rule. change(): it opened, closed, or the amount moved. */
export function bonusBox(host, { chips, note, testid, change = () => {} }) {
  css();
  host.className = 'cbo'; host.dataset.testid = testid;
  let was = null, stake = 0, busy = false;
  function paint() {
    const left = bonusLeft(), on = st.use && left > 0, opened = on && was !== true;
    host.hidden = !left; chips.hidden = on; host.classList.toggle('is-on', on);
    if (left) stake = opened || !stake ? opening(left) : fitStake(stake, left);
    host.innerHTML = !left ? '' : !on ? `<span><b>${fmt(left)}</b> in bonus bets, until ${when(st.until)}</span><button type="button" data-a="use" data-testid="${testid}-use">Bet them</button>`
      : `<p data-testid="${testid}-says"><b>${fmt(left)}</b> in bonus bets, until ${when(st.until)}. Win and it's all real chips. ${note}</p>
        <div class="cbo-row"><input type="number" inputmode="numeric" min="1" step="1" value="${stake}" aria-label="Bonus bet amount" data-testid="${testid}-amount">
        <button type="button" data-a="half">Half</button><button type="button" data-a="all" data-testid="${testid}-all">All</button><button type="button" data-a="chips" data-testid="${testid}-chips">My chips</button></div>`;
    host.querySelectorAll('button,input').forEach(x => { x.disabled = busy; });
    if (was !== on) { was = on; change(true); } else change(false);
  }
  const set = n => { stake = fitStake(n, bonusLeft()); const i = host.querySelector('input'); if (i) i.value = stake; change(false); };
  host.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a || busy) return;
    if (a === 'half') set(bonusLeft() / 2); else if (a === 'all') set(bonusLeft());
    else { st.use = a === 'use'; tell(); }
  });
  host.addEventListener('change', e => { if (e.target.matches('input')) set(e.target.value); });
  document.addEventListener('casino:bonus', () => { if (!busy) paint(); });
  paint();
  return {
    get on() { return was === true; },
    get stake() { return stake; },
    /** A spin is out: nothing here moves until it's back, then it shows what's left. */
    busy(on) { busy = on; paint(); },
  };
}

export function startBonus(casino) {
  css();
  const el = document.getElementById('cz-bonus');
  document.addEventListener('casino:ranks', e => setBonus(e.detail?.tax?.bonus));
  if (!el) return;
  document.addEventListener('casino:bonus', () => {
    const left = bonusLeft(); el.hidden = !left;
    el.innerHTML = left ? `<div><b data-testid="casino-bonus-left">${fmt(left)} in bonus bets</b>From taxing the rich. Bet them by ${when(st.until)} or I take them back.</div>
      <button type="button" data-to="slots/classic" data-testid="casino-bonus-slots">Slots</button><button type="button" data-to="tables/roulette" data-testid="casino-bonus-roulette">Roulette</button>` : '';
  });
  el.addEventListener('click', e => { const b = e.target.closest('[data-to]'); if (b) useBonus(casino, b.dataset.to); });
}
