// js/casino/leaderboard.js: the casino's public Leaderboard tab (Charlie, 2026-12-10).
//
// Every casino player ranked by current Picky Bucks, with peak balance, times
// broke (Chuck P phrase refills), biggest single win and progress toward the
// 1,000,000 Lord crown; the lord marked once crowned. One read-only RPC,
// casino_leaderboard(), returns only those public fields. Polls while the tab
// is open and the page is visible.
//
// Diamond Tier (Charlie, 2026-12-12): players with 225+ Chuck P refills get a
// Diamond tag and a Diamond Club strip pinned above the list. Each row also shows how many times the player has
// played each game (board players[].plays, counted from the ledger's stakes).
//
// Picky (the house) sits pinned above the players (Charlie, 2026-12-11): his
// chip balance is every chip players lost minus every chip they won (board.house,
// from the ledger, not wallets; can be negative).

import { fmt } from './ui.js';
import { every, BACKGROUND_MS } from './pulse.js';
import { freshShell } from './fresh.js';
import { openBenefits } from './diamond.js';
import { PICKY_SVG } from './shell.js';
import { afterReveal } from './hold.js';
import { plate } from './rank.js';

const RULE = "Everybody's Picky Bucks, live. Hit 1,000,000 to take the crown.";
const POLL_MS = BACKGROUND_MS;   // casino_leaderboard is the priciest RPC; the tab click + tab focus refresh right away
const CSS = `
.clb{max-width:40rem;margin:0 auto;padding:.75rem 1rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.clb-head{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem;margin-bottom:.5rem}
.clb-title{font:600 1.05rem/1.1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.clb-updated{font-size:.75rem;color:var(--cz-muted,#a29d8e);white-space:nowrap}
.clb-rule{margin-bottom:.75rem;font-size:.875rem;color:var(--cz-ivory,#efe8d6)}
.clb-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.35rem}
.clb-row,.clb-house{display:grid;grid-template-columns:2.25rem 1fr auto;column-gap:.5rem;row-gap:.25rem;align-items:center;min-height:46px;padding:.5rem .75rem;
  border-radius:var(--cz-r-sm,6px);background:var(--cz-panel-2,#1a201c);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.clb-row.is-me{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.clb-row{position:relative;padding-right:1.9rem}
.clb-row:not(.is-open)>:is(.clb-stats,.clb-plays,.clb-prog){display:none}
.clb-more{position:absolute;inset:0;border:0;border-radius:inherit;background:none;cursor:pointer}
.clb-more::after{content:'';position:absolute;right:.8rem;top:1.15rem;width:7px;height:7px;border:solid var(--cz-muted,#a29d8e);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.clb-row.is-open .clb-more::after{transform:rotate(-135deg);top:1.35rem}
button.clb-tag{position:relative}
.clb-rank{font:600 1.1rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);text-align:center}
.clb-lord{font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.clb-who{min-width:0}
.clb-name{font:500 .95rem/1.2 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);overflow-wrap:anywhere}
.clb-tag{display:inline-block;margin-left:.5rem;padding:.1rem .35rem;border-radius:4px;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  background:none;font:500 .62rem/1.3 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;vertical-align:middle;white-space:nowrap;color:var(--cz-brass-hi,#dfbd6e)}
button.clb-tag{cursor:pointer;min-height:24px}
button.clb-tag::after{content:'›';margin-left:.25rem}
.clb-bal{font:600 1.25rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);text-align:right;white-space:nowrap}
.clb-stats,.clb-plays{grid-column:2 / 4;display:flex;flex-wrap:wrap;gap:.25rem .75rem;font-size:.75rem;color:var(--cz-muted,#a29d8e)}
.clb-stats b,.clb-plays b{color:var(--cz-ivory,#efe8d6);font-weight:500;font-variant-numeric:tabular-nums}
.clb-prog{grid-column:2 / 4;display:flex;align-items:center;gap:.5rem}
.clb-bar{flex:1 1 auto;height:4px;border-radius:2px;background:var(--cz-line,rgba(233,222,193,.14));overflow:hidden}
.clb-fill{height:100%;background:var(--cz-brass,#c9a24a)}
.clb-fill.is-some{min-width:4px}
.clb-pct{font:500 .7rem/1 'Oswald',sans-serif;letter-spacing:.04em;font-variant-numeric:tabular-nums;color:var(--cz-muted,#a29d8e);white-space:nowrap}
.clb-house{margin-bottom:.75rem;border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.clb-house-face{width:2.25rem;height:1.5rem}
.clb-house .clb-bal{color:var(--cz-brass-hi,#dfbd6e)}
.clb-house .clb-bal.is-down{color:var(--cz-loss,#e07b6e)}
.clb-house-note{grid-column:2 / 4;font-size:.75rem;color:var(--cz-muted,#a29d8e)}
.clb-admin{margin-top:.75rem;padding:.5rem .75rem;border-radius:var(--cz-r-sm,6px);border:1px dashed var(--cz-line,rgba(233,222,193,.14));font-size:.8rem;color:var(--cz-muted,#a29d8e)}
.clb-admin button{min-height:44px;padding:0 1rem;margin:.25rem .5rem 0 0;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  background:transparent;color:var(--cz-ivory,#efe8d6);font:600 .78rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.clb-admin button.is-danger{border-color:var(--cz-loss,#e07b6e);color:var(--cz-loss,#e07b6e)}
.clb-admin ol{margin:.25rem 0 0 1rem;padding:0}
.clb-empty{text-align:center;color:var(--cz-muted,#a29d8e);padding:2rem 0;font-size:.875rem}
.clb-club{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .5rem;margin-bottom:.75rem;padding:.5rem .75rem;border-radius:var(--cz-r-sm,6px);
  background:var(--cz-panel-2,#1a201c);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.clb-club-h{font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.clb-club-n{font:500 .875rem/1.2 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.clb-club-sep{color:var(--cz-muted,#a29d8e)}
@media (max-width:480px){.clb{padding:.75rem}.clb-row,.clb-house{grid-template-columns:2rem 1fr auto;padding:.5rem}.clb-row{padding-right:1.9rem}.clb-bal{font-size:1.15rem}.clb-house-face{width:2rem}}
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

const GAME_NAMES = { blackjack: 'Blackjack', slots: 'Slots', poker: 'Video poker', holdem: "Hold'em", race: 'Horses', promo: "Picky's offers", daily: 'Daily chest', bowl: 'Bowl Night', hunt: 'Fourth and Long Island', caper: 'Creative Accounting', seizure: 'Seized', security: 'Security desk', sportsbook: 'Sportsbook', bug: 'Bug rewards', plinko: 'The Drop', rocket: 'Moonshot' };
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
  return `<div class="clb-club" data-testid="leaderboard-diamond-club"><span class="clb-club-h">Diamond Club</span>
    ${ds.map(p => `<span class="clb-club-n">${esc(p.name)}</span>`).join('<span class="clb-club-sep" aria-hidden="true">·</span>')}</div>`;
}

// The room badges (casino_badges), most important first; a row shows only its top one.
const BADGES = [['club100', 'leaderboard-club100-mark', '$100M Club'], ['tenm', 'leaderboard-tenm-mark', '$10M Club'], ['evil_club', 'leaderboard-evilclub-mark', 'Evil Club'],
  ['club', 'leaderboard-club-mark', 'Players Club'], ['evil', 'leaderboard-evil-mark', "Evil Picky's"], ['vegas', 'leaderboard-vegas-mark', 'Vegas VIP']];

// One quiet tag per row: the Diamond tier first, else the top room badge. The Lord is
// marked in the rank column and you by your row's brass border, so neither needs a tag.
function tagHtml(p) {
  if (p.diamond) {
    // Your own badge opens "Your Diamond Benefits".
    const el = p.is_me ? 'button type="button" data-benefits aria-label="Your Diamond benefits"' : 'span';
    const end = p.is_me ? 'button' : 'span';
    return p.tier === 'black'
      ? `<${el} class="clb-tag is-black" data-testid="leaderboard-black-mark">Black Diamond</${end}>`
      : `<${el} class="clb-tag is-diamond" data-testid="leaderboard-diamond-mark">Diamond</${end}>`;
  }
  const b = BADGES.find(([k]) => p.badges && p.badges[k]);
  return b ? `<span class="clb-tag" data-testid="${b[1]}">${esc(b[2])}</span>` : '';
}

// One line a player; tap it for the rest (open: his stats are out). Over 1,000,000 without the crown, what's left is the Lord's balance.
export function rowHtml(p, { lord = null, open = false } = {}) {
  const gap = !p.is_lord && lord && Number(p.progress) >= 100 ? Number(lord.balance) + 1 - Number(p.balance) : 0;
  const prog = p.is_lord
    ? '<span class="clb-pct">Crowned</span>'
    : `<span class="clb-pct">${gap > 0 ? `${fmt(gap)} more takes the crown` : `${pct(p.progress)} to the crown`}</span>`;
  const fill = Math.min(100, Number(p.progress) || 0);
  return `<li class="clb-row${p.is_me ? ' is-me' : ''}${p.is_lord ? ' is-lord' : ''}${p.diamond ? ' is-diamond' : ''}${p.tier === 'black' ? ' is-black' : ''}${open ? ' is-open' : ''}" data-testid="leaderboard-row" data-team-id="${esc(p.team_id)}">
    <button type="button" class="clb-more" data-more aria-expanded="${open}" aria-label="${esc(p.name)}'s stats" data-testid="leaderboard-more"></button>
    <div class="clb-rank" data-testid="leaderboard-rank">${p.is_lord ? '<span class="clb-lord" data-testid="leaderboard-lord-mark" title="The Lord">Lord</span>' : esc(p.rank)}</div>
    <div class="clb-who"><span class="clb-name" data-testid="leaderboard-name">${plate(p.name)}</span>${tagHtml(p)}</div>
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
    <p class="clb-rule" data-testid="leaderboard-rule">${RULE}</p>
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
  let busy = false, last = null;
  const open = new Set();   // whose stats are out, kept across the minute's repaint

  async function refresh() {
    if (busy || document.hidden || el.closest('[hidden]')) return;
    busy = true;
    try {
      const [b, badges] = await Promise.all([casino.rpc('casino_leaderboard'),
        casino.rpc('casino_badges').catch(() => [])]);
      afterReveal('leaderboard', () => paint(b, badges));   // my own row has my balance in it
    } catch (e) {
      stamp.textContent = 'Could not refresh';
    } finally {
      busy = false;
    }
  }
  function paint(b, badges) {
    last = [b, badges];
    const byTeam = new Map((badges || []).map(x => [String(x.team_id), x]));
    const ps = ordered(b && b.players).map(p => ({ ...p, badges: byTeam.get(String(p.team_id)) }));
    house.innerHTML = (b && b.house ? houseHtml(b.house) : '') + clubHtml(ps);
    list.innerHTML = ps.length ? ps.map(p => rowHtml(p, { lord: b.lord, open: open.has(String(p.team_id)) })).join('') : '<li class="clb-empty">Nobody has walked in yet.</li>';
    rule.textContent = b && b.lord
      ? `${b.lord.name} is the Lord with ${fmt(b.lord.balance)}. Hit 1,000,000 and pass the Lord to take the crown.`
      : RULE;
    const boss = ps.find(p => p.is_me && p.commissioner);
    admin.hidden = !boss;
    stamp.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    el.dataset.loaded = String(Date.now());
  }

  refresh();
  every(POLL_MS, refresh);
  document.addEventListener('casino:ranks', () => { if (last) afterReveal('leaderboard', () => paint(...last)); });   // name plates (rank.js)
  document.querySelector('[data-tab="leaderboard"]')?.addEventListener('click', () => setTimeout(refresh, 0));
  el.addEventListener('click', e => {
    if (e.target.closest('[data-benefits]')) { openBenefits(); return; }
    const more = e.target.closest('[data-more]');
    if (!more) return;
    const li = more.closest('.clb-row'), id = li.dataset.teamId, on = !open.has(id);
    if (on) open.add(id); else open.delete(id);
    li.classList.toggle('is-open', on);
    more.setAttribute('aria-expanded', String(on));
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
