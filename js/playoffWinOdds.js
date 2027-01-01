// js/playoffWinOdds.js - each playoff team's live chance to win the league playoff.
//
// Shown on the leaderboard's Playoff board (index.html, paintTitleOdds). Pure
// code, no model, no network: the page hands it the rows it already has and it
// hands back one number per seed.
//
// WHAT COUNTS
//   * Only picks the site has already revealed. A playoff or tiebreaker pick
//     shows at its own game's kickoff (picks_revealed_for_game, migration
//     20261205020000), so a pick on a game that has not kicked off is dropped
//     here even when the browser can read it (your own picks, or the
//     commissioner's view). RLS already hides everyone else's; this filter is
//     what keeps a viewer's own hidden pick from moving the number, so every
//     viewer sees the same %.
//   * Graded playoff games are settled points (a correct pick or a popped
//     football), the same rule as computePlayoffWins on the board.
//   * A game being played: the live cover chance from js/coverOdds.js (score,
//     clock, the line as the prior, the in-play market when ESPN has one), the
//     same number that shades the leaderboard cells.
//   * A game not started yet: the betting line. P(home covers the league line)
//     = Phi((league line - market line) / 15.2), the same weighting as the
//     "playoff lines" chart (tools/playoff-lines/engine.py), with the spread the
//     live model uses so the number does not jump at kickoff.
//   * A game whose picks are still hidden, and the CFP games not on the board
//     yet (the league picks every CFP game, 11 in a 12-team bracket): nobody's
//     side is known, so each one is a coin flip for each player, with picks
//     overlapping at this league's own rate of siding with the majority (as in
//     js/playoffOdds.js). That uses nothing about the hidden picks, not even
//     who has made one.
//
// TIES for first go to the league's playoff tiebreakers (server/league_rules.md,
// cfb-genius.html), in order:
//   1) the Army v Navy pick, only if it was not already used to set the field
//      (playoff_autopilot.army_navy_used)
//   2) regular season points
//   3) other bowl games (the playoff tiebreaker games, week 16 on)
// Still level after that is the commissioner's coin flip, so the share is split.
//
// Deterministic: seeded from the inputs (not the live cover chances), so a
// refresh does not wobble the %.

import { isLive, makeCoverOdds } from './coverOdds.js';
import { kickoffMs, waitingForRealKick } from './kickoff.js';
import { sameTeam, escapeHtml } from './utils.js';
import { measureAgreement } from './playoffOdds.js';

export const CFP_GAMES = 11;          // 12-team CFP: 4 + 4 + 2 + 1 (server/cfp_rules.json)
export const LAST_REGULAR_WEEK = 15;
const SIGMA_FULL = 15.2;              // js/coverOdds.js: 1 s.d. of final margin around the line

const { coverOdds } = makeCoverOdds();

