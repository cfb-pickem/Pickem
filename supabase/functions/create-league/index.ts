// supabase/functions/create-league/index.ts
//
// Start a new league (multi-league, docs/multi-league.md). Charlie, 2026-12-12: "as long as bots can't do it,
// anybody can". So, in order:
//   1. the caller's Supabase session (Authorization: Bearer <access token>) says who they are;
//   2. Cloudflare Turnstile (free) says they're a person: the token from the widget on league.html is checked
//      with Cloudflare using TURNSTILE_SECRET_KEY (an edge function secret, never in the repo);
//   3. create_league_for() (service role only, so it can't be called around this function) checks a confirmed
//      email, no anonymous session, the leagues_self_serve switch and the limits (1 new league a day per account,
//      3 per account, 20 a day site-wide), then creates the league.
//
// POST {name, slug, team_name, turnstile_token}  ->  200 {id, slug, team_id}  |  4xx/503 {error}
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY come with every edge function; TURNSTILE_SECRET_KEY is set
// with `supabase secrets set` (turn-on steps). Optional TURNSTILE_HOSTNAMES = "a.example,b.example": tokens
// minted on any other site are refused.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-league-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

type Env = Record<string, string | undefined>;

export async function handler(req: Request, env: Env = Deno.env.toObject(), f: typeof fetch = fetch): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const url = env.SUPABASE_URL, service = env.SUPABASE_SERVICE_ROLE_KEY, secret = env.TURNSTILE_SECRET_KEY;
  if (!url || !service || !secret) return json(503, { error: "Starting a league isn't open yet." });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request." });
  }

  // 1. who
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt || jwt === env.SUPABASE_ANON_KEY) return json(401, { error: "Sign in first." });
  const who = await f(`${url}/auth/v1/user`, { headers: { apikey: service, Authorization: `Bearer ${jwt}` } });
  const user = who.ok ? await who.json().catch(() => null) : null;
  if (!user || !user.id) return json(401, { error: "Sign in first." });

  // 2. a person (one Turnstile token, one check: Cloudflare rejects a token it has seen before)
  const token = typeof body.turnstile_token === "string" ? body.turnstile_token : "";
  if (!token || token.length > 2048) return json(403, { error: "Please finish the \"I'm not a robot\" check." });
  const form = new URLSearchParams({ secret, response: token });
  const ip = req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (ip) form.set("remoteip", ip);
  let human: { success?: boolean; hostname?: string; action?: string } = {};
  try {
    const r = await f(SITEVERIFY, { method: "POST", body: form });
    human = await r.json();
  } catch {
    return json(503, { error: "Couldn't reach the robot check. Try again in a minute." });
  }
  const hosts = (env.TURNSTILE_HOSTNAMES || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!human.success || (hosts.length && !hosts.includes(human.hostname || "")) ||
      (human.action && human.action !== "create-league")) {
    return json(403, { error: "Couldn't confirm you're not a robot. Try again." });
  }

  // 3. the database's own checks, then the league
  const r = await f(`${url}/rest/v1/rpc/create_league_for`, {
    method: "POST",
    headers: { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_user: user.id,
      p_name: String(body.name ?? ""),
      p_slug: String(body.slug ?? ""),
      p_team_name: String(body.team_name ?? ""),
    }),
  });
  const out = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = String((out && out.message) || "");
    const why = msg.startsWith("leagues: ") ? msg.slice(9) : "";
    return json(400, { error: why ? why[0].toUpperCase() + why.slice(1) + "." : "Couldn't start the league." });
  }
  return json(200, out);
}

if (import.meta.main) Deno.serve(req => handler(req));
