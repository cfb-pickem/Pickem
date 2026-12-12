// js/league.js: which league this page is showing (multi-league, docs/multi-league.md).
//
// OFF until LEAGUES_ON is flipped, after supabase/migrations/*_leagues*.sql are live. While off this file does
// nothing at all: no extra request, no filter, every page is league 1 exactly as before.
//
// ON:
//  * the league comes from ?league=<slug> (also /l/<slug>/<page>, which 404.html forwards here), else the last
//    league picked on this device, else league 1 ("main"). Old links have no ?league= and stay on league 1.
//  * scopeClient() wraps supabase.from() so every read, update or delete of a league-scoped table carries
//    league_id = <this league>. RLS already keeps a private league private; this keeps a member of two leagues
//    (or a public league) from mixing them on one page. Inserts don't need it: triggers copy league_id from team_id.
//  * in leagues 2+ a member's team belongs to them through league_members (teams.user_id is league 1's), so a
//    teams query filtered on user_id is answered from my_leagues() instead. pick_progress / submission_status
//    go to their league_ versions.
//  * <html> gets lg-other / lg-no-<feature> classes so league-1-only parts (slots, the casino, blackjack, playoffs)
//    hide without touching each page's code.

export const LEAGUES_ON = false;

const SCOPED = new Set(['teams', 'picks', 'playoffs', 'playoff_autopilot', 'playoff_autopilot_log',
  'reveal_overrides', 'slots_jackpot', 'blackjack_hands', 'blackjack_weeks', 'picky_pick_blurbs']);
const LEAGUE_RPCS = { pick_progress: 'league_pick_progress', submission_status: 'league_submission_status' };
const FEATURES = ['claim_teams', 'slots', 'playoffs', 'blackjack', 'casino', 'picky_player'];
const STORE = 'pickem.league';
export const LEAGUE_ONE = Object.freeze({
  id: 1, slug: 'main', name: "CFB Pick'em", features: Object.fromEntries(FEATURES.map(f => [f, true])),
});

let raw = null;        // the unwrapped from/rpc, for league.js's own lookups
let pending = null;

export function requestedSlug() {
  const q = new URLSearchParams(location.search).get('league');
  const slug = (q || '').trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) return slug;
  try { return localStorage.getItem(STORE) || 'main'; } catch { return 'main'; }
}

/** The league this page shows: { id, slug, name, features, missing? }. League 1 while multi-league is off. */
export function currentLeague() {
  if (!LEAGUES_ON || !raw) return Promise.resolve(LEAGUE_ONE);
  if (pending) return pending;
  pending = (async () => {
    const slug = requestedSlug();
    if (slug === 'main') return remember(LEAGUE_ONE);
    const { data, error } = await raw.from('leagues').select('id, slug, name, settings').eq('slug', slug).maybeSingle();
    if (error || !data) {
      // a private league needs a signed-in member; anyone else lands on league 1 with a note
      try { localStorage.removeItem(STORE); } catch {}
      return remember({ ...LEAGUE_ONE, missing: slug });
    }
    const on = (data.settings && data.settings.features) || {};
    return remember({ id: Number(data.id), slug: data.slug, name: data.name,
                      features: Object.fromEntries(FEATURES.map(f => [f, on[f] === true])) });
  })();
  return pending;
}

function remember(lg) {
  try { localStorage.setItem(STORE, lg.slug); } catch {}
  const html = document.documentElement;
  html.classList.toggle('lg-other', lg.id !== 1);
  for (const f of FEATURES) html.classList.toggle(`lg-no-${f.replace('_', '-')}`, !lg.features[f]);
  html.dataset.league = lg.slug;
  return lg;
}

export function hasFeature(lg, f) { return !!(lg && lg.features && lg.features[f]); }

/** The signed-in user's leagues (my_leagues()), [] when signed out or off. */
let mine = null;
export function myLeagues() {
  if (!LEAGUES_ON || !raw) return Promise.resolve([]);
  if (!mine) {
    mine = raw.rpc('my_leagues').then(({ data, error }) => (error ? [] : data || []), () => []);
  }
  return mine;
}

/** A page link that stays in this league. */
export function leagueHref(href, lg) {
  if (!LEAGUES_ON || !lg || lg.id === 1) return href;
  const u = new URL(href, location.href);
  u.searchParams.set('league', lg.slug);
  return u.pathname.split('/').pop() + u.search + u.hash;
}

// ---- the client wrapper --------------------------------------------------------------------------------------------

// A query builder whose filters are added the moment it runs (PostgREST builders are thenables: nothing is sent
// until .then). Every builder method returns the same builder, so adding .eq() last is the same as adding it first.
function deferred(builder, table) {
  const then = builder.then.bind(builder);
  let userId;
  if (table === 'teams') {
    const eq = builder.eq.bind(builder);
    builder.eq = (col, val) => { if (col === 'user_id') { userId = val; return builder; } return eq(col, val); };
  }
  builder.then = (ok, bad) => currentLeague().then(async lg => {
    builder.url.searchParams.append('league_id', `eq.${lg.id}`);
    if (userId !== undefined) {
      if (lg.id === 1) builder.url.searchParams.append('user_id', `eq.${userId}`);
      else {
        const ids = (await myLeagues()).filter(m => Number(m.league_id) === lg.id && m.team_id).map(m => m.team_id);
        builder.url.searchParams.append('team_id', `in.(${ids.length ? ids.join(',') : '-1'})`);
      }
    }
    return then(ok, bad);
  }, bad);
  return builder;
}

export function scopeClient(client) {
  if (!LEAGUES_ON) return client;
  raw = { from: client.from.bind(client), rpc: client.rpc.bind(client) };
  client.from = table => {
    const qb = raw.from(table);
    if (!SCOPED.has(table)) return qb;
    for (const m of ['select', 'update', 'delete']) {
      const orig = qb[m].bind(qb);
      qb[m] = (...a) => deferred(orig(...a), table);
    }
    return qb;
  };
  client.rpc = (fn, args, opts) => {
    if (!LEAGUE_RPCS[fn]) return raw.rpc(fn, args, opts);
    return {
      then: (ok, bad) => currentLeague().then(lg => (lg.id === 1
        ? raw.rpc(fn, args, opts)
        : raw.rpc(LEAGUE_RPCS[fn], { p_league_id: lg.id, ...(args || {}) }, opts))).then(ok, bad),
    };
  };
  client.auth.onAuthStateChange(() => { mine = null; });
  return client;
}

// League-1-only parts of the pages, hidden in other leagues (no page edits needed).
if (LEAGUES_ON && typeof document !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = [
    '.lg-no-slots .pick-lever, .lg-no-slots .pick-slots-note, .lg-no-slots .jp-strip { display:none !important; }',
    '.lg-no-blackjack .bj-stage { display:none !important; }',
    '.lg-other #nav-casino, .lg-other #nav-sandbox, .lg-other #nav-commissioner { display:none !important; }',
  ].join('\n');
  document.head.appendChild(css);
}
