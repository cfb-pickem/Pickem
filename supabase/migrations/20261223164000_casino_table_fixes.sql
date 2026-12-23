-- Craps and roulette fixes from the 2026-12-23 bug hunt (TABLE-5, 7, 8, 14 and MONEY-12).
-- Craps: the marker board and the shooter's count carry on after a roll that empties the felt
--   (a field-only roll used to wipe them). state.hand is new: a table that doesn't have it yet
--   gets it at its next seven-out, and the page counts the list until then.
-- Craps: a take-down locks the wallet first, like a roll, so two tabs can't deadlock.
-- Roulette: no wheel (null) is refused; it played 38 pockets with both wheels' bets open.
-- Craps: the field pays double on 12, as docs/casino.md, the felt and the help always said (it paid triple).
-- Bodies are otherwise those of 20261212160300 / 160400. No data changes.

create index if not exists casino_rounds_craps_last on public.casino_rounds (user_id, id desc) where game = 'craps';

create or replace function public.casino_craps_view(p_uid uuid, p_round public.casino_rounds, p_last jsonb default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'round_id', p_round.id,
    'point', case when p_round.status = 'open' then p_round.state->'point' else 'null'::jsonb end,
    'bets', case when p_round.status = 'open' then coalesce(p_round.state->'bets', '[]'::jsonb) else '[]'::jsonb end,
    'riding', case when p_round.status = 'open' then p_round.bet else 0 end,
    'rolls', coalesce(p_round.state->'rolls', '[]'::jsonb),
    'hand', p_round.state->'hand',
    'last', p_last,
    'balance', (select balance from public.casino_wallets where user_id = p_uid))
$$;

create or replace function public.casino_craps_apply_roll(p_state jsonb, p_d1 int, p_d2 int)
returns jsonb language plpgsql immutable set search_path = public as $$
declare s int := p_d1 + p_d2; hard boolean := p_d1 = p_d2; pt int := (p_state->>'point')::int; co boolean;
        keep jsonb := '[]'::jsonb; res jsonb := '[]'::jsonb; b jsonb; k text; a bigint; o bigint; n int; f int[];
        st bigint := 0; rt bigint := 0; np int; pp int;
