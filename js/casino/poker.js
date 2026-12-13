// js/casino/poker.js: Picky's Video Poker, solo. Three games on one machine:
// Jacks or Better 9/6, Deuces Wild and Double Double Bonus, 1 to 5 coins, and
// an optional double up (dealer shows a card, pick one of four to beat it).
//
// mount(el, casino) builds the machine inside el. The server deals, draws and
// pays (casino_vpx_state / _deal / _draw / _collect / _double / _pick); this
// file only shows what came back and lets the player toggle holds. A Royal
// Flush on 5 coins of 1,000 or more also wins the Grand Progressive.

import { rankText, suitText, isRed } from './pokerLogic.js';
import { freshShell } from './fresh.js';
import { GAMES, GAME_IDS, MAX_COINS } from './vpVariants.js';
import { jackpotBoard, celebrate } from './jackpot.js';
import { historyPanel } from './history.js';
import { quip } from './standing.js';
import { PACE, balanceAfterResult, sleep } from './pace.js';

const CSS = `
.cpk{--cpk-blue:#0b1a5c;--cpk-blue-2:#13277f;--cpk-gold:var(--cfp-gold,#DAA520);--cpk-gold-2:var(--cfp-gold-2,#F0C75E);
  max-width:560px;margin:0 auto;color:var(--cfp-ivory,#f5f0e0);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;
  box-sizing:border-box;width:100%}
.cpk *,.cpk *::before,.cpk *::after{box-sizing:border-box}
.cpk-machine{background:linear-gradient(180deg,#1a1a1f,#0a0a0d);border:2px solid rgba(218,165,32,.55);border-radius:18px;
  padding:10px;box-shadow:0 10px 30px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.08)}
.cpk-title{text-align:center;font:700 1.15rem/1.1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;
  color:var(--cpk-gold-2);text-shadow:0 0 12px rgba(240,199,94,.35);margin:2px 0 8px}
.cpk-title small{display:block;font:500 .7rem/1.4 'Oswald',sans-serif;letter-spacing:.22em;color:#9ca3af}
.cpk-pay{width:100%;border-collapse:separate;border-spacing:0;background:#06103d;border:2px solid var(--cpk-gold);
  border-radius:10px;overflow:hidden;font:600 .8rem/1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase}
.cpk-pay th{font-weight:600;font-size:.7rem;letter-spacing:.14em;color:#c7cbe0;padding:5px 8px;text-align:right;
  background:rgba(255,255,255,.05);border-bottom:1px solid rgba(218,165,32,.4)}
.cpk-pay th:first-child{text-align:left}
.cpk-pay td{padding:3px 8px;color:#f5d77a;text-align:right;white-space:nowrap}
.cpk-pay td:first-child{text-align:left;color:#ffe9a8}
.cpk-pay td.cpk-x{color:#c7cbe0;width:3.6em}
.cpk-games{display:flex;gap:.3rem;justify-content:center;flex-wrap:wrap;margin-bottom:8px}
.cpk-games button,.cpk-opt{min-height:40px;padding:0 .7rem;border-radius:999px;border:1px solid rgba(218,165,32,.5);background:transparent;color:#f5f0e0;font:600 .72rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}
.cpk-games button[aria-pressed="true"],.cpk-opt[aria-pressed="true"]{background:var(--cpk-gold);color:#000}
.cpk-games button:disabled,.cpk-opt:disabled{opacity:.45;cursor:not-allowed}
.cpk-coins{display:flex;align-items:center;justify-content:center;gap:.4rem;margin-top:8px;flex-wrap:wrap;font:600 .74rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#c7cbe0}
.cpk-wild{position:absolute;left:0;right:0;bottom:4%;text-align:center;font:700 5cqw/1 'Oswald',sans-serif;color:#7c3aed}
.cpk-dealer .cpk-hold{color:#fde68a;background:transparent;border-color:transparent}
.cpk-du-msg{text-align:center;font:600 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#fde68a;min-height:1.2em}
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
@keyframes cpk-flip{0%{transform:translateY(-8px) rotateY(90deg) scale(1.08)}65%{transform:translateY(-2px) rotateY(-9deg) scale(1.03)}100%{transform:none}}
.cpk-flip{animation:cpk-flip .35s cubic-bezier(.3,.7,.4,1) both}
@media (prefers-reduced-motion:reduce){.cpk-flip{animation-duration:.01s}}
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
.cpk-go[hidden],.cpk-actions[hidden]{display:none}
@media (min-width:600px){.cpk-pay{font-size:.9rem}.cpk-pay td{padding:4px 12px}.cpk-machine{padding:16px}}
/* iPhone portrait: paytable, cards, result, bet and Deal / Draw in one screen (Charlie, 2026-12-12) */
@media (max-width:480px){
  .cpk-games{flex-wrap:nowrap;gap:.25rem;margin-bottom:4px}.cpk-games button{min-height:32px;padding:0 .4rem;font-size:.62rem;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cpk-jp{display:none}
  .cpk-machine{padding:6px 6px 8px}
  .cpk-title{display:none}
  .cpk-pay{font-size:.6rem}.cpk-pay th{font-size:.55rem;padding:1px 4px}.cpk-pay td{padding:0 4px;line-height:1.02}
  .cpk-screen{margin-top:5px;padding:5px}
  .cpk-hand{min-height:1.3em;font-size:.95rem;line-height:1.3}.cpk-hint{min-height:1em;font-size:.68rem;margin-bottom:3px}.cpk-hint:empty{display:none}
  .cpk-du-msg:empty{display:none}
  .cpk-cards{gap:4px;max-width:232px;margin:0 auto}.cpk-hold{padding:2px 0;font-size:.6rem}
  .cpk-result{min-height:1.5em;margin-top:3px;font-size:1.05rem;line-height:1.4}
  .cpk-coins{margin-top:2px;gap:.25rem}.cpk-opt{min-height:32px;padding:0 .55rem}
  .cpk-actions{margin-top:4px}.cpk-go{min-height:42px;font-size:1.1rem}
}
`;

