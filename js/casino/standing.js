// js/casino/standing.js: is this player in the pool playoffs or out?
//
// The casino is open to the whole league since 2026-12-12 (bb1da8e), so Picky's
// "you missed the playoffs" jokes can't go to everyone. The answer comes from the
// same place as every other page: public.playoffs seeds for the current season
// (max all_games.cfb_season, like casino_standing in Postgres) against the
// player's own non-exhibition team. The commissioner has a team too, so this is
// asked directly instead of trusting casino_status.standing ('commissioner').
//
// A gated quip pool is { any, out, in }: `any` is safe for everybody, `out` only
// for eliminated players, `in` only for playoff teams ({rival} = another seed).
// Unknown status (no playoffs yet, no team, a failed lookup) gets `any` only.
// A plain array is an ungated pool.

let mine = { status: null, rival: null };

export const setStanding = s => { mine = { status: s?.status ?? null, rival: s?.rival ?? null }; };
export const getStanding = () => mine;

/** Pure: the playoff status for my team ids against the season's seeds. */
export function standingFrom(myTeamIds, seeds) {
  const ids = new Set((myTeamIds || []).map(Number));
  if (!ids.size || !seeds || !seeds.length) return { status: null, rival: null };
  const me = seeds.find(s => ids.has(Number(s.team_id)));
  if (!me) return { status: 'eliminated', rival: null };
  // The rival is the seed right above you; the 1 seed gets the 2 seed chasing it.
  const others = seeds.filter(s => !ids.has(Number(s.team_id))).sort((a, b) => a.seed - b.seed);
  const above = others.filter(s => s.seed < me.seed).pop();
  const rival = above || others[0];
  return { status: 'playoff', rival: rival ? rival.team_name || null : null };
}

/** Load once at boot. `server` (a promise of casino_status.standing) is used only if the lookup fails. */
export async function loadStanding(supabase, server) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) { setStanding(null); return mine; }
    const [teams, season] = await Promise.all([
      supabase.from('teams').select('team_id, is_exhibition').eq('user_id', uid),
      supabase.from('all_games').select('cfb_season').order('cfb_season', { ascending: false }).limit(1),
    ]);
    if (teams.error || season.error) throw teams.error || season.error;
    const yr = season.data?.[0]?.cfb_season;
    const seeds = yr == null ? { data: [] }
      : await supabase.from('playoffs').select('team_id, seed, teams ( team_name )').eq('season', yr);
    if (seeds.error) throw seeds.error;
    const ids = (teams.data || []).filter(t => !t.is_exhibition).map(t => t.team_id);
    setStanding(standingFrom(ids, (seeds.data || []).map(r => ({ ...r, team_name: r.teams?.team_name }))));
  } catch (e) {
    console.warn('casino standing lookup failed:', e);
    const st = await Promise.resolve(server).catch(() => null);
    setStanding({ status: st === 'playoff' || st === 'eliminated' ? st : null });
  }
  return mine;
}

/** Pure: the lines a player with standing `st` may hear from `pool`. */
export function linesFor(pool, st = mine) {
  if (Array.isArray(pool)) return pool;
  const extra = st.status === 'eliminated' ? pool.out : st.status === 'playoff' ? pool.in : null;
  const lines = [...(pool.any || []), ...(extra || [])].filter(l => st.rival || !l.includes('{rival}'));
  return lines.length ? lines : (pool.any || []);
}

/** A random line for this player, {rival} filled in. Other {vars} are left for the caller. */
export function quip(pool, st = mine) {
  const lines = linesFor(pool, st);
  const line = lines[Math.floor(Math.random() * lines.length)] || '';
  return line.replace(/\{rival\}/g, st.rival || '');
}
