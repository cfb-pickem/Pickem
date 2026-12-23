-- Casino slot fixes from the 12-23 bug hunt (SLOTS-4 classic side, SLOTS-5).
-- Additive and re-runnable: create or replace only, no table changes, no DROP / DELETE / TRUNCATE.
-- Every function below is its latest version with only the marked lines changed.

-- ---------- 1. A must-hit-by jackpot pays at most its cap (SLOTS-5) ----------
-- The bet that trips it can push the meter past the cap (a 50,000 bet adds 150 to the Mini). The
-- win is the cap; the rest starts the next meter on top of the seed, and the next hidden hit point
-- is drawn above it. A bet so big that the rest alone reaches the cap leaves the meter due: one
-- drop a bet, so the next bet in the house takes it.
create or replace function public.casino_jp_pay(p_uid uuid, p_tier text, p_game text, p_how text, p_bet bigint, p_machine text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.casino_jackpots; amt bigint; nm text := public.casino_name(p_uid); next numeric;
begin
  select * into j from public.casino_jackpots where tier = p_tier for update;
  amt := least(floor(j.amount)::bigint, j.must_hit_by);   -- changed: never over the cap (null = no cap)
  next := j.amount - amt + j.seed;
  update public.casino_jackpots
     set amount = next,
         seeded = j.seeded + j.seed,
         paid = j.paid + amt,
         hits = j.hits + 1,
         hit_at = case when next >= j.must_hit_by then j.must_hit_by   -- changed: drawn above what was carried over
                       when j.must_hit_by is not null
                       then floor(next) + 1 + public.casino_rand_int((j.must_hit_by - floor(next))::int) end,
         last_hit_at = now(), last_name = nm, last_amount = amt, updated_at = now()
   where tier = p_tier;
  insert into public.casino_jackpot_wins (tier, user_id, name, amount, game, how, bet, machine)
  values (p_tier, p_uid, nm, amt, p_game, p_how, p_bet, p_machine);
  if amt > 0 then
    perform public.casino_apply(p_uid, 'jackpot', amt,
      jsonb_build_object('tier', p_tier, 'how', p_how, 'from', p_game, 'machine', p_machine, 'what', j.name || ' Progressive'));
  end if;
  return jsonb_build_object('tier', p_tier, 'name', j.name, 'amount', amt, 'how', p_how);
end $$;
revoke execute on function public.casino_jp_pay(uuid, text, text, text, bigint, text) from public, anon, authenticated;

-- the meter on screen is what a hit would pay: never over the cap
create or replace function public.casino_jackpots_view()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tiers', coalesce((select jsonb_agg(jsonb_build_object(
               'tier', j.tier, 'name', j.name, 'amount', least(floor(j.amount)::bigint, j.must_hit_by),
               'exact', least(round(j.amount, 2), j.must_hit_by),
               'seed', j.seed, 'must_hit_by', j.must_hit_by, 'rate', j.rate, 'hits', j.hits,
               'last', case when j.last_hit_at is null then null
                            else jsonb_build_object('name', j.last_name, 'amount', j.last_amount, 'at', j.last_hit_at) end)
               order by j.ord) from public.casino_jackpots j), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('tier', w.tier, 'name', w.name, 'amount', w.amount,
               'game', w.game, 'how', w.how, 'machine', w.machine, 'at', w.created_at) order by w.id desc)
               from (select * from public.casino_jackpot_wins order by id desc limit 8) w), '[]'::jsonb),
    'cfg', public.casino_jp_cfg(),
    'at', now())
$$;
revoke execute on function public.casino_jackpots_view() from public, anon;
grant execute on function public.casino_jackpots_view() to authenticated;

-- ---------- 2. Classic: the history row is this spin and nothing else (SLOTS-4) ----------
-- The wallet was read before the bet locked it, so a bonus taken back by the bet, or another tab's
-- spin, was booked as this spin's loss. Same cure as the free spins: settle an overdue bonus clock
-- first, then read the balance with the wallet locked.
create or replace function public.casino_slot_spin(p_machine text, p_bet bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; r jsonb; wins jsonb; b0 bigint; bal bigint; stops int[] := '{}'; i int;
begin
  u := public.casino_require_loser();
  if p_machine = 'classic' then
    perform public.casino_promo_wager_settle(u);                                       -- added
    select balance into b0 from public.casino_wallets where user_id = u for update;    -- changed: locked
    for i in 0 .. 2 loop
      stops := stops || public.casino_rand_int(array_length(public.casino_slots_strip(i), 1));
    end loop;
    r := public.casino_slots_resolve(u, p_bet, stops);
    wins := public.casino_jp_contribute(u, 'slots', p_bet, null, null, 'classic');
    select balance into bal from public.casino_wallets where user_id = u;
    perform public.casino_result_log(u, 'slots', 'classic', p_bet, bal - b0 + p_bet,
      jsonb_build_object('machine', 'classic', 'pay', (r->>'payout')::bigint, 'win', r->'win'->>'name'));
    return r || jsonb_build_object('machine', 'classic', 'jackpots', wins, 'balance', bal, 'paid', bal - b0 + p_bet);
  end if;
  return public.casino_slot_resolve(u, p_machine, p_bet, null, true);
end $$;
revoke execute on function public.casino_slot_spin(text, bigint) from public, anon;
grant execute on function public.casino_slot_spin(text, bigint) to authenticated;
