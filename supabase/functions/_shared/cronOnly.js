// For edge functions only the database scheduler should run. The gateway has already checked the token's
// signature (verify_jwt stays ON for these), so its role claim can be trusted. Don't compare against
// SUPABASE_SERVICE_ROLE_KEY: the scheduler sends a different, equally valid service key.
// Returns a 403 to send back, or null to carry on.
export function cronOnly(req) {
  try {
    const part = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").split(".")[1];
    if (JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))).role === "service_role") return null;
  } catch { /* not a token */ }
  return new Response("forbidden", { status: 403 });
}
