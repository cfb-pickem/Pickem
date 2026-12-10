// js/casino/shell.js: the frame around Picky's Losers Casino.
//
// Decides who gets in (casino_status, worked out in Postgres from the playoff
// seeds), runs the one-time welcome gift (casino_enter), keeps the balance on
// screen, lazy-loads each game the first time its tab opens, and runs the broke
// flow. It never decides money: every number shown came back from an RPC.

import { supabase } from '../supabaseClient.js';
import { betInput, fmt } from './ui.js';

export const BLOCKED_TEXT = "Sorry Picky's casino is only for losers. Maybe next year focus on your game!";
export const WELCOME_TEXT = "Welcome to Picky's loser casino! Your lord and leader has gifted you $10,000 picky bucks to play!";
export const NOT_YET_TEXT = "The casino opens once the playoff field is set. Until then nobody is officially a loser. Officially.";

export const PICKY_SVG = `
<svg viewBox="0 0 120 80" width="100%" height="100%" aria-hidden="true">
  <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
  <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
  <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/>
  <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
  <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
  <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
  <circle cx="49" cy="27" r="2.5" fill="#111"/><circle cx="73" cy="27" r="2.5" fill="#111"/>
  <path d="M30 14 L44 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M90 14 L76 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M50 53 Q62 59 70 50" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const GAMES = {
  blackjack: () => import('./blackjack.js'),
  slots: () => import('./slots.js'),
  vp: () => import('./poker.js'),
  holdem: () => import('./holdem.js'),
  racing: () => import('./racing.js'),
};

const IDLE_LINES = [
  'Welcome back. The house always wins, and today the house is me.',
  'Nobody here made the playoffs. Feels like home, right?',
  'Every chip you lose here is one less excuse you can make next season.',
  'Picky Bucks are worth exactly what your picks were worth: nothing.',
  'Bet big. You have nothing left to lose. Literally, standings-wise.',
];

const $ = (id) => document.getElementById(id);

const state = { balance: 0, riding: 0, mounted: new Set(), brokeOpen: false, brokeChecking: false };

function cleanError(err) {
  const m = (err && (err.message || err.error_description || err.details)) || String(err || 'Something broke');
  return m.replace(/^casino:\s*/i, '').replace(/^./, c => c.toUpperCase());
}

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args || {});
  if (error) throw new Error(cleanError(error));
  return data;
}

let toastTimer = null;
function toast(text) {
  let t = document.querySelector('.cz-toast');
  if (!t) { t = document.createElement('div'); t.className = 'cz-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

function say(text) {
  const el = $('cz-says');
  if (el) el.textContent = text;
  const head = $('cz-picky-head');
  if (head) { head.classList.remove('is-talking'); void head.offsetWidth; head.classList.add('is-talking'); }
}

function setBalance(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return;
  n = Number(n);
  const el = $('cz-balance');
  if (el && n !== state.balance) {
    el.classList.remove('up', 'down');
    void el.offsetWidth;
    el.classList.add(n > state.balance ? 'up' : 'down');
    setTimeout(() => el.classList.remove('up', 'down'), 900);
  }
  state.balance = n;
  if (el) el.textContent = fmt(n);
}

function showRiding(r) {
  state.riding = Number(r || 0);
  const el = $('cz-riding');
  if (!el) return;
  el.hidden = !state.riding;
  el.textContent = state.riding ? `+${fmt(state.riding)} on the felt` : '';
}

function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#DAA520', '#F0C75E', '#4ade80', '#f87171', '#60a5fa', '#fff'];
  for (let i = 0; i < 70; i++) {
    const c = document.createElement('i');
    c.className = 'cz-confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = (Math.random() * .8) + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 3800);
  }
}

// THE BROKE CHECK. Only at exactly zero with nothing riding on a table or an
// open hand; the server re-checks both before it pays.
async function roundOver() {
  if (state.brokeChecking || state.brokeOpen) return;
  state.brokeChecking = true;
  try {
    const st = await rpc('casino_status');
    setBalance(st.balance);
    showRiding(st.riding);
    if (Number(st.balance) === 0 && Number(st.riding) === 0) openBroke();
  } catch (e) {
    console.warn('casino status failed:', e);
  } finally {
    state.brokeChecking = false;
  }
}

function openBroke() {
  state.brokeOpen = true;
  const m = $('cz-broke');
  m.hidden = false;
  $('cz-broke-err').textContent = '';
  const input = $('cz-broke-input');
  input.value = '';
  setTimeout(() => input.focus(), 50);
  say('Look who is broke. Shocking. Truly.');
}

function wireBroke() {
  const go = $('cz-broke-go');
  const input = $('cz-broke-input');
  const submit = async () => {
    go.disabled = true;
    $('cz-broke-err').textContent = '';
    try {
      const r = await rpc('casino_broke', { p_phrase: input.value });
      if (r.ok) {
        setBalance(r.balance);
        $('cz-broke').hidden = true;
        state.brokeOpen = false;
        confetti();
        say('Correct. Chuck P is a genius. Here is 1,000 Picky Bucks. Try to make them last longer than your playoff hopes.');
      } else if (r.reason === 'phrase') {
        $('cz-broke-err').textContent = 'Not even close. Type it exactly, word for word.';
      } else if (r.reason === 'open_hand') {
        $('cz-broke-err').textContent = 'You still have money on the felt. Finish that hand first.';
        setTimeout(() => { $('cz-broke').hidden = true; state.brokeOpen = false; }, 1600);
      } else {
        setBalance(r.balance);
        $('cz-broke').hidden = true;
        state.brokeOpen = false;
        toast("You're not broke. Picky doesn't do charity for the solvent.");
      }
    } catch (e) {
      $('cz-broke-err').textContent = cleanError(e);
    } finally {
      go.disabled = false;
    }
  };
  go.addEventListener('click', submit);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
}

const casinoApi = {
  rpc, setBalance, roundOver, say, toast,
  balance: () => state.balance,
  betInput: (el, opts) => betInput(el, casinoApi, opts),
};

async function mountGame(key, el) {
  if (state.mounted.has(key)) return;
  state.mounted.add(key);
  el.innerHTML = '<div class="cz-loading">Dealing you in...</div>';
  try {
    const mod = await GAMES[key]();
    el.innerHTML = '';
    mod.default(el, casinoApi);
  } catch (e) {
    console.error(`casino: ${key} failed to load`, e);
    state.mounted.delete(key);
    el.innerHTML = '<div class="cz-loading">This table is closed for repairs. Try another game.</div>';
  }
}

function openTab(tab) {
  if (!document.querySelector(`[data-panel="${tab}"]`)) tab = 'blackjack';
  document.querySelectorAll('.cz-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.cz-panel').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (location.hash.slice(1) !== tab) history.replaceState(null, '', '#' + tab);
  if (tab === 'poker') {
    const mode = document.querySelector('[data-poker][aria-pressed="true"]')?.dataset.poker || 'holdem';
    mountGame(mode, document.querySelector(`[data-poker-panel="${mode}"]`));
  } else {
    mountGame(tab, document.querySelector(`[data-panel="${tab}"]`));
  }
}

function wireTabs() {
  document.querySelectorAll('.cz-tab').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab)));
  document.querySelectorAll('[data-poker]').forEach(b => b.addEventListener('click', () => {
    const mode = b.dataset.poker;
    document.querySelectorAll('[data-poker]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    document.querySelectorAll('[data-poker-panel]').forEach(p => { p.hidden = p.dataset.pokerPanel !== mode; });
    mountGame(mode, document.querySelector(`[data-poker-panel="${mode}"]`));
  }));
}

function relTime(at) {
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}

const GAME_NAMES = { blackjack: 'blackjack', slots: 'the slots', poker: 'video poker', holdem: "hold'em", race: 'the races' };
function feedLine(r) {
  const who = `<b>${escapeHtml(r.name)}</b>`;
  if (r.game === 'welcome') return `${who} walked in and took Picky's 10,000. Welcome, loser.`;
  if (r.game === 'broke') return `${who} went broke and typed the phrase. Chuck P thanks you.`;
  return `${who} cashed ${fmt(r.delta)} at ${GAME_NAMES[r.game] || r.game}.`;
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function refreshFeed() {
  if (document.hidden) return;
  try {
    const rows = await rpc('casino_feed');
    const ul = $('cz-feed');
    ul.innerHTML = (rows || []).slice(0, 8).map(r =>
      `<li>${feedLine(r)} <span style="color:#6b7280">${relTime(r.at)}</span></li>`).join('')
      || '<li>Quiet in here. Go lose something.</li>';
  } catch (e) { /* the feed is decoration */ }
}