begin
  if p_d1 is null or p_d2 is null or p_d1 not between 1 and 6 or p_d2 not between 1 and 6 then
    raise exception 'casino: bad dice' using errcode = 'P0001';
  end if;
  co := pt is null;
  for b in select x from jsonb_array_elements(coalesce(p_state->'bets', '[]'::jsonb)) with ordinality t(x, i) order by i loop
    k := b->>'k'; a := (b->>'a')::bigint; o := coalesce((b->>'o')::bigint, 0); n := (b->>'n')::int;
    if k = 'pass' then
      if co then
        if s in (7, 11) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 2 * a);
        elsif s in (2, 3, 12) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0);
        else keep := keep || b; end if;
      elsif s = pt then f := public.casino_craps_frac('true', pt);
        res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a + o, 'ret', 2 * a + o + o * f[1] / f[2]);
      elsif s = 7 then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a + o, 'ret', 0);
      else keep := keep || b; end if;
    elsif k = 'dont' then
      if co then
        if s in (2, 3) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 2 * a);
        elsif s = 12 then keep := keep || b;
        elsif s in (7, 11) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0);
        else keep := keep || b; end if;
      elsif s = 7 then f := public.casino_craps_frac('lay', pt);
        res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a + o, 'ret', 2 * a + o + o * f[1] / f[2]);
      elsif s = pt then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a + o, 'ret', 0);
      else keep := keep || b; end if;
    elsif k = 'come' then
      if n is null then
        if s in (7, 11) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 2 * a);
        elsif s in (2, 3, 12) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0);
        else keep := keep || jsonb_set(b, '{n}', to_jsonb(s)); end if;
      elsif s = n then
        if co then res := res || jsonb_build_object('k', k, 'n', n, 'result', 'win', 'stake', a + o, 'ret', 2 * a + o);
        else f := public.casino_craps_frac('true', n);
          res := res || jsonb_build_object('k', k, 'n', n, 'result', 'win', 'stake', a + o, 'ret', 2 * a + o + o * f[1] / f[2]); end if;
      elsif s = 7 then
        res := res || jsonb_build_object('k', k, 'n', n, 'result', 'lose', 'stake', a + o, 'ret', case when co then o else 0 end);
      else keep := keep || b; end if;
    elsif k = 'dcome' then
      if n is null then
        if s in (2, 3) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 2 * a);
        elsif s = 12 then keep := keep || b;
        elsif s in (7, 11) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0);
        else keep := keep || jsonb_set(b, '{n}', to_jsonb(s)); end if;
      elsif s = 7 then f := public.casino_craps_frac('lay', n);
        res := res || jsonb_build_object('k', k, 'n', n, 'result', 'win', 'stake', a + o, 'ret', 2 * a + o + o * f[1] / f[2]);
      elsif s = n then res := res || jsonb_build_object('k', k, 'n', n, 'result', 'lose', 'stake', a + o, 'ret', 0);
      else keep := keep || b; end if;
    elsif k = 'place' then
      if co then keep := keep || b;
      elsif s = n then f := public.casino_craps_frac('place', n);
        res := res || jsonb_build_object('k', k, 'n', n, 'result', 'win', 'stake', 0, 'ret', a * f[1] / f[2]);
        keep := keep || b;
      elsif s = 7 then res := res || jsonb_build_object('k', k, 'n', n, 'result', 'lose', 'stake', a, 'ret', 0);
      else keep := keep || b; end if;
    elsif k = 'hard' then
      if co then keep := keep || b;
      elsif s = n and hard then f := public.casino_craps_frac('hard', n);
        res := res || jsonb_build_object('k', k, 'n', n, 'result', 'win', 'stake', 0, 'ret', a * f[1] / f[2]);
        keep := keep || b;
      elsif s = n or s = 7 then res := res || jsonb_build_object('k', k, 'n', n, 'result', 'lose', 'stake', a, 'ret', 0);
      else keep := keep || b; end if;
    elsif k = 'field' then
      if s = 2 then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 3 * a);
      elsif s = 12 then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 3 * a);
      elsif s in (3, 4, 9, 10, 11) then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 2 * a);
      else res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0); end if;
    else
      pp := public.casino_craps_prop(k, s);
      if pp is null then raise exception 'casino: unknown bet on the table' using errcode = 'P0001'; end if;
      if pp > 0 then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', a * (pp + 1));
      else res := res || jsonb_build_object('k', k, 'n', null, 'result', 'lose', 'stake', a, 'ret', 0); end if;
    end if;
  end loop;
  np := pt;
  if co then if s in (4, 5, 6, 8, 9, 10) then np := s; end if;
  elsif s = 7 or s = pt then np := null; end if;
  select coalesce(sum((x->>'stake')::bigint), 0), coalesce(sum((x->>'ret')::bigint), 0) into st, rt from jsonb_array_elements(res) x;
  return jsonb_build_object('state', jsonb_build_object('point', np, 'bets', keep), 'results', res,
    'stake', st, 'ret', rt, 'sum', s, 'dice', jsonb_build_array(p_d1, p_d2));
end $$;

