// js/casino/title.js: "Our playoffs" inside the Sports tab. Who wins the league's own pick'em playoffs, for play money.
//
// casino_title_state() is all of it: each contender's chance and price, why betting is shut, and which one I'm allowed
// to back. casino_title_bet() takes the price on the page or nothing. The chances, the closing times, the rule that a
// contender may only back themselves, and paying are the server's (supabase/migrations/*_casino_playoff_odds.sql). The
// numbers use only what every member can already see: nothing here may ever hint at a hidden pick.
import { fmt } from './ui.js';
import { payout, priceText, dayTimeText } from './sportsLogic.js';

export const chanceText = p => (p <= 0 ? 'Out' : p >= 0.995 ? '>99%' : p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);

/** What the line above the board says. */
export function statusText(st) {
  const names = ids => (ids || []).map(id => (st.field.find(f => f.id === String(id)) || {}).name).filter(Boolean).join(' and ');
  if (st.shut === 'decided') {
    const won = names(st.paid && st.paid.length ? st.paid : st.champs);
    return won ? `${won} ${(st.paid || st.champs).length > 1 ? 'share' : 'won'} it. ${st.paid ? 'Bets are paid.' : 'Bets pay about half an hour after the last game is graded.'}` : 'As good as decided, so betting is over.';
  }
  if (st.shut === 'playing') return 'A playoff game is on. The odds move with the score. Betting opens again once it\'s graded.';
  if (st.shut === 'kickoff') return 'Betting is closed for the next kickoff.';
  if (st.shut === 'updating') return 'Something just changed. Betting opens again in a few minutes.';
  const left = `${st.left} playoff ${st.left === 1 ? 'game' : 'games'} left.`;
  return st.next_at ? `${left} Betting closes 10 minutes before the next one, ${dayTimeText(st.next_at)}.` : left;
}

