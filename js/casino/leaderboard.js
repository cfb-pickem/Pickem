// js/casino/leaderboard.js: the casino's public Leaderboard tab (Charlie, 2026-12-10).
//
// Every casino player ranked by current Picky Bucks, with peak balance, times
// broke (Chuck P phrase refills), biggest single win and progress toward the
// 1,000,000 Lord crown; the lord marked once crowned. One read-only RPC,
// casino_leaderboard(), returns only those public fields. Polls while the tab
// is open and the page is visible.
//
// Picky (the house) sits pinned above the players (Charlie, 2026-12-11): his
// chip balance is every chip players lost minus every chip they won (board.house,
// from the ledger, not wallets; can be negative).

import { fmt } from './ui.js';
import { PICKY_SVG } from './shell.js';

const POLL_MS = 10000;
const CSS = `
.clb{max-width:40rem;margin:0 auto;padding:.75rem .7rem .8rem;border-radius:.9rem;background:rgba(10,11,13,.92);
  -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);border:1px solid rgba(218,165,32,.3);box-shadow:0 10px 30px rgba(0,0,0,.45)}
.clb-head{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem;margin-bottom:.55rem;padding:0 .15rem}
.clb-title{font:700 1.05rem/1.1 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--cfp-gold-2,#F0C75E)}
.clb-updated{font-size:.72rem;color:#b4b9c2;white-space:nowrap}
.clb-rule{margin-bottom:.6rem;padding:0 .15rem;font-size:.84rem;color:#e5e7eb}
.clb-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.45rem}
.clb-row{display:grid;grid-template-columns:2.1rem 1fr auto;column-gap:.6rem;row-gap:.35rem;align-items:center;padding:.6rem .7rem;
  border-radius:.7rem;background:#16181c;border:1px solid rgba(255,255,255,.14)}
.clb-row.is-me{border-color:rgba(218,165,32,.7);background:#1e1b12}
.clb-row.is-lord{border-color:var(--cfp-gold-2,#F0C75E);background:radial-gradient(120% 160% at 0% 0%,#3a2f12,#1c1a14 60%)}
.clb-rank{font:700 1.15rem/1 'Teko','Oswald',sans-serif;color:#d1d5db;text-align:center}
.clb-row.is-lord .clb-rank{font-size:1.3rem}
.clb-who{min-width:0}
.clb-name{font:600 .98rem/1.2 'Oswald',sans-serif;color:var(--cfp-ivory,#f5f0e0);overflow-wrap:anywhere}
.clb-tag{display:inline-block;margin-left:.35rem;padding:.05rem .4rem;border-radius:999px;font:600 .62rem/1.4 'Oswald',sans-serif;
  letter-spacing:.1em;text-transform:uppercase;vertical-align:middle;color:#000;background:var(--cfp-gold-2,#F0C75E)}
.clb-tag.is-old{background:#4b5563;color:#e5e7eb}
.clb-tag.is-you{background:transparent;color:var(--cfp-gold-2,#F0C75E);border:1px solid rgba(218,165,32,.6)}
.clb-bal{font:700 1.35rem/1 'Teko','Oswald',sans-serif;color:#fff;text-align:right;white-space:nowrap}
.clb-stats{grid-column:2 / 4;display:flex;flex-wrap:wrap;gap:.2rem .8rem;font-size:.78rem;color:#c3c8d0}
.clb-stats b{color:#fff;font-weight:600}
.clb-prog{grid-column:2 / 4;display:flex;align-items:center;gap:.5rem}
.clb-bar{flex:1 1 auto;height:.6rem;border-radius:999px;background:#4b505a;box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);overflow:hidden}
.clb-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--cfp-gold,#DAA520),var(--cfp-gold-2,#F0C75E))}
.clb-fill.is-some{min-width:4px}
.clb-pct{font:600 .74rem/1 'Oswald',sans-serif;letter-spacing:.04em;color:#e5e7eb;white-space:nowrap}
.clb-house{display:grid;grid-template-columns:2.1rem 1fr auto;column-gap:.6rem;row-gap:.35rem;align-items:center;margin-bottom:.6rem;
  padding:.65rem .7rem;border-radius:.7rem;border:2px solid var(--cfp-gold,#DAA520);background:linear-gradient(135deg,#2a2210,#15130d 70%)}
.clb-house-face{width:2.1rem;height:1.5rem}
.clb-house .clb-bal{color:var(--cfp-gold-2,#F0C75E)}
.clb-house .clb-bal.is-down{color:#fca5a5}
.clb-house-note{grid-column:2 / 4;font-size:.78rem;color:#c3c8d0}
.clb-empty{text-align:center;color:#c3c8d0;padding:2rem 0;font:600 .9rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase}
@media (max-width:480px){.clb-row,.clb-house{grid-template-columns:1.8rem 1fr auto;padding:.55rem .6rem}.clb-bal{font-size:1.2rem}.clb-house-face{width:1.8rem}}
`;

