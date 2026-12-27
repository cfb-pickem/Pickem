// js/casino/ten.js: Picky's Ten, one blackjack contest a day (docs/casino.md, "Picky's Ten").
//
// Everybody starts with 1,000 points and gets the same ten hands. Points aren't Picky Bucks: no balance moves here and the
// prize is the title. Postgres deals and keeps the score (casino_ten_bet, casino_ten_act); a reload lands back on the same hand.
// Nobody sees anybody else's score or cards before their own ten are played.
import { fmt } from './ui.js';
import { RANKS, SUITS, cardRank, cardSuit, isRed, handTotal } from './blackjackLogic.js';
import { PACE, reducedMotion, sleep } from './pace.js';
import { countUp } from './fx.js';
import { unlock, scheduleClick, fanfare } from '../slotsound.js';
import { freshShell } from './fresh.js';
import { wall, loadWall, setTen, ordinal, lastLine } from './wall.js';
import { every, BACKGROUND_MS } from './pulse.js';

const CSS = `
.ct{max-width:34rem;margin:0 auto;padding:.75rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.ct-top{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem}
.ct-top h2{margin:0;font:600 1.05rem/1.1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.ct-pts{font:600 1.5rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);white-space:nowrap}
.ct-pts small{margin-left:.3rem;font:400 .75rem 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.ct-pips{display:grid;grid-template-columns:repeat(10,1fr);gap:.2rem;margin:.6rem 0}
.ct-pips span{padding:.22rem 0;border-radius:4px;text-align:center;font:500 .66rem/1.1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-muted,#a29d8e);background:var(--cz-panel-2,#1a201c);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.ct-pips .is-now{border-color:var(--cz-brass,#c9a24a);color:var(--cz-ivory,#efe8d6)}
.ct-pips .w{color:var(--cz-win,#7cc48a)}.ct-pips .l{color:var(--cz-loss,#e07b6e)}
.ct-felt{padding:.7rem .5rem;border-radius:var(--cz-r,10px);background:radial-gradient(110% 90% at 50% 0,var(--cz-felt,#14432f),var(--cz-felt-dark,#0d3022));min-height:19.5rem;display:flex;flex-direction:column;justify-content:space-between;gap:.4rem}
.ct-who{text-align:center;font:500 .8rem/1.2 'Oswald',sans-serif;letter-spacing:.05em;color:var(--cz-ivory,#efe8d6)}
.ct-who b{font-weight:600;font-variant-numeric:tabular-nums}
.ct-cards{display:flex;justify-content:center;min-height:86px;margin-top:.3rem}
.ct-card{position:relative;flex:none;width:60px;height:86px;border-radius:7px;color:#111;background:linear-gradient(160deg,#fff 0%,#f7f4ec 100%);box-shadow:0 1px 0 rgba(0,0,0,.25),0 4px 8px rgba(0,0,0,.45)}
.ct-card.red{color:#c41230}
.ct-card+.ct-card{margin-left:-22px}
.ct-card i{position:absolute;top:4px;left:6px;font:700 1.3rem/1 'Oswald',sans-serif;font-style:normal}
.ct-card u{position:absolute;top:1.65rem;left:6px;font-size:1rem;line-height:1;text-decoration:none}
.ct-card s{position:absolute;right:6px;bottom:4px;font-size:2rem;line-height:1;text-decoration:none}
.ct-card.back{background:repeating-linear-gradient(45deg,#7a1f24 0 5px,#8e2626 5px 10px);box-shadow:inset 0 0 0 3px #f7f4ec,0 4px 8px rgba(0,0,0,.45)}
.ct-card.in{animation:ctIn .32s cubic-bezier(.2,.8,.3,1) both}
.ct-card.flip{animation:ctFlip .36s ease-out both}
@keyframes ctIn{from{opacity:0;transform:translate(120px,-90px) rotate(14deg)}}
@keyframes ctFlip{from{transform:rotateY(90deg)}}
.ct-hands{display:flex;justify-content:center;gap:.5rem}
.ct-hand{flex:0 1 auto;min-width:0;padding:.2rem .4rem .3rem;border-radius:8px;border:1px solid transparent}
.ct-hands.many .ct-hand.on{border-color:var(--cz-brass-hi,#dfbd6e)}
.ct-hands.many .ct-card{width:44px;height:64px}.ct-hands.many .ct-cards{min-height:64px}
.ct-hands.many .ct-card s{display:none}.ct-hands.many .ct-card+.ct-card{margin-left:-20px}
.ct-say{min-height:1.6rem;text-align:center;font:600 1.15rem/1.35 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.ct-say.w{color:var(--cz-win,#7cc48a)}.ct-say.l{color:#f0a094}
.ct-ctrl{min-height:7.2rem;margin-top:.6rem}
.ct-row{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:.4rem}
.ct-row button,.ct-more{min-height:48px;padding:0 .3rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;cursor:pointer;
  font:600 .95rem 'Oswald',sans-serif;letter-spacing:.04em;color:var(--cz-ivory,#efe8d6)}
.ct-row button:disabled{opacity:.35;cursor:default}
.ct-row button[aria-pressed="true"]{background:var(--cz-ivory,#efe8d6);color:#17130a;border-color:var(--cz-ivory,#efe8d6)}
.ct .cz-btn{margin-top:.5rem}
.ct-note{margin:.6rem 0 0;text-align:center;font-size:.8rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.ct-land{padding:.9rem .5rem .6rem;text-align:center}
.ct-land b{display:block;font:600 2.6rem/1.1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6)}
.ct-land p{margin:.2rem 0 0;font:500 1.05rem/1.35 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e)}
.ct-board{list-style:none;margin:.4rem 0 0;padding:0}
.ct-board li{border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.ct-board summary,.ct-mine{display:grid;grid-template-columns:2.4rem 1fr auto 1.1rem;align-items:center;min-height:46px;cursor:pointer;list-style:none;font:500 1rem/1.2 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.ct-mine{cursor:default;color:var(--cz-brass-hi,#dfbd6e)}
.ct-board summary::-webkit-details-marker{display:none}
.ct-board summary::after{content:'';justify-self:end;width:7px;height:7px;border:solid var(--cz-muted,#a29d8e);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.ct-board details[open] summary::after{transform:rotate(-135deg)}
.ct-board b{font-weight:600;font-variant-numeric:tabular-nums}
.ct-cmp{width:100%;margin:0 0 .6rem;border-collapse:collapse;font-size:.8rem;color:var(--cz-muted,#a29d8e)}
.ct-cmp th{padding:.2rem .25rem;text-align:left;font-weight:400}.ct-cmp td{padding:.2rem .25rem;font-variant-numeric:tabular-nums}
.ct-cmp .w{color:var(--cz-win,#7cc48a)}.ct-cmp .l{color:var(--cz-loss,#e07b6e)}
@media (max-width:480px){.ct{padding:.55rem}.ct-felt{min-height:17.5rem;padding:.5rem .3rem}.ct-ctrl{margin-top:.45rem;min-height:6.6rem}}
@media (prefers-reduced-motion:reduce){.ct-card.in,.ct-card.flip{animation:none}}
`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signed = n => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n));
const cls = n => (n > 0 ? 'w' : n < 0 ? 'l' : '');

