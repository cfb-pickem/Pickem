// js/casino/fresh.js: the stale-shell check.
//
// casino.html now loads every module under a per-deploy URL (an import map), so
// a cached copy can't outlive a deploy. Pages that booted before that (or from
// a cached casino.html) can still be running an old shell.js: on 2026-12-12 a
// phone ran the 12-10 shell all evening, so the Vegas invite never showed. The
// games and the Leaderboard are loaded lazily, and lazy loads come fresh, so
// each one asks here first: a shell from before this check passes no `fresh`
// flag, and the page reloads once under a new address (a new casino.html, so
// the new loader). At most once per 10 minutes, so a broken cache can't loop.
const KEY = 'cz-stale-reload';

export function freshShell(casino) {
  if (casino && casino.fresh && casino.hold) return true;   // hold: the games need it (2026-12-16)
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) || 0) < 600000) return true;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch (e) { return true; }
  const u = new URL(location.href);
  u.searchParams.set('r', Date.now().toString(36));
  location.replace(u.href);
  return false;
}
