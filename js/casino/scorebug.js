// js/casino/scorebug.js: one football score, drawn the same way everywhere in the casino.
// Display only: it takes a game and returns HTML. Used by Bowl Night (bowls.js).
//
//   g = { game_id, away, home, away_abbr, home_abbr, away_pts, home_pts,
//         status: 'scheduled' | 'in_progress' | 'final', status_name (ESPN's), period, clock,
//         possession: 'away' | 'home', red_zone, down, last_play,
//         kickoff: '2026-12-24T13:30' (Central), age: seconds since the feed last looked }
//
// Two team rows, name left, score right; the leader is bright, the ball is a brass dot. A score
// that went up since the last time this game was drawn gets a flash and a "+7". A live score
// nobody has checked for STALE_S says how old it is and drops the parts that go bad first (the
// ball, the down, the last play).
export const STALE_S = 90;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.csb{display:block;min-width:0;font-family:'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6);text-align:left}
.csb-top{display:flex;justify-content:space-between;gap:.5rem;font:500 .72rem/1.2 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.csb-top span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.csb-top b{flex:none;font-weight:600;font-variant-numeric:tabular-nums}
.csb.is-live .csb-top b{color:var(--cz-brass-hi,#dfbd6e)}
.csb-t{display:flex;align-items:center;gap:.4rem;margin:.2rem -.3rem 0;padding:0 .3rem;border-radius:4px;color:var(--cz-muted,#a29d8e)}
.csb-t.is-up,.csb.is-live .csb-t.is-even,.csb.is-next .csb-t{color:var(--cz-ivory,#efe8d6)}
.csb-n{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 1rem/1.35 'Oswald',sans-serif;letter-spacing:.02em}
.csb-ball{flex:none;width:.5rem;height:.5rem;border-radius:50%;background:var(--cz-brass-hi,#dfbd6e)}
.csb-plus{flex:none;margin-left:auto;font:600 .8rem/1 'Oswald',sans-serif;color:var(--cz-win,#7cc48a)}
.csb-p{flex:none;margin-left:auto;min-width:1.4em;text-align:right;font:600 1.45rem/1.15 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.csb-plus+.csb-p{margin-left:0}
.csb-t.is-new{color:var(--cz-ivory,#efe8d6);animation:csbNew 1.2s ease-out}
.csb-down{margin-top:.3rem;min-height:1.2em;font:500 .84rem/1.2 'Oswald',sans-serif;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.csb.is-next .csb-down{color:var(--cz-brass-hi,#dfbd6e)}
.csb-down i{font-style:normal;color:var(--cz-loss,#e07b6e)}
.csb-play{text-wrap:pretty;margin:.15rem 0 0;font-size:.75rem;line-height:1.3;height:2.6em;overflow:hidden;color:var(--cz-muted,#a29d8e);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.csb-slim{display:grid;grid-template-columns:1fr auto;column-gap:.75rem;row-gap:.1rem;padding:.45rem 0;font:500 .92rem/1.3 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-ivory,#efe8d6);text-align:left}
.csb-slim small{grid-column:1/-1;font:500 .7rem/1.2 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.csb-slim span{min-width:0;overflow-wrap:anywhere}
.csb-slim span i{font-style:normal;color:var(--cz-muted,#a29d8e)}
.csb-slim b{font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--cz-brass-hi,#dfbd6e)}
.csb-slim.is-final b{color:var(--cz-muted,#a29d8e)}
@keyframes csbNew{0%{background:rgba(124,196,138,.5)}100%{background:transparent}}
@media (prefers-reduced-motion:reduce){.csb-t.is-new{animation:none}}
`;
export function addScoreCss() {
  if (document.getElementById('csb-css')) return;
  const s = document.createElement('style');
  s.id = 'csb-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const ot = p => (p > 5 ? `${p - 4}OT` : 'OT');
const isLive = g => g.status === 'in_progress';
const atRest = g => /HALFTIME|DELAY|SUSPEND/.test(g.status_name || '');

/** Nobody has looked at this live score for a while. A break is allowed to be quiet. */
export const isStale = g => isLive(g) && g.age != null && g.age > (atRest(g) ? 30 * 60 : STALE_S);

/** "Tomorrow 1:30 PM CT". today: the date in Chicago, YYYY-MM-DD. */
export function kickoffText(ko, today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(ko || '');
  if (!m) return 'Coming up';
  const h = +m[4], t = `${h % 12 || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'} CT`;
  if (ko.slice(0, 10) === today) return t;
  const days = Math.round((Date.UTC(+m[1], m[2] - 1, +m[3]) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return days === 1 ? `Tomorrow ${t}` : `${new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${t}`;
}

/** Where the game is: "Q2 1:54", "Halftime", "Final/OT", "7:30 PM CT". */
export function gameState(g, today) {
  if (g.status === 'final') return g.period > 4 ? `Final/${ot(g.period)}` : 'Final';
  if (!isLive(g)) return kickoffText(g.kickoff, today);
  const s = g.status_name || '', p = Number(g.period) || 0;
  if (/HALFTIME/.test(s)) return 'Halftime';
  if (/DELAY|SUSPEND/.test(s)) return 'Delayed';
  if (p > 4) return ot(p);
  if (!p) return 'Kickoff';
  if (/END_PERIOD/.test(s) || g.clock === '0:00') return p === 4 ? 'End of Q4' : `End of Q${p}`;
  return `Q${p}${g.clock ? ` ${g.clock}` : ''}`;
}

/** The feed's play-by-play in fewer words: no formation, jersey numbers or tacklers. */
export function cleanPlay(t) {
  return String(t || '')
    .replace(/\([^)]*\)/g, ' ').replace(/\([^)]*$/, ' ')
    .replace(/\b(No Huddle|Shotgun|Pistol)\b[-, ]*/gi, '').replace(/#\d+\s*/g, '')
    .replace(/,?\s*clock \d+:\d\d/gi, '').replace(/\s*\bNO PLAY\b\.?/g, '')
    .replace(/\s*caught at \w+,?/g, '').replace(/,?\s*out of bounds at \w+/g, '')
    .replace(/,?\s*QB hurried by (?:(?!\bPENALTY\b|, (?![JS]r\b)|\.\s|\.$).)*/g, ' ').replace(/\bPENALTY ([A-Z]{2,5})\b/g, 'Penalty on $1:')
    .replace(/\b1ST DOWN\b/g, 'first down').replace(/\bTOUCHDOWN\b/g, 'touchdown')
    .replace(/\b(the )?[A-Z]{2,5}00\b/g, 'the goal line').replace(/\b([A-Z]{2,5})0?(\d{1,2})\b/g, '$1 $2')
    .replace(/\b([A-Z])\.(?=[A-Z][a-z'])/g, '$1. ')
    .replace(/\s+([,.;])/g, '$1').replace(/\s{2,}/g, ' ').replace(/[\s,;]+$/, '').trim();
}

const ago = s => (s < 3600 ? `${Math.max(2, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} hr`);

// What each game's score was the last time it was drawn, and which side just went up.
const last = new Map();
function scored(g, now) {
  const a = Number(g.away_pts) || 0, h = Number(g.home_pts) || 0, was = last.get(g.game_id);
  const v = { a, h, side: was?.side, plus: was?.plus, until: was?.until || 0 };
  if (was && isLive(g)) {
    if (a > was.a) Object.assign(v, { side: 'away', plus: a - was.a, until: now + 9000 });
    if (h > was.h) Object.assign(v, { side: 'home', plus: h - was.h, until: now + 9000 });
  }
  last.set(g.game_id, v);
  return v.until > now ? { ...v, now: v.until > now + 8000 } : null;   // the flash once, the "+7" a little longer
}

/** The score. title: the line on top (the bowl); play: false leaves the down and the last play out. */
export function scoreRow(g, { title = '', play = true, now = Date.now() } = {}) {
  const live = isLive(g), next = !live && g.status !== 'final', stale = isStale(g), up = scored(g, now);
  const a = Number(g.away_pts) || 0, h = Number(g.home_pts) || 0;
  const team = (side, mine, theirs) => `<div class="csb-t ${mine > theirs ? 'is-up' : mine === theirs ? 'is-even' : ''} ${up?.side === side && up.now ? 'is-new' : ''}">
    <span class="csb-n">${esc(g[side] || 'TBD')}</span>${live && !stale && !atRest(g) && g.possession === side ? '<i class="csb-ball" title="Has the ball"></i>' : ''}${
    up?.side === side ? `<em class="csb-plus" style="font-style:normal">+${up.plus}</em>` : ''}${next ? '' : `<b class="csb-p">${mine}</b>`}</div>`;
  const down = stale ? `Updated ${ago(g.age)} ago` : atRest(g) || !g.down ? '&nbsp;' : `${g.red_zone ? '<i>Red zone</i> ' : ''}${esc(g.down)}`;
  return `<div class="csb ${live ? 'is-live' : next ? 'is-next' : 'is-final'} ${stale ? 'is-stale' : ''}">
    <div class="csb-top"><span>${esc(title)}</span>${next ? '' : `<b>${esc(gameState(g))}</b>`}</div>${team('away', a, h)}${team('home', h, a)}${next ? `<div class="csb-down">${esc(gameState(g))}</div>` : ''}${
    live && play ? `<div class="csb-down">${down}</div><p class="csb-play">${stale ? '' : esc(cleanPlay(g.last_play))}</p>` : ''}</div>`;
}

/** A game that isn't on right now, in one short row: who's playing (or the final score) and when. */
export function scoreSlim(g, { title = '' } = {}) {
  const fin = g.status === 'final', a = Number(g.away_pts) || 0, h = Number(g.home_pts) || 0;
  const side = (n, mine, theirs) => (mine < theirs ? `<i>${esc(n)} ${mine}</i>` : `${esc(n)} ${mine}`);
  return `<div class="csb-slim ${fin ? 'is-final' : 'is-next'}"><small>${esc(title)}</small><span>${
    fin ? `${side(g.away, a, h)}, ${side(g.home, h, a)}` : `${esc(g.away || 'TBD')} at ${esc(g.home || 'TBD')}`}</span><b>${esc(gameState(g))}</b></div>`;
}

/** One line for a tight spot, and what a screen reader hears. */
export const scoreLine = g => `${g.away} ${g.away_pts ?? ''}, ${g.home} ${g.home_pts ?? ''}`.replace(/ ,/, ',').trim();
