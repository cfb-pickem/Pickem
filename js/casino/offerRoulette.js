// js/casino/offerRoulette.js: the free roulette spin inside an offer card ("The underground casino").
//
// Pick any one bet the table takes, one tap spins: casino_offer_roulette_spin draws the pocket, pays the winnings and
// closes the offer in one transaction; asked again (a double tap, a second tab, a lost answer) it returns the same
// result and moves nothing. This file only shows it, on the roulette table's own wheel. Loaded by offers.js only
// when a player has one of these offers.
import { WHEELS, PAYS, color, label, coverage, layoutRows } from './rouletteLogic.js';
import { betForTap, betName } from './roulette.js';
import { WheelView, spinSound } from './rouletteWheel.js';
import { fmt } from './ui.js';
import { balanceAfterResult, reducedMotion } from './pace.js';
import { soundEnabled, unlock, sfx } from '../slotsound.js';

const BETS = [['red', 0, 'Red'], ['black', 0, 'Black'], ['odd', 0, 'Odd'], ['even', 0, 'Even'], ['low', 0, '1 to 18'], ['high', 0, '19 to 36'],
  ['dozen', 1, '1st 12'], ['dozen', 2, '2nd 12'], ['dozen', 3, '3rd 12'], ['column', 1, 'Column 1'], ['column', 2, 'Column 2'], ['column', 3, 'Column 3']];
const MODES = [['straight', 'Number'], ['split', 'Split'], ['street', 'Street'], ['corner', 'Corner'], ['sixline', 'Six line'], ['trio', 'Trio'], ['first_four', '0 to 3']];
const TAPS = { split: 2, corner: 4, trio: 3 };
const nameOf = b => BETS.find(x => x[0] === b.kind && x[1] === (Number(b.n) || 0))?.[2]
  || (b.kind === 'straight' ? `number ${b.nums[0]}` : b.kind === 'first_four' ? '0 to 3' : betName(b));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

const CSS = `
.czr{margin-top:.5rem}
.czr-bets{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:.375rem}
.czr-bet{grid-column:span 2;min-height:44px;padding:.25rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;
  color:var(--cz-ivory,#efe8d6);font:500 .85rem/1.15 'Oswald',sans-serif;letter-spacing:.02em;cursor:pointer}
.czr-bet.red{background:#8e2626}.czr-bet.black{background:#111}
.czr-bet[aria-pressed="true"]{outline:2px solid var(--cz-brass-hi,#dfbd6e);outline-offset:1px}
.czr-sub{grid-column:1/-1;font-size:.75rem;color:var(--cz-muted,#a29d8e);margin-top:.25rem}
.czr-modes{grid-column:1/-1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.375rem}
.czr-modes .czr-bet{grid-column:auto;min-height:44px;font-size:.78rem}
.czr-grid{grid-column:1/-1;display:grid;grid-template-columns:repeat(13,minmax(0,1fr));grid-template-rows:repeat(3,44px);gap:2px}
.czr-n{padding:0;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:3px;color:var(--cz-ivory,#efe8d6);font:500 .8rem 'Oswald',sans-serif;cursor:pointer}
.czr-n.red{background:#8e2626}.czr-n.black{background:#111}.czr-n.green{background:#1d5c38;grid-column:1;grid-row:1/4}
.czr-n[aria-pressed="true"]{outline:2px solid var(--cz-brass-hi,#dfbd6e);outline-offset:-1px;z-index:1}
.czr-go{width:100%;margin-top:.75rem}
.czr-wheel{position:relative;margin:.5rem auto 0;overflow:hidden}
.czr-out{min-height:1.5rem;margin-top:.5rem;font-size:.92rem;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums}
.czr-out.won{color:var(--cz-win,#7cc48a)}
`;

/** Pure: the result in words. */
export function resultText(r) {
  const at = r.pocket === 0 ? '0, green' : `${label(r.pocket)}, ${r.color}`;
  return r.won > 0 ? `${cap(at)}. You had ${nameOf(r)}: ${fmt(r.won)} Picky Bucks, yours to keep.`
    : `${cap(at)}. You had ${nameOf(r)}. No win, and it cost you nothing.`;
}

