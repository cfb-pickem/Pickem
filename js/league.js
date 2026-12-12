// js/league.js: which league this page is showing (multi-league, docs/multi-league.md).
//
// OFF until LEAGUES_ON is flipped, after supabase/migrations/*_leagues*.sql are live. While off this file does
// nothing at all: no extra request, no header, no filter, every page is league 1 exactly as before.
//
// ON:
//  * the league comes from ?league=<slug> (also /l/<slug>/<page>, which 404.html forwards here), else the last
//    league picked on this device, else league 1 ("main"), or the visitor's own league when they aren't in league 1.
//  * every request to Supabase carries an x-league-id header (leagueFetch, wired in js/supabaseClient.js). The
//    database answers for that league only: the casino, playoffs, slots, blackjack, progress and standings
//    functions all run per league (part 6 of the migrations), and a non-member gets an error, never rows.
//  * scopeClient() also adds league_id = <this league> to every read, update or delete of a league-scoped table,
//    so a member of two leagues never sees them mixed on one page.
//  * every league is members-only (Charlie, 2026-12-12): signed out, only the sign-in, reset and league pages
//    open; everything else goes to sign-in first. Signed in but in no league: the league page (join or start one).
//  * <html> gets lg-other / lg-no-<feature> classes for a league without a feature.

export const LEAGUES_ON = false;
// Cloudflare Turnstile site key (public) for "Start a league" on league.html. Empty = starting a league stays
// closed on the site. Set at turn-on (docs/multi-league.md); the secret half lives only in the edge function.
export const TURNSTILE_SITE_KEY = '';

const SCOPED = new Set(['teams', 'picks', 'playoffs', 'playoff_autopilot', 'playoff_autopilot_log',
  'reveal_overrides', 'slots_jackpot', 'blackjack_hands', 'blackjack_weeks', 'picky_pick_blurbs']);
const FEATURES = ['claim_teams', 'slots', 'playoffs', 'blackjack', 'casino', 'picky_player'];
const STORE = 'pickem.league';
// pages a signed-out visitor may open (every other page shows league data, which is members-only)
const OPEN_PAGES = new Set(['signin.html', 'reset.html', 'league.html', '404.html']);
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
    let slug = requestedSlug();
    if (slug === 'main') {
      // someone who isn't in league 1 lands in their own league instead
      const mine = await myLeagues();
      if (!mine.length || mine.some(m => Number(m.league_id) === 1)) return remember(LEAGUE_ONE);
      slug = mine[0].slug;
    }
    const { data, error } = await raw.from('leagues').select('id, slug, name, settings').eq('slug', slug).maybeSingle();
    if (error || !data) {
      // every league but your own is invisible: back to league 1 (or your own) with a note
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

// fetch for the Supabase client: every request names the league it is for. The league lookup itself, my_leagues
// and auth go out as they are (they work across leagues, and the lookup is what decides the league).
const UNSCOPED_URL = /\/auth\/v1\/|\/rest\/v1\/leagues(\?|$)|\/rest\/v1\/rpc\/my_leagues(\?|$)/;
export function leagueFetch(base = (...a) => fetch(...a)) {
  return (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input.url || String(input));
    if (!LEAGUES_ON || UNSCOPED_URL.test(url)) return base(input, init);
    return currentLeague().then(lg => {
      const headers = new Headers(init.headers || (typeof input === 'object' && input.headers) || undefined);
      headers.set('x-league-id', String(lg.id));
      return base(input, { ...init, headers });
    });
  };
}

// A query builder whose league filter is added the moment it runs (PostgREST builders are thenables: nothing is
// sent until .then).
function deferred(builder) {
  const then = builder.then.bind(builder);
  builder.then = (ok, bad) => currentLeague().then(lg => {
    builder.url.searchParams.append('league_id', `eq.${lg.id}`);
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
      qb[m] = (...a) => deferred(orig(...a));
    }
    return qb;
  };
  client.auth.onAuthStateChange(() => { mine = null; });
  membersOnly(client);
  return client;
}

// Every league is private: signed out, only OPEN_PAGES; signed in with no league at all, the league page.
function membersOnly(client) {
  if (typeof location === 'undefined' || typeof location.replace !== 'function') return;
  const page = location.pathname.split('/').pop() || 'index.html';
  if (OPEN_PAGES.has(page)) return;
  client.auth.getSession().then(async ({ data }) => {
    if (!data || !data.session) {
      location.replace(`./signin.html?members=1&next=${encodeURIComponent(page + location.search)}`);
    } else if (!(await myLeagues()).length) {
      location.replace('./league.html');
    }
  }, () => {});
}

// Parts of the pages for a feature the league doesn't have (every league has league 1's games today).
if (LEAGUES_ON && typeof document !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = [
    '.lg-no-slots .pick-lever, .lg-no-slots .pick-slots-note, .lg-no-slots .jp-strip { display:none !important; }',
    '.lg-no-blackjack .bj-stage { display:none !important; }',
    '.lg-no-casino #nav-casino { display:none !important; }',
  ].join('\n');
  document.head.appendChild(css);
}
