// js/bowlmania/page.js: Picky's Bowl Mania (bowlmania.html).
//
// Everything that matters is decided in Postgres (supabase/migrations/*_bowlmania.sql):
// who can join, when a game locks, whose picks you can see, the standings and the
// tiebreaks, the spread and when it locks. This file draws bowlmania_board() and sends
// bowlmania_join / _pick. No payment tracking here (the $30 goes to Clam off-site). The themes (js/bowlmania/themes.js) are decoration on top of a plain,
// readable pick grid and leaderboard.

import { supabase } from '../supabaseClient.js';
import { themeFor } from './themes.js';
import { pickyCostume, ITEMS } from './art.js';
import * as L from './logic.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const SEEN_KEY = 'bm_seen_finals_v1';

let board = null;
let tab = 'picks';
let busy = false;
const openRows = new Set();

// ---------- data ----------

async function load() {
  const { data, error } = await supabase.rpc('bowlmania_board');
  if (error) throw error;
  board = data;
  render();
}

function myPicks() {
  const me = board.entries.find(e => e.is_me);
  return me ? me.picks : {};
}

// ---------- render ----------

function render() {
  $('#bm-loading').hidden = true;
  $('#bm-app').hidden = false;
  renderHero();
  renderJoin();
  renderTabs();
  if (tab === 'picks') renderPicks(); else renderStandings();
  renderPlayoff();
  watchFinals();
}

function renderHero() {
  const n = board.entries.length;
  const t = board.totals || {};
  $('#bm-hero-picky').innerHTML = pickyCostume({ hat: ['party', '#e63946', '#ffd166'], prop: ['trophy'] }, { title: 'Picky, ready for bowl season' });
  $('#bm-stats').innerHTML = `
    <div class="bm-stat"><b data-testid="bm-entrants">${n}</b><span>${n === 1 ? 'entrant' : 'entrants'}</span></div>
    <div class="bm-stat"><b>$${(n * 30).toLocaleString('en-US')}</b><span>pot</span></div>
    <div class="bm-stat"><b data-testid="bm-remaining">${t.remaining ?? 0}</b><span>of ${t.games ?? 0} bowls left</span></div>`;
}

function renderJoin() {
  const me = board.me || {};
  const box = $('#bm-join');
  if (board.final) {
    const w = board.entries[0];
    box.innerHTML = w ? `<div class="bm-champ" data-testid="bm-champion">🏆 ${esc(w.name)} wins Bowl Mania with ${w.wins} wins.</div>` : '';
    return;
  }
  if (!me.signed_in) {
    box.innerHTML = `<div class="bm-joinbox"><p class="bm-notice" data-testid="bm-buyin">${esc(L.BUY_IN_TEXT)}</p>
      <a class="bm-btn" href="./signin.html?next=bowlmania.html" data-testid="bm-signin">Sign in to join</a></div>`;
    return;
  }
  if (!me.team_id) {
    box.innerHTML = `<div class="bm-joinbox"><p>Bowl Mania is for league members. <a href="./claim-team.html">Claim a team</a> first.</p></div>`;
    return;
  }
  if (me.entered) {
    const p = L.progress(board.games, myPicks());
    box.innerHTML = `<div class="bm-in" data-testid="bm-entered">
      <span class="bm-in-chip">You're in</span>
      <span>${p.picked} of ${p.total} picked${p.needed ? ` · <a href="#bm-g-${p.nextNeeded.game_id}" data-testid="bm-next">${p.needed} still open, pick them</a>` : ''}</span>
      <div class="bm-bar" aria-hidden="true"><i style="width:${p.total ? Math.round(p.picked * 100 / p.total) : 0}%"></i></div></div>`;
    return;
  }
  box.innerHTML = `<div class="bm-joinbox" data-testid="bm-joinbox">
    <p class="bm-notice" data-testid="bm-buyin"><b>${esc(L.BUY_IN_TEXT)}</b><br><span>Payment goes to Clam, not through the site. You're not signed up until you join.</span></p>
    <label class="bm-ack"><input type="checkbox" id="bm-ack" data-testid="bm-ack"> I've paid Clam the $30 buy-in.</label>
    <button class="bm-btn" id="bm-join-btn" data-testid="bm-join" disabled>Join Bowl Mania</button>
    <p class="bm-err" id="bm-join-err" role="alert"></p></div>`;
  $('#bm-ack').addEventListener('change', e => { $('#bm-join-btn').disabled = !e.target.checked; });
  $('#bm-join-btn').addEventListener('click', join);
}