/** Pure: the bets on offer: the usual ones this stack can cover, and all of it when that's less than the most allowed. */
export function betChoices(stack, { min, max }) {
  const top = Math.min(max, stack), out = [50, 100, 200, 300, 500].filter(b => b >= min && b <= top);
  if (!out.includes(top)) out.push(top);
  return out;
}
/** Pure: the hand in one line. */
export function sayHand(l) {
  const one = l.hands.length === 1 ? l.hands[0] : null;
  if (one?.result === 'blackjack') return `Blackjack. ${signed(l.net)}`;
  if (one?.result === 'bust') return `Bust. ${signed(l.net)}`;
  if (l.net === 0) return one ? 'Push' : 'Even';
  if (l.net > 0) return `${l.dealer_total > 21 ? 'Dealer busts. ' : ''}${signed(l.net)}`;
  return `${l.dealer.length === 2 && l.dealer_total === 21 ? 'Dealer blackjack. ' : ''}${signed(l.net)}`;
}
const cell = l => (l ? `<td class="${cls(l.net)}">${signed(l.net)}</td><td>${l.hands.map(h => h.total).join(', ')} v ${l.dealer_total}</td>` : '<td></td><td></td>');

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  if (!document.getElementById('casino-ten-css')) {
    const s = document.createElement('style');
    s.id = 'casino-ten-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  let v = null, busy = true, bet = 100, table = null, landed = false;   // table: what's on the felt right now
  const beat = ms => (reducedMotion() || document.hidden ? Promise.resolve() : sleep(ms));
  const tick = () => scheduleClick(0, 0.5, 0.4);   // silent unless casino sound is on
  const card = (c, how) => (c === null ? `<div class="ct-card back ${how}" aria-label="face down"></div>`
    : `<div class="ct-card ${isRed(c) ? 'red' : ''} ${how}" role="img" aria-label="${RANKS[cardRank(c)]}${SUITS[cardSuit(c)]}"><i>${RANKS[cardRank(c)]}</i><u>${SUITS[cardSuit(c)]}</u><s>${SUITS[cardSuit(c)]}</s></div>`);

  function felt() {
    const t = table, total = c => (c.length ? handTotal(c) : '');
    const up = t.dealer.filter(c => c !== null);
    return `<div><div class="ct-who">Dealer <b data-testid="ten-dealer-total">${total(up)}</b></div><div class="ct-cards" data-testid="ten-dealer">${t.dealer.map((c, i) => card(c, t.fresh === `d${i}` ? (t.flip ? 'flip' : 'in') : '')).join('')}</div></div>
      <div class="ct-say ${t.cls || ''}" data-testid="ten-say" role="status">${t.say || ''}</div>
      <div class="ct-hands ${t.hands.length > 1 ? 'many' : ''}">${t.hands.map((h, i) => `<div class="ct-hand ${i === t.active ? 'on' : ''}" data-testid="ten-hand"><div class="ct-cards">${h.cards.map((c, k) => card(c, t.fresh === `h${i}.${k}` ? 'in' : '')).join('')}</div>
        <div class="ct-who"><b>${total(h.cards)}</b>${h.bet ? ` for ${fmt(h.bet)}` : ''}</div></div>`).join('') || '<div class="ct-cards"></div>'}</div>`;
  }
  const paintFelt = () => { const f = el.querySelector('.ct-felt'); if (f) f.innerHTML = felt(); };

  function draw() {
    if (!v?.on) { el.innerHTML = `<div class="cz-loading" data-testid="ten-off">Picky's Ten is off for now.</div>`; return; }
    const me = v.me || { stack: v.rules.stack, hand_no: 0, done: false, log: [], live: null };
    if (me.done && landed) return drawBoard(me);
    const next = me.log.length + 1;   // the hand in play, or the next one
    el.innerHTML = `<section class="ct" data-testid="ten">
      <div class="ct-top"><h2>${me.done ? 'All ten played' : `Hand ${Math.min(next, v.rules.hands)} of ${v.rules.hands}`}</h2><div class="ct-pts"><span data-testid="ten-stack">${fmt(me.stack)}</span><small>points</small></div></div>
      <div class="ct-pips" aria-label="Your hands so far">${Array.from({ length: v.rules.hands }, (_, i) => { const l = me.log[i]; return `<span class="${l ? cls(l.net) : i === next - 1 && !me.done ? 'is-now' : ''}">${l ? signed(l.net) : i + 1}</span>`; }).join('')}</div>
      <div class="ct-felt">${felt()}</div>
      <div class="ct-ctrl">${controls(me, next)}</div>
      ${me.log.length || me.live ? '' : `<p class="ct-note">Everybody gets these same ten hands today, one try each. Points aren't Picky Bucks: your balance doesn't move. Most points takes the day, and the board opens when your ten are done.</p>`}
    </section>`;
    el.querySelectorAll('[data-bet]').forEach(b => b.addEventListener('click', () => { bet = Number(b.dataset.bet); el.querySelectorAll('[data-bet]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
    el.querySelector('[data-deal]')?.addEventListener('click', () => go('casino_ten_bet', { p_bet: bet }));
    el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => go('casino_ten_act', { p_action: b.dataset.act })));
    el.querySelector('[data-land]')?.addEventListener('click', () => { landed = true; draw(); casino.intoView(); const mine = v.board.find(b => b.me); if (mine.place === 1 && v.finished > 1) fanfare(); });
  }
  function controls(me, next) {
    if (me.done) return `<button type="button" class="cz-btn" data-land data-testid="ten-land">${me.stack ? 'See where you landed' : 'Out of points. See the board'}</button>`;
    if (me.live) {
      const c = me.live.can;
      return `<div class="ct-row"><button type="button" data-act="hit" data-testid="ten-hit">Hit</button><button type="button" data-act="stand" data-testid="ten-stand">Stand</button></div>
        <div class="ct-row" style="margin-top:.4rem"><button type="button" data-act="double" data-testid="ten-double" ${c.double ? '' : 'disabled'}>Double</button><button type="button" data-act="split" data-testid="ten-split" ${c.split ? '' : 'disabled'}>Split</button></div>`;
    }
    const all = betChoices(me.stack, v.rules);
    if (!all.includes(bet)) bet = all.filter(b => b <= bet).pop() || all[0];
    return `<div class="ct-row" role="group" aria-label="Bet, in points">${all.map(b => `<button type="button" data-bet="${b}" data-testid="ten-bet-${b}" aria-pressed="${b === bet}">${b === me.stack ? `All ${fmt(b)}` : fmt(b)}</button>`).join('')}</div>
      <button type="button" class="cz-btn" data-deal data-testid="ten-deal">Deal hand ${next}</button>`;
  }
  function drawBoard(me) {
    const mine = v.board.find(b => b.me), alone = v.board.length === 1;
    const ends = new Date(v.ends_at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    el.innerHTML = `<section class="ct" data-testid="ten-board">
      <div class="ct-top"><h2>Picky's Ten</h2></div>
      <div class="ct-land"><b data-testid="ten-score">${fmt(me.stack)}</b><p>${alone ? "First one in. That's the score to beat." : `${ordinal(mine.place)} of ${v.board.length} so far`}</p></div>
      <ol class="ct-board">${v.board.map(b => `<li data-testid="ten-board-row">${b.me ? `<div class="ct-mine"><span>${b.place}</span><span>You</span><b>${fmt(b.score)}</b></div>`
    : `<details><summary><span>${b.place}</span><span>${esc(b.name)}</span><b>${fmt(b.score)}</b></summary>
        <table class="ct-cmp"><thead><tr><th scope="col">Hand</th><th scope="col" colspan="2">${esc(b.name)}</th><th scope="col" colspan="2">You</th></tr></thead><tbody>${Array.from({ length: v.rules.hands }, (_, i) => `<tr><th scope="row">${i + 1}</th>${cell(b.log[i])}${cell(me.log[i])}</tr>`).join('')}</tbody></table></details>`}</li>`).join('')}</ol>
      <p class="ct-note">${alone ? '' : 'Tap a name to see how they played your cards. '}Today's Ten closes ${ends}.${v.last ? ` ${esc(lastLine(v.last))}` : ''}</p></section>`;
  }

  const show = async (key, ms = PACE.CARD_MS, flip = false) => { table.fresh = key; table.flip = flip; paintFelt(); tick(); await beat(ms); };
  // From what's on the felt to what the server answered, one card at a time; the result only after the last one.
  async function play(prev, next) {
    const live = next.me.live, done = live ? null : next.me.log[next.me.log.length - 1];
    const hands = live ? live.hands : done.hands, dealer = live ? [live.dealer[0], null] : done.dealer;
    if (!prev.me?.live) {
      table = { dealer: [], hands: [{ cards: [], bet: hands[0].bet }], active: 0 };
      table.hands[0].cards.push(hands[0].cards[0]); await show('h0.0');
      table.dealer.push(dealer[0]); await show('d0');
      table.hands[0].cards.push(hands[0].cards[1]); await show('h0.1');
      table.dealer.push(null); await show('d1');
    }
    if (hands.length > table.hands.length) {   // a split: the pair moves apart, then a card on each
      const i = table.active, [a, b] = table.hands[i].cards;
      table.hands.splice(i, 1, { cards: [a], bet: table.hands[i].bet }, { cards: [b], bet: table.hands[i].bet });
      table.fresh = ''; paintFelt(); await beat(300);
    }
    for (let i = 0; i < hands.length; i++) {
      table.hands[i].bet = hands[i].bet;
      while (table.hands[i].cards.length < hands[i].cards.length) { table.active = i; table.hands[i].cards.push(hands[i].cards[table.hands[i].cards.length]); await show(`h${i}.${table.hands[i].cards.length - 1}`); }
    }
    if (live) { table.active = live.active; table.fresh = ''; return; }
    table.active = -1;
    if (table.dealer[1] === null) { table.dealer[1] = dealer[1]; await show('d1', PACE.CARD_MS, true); }
    while (table.dealer.length < dealer.length) { table.dealer.push(dealer[table.dealer.length]); await show(`d${table.dealer.length - 1}`, PACE.CARD_MS + 100); }
    await beat(PACE.RESULT_BEAT_MS);
    table.fresh = ''; table.say = sayHand(done); table.cls = cls(done.net);
  }
  async function go(fn, args) {
    if (busy) return;
    busy = true; unlock();
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    if (fn === 'casino_ten_bet') { table = { dealer: [], hands: [], active: -1 }; paintFelt(); }
    const prev = v;
    try {
      const next = await casino.rpc(fn, args);
      if (fn === 'casino_ten_bet') { const p = el.querySelector('[data-testid="ten-stack"]'); if (p) p.textContent = fmt((prev.me?.stack ?? prev.rules.stack) - args.p_bet); }
      await play(prev, next);
      v = next;
      setTen(v);
      draw();
      const was = v.me.live ? null : v.me.stack - (v.me.log[v.me.log.length - 1].net + v.me.log[v.me.log.length - 1].bet);
      if (was !== null && was !== v.me.stack && !reducedMotion()) countUp(el.querySelector('[data-testid="ten-stack"]'), was, v.me.stack, { ms: 500 });
    } catch (e) {
      casino.toast(e.message);
      await look();
    } finally { busy = false; }
  }
  // Pick up where the server says we are: a reload, a lost answer, a new day.
  function settle(ten) {
    v = ten;
    const me = v?.me, l = me?.live, last = me?.log?.[me.log.length - 1];
    table = l ? { dealer: [l.dealer[0], null], hands: l.hands.map(h => ({ cards: [...h.cards], bet: h.bet })), active: l.active }
      : last ? { dealer: last.dealer, hands: last.hands, active: -1, say: sayHand(last), cls: cls(last.net) } : { dealer: [], hands: [], active: -1 };
    if (me?.done) landed = true;
    draw();
  }
  async function look() {
    try { settle((await loadWall()).ten); } catch { if (!v) el.innerHTML = '<div class="cz-loading">No answer. Open this again in a minute.</div>'; }
  }
  const open = () => document.body.dataset.czTab === 'ten';
  // Coming back to it, and once a minute with the board up: somebody else may have finished.
  every(BACKGROUND_MS, () => { if (open() && !busy && v?.me?.done && landed && !el.querySelector('details[open]')) look(); });
  if (wall()?.ten) { settle(wall().ten); busy = false; } else look().finally(() => { busy = false; });
}