function paintPicky() {
  document.querySelectorAll('[data-picky]').forEach(el => { el.innerHTML = PICKY_SVG; });
}

function gate(text) {
  $('cz-loading').hidden = true;
  $('cz-gate-text').textContent = text;
  $('cz-gate').hidden = false;
}

export async function startCasino() {
  paintPicky();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { location.replace('./signin.html'); return; }

  let entered;
  try {
    entered = await rpc('casino_enter');
  } catch (e) {
    console.error('casino_enter failed', e);
    gate('The casino is having technical difficulties. Picky blames the refs.');
    return;
  }
  if (!entered.allowed) {
    if (entered.standing === 'signed_out') { location.replace('./signin.html'); return; }
    gate(entered.standing === 'no_playoffs' ? NOT_YET_TEXT : BLOCKED_TEXT);
    return;
  }

  $('cz-loading').hidden = true;
  $('cz-casino').hidden = false;
  setBalance(entered.balance);
  wireTabs();
  wireBroke();

  if (entered.first_visit) {
    $('cz-welcome-text').textContent = WELCOME_TEXT;
    $('cz-welcome').hidden = false;
    confetti();
    $('cz-welcome-ok').addEventListener('click', () => {
      $('cz-welcome').hidden = true;
      say('Go on. Pick a game. Try not to embarrass yourself like you did in the pool.');
    }, { once: true });
  } else {
    say(IDLE_LINES[Math.floor(Math.random() * IDLE_LINES.length)]);
  }

  openTab(location.hash.slice(1) || 'blackjack');
  refreshFeed();
  setInterval(refreshFeed, 15000);
  if (!entered.first_visit) roundOver();
}
