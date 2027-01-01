-- The promo desk's check counts Bowl Night's bonus (uptime fix, 2026-12-31). Additive and re-runnable; nothing is dropped or deleted.
-- While a bowl is live, a win has about a 1 in 5 chance of a bowl bonus on top (casino_bowl_ledger_trg). casino_promo_exercise left that
-- row out of its sums, so the free spin and win boost checks failed by luck: the daily canary paused a good offer kind, and the check
-- before a DM voided good offers ("free spin did not pay out right", "win boost did not pay exactly"). No payout changes, only the check.
CREATE OR REPLACE FUNCTION public.casino_promo_exercise(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.casino_promo_offers; u uuid; b0 bigint; b1 bigint; want bigint; r jsonb; p jsonb; m0 bigint;
begin
  select * into o from public.casino_promo_offers where id = p_id;
  u := o.user_id; p := o.params;
  select balance into b0 from public.casino_wallets where user_id = u;
  if o.kind = 'free_roulette' then   -- red on pocket 1 wins the stake once; asking again pays nothing
    want := (p->>'stake')::bigint;
    r := public.casino_promo_roulette_resolve(u, p_id, '{"kind": "red"}', 1);
    r := public.casino_promo_roulette_resolve(u, p_id, '{"kind": "black"}', 2);
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or b1 - b0 <> want or o.paid <> want or not (r->>'replay')::boolean then
      return jsonb_build_object('ok', false, 'why', 'free roulette spin did not pay exactly once', 'expect', want, 'got', b1 - b0);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0);
  end if;
  r := public.casino_promo_redeem_core(u, p_id);
  select * into o from public.casino_promo_offers where id = p_id;
  if o.mech = 'chips' then
    want := (p->>'amount')::bigint;
    select balance into b1 from public.casino_wallets where user_id = u;
    if o.status <> 'used' or b1 - b0 <> want or o.paid <> want then
      return jsonb_build_object('ok', false, 'why', 'chips not credited exactly', 'expect', want, 'got', b1 - b0);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0);
  end if;
  if o.status <> 'armed' then
    return jsonb_build_object('ok', false, 'why', 'redeem did not arm it', 'got', o.status);
  end if;
  if o.mech = 'free_spins' then
    select balance into b0 from public.casino_wallets where user_id = u;
    select coalesce(max(l.id), 0) into m0 from public.casino_ledger l where l.user_id = u;
    r := public.casino_promo_spin_resolve(u, p_id, array[0, 0, 0]);
    select balance into b1 from public.casino_wallets where user_id = u;
    b1 := b1 - (select coalesce(sum(l.delta), 0) from public.casino_ledger l where l.user_id = u and l.id > m0 and l.game = 'bowl');   -- Bowl Night's bonus isn't the spin's
    select * into o from public.casino_promo_offers where id = p_id;
    if o.spins_left <> (p->>'spins')::int - 1 or b1 - b0 <> (r->>'won')::bigint or b1 - b0 < 0
       or b1 - b0 < (r->>'payout')::bigint then
      return jsonb_build_object('ok', false, 'why', 'free spin did not pay out right', 'got', r);
    end if;
    return jsonb_build_object('ok', true, 'expect', 'spin free', 'got', b1 - b0);
  end if;
  -- Armed mechanics: make the game event happen through casino_apply, the call every game makes.
  if b0 < 1000 then perform public.casino_apply(u, 'test', 1000 - b0, '{"what": "promo exercise float"}'); end if;
  if o.mech = 'reload_match' then
    want := least((p->>'cap')::bigint, 1000 * ((p->>'mult')::int - 1));
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_apply(u, 'broke', 1000, '{"what": "promo exercise reload"}');
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want or b1 - b0 <> 1000 + want then
      return jsonb_build_object('ok', false, 'why', 'reload match did not pay exactly', 'expect', want, 'got', b1 - b0 - 1000);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0 - 1000);
  end if;
  if o.mech = 'insurance' then
    want := least((p->>'cap')::bigint, 500);
    perform public.casino_apply(u, 'blackjack', -500, '{"table": "-1", "hand": "1", "kind": "bet", "what": "promo exercise"}');
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_promo_insure(u);
    select balance into b1 from public.casino_wallets where user_id = u;
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want or b1 - b0 <> want then
      return jsonb_build_object('ok', false, 'why', 'insurance did not refund exactly', 'expect', want, 'got', b1 - b0);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', b1 - b0);
  end if;
  if o.mech = 'win_boost' then
    select balance into b0 from public.casino_wallets where user_id = u;
    perform public.casino_take_bet(u, 'slots', 100, '{"bet": 100, "what": "promo exercise"}');
    perform public.casino_apply(u, 'slots', 1000, '{"bet": 100, "what": "promo exercise"}');
    select balance into b1 from public.casino_wallets where user_id = u;
    -- the win row's net (Diamond / room bonus included) is what the boost is a share of
    select public.casino_feed_net(l) into want from public.casino_ledger l
     where l.user_id = u and l.game = 'slots' and l.delta > 0 order by l.id desc limit 1;
    want := greatest(1, least((p->>'cap')::bigint, floor(want * (p->>'pct')::int / 100.0)::bigint));
    select * into o from public.casino_promo_offers where id = p_id;
    if o.status <> 'used' or o.paid <> want
       or b1 - b0 <> (select sum(l.delta) from public.casino_ledger l where l.user_id = u and l.id > o.arm_mark
                        and (l.game in ('slots', 'bowl') or (l.game = 'promo' and l.note->>'offer' = o.id::text))) then
      return jsonb_build_object('ok', false, 'why', 'win boost did not pay exactly', 'expect', want, 'got', o.paid);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', o.paid);
  end if;
  return jsonb_build_object('ok', false, 'why', 'unknown mechanic');
end $function$;
