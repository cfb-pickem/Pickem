// js/casino/offers.js: Picky's Offers box and the commissioner's Promo desk.
//
// Picky DMs a player an offer with a link (casino.html?offer=<id>). The box under the
// Playing-now strip lists that player's live offers (casino_offers): Claim redeems one
// (casino_offer_redeem; the server checks owner, expiry and single use and pays it),
// free spins get a Spin button (casino_promo_spin, real slots draws on Picky's money),
// armed offers say what they're waiting for. The page decides nothing about money.
// A bounce-back with a wagering clock (params.wager): accepting pays it and starts N minutes
// to wager that much; a bar pinned to the bottom of the screen counts down and shows
// "wagered X of Y" on every game (casino_offer_clock). The server settles it: the page only
// asks. An offer marked pop (Charlie's hand-held ones) pops up to accept on every visit.
// A free roulette spin (kind free_roulette, "The underground casino") has its bet picker and
// wheel in the card: offerRoulette.js, loaded only for a player who has one.
// The commissioner also gets the Promo desk (casino_promo_dash / casino_promo_admin):
// sent / redeemed / return rate by kind and segment, paused kinds, the kill switch.
import { fmt } from './ui.js';
import { every, BACKGROUND_MS } from './pulse.js';
import { dockInHead } from './notice.js';

const POLL_MS = BACKGROUND_MS;
const WAITING = {
  reload_match: 'Armed. It pays on your next reload.',
  insurance: 'Armed. It pays on your next losing blackjack hand.',
  win_boost: 'Armed. It pays on your next win.',
};

