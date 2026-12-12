-- Picky's Losers Casino, real-casino depth (5 of 6): craps.
--
-- One table per player (a casino_rounds row, game 'craps', open while chips are
-- on the felt or a point is on; bet = chips riding). Bets (crapsLogic.js has the same rules):
--   Pass / Don't Pass (come-out only; bar 12 on the don't), Come / Don't Come
--   (point on), odds behind any of them (3-4-5x behind pass/come, lay up to 6x
--   behind don't), Place 4 5 6 8 9 10 (9:5, 7:5, 7:6), Field (2 pays double,
--   12 triple), Hardways 4 6 8 10 (7:1, 9:1), and one-roll props: Any Seven
--   4:1, Any Craps 7:1, Yo 15:1, Aces 30:1, Boxcars 30:1, Ace-Deuce 15:1.
-- Place bets, hardways and come odds are off on the come-out roll; place and
-- hardway wins stay up. Amounts that pay fractions must be multiples (place 6/8
-- by 6, odds on 5/9 by 2...) so every payout is whole and exact (true odds pay
-- true). Taking down: place bets, hardways and odds only.
--
-- casino_craps_roll(new_bets) places the new wagers (one debit, the room cap
-- applies to the roll's new money) and rolls two dice with casino_rand_int.
-- Every chip that comes back on a roll is ONE credit whose note.stake is every
-- stake that left the felt on that roll (winners and losers), so the odds
-- modifier only boosts a roll that truly won (a pass + don't pass hedge nets 0).
-- Additive only.

create or replace function public.casino_craps_frac(p_table text, p_n int)
returns int[] language sql immutable as $$
  select case p_table
    when 'true' then case p_n when 4 then '{2,1}'::int[] when 10 then '{2,1}' when 5 then '{3,2}' when 9 then '{3,2}' when 6 then '{6,5}' when 8 then '{6,5}' end
    when 'lay' then case p_n when 4 then '{1,2}'::int[] when 10 then '{1,2}' when 5 then '{2,3}' when 9 then '{2,3}' when 6 then '{5,6}' when 8 then '{5,6}' end
    when 'place' then case p_n when 4 then '{9,5}'::int[] when 10 then '{9,5}' when 5 then '{7,5}' when 9 then '{7,5}' when 6 then '{7,6}' when 8 then '{7,6}' end
    when 'hard' then case p_n when 4 then '{7,1}'::int[] when 10 then '{7,1}' when 6 then '{9,1}' when 8 then '{9,1}' end
  end
$$;

create or replace function public.casino_craps_prop(p_k text, p_sum int)
returns int language sql immutable as $$
  -- pays to 1 when it hits, 0 when it doesn't, null if not a prop
  select case p_k
    when 'any7' then case when p_sum = 7 then 4 else 0 end
    when 'anycraps' then case when p_sum in (2, 3, 12) then 7 else 0 end
    when 'yo' then case when p_sum = 11 then 15 else 0 end
    when 'aces' then case when p_sum = 2 then 30 else 0 end
    when 'boxcars' then case when p_sum = 12 then 30 else 0 end
    when 'acedeuce' then case when p_sum = 3 then 15 else 0 end
  end
$$;

-- Add one wager to a table state (validated). Same rules as addBet() in crapsLogic.js.
create or replace function public.casino_craps_add(p_state jsonb, p_w jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare k text := p_w->>'kind'; amt bigint; n int; bets jsonb := coalesce(p_state->'bets', '[]'::jsonb);
        pt int := (p_state->>'point')::int; i int; idx int := null; b jsonb; tg text; mx bigint; m int; lay boolean; bpt int;
begin
  -- a wager is {kind, amount, num, target} and nothing else (no dice, no payout)
  if jsonb_typeof(p_w) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_w) x where x not in ('kind', 'amount', 'num', 'target')) then
    raise exception 'casino: unknown bet' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_w->'amount') <> 'number' or (p_w->>'amount') !~ '^[0-9]+$' or (p_w->>'amount')::bigint < 1 then
    raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001';
  end if;
  amt := (p_w->>'amount')::bigint;
  n := case when p_w->>'num' ~ '^[0-9]{1,2}$' then (p_w->>'num')::int end;
  if k in ('pass', 'dont') then
    if pt is not null then raise exception 'casino: line bets go down on the come-out roll' using errcode = 'P0001'; end if;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k limit 1;
  elsif k in ('come', 'dcome') then
    if pt is null then raise exception 'casino: come bets need a point' using errcode = 'P0001'; end if;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k and x->'n' = 'null'::jsonb limit 1;
  elsif k = 'place' then
    if n is null or n not in (4, 5, 6, 8, 9, 10) then raise exception 'casino: place the 4, 5, 6, 8, 9 or 10' using errcode = 'P0001'; end if;
    m := (public.casino_craps_frac('place', n))[2];
    if amt % m <> 0 then raise exception 'casino: place the % in multiples of %', n, m using errcode = 'P0001'; end if;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k and (x->>'n')::int = n limit 1;
  elsif k = 'hard' then
    if n is null or n not in (4, 6, 8, 10) then raise exception 'casino: hardways are 4, 6, 8 and 10' using errcode = 'P0001'; end if;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k and (x->>'n')::int = n limit 1;
  elsif k = 'field' or public.casino_craps_prop(k, 7) is not null then
    n := null;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k limit 1;
  elsif k = 'odds' then
    tg := p_w->>'target';
    if tg in ('pass', 'dont') then
      if pt is null then raise exception 'casino: odds go behind the line once there is a point' using errcode = 'P0001'; end if;
      select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = tg limit 1;
      bpt := pt;
    elsif tg in ('come', 'dcome') then
      select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o)
       where x->>'k' = tg and n is not null and x->>'n' = n::text limit 1;
      bpt := n;
    else
      raise exception 'casino: odds behind what?' using errcode = 'P0001';
    end if;
    if idx is null then raise exception 'casino: no bet to put odds behind' using errcode = 'P0001'; end if;
    b := bets->idx;
    lay := tg in ('dont', 'dcome');
    mx := case when lay then 6 * (b->>'a')::bigint
               else (case bpt when 4 then 3 when 10 then 3 when 5 then 4 when 9 then 4 else 5 end) * (b->>'a')::bigint end;
    if (b->>'o')::bigint + amt > mx then raise exception 'casino: odds max is %', mx using errcode = 'P0001'; end if;
    m := (public.casino_craps_frac(case when lay then 'lay' else 'true' end, bpt))[2];
    if ((b->>'o')::bigint + amt) % m <> 0 then
      raise exception 'casino: odds on the % go in multiples of %', bpt, m using errcode = 'P0001';
    end if;
    return jsonb_build_object('point', p_state->'point',
      'bets', jsonb_set(bets, array[idx::text, 'o'], to_jsonb((b->>'o')::bigint + amt)));
  else
    raise exception 'casino: unknown bet' using errcode = 'P0001';
  end if;
  if idx is not null then
    bets := jsonb_set(bets, array[idx::text, 'a'], to_jsonb((bets->idx->>'a')::bigint + amt));
  else
    bets := bets || jsonb_build_array(jsonb_build_object('k', k, 'n', n, 'a', amt, 'o', 0));
  end if;
  if jsonb_array_length(bets) > 30 then raise exception 'casino: too many bets' using errcode = 'P0001'; end if;
  return jsonb_build_object('point', p_state->'point', 'bets', bets);
