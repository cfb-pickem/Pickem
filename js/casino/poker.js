// js/casino/poker.js: Picky's Video Poker (Jacks or Better 9/6), solo.
//
// mount(el, casino) builds the machine inside el. The server deals, draws and
// pays (casino_vp_state / casino_vp_deal / casino_vp_draw); this file only
// shows what came back and lets the player toggle holds.

import { PAYTABLE, rankText, suitText, isRed } from './pokerLogic.js';

const CSS = `
.cpk{--cpk-blue:#0b1a5c;--cpk-blue-2:#13277f;--cpk-gold:var(--cfp-gold,#DAA520);--cpk-gold-2:var(--cfp-gold-2,#F0C75E);
  max-width:560px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;
  box-sizing:border-box;width:100%}
.cpk *,.cpk *::before,.cpk *::after{box-sizing:border-box}
.cpk-machine{background:linear-gradient(180deg,#1a1a1f,#0a0a0d);border:2px solid rgba(218,165,32,.55);border-radius:18px;
  padding:10px;box-shadow:0 10px 30px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.08)}
.cpk-title{text-align:center;font:700 1.15rem/1.1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;
  color:var(--cpk-gold-2);text-shadow:0 0 12px rgba(240,199,94,.35);margin:2px 0 8px}
.cpk-title small{display:block;font:500 .68rem/1.4 'Oswald',sans-serif;letter-spacing:.22em;color:#9ca3af}
.cpk-pay{width:100%;border-collapse:separate;border-spacing:0;background:#06103d;border:2px solid var(--cpk-gold);
  border-radius:10px;overflow:hidden;font:600 .8rem/1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase}
.cpk-pay th{font-weight:600;font-size:.62rem;letter-spacing:.14em;color:#c7cbe0;padding:5px 8px;text-align:right;
  background:rgba(255,255,255,.05);border-bottom:1px solid rgba(218,165,32,.4)}
.cpk-pay th:first-child{text-align:left}
.cpk-pay td{padding:3px 8px;color:#f5d77a;text-align:right;white-space:nowrap}
.cpk-pay td:first-child{text-align:left;color:#ffe9a8}
.cpk-pay td.cpk-x{color:#c7cbe0;width:3.6em}
.cpk-pay .cpk-col{background:rgba(218,165,32,.2);color:#fff6d6}
.cpk-pay th.cpk-col{color:var(--cpk-gold-2);background:rgba(218,165,32,.3)}
.cpk-pay tr.cpk-on td{background:#b91c1c;color:#fff}
.cpk-pay tr.cpk-win td{animation:cpk-blink .5s steps(2,start) 6}
@keyframes cpk-blink{to{background:#fde68a;color:#7a0d0d}}
.cpk-screen{margin-top:10px;background:radial-gradient(ellipse at 50% 0%,var(--cpk-blue-2),var(--cpk-blue) 70%);
  border:2px solid #050b2c;border-radius:12px;padding:8px 8px 10px;box-shadow:inset 0 0 24px rgba(0,0,0,.6)}
.cpk-hand{min-height:1.7em;text-align:center;font:700 1.15rem/1.5 'Oswald',sans-serif;letter-spacing:.08em;
  text-transform:uppercase;color:#fde68a;text-shadow:0 0 10px rgba(253,230,138,.45)}
.cpk-hint{min-height:1.2em;text-align:center;font-size:.78rem;color:#c7cbe0;margin-bottom:6px}
.cpk-cards{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;container-type:inline-size}
.cpk-slot{all:unset;display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;min-width:0;
  -webkit-tap-highlight-color:transparent;border-radius:8px}
.cpk-slot:focus-visible{outline:2px solid var(--cpk-gold-2);outline-offset:2px}
.cpk-slot[aria-disabled="true"]{cursor:default}
.cpk-cw{width:100%}
.cpk-hold{font:700 .72rem/1 'Oswald',sans-serif;letter-spacing:.14em;padding:4px 0;width:100%;text-align:center;
  border-radius:4px;color:transparent;background:transparent;border:1px solid transparent}
.cpk-slot.cpk-held .cpk-hold{color:#1a1200;background:var(--cpk-gold-2);border-color:#fff3c4}
.cpk-card{position:relative;width:100%;aspect-ratio:5/7;border-radius:7%;background:#fff;color:#111;
  box-shadow:0 3px 8px rgba(0,0,0,.55);transition:transform .12s ease;overflow:hidden}
.cpk-slot.cpk-held .cpk-card{transform:translateY(-4px);box-shadow:0 0 0 3px var(--cpk-gold-2),0 6px 12px rgba(0,0,0,.6)}
.cpk-red{color:#c8102e}
.cpk-rk{position:absolute;top:5%;left:8%;font:800 7.2cqw/1 'Oswald',sans-serif;letter-spacing:-.04em;text-align:center}
.cpk-rk.cpk-br{top:auto;left:auto;bottom:5%;right:8%;transform:rotate(180deg)}
.cpk-pip{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:10.5cqw;line-height:1}
.cpk-back{background:#0b1a5c;border:3px solid #fff;
  background-image:repeating-linear-gradient(45deg,rgba(218,165,32,.55) 0 2px,transparent 2px 9px),
    repeating-linear-gradient(-45deg,rgba(218,165,32,.55) 0 2px,transparent 2px 9px)}
.cpk-back::after{content:'P';position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  font:700 10cqw/1 'Oswald',sans-serif;color:var(--cpk-gold-2);text-shadow:0 2px 0 #000}
@keyframes cpk-flip{from{transform:rotateY(90deg)}to{transform:none}}
.cpk-flip{animation:cpk-flip .22s ease-out both}
.cpk-result{min-height:1.9em;margin-top:8px;text-align:center;font:700 1.25rem/1.5 'Oswald',sans-serif;
  letter-spacing:.06em;text-transform:uppercase;color:#c7cbe0}
.cpk-result.cpk-won{color:#fde68a;text-shadow:0 0 14px rgba(253,230,138,.6)}
.cpk-bet{margin-top:10px}
.cpk-actions{margin-top:10px;display:flex;justify-content:center}
.cpk-go{min-height:56px;width:100%;max-width:340px;border:0;border-radius:12px;cursor:pointer;
  font:700 1.3rem/1 'Oswald',sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#1a1200;
  background:linear-gradient(180deg,#fde68a,var(--cpk-gold));box-shadow:0 4px 0 #8a6510,0 8px 16px rgba(0,0,0,.45)}
.cpk-go:active{transform:translateY(2px);box-shadow:0 2px 0 #8a6510}
.cpk-go.cpk-draw{background:linear-gradient(180deg,#fca5a5,#dc2626);color:#fff;box-shadow:0 4px 0 #7f1d1d,0 8px 16px rgba(0,0,0,.45)}
.cpk-go:disabled{opacity:.55;cursor:wait}
.cpk-go[hidden]{display:none}
@media (min-width:600px){.cpk-pay{font-size:.9rem}.cpk-pay td{padding:4px 12px}.cpk-machine{padding:16px}}
`;