const CSS = `
.czo{margin:0 0 .75rem;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);overflow:hidden}
.czo-head{display:flex;align-items:center;gap:.5rem;width:100%;min-height:44px;padding:.5rem 1rem;border:0;background:none;
  color:var(--cz-ivory,#efe8d6);font:500 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;text-align:left}
.czo-head::after{content:"";flex:none;width:.45rem;height:.45rem;margin:-.2rem .2rem 0 .1rem;border:solid var(--cz-muted,#a29d8e);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.czo-head[aria-expanded="true"]::after{margin-top:.2rem;transform:rotate(-135deg)}
.czo-none{margin-left:auto;font:400 .8rem 'Roboto',sans-serif;letter-spacing:0;text-transform:none;color:var(--cz-muted,#a29d8e)}
.czo-count{margin-left:auto;padding:.1rem .35rem;border-radius:4px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  color:var(--cz-brass-hi,#dfbd6e);font:500 .62rem/1.3 'Oswald',sans-serif;letter-spacing:.08em;font-variant-numeric:tabular-nums}
.czo-body{padding:0 1rem .75rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.czo-card{display:flex;align-items:center;gap:.75rem;padding:.75rem 0;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14))}
.czo-card:last-child{border-bottom:0}
.czo-card.is-fr{display:block;scroll-margin-top:7.5rem}
.czo-card.is-hot{margin:0 -.5rem;padding:.75rem .5rem;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px)}
.czo-txt{flex:1;min-width:0}
.czo-title{font:500 1rem 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.czo-line{font-size:.85rem;color:var(--cz-ivory,#efe8d6)}
.czo-meta{font-size:.75rem;color:var(--cz-muted,#a29d8e);margin-top:.25rem}
.czo-btn{flex:none;min-height:44px;min-width:76px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);border:0;cursor:pointer;
  background:var(--cz-brass,#c9a24a);color:#17130a;font:600 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czo-btn:active{background:var(--cz-brass-lo,#a8863a)}
.czo-btn[disabled]{opacity:.5;cursor:default}
.czo-done{flex:none;font:500 .8rem 'Oswald',sans-serif;color:var(--cz-win,#7cc48a);letter-spacing:.04em;font-variant-numeric:tabular-nums}
.czo-foot{display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-top:.25rem;flex-wrap:wrap}
.czo-link{min-height:36px;background:none;border:0;color:var(--cz-muted,#a29d8e);font-size:.78rem;text-decoration:underline;cursor:pointer;padding:0}
.czo-empty{color:var(--cz-muted,#a29d8e);font-size:.85rem;padding:.5rem 0}
.czo-dash{margin-top:.5rem;border-top:1px dashed var(--cz-line,rgba(233,222,193,.14));padding-top:.5rem;font-size:.8rem;color:var(--cz-ivory,#efe8d6)}
.czo-dash h4{margin:.5rem 0 .25rem;font:500 .72rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.czo-dash table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.czo-dash th,.czo-dash td{padding:.25rem;text-align:right;border-bottom:1px solid var(--cz-line,rgba(233,222,193,.14));white-space:nowrap}
.czo-dash th:first-child,.czo-dash td:first-child{text-align:left}
.czo-dash .is-paused{color:var(--cz-loss,#e07b6e)}
.czo-scroll{overflow-x:auto}
.czo-kill{min-height:40px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-loss,#e07b6e);background:transparent;color:var(--cz-loss,#e07b6e);
  font:600 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.czo-kill.is-on{background:var(--cz-red,#8e2626);border-color:var(--cz-red,#8e2626);color:var(--cz-ivory,#efe8d6)}
.czo-mini{min-height:32px;margin-left:.25rem;padding:0 .5rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:transparent;color:var(--cz-ivory,#efe8d6);font-size:.72rem;cursor:pointer}
.czo-recent li{margin:.25rem 0;color:var(--cz-ivory,#efe8d6)}
.czo-clock{position:fixed;left:50%;bottom:max(.5rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:70;width:min(30rem,calc(100vw - 1rem));
  padding:.5rem .75rem;border-radius:var(--cz-r,10px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel,#131815);box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));color:var(--cz-ivory,#efe8d6)}
.czo-clock-top{display:flex;align-items:baseline;gap:.5rem;font:500 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czo-clock-t{margin-left:auto;font:600 1.15rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e);font-variant-numeric:tabular-nums}
.czo-clock.is-low .czo-clock-t{color:var(--cz-loss,#e07b6e)}
.czo-clock-sub{font-size:.78rem;color:var(--cz-muted,#a29d8e);margin-top:.25rem;font-variant-numeric:tabular-nums}
.czo-bar{height:4px;border-radius:2px;background:var(--cz-line,rgba(233,222,193,.14));overflow:hidden;margin-top:.25rem}
.czo-bar i{display:block;height:100%;width:0;background:var(--cz-brass,#c9a24a);transition:width .4s ease}
.czo-clock.is-done .czo-bar i{background:var(--cz-win,#7cc48a)}
.czo-clock.in-head{position:absolute;left:var(--czn-l,.4rem);width:var(--czn-w,calc(100% - .8rem));top:var(--czn-t,auto);height:var(--czn-h,30px);bottom:auto;
  transform:none;z-index:5;box-sizing:border-box;display:flex;align-items:center;gap:.5rem;padding:0 .5rem 2px;border-radius:var(--cz-r-sm,6px);box-shadow:none;overflow:hidden;background:var(--cz-panel,#131815)}
.czo-clock.in-head .czo-clock-top{flex:none;font-size:.7rem;gap:.35rem;align-items:center}
.czo-clock.in-head .czo-clock-t{margin:0;font-size:.95rem}
.czo-clock.in-head .czo-clock-sub{flex:1 1 auto;min-width:0;margin:0;font-size:.7rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:right}
.czo-clock.in-head .czo-bar{position:absolute;left:0;right:0;bottom:0;height:2px;margin:0;border-radius:0}
.czo-pop{position:fixed;inset:0;z-index:290;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(0,0,0,.72)}
.czo-pop-card{width:min(24rem,100%);padding:1rem;border-radius:var(--cz-r,10px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel,#131815);
  box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));text-align:center;color:var(--cz-ivory,#efe8d6)}
.czo-pop-card h3{margin:0 0 .25rem;font:600 1.25rem 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e)}
.czo-pop-card p{margin:0 0 1rem;font-size:.92rem;color:var(--cz-ivory,#efe8d6)}
.czo-pop-card .czo-btn{width:100%;min-height:48px;font-size:1rem}
.czo-pop-card .czo-link{margin-top:.5rem}
`;

