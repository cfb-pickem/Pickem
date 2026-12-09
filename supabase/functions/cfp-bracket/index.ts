// supabase/functions/cfp-bracket/index.ts
//
// The College Football Playoff games from ESPN's public scoreboard, trimmed to
// what js/cfpBracket.js draws. The leaderboard can't call ESPN itself: ESPN's
// CDN turns browser requests away (403), and the page's CSP only allows
// Supabase anyway. Read-only: touches no table, holds no secret.
//
// POST {"season": 2026}  ->  {"events": [...]}  (ESPN's own event shape, CFP only)

const ESPN_API =
  "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard";

// ESPN answers a bare Deno fetch from the edge with 403; the same request with
// ordinary browser headers is served. Same headers as live-scores.
const ESPN_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const MAX_AGE_MS = 30_000;
const cache = new Map<number, { at: number; body: string }>();

function trim(ev: any) {
  const c = ev?.competitions?.[0] ?? {};
  const headline = c?.notes?.[0]?.headline ?? "";
  if (!/College Football Playoff/i.test(headline)) return null;
  const st = c?.status?.type ?? {};
  return {
    id: String(ev.id),
    date: ev.date ?? null,
    competitions: [{
      notes: [{ headline }],
      status: { type: { state: st.state ?? null, shortDetail: st.shortDetail ?? null, detail: st.detail ?? null } },
      odds: [{ details: c?.odds?.[0]?.details ?? null }],
      competitors: (c.competitors ?? []).map((t: any) => ({
        homeAway: t.homeAway,
        score: t.score ?? null,
        winner: t.winner ?? null,
        curatedRank: { current: t?.curatedRank?.current ?? null },
        team: {
          id: t?.team?.id ?? null,
          shortDisplayName: t?.team?.shortDisplayName ?? null,
          location: t?.team?.location ?? null,
          displayName: t?.team?.displayName ?? null,
          abbreviation: t?.team?.abbreviation ?? null,
          logo: t?.team?.logo ?? null,
        },
      })),
    }],
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  let season = Number(new URL(req.url).searchParams.get("season"));
  if (req.method === "POST") {
    try { season = Number((await req.json())?.season); } catch { /* fall through */ }
  }
  if (!Number.isInteger(season) || season < 2024 || season > 2100) {
    return new Response(JSON.stringify({ error: "season" }), { status: 400, headers: { ...CORS, "Content-Type": "application/json" } });
  }

  const hit = cache.get(season);
  if (hit && Date.now() - hit.at < MAX_AGE_MS) {
    return new Response(hit.body, { headers: { ...CORS, "Content-Type": "application/json" } });
  }
  const url = `${ESPN_API}?seasontype=3&groups=80&dates=${season}&limit=300`;
  const res = await fetch(url, { headers: ESPN_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    if (hit) return new Response(hit.body, { headers: { ...CORS, "Content-Type": "application/json" } });
    return new Response(JSON.stringify({ error: `espn ${res.status}` }), { status: 502, headers: { ...CORS, "Content-Type": "application/json" } });
  }
  const json = await res.json();
  const events = (json?.events ?? []).map(trim).filter(Boolean);
  const body = JSON.stringify({ events });
  cache.set(season, { at: Date.now(), body });
  return new Response(body, { headers: { ...CORS, "Content-Type": "application/json" } });
});