function injectOnce() {
  if (document.getElementById('casino-leaderboard-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-leaderboard-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One format for every row: one decimal, "<0.1%" for a tiny nonzero share, "0%" for nothing.
export function pct(p) {
  const n = Math.max(0, Number(p) || 0);
  if (n >= 100) return '100%';
  if (n === 0) return '0%';
  if (n < 0.1) return '<0.1%';
  return (Math.floor(n * 10) / 10).toFixed(1) + '%';
}

// Ties share a rank; inside a tie the order is stable: higher peak first, then name.
export function ordered(players) {
  return [...(players || [])].sort((a, b) => (a.rank - b.rank) || (b.peak - a.peak)
    || String(a.name).localeCompare(String(b.name)) || (a.team_id - b.team_id));
}

const GAME_NAMES = { blackjack: 'Blackjack', slots: 'Slots', poker: 'Video poker', holdem: "Hold'em", race: 'Horses' };
const signed = n => (Number(n) < 0 ? '-' : '+') + fmt(Math.abs(Number(n) || 0));

// Picky's card: the house net (chips players lost minus chips they won), per game below it.
export function houseHtml(h) {
  const net = Number(h && h.net) || 0;
  const games = Object.entries((h && h.by_game) || {}).filter(([, v]) => Number(v) !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([g, v]) => `<span>${esc(GAME_NAMES[g] || g)} <b>${signed(v)}</b></span>`).join('');
  return `<div class="clb-house" data-testid="leaderboard-house" data-net="${net}">
    <div class="clb-house-face" aria-hidden="true">${PICKY_SVG}</div>
    <div class="clb-who"><span class="clb-name">Picky</span><span class="clb-tag">The House</span></div>
    <div class="clb-bal${net < 0 ? ' is-down' : ''}" data-testid="leaderboard-house-net">${signed(net)}</div>
    <div class="clb-house-note">Every chip you losers lost, minus every chip you won.</div>
    ${games ? `<div class="clb-stats" data-testid="leaderboard-house-games">${games}</div>` : ''}
  </div>`;
}

export function rowHtml(p) {
  const tags = [];
  if (p.is_lord) tags.push('<span class="clb-tag" data-testid="leaderboard-lord-mark">👑 The Lord</span>');
  if (p.commissioner) tags.push('<span class="clb-tag is-old">Old lord</span>');
  if (p.is_me) tags.push('<span class="clb-tag is-you">You</span>');
  const prog = p.is_lord
    ? '<span class="clb-pct">Crowned</span>'
    : p.commissioner
      ? '<span class="clb-pct">Can\'t be crowned</span>'
      : `<span class="clb-pct">${pct(p.progress)} to the crown</span>`;
  const fill = p.commissioner && !p.is_lord ? 0 : Math.min(100, Number(p.progress) || 0);
  return `<li class="clb-row${p.is_me ? ' is-me' : ''}${p.is_lord ? ' is-lord' : ''}" data-testid="leaderboard-row" data-team-id="${esc(p.team_id)}">
    <div class="clb-rank" data-testid="leaderboard-rank">${p.is_lord ? '👑' : esc(p.rank)}</div>
    <div class="clb-who"><span class="clb-name" data-testid="leaderboard-name">${esc(p.name)}</span>${tags.join('')}</div>
    <div class="clb-bal" data-testid="leaderboard-balance">${fmt(p.balance)}</div>
    <div class="clb-stats">
      <span>Peak <b data-testid="leaderboard-peak">${fmt(p.peak)}</b></span>
      <span>Broke <b data-testid="leaderboard-broke">${esc(p.broke)}</b>x</span>
      <span>Best win <b data-testid="leaderboard-best">${fmt(p.biggest_win)}</b></span>
    </div>
    <div class="clb-prog" data-testid="leaderboard-progress" data-progress="${esc(p.progress)}">
      <div class="clb-bar" aria-hidden="true"><div class="clb-fill${fill > 0 ? ' is-some' : ''}" style="width:${fill}%"></div></div>${prog}
    </div>
  </li>`;
}

export default function mount(el, casino) {
  injectOnce();
  el.innerHTML = `<div class="clb" data-testid="leaderboard">
    <div class="clb-head"><h2 class="clb-title">Leaderboard</h2><span class="clb-updated" data-testid="leaderboard-updated"></span></div>
    <p class="clb-rule" data-testid="leaderboard-rule">Every loser's Picky Bucks, out in the open. First to 1,000,000 becomes the new Lord.</p>
    <div data-testid="leaderboard-house-slot"></div>
    <ol class="clb-list" data-testid="leaderboard-list"><li class="clb-empty">Counting everybody's money...</li></ol>
  </div>`;
  const list = el.querySelector('.clb-list');
  const rule = el.querySelector('.clb-rule');
  const stamp = el.querySelector('.clb-updated');
  const house = el.querySelector('[data-testid="leaderboard-house-slot"]');
  let busy = false;

  async function refresh() {
    if (busy || document.hidden || el.closest('[hidden]')) return;
    busy = true;
    try {
      const b = await casino.rpc('casino_leaderboard');
      const ps = ordered(b && b.players);
      house.innerHTML = b && b.house ? houseHtml(b.house) : '';
      list.innerHTML = ps.length ? ps.map(rowHtml).join('') : '<li class="clb-empty">Nobody has walked in yet.</li>';
      rule.textContent = b && b.lord
        ? `${b.lord.name} hit ${fmt(b.lord.balance)} first and is the new Lord. Chuck P has been deposed.`
        : "Every loser's Picky Bucks, out in the open. First to 1,000,000 becomes the new Lord.";
      stamp.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      el.dataset.loaded = String(Date.now());
    } catch (e) {
      stamp.textContent = 'Could not refresh';
    } finally {
      busy = false;
    }
  }

  refresh();
  setInterval(refresh, POLL_MS);
  document.querySelector('[data-tab="leaderboard"]')?.addEventListener('click', () => setTimeout(refresh, 0));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