function renderTabs() {
  document.querySelectorAll('[data-bm-tab]').forEach(b => {
    const on = b.dataset.bmTab === tab;
    b.setAttribute('aria-selected', String(on));
    b.classList.toggle('is-on', on);
  });
  $('#bm-panel-picks').hidden = tab !== 'picks';
  $('#bm-panel-standings').hidden = tab !== 'standings';
}

function teamButton(g, side, pick, st, canPick) {
  const name = side === 'away' ? g.away : g.home;
  const pts = side === 'away' ? g.away_pts : g.home_pts;
  if (!name) return `<div class="bm-team is-tbd">TBD</div>`;
  const picked = pick === name;
  const cls = ['bm-team'];
  if (picked) cls.push('is-picked');
  if (g.final && g.winner === name) cls.push('is-winner');
  if (g.final && g.winner !== name) cls.push('is-loser');
  if (st.result === 'won' && picked) cls.push('is-celebrate');
  if (st.result === 'lost' && picked) cls.push('is-gagged');
  const score = pts != null && (g.locked || g.final) ? `<span class="bm-score">${Number(pts)}</span>` : '';
  const mark = picked ? '<span class="bm-mark" aria-hidden="true">✓</span>' : '';
  const sp = L.sideSpread(g, side);
  const spread = sp ? `<span class="bm-side-spread" data-testid="bm-side-spread">${esc(sp)}</span>` : '';
  return `<button type="button" class="${cls.join(' ')}" data-testid="bm-pick" data-team="${esc(name)}" data-side="${side}"
      aria-pressed="${picked}" ${canPick ? '' : 'disabled'}>${mark}<span class="bm-tname">${esc(name)}</span>${spread}${score}</button>`;
}

function stateChip(g, st) {
  switch (st.state) {
    case 'void': return '<span class="bm-chip is-void">No contest</span>';
    case 'final': return `<span class="bm-chip is-final" data-testid="bm-final">Final${st.result === 'won' ? ' · You got it' : st.result === 'lost' ? ' · Missed' : ''}</span>`;
    case 'live': return '<span class="bm-chip is-live">Live</span>';
    case 'locked': return '<span class="bm-chip is-locked" data-testid="bm-locked">Locked</span>';
    case 'tbd': return '<span class="bm-chip">Matchup TBD</span>';
    default: return '<span class="bm-chip is-open">Pick locks at kickoff</span>';
  }
}

function card(g, picks, entered) {
  const th = themeFor(g.bowl);
  const pick = picks[g.game_id];
  const st = L.cardState(g, pick);
  const canPick = entered && st.state === 'open' && !busy;
  const line = st.state === 'final' && g.winner
    ? `<p class="bm-line" data-testid="bm-line"><b>${esc(g.winner)} covered:</b> ${esc(th.win)} <span class="bm-line-lose">${esc(g.winner === g.away ? g.home : g.away)}: ${esc(th.lose)}</span></p>`
    : `<p class="bm-tag">${esc(th.tag)}</p>`;
  const lt = L.lineText(g);
  const ls = L.lineStatus(g);
  const spread = g.away && g.home
    ? `<p class="bm-spread is-${ls.state}" data-testid="bm-spread" data-line-state="${ls.state}"><b>${esc(lt || 'No line yet')}</b>${lt ? `<span class="bm-spread-tag">${esc(ls.label)}</span>` : ''}</p>`
    : '';
  return `<article class="bm-card is-${st.state}${st.result ? ' is-' + st.result : ''}" id="bm-g-${g.game_id}" data-testid="bm-game"
      data-game="${g.game_id}" data-bowl="${esc(g.bowl)}" data-theme="${th.key}" data-state="${st.state}"
      style="--bm-a:${th.bg[0]};--bm-b:${th.bg[1]};--bm-ink:${th.ink}">
    <header class="bm-card-head">
      <button type="button" class="bm-picky" data-gag aria-label="Picky's ${esc(th.short)} bit">${pickyCostume(th.costume, { title: `Picky dressed for the ${th.short}` })}</button>
      <div class="bm-card-title"><h3>${esc(th.short)}</h3><div class="bm-when">${esc(L.fmtKick(g.kickoff))}</div>${stateChip(g, st)}</div>
    </header>
    <div class="bm-card-body">
      <div class="bm-teams">${teamButton(g, 'away', pick, st, canPick)}<span class="bm-vs">vs</span>${teamButton(g, 'home', pick, st, canPick)}</div>
      ${spread}
      ${line}
    </div>
    <div class="bm-gag" aria-hidden="true"></div>
  </article>`;
}