const BIG = { royal: 1, four_deuces: 1, wild_royal: 1, five_kind: 1, sf: 1, aces_kick: 1, low_kick: 1, aces: 1, low_quads: 1, quads: 1 };
export const QUIPS = {
  royal: {
    any: ['A royal flush? In MY casino? Somebody check that deck.'],
    out: ['A royal flush? In MY casino? Somebody check that deck. You are still out of the playoffs though.',
      'Royal flush. Best thing you have done all season, and it does not count for anything.'],
    in: ['Royal flush. Save some of that luck for the playoffs.',
      'Royal flush. {rival} would like a word with whoever is shuffling.'],
  },
  sf: {
    any: ['Straight flush. Even a blind squirrel, I guess.'],
    out: ['Straight flush. Shame you never lined anything up like that on a Saturday.'],
    in: ['Straight flush. Line them up like that in the playoffs.'],
  },
  quads: {
    any: ['Quads. Write it down, it will not happen again.'],
    out: ['Four of a kind. Took you all season to find four of anything.'],
    in: ['Four of a kind. Four teams in the playoffs, and you are hogging the luck.'],
  },
  small: ['Your bet back. Breaking even, the loser dream.', 'Barely a win. Very you.'],
  none: {
    any: ['Another brick. At least you are consistent.', 'Nothing. The house says thanks.'],
    out: ['Nothing. Very on brand for your pick sheet.', 'You held THAT? Bold for someone already eliminated.',
      'That hand looks like your week 9 picks.', 'Zero. Same as your playoff odds.'],
    in: ['You held THAT? Hope your playoff picks are better.', 'Nothing. {rival} is not scared of that hand.'],
  },
};
const pick = quip;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const GAME_KEY = 'cz-vp-game';
const DU_KEY = 'cz-vp-double';