/** The card's own element. offers.js puts the same one back after every redraw, so a spin is never cut off. */
export function freeRoulette(casino, offer, done) {
  if (!document.getElementById('casino-offer-roulette-css')) {
    const s = document.createElement('style');
    s.id = 'casino-offer-roulette-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  const el = document.createElement('div');
  el.className = 'czr'; el.setAttribute('data-testid', 'free-roulette');
  const st = { offer, bet: null, mode: 'straight', picked: [], busy: false, view: null };
  const stake = Number(offer.params.stake);

  function draw() {
    const r = st.offer.status === 'used' ? st.offer.result : null;
    if (r) {
      el.innerHTML = `<div class="czr-out${r.won > 0 ? ' won' : ''}" data-testid="free-roulette-result" role="status">${resultText(r)}</div>`;
      return;
    }
    const btn = ([k, n, t]) => `<button type="button" class="czr-bet ${k}" data-kind="${k}" data-n="${n}" aria-pressed="false" data-testid="free-roulette-${k}${n || ''}">${t}</button>`;
    const num = (x, at) => `<button type="button" class="czr-n ${color(x)}" style="${at}" data-x="${x}" aria-pressed="false" data-testid="free-roulette-n-${x}">${x}</button>`;
    el.innerHTML = `<div class="czr-bets" role="group" aria-label="Pick one bet">
        <div class="czr-sub">Even money: win ${fmt(stake)}</div>${BETS.slice(0, 6).map(btn).join('')}
        <div class="czr-sub">2 to 1: win ${fmt(2 * stake)}</div>${BETS.slice(6).map(btn).join('')}
        <div class="czr-sub" data-testid="free-roulette-hint"></div>
        <div class="czr-modes" role="group" aria-label="Bet on the numbers">${MODES.map(([m, t]) => `<button type="button" class="czr-bet" data-mode="${m}" aria-pressed="false" data-testid="free-roulette-mode-${m}">${t}</button>`).join('')}</div>
        <div class="czr-grid" role="group" aria-label="Numbers">${num(0, '')}${layoutRows().map((row, c) => row.map((x, i) => num(x, `grid-column:${c + 2};grid-row:${3 - i}`)).join('')).join('')}</div></div>
      <button type="button" class="czo-btn czr-go" data-testid="free-roulette-spin" disabled>Pick a bet</button>`;
    el.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => {
      const n = Number(b.dataset.n);
      pick({ kind: b.dataset.kind, ...(n ? { n } : {}) });
    }));
    el.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      st.mode = b.dataset.mode;
      pick(st.mode === 'first_four' ? { kind: 'first_four' } : null);
    }));
    el.querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => tap(Number(b.dataset.x))));
    el.querySelector('.czr-go').addEventListener('click', spin);
    paint();
  }

  function pick(bet, picked = []) {
    if (st.busy) return;
    st.bet = bet; st.picked = picked;
    paint();
  }

  /** A number tapped: the bet it makes in this mode (the table's own rules), or one more number toward it. */
  function tap(x) {
    if (st.mode === 'first_four') st.mode = 'straight';
    const r = betForTap(st.mode, x, st.picked);
    if (r?.partial) { pick(null, r.partial); return; }
    try { coverage('european', r); } catch (e) {
      casino.toast(r ? `${cap(e.message)}.` : 'That bet needs numbers from the grid.');
      pick(null);
      return;
    }
    pick(r);
  }

  function paint() {
    const b = st.bet, inside = b && !BETS.some(x => x[0] === b.kind);
    const on = new Set(inside ? coverage('european', b) : st.picked);
    el.querySelectorAll('[data-kind]').forEach(x => x.setAttribute('aria-pressed', String(!!b && x.dataset.kind === b.kind && Number(x.dataset.n) === (b.n || 0))));
    el.querySelectorAll('[data-mode]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === st.mode)));
    el.querySelectorAll('[data-x]').forEach(x => x.setAttribute('aria-pressed', String(on.has(Number(x.dataset.x)))));
    const taps = TAPS[st.mode];
    el.querySelector('[data-testid="free-roulette-hint"]').textContent = `On the numbers, ${PAYS[st.mode]} to 1: win ${fmt(PAYS[st.mode] * stake)}${taps ? `. Tap ${taps} numbers.` : ''}`;
    const go = el.querySelector('.czr-go');
    go.disabled = !b;
    go.textContent = b ? `Spin ${fmt(stake)} on ${nameOf(b)}` : 'Pick a bet';
  }

  async function spin() {
    if (st.busy || !st.bet) return;
    st.busy = true;
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    unlock();
    const held = casino.hold(0);   // nothing else on the page may tell before the ball lands (hold.js)
    let res;
    try {
      res = await casino.rpc('casino_offer_roulette_spin', { p_id: offer.id, p_bet: st.bet });
    } catch (e) {
      held.release();
      casino.toast(e.message);
      st.busy = false; st.bet = null; st.picked = []; draw();
      done();   // a lost answer may still have been the spin: the fresh read shows it
      return;
    }
    held.land(res.balance);
    const r = res.offer.result;
    try { await show(r); } catch { /* the wheel is only a picture: the result below is the answer */ }
    st.offer = res.offer;
    const out = document.createElement('div');
    out.className = `czr-out${r.won > 0 ? ' won' : ''}`;
    out.setAttribute('data-testid', 'free-roulette-result'); out.setAttribute('role', 'status');
    out.textContent = resultText(r);
    el.querySelector('.czr-bets')?.remove(); el.querySelector('.czr-go')?.remove();
    el.appendChild(out);
    await balanceAfterResult(held);
    held.release();
    st.busy = false;
    casino.say(r.won > 0 ? 'Keep your voice down. Take the money and walk.' : 'You were never here. Neither was the money.');
    casino.roundOver();
    done();
  }

  async function show(r) {
    const W = WHEELS.european, box = document.createElement('div');
    box.className = 'czr-wheel'; box.setAttribute('data-testid', 'free-roulette-wheel');
    el.querySelector('.czr-bets').replaceWith(box);
    const go = el.querySelector('.czr-go');
    go.textContent = `${fmt(stake)} on ${nameOf(r)}`;
    const reduced = reducedMotion();
    const view = st.view = new WheelView(box, { order: W.order, colorOf: color, labelOf: label, reduced });
    view.resize(Math.min(el.clientWidth || 320, 420));
    box.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    view.push();
    const plan = view.launch(W.order.indexOf(r.pocket));
    if (!reduced) {
      spinSound(soundEnabled() ? sfx : null, plan, view.now());
      await view.until(plan.tEnd + 0.9);
    }
    view.done();
  }

  draw();
  return {
    el,
    /** A fresh read of the offer (spun in another tab, expired). Never touches a spin on screen. */
    update(o) {
      const was = st.offer.status;
      if (st.busy || st.view) return;
      st.offer = o;
      if (o.status !== was) draw();
    },
  };
}
