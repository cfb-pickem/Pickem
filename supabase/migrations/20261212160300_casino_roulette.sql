-- Picky's Losers Casino, real-casino depth (4 of 6): roulette.
--
-- European (single zero, house edge 2.70%) and American (0 and 00, 5.26%; the
-- top line 0-00-1-2-3 is 7.89%). Every inside and outside bet:
--   straight 35:1, split 17:1, street / trio 11:1, corner / first four 8:1,
--   top line 6:1 (American), six line 5:1, dozen / column 2:1,
--   red / black / odd / even / 1-18 / 19-36 1:1.
-- Pocket 37 is 00. A spin is 1 to 40 bets, validated here (splits must touch,
-- corners must be a square...), debited as one bet (the room's per-bet cap
-- applies to the spin's total), one pocket drawn with casino_rand_int, one
-- credit. The odds modifier is measured on the whole spin (note.bet = total).
-- Mirrors js/casino/rouletteLogic.js (vectors: tools/casino/sql/roulette_vectors.test.sql).
-- Additive only.

create or replace function public.casino_roulette_pays(p_kind text)
returns int language sql immutable as $$
  select case p_kind when 'straight' then 35 when 'split' then 17 when 'street' then 11 when 'trio' then 11
    when 'corner' then 8 when 'first_four' then 8 when 'basket' then 6 when 'sixline' then 5
    when 'dozen' then 2 when 'column' then 2
    when 'red' then 1 when 'black' then 1 when 'odd' then 1 when 'even' then 1 when 'low' then 1 when 'high' then 1 end
$$;

create or replace function public.casino_roulette_red(p int)
returns boolean language sql immutable as $$
  select p = any(array[1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
$$;

-- The numbers one bet covers, validated (same rules as coverage() in rouletteLogic.js).
create or replace function public.casino_roulette_cover(p_wheel text, p_bet jsonb)
returns int[] language plpgsql immutable set search_path = public as $$
declare k text := p_bet->>'kind'; nums int[]; n int; a int; b int; z int[][];
begin
  if p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  -- a bet is {kind, nums | n, amount} and nothing else (no pocket, no payout)
  if jsonb_typeof(p_bet) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_bet) x where x not in ('kind', 'nums', 'n', 'amount')) then
    raise exception 'casino: unknown bet' using errcode = 'P0001';
  end if;
  if public.casino_roulette_pays(k) is null then raise exception 'casino: unknown bet' using errcode = 'P0001'; end if;
  begin
    nums := coalesce(array(select x::int from jsonb_array_elements_text(coalesce(p_bet->'nums', '[]'::jsonb)) x order by x::int), '{}');
  exception when others then raise exception 'casino: bad numbers' using errcode = 'P0001';
  end;
  if exists (select 1 from unnest(nums) x where x < 0 or (x > 36 and not (p_wheel = 'american' and x = 37)))
     or (select count(distinct x) from unnest(nums) x) <> cardinality(nums) then
    raise exception 'casino: bad numbers' using errcode = 'P0001';
  end if;
  if k = 'straight' then
    if cardinality(nums) <> 1 then raise exception 'casino: bad numbers' using errcode = 'P0001'; end if;
    return nums;
  elsif k = 'split' then
    if cardinality(nums) <> 2 then raise exception 'casino: bad numbers' using errcode = 'P0001'; end if;
    a := nums[1]; b := nums[2];
    if (p_wheel = 'european' and nums in ('{0,1}', '{0,2}', '{0,3}'))
       or (p_wheel = 'american' and nums in ('{0,1}', '{0,2}', '{2,37}', '{3,37}', '{0,37}')) then return nums; end if;
    if a >= 1 and b <= 36 and (b - a = 3 or (b - a = 1 and a % 3 <> 0)) then return nums; end if;
    raise exception 'casino: a split is two numbers side by side' using errcode = 'P0001';
  elsif k = 'street' then
    if cardinality(nums) = 3 and nums[1] >= 1 and nums[1] % 3 = 1 and nums = array[nums[1], nums[1] + 1, nums[1] + 2] then return nums; end if;
    raise exception 'casino: a street is one row of three' using errcode = 'P0001';
  elsif k = 'trio' then
    if (p_wheel = 'european' and nums in ('{0,1,2}', '{0,2,3}'))
       or (p_wheel = 'american' and nums in ('{0,1,2}', '{0,2,37}', '{2,3,37}')) then return nums; end if;
    raise exception 'casino: a trio is a zero with two numbers next to it' using errcode = 'P0001';
  elsif k = 'corner' then
    a := nums[1];
    if cardinality(nums) = 4 and a >= 1 and a <= 32 and a % 3 <> 0 and nums = array[a, a + 1, a + 3, a + 4] then return nums; end if;
    raise exception 'casino: a corner is four numbers in a square' using errcode = 'P0001';
  elsif k = 'first_four' then
    if p_wheel <> 'european' then raise exception 'casino: first four is a European bet' using errcode = 'P0001'; end if;
    return array[0, 1, 2, 3];
  elsif k = 'basket' then
    if p_wheel <> 'american' then raise exception 'casino: the top line is an American bet' using errcode = 'P0001'; end if;
    return array[0, 1, 2, 3, 37];
  elsif k = 'sixline' then
    a := nums[1];
    if cardinality(nums) = 6 and a >= 1 and a <= 31 and a % 3 = 1 and nums = array(select generate_series(a, a + 5)) then return nums; end if;
    raise exception 'casino: a six line is two rows side by side' using errcode = 'P0001';
  elsif k in ('dozen', 'column') then
    n := case when p_bet->>'n' ~ '^[123]$' then (p_bet->>'n')::int end;
    if n is null then raise exception 'casino: pick a %', k using errcode = 'P0001'; end if;
    if k = 'dozen' then return array(select generate_series(12 * (n - 1) + 1, 12 * n)); end if;
    return array(select x from generate_series(1, 36) x where (x - 1) % 3 = n - 1);
  elsif k = 'red' then return array(select x from generate_series(1, 36) x where public.casino_roulette_red(x));
  elsif k = 'black' then return array(select x from generate_series(1, 36) x where not public.casino_roulette_red(x));
  elsif k = 'odd' then return array(select x from generate_series(1, 36) x where x % 2 = 1);
  elsif k = 'even' then return array(select x from generate_series(1, 36) x where x % 2 = 0);
  elsif k = 'low' then return array(select generate_series(1, 18));
  elsif k = 'high' then return array(select generate_series(19, 36));
  end if;
  raise exception 'casino: unknown bet' using errcode = 'P0001';
end $$;

-- Internal: settle a spin of p_bets on p_pocket (tests pass the pocket).
create or replace function public.casino_roulette_resolve(p_uid uuid, p_wheel text, p_bets jsonb, p_pocket int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b jsonb; i int := 0; total bigint := 0; pay bigint := 0; amt bigint; cov int[]; wins jsonb := '[]'::jsonb;
        bets jsonb := '[]'::jsonb; b0 bigint; bal bigint; np int;
begin
  if p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  if p_bets is null or jsonb_typeof(p_bets) <> 'array' or jsonb_array_length(p_bets) < 1 or jsonb_array_length(p_bets) > 40 then
    raise exception 'casino: 1 to 40 bets a spin' using errcode = 'P0001';
  end if;
  np := case p_wheel when 'european' then 37 else 38 end;
  if p_pocket is null or p_pocket < 0 or p_pocket >= np then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  for b in select x from jsonb_array_elements(p_bets) x loop
    if jsonb_typeof(b->'amount') <> 'number' or (b->>'amount') !~ '^[0-9]+$' then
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
  perform public.casino_result_log(p_uid, 'roulette', p_wheel, total, bal - b0 + total,
    jsonb_build_object('pocket', p_pocket, 'wheel', p_wheel, 'bets', jsonb_array_length(p_bets), 'pay', pay));
  return jsonb_build_object('pocket', p_pocket, 'label', case when p_pocket = 37 then '00' else p_pocket::text end,
    'color', case when p_pocket in (0, 37) then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end,
    'wheel', p_wheel, 'total', total, 'payout', pay, 'paid', bal - b0 + total, 'wins', wins, 'bets', bets, 'balance', bal);
end $$;

-- Public: spin.
create or replace function public.casino_roulette_spin(p_wheel text, p_bets jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  return public.casino_roulette_resolve(u, p_wheel, p_bets,
    public.casino_rand_int(case p_wheel when 'european' then 37 else 38 end));
end $$;

revoke execute on function public.casino_roulette_pays(text) from public, anon, authenticated;
revoke execute on function public.casino_roulette_red(int) from public, anon, authenticated;
revoke execute on function public.casino_roulette_cover(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_roulette_resolve(uuid, text, jsonb, int) from public, anon, authenticated;
revoke execute on function public.casino_roulette_spin(text, jsonb) from public, anon;
grant execute on function public.casino_roulette_spin(text, jsonb) to authenticated;
