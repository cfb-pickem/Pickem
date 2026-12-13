-- Picky's bounce-back offer (Charlie, 2026-12-12: "One of the promos should go out after
-- someone has a big loss to keep them playing"). Additive: one new offer kind.
--
-- bounce_back (mech chips): Picky covers part of a big loss in free chips. params:
--   amount  the chips the claim pays (the usual chips bounds, 100..25,000)
--   loss    the loss it answers (for the log and the dashboard; the redeem ignores it)
--   pct     the share of the loss it covers
-- The runner (server/casino_promos.py `bigloss`, LaunchAgent com.pickem.casino-bigloss, every
-- 5 min) finds the crash in casino_ledger in plain code (a 24 h peak >= 75,000 now under
-- 5,000 of balance + riding), waits until the player has left the table, and issues /
-- validates / DMs it the same way as every other kind (15% of the loss, up to 20,000). The
-- daily canary picks the new kind up from casino_promo_kinds() on its own.
create or replace function public.casino_promo_kinds()
returns jsonb language sql immutable as $$
  select '{
    "free_chips":   {"mech": "chips",        "label": "Free chips",        "test": {"amount": 2500}},
    "comeback":     {"mech": "chips",        "label": "Comeback bonus",    "test": {"amount": 5000}},
    "streak":       {"mech": "chips",        "label": "Streak bonus",      "test": {"amount": 3000}},
    "bounce_back":  {"mech": "chips",        "label": "Bounce-back",       "test": {"amount": 11300, "loss": 75000, "pct": 15}},
    "reload_match": {"mech": "reload_match", "label": "Reload match",      "test": {"mult": 2, "cap": 1000}},
    "tier_push":    {"mech": "reload_match", "label": "Diamond push",      "test": {"mult": 3, "cap": 2000}},
    "insurance":    {"mech": "insurance",    "label": "Blackjack insurance","test": {"cap": 5000}},
    "free_spins":   {"mech": "free_spins",   "label": "Free spins",        "test": {"spins": 3, "bet": 500}},
    "vegas_teaser": {"mech": "win_boost",    "label": "Vegas boost",       "test": {"pct": 25, "cap": 10000}}
  }'::jsonb
$$;
revoke execute on function public.casino_promo_kinds() from public, anon, authenticated;
