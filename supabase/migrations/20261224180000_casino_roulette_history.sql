-- Roulette: the history row says what the spin really paid. casino_take_bet returns the balance with the bets already
-- out, and the row added them back on top, so every payout since 12-12 was one whole bet too high: a loss showed 0 and
-- a win showed the whole payout as profit. Only casino_results (the list and the session totals under the wheel) was
-- wrong; balances, payouts and the ledger were always right and nothing here touches them.
-- Safe to run twice. Tests: tools/casino/run.sh roulette_history

-- ---------- 1. new spins (copied from live, two expressions changed) ----------
create or replace function public.casino_roulette_resolve(p_uid uuid, p_wheel text, p_bets jsonb, p_pocket int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b jsonb; i int := 0; total bigint := 0; pay bigint := 0; amt bigint; cov int[]; wins jsonb := '[]'::jsonb;
        bets jsonb := '[]'::jsonb; b0 bigint; bal bigint; np int;
begin
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  if p_bets is null or jsonb_typeof(p_bets) <> 'array' or jsonb_array_length(p_bets) < 1 or jsonb_array_length(p_bets) > 40 then
    raise exception 'casino: 1 to 40 bets a spin' using errcode = 'P0001';
  end if;
  np := case p_wheel when 'european' then 37 else 38 end;
  if p_pocket is null or p_pocket < 0 or p_pocket >= np then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  for b in select x from jsonb_array_elements(p_bets) x loop
    if jsonb_typeof(b->'amount') is distinct from 'number' or (b->>'amount') !~ '^[0-9]+$' then
      raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001';
    end if;
    amt := (b->>'amount')::bigint;
    if amt < 1 then raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001'; end if;
    cov := public.casino_roulette_cover(p_wheel, b);
    total := total + amt;
    bets := bets || jsonb_build_array(jsonb_build_object('kind', b->>'kind', 'nums', to_jsonb(cov), 'n', b->'n', 'amount', amt));
    if p_pocket = any(cov) then
      pay := pay + amt * (public.casino_roulette_pays(b->>'kind') + 1);
      wins := wins || jsonb_build_array(jsonb_build_object('i', i, 'kind', b->>'kind', 'amount', amt,
                'ret', amt * (public.casino_roulette_pays(b->>'kind') + 1)));
    end if;
    i := i + 1;
  end loop;
  b0 := public.casino_take_bet(p_uid, 'roulette', total, jsonb_build_object('bet', total, 'wheel', p_wheel, 'what', 'spin'));
  if pay > 0 then
    perform public.casino_apply(p_uid, 'roulette', pay, jsonb_build_object('bet', total, 'wheel', p_wheel, 'pocket', p_pocket));
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  perform public.casino_result_log(p_uid, 'roulette', p_wheel, total, bal - b0,   -- changed: b0 already has the bets out
    jsonb_build_object('pocket', p_pocket, 'wheel', p_wheel, 'bets', jsonb_array_length(p_bets), 'pay', pay));
  return jsonb_build_object('pocket', p_pocket, 'label', case when p_pocket = 37 then '00' else p_pocket::text end,
    'color', case when p_pocket in (0, 37) then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end,
    'wheel', p_wheel, 'total', total, 'payout', pay, 'paid', bal - b0, 'wins', wins, 'bets', bets, 'balance', bal);
end $$;
revoke execute on function public.casino_roulette_resolve(uuid, text, jsonb, int) from public, anon, authenticated;

-- ---------- 2. the old rows ----------
-- What a spin paid = the chips the ledger credited for it: the winners and the bowl room's bonus. A spin's ledger rows
-- carry its transaction's time, the same as its history row. (An auto-reload in the same moment is not a win.)
-- Only a row that is exactly one bet too high changes. Any row that is neither that nor right already undoes it all.
do $$
declare n int; bad int;
begin
  with paid as (
    select r.id, coalesce(sum(l.delta) filter (where l.delta > 0), 0) as credited
      from public.casino_results r
      join public.casino_ledger l on l.user_id = r.user_id and l.created_at = r.created_at and l.game in ('roulette', 'bowl')
     where r.game = 'roulette'
     group by r.id
    having count(*) filter (where l.delta < 0) = 1 and sum(l.delta) filter (where l.delta < 0) = -r.bet),
  fixed as (
    update public.casino_results r set payout = p.credited
      from paid p where p.id = r.id and r.payout = p.credited + r.bet returning r.id)
  select (select count(*) from fixed),
         (select count(*) from public.casino_results r left join paid p on p.id = r.id
           where r.game = 'roulette' and (p.id is null or r.payout not in (p.credited, p.credited + r.bet)))
    into n, bad;
  if bad > 0 then raise exception 'casino: % roulette history rows do not match the ledger, nothing changed', bad; end if;
  raise notice 'roulette history: % rows corrected', n;
end $$;