/** Can this contender be backed by me right now? */
export const canBack = (st, f) => !st.shut && f.price != null && (!st.mine || st.mine === f.id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.ctt-say{font-size:.88rem;line-height:1.45;color:var(--cz-muted,#a29d8e);margin:.1rem .1rem .7rem}
.ctt-r{display:grid;grid-template-columns:minmax(0,1fr) 3.2rem 5rem;gap:.6rem;align-items:center;padding:.55rem .7rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);margin-bottom:.45rem}
.ctt-r p{margin:0;font:500 1.05rem/1.2 'Oswald',sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ctt-r small{font:400 .78rem/1.3 'Roboto',sans-serif;color:var(--cz-muted,#a29d8e)}
.ctt-r>b{font:500 1.1rem/1 'Oswald',sans-serif;text-align:right;font-variant-numeric:tabular-nums}
.ctt-r.is-out p,.ctt-r.is-out>b{color:var(--cz-muted,#a29d8e)}
.ctt-b{grid-column:1/-1;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));padding-top:.6rem}
`;
const RULES = `<details class="csb-rules" data-testid="title-rules"><summary>How it works</summary><ul>
<li>One bet, one question: who wins our pick'em playoffs.</li>
<li>If you're still in the playoffs, you can only bet on yourself. If you're out, bet on anyone.</li>
<li>The chances use what everyone can already see: graded games, picks that have shown, live scores and the betting lines. Hidden picks are never used. Until they show, a game counts the same for everybody.</li>
<li>Your price locks when you place the bet. The chances add up to 100%, and the prices keep a small cut for the house.</li>
<li>Betting closes 10 minutes before each playoff kickoff and opens again a few minutes after that game is graded.</li>
<li>Bets pay by themselves about half an hour after the last game is graded. League tiebreakers count. If a tie can't be broken, bets on those players pay their share.</li>
<li>If you're out and a score correction puts you back in, a bet you made on somebody else is refunded.</li></ul></details>`;

/** Mounts into the Sports tab's pane. onPlaced() after a bet; refresh() asks the server again. */
export function mountTitle(el, casino, { onPlaced } = {}) {
  if (!document.getElementById('casino-title-css')) {
    const s = document.createElement('style');
    s.id = 'casino-title-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  el.innerHTML = `<div data-say class="ctt-say" data-testid="title-status" aria-live="polite">Getting the odds...</div><div data-rows></div>${RULES}`;
  const say = el.querySelector('[data-say]'), rows = el.querySelector('[data-rows]');
  const box = document.createElement('div');            // one bet box, moved under whoever is picked
  box.className = 'ctt-b';
  box.innerHTML = `<div data-bet></div><div class="csb-sum"><span></span><span>Pays <b data-pays data-testid="title-pays"></b></span></div>
    <div class="csb-msg" data-msg aria-live="polite" data-testid="title-msg"></div><button type="button" class="cz-btn" data-go data-testid="title-place"></button>`;
  let st = null, pick = null, price = null, key = null, busy = false, msg = '', bet = null, shown = '';
  const pickOne = id => { const f = st.field.find(x => x.id === id); pick = f ? id : null; price = f ? f.price : null; key = crypto.randomUUID(); msg = ''; };

  function draw() {
    if (!st) return;
    say.textContent = st.shut === 'off' ? 'This one is closed right now. Bets already placed still pay.' : statusText(st)
      + (st.mine && !st.shut ? ' You\'re still in it, so you can only bet on yourself.' : '');
    const f = st.field.find(x => x.id === pick);
    if (!f || !canBack(st, f)) { if (!busy) pick = null; }
    const html = st.field.map(x => `<div class="ctt-r${x.p <= 0 ? ' is-out' : ''}" data-testid="title-row" data-team="${esc(x.id)}">
      <div><p>${esc(x.name)}</p><small>${x.points} ${x.points === 1 ? 'point' : 'points'}${st.mine === x.id ? ', you' : ''}</small></div><b>${chanceText(x.p)}</b>
      ${x.price == null ? '<span></span>' : `<button type="button" class="csb-o" data-pick="${esc(x.id)}" aria-pressed="${x.id === pick}"${canBack(st, x) ? '' : ' disabled'} aria-label="${esc(x.name)} at ${priceText(x.price)}">${priceText(x.price)}</button>`}</div>`).join('');
    if (html !== shown) { box.remove(); rows.innerHTML = html; shown = html; }
    const row = pick && rows.querySelector(`[data-team="${CSS_escape(pick)}"]`);
    if (row && box.parentElement !== row) row.appendChild(box);
    if (!row) { box.remove(); return; }
    if (!bet) bet = casino.betInput(box.querySelector('[data-bet]'), { testid: 'title-bet' });
    const moved = f && f.price !== price, stake = bet.value, pays = payout(stake, [f ? f.price : price]);
    box.querySelector('[data-pays]').textContent = fmt(pays);
    box.querySelector('[data-msg]').textContent = msg || (moved ? `The price moved from ${priceText(price)}.` : pays > st.max_payout ? `Bets here can pay ${fmt(st.max_payout)} at most. Lower the bet.` : '');
    const go = box.querySelector('[data-go]');
    go.disabled = busy; go.textContent = busy ? 'Placing...' : `Bet ${fmt(stake)} on ${f ? f.name : ''}`;
  }
  async function refresh() {
    try { st = await casino.rpc('casino_title_state'); }
    catch (e) { if (!st) say.textContent = e.message; return; }
    casino.setBalance(st.balance, { bg: true });
    draw();
  }
  async function place() {
    const f = st && st.field.find(x => x.id === pick);
    if (busy || !f || !bet || bet.held) return;
    const stake = bet.value; let done = false;
    price = f.price; busy = true; msg = ''; bet.disable(true); draw();     // the price on the button's row is the one they take
    try {
      const r = await casino.rpc('casino_title_bet', { p_pick: Number(pick), p_price: price, p_stake: stake, p_key: key });
      if (r.ok) {
        bet.placed(stake); casino.setBalance(r.balance);
        casino.toast(`Bet placed: ${fmt(r.ticket.stake)} to get ${fmt(r.ticket.pays)}.`);
        done = true;
      } else { msg = r.shut ? 'Betting just closed. Nothing was bet.' : 'The price just moved. Nothing was bet.'; key = crypto.randomUUID(); }
    } catch (e) { msg = e.message; }                                        // the key stays: trying again can't place it twice
    busy = false; bet.disable(false);
    if (done) pick = null;
    const why = msg;
    await refresh();
    if (why) { if (pick) { price = (st.field.find(x => x.id === pick) || {}).price; msg = why; draw(); } else casino.toast(why); }
    if (done) { onPlaced?.(); casino.roundOver(); }
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if (b.dataset.pick) { if (b.dataset.pick === pick) pick = null; else pickOne(b.dataset.pick); draw(); }
    else if (b.hasAttribute('data-go')) place();
    else if (b.closest('[data-bet]')) { msg = ''; draw(); }
  });
  el.addEventListener('input', () => { msg = ''; draw(); });
  el.addEventListener('change', draw);
  return { refresh };
}
const CSS_escape = s => String(s).replace(/[^\w-]/g, '');