// Normal CDF, Abramowitz & Stegun 26.2.17 (the one js/coverOdds.js uses).
function normalCdf(z){
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 +
            t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(parts) {
  let h = 2166136261;
  for (const ch of JSON.stringify(parts)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Has the site revealed this game's picks? Playoff and tiebreaker picks show at their own kickoff; no kickoff on file = hidden. */
export function picksRevealed(game, now = Date.now()) {
  const ts = kickoffMs(game);
  return ts != null && now >= ts && !waitingForRealKick(game, now);
}

/** P(home covers the league line): settled, live, or from the betting line. */
export function pHomeCover(row) {
  if (!row) return 0.5;
  if (row.winner != null) return sameTeam(row.winner, row.Home) ? 1 : 0;
  if (isLive(row)) {
    const o = coverOdds(row, row.Home);
    if (o) return o.p;
  }
  const ln = row.line == null ? NaN : Number(row.line);
  const mk = row.line_live == null ? NaN : Number(row.line_live);
  if (row.line_live_kind === 'market' && Number.isFinite(ln) && Number.isFinite(mk)) {
    return normalCdf((ln - mk) / SIGMA_FULL);
  }
  return 0.5;
}

const isArmyNavy = g => {
  const s = new Set([String(g.Away || '').toLowerCase(), String(g.Home || '').toLowerCase()]);
  return s.has('army') && s.has('navy');
};
const isTb = g => g.tiebreaker === true;
const isWin = (p, winner) => winner != null && (!!p.jackpot || sameTeam(p.pick, winner));
const sideOf = (p, g) => p.jackpot ? 'any'
  : sameTeam(p.pick, g.Home) ? 'home' : sameTeam(p.pick, g.Away) ? 'away' : null;

/**
 * Everything the simulation needs, from the board's rows. Picks on games that
 * have not been revealed are dropped here, before anything reads them.
 * @param {object} o
 * @param {Array} o.games      picked all_games rows for the season (regular + playoff)
 * @param {Array} o.tbGames    tiebreaker all_games rows for the season
 * @param {Array} o.picks      pick rows {team_id, game_id, pick, jackpot}
 * @param {Array<{team_id, team_name, seed}>} o.seeds
 * @param {boolean|null} [o.armyNavyUsed]  true = Army-Navy set the field, so it is not a playoff tiebreaker
 * @param {number} [o.now]
 */
export function buildTitleInput(o) {
  const now = o.now ?? Date.now();
  const ids = (o.seeds || []).map(s => Number(s.team_id));
  const inField = new Set(ids);
  const allGames = [...(o.games || []), ...(o.tbGames || [])];
  const gameById = new Map(allGames.map(g => [Number(g.GameId), g]));

  // One pick per team and game, revealed games and seeds only.
  const byGame = new Map();
  for (const p of o.picks || []) {
    const g = gameById.get(Number(p.game_id));
    const tid = Number(p.team_id);
    if (!g || !inField.has(tid) || !picksRevealed(g, now)) continue;
    if (!p.pick && !p.jackpot) continue;
    if (!byGame.has(g.GameId)) byGame.set(g.GameId, new Map());
    byGame.get(g.GameId).set(tid, p);
  }
  const picksOn = g => byGame.get(g.GameId) || new Map();

  const points = new Map(ids.map(id => [id, 0]));
  const regular = new Map(ids.map(id => [id, 0]));
  const bowls = new Map(ids.map(id => [id, 0]));
  const games = [], bowlGames = [];
  let hidden = 0, hiddenBowls = 0, live = 0, poOnBoard = 0;
  let armyNavy = null;

  for (const g of o.games || []) {
    if (isTb(g) || g.week == null) continue;
    const wk = Number(g.week);
    if (wk <= LAST_REGULAR_WEEK) {
      if (g.winner == null) continue;
      for (const [tid, p] of picksOn(g)) if (isWin(p, g.winner)) regular.set(tid, regular.get(tid) + 1);
      continue;
    }
    poOnBoard++;
    if (!picksRevealed(g, now)) { hidden++; continue; }
    if (g.winner != null) {
      for (const [tid, p] of picksOn(g)) if (isWin(p, g.winner)) points.set(tid, points.get(tid) + 1);
      continue;
    }
    if (isLive(g)) live++;
    const sides = new Map();
    for (const [tid, p] of picksOn(g)) { const s = sideOf(p, g); if (s) sides.set(tid, s); }
    games.push({ gameId: g.GameId, pHome: pHomeCover(g), picks: sides });
  }

  for (const g of o.tbGames || []) {
    if (isArmyNavy(g)) {
      // Played before the CFP starts, so it is graded by the time it matters.
      if (o.armyNavyUsed === true || g.winner == null || !picksRevealed(g, now)) continue;
      armyNavy = new Map(ids.map(id => [id, false]));
      for (const [tid, p] of picksOn(g)) armyNavy.set(tid, isWin(p, g.winner));
      continue;
    }
    if (g.week == null || Number(g.week) <= LAST_REGULAR_WEEK) continue;
    if (!picksRevealed(g, now)) { hiddenBowls++; continue; }
    if (g.winner != null) {
      for (const [tid, p] of picksOn(g)) if (isWin(p, g.winner)) bowls.set(tid, bowls.get(tid) + 1);
      continue;
    }
    const sides = new Map();
    for (const [tid, p] of picksOn(g)) { const s = sideOf(p, g); if (s) sides.set(tid, s); }
    bowlGames.push({ gameId: g.GameId, pHome: pHomeCover(g), picks: sides });
  }

  // How often a pick sides with the majority, from the regular season's graded games.
  const agreement = measureAgreement((o.games || [])
    .filter(g => !isTb(g) && g.winner != null && Number(g.week) <= LAST_REGULAR_WEEK)
    .map(g => [...picksOn(g).values()].map(p => sideOf(p, g)).filter(s => s && s !== 'any')));

  return {
    ids, points, games, hidden, future: Math.max(0, CFP_GAMES - poOnBoard), live, agreement,
    tiebreak: { armyNavy, regular, bowls, bowlGames, hiddenBowls },
  };
}

/**
 * Chance each team finishes first, ties broken by the playoff tiebreakers.
 * @returns {Map<id, number>}
 */
export function simulateTitleOdds(input, sims = 20000) {
  const { ids, games, hidden, future, tiebreak: tb } = input;
  const n = ids.length;
  const out = new Map(ids.map(id => [id, 0]));
  if (!n) return out;
  const agree = Math.min(1, Math.max(0.5, Number(input.agreement) || 0.5));
  const base = ids.map(id => input.points.get(id) || 0);
  const code = s => s === 'home' ? 1 : s === 'away' ? -1 : s === 'any' ? 2 : 0;
  const known = games.map(g => ids.map(id => code(g.picks.get(id))));
  const pHome = games.map(g => Math.min(1, Math.max(0, Number(g.pHome))));
  const bowlKnown = tb.bowlGames.map(g => ids.map(id => code(g.picks.get(id))));
  const bowlP = tb.bowlGames.map(g => Math.min(1, Math.max(0, Number(g.pHome))));
  const an = tb.armyNavy ? ids.map(id => (tb.armyNavy.get(id) ? 1 : 0)) : null;
  const reg = ids.map(id => tb.regular.get(id) || 0);
  const bowlBase = ids.map(id => tb.bowls.get(id) || 0);
  const coinGames = hidden + future;

  // The seed leaves the cover chances out on purpose: every pass over a live
  // game reuses the same draws, so the % moves only as far as the score does,
  // and a score change in a game everyone picked the same way moves nothing.
  const rand = mulberry32(hashSeed([base, known, coinGames, agree, an, reg, bowlBase, bowlKnown, tb.hiddenBowls, sims]));
  const win = new Float64Array(n), pts = new Float64Array(n), bw = new Float64Array(n);

  // Sides nobody can see yet: one "popular side" per game that covers half the
  // time, each player on it with probability `agree`.
  const coins = (arr, count) => {
    for (let k = 0; k < count; k++) {
      const popular = rand() < 0.5;
      for (let i = 0; i < n; i++) if ((rand() < agree) === popular) arr[i]++;
    }
  };
  const played = (arr, sides, p) => {
    for (let k = 0; k < sides.length; k++) {
      const home = rand() < p[k] ? 1 : -1;
      for (let i = 0; i < n; i++) if (sides[k][i] === home || sides[k][i] === 2) arr[i]++;
    }
  };

  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < n; i++) pts[i] = base[i];
    played(pts, known, pHome);
    coins(pts, coinGames);

    let top = -Infinity;
    for (let i = 0; i < n; i++) if (pts[i] > top) top = pts[i];
    let tied = [];
    for (let i = 0; i < n; i++) if (pts[i] === top) tied.push(i);
    if (tied.length > 1 && an) tied = keepBest(tied, i => an[i]);
    if (tied.length > 1) tied = keepBest(tied, i => reg[i]);
    if (tied.length > 1) {
      for (let i = 0; i < n; i++) bw[i] = bowlBase[i];
      played(bw, bowlKnown, bowlP);
      coins(bw, tb.hiddenBowls);
      tied = keepBest(tied, i => bw[i]);
    }
    for (const i of tied) win[i] += 1 / tied.length;
  }
  ids.forEach((id, i) => out.set(id, win[i] / sims));
  return out;
}

function keepBest(list, score) {
  let best = -Infinity;
  for (const i of list) best = Math.max(best, score(i));
  return list.filter(i => score(i) === best);
}

/** Facts, not simulation: who can no longer finish first on points, and who has it locked. */
export function titleBounds(input) {
  const { ids, games, hidden, future } = input;
  const floor = new Map(), ceil = new Map();
  for (const id of ids) {
    let f = input.points.get(id) || 0, c = f + hidden + future;
    for (const g of games) { const sd = g.picks.get(id); if (sd === 'any') { f++; c++; } else if (sd) c++; }
    floor.set(id, f); ceil.set(id, c);
  }
  return new Map(ids.map(id => {
    const others = ids.filter(o => o !== id);
    return [id, {
      out: others.some(o => floor.get(o) > ceil.get(id)),
      locked: others.every(o => ceil.get(o) < floor.get(id)),
    }];
  }));
}

/** Rows for the card, best chance first. */
export function titleOddsRows(o, sims = 20000) {
  const input = buildTitleInput(o);
  const odds = simulateTitleOdds(input, sims);
  const bounds = titleBounds(input);
  const left = input.games.length + input.hidden + input.future;
  const name = new Map((o.seeds || []).map(s => [Number(s.team_id), s.team_name]));
  const seed = new Map((o.seeds || []).map(s => [Number(s.team_id), s.seed]));
  const rows = input.ids.map(id => ({
    id, name: name.get(id) || `Team ${id}`, seed: seed.get(id) ?? null,
    points: input.points.get(id) || 0, p: odds.get(id), ...bounds.get(id),
  })).sort((a, b) => b.p - a.p || b.points - a.points || (a.seed ?? 99) - (b.seed ?? 99));
  return { rows, left, live: input.live, future: input.future, hidden: input.hidden, armyNavy: !!input.tiebreak.armyNavy };
}

export function fmtTitle(r, left) {
  if (r.out || (!left && r.p === 0)) return 'Out';
  if (!left && r.p === 1) return 'Champ';
  if (r.locked) return 'Clinched';
  if (r.p >= 0.995) return '>99%';
  if (r.p < 0.005) return '<1%';
  return Math.round(r.p * 100) + '%';
}

/** Paint the card. `el` is #title-odds on the leaderboard. */
export function renderTitleOdds(el, res) {
  if (!el) return;
  if (!res || !res.rows.length) { el.hidden = true; el.innerHTML = ''; return; }
  const { rows, left, live, future, armyNavy } = res;
  const note = !left
    ? 'Playoff complete.'
    : `Counts only picks already revealed. Games being played use the live score, with the betting line as the starting point${live ? ` (${live} on now)` : ''}.`
      + ` Games whose picks are still hidden${future ? `, and the ${future} CFP game${future === 1 ? '' : 's'} not on the board yet,` : ''} count as coin flips.`
      + ` Ties go to ${armyNavy ? 'the Army v Navy pick, then ' : ''}regular season points, then other bowls.`;
  el.innerHTML = `
    <div class="scoreboard-header wo-head">
      <span class="wo-title">Chance to Win</span>
      ${live ? '<span class="badge badge-live">Live</span>' : ''}
    </div>
    <div class="wo-rows">
      ${rows.map(r => `
        <div class="wo-row">
          <span class="wo-name">${r.seed != null ? `<span class="wo-seed">${r.seed}</span>` : ''}${escapeHtml(r.name)}</span>
          <span class="wo-bar" aria-hidden="true"><span style="width:${(r.p * 100).toFixed(1)}%"></span></span>
          <span class="wo-pct">${fmtTitle(r, left)}</span>
        </div>`).join('')}
    </div>
    <p class="wo-note">${escapeHtml(note)}</p>`;
  el.hidden = false;
}
