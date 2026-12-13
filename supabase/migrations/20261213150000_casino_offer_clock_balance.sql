-- casino_offer_clock (20261213080000) read the wallet in the same statement that settled the clock, so its
-- 'balance' came from the statement's snapshot, before the claw-back: the page showed the old number. Settle
-- first, read after. Additive: create or replace only.
create or replace function public.casino_offer_clock()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; clk jsonb;
begin
  u := public.casino_require_loser();
  clk := public.casino_promo_clock_of(u);
  return jsonb_build_object('clock', clk,
    'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

revoke execute on function public.casino_offer_clock() from public, anon;
grant execute on function public.casino_offer_clock() to authenticated;