end $$;

-- Roll on a table state. Same as roll() in crapsLogic.js.
-- {state, results: [{k, n, result, stake, ret}], stake, ret, sum, dice}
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
      elsif s = 12 then res := res || jsonb_build_object('k', k, 'n', null, 'result', 'win', 'stake', a, 'ret', 4 * a);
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

create or replace function public.casino_craps_riding(p_state jsonb)
returns bigint language sql immutable as $$
  select coalesce(sum((x->>'a')::bigint + coalesce((x->>'o')::bigint, 0)), 0)::bigint
    from jsonb_array_elements(coalesce(p_state->'bets', '[]'::jsonb)) x
$$;

create or replace function public.casino_craps_view(p_uid uuid, p_round public.casino_rounds, p_last jsonb default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'round_id', p_round.id,
    'point', case when p_round.status = 'open' then p_round.state->'point' else 'null'::jsonb end,
    'bets', case when p_round.status = 'open' then coalesce(p_round.state->'bets', '[]'::jsonb) else '[]'::jsonb end,
    'riding', case when p_round.status = 'open' then p_round.bet else 0 end,
    'rolls', coalesce(p_round.state->'rolls', '[]'::jsonb),
    'last', p_last,
    'balance', (select balance from public.casino_wallets where user_id = p_uid))
$$;

-- Internal: place p_bets then roll p_d1, p_d2 (tests pass the dice).
create or replace function public.casino_craps_resolve(p_uid uuid, p_bets jsonb, p_d1 int, p_d2 int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; st jsonb; w jsonb; newmoney bigint := 0; out jsonb; b0 bigint; bal bigint; rolls jsonb;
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
  rolls := coalesce(r.state->'rolls', '[]'::jsonb) || jsonb_build_array(out->'dice');
  if jsonb_array_length(rolls) > 20 then rolls := rolls - 0; end if;
  update public.casino_rounds
     set state = (out->'state') || jsonb_build_object('rolls', rolls),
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

-- Internal: take a place bet, hardway or odds down.
create or replace function public.casino_craps_down(p_uid uuid, p_kind text, p_num int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.casino_rounds; bets jsonb; idx int; refund bigint; k text;
begin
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

-- ---------- public
create or replace function public.casino_craps_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid; r public.casino_rounds;
begin
  u := public.casino_require_loser();
  select * into r from public.casino_rounds where user_id = u and game = 'craps' and status = 'open';
  if r.id is null then
    return jsonb_build_object('round_id', null, 'point', null, 'bets', '[]'::jsonb, 'riding', 0, 'rolls', '[]'::jsonb,
      'balance', (select balance from public.casino_wallets where user_id = u));
  end if;
  return public.casino_craps_view(u, r, null);
end $$;

create or replace function public.casino_craps_roll(p_bets jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_craps_resolve(public.casino_require_loser(), p_bets,
    public.casino_rand_int(6) + 1, public.casino_rand_int(6) + 1);
end $$;

create or replace function public.casino_craps_take_down(p_kind text, p_num int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin return public.casino_craps_down(public.casino_require_loser(), p_kind, p_num); end $$;

revoke execute on function public.casino_craps_frac(text, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_prop(text, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_add(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_craps_apply_roll(jsonb, int, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_riding(jsonb) from public, anon, authenticated;
revoke execute on function public.casino_craps_view(uuid, public.casino_rounds, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_craps_resolve(uuid, jsonb, int, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_down(uuid, text, int) from public, anon, authenticated;
revoke execute on function public.casino_craps_state() from public, anon;
revoke execute on function public.casino_craps_roll(jsonb) from public, anon;
revoke execute on function public.casino_craps_take_down(text, int) from public, anon;
grant execute on function public.casino_craps_state() to authenticated;
grant execute on function public.casino_craps_roll(jsonb) to authenticated;
grant execute on function public.casino_craps_take_down(text, int) to authenticated;