const BIG = { 9: true, 8: true, 7: true, 6: true };
const QUIPS = {
  9: ['A royal flush? In MY casino? Somebody check that deck. You are still out of the playoffs though.',
    'Royal flush. Best thing you have done all season, and it does not count for anything.'],
  8: ['Straight flush. Shame you never lined anything up like that on a Saturday.',
    'Straight flush. Even a blind squirrel, I guess.'],
  7: ['Four of a kind. Took you all season to find four of anything.',
    'Quads. Write it down, it will not happen again.'],
  6: ['Full house. The only full house you will see is the playoff bracket you are not in.',
    'Full house. Enjoy it, the commissioner is reviewing the tape.'],
  1: ['Your bet back. Breaking even, the loser dream.', 'Jacks or better. Barely. Very you.'],
  0: ['Nothing. Very on brand for your pick sheet.', 'You held THAT? Bold for someone already eliminated.',
    'Another brick. At least you are consistent.', 'That hand looks like your week 9 picks.',
    'Zero. Same as your playoff odds.'],
};
const pick = a => a[Math.floor(Math.random() * a.length)];
const fmt = n => Number(n || 0).toLocaleString('en-US');

function injectCss() {
  if (document.getElementById('casino-poker-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-poker-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function cardFace(c) {
  if (c == null) return '<div class="cpk-card cpk-back" aria-hidden="true"></div>';
  const r = rankText(c), s = suitText(c);
  return `<div class="cpk-card${isRed(c) ? ' cpk-red' : ''}">` +
    `<span class="cpk-rk">${r}</span><span class="cpk-pip">${s}</span>` +
    `<span class="cpk-rk cpk-br">${r}</span></div>`;
}

const CARD_NAME = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_NAME = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
const cardAria = c => (c == null ? 'Face down card' : `${CARD_NAME[c % 13]} of ${SUIT_NAME[Math.floor(c / 13)]}`);

export default function mount(el, casino) {
  injectCss();
  el.innerHTML = `
    <div class="cpk">
      <div class="cpk-machine">
        <div class="cpk-title">Picky's Video Poker<small>Jacks or Better &middot; 9/6</small></div>
        <table class="cpk-pay" aria-label="Paytable">
          <thead><tr><th>Hand</th><th>Pays</th><th class="cpk-col" data-bethead>Bet 100</th></tr></thead>
          <tbody>${PAYTABLE.map(p => `<tr data-rank="${p.id}"><td>${p.name}</td><td class="cpk-x">${p.mult}x</td>` +
            `<td class="cpk-col" data-pay="${p.mult}"></td></tr>`).join('')}</tbody>
        </table>
        <div class="cpk-screen">
          <div class="cpk-hand" aria-live="polite"></div>
          <div class="cpk-hint"></div>
          <div class="cpk-cards">${[0, 1, 2, 3, 4].map(i => `
            <div class="cpk-slot" role="button" tabindex="0" aria-pressed="false" aria-disabled="true"
                 data-i="${i}" data-testid="vp-card-${i}"><div class="cpk-cw">${cardFace(null)}</div>
              <span class="cpk-hold">HELD</span></div>`).join('')}
          </div>
          <div class="cpk-result" data-testid="vp-result" aria-live="polite"></div>
        </div>
        <div class="cpk-bet"></div>
        <div class="cpk-actions">
          <button type="button" class="cpk-go" data-testid="vp-deal">Deal</button>
          <button type="button" class="cpk-go cpk-draw" data-testid="vp-draw" hidden>Draw</button>
        </div>
      </div>
    </div>`;

  const $ = s => el.querySelector(s);
  const slots = [...el.querySelectorAll('.cpk-slot')];
  const handEl = $('.cpk-hand'), hintEl = $('.cpk-hint'), resultEl = $('.cpk-result');
  const dealBtn = $('[data-testid="vp-deal"]'), drawBtn = $('[data-testid="vp-draw"]');
  const betBox = $('.cpk-bet');
  const bet = casino.betInput(betBox, { initial: 100, testid: 'vp-bet' });

  let open = null;        // the open round's view, or null
  let cards = [null, null, null, null, null];
  let held = new Set();
  let busy = false;

  function paintPaytable(rankOn, win) {
    const b = open ? Number(open.bet) : bet.value;
    $('[data-bethead]').textContent = `Bet ${fmt(b)}`;
    el.querySelectorAll('[data-pay]').forEach(td => { td.textContent = fmt(b * Number(td.dataset.pay)); });
    el.querySelectorAll('.cpk-pay tbody tr').forEach(tr => {
      const on = rankOn != null && Number(tr.dataset.rank) === rankOn;
      tr.classList.toggle('cpk-on', on);
      tr.classList.toggle('cpk-win', on && !!win);
    });
  }

  function paintCards(flip = []) {
    slots.forEach((s, i) => {
      const key = String(cards[i]);
      if (s.dataset.c !== key || flip.includes(i)) {
        s.querySelector('.cpk-cw').innerHTML = cardFace(cards[i]);
        s.dataset.c = key;
      }
      s.classList.toggle('cpk-held', held.has(i));
      s.setAttribute('aria-pressed', String(held.has(i)));
      s.setAttribute('aria-disabled', String(!open || busy));
      s.setAttribute('aria-label', cardAria(cards[i]) + (held.has(i) ? ', held' : ''));
      const k = flip.indexOf(i);
      if (k >= 0) {
        const card = s.querySelector('.cpk-card');
        card.classList.add('cpk-flip');
        card.style.animationDelay = `${k * 70}ms`;
      }
    });
  }

  function paintMode() {
    dealBtn.hidden = !!open;
    drawBtn.hidden = !open;
    dealBtn.disabled = drawBtn.disabled = busy;
    bet.disable(!!open || busy);
  }

  const labelRank = label => {
    if (!label) return null;
    if (label.startsWith('Pair of')) return 1;
    const p = PAYTABLE.find(x => x.name === label);
    return p ? p.id : null;
  };

  function showOpen(view, flipAll) {
    open = view;
    cards = view.cards.slice();
    held = new Set();
    handEl.textContent = view.hand || '';
    hintEl.textContent = 'Tap cards to hold, then Draw';
    resultEl.textContent = '';
    resultEl.classList.remove('cpk-won');
    paintCards(flipAll ? [0, 1, 2, 3, 4] : []);
    paintPaytable(labelRank(view.hand), false);
    paintMode();
  }

  function showDone(view, before) {
    open = null;
    const flip = [0, 1, 2, 3, 4].filter(i => !held.has(i) || before[i] !== view.cards[i]);
    cards = view.cards.slice();
    held = new Set(view.held || []);
    const won = Number(view.payout) > 0;
    handEl.textContent = won ? view.hand_name : '';
    hintEl.textContent = 'Deal again?';
    resultEl.textContent = won ? `${view.hand_name}! +${fmt(view.payout)}` : 'No win';
    resultEl.classList.toggle('cpk-won', won);
    paintCards(flip);
    paintPaytable(won ? Number(view.hand) : null, won);
    paintMode();
    const k = Number(view.hand);
    if (BIG[k]) casino.say(pick(QUIPS[k]));
    else if (k === 1 && Math.random() < 0.25) casino.say(pick(QUIPS[1]));
    else if (!won && Math.random() < 0.3) casino.say(pick(QUIPS[0]));
  }

  async function deal() {
    if (busy || open) return;
    busy = true; paintMode();
    try {
      const view = await casino.rpc('casino_vp_deal', { p_bet: bet.value });
      casino.setBalance(view.balance);
      busy = false;
      showOpen(view, true);
    } catch (err) {
      casino.toast(err.message);
    } finally {
      busy = false; paintMode();
    }
  }

  async function draw() {
    if (busy || !open) return;
    busy = true; paintMode(); paintCards();
    const before = cards.slice();
    try {
      const view = await casino.rpc('casino_vp_draw', { p_holds: [...held].sort() });
      casino.setBalance(view.balance);
      busy = false;
      showDone(view, before);
      casino.roundOver();
    } catch (err) {
      casino.toast(err.message);
      // The hand may have been settled elsewhere (another tab); resync.
      await resume();
    } finally {
      busy = false; paintMode(); paintCards();
    }
  }

  function toggle(i) {
    if (!open || busy) return;
    if (held.has(i)) held.delete(i); else held.add(i);
    paintCards();
  }

  async function resume() {
    try {
      const view = await casino.rpc('casino_vp_state', {});
      casino.setBalance(view.balance);
      if (view.status === 'open') {
        bet.value = view.bet;
        showOpen(view, false);
      } else {
        open = null;
        paintMode();
        paintCards();
        if (!cards.some(c => c != null)) hintEl.textContent = 'Pick a bet and hit Deal';
      }
    } catch (err) {
      casino.toast(err.message);
    }
  }

  slots.forEach((s, i) => {
    s.addEventListener('click', () => toggle(i));
    s.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(i); }
    });
  });
  dealBtn.addEventListener('click', deal);
  drawBtn.addEventListener('click', draw);
  const repaintBet = () => { if (!open) paintPaytable(null, false); };
  ['input', 'change', 'click'].forEach(ev => betBox.addEventListener(ev, repaintBet));

  paintPaytable(null, false);
  paintMode();
  resume();
}