function renderPicks() {
  const picks = myPicks();
  const entered = !!board.me?.entered && !board.final;
  const groups = L.byDay(board.games);
  $('#bm-panel-picks').innerHTML = groups.map(gr => `
    <section class="bm-day"><h2 class="bm-day-h">${esc(gr.label)}</h2>
      <div class="bm-grid">${gr.games.map(g => card(g, picks, entered)).join('')}</div></section>`).join('')
    || '<p class="bm-empty">The bowl list isn\'t out yet.</p>';
}

function renderStandings() {
  const e = board.entries;
  const ties = L.tiedRanks(e);
  const games = new Map(board.games.map(g => [String(g.game_id), g]));
  const rows = e.map(x => {
    const pickChips = Object.entries(x.picks || {})
      .map(([gid, p]) => [games.get(gid), p]).filter(([g]) => g)
      .sort((a, b) => String(a[0].kickoff).localeCompare(String(b[0].kickoff)))
      .map(([g, p]) => {
        const res = g.final ? (p === g.winner ? 'won' : 'lost') : '';
        return `<li class="bm-pchip ${res ? 'is-' + res : ''}"><span>${esc(themeFor(g.bowl).short)}</span><b data-testid="bm-pchip-pick">${esc(L.pickWithLine(g, p))}</b>${res === 'won' ? ' ✓' : res === 'lost' ? ' ✗' : ''}</li>`;
      }).join('');
    const open = openRows.has(x.team_id);
    return `<tr class="bm-row${x.is_me ? ' is-me' : ''}" data-testid="bm-standing" data-team="${x.team_id}" tabindex="0" aria-expanded="${open}">
        <td class="bm-rank">${ties.has(x.rank) ? 'T' : ''}${x.rank}</td>
        <td class="bm-name">${esc(x.name)}${x.is_me ? ' <span class="bm-you">You</span>' : ''}</td>
        <td data-testid="bm-wl">${x.wins}-${x.losses}</td>
        <td>${x.max_wins}</td>
        <td class="bm-bal">$${L.money(x.balance)}</td>
      </tr>
      <tr class="bm-picks-row" ${open ? '' : 'hidden'}><td colspan="5">
        ${pickChips ? `<ul class="bm-pchips">${pickChips}</ul>` : '<p class="bm-muted">No picks showing yet. Picks show up at each game\'s kickoff.</p>'}
        ${x.coin && board.final ? `<p class="bm-coin" data-testid="bm-coin">Coin: <code>${esc(x.coin.slice(0, 16))}…</code></p>` : ''}
      </td></tr>`;
  }).join('');
  const t = board.totals || {};
  $('#bm-panel-standings').innerHTML = e.length ? `
    <p class="bm-muted">${t.done ?? 0} of ${t.games ?? 0} bowls final · ${t.remaining ?? 0} left. Against the spread: a win is a cover of the locked line. Tap a row for their picks (each one shows at its kickoff).</p>
    <div class="bm-table-wrap"><table class="bm-table" data-testid="bm-standings">
      <thead><tr><th>#</th><th>Entrant</th><th title="Against the spread">W-L</th><th title="Max possible wins: covers so far plus every ungraded game you picked or can still pick">Max</th><th title="Picky's Casino balance (tiebreak 1)">Casino</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="bm-tiebreak" data-testid="bm-tiebreak">${esc(L.tiebreakNote(board))}</p>`
    : '<p class="bm-empty">Nobody\'s in yet. Be first.</p>';
}

