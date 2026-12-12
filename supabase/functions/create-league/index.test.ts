// deno test supabase/functions/create-league/index.test.ts
// The edge function with Cloudflare and Supabase stubbed: no network, no secrets.
import { handler } from "./index.ts";

const ENV = { SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_ROLE_KEY: "service", TURNSTILE_SECRET_KEY: "ts-secret",
              SUPABASE_ANON_KEY: "anon" };

function assert(c: unknown, msg: string) { if (!c) throw new Error(msg); }

function stub(opts: { user?: object | null; human?: object; rpc?: { status: number; body: unknown } }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/auth/v1/user")) {
      return opts.user ? new Response(JSON.stringify(opts.user)) : new Response("{}", { status: 401 });
    }
    if (url.startsWith("https://challenges.cloudflare.com/")) return new Response(JSON.stringify(opts.human ?? { success: false }));
    if (url.endsWith("/rest/v1/rpc/create_league_for")) {
      const r = opts.rpc ?? { status: 200, body: { id: 7, slug: "x", team_id: 70 } };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }
    throw new Error("unexpected fetch " + url);
  }) as typeof fetch;
  return { f, calls };
}

const req = (body: unknown, auth = "Bearer user-jwt", extra: Record<string, string> = {}) =>
  new Request("http://fn.test/create-league", { method: "POST", headers: { authorization: auth, ...extra }, body: JSON.stringify(body) });
const BODY = { name: "Wing Night", slug: "wing-night", team_name: "Hot Ones", turnstile_token: "tok" };

Deno.test("preflight", async () => {
  const r = await handler(new Request("http://fn.test/", { method: "OPTIONS" }), ENV, stub({}).f);
  assert(r.status === 200 && r.headers.get("access-control-allow-headers")?.includes("x-league-id"), "CORS preflight");
});

Deno.test("not set up: 503, nothing called", async () => {
  const s = stub({});
  const r = await handler(req(BODY), { ...ENV, TURNSTILE_SECRET_KEY: undefined }, s.f);
  assert(r.status === 503 && s.calls.length === 0, "503 without the Turnstile secret");
});

Deno.test("signed out: 401, no Turnstile call, no league", async () => {
  for (const auth of ["", "Bearer anon"]) {
    const s = stub({ human: { success: true } });
    const r = await handler(req(BODY, auth), ENV, s.f);
    assert(r.status === 401 && !s.calls.some(c => c.url.includes("rpc")), "401 for " + JSON.stringify(auth));
  }
  const s = stub({ user: null, human: { success: true } });
  const r = await handler(req(BODY), ENV, s.f);
  assert(r.status === 401 && !s.calls.some(c => c.url.includes("rpc")), "401 for a dead session");
});

Deno.test("bot: Turnstile says no -> 403, no league", async () => {
  for (const human of [{ success: false }, { success: true, action: "login" }]) {
    const s = stub({ user: { id: "u1" }, human });
    const r = await handler(req(BODY), ENV, s.f);
    assert(r.status === 403 && !s.calls.some(c => c.url.includes("rpc")), "403 for " + JSON.stringify(human));
  }
  const s = stub({ user: { id: "u1" }, human: { success: true } });
  const r = await handler(req({ ...BODY, turnstile_token: "" }), ENV, s.f);
  assert(r.status === 403 && !s.calls.some(c => c.url.includes("challenges") || c.url.includes("rpc")), "no token: 403");
});

Deno.test("token from another site: 403 when hostnames are pinned", async () => {
  const s = stub({ user: { id: "u1" }, human: { success: true, hostname: "evil.example" } });
  const r = await handler(req(BODY), { ...ENV, TURNSTILE_HOSTNAMES: "cfb-pickem.github.io" }, s.f);
  assert(r.status === 403, "pinned hostname");
});

Deno.test("person: Turnstile checked with the secret, then create_league_for as the session's user", async () => {
  const s = stub({ user: { id: "u1" }, human: { success: true, hostname: "cfb-pickem.github.io", action: "create-league" } });
  const r = await handler(req(BODY, "Bearer user-jwt", { "cf-connecting-ip": "203.0.113.9" }), { ...ENV, TURNSTILE_HOSTNAMES: "cfb-pickem.github.io" }, s.f);
  assert(r.status === 200 && (await r.json()).slug === "x", "created");
  const ts = s.calls.find(c => c.url.includes("challenges"))!;
  const form = new URLSearchParams(String(ts.init!.body));
  assert(form.get("secret") === "ts-secret" && form.get("response") === "tok" && form.get("remoteip") === "203.0.113.9", "siteverify form");
  const rpc = s.calls.find(c => c.url.includes("rpc"))!;
  const args = JSON.parse(String(rpc.init!.body));
  assert(args.p_user === "u1" && args.p_slug === "wing-night" && args.p_team_name === "Hot Ones", "rpc args");
  assert((rpc.init!.headers as Record<string, string>).Authorization === "Bearer service", "service key for the rpc");
  // the user id comes from the session, never the body
  const s2 = stub({ user: { id: "u1" }, human: { success: true } });
  await handler(req({ ...BODY, p_user: "someone-else", user_id: "someone-else" }), ENV, s2.f);
  assert(JSON.parse(String(s2.calls.find(c => c.url.includes("rpc"))!.init!.body)).p_user === "u1", "body can't pick the user");
});

Deno.test("database refusals come back as a readable sentence", async () => {
  const s = stub({ user: { id: "u1" }, human: { success: true },
                   rpc: { status: 400, body: { code: "P0001", message: "leagues: one new league a day per account; try again tomorrow" } } });
  const r = await handler(req(BODY), ENV, s.f);
  const out = await r.json();
  assert(r.status === 400 && out.error === "One new league a day per account; try again tomorrow.", out.error);
  const s2 = stub({ user: { id: "u1" }, human: { success: true }, rpc: { status: 500, body: { message: "boom" } } });
  const r2 = await handler(req(BODY), ENV, s2.f);
  assert((await r2.json()).error === "Couldn't start the league.", "internal errors stay vague");
});
