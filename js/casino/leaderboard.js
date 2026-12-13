// js/casino/leaderboard.js: the casino's public Leaderboard tab (Charlie, 2026-12-10).
//
// Every casino player ranked by current Picky Bucks, with peak balance, times
// broke (Chuck P phrase refills), biggest single win and progress toward the
// 1,000,000 Lord crown; the lord marked once crowned. One read-only RPC,
// casino_leaderboard(), returns only those public fields. Polls while the tab
// is open and the page is visible.
//
// Diamond Tier (Charlie, 2026-12-12): players with 225+ Chuck P refills get a
// diamond badge, a shimmering name and a glowing row, and a Diamond Club strip
// pinned above the list. Each row also shows how many times the player has
// played each game (board players[].plays, counted from the ledger's stakes).
//
// Picky (the house) sits pinned above the players (Charlie, 2026-12-11): his
// chip balance is every chip players lost minus every chip they won (board.house,
// from the ledger, not wallets; can be negative).

import { fmt } from './ui.js';
import { freshShell } from './fresh.js';
import { openBenefits } from './diamond.js';
import { PICKY_SVG } from './shell.js';
import { badgeTags } from './vegas.js';

const POLL_MS = 30000;   // casino_leaderboard is the priciest RPC; the tab click + tab focus refresh right away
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
.clb-admin{margin-top:.7rem;padding:.6rem .7rem;border-radius:.7rem;border:1px dashed rgba(255,255,255,.25);font-size:.8rem;color:#c3c8d0}
.clb-admin button{min-height:44px;padding:0 .9rem;margin:.3rem .4rem 0 0;border-radius:.55rem;border:1px solid rgba(218,165,32,.6);
  background:transparent;color:var(--cfp-gold-2,#F0C75E);font:600 .78rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer}
.clb-admin button.is-danger{border-color:#f87171;color:#fca5a5}
.clb-admin ol{margin:.35rem 0 0 1.1rem;padding:0}
.clb-empty{text-align:center;color:#c3c8d0;padding:2rem 0;font:600 .9rem 'Oswald',sans-serif;letter-spacing:.1em;text-transform:uppercase}
.clb-row.is-diamond{position:relative;border:1.5px solid transparent;
  background:linear-gradient(135deg,#0f2233,#15142a 70%) padding-box,linear-gradient(110deg,#67e8f9,#e0f2fe,#a78bfa,#67e8f9) border-box;
  box-shadow:0 0 18px rgba(103,232,249,.28)}
.clb-row.is-diamond.is-me{background:linear-gradient(135deg,#13293a,#1b1830 70%) padding-box,linear-gradient(110deg,#67e8f9,#fff,#a78bfa,#67e8f9) border-box}
.clb-row.is-diamond .clb-name{background:linear-gradient(100deg,#fff 0%,#a5f3fc 30%,#fff 50%,#c4b5fd 70%,#fff 100%);background-size:250% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;animation:clbSheen 3.6s linear infinite}
.clb-tag.is-diamond{position:relative;overflow:hidden;color:#031525;background:linear-gradient(100deg,#a5f3fc,#fff 45%,#c4b5fd 70%,#67e8f9);
  background-size:220% 100%;box-shadow:0 0 10px rgba(103,232,249,.55);animation:clbSheen 3s linear infinite}
.clb-gem{display:inline-block;animation:clbGem 2.4s ease-in-out infinite}
.clb-club{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem .5rem;margin-bottom:.6rem;padding:.5rem .7rem;border-radius:.7rem;
  border:1px solid rgba(165,243,252,.55);background:linear-gradient(100deg,rgba(103,232,249,.12),rgba(129,140,248,.12));
  box-shadow:0 0 16px rgba(103,232,249,.18)}
.clb-club-h{font:700 .72rem/1 'Oswald',sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#a5f3fc}
.clb-club-n{font:600 .9rem/1.2 'Oswald',sans-serif;color:#fff}
.clb-plays{grid-column:2 / 4;display:flex;flex-wrap:wrap;gap:.15rem .7rem;font-size:.74rem;color:#9aa1ab}
.clb-plays b{color:#e5e7eb;font-weight:600}
.clb-row.is-black{background:linear-gradient(135deg,#161616,#050505 70%) padding-box,linear-gradient(110deg,#F0C75E,#e5e7eb,#3f3f46,#F0C75E) border-box;
  box-shadow:0 0 20px rgba(240,199,94,.3)}
.clb-row.is-black.is-me{background:linear-gradient(135deg,#1f1f1f,#0a0a0a 70%) padding-box,linear-gradient(110deg,#F0C75E,#fff,#3f3f46,#F0C75E) border-box}
.clb-row.is-black .clb-name{background:linear-gradient(100deg,#e5e7eb 0%,#F0C75E 30%,#fff7d6 50%,#9ca3af 70%,#e5e7eb 100%);background-size:250% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent}
.clb-tag.is-black{color:#F0C75E;background:linear-gradient(100deg,#0a0a0a,#3f3f46 45%,#0a0a0a 70%,#27272a);background-size:220% 100%;
  box-shadow:0 0 0 1px rgba(240,199,94,.75),0 0 10px rgba(240,199,94,.4)}
button.clb-tag{border:0;cursor:pointer;font:inherit;min-height:24px}
button.clb-tag::after{content:'›';margin-left:.2rem}
@keyframes clbSheen{to{background-position:-250% 0}}
@keyframes clbGem{0%,100%{transform:scale(1) rotate(0)}50%{transform:scale(1.25) rotate(-8deg);filter:drop-shadow(0 0 4px #a5f3fc)}}
@media (prefers-reduced-motion:reduce){.clb-row.is-diamond .clb-name,.clb-tag.is-diamond,.clb-gem{animation:none}}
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

const GAME_NAMES = { blackjack: 'Blackjack', slots: 'Slots', poker: 'Video poker', holdem: "Hold'em", race: 'Horses', promo: "Picky's offers", daily: 'Daily chest', bowl: 'Bowl Night' };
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

// How many times they've played each game, games never played left out.
const PLAYS = [['blackjack', 'Blackjack', 'hand'], ['slots', 'Slots', 'spin'], ['poker', 'Video poker', 'hand'],
  ['holdem', "Hold'em", 'table'], ['race', 'Horses', 'race']];
export function playsHtml(plays) {
  if (!plays) return '';
  const bits = PLAYS.filter(([k]) => Number(plays[k]) > 0)
    .map(([k, label, unit]) => `<span data-game="${k}" title="${fmt(plays[k])} ${unit}${Number(plays[k]) === 1 ? '' : 's'}">${label} <b>${fmt(plays[k])}</b></span>`);
  return `<div class="clb-plays" data-testid="leaderboard-plays">${bits.length ? 'Played: ' + bits.join('') : 'Has not played a game yet'}</div>`;
}

// The Diamond Club: every Diamond and Black Diamond member, pinned above the board (Black Diamonds first).
export function clubHtml(players) {
  const ds = (players || []).filter(p => p.diamond).sort((a, b) => (b.tier === 'black') - (a.tier === 'black'));
  if (!ds.length) return '';
  return `<div class="clb-club" data-testid="leaderboard-diamond-club"><span class="clb-club-h"><span class="clb-gem" aria-hidden="true">💎</span> Diamond Club</span>
    ${ds.map(p => `<span class="clb-club-n">${p.tier === 'black' ? '<span aria-hidden="true">🖤</span> ' : ''}${esc(p.name)}</span>`).join('<span aria-hidden="true" style="color:#67e8f9">·</span>')}</div>`;
}

export function rowHtml(p) {
  const tags = [];
  if (p.is_lord) tags.push('<span class="clb-tag" data-testid="leaderboard-lord-mark">👑 The Lord</span>');
  if (p.diamond) {
    // Your own badge opens "Your Diamond Benefits".
    const el = p.is_me ? 'button type="button" data-benefits aria-label="Your Diamond benefits"' : 'span';
    const end = p.is_me ? 'button' : 'span';
    tags.push(p.tier === 'black'
      ? `<${el} class="clb-tag is-black" data-testid="leaderboard-black-mark"><span class="clb-gem" aria-hidden="true">🖤</span> Black Diamond</${end}>`
      : `<${el} class="clb-tag is-diamond" data-testid="leaderboard-diamond-mark"><span class="clb-gem" aria-hidden="true">💎</span> Diamond</${end}>`);
  }
  tags.push(...badgeTags(p.badges));
  if (p.is_me) tags.push('<span class="clb-tag is-you">You</span>');
  const prog = p.is_lord
    ? '<span class="clb-pct">Crowned</span>'
    : p.commissioner
      ? '<span class="clb-pct">Can\'t be crowned</span>'
      : `<span class="clb-pct">${pct(p.progress)} to the crown</span>`;
  const fill = p.commissioner && !p.is_lord ? 0 : Math.min(100, Number(p.progress) || 0);
  return `<li class="clb-row${p.is_me ? ' is-me' : ''}${p.is_lord ? ' is-lord' : ''}${p.diamond ? ' is-diamond' : ''}${p.tier === 'black' ? ' is-black' : ''}" data-testid="leaderboard-row" data-team-id="${esc(p.team_id)}">
    <div class="clb-rank" data-testid="leaderboard-rank">${p.is_lord ? '👑' : esc(p.rank)}</div>
    <div class="clb-who"><span class="clb-name" data-testid="leaderboard-name">${esc(p.name)}</span>${tags.join('')}</div>
    <div class="clb-bal" data-testid="leaderboard-balance">${fmt(p.balance)}</div>
    <div class="clb-stats">
      <span>Peak <b data-testid="leaderboard-peak">${fmt(p.peak)}</b></span>
      <span>Broke <b data-testid="leaderboard-broke">${esc(p.broke)}</b>x</span>
      <span>Best win <b data-testid="leaderboard-best">${fmt(p.biggest_win)}</b></span>
    </div>
    ${playsHtml(p.plays)}
    <div class="clb-prog" data-testid="leaderboard-progress" data-progress="${esc(p.progress)}">
      <div class="clb-bar" aria-hidden="true"><div class="clb-fill${fill > 0 ? ' is-some' : ''}" style="width:${fill}%"></div></div>${prog}
    </div>
  </li>`;
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  injectOnce();
  el.innerHTML = `<div class="clb" data-testid="leaderboard">
    <div class="clb-head"><h2 class="clb-title">Leaderboard</h2><span class="clb-updated" data-testid="leaderboard-updated"></span></div>
    <p class="clb-rule" data-testid="leaderboard-rule">Every loser's Picky Bucks, out in the open. The Lord is whoever holds the most Picky Bucks. Take the crown.</p>
    <div data-testid="leaderboard-house-slot"></div>
    <ol class="clb-list" data-testid="leaderboard-list"><li class="clb-empty">Counting everybody's money...</li></ol>
    <div class="clb-admin" data-testid="leaderboard-lord-admin" hidden>
      Commissioner only: <button type="button" data-act="view" data-testid="lord-admin-view">Who's the Lord</button><button type="button" class="is-danger" data-act="reset" data-testid="lord-admin-reset">Reset the Lord</button>
      <div data-testid="lord-admin-out"></div>
    </div>
  </div>`;
  const list = el.querySelector('.clb-list');
  const rule = el.querySelector('.clb-rule');
  const stamp = el.querySelector('.clb-updated');
  const house = el.querySelector('[data-testid="leaderboard-house-slot"]');
  const admin = el.querySelector('.clb-admin');
  const adminOut = admin.querySelector('[data-testid="lord-admin-out"]');
  // The commissioner's escape hatch for a bad crowning: see the Lord and the reigns, or end the reign.
  admin.addEventListener('click', async e => {
    const act = e.target.closest('button')?.dataset.act;
    if (!act) return;
    if (act === 'reset' && !confirm('Reset the Lord? The crown and the reload statement go back to Chuck P until somebody crosses 1,000,000 again.')) return;
    try {
      const r = await casino.rpc('casino_lord_admin', { p_action: act });
      const hist = (r.history || []).slice(0, 6).map(h =>
        `<li>${h.kind === 'reset' ? 'Reset' : 'Crowned'}: ${esc(h.name)}${h.balance ? ` at ${fmt(h.balance)}` : ''}, ${new Date(h.at).toLocaleString()}</li>`).join('');
      adminOut.innerHTML = `<div>Lord: <b>${r.lord ? esc(r.lord.name) : 'none (Chuck P)'}</b>. Statement: "${esc(r.phrase)}"</div>${hist ? `<ol>${hist}</ol>` : ''}`;
      if (act === 'reset') { casino.toast('Reign over. Chuck P is back on the statement.'); refresh(); casino.roundOver(); }
    } catch (err) {
      adminOut.textContent = err.message;
    }
  });
  let busy = false;

  async function refresh() {
    if (busy || document.hidden || el.closest('[hidden]')) return;
    busy = true;
    try {
      const [b, badges] = await Promise.all([casino.rpc('casino_leaderboard'),
        casino.rpc('casino_badges').catch(() => [])]);
      const byTeam = new Map((badges || []).map(x => [String(x.team_id), x]));
      const ps = ordered(b && b.players).map(p => ({ ...p, badges: byTeam.get(String(p.team_id)) }));
      house.innerHTML = (b && b.house ? houseHtml(b.house) : '') + clubHtml(ps);
      list.innerHTML = ps.length ? ps.map(p => rowHtml(p)).join('') : '<li class="clb-empty">Nobody has walked in yet.</li>';
      rule.textContent = b && b.lord
        ? `${b.lord.name} is the Lord with ${fmt(b.lord.balance)}. The crown follows whoever holds the most Picky Bucks, live. Chuck P has fallen.`
        : "Every loser's Picky Bucks, out in the open. The Lord is whoever holds the most Picky Bucks. Take the crown.";
      const boss = ps.find(p => p.is_me && p.commissioner);
      admin.hidden = !boss;
      stamp.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      el.dataset.loaded = String(Date.now());
    } catch (e) {
      stamp.textContent = 'Could not refresh';
    } finally {
      busy = false;
    }
  }

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
  document.querySelector('[data-tab="leaderboard"]')?.addEventListener('click', () => setTimeout(refresh, 0));
  el.addEventListener('click', e => { if (e.target.closest('[data-benefits]')) openBenefits(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