function injectOnce() {
  if (document.getElementById('casino-offers-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-offers-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Armed offers show their time left; open offers never show a countdown: they're claim-anytime and the
// 10-minute clock only starts at claim (Charlie, 2026-12-13). The server enforces every expiry.
function claimLine(o) {
  return o.terms ? `Claim anytime; ${o.terms.mins} min to bet once you claim` : 'Claim anytime';
}

function left(at) {
  const s = (new Date(at).getTime() - Date.now()) / 1000;
  if (s <= 0) return 'expired';
  if (s < 3600) return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')} left`;
  if (s < 86400) return `${Math.floor(s / 3600)}h left`;
  return `${Math.floor(s / 86400)}d left`;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '-');
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const CLOCK_POLL_MS = 30000;

export function startOffers(casino, el) {
  if (!el) return;
  injectOnce();
  const st = { data: null, open: false, dash: null, dashOpen: false, hot: null, scrolled: false, busy: false,
    clock: null, clockAt: 0, clockBal: null, clockBusy: false, shown: null, popped: new Set(), fr: new Map() };
  const wanted = Number(new URLSearchParams(location.search).get('offer')) || null;

  async function load() {
    let d;
    try {
      d = await casino.rpc('casino_offers');
    } catch (e) { return; }  // the box is extra: a failed read just leaves it as it was
    casino.afterReveal('offers', () => take(d));   // a win boost or insurance that just paid is in it
  }
  function take(d) {
    // a refresh after the free roulette spin (or in the middle of it) opens on the result
    if (!st.data && (d.offers || []).some(o => o.kind === 'free_roulette')) st.open = true;
    st.data = d;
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
    setClock(st.data.clock, st.data.balance);
    popUp();
    const hot = st.hot && !st.scrolled && el.querySelector(`[data-offer-id="${st.hot}"]`);   // once: a later poll must not pull the page away
    if (hot) { st.scrolled = true; hot.scrollIntoView({ block: hot.classList.contains('is-fr') ? 'start' : 'center', behavior: 'smooth' }); }
  }

  function card(o) {
    let act = '';
    if (o.kind === 'free_roulette') {
      return `<div class="czo-card is-fr${o.id === st.hot ? ' is-hot' : ''}" data-offer-id="${o.id}" data-testid="offer-card" data-status="${esc(o.status)}">
        <div class="czo-title">${esc(o.title)}</div>${o.status === 'offered' ? `<div class="czo-line">${esc(o.line)}</div>` : ''}
        <div data-fr="${o.id}"></div></div>`;
    }
    if (o.status === 'offered') act = `<button class="czo-btn" data-act="claim" data-id="${o.id}" data-testid="offer-claim">Claim</button>`;
    else if (o.status === 'armed' && o.mech === 'free_spins') act = `<button class="czo-btn" data-act="spin" data-id="${o.id}" data-testid="offer-spin">Spin (${o.spins_left})</button>`;
    else if (o.status === 'used') act = `<span class="czo-done" data-testid="offer-status">${o.paid > 0 ? '+' + fmt(o.paid) : 'Done'}</span>`;
    const meta = o.status === 'offered' ? claimLine(o)
      : o.status === 'armed' ? (WAITING[o.mech] || 'Spin them here.') + ' ' + left(o.arm_until)
      : 'Paid out';
    const ends = o.status === 'offered' ? ` data-ends="${esc(o.expires_at)}"` : '';
    return `<div class="czo-card${o.id === st.hot ? ' is-hot' : ''}" data-offer-id="${o.id}" data-testid="offer-card" data-status="${esc(o.status)}">
      <div class="czo-txt"><div class="czo-title">${esc(o.title)}</div><div class="czo-line">${esc(o.line)}</div>
      <div class="czo-meta" data-testid="offer-meta"${ends}>${esc(meta)}</div></div>${act}</div>`;
  }

  // The free roulette spin's own element goes back into its card after every redraw.
  async function mountRoulette(offers) {
    const mine = offers.filter(o => o.kind === 'free_roulette');
    if (!mine.length || !st.open) return;
    const { freeRoulette } = await import('./offerRoulette.js');
    for (const o of mine) {
      if (!st.fr.has(o.id)) st.fr.set(o.id, freeRoulette(casino, o, load));
      st.fr.get(o.id).update(o);
      el.querySelector(`[data-fr="${o.id}"]`)?.replaceChildren(st.fr.get(o.id).el);
    }
  }

  // ---- the wagering clock bar ----
  function setClock(c, balance) {   // balance: the server's, with the clock (casino_offers / casino_offer_clock)
    st.clock = c || null;
    st.clockSrvBal = balance ?? null;
    st.clockAt = Date.now();
    st.clockBal = casino.balance?.();
    drawClock();
  }

  function drawClock() {
    const c = st.clock;
    let bar = document.querySelector('.czo-clock');
    if (!c || (c.settled && st.shown === c.offer + ':done')) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'czo-clock';
      bar.setAttribute('data-testid', 'wager-clock');
      bar.setAttribute('role', 'status');
      bar.innerHTML = `<div class="czo-clock-top"><span class="czo-clock-h"></span><span class="czo-clock-t" data-testid="wager-clock-time"></span></div>
        <div class="czo-bar"><i></i></div><div class="czo-clock-sub" data-testid="wager-clock-progress"></div>`;
      document.body.appendChild(bar);
    }
    // On the room bar's quip row when it's on screen (a phone: always), so it never sits on
    // the game's buttons for its 10 minutes (Charlie, 2026-12-13). Else the old bottom box.
    dockInHead(bar);
    const need = Number(c.need) || 1, got = Math.min(Number(c.wagered) || 0, need);
    const s = Math.max(0, (new Date(c.until).getTime() - Date.now()) / 1000);
    bar.classList.toggle('is-done', got >= need);
    bar.classList.toggle('is-low', !c.settled && s < 60);
    bar.querySelector('.czo-bar i').style.width = `${(100 * got) / need}%`;
    bar.querySelector('.czo-clock-h').textContent = c.settled ? 'Bonus clock done' : 'Bonus clock';
    bar.querySelector('.czo-clock-t').textContent = c.settled ? '' : mmss(s);
    bar.querySelector('.czo-clock-sub').textContent = c.settled
      ? (Number(c.clawed) > 0 ? `Wagered ${fmt(got)} of ${fmt(need)}. Picky took back ${fmt(c.clawed)}.` : `Wagered ${fmt(need)} of ${fmt(need)}. It's all yours.`)
      : `Wagered ${fmt(got)} of ${fmt(need)}`;
    bar.dataset.settled = c.settled ? '1' : '0';
    if (c.settled && st.shown !== c.offer + ':done') {   // the result stays up a few seconds, once
      st.shown = c.offer + ':done';
      if (Number(c.clawed) > 0 && st.clockSrvBal != null) casino.setBalance(st.clockSrvBal, { bg: true });   // the claw-back moved it
      casino.toast(Number(c.clawed) > 0 ? `Time's up. You wagered ${fmt(got)} of ${fmt(need)}, so Picky took back ${fmt(c.clawed)}.`
        : `Bonus cleared: you put all ${fmt(need)} in play. It's yours.`);
      setTimeout(() => document.querySelector('.czo-clock[data-settled="1"]')?.remove(), 6000);
    }
  }

  async function pollClock() {
    if (st.clockBusy) return;
    st.clockBusy = true;
    try {
      const r = await casino.rpc('casino_offer_clock');
      setClock(r ? r.clock : null, r ? r.balance : null);
    } catch (e) { /* extra: the next poll tries again */ } finally { st.clockBusy = false; }
  }

  function clockTick() {  // every second: the countdown; a fresh read on a bet, every 30 s, and at the buzzer
    const c = st.clock;
    if (!c || c.settled) return;
    drawClock();
    const ran = new Date(c.until).getTime() <= Date.now();
    const bet = casino.balance?.() !== st.clockBal;
    if (ran || bet || Date.now() - st.clockAt > CLOCK_POLL_MS) pollClock();
  }

  // ---- pop-up offers (pop: true) ----
  function popUp() {
    const o = (st.data?.offers || []).find(x => x.pop && x.status === 'offered' && !st.popped.has(x.id));
    if (!o || document.querySelector('.czo-pop')) return;
    st.popped.add(o.id);
    // a phone: the offer is one thin banner line with an Accept button (Charlie, 2026-12-13)
    if (matchMedia('(max-width: 600px)').matches && casino.notify) {
      casino.notify({ text: o.title, detail: o.line, kind: 'offer', ttl: 15000, testid: 'offer-pop', key: `offer-${o.id}`,
        action: { label: 'Accept', testid: 'offer-pop-accept',
          run: () => { const b = document.createElement('button'); b.dataset.act = 'claim'; b.dataset.id = String(o.id); return act(b); } } });
      return;
    }
    const m = document.createElement('div');
    m.className = 'czo-pop';
    m.setAttribute('data-testid', 'offer-pop');
    m.innerHTML = `<div class="czo-pop-card" role="dialog" aria-modal="true" aria-label="${esc(o.title)}">
      <h3>${esc(o.title)}</h3><p>${esc(o.line)}</p>
      <button class="czo-btn" data-act="claim" data-id="${o.id}" data-testid="offer-pop-accept">Accept</button>
      <button class="czo-link" data-act="later" data-testid="offer-pop-later">Not now</button></div>`;
    m.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (!b && e.target !== m) return;
      m.remove();
      if (b && b.dataset.act === 'claim') act(b);
    });
    document.body.appendChild(m);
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
      <button class="czo-head" data-act="toggle" aria-expanded="${st.open}" data-testid="offers-toggle">Picky's offers${live ? `<span class="czo-count" data-testid="offers-count">${live}</span>` : `<span class="czo-none">${offers.length ? '' : d.opted_out ? 'Off' : 'None right now'}</span>`}</button>
      ${st.open ? `<div class="czo-body">
        ${offers.length ? offers.map(card).join('') : `<div class="czo-empty">${d.opted_out ? 'Offers are off. Picky is relieved.' : 'No offers right now. Keep losing and Picky might feel sorry for you.'}</div>`}
        <div class="czo-foot">
          <button class="czo-link" data-act="optout" data-testid="offers-optout">${d.opted_out ? 'Turn offers back on' : 'Stop sending me offers'}</button>
          ${d.commissioner ? `<button class="czo-link" data-act="dash" data-testid="promo-dash-toggle">${st.dashOpen ? 'Hide' : 'Open'} the promo desk</button>` : ''}
        </div>
        ${d.commissioner && st.dashOpen ? dashHtml(st.dash) : ''}
      </div>` : ''}</div>`;
    mountRoulette(offers).catch(() => {});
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
        casino.setBalance(r.balance, { gain: r.offer?.mech === 'chips' ? r.offer.paid : 0 });
        casino.toast(r.message);
        casino.say(r.offer.kind === 'diamond_gift' ? 'Welcome to the club. Try not to embarrass me.'
          : r.offer.kind === 'apology' ? 'My bad. It won\'t happen again. It will, but not like that.'
          : r.offer.mech === 'chips' ? 'Enjoy it while it lasts. It won\'t.' : 'Armed. Now go prove you deserve it.');
        if (r.offer.clock) setClock(r.offer.clock);   // a bounce-back: the 10-minute clock starts now
        casino.roundOver();   // an apology can carry the Vegas invitation, a Diamond gift its unlock: show it now
      } else if (a === 'spin') {
        const r = await casino.rpc('casino_promo_spin', { p_id: Number(btn.dataset.id) });
        casino.setBalance(r.balance, { gain: r.won });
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

  function tick() {  // an open offer past its (days-long) expiry: the Claim button goes and the box reloads
    let gone = false;
    el.querySelectorAll('.czo-meta[data-ends]').forEach(m => {
      if (left(m.dataset.ends) === 'expired') {
        m.textContent = 'expired';
        m.closest('.czo-card')?.querySelector('[data-act="claim"]')?.remove();
        m.removeAttribute('data-ends');
        gone = true;
      }
    });
    if (gone && !st.busy) load();
  }

  el.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) act(b); });
  load();
  setInterval(() => { tick(); clockTick(); }, 1000);
  every(POLL_MS, load);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); pollClock(); } });
}
