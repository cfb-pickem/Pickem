// supabase/functions/merch-order/index.ts
//
// The shop's messages about merch orders (docs/casino.md, "Picky's Store"). The database checks the signature, reads the
// order back from the shop itself and does the rest (casino_merch_hook): this only carries the message there, byte for byte.
// The shop can't send a login, so it's deployed with --no-verify-jwt. An error answer makes the shop send it again.
const URL_ = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const say = (status: number, text: string) => new Response(text, { status });

Deno.serve(async (req) => {
  if (req.method !== "POST") return say(405, "POST only");
  const sig = req.headers.get("x-pfy-signature") ?? "";
  if (!/^sha256=[0-9a-f]{64}$/.test(sig)) return say(401, "no");
  if (Number(req.headers.get("content-length") ?? 0) > 100_000) return say(413, "too big");
  const body = await req.text();
  if (body.length > 100_000) return say(413, "too big");
  const r = await fetch(`${URL_}/rest/v1/rpc/casino_merch_hook`, {
    method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ p_body: body, p_sig: sig }),
  });
  if (!r.ok) { console.error("merch-order", r.status, (await r.text()).slice(0, 300)); return say(500, "later"); }
  return (await r.json()) === "refused" ? say(401, "no") : say(200, "ok");
});
