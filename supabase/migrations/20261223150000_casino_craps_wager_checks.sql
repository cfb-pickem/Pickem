-- Craps: two wagers the page never sends, but anyone could with the API (found 2026-12-23).
-- 1. No "amount" key: NULL slipped past the number check, the roll's total became NULL and
--    nothing was charged, while the other bets on the roll still paid. Now refused.
-- 2. A "num" on a come / don't come bet put it straight on that number (a Don't Come on the
--    4 at even money favours the player 2 to 1). Now ignored, as crapsLogic.js always did.
-- Same function as 20261212160400 otherwise. No data changes.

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
  if jsonb_typeof(p_w->'amount') is distinct from 'number' or (p_w->>'amount') !~ '^[0-9]+$' or (p_w->>'amount')::bigint < 1 then
    raise exception 'casino: bet amounts are whole Picky Bucks' using errcode = 'P0001';
  end if;
  amt := (p_w->>'amount')::bigint;
  n := case when p_w->>'num' ~ '^[0-9]{1,2}$' then (p_w->>'num')::int end;
  if k in ('pass', 'dont') then
    n := null;
    if pt is not null then raise exception 'casino: line bets go down on the come-out roll' using errcode = 'P0001'; end if;
    select o - 1 into idx from jsonb_array_elements(bets) with ordinality t(x, o) where x->>'k' = k limit 1;
  elsif k in ('come', 'dcome') then
    n := null;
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
