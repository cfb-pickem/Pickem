// js/casino/offers.js: Picky's Offers box and the commissioner's Promo desk.
//
// Picky DMs a player an offer with a link (casino.html?offer=<id>). The box under the
// Playing-now strip lists that player's live offers (casino_offers): Claim redeems one
// (casino_offer_redeem; the server checks owner, expiry and single use and pays it),
// free spins get a Spin button (casino_promo_spin, real slots draws on Picky's money),
// armed offers say what they're waiting for. The page decides nothing about money.
// The commissioner also gets the Promo desk (casino_promo_dash / casino_promo_admin):
// sent / redeemed / return rate by kind and segment, paused kinds, the kill switch.
import { fmt } from './ui.js';

const POLL_MS = 30000;
const WAITING = {
  reload_match: 'Armed. It pays on your next reload.',
  insurance: 'Armed. It pays on your next losing blackjack hand.',
  win_boost: 'Armed. It pays on your next win.',
};

const CSS = `
.czo{margin:.55rem 0 .35rem;border:1px solid rgba(218,165,32,.55);border-radius:.8rem;background:rgba(10,11,13,.92);overflow:hidden}
.czo-head{display:flex;align-items:center;gap:.5rem;width:100%;min-height:44px;padding:.45rem .75rem;border:0;background:linear-gradient(90deg,rgba(218,165,32,.25),rgba(218,165,32,.05));
  color:var(--cfp-ivory,#f5f0e0);font:600 .85rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer;text-align:left}
.czo-head b{color:var(--cfp-gold-2,#F0C75E)}
.czo-count{margin-left:auto;min-width:1.6rem;height:1.6rem;border-radius:999px;background:#b91c1c;color:#fff;display:grid;place-items:center;font-size:.8rem}
.czo-body{padding:.35rem .6rem .6rem}
.czo-card{display:flex;align-items:center;gap:.6rem;padding:.55rem .5rem;border-bottom:1px solid rgba(255,255,255,.08)}
.czo-card:last-child{border-bottom:0}
.czo-card.is-hot{outline:2px solid var(--cfp-gold-2,#F0C75E);border-radius:.5rem;animation:czo-pulse 1.2s ease-in-out 3}
@keyframes czo-pulse{50%{background:rgba(218,165,32,.18)}}
@media (prefers-reduced-motion: reduce){.czo-card.is-hot{animation:none}}
.czo-txt{flex:1;min-width:0}
.czo-title{font:600 1rem 'Oswald',sans-serif;color:var(--cfp-gold-2,#F0C75E)}
.czo-line{font-size:.85rem;color:#d1d5db}
.czo-meta{font-size:.72rem;color:#9ca3af;margin-top:.15rem}
.czo-btn{flex:none;min-height:44px;min-width:76px;padding:0 .9rem;border-radius:.55rem;border:0;cursor:pointer;
  background:linear-gradient(180deg,var(--cfp-gold-2,#F0C75E),var(--cfp-gold,#DAA520));color:#111;font:700 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czo-btn[disabled]{opacity:.5;cursor:default}
.czo-done{flex:none;font:600 .8rem 'Oswald',sans-serif;color:#86efac;letter-spacing:.06em}
.czo-foot{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-top:.35rem;flex-wrap:wrap}
.czo-link{min-height:36px;background:none;border:0;color:#9ca3af;font-size:.78rem;text-decoration:underline;cursor:pointer;padding:0 .2rem}
.czo-empty{color:#9ca3af;font-size:.85rem;padding:.35rem .2rem}
.czo-dash{margin-top:.5rem;border-top:1px dashed rgba(218,165,32,.4);padding-top:.5rem;font-size:.8rem;color:#e5e7eb}
.czo-dash h4{margin:.5rem 0 .25rem;font:600 .78rem 'Oswald',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#b4b9c2}
.czo-dash table{width:100%;border-collapse:collapse}
.czo-dash th,.czo-dash td{padding:.25rem .2rem;text-align:right;border-bottom:1px solid rgba(255,255,255,.06);white-space:nowrap}
.czo-dash th:first-child,.czo-dash td:first-child{text-align:left}
.czo-dash .is-paused{color:#fca5a5}
.czo-scroll{overflow-x:auto}
.czo-kill{min-height:40px;padding:0 .9rem;border-radius:.5rem;border:2px solid #b91c1c;background:#1f0b0b;color:#fecaca;font:700 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.czo-kill.is-on{background:#b91c1c;color:#fff}
.czo-mini{min-height:32px;margin-left:.35rem;padding:0 .45rem;border-radius:.4rem;border:1px solid rgba(255,255,255,.25);background:transparent;color:#e5e7eb;font-size:.72rem;cursor:pointer}
.czo-recent li{margin:.2rem 0;color:#d1d5db}
`;

