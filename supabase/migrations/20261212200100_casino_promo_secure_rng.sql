-- Picky's Losers Casino: the promo desk's free spins draw their reel stops from
-- casino_rand_int (pgcrypto, no modulo bias), the same secure randomness every
-- other outcome uses since 20261212160600. Same body as 20261212200000
-- otherwise. Additive only: create or replace keeps the grants.
create or replace function public.casino_promo_spin(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; stops int[] := '{}'; r int;
begin
  u := public.casino_require_loser();
  for r in 0..2 loop
    stops := stops || public.casino_rand_int(array_length(public.casino_slots_strip(r), 1));
  end loop;
  return public.casino_promo_spin_resolve(u, p_id, stops);
end $$;
