// js/bowlmania/logic.js: pure helpers for the Bowl Mania page (no DOM, no network).
// Tested by tools/bowlmania/logic.test.mjs.

import { poolLineText } from '../cfpBracket.js';

export const BUY_IN_TEXT = '$30 buy-in, pay Clam before joining, winner take all.';
export const NUDGE_TEXT = 'You\'re out of the playoffs. Get back in it: Bowl Mania';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12-29T16:30:00" (Central, no zone) -> parts, read as wall-clock Central time. */
export function ctParts(ts) {
  const m = String(ts || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return { y, mo, d, h, mi, dow };
}

export function fmtKick(ts) {
  const p = ctParts(ts);
  if (!p) return 'Time TBA';
  const h12 = p.h % 12 || 12;
  return `${DAYS[p.dow]} ${p.mo}/${p.d} · ${h12}:${String(p.mi).padStart(2, '0')} ${p.h < 12 ? 'AM' : 'PM'} CT`;
}

export function dayKey(ts) {
  const p = ctParts(ts);
  return p ? `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : 'tba';
}

export function dayLabel(ts) {
  const p = ctParts(ts);
  if (!p) return 'Date TBA';
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][p.dow]}, ${M[p.mo - 1]} ${p.d}`;
}

/** Games grouped by Central calendar day, in kickoff order. */
export function byDay(games) {
  const out = [];
  for (const g of games) {
    const k = dayKey(g.kickoff);
    let grp = out.find(x => x.key === k);
    if (!grp) out.push(grp = { key: k, label: dayLabel(g.kickoff), games: [] });
    grp.games.push(g);
  }
  return out;
}

/**
 * What a card shows for one game and one viewer's pick.
 *   state: 'void' | 'final' | 'live' | 'locked' | 'tbd' | 'open'
 *   result: 'won' | 'lost' | 'nopick' | null (final only; won = your side covered the locked line)
 * `locked` is the pool's picks_open_for_game(); a game it calls closed that hasn't kicked off
 * (no schedule row yet) is still "matchup TBD", not locked.
 */
export function cardState(g, myPick) {
  if (g.void) return { state: 'void', result: null };
  if (g.final) {
    if (!myPick) return { state: 'final', result: 'nopick' };
    return { state: 'final', result: myPick === g.winner ? 'won' : 'lost' };
  }
  if (g.locked && g.started !== false) {
    const live = g.status && g.status !== 'final' && g.status !== 'pre';
    return { state: live || g.away_pts != null ? 'live' : 'locked', result: null };
  }
  if (!g.pickable) return { state: 'tbd', result: null };
  return { state: 'open', result: null };
}

// ---------- the spread (all_games convention: line = the HOME team's number) ----------

/** "Texas -8.5": the favourite and the number, exactly like the main site's pool line. */
export function lineText(g) {
  if (!g || !g.away || !g.home) return null;
  return poolLineText({ Home: g.home, Away: g.away, line: g.line });
}

/** One side's number, the picks page way: "-8.5" / "+8.5". */
export function sideSpread(g, side) {
  if (g?.line == null || !Number.isFinite(Number(g.line))) return null;
  const n = side === 'home' ? Number(g.line) : -Number(g.line);
  return n > 0 ? `+${n}` : String(n);
}

/** A pick with its number: "Boise State +20.5". */
export function pickWithLine(g, pick) {
  if (!pick) return '';
  const side = pick === g?.home ? 'home' : pick === g?.away ? 'away' : null;
  const n = side ? sideSpread(g, side) : null;
  return n ? `${pick} ${n}` : pick;
}

/** "Fri 12/18 noon CT" for a line lock (always noon, the day before kickoff). */
export function fmtLockAt(ts) {
  const p = ctParts(ts);
  if (!p) return null;
  const clock = p.h === 12 && p.mi === 0 ? 'noon' : fmtKick(ts).split(' · ')[1].replace(' CT', '');
  return `${DAYS[p.dow]} ${p.mo}/${p.d} ${clock} CT`;
}

/**
 * The line's status for a card.
 *   { state: 'locked' | 'open' | 'none', label }
 */
export function lineStatus(g) {
  if (g?.line_locked) return { state: 'locked', label: 'Line locked' };
  if (g?.line == null) return { state: 'none', label: 'No line yet' };
  const at = fmtLockAt(g.line_lock_at);
  return { state: 'open', label: at ? `Not final · locks ${at}` : 'Not final yet' };
}

/** My progress: how many open games still need a pick. */
export function progress(games, picks = {}) {
  const live = games.filter(g => !g.void);
  const open = live.filter(g => g.pickable);
  const needed = open.filter(g => !picks[g.game_id]);
  const picked = live.filter(g => picks[g.game_id]).length;
  return { total: live.length, picked, openCount: open.length, needed: needed.length, nextNeeded: needed[0] || null };
}

export const money = n => (n == null ? '-' : Number(n).toLocaleString('en-US'));

/** Tiebreak explainer for the standings footer. */
export function tiebreakNote(board) {
  if (board?.final?.seed) {
    return `Final. Casino balances were frozen when the last bowl ended. Coin flip seed: "${board.final.seed}". `
      + 'Each entrant\'s flip is sha256(seed + ":" + team id); the lowest hash wins a tie.';
  }
  return 'Tiebreak 1: Picky\'s Casino balance (live now, frozen when the last bowl ends). '
    + 'Tiebreak 2: a coin flip seeded by the last bowl\'s final score, done once at the end.';
}

/** Rows that share a rank with someone (shown with a "T" before the rank). */
export function tiedRanks(entries) {
  const n = {};
  for (const e of entries) n[e.rank] = (n[e.rank] || 0) + 1;
  return new Set(Object.keys(n).filter(r => n[r] > 1).map(Number));
}

/** Whether to show the "you're out, play Bowl Mania" nudge. */
export function showNudge(status) {
  return !!status && status.standing === 'eliminated' && !status.entered && status.open !== false;
}

/** Turn a Postgres error from the RPCs into the line to show. */
export function errorText(err) {
  const m = String(err?.message || err || '');
  const k = m.match(/bowlmania: (.*)$/);
  if (k) return k[1].charAt(0).toUpperCase() + k[1].slice(1) + '.';
  if (/JWT|not authenticated|permission denied/i.test(m)) return 'Sign in first.';
  return 'Something went wrong. Try again.';
}

/** Per-browser memory of which finals already played their gag. */
export function unseenFinals(games, seen) {
  return games.filter(g => g.final && !seen.has(String(g.game_id)));
}