function injectOnce() {
  if (document.getElementById('casino-offers-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-offers-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Under an hour it ticks every second (a bounce-back is use it or lose it in 10 minutes); the server
// enforces the expiry, the clock only shows it.
function left(at) {
  const s = (new Date(at).getTime() - Date.now()) / 1000;
  if (s <= 0) return 'expired';
  if (s < 3600) return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')} left`;
  if (s < 86400) return `${Math.floor(s / 3600)}h left`;
  return `${Math.floor(s / 86400)}d left`;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '-');

export function startOffers(casino, el) {
  if (!el) return;
  injectOnce();
  const st = { data: null, open: false, dash: null, dashOpen: false, hot: null, busy: false };
  const wanted = Number(new URLSearchParams(location.search).get('offer')) || null;

  async function load() {
    try {
      st.data = await casino.rpc('casino_offers');
    } catch (e) { return; }  // the box is extra: a failed read just leaves it as it was
    if (wanted && !st.hot) {
      st.hot = wanted;
      st.open = true;
      casino.rpc('casino_offer_open', { p_id: wanted }).catch(() => {});
      const u = new URL(location.href);
      u.searchParams.delete('offer');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    if ((st.data.offers || []).some(o => o.status === 'offered')) st.open = true;
    render();
    if (st.hot) el.querySelector(`[data-offer-id="${st.hot}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function card(o) {
    let act = '';
    if (o.status === 'offered') act = `<button class="czo-btn" data-act="claim" data-id="${o.id}" data-testid="offer-claim">Claim</button>`;
    else if (o.status === 'armed' && o.mech === 'free_spins') act = `<button class="czo-btn" data-act="spin" data-id="${o.id}" data-testid="offer-spin">Spin (${o.spins_left})</button>`;
    else if (o.status === 'used') act = `<span class="czo-done" data-testid="offer-status">${o.paid > 0 ? '+' + fmt(o.paid) : 'Done'}</span>`;
    const meta = o.status === 'offered' ? left(o.expires_at)
      : o.status === 'armed' ? (WAITING[o.mech] || 'Spin them here.') + ' ' + left(o.arm_until)
      : 'Paid out';
    const ends = o.status === 'offered' ? ` data-ends="${esc(o.expires_at)}"` : '';
    return `<div class="czo-card${o.id === st.hot ? ' is-hot' : ''}" data-offer-id="${o.id}" data-testid="offer-card" data-status="${esc(o.status)}">
      <div class="czo-txt"><div class="czo-title">${esc(o.title)}</div><div class="czo-line">${esc(o.line)}</div>
      <div class="czo-meta" data-testid="offer-meta"${ends}>${esc(meta)}</div></div>${act}</div>`;
  }

  function dashHtml(d) {
    if (!d) return '<div class="czo-dash" data-testid="promo-dash">Loading the promo desk...</div>';
    const by = Object.fromEntries((d.by_kind || []).map(r => [r.key, r]));
    const kinds = (d.kinds || []).map(k => {
      const r = by[k.kind] || { sent: 0, redeemed: 0, closed: 0, returned: 0, paid: 0 };
      return `<tr data-testid="promo-kind-row" data-kind="${esc(k.kind)}" class="${k.paused ? 'is-paused' : ''}">
        <td>${esc(k.label)}${k.paused ? ' (paused)' : ''}<button class="czo-mini" data-act="${k.paused ? 'unpause' : 'pause'}" data-kind="${esc(k.kind)}" data-testid="promo-pause">${k.paused ? 'Resume' : 'Pause'}</button></td>
        <td>${r.sent}</td><td>${r.redeemed}</td><td>${pct(r.returned, r.closed)}</td><td>${fmt(r.paid)}</td></tr>`;
    }).join('');
    const segs = (d.by_segment || []).map(r => `<tr><td>${esc(r.key)}</td><td>${r.sent}</td><td>${r.redeemed}</td><td>${pct(r.returned, r.closed)}</td><td>${fmt(r.paid)}</td></tr>`).join('')
      || '<tr><td colspan="5">Nothing sent yet.</td></tr>';
    const recent = (d.recent || []).slice(0, 10).map(r => `<li>${esc(r.team)}: ${esc(r.kind)} (${esc(r.segment)}), ${esc(r.status)}${r.paid ? ', paid ' + fmt(r.paid) : ''}<br><small>${esc(r.why)}</small></li>`).join('')
      || '<li>Nothing sent yet.</li>';
    const paused = (d.kinds || []).filter(k => k.paused);
    const can = d.canary ? `${d.canary.ok ? 'passed' : 'FAILED'} ${new Date(d.canary.at).toLocaleString()}` : 'not run yet';
    return `<div class="czo-dash" data-testid="promo-dash">
      <div class="czo-foot"><span>Kill switch: <b data-testid="promo-killed">${d.killed ? 'ON, no offers go out' : 'off'}</b></span>
        <button class="czo-kill${d.killed ? ' is-on' : ''}" data-act="${d.killed ? 'unkill' : 'kill'}" data-testid="promo-kill">${d.killed ? 'Turn offers back on' : 'Stop all offers'}</button></div>
      <div>Daily check: <span data-testid="promo-canary">${esc(can)}</span>. Opted out: ${d.optouts}. Paused: <span data-testid="promo-paused">${paused.length ? paused.map(k => esc(k.label) + (k.reason ? ' (' + esc(k.reason) + ')' : '')).join(', ') : 'none'}</span></div>
      <h4>By offer type</h4><div class="czo-scroll"><table><tr><th>Type</th><th>Sent</th><th>Claimed</th><th>Back</th><th>Paid</th></tr>${kinds}</table></div>
      <h4>By segment</h4><div class="czo-scroll"><table><tr><th>Segment</th><th>Sent</th><th>Claimed</th><th>Back</th><th>Paid</th></tr>${segs}</table></div>
      <h4>Recent</h4><ul class="czo-recent">${recent}</ul>
      <small>"Back" = came back and played within 72 hours of the text, counted once those 72 hours are up.</small></div>`;
  }

  function render() {
    const d = st.data;
    if (!d) return;
    const offers = d.offers || [];
    const live = offers.filter(o => o.status === 'offered' || (o.status === 'armed' && o.mech === 'free_spins')).length;
    if (!offers.length && !d.commissioner && !d.opted_out) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `<div class="czo" data-testid="offers-box">
      <button class="czo-head" data-act="toggle" aria-expanded="${st.open}" data-testid="offers-toggle">🎁 <b>Picky's Offers</b>${live ? `<span class="czo-count" data-testid="offers-count">${live}</span>` : ''}</button>
      ${st.open ? `<div class="czo-body">
        ${offers.length ? offers.map(card).join('') : `<div class="czo-empty">${d.opted_out ? 'Offers are off. Picky is relieved.' : 'No offers right now. Keep losing and Picky might feel sorry for you.'}</div>`}
        <div class="czo-foot">
          <button class="czo-link" data-act="optout" data-testid="offers-optout">${d.opted_out ? 'Turn offers back on' : 'Stop sending me offers'}</button>
          ${d.commissioner ? `<button class="czo-link" data-act="dash" data-testid="promo-dash-toggle">${st.dashOpen ? 'Hide' : 'Open'} the promo desk</button>` : ''}
        </div>
        ${d.commissioner && st.dashOpen ? dashHtml(st.dash) : ''}
      </div>` : ''}</div>`;
  }

  async function act(btn) {
    const a = btn.dataset.act;
    if (a === 'toggle') { st.open = !st.open; render(); return; }
    if (a === 'dash') {
      st.dashOpen = !st.dashOpen;
      render();
      if (st.dashOpen) { try { st.dash = await casino.rpc('casino_promo_dash'); } catch (e) { casino.toast(e.message); } render(); }
      return;
    }
    if (st.busy) return;
    st.busy = true;
    btn.disabled = true;
    try {
      if (a === 'claim') {
        const r = await casino.rpc('casino_offer_redeem', { p_id: Number(btn.dataset.id) });
        casino.setBalance(r.balance);
        casino.toast(r.message);
        casino.say(r.offer.kind === 'diamond_gift' ? 'Welcome to the club. Try not to embarrass me.'
          : r.offer.kind === 'apology' ? 'My bad. It won\'t happen again. It will, but not like that.'
          : r.offer.mech === 'chips' ? 'Enjoy it while it lasts. It won\'t.' : 'Armed. Now go prove you deserve it.');
        casino.roundOver();   // an apology can carry the Vegas invitation, a Diamond gift its unlock: show it now
      } else if (a === 'spin') {
        const r = await casino.rpc('casino_promo_spin', { p_id: Number(btn.dataset.id) });
        casino.setBalance(r.balance);
        const line = (r.line || []).join(' ');
        casino.toast(r.won > 0 ? `${line}: won ${fmt(r.won)} on Picky's dime.` : `${line}: nothing. Even free, you lose.`);
      } else if (a === 'optout') {
        await casino.rpc('casino_offer_optout', { p_out: !st.data.opted_out });
      } else if (['kill', 'unkill', 'pause', 'unpause'].includes(a)) {
        if (a === 'kill' && !confirm('Stop every Picky promo DM until you turn them back on?')) return;
        st.dash = await casino.rpc('casino_promo_admin', { p_action: a, p_kind: btn.dataset.kind || null });
      }
      await load();
    } catch (e) {
      casino.toast(e.message);
      await load();
    } finally {
      st.busy = false;
      btn.disabled = false;
    }
  }

  function tick() {  // the live countdown on open offers; at zero the Claim button goes and the box reloads
    let gone = false;
    el.querySelectorAll('.czo-meta[data-ends]').forEach(m => {
      const t = left(m.dataset.ends);
      if (m.textContent !== t) m.textContent = t;
      if (t === 'expired') {
        m.closest('.czo-card')?.querySelector('[data-act="claim"]')?.remove();
        m.removeAttribute('data-ends');
        gone = true;
      }
    });
    if (gone && !st.busy) load();
  }

  el.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) act(b); });
  load();
  setInterval(tick, 1000);
  setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