function renderPlayoff() {
  const list = board.playoff || [];
  const wrap = $('#bm-playoff');
  wrap.hidden = !list.length;
  if (!list.length) return;
  $('#bm-playoff-list').innerHTML = list.map(g => {
    const th = themeFor(g.bowl, { cfp: true });
    const sc = side => (g.final || g.away_pts != null) && (side === 'away' ? g.away_pts : g.home_pts) != null
      ? ` <b>${Number(side === 'away' ? g.away_pts : g.home_pts)}</b>` : '';
    return `<article class="bm-cfp" data-testid="bm-cfp" data-game="${g.game_id}" data-bowl="${esc(g.bowl)}" data-theme="${th.key}" style="--bm-a:${th.bg[0]};--bm-b:${th.bg[1]};--bm-ink:${th.ink}">
      <button type="button" class="bm-picky" data-gag aria-label="Picky's ${esc(th.short)} bit">${pickyCostume(th.costume, { title: `Picky dressed for the ${th.short}` })}</button>
      <div><h3>${esc(th.short)}</h3>
        <p class="bm-cfp-teams">${esc(g.away || 'TBD')}${sc('away')} vs ${esc(g.home || 'TBD')}${sc('home')}</p>
        <p class="bm-when">${esc(L.fmtKick(g.kickoff))}</p>
        <p class="bm-tag">${esc(th.tag)}</p></div>
      <div class="bm-gag" aria-hidden="true"></div></article>`;
  }).join('');
}

// ---------- the gags ----------

const rnd = (a, b) => a + Math.random() * (b - a);

export function playGag(cardEl, th) {
  if (!cardEl || reduced()) return;
  const layer = $('.bm-gag', cardEl);
  const picky = $('.bm-picky', cardEl);
  if (!layer) return;
  const { kind = 'rain', item = 'confetti', color } = th.gag || {};
  const art = (ITEMS[item] || ITEMS.confetti)(color);
  let html = '';
  const drops = (n, cls) => Array.from({ length: n }, (_, i) =>
    `<span class="${cls}" style="--x:${rnd(2, 92).toFixed(1)}%;--d:${(i * 0.08 + rnd(0, 0.3)).toFixed(2)}s;--t:${rnd(1.2, 2).toFixed(2)}s;--r:${Math.round(rnd(-200, 200))}deg">${art}</span>`).join('');
  switch (kind) {
    case 'dunk':
      html = `<span class="bm-bucket">${ITEMS.bucket()}</span><span class="bm-splat">${ITEMS.splat()}</span>${drops(8, 'bm-drip')}`;
      picky?.classList.add('is-dunked');
      break;
    case 'flyby': html = `<span class="bm-fly">${art}</span>`; break;
    case 'steam': html = Array.from({ length: 6 }, (_, i) => `<span class="bm-puff" style="--d:${i * 0.18}s;--x:${8 + i * 3}%">${ITEMS.puff()}</span>`).join(''); picky?.classList.add('is-shake'); break;
    case 'tears': html = drops(12, 'bm-drop'); picky?.classList.add('is-shake'); break;
    case 'pop': html = drops(14, 'bm-drop'); picky?.classList.add('is-pop'); break;
    case 'chomp': html = drops(8, 'bm-drop'); picky?.classList.add('is-chomp'); break;
    case 'spray': html = Array.from({ length: 12 }, (_, i) => `<span class="bm-spray" style="--d:${i * 0.07}s;--y:${rnd(10, 70).toFixed(0)}%">${art}</span>`).join(''); break;
    case 'spin': html = drops(12, 'bm-drop'); picky?.classList.add('is-spin'); break;
    case 'fireworks': html = Array.from({ length: 6 }, (_, i) => `<span class="bm-boom" style="--x:${rnd(10, 85).toFixed(0)}%;--y:${rnd(10, 60).toFixed(0)}%;--d:${i * 0.25}s">${art}</span>`).join(''); break;
    default: html = drops(16, 'bm-drop');
  }
  layer.innerHTML = html;
  cardEl.classList.add('is-gagging');
  clearTimeout(cardEl._gagT);
  cardEl._gagT = setTimeout(() => {
    layer.innerHTML = '';
    cardEl.classList.remove('is-gagging');
    picky?.classList.remove('is-dunked', 'is-shake', 'is-pop', 'is-chomp', 'is-spin');
  }, 2600);
}