create or replace function public.casino_craps_resolve(p_uid uuid, p_bets jsonb, p_d1 int, p_d2 int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; st jsonb; w jsonb; newmoney bigint := 0; out jsonb; b0 bigint; bal bigint; rolls jsonb; prev jsonb; hand int;
begin
  if p_bets is not null and jsonb_typeof(p_bets) <> 'array' then raise exception 'casino: bets are a list' using errcode = 'P0001'; end if;
  if coalesce(jsonb_array_length(p_bets), 0) > 30 then raise exception 'casino: too many bets' using errcode = 'P0001'; end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  select * into r from public.casino_rounds where user_id = p_uid and game = 'craps' and status = 'open' for update;
  st := coalesce(r.state, jsonb_build_object('point', null, 'bets', '[]'::jsonb));
  for w in select x from jsonb_array_elements(coalesce(p_bets, '[]'::jsonb)) x loop
    st := public.casino_craps_add(st, w);
    newmoney := newmoney + (w->>'amount')::bigint;
  end loop;
  prev := coalesce(r.state, (select x.state from public.casino_rounds x where x.user_id = p_uid and x.game = 'craps' order by x.id desc limit 1));
  if public.casino_craps_riding(st) = 0 then raise exception 'casino: put a bet down first' using errcode = 'P0001'; end if;
  if r.id is null then
    begin
      insert into public.casino_rounds (user_id, game, status, bet, state)
      values (p_uid, 'craps', 'open', 0, st || jsonb_build_object('rolls', '[]'::jsonb)) returning * into r;
    exception when unique_violation then
      raise exception 'casino: one craps table at a time' using errcode = 'P0001';
    end;
  end if;
  if newmoney > 0 then
    perform public.casino_take_bet(p_uid, 'craps', newmoney, jsonb_build_object('round_id', r.id, 'what', 'bets', 'new', p_bets));
  end if;
  select balance into b0 from public.casino_wallets where user_id = p_uid;
  out := public.casino_craps_apply_roll(st, p_d1, p_d2);
  if (out->>'ret')::bigint > 0 then
    perform public.casino_apply(p_uid, 'craps', (out->>'ret')::bigint,
      jsonb_build_object('round_id', r.id, 'stake', (out->>'stake')::bigint, 'dice', out->'dice'));
  end if;
  select balance into bal from public.casino_wallets where user_id = p_uid;
  -- the marker board carries on from the last round; hand = this shooter's rolls (a seven-out passes the dice)
  rolls := coalesce(prev->'rolls', '[]'::jsonb) || jsonb_build_array(out->'dice');
  hand := case when st->>'point' is not null and (out->>'sum')::int = 7 then 0
               when jsonb_array_length(rolls) = 1 then 1 else (prev->>'hand')::int + 1 end;
  if jsonb_array_length(rolls) > 20 then rolls := rolls - 0; end if;
  update public.casino_rounds
     set state = (out->'state') || jsonb_build_object('rolls', rolls, 'hand', hand),
         bet = public.casino_craps_riding(out->'state'),
         status = case when public.casino_craps_riding(out->'state') = 0 and out->'state'->>'point' is null then 'done' else 'open' end,
         payout = coalesce(payout, 0) + (out->>'ret')::bigint, updated_at = now()
   where id = r.id returning * into r;
  if (out->>'stake')::bigint > 0 or (out->>'ret')::bigint > 0 then
    perform public.casino_result_log(p_uid, 'craps', 'roll', (out->>'stake')::bigint, bal - b0,
      jsonb_build_object('dice', out->'dice', 'sum', out->'sum', 'point', out->'state'->'point', 'results', out->'results'));
  end if;
  return public.casino_craps_view(p_uid, r, out - 'state');
end $$;

create or replace function public.casino_craps_down(p_uid uuid, p_kind text, p_num int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; bets jsonb; idx int; refund bigint; k text;
begin
  perform 1 from public.casino_wallets where user_id = p_uid for update;   -- the wallet first, like a roll
  select * into r from public.casino_rounds where user_id = p_uid and game = 'craps' and status = 'open' for update;
  if r.id is null then raise exception 'casino: nothing there' using errcode = 'P0001'; end if;
  bets := r.state->'bets';
  if p_kind in ('place', 'hard') then
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = p_kind and (x->>'n')::int = p_num limit 1;
    if idx is null then raise exception 'casino: nothing there' using errcode = 'P0001'; end if;
    refund := (bets->idx->>'a')::bigint;
    bets := bets - idx;
  elsif p_kind in ('pass_odds', 'dont_odds', 'come_odds', 'dcome_odds') then
    k := split_part(p_kind, '_', 1);
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o)
     where x->>'k' = k and (k in ('pass', 'dont') or (x->>'n')::int = p_num) limit 1;
    if idx is null or coalesce((bets->idx->>'o')::bigint, 0) = 0 then raise exception 'casino: no odds there' using errcode = 'P0001'; end if;
    refund := (bets->idx->>'o')::bigint;
    bets := jsonb_set(bets, array[idx::text, 'o'], '0');
  else
    raise exception 'casino: only place bets, hardways and odds come down' using errcode = 'P0001';
  end if;
  perform public.casino_apply(p_uid, 'craps', refund, jsonb_build_object('round_id', r.id, 'stake', refund, 'refund', true, 'what', 'take down'));
  update public.casino_rounds
     set state = jsonb_set(state, '{bets}', bets), bet = public.casino_craps_riding(jsonb_build_object('bets', bets)),
         status = case when public.casino_craps_riding(jsonb_build_object('bets', bets)) = 0 and state->>'point' is null then 'done' else 'open' end,
         updated_at = now()
   where id = r.id returning * into r;
  return public.casino_craps_view(p_uid, r, null);
end $$;

create or replace function public.casino_craps_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid; r public.casino_rounds; prev jsonb;
begin
  u := public.casino_require_loser();
  select * into r from public.casino_rounds where user_id = u and game = 'craps' and status = 'open';
  if r.id is null then
    select x.state into prev from public.casino_rounds x where x.user_id = u and x.game = 'craps' order by x.id desc limit 1;
    return jsonb_build_object('round_id', null, 'point', null, 'bets', '[]'::jsonb, 'riding', 0,
      'rolls', coalesce(prev->'rolls', '[]'::jsonb), 'hand', prev->'hand',
      'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  return public.casino_craps_view(u, r, null);
end $$;

create or replace function public.casino_roulette_cover(p_wheel text, p_bet jsonb)
returns int[] language plpgsql immutable set search_path = public as $$
declare k text := p_bet->>'kind'; nums int[]; n int; a int; b int; z int[][];
begin
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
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
  perform public.casino_result_log(p_uid, 'roulette', p_wheel, total, bal - b0 + total,
    jsonb_build_object('pocket', p_pocket, 'wheel', p_wheel, 'bets', jsonb_array_length(p_bets), 'pay', pay));
  return jsonb_build_object('pocket', p_pocket, 'label', case when p_pocket = 37 then '00' else p_pocket::text end,
    'color', case when p_pocket in (0, 37) then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end,
    'wheel', p_wheel, 'total', total, 'payout', pay, 'paid', bal - b0 + total, 'wins', wins, 'bets', bets, 'balance', bal);
end $$;

create or replace function public.casino_roulette_spin(p_wheel text, p_bets jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_wheel is null or p_wheel not in ('european', 'american') then raise exception 'casino: pick a wheel' using errcode = 'P0001'; end if;
  return public.casino_roulette_resolve(u, p_wheel, p_bets,
    public.casino_rand_int(case p_wheel when 'european' then 37 else 38 end));
end $$;

revoke execute on function public.casino_craps_view(uuid, public.casino_rounds, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_craps_apply_roll(jsonb, int, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_resolve(uuid, jsonb, int, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_down(uuid, text, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_state() from public, anon;
revoke execute on function public.casino_roulette_cover(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_roulette_resolve(uuid, text, jsonb, int) from public, anon, authenticated;
revoke execute on function public.casino_roulette_spin(text, jsonb) from public, anon;
grant execute on function public.casino_craps_state() to authenticated;
grant execute on function public.casino_roulette_spin(text, jsonb) to authenticated;
