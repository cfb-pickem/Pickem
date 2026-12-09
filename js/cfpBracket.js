// js/cfpBracket.js — the real College Football Playoff bracket on the Playoff board.
//
// The league's playoff IS the CFP: the four playoff members pick all eleven CFP
// games against the spread. This draws those eleven games as a bracket, with
// the pool line, who covered, and (once each game has kicked off) which side
// each playoff member took.
//
// Where the pieces come from:
//   * Bracket drawing: brackets-viewer.js (github.com/Drarig29/brackets-viewer.js,
//     MIT), vendored at js/vendor/brackets-viewer.min.js and loaded only when
//     this section is shown.
//   * Teams, seeds, scores, kickoff, game state: ESPN's public scoreboard feed,
//     the same feed the score functions already read, through the read-only
//     cfp-bracket edge function. ESPN's CFP games carry each team's seed as
//     `curatedRank`.
//   * Pool line, cover result, picks: passed in from the leaderboard, which
//     already loaded them through Supabase. Picks are hidden by the database
//     until each playoff game kicks off; this file also refuses to show a pick
//     before kickoff, same rule as the board's own per-game reveal.
//
// Nothing here writes anything. If the feed is unreachable or the bracket does not
// look like a 12-team CFP, the section stays hidden.

import { escapeHtml, sameTeam } from './utils.js';

// --- Bracket shape -----------------------------------------------------------
//
// A 12-team CFP is a 16-slot bracket where seeds 1-4 have byes. Laid out top to
// bottom, the first-round slots are:
//   [1 bye] [8 v 9] [5 v 12] [4 bye] [3 bye] [6 v 11] [7 v 10] [2 bye]
// so quarterfinal k is fed by first-round slots 2k and 2k+1, which gives the
// CFP's own pairings: 1 v 8/9, 4 v 5/12, 3 v 6/11, 2 v 7/10, and semifinals
// 1/8/9/4/5/12 against 3/6/11/2/7/10.
const R1_SLOTS = [[1, null], [8, 9], [5, 12], [4, null], [3, null], [6, 11], [7, 10], [2, null]];
// Which quarter of the bracket each seed lives in (0..3, top to bottom).
const QUARTER = {};
R1_SLOTS.forEach((pair, i) => pair.forEach(s => { if (s != null) QUARTER[s] = i >> 1; }));

export function roundOf(headline) {
  const h = String(headline || '');
  if (/First Round/i.test(h)) return 1;
  if (/Quarterfinal/i.test(h)) return 2;
  if (/Semifinal/i.test(h)) return 3;
  if (/National Championship/i.test(h)) return 4;
  return null;
}