function seenFinals() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
}

// A game that went final since this browser last looked plays its gag once, when scrolled into view.
let io = null;
function watchFinals() {
  const seen = seenFinals();
  const fresh = L.unseenFinals(board.games, seen);
  if (!fresh.length || !('IntersectionObserver' in window)) return;
  io?.disconnect();
  io = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target;
      io.unobserve(el);
      const g = board.games.find(x => String(x.game_id) === el.dataset.game);
      if (g) playGag(el, themeFor(g.bowl));
      seen.add(el.dataset.game);
      try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); } catch { /* private mode */ }
    }
  }, { threshold: 0.6 });
  for (const g of fresh) {
    const el = document.getElementById(`bm-g-${g.game_id}`);
    if (el) io.observe(el);
  }
}

// ---------- actions ----------

function toast(msg) {
  const t = $('#bm-toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.hidden = true; }, 3200);
}

async function join() {
  const btn = $('#bm-join-btn');
  btn.disabled = true;
  const { error } = await supabase.rpc('bowlmania_join', { p_ack: !!$('#bm-ack')?.checked });
  if (error) {
    $('#bm-join-err').textContent = L.errorText(error);
    btn.disabled = false;
    return;
  }
  toast('You\'re in. Now pick every bowl.');
  await load();
}

async function pick(gameId, team, el) {
  if (busy) return;
  busy = true;
  const cardEl = el.closest('.bm-card');
  cardEl.querySelectorAll('.bm-team').forEach(b => {
    const on = b === el;
    b.classList.toggle('is-picked', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const { data, error } = await supabase.rpc('bowlmania_pick', { p_game_id: Number(gameId), p_pick: team });
  busy = false;
  const g = board.games.find(x => String(x.game_id) === String(gameId));
  if (error) toast(L.errorText(error));
  else if (g && data && !data.line_locked) toast(`${L.pickWithLine(g, team)} for now. Graded on the line that locks ${L.fmtLockAt(g.line_lock_at) || 'the day before'}.`);
  else toast(`${g ? L.pickWithLine(g, team) : team} it is.`);
  await load().catch(() => {});
}

function wire() {
  document.addEventListener('click', e => {
    const t = e.target;
    const tabBtn = t.closest('[data-bm-tab]');
    if (tabBtn) { tab = tabBtn.dataset.bmTab; render(); return; }
    const pk = t.closest('[data-testid="bm-pick"]');
    if (pk && !pk.disabled) { pick(pk.closest('.bm-card').dataset.game, pk.dataset.team, pk); return; }
    const gag = t.closest('[data-gag]');
    if (gag) {
      const el = gag.closest('.bm-card, .bm-cfp');
      if (el) playGag(el, themeFor(el.dataset.bowl, { cfp: el.classList.contains('bm-cfp') }));
      return;
    }
    const row = t.closest('.bm-row');
    if (row) {
      const id = Number(row.dataset.team);
      if (openRows.has(id)) openRows.delete(id); else openRows.add(id);
      renderStandings();
    }
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('bm-row')) { e.preventDefault(); e.target.click(); }
  });
}

export async function startBowlMania() {
  wire();
  try {
    await load();
  } catch (err) {
    console.error(err);
    $('#bm-loading').textContent = 'Couldn\'t load Bowl Mania. Refresh to try again.';
    return;
  }
  // Locks and scores move on their own: refresh while the page is open and visible.
  setInterval(() => { if (!document.hidden && !busy) load().catch(() => {}); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
  if (location.hash.startsWith('#standings')) { tab = 'standings'; render(); }
}