function injectCss() {
  if (document.getElementById('casino-poker-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-poker-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function cardFace(c, wild) {
  if (c == null) return '<div class="cpk-card cpk-back" aria-hidden="true"></div>';
  const r = rankText(c), s = suitText(c);
  return `<div class="cpk-card${isRed(c) ? ' cpk-red' : ''}">` +
    `<span class="cpk-rk">${r}</span><span class="cpk-pip">${s}</span>` +
    `<span class="cpk-rk cpk-br">${r}</span>${wild && c % 13 === 1 ? '<span class="cpk-wild">WILD</span>' : ''}</div>`;
}

const CARD_NAME = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];
const SUIT_NAME = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
const cardAria = c => (c == null ? 'Face down card' : `${CARD_NAME[c % 13]} of ${SUIT_NAME[Math.floor(c / 13)]}`);

/** Pure: coins a paytable row pays at n coins. */
export const rowPay = (row, n) => (n === MAX_COINS && row[3] ? row[3] : row[2]) * n;

/** Pure: split a total bet into coins x coin value, or null if it does not split evenly. */
export function splitBet(total, coins) {
  if (!Number.isInteger(total) || total < coins || total % coins) return null;
  return { coins, coin: total / coins };
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectCss();
  let game = GAME_IDS.includes(localStorage.getItem(GAME_KEY)) ? localStorage.getItem(GAME_KEY) : 'job';
  let coins = MAX_COINS;
  let doubleOn = localStorage.getItem(DU_KEY) === '1';
  el.innerHTML = `
    <div class="cpk">
      <div class="cpk-games" role="group" aria-label="Game">${GAME_IDS.map(g => `<button type="button" data-g="${g}" data-testid="vp-game-${g}">${GAMES[g].name}</button>`).join('')}</div>
      <div class="cpk-jp"></div>
      <div class="cpk-machine">
        <div class="cpk-title"><span data-title></span><small data-sub></small></div>
        <table class="cpk-pay" aria-label="Paytable"><thead></thead><tbody></tbody></table>
        <div class="cpk-screen">
          <div class="cpk-hand" aria-live="polite"></div>
          <div class="cpk-hint"></div>
          <div class="cpk-du-msg" data-testid="vp-double-msg"></div>
          <div class="cpk-cards">${[0, 1, 2, 3, 4].map(i => `
            <div class="cpk-slot" role="button" tabindex="0" aria-pressed="false" aria-disabled="true"
                 data-i="${i}" data-testid="vp-card-${i}"><div class="cpk-cw">${cardFace(null)}</div>
              <span class="cpk-hold">HELD</span></div>`).join('')}
          </div>
          <div class="cpk-result" data-testid="vp-result" aria-live="polite"></div>
        </div>
        <div class="cpk-bet"></div>
        <div class="cpk-coins"><span>Coins</span>${[1, 2, 3, 4, 5].map(n => `<button type="button" class="cpk-opt" data-coins="${n}" data-testid="vp-coins-${n}">${n}</button>`).join('')}
          <button type="button" class="cpk-opt" data-du data-testid="vp-double-toggle">Double up</button></div>
        <div class="cpk-actions">
          <button type="button" class="cpk-go" data-testid="vp-deal">Deal</button>
          <button type="button" class="cpk-go cpk-draw" data-testid="vp-draw" hidden>Draw</button>
        </div>
        <div class="cpk-actions" data-won hidden>
          <button type="button" class="cpk-go" data-testid="vp-collect" style="max-width:48%">Collect</button>
          <button type="button" class="cpk-go cpk-draw" data-testid="vp-double" style="max-width:48%;margin-left:4%">Double</button>
        </div>
      </div>
      <div class="cpk-hist"></div>
    </div>`;

  const $ = s => el.querySelector(s);
  const slots = [...el.querySelectorAll('.cpk-slot')];
  const handEl = $('.cpk-hand'), hintEl = $('.cpk-hint'), resultEl = $('.cpk-result'), duMsg = $('.cpk-du-msg');
  const dealBtn = $('[data-testid="vp-deal"]'), drawBtn = $('[data-testid="vp-draw"]');
  const wonRow = $('[data-won]'), collectBtn = $('[data-testid="vp-collect"]'), doubleBtn = $('[data-testid="vp-double"]');
  const betBox = $('.cpk-bet');
  const bet = casino.betInput(betBox, { initial: 100, testid: 'vp-bet', step: () => coins });
  jackpotBoard($('.cpk-jp'), { compact: true, testid: 'vp-jackpots' });
  const hist = historyPanel($('.cpk-hist'), casino, 'poker', { testid: 'vp-history' });

  let view = null;        // the open round's view, or null
  let cards = [null, null, null, null, null];
  let held = new Set();
  let busy = false;
  let seenJp = 0;

  const phase = () => (view && view.status === 'open' ? (view.legacy ? 'deal' : view.phase) : null);
  const curGame = () => (view && view.game) || game;

  function paintPaytable(key, win) {
    const g = GAMES[curGame()];
    const c = view && view.coins ? Number(view.coins) : coins;
    $('[data-title]').textContent = `Picky's ${g.name}`;
    $('[data-sub]').textContent = `${g.short} · ${(g.rtp * 100).toFixed(2)}% with perfect play on max coins`;
    $('.cpk-pay thead').innerHTML = `<tr><th>Hand</th>${[1, 2, 3, 4, 5].map(n => `<th class="${n === c ? 'cpk-col' : ''}">${n}</th>`).join('')}</tr>`;
    $('.cpk-pay tbody').innerHTML = g.table.map(row => `<tr data-key="${row[0]}" class="${row[0] === key ? 'cpk-on' + (win ? ' cpk-win' : '') : ''}"><td>${row[1]}</td>`
      + [1, 2, 3, 4, 5].map(n => `<td class="${n === c ? 'cpk-col' : ''}">${fmt(rowPay(row, n))}</td>`).join('') + '</tr>').join('');
    el.querySelectorAll('[data-g]').forEach(b => { b.setAttribute('aria-pressed', String(b.dataset.g === curGame())); b.disabled = !!phase() || busy; });
    el.querySelectorAll('[data-coins]').forEach(b => { b.setAttribute('aria-pressed', String(Number(b.dataset.coins) === c)); b.disabled = !!phase() || busy; });
    const du = $('[data-du]'); du.setAttribute('aria-pressed', String(doubleOn)); du.disabled = busy;
  }

  function paintCards(flip = []) {
    const dbl = phase() === 'double';
    slots.forEach((s, i) => {
      const key = String(cards[i]) + (dbl ? 'd' : '');
      if (s.dataset.c !== key || flip.includes(i)) {
        s.querySelector('.cpk-cw').innerHTML = cardFace(cards[i], curGame() === 'deuces' && !dbl);
        s.dataset.c = key;
      }
      s.classList.toggle('cpk-held', !dbl && held.has(i));
      s.classList.toggle('cpk-dealer', dbl && i === 0);
      s.querySelector('.cpk-hold').textContent = dbl ? (i === 0 ? 'DEALER' : 'PICK') : 'HELD';
      s.setAttribute('aria-pressed', String(held.has(i)));
      const live = (phase() === 'deal') || (dbl && i > 0);
      s.setAttribute('aria-disabled', String(!live || busy));
      s.setAttribute('aria-label', cardAria(cards[i]) + (held.has(i) ? ', held' : ''));
      const k = flip.indexOf(i);
      if (k >= 0) {
        const card = s.querySelector('.cpk-card');
        card.classList.add('cpk-flip');
        card.style.animationDelay = `${k * PACE.CARD_MS}ms`;   // one at a time
      }
    });
  }

  function paintMode() {
    const ph = phase();
    dealBtn.hidden = ph === 'deal' || ph === 'won' || ph === 'double';
    drawBtn.hidden = ph !== 'deal';
    wonRow.hidden = ph !== 'won';
    doubleBtn.disabled = busy || !(view && view.can_double);
    dealBtn.disabled = drawBtn.disabled = collectBtn.disabled = busy;
    bet.disable(!!ph || busy);
  }

  function jackpots(v) {
    const list = (v && v.jackpots) || [];
    if (list.length > seenJp) celebrate(list.slice(seenJp), casino);
    seenJp = list.length;
  }

  // the flipped cards have all landed (one at a time, PACE.CARD_MS apart)
  const landMs = flip => (flip.length ? (flip.length - 1) * PACE.CARD_MS + 350 + PACE.RESULT_BEAT_MS : 0);

  function show(v, flip = []) {
    view = v && v.status === 'open' ? v : null;
    const ph = phase();
    if (ph === 'double') {
      const d = v.double || {};
      cards = [d.dealer, ...(d.cards || [null, null, null, null])];
      duMsg.textContent = 'Double up: pick a card that beats the dealer';
      hintEl.textContent = `Win ${fmt(v.pending)} doubles to ${fmt(2 * v.pending)}`;
      resultEl.textContent = '';
    } else if (ph === 'won') {
      cards = v.cards.slice();
      held = new Set(v.held || []);
      const d = v.double;
      duMsg.textContent = d && d.result ? (d.result === 'win' ? `Doubled! ${v.doubles} of 5` : 'Push, same card. Your win stands') : '';
      if (d && d.result && d.cards) cards = [d.dealer, ...d.cards];
      handEl.textContent = v.hand_name || '';
      hintEl.textContent = v.can_double ? 'Collect it, or double it' : 'Collect your win';
      resultEl.textContent = '';
      const t = `${v.hand_name || 'Win'}! +${fmt(v.pending)}`;
      setTimeout(() => { if (phase() === 'won') { resultEl.textContent = t; resultEl.classList.add('cpk-won'); } }, landMs(flip));
    } else if (ph === 'deal') {
      cards = v.cards.slice();
      held = new Set();
      handEl.textContent = v.hand_name || (v.legacy ? v.hand : '') || '';
      hintEl.textContent = 'Tap cards to hold, then Draw';
      duMsg.textContent = '';
      resultEl.textContent = '';
      resultEl.classList.remove('cpk-won');
    }
    paintCards(flip);
    paintPaytable(ph === 'deal' || ph === 'won' ? v.hand : null, ph === 'won');
    paintMode();
  }

  async function showDone(v, flip) {
    view = null;
    const d = v.double;
    const lostDouble = d && d.result === 'lose';
    if (lostDouble && d.cards) cards = [d.dealer, ...d.cards];
    else { cards = (v.cards || cards).slice(); held = new Set(v.held || []); }
    const pay = Number(v.payout || 0);
    const won = pay > 0;
    const name = v.hand_name || '';
    // the cards land first, then the result (it stays until the next deal)
    resultEl.textContent = ''; handEl.textContent = '';
    paintCards(flip);
    await sleep(landMs(flip));
    handEl.textContent = won ? name : '';
    duMsg.textContent = lostDouble ? 'Dealer wins the double. Gone.' : '';
    hintEl.textContent = 'Deal again?';
    resultEl.textContent = won ? `${name || 'Win'}! +${fmt(pay)}` : lostDouble ? 'Lost the double' : 'No win';
    resultEl.classList.toggle('cpk-won', won);
    paintCards();
    paintPaytable(won && !lostDouble ? v.hand : null, won);
    paintMode();
    const k = v.hand;
    if (lostDouble) casino.say('Greedy. I respect it. I also keep it.');
    else if (BIG[k]) casino.say(pick(k === 'royal' ? QUIPS.royal : k === 'sf' ? QUIPS.sf : QUIPS.quads));
    else if (won && pay <= Number(v.bet) && Math.random() < 0.25) casino.say(pick(QUIPS.small));
    else if (!won && Math.random() < 0.3) casino.say(pick(QUIPS.none));
  }

  async function call(fn, args, { holdBalance = false } = {}) {
    const v = await casino.rpc(fn, args);
    if (!holdBalance) casino.setBalance(v.balance);   // a finished round's balance waits for the reveal
    jackpots(v);
    return v;
  }

  async function finishRound(v, flip) {
    // no double up wanted: bank the win right away, like a real machine
    if (v.status === 'open' && v.phase === 'won' && !doubleOn) v = await call('casino_vpx_collect', {}, { holdBalance: true });
    if (v.status === 'open') { casino.setBalance(v.balance); show(v, flip); }
    else {
      await showDone(v, flip);
      await balanceAfterResult(casino, Number(v.balance));
      hist.refresh(); casino.roundOver();
    }
  }

  async function deal() {
    if (busy || phase()) return;
    if (bet.held) return;
    const sp = splitBet(bet.value, coins);
    if (!sp) { casino.toast(`Bet has to split evenly into ${coins} coin${coins > 1 ? 's' : ''}.`); return; }
    bet.placed(bet.value);
    busy = true; paintMode();
    try {
      seenJp = 0;
      const v = await call('casino_vpx_deal', { p_game: game, p_coins: sp.coins, p_coin: sp.coin });
      busy = false;
      show(v, [0, 1, 2, 3, 4]);
    } catch (err) {
      casino.toast(err.message);
    } finally {
      busy = false; paintMode(); paintPaytable(null, false);
    }
  }

  async function draw() {
    if (busy || phase() !== 'deal') return;
    busy = true; paintMode(); paintCards();
    const before = cards.slice();
    try {
      const v = await call('casino_vpx_draw', { p_holds: [...held].sort() }, { holdBalance: true });
      const after = v.cards || [];
      await finishRound(v, [0, 1, 2, 3, 4].filter(i => !held.has(i) || before[i] !== after[i]));
    } catch (err) {
      casino.toast(err.message);
      await resume();
    } finally {
      busy = false; paintMode(); paintCards();
    }
  }

  async function collect() {
    if (busy || phase() !== 'won') return;
    busy = true; paintMode();
    try { const v = await call('casino_vpx_collect', {}, { holdBalance: true }); await finishRound(v, []); } catch (err) { casino.toast(err.message); await resume(); }
    busy = false; paintMode();
  }

  async function double() {
    if (busy || phase() !== 'won') return;
    busy = true; paintMode();
    try { const v = await call('casino_vpx_double', {}); busy = false; show(v, [0, 1, 2, 3, 4]); } catch (err) { casino.toast(err.message); await resume(); }
    busy = false; paintMode(); paintCards();
  }

  async function pickCard(i) {
    if (busy || phase() !== 'double' || i < 1) return;
    busy = true; paintMode();
    try {
      const v = await call('casino_vpx_pick', { p_idx: i - 1 }, { holdBalance: true });
      await finishRound(v, [1, 2, 3, 4]);
    } catch (err) { casino.toast(err.message); await resume(); }
    busy = false; paintMode(); paintCards();
  }

  function toggle(i) {
    if (phase() === 'double') { pickCard(i); return; }
    if (phase() !== 'deal' || busy) return;
    if (held.has(i)) held.delete(i); else held.add(i);
    paintCards();
  }

  async function resume() {
    try {
      const v = await casino.rpc('casino_vpx_state', {});
      casino.setBalance(v.balance);
      seenJp = ((v && v.jackpots) || []).length;
      if (v.status === 'open') {
        bet.value = v.bet;
        if (v.coins) coins = Number(v.coins);
        show(v, []);
      } else {
        view = null;
        paintMode(); paintCards(); paintPaytable(null, false);
        if (!cards.some(c => c != null)) hintEl.textContent = 'Pick a game, a bet and hit Deal';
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
  el.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => {
    if (phase() || busy) return;
    game = b.dataset.g;
    try { localStorage.setItem(GAME_KEY, game); } catch { /* fine */ }
    paintPaytable(null, false); paintCards();
  }));
  el.querySelectorAll('[data-coins]').forEach(b => b.addEventListener('click', () => {
    if (phase() || busy) return;
    coins = Number(b.dataset.coins);
    paintPaytable(null, false);
  }));
  $('[data-du]').addEventListener('click', () => {
    doubleOn = !doubleOn;
    try { localStorage.setItem(DU_KEY, doubleOn ? '1' : '0'); } catch { /* fine */ }
    paintPaytable(view && view.hand, false);
    casino.toast(doubleOn ? 'Double up on: after a win you can collect or double it.' : 'Double up off: wins go straight to your balance.');
  });
  dealBtn.addEventListener('click', deal);
  drawBtn.addEventListener('click', draw);
  collectBtn.addEventListener('click', collect);
  doubleBtn.addEventListener('click', double);

  paintPaytable(null, false);
  paintMode();
  resume();
}