// "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl" -> "Fiesta Bowl"
export function bowlName(headline) {
  const h = String(headline || '');
  if (/National Championship/i.test(h)) return 'National Championship';
  if (/First Round/i.test(h)) return 'First Round';
  const m = h.match(/([A-Z][\w'.&-]*) Bowl/g);
  return m ? m[m.length - 1] : (/Semifinal/i.test(h) ? 'Semifinal' : 'Quarterfinal');
}

function teamOf(c) {
  const id = Number(c?.team?.id);
  if (!Number.isFinite(id) || id < 0) return null; // ESPN's "TBD"
  const rank = Number(c?.curatedRank?.current);
  return {
    espnId: id,
    name: c.team.shortDisplayName || c.team.location || c.team.displayName || '',
    abbr: c.team.abbreviation || '',
    logo: c.team.logo || '',
    seed: Number.isInteger(rank) && rank >= 1 && rank <= 12 ? rank : null,
    score: c.score != null && c.score !== '' ? Number(c.score) : null,
    winner: c.winner === true,
  };
}

// ESPN scoreboard JSON -> the CFP games only, flattened.
export function parseCfpEvents(json) {
  const out = [];
  for (const e of json?.events || []) {
    const c = e?.competitions?.[0];
    const headline = c?.notes?.[0]?.headline || '';
    if (!/College Football Playoff/i.test(headline)) continue;
    const round = roundOf(headline);
    if (!round) continue;
    const comp = c.competitors || [];
    const st = c.status?.type || {};
    out.push({
      id: Number(e.id),
      date: e.date,
      round,
      bowl: bowlName(headline),
      state: st.state || 'pre',            // pre | in | post
      detail: st.shortDetail || st.detail || '',
      home: teamOf(comp.find(x => x.homeAway === 'home')),
      away: teamOf(comp.find(x => x.homeAway === 'away')),
      espnLine: c.odds?.[0]?.details || null,
    });
  }
  return out;
}

// Place every CFP game in its bracket slot. Returns null if the games do not
// look like a 12-team CFP (seeds missing or the first round not 5-12 v 8-9...),
// so the caller can hide the section instead of drawing something wrong.
//
// slots[round] is an array of { top, bottom, game } where top/bottom are teams
// (or null while TBD) and game is the parsed ESPN event (or null when the slot
// can't be pinned to an event yet: a semifinal before either team is known).
export function buildCfpBracket(events) {
  const games = events || [];
  const r1 = games.filter(g => g.round === 1);
  const r2 = games.filter(g => g.round === 2);
  if (r1.length !== 4 || r2.length !== 4) return null;

  const seedOf = new Map(); // espnId -> seed
  for (const g of games) for (const t of [g.home, g.away]) if (t && t.seed) seedOf.set(t.espnId, t.seed);
  // The first round must be 5..12 with each pair summing to 17, and the
  // quarterfinal hosts 1..4. Anything else and the seeds can't be trusted.
  for (const g of r1) {
    const a = g.home?.seed, b = g.away?.seed;
    if (!a || !b || a + b !== 17 || Math.min(a, b) < 5 || Math.max(a, b) > 12) return null;
  }
  const hostSeeds = r2.map(g => g.home?.seed || g.away?.seed).filter(Boolean);
  if (new Set(hostSeeds).size !== 4 || hostSeeds.some(s => s > 4)) return null;

  const quarterOfTeam = t => (t && seedOf.has(t.espnId) ? QUARTER[seedOf.get(t.espnId)] : null);
  const quarterOfGame = g => {
    for (const t of [g.home, g.away]) { const q = quarterOfTeam(t); if (q != null) return q; }
    return null;
  };
  const byTop = (a, b) => (seedOf.get(a.espnId) ?? 99) - (seedOf.get(b.espnId) ?? 99);

  const slots = { 1: [], 2: [], 3: [], 4: [] };

  // Round 1: eight slots, four of them byes.
  const r1ByQuarter = new Map(r1.map(g => [quarterOfGame(g), g]));
  const allTeams = new Map();
  for (const g of games) for (const t of [g.home, g.away]) if (t) allTeams.set(t.espnId, t);
  const teamBySeed = new Map([...allTeams.values()].filter(t => seedOf.has(t.espnId)).map(t => [seedOf.get(t.espnId), t]));
  R1_SLOTS.forEach((pair, i) => {
    if (pair[1] == null) {
      slots[1].push({ top: teamBySeed.get(pair[0]) || null, bottom: null, bye: true, game: null });
    } else {
      const g = r1ByQuarter.get(i >> 1) || null;
      const ts = g ? [g.home, g.away].filter(Boolean).sort(byTop) : [];
      slots[1].push({ top: ts[0] || null, bottom: ts[1] || null, game: g });
    }
  });

  // Round 2: quarterfinal q is fed by R1 slots 2q (top) and 2q+1 (bottom).
  const r2ByQuarter = new Map(r2.map(g => [quarterOfGame(g), g]));
  for (let q = 0; q < 4; q++) {
    const g = r2ByQuarter.get(q) || null;
    const topSeeds = R1_SLOTS[2 * q], botSeeds = R1_SLOTS[2 * q + 1];
    const side = t => {
      const s = seedOf.get(t.espnId);
      return topSeeds.includes(s) ? 'top' : botSeeds.includes(s) ? 'bottom' : null;
    };
    const slot = { top: null, bottom: null, game: g };
    for (const t of g ? [g.home, g.away] : []) if (t && side(t)) slot[side(t)] = t;
    slots[2].push(slot);
  }

  // Round 3: semifinal h takes quarters 2h (top) and 2h+1 (bottom). A semifinal
  // with no team known yet can only be pinned by elimination.
  const r3 = games.filter(g => g.round === 3);
  const halfOf = g => { const q = quarterOfGame(g); return q == null ? null : q >> 1; };
  const r3ByHalf = new Map();
  for (const g of r3) { const h = halfOf(g); if (h != null && !r3ByHalf.has(h)) r3ByHalf.set(h, g); }
  if (r3.length === 2 && r3ByHalf.size === 1) {
    const [h] = r3ByHalf.keys();
    r3ByHalf.set(1 - h, r3.find(g => g !== r3ByHalf.get(h)));
  }
  for (let h = 0; h < 2; h++) {
    const g = r3ByHalf.get(h) || null;
    const slot = { top: null, bottom: null, game: g };
    for (const t of g ? [g.home, g.away] : []) {
      const q = quarterOfTeam(t);
      if (q === 2 * h) slot.top = t; else if (q === 2 * h + 1) slot.bottom = t;
    }
    slots[3].push(slot);
  }

  // Round 4: the title game, top half v bottom half.
  const fin = games.find(g => g.round === 4) || null;
  const fslot = { top: null, bottom: null, game: fin };
  for (const t of fin ? [fin.home, fin.away] : []) {
    const q = quarterOfTeam(t);
    if (q != null && q < 2) fslot.top = t; else if (q != null) fslot.bottom = t;
  }
  slots[4].push(fslot);

  return { slots, seedOf };
}

// The pool's row for an ESPN game, if the commissioner put it in the pool.
// GameId is ESPN's event id.
function poolRow(poolGames, espnId) {
  return (poolGames || []).find(g => Number(g.GameId) === Number(espnId)) || null;
}

// "TEX -20.5" from our own line (home spread: negative = home favored).
export function poolLineText(row) {
  const line = row?.line == null ? null : Number(row.line);
  if (!Number.isFinite(line)) return null;
  if (line === 0) return 'Pick’em';
  return line < 0 ? `${row.Home} ${line}` : `${row.Away} -${line}`;
}

// --- brackets-viewer data ----------------------------------------------------

const STATUS = { locked: 0, waiting: 1, ready: 2, running: 3, completed: 4 };

export function viewerData(bracket) {
  const participants = [];
  const teamByPid = []; // participant id -> team (logo, seed for the decorations)
  const pid = new Map();
  const idFor = t => {
    if (!t) return null;
    if (!pid.has(t.espnId)) {
      pid.set(t.espnId, participants.length);
      teamByPid.push({ ...t, seed: bracket.seedOf.get(t.espnId) ?? null });
      participants.push({ id: participants.length, tournament_id: 0, name: t.name });
    }
    return pid.get(t.espnId);
  };
  // Seed order so the viewer's "#1" labels come out right.
  const seeded = [...bracket.seedOf.entries()].sort((a, b) => a[1] - b[1]);
  const seeding = [];
  const allTeams = new Map();
  for (const r of [1, 2, 3, 4]) for (const s of bracket.slots[r]) for (const t of [s.top, s.bottom]) if (t) allTeams.set(t.espnId, t);
  for (const [id] of seeded) if (allTeams.has(id)) idFor(allTeams.get(id));

  const matches = [];
  const meta = new Map(); // match id -> slot
  let mid = 0;
  for (const r of [1, 2, 3, 4]) {
    bracket.slots[r].forEach((s, i) => {
      const id = mid++;
      const g = s.game;
      const opp = t => {
        if (!t) return s.bye ? null : { id: null };
        const o = { id: idFor(t) };
        if (g && g.state !== 'pre' && t.score != null) o.score = t.score;
        if (g && g.state === 'post' && (g.home?.winner || g.away?.winner)) o.result = t.winner ? 'win' : 'loss';
        return o;
      };
      let status = STATUS.locked;
      if (s.bye) status = STATUS.locked;
      else if (g?.state === 'post') status = STATUS.completed;
      else if (g?.state === 'in') status = STATUS.running;
      else if (s.top && s.bottom) status = STATUS.ready;
      else if (s.top || s.bottom) status = STATUS.waiting;
      matches.push({
        id, stage_id: 0, group_id: 0, round_id: r - 1, number: i + 1, child_count: 0, status,
        opponent1: opp(s.top), opponent2: s.bye ? null : opp(s.bottom),
      });
      meta.set(id, s);
    });
  }
  return {
    data: {
      stages: [{ id: 0, tournament_id: 0, name: 'College Football Playoff', type: 'single_elimination', number: 1,
        settings: { size: 16, grandFinal: 'none', consolationFinal: false, seedOrdering: ['natural'] } }],
      matches, matchGames: [], participants,
    },
    meta,
    teamByPid,
  };
}

// --- Caption under each game: bowl, kickoff/state, line, cover, picks --------

function kickoffText(g) {
  if (!g) return '';
  if (g.state === 'in') return g.detail || 'Live';
  if (g.state === 'post') return 'Final';
  const d = new Date(g.date);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
}

// picksBySide: { teamName -> [member names] } for one game, only after kickoff.
export function picksBySide(row, game, pickMap, members, now = Date.now()) {
  if (!row || !game || !pickMap) return null;
  const ko = Date.parse(game.date);
  if (!Number.isFinite(ko) || now < ko) return null; // never before kickoff
  const out = {};
  for (const m of members || []) {
    const p = pickMap[m.team_id]?.[row.GameId];
    if (!p) continue;
    const side = sameTeam(p, row.Home) ? row.Home : sameTeam(p, row.Away) ? row.Away : null;
    if (!side) continue;
    (out[side] = out[side] || []).push(m.team_name);
  }
  return Object.keys(out).length ? out : null;
}

export function captionHtml(slot, { poolGames, pickMap, members, now } = {}) {
  const g = slot.game;
  if (!g) return '<div class="cfpb-cap"><span class="cfpb-bowl">TBD</span></div>';
  const row = poolRow(poolGames, g.id);
  const bits = [];
  bits.push(`<span class="cfpb-bowl">${escapeHtml(g.bowl)}</span><span class="cfpb-when${g.state === 'in' ? ' cfpb-live' : ''}">${escapeHtml(kickoffText(g))}</span>`);
  const pl = poolLineText(row);
  if (pl) bits.push(`<span class="cfpb-line">Pool line ${escapeHtml(pl)}</span>`);
  else if (g.espnLine && g.state === 'pre') bits.push(`<span class="cfpb-line cfpb-muted">Line ${escapeHtml(g.espnLine)}</span>`);
  if (row?.winner) bits.push(`<span class="cfpb-cover">Covered: ${escapeHtml(row.winner)}</span>`);
  const sides = picksBySide(row, g, pickMap, members, now);
  if (sides) {
    for (const [team, names] of Object.entries(sides)) {
      const won = row?.winner ? (sameTeam(row.winner, team) ? ' cfpb-hit' : ' cfpb-miss') : '';
      bits.push(`<span class="cfpb-pick${won}">${escapeHtml(team)}: ${names.map(escapeHtml).join(', ')}</span>`);
    }
  }
  return `<div class="cfpb-cap">${bits.join('')}</div>`;
}

// --- Loading -----------------------------------------------------------------

let viewerLoad = null;
function loadViewer(base) {
  if (window.bracketsViewer) return Promise.resolve(window.bracketsViewer);
  if (viewerLoad) return viewerLoad;
  viewerLoad = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = base + 'js/vendor/brackets-viewer.min.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = base + 'js/vendor/brackets-viewer.min.js';
    s.onload = () => window.bracketsViewer ? resolve(window.bracketsViewer) : reject(new Error('bracket viewer missing'));
    s.onerror = () => { viewerLoad = null; reject(new Error('bracket viewer failed to load')); };
    document.head.appendChild(s);
  });
  return viewerLoad;
}

const feedCache = new Map(); // season -> { at, events }
// The games come through the cfp-bracket edge function (ESPN turns browsers
// away, and the page's CSP only allows Supabase). `invoke` is
// supabase.functions.invoke, passed in so this file needs no client of its own.
export async function fetchCfpEvents(season, invoke, { maxAgeMs = 45_000 } = {}) {
  const hit = feedCache.get(season);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.events;
  const { data, error } = await invoke('cfp-bracket', { body: { season } });
  if (error) throw error;
  const events = parseCfpEvents(typeof data === 'string' ? JSON.parse(data) : data);
  feedCache.set(season, { at: Date.now(), events });
  return events;
}

// Everything the drawing depends on, so a periodic refresh can skip the redraw
// when nothing moved (a redraw drops hover state and the scroll position).
function signature(events, opts, now) {
  const ids = new Set(events.map(g => g.id));
  const pool = (opts.poolGames || []).filter(r => ids.has(Number(r.GameId)));
  const kicked = events.filter(g => Date.parse(g.date) <= now).length;
  const picks = (opts.members || []).map(m => pool.map(r => opts.pickMap?.[m.team_id]?.[r.GameId] ?? ''));
  return JSON.stringify([events, pool.map(r => [r.GameId, r.line, r.winner]), kicked, picks]);
}

// Draw (or redraw) the bracket into `mount`. Hides `mount` on any failure.
// opts: { season, invoke, poolGames, pickMap, members: [{team_id, team_name}], isCurrent: () => bool }
export async function renderCfpBracket(mount, opts = {}) {
  if (!mount) return false;
  const isCurrent = opts.isCurrent || (() => true);
  try {
    const events = await fetchCfpEvents(opts.season, opts.invoke);
    const bracket = buildCfpBracket(events);
    if (!bracket) { mount.hidden = true; return false; }
    const viewer = await loadViewer(opts.base ?? './');
    if (!isCurrent()) return false;
    const sig = signature(events, opts, Date.now());
    if (!mount.hidden && mount.dataset.sig === sig) return true;
    const { data, meta, teamByPid } = viewerData(bracket);
    const scrollLeft = mount.querySelector('.cfpb-scroll')?.scrollLeft || 0;

    mount.innerHTML = `
      <div class="cfpb-head scoreboard-header">
        <span>CFP Bracket</span>
        <span class="cfpb-sub">Pool lines, covers and playoff picks. Picks show at each kickoff.</span>
      </div>
      <div class="cfpb-scroll"><div class="brackets-viewer cfpb" id="cfp-bracket-viewer"></div></div>`;
    mount.hidden = false;
    mount.dataset.sig = sig;
    viewer.setParticipantImages(teamByPid
      .map((t, id) => ({ participantId: id, imageUrl: t.logo }))
      .filter(x => /^https:\/\//.test(x.imageUrl || '')));
    await viewer.render(data, {
      selector: '#cfp-bracket-viewer',
      clear: true,
      participantOriginPlacement: 'none',
      showSlotsOrigin: false,
      showRankingTable: false,
      highlightParticipantOnHover: true,
      customRoundName: info => ['First Round', 'Quarterfinals', 'Semifinals', 'National Championship'][info.roundNumber - 1] || '',
    });

    // Seeds in front of names, byes out of sight (the seed shows up in the
    // quarterfinal), and the caption under each real game.
    mount.querySelectorAll('.participant[data-participant-id] .name').forEach(el => {
      const seed = teamByPid[Number(el.closest('.participant').dataset.participantId)]?.seed;
      if (seed) el.insertAdjacentHTML('afterbegin', `<span class="cfpb-seed">${seed}</span>`);
    });
    mount.querySelectorAll('.match[data-match-id]').forEach(el => {
      const slot = meta.get(Number(el.dataset.matchId));
      if (!slot) return;
      if (slot.bye) { el.classList.add('cfpb-bye'); return; }
      // Inside the box, so the bracket lines still meet it in the middle.
      (el.querySelector('.opponents') || el).insertAdjacentHTML('beforeend', captionHtml(slot, opts));
    });
    if (scrollLeft) mount.querySelector('.cfpb-scroll').scrollLeft = scrollLeft;
    return true;
  } catch (err) {
    console.warn('CFP bracket:', err?.message || err);
    mount.hidden = true;
    delete mount.dataset.sig;
    return false;
  }
}
