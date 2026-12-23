-- The underground casino (Charlie, 2026-12-23: "You met a shady character in the alley and got invited to an
-- underground casino away from the mob. They give you one free $75k roulette spin"). Play money.
-- Additive and re-runnable: create or replace only. No table changes, no DROP / DELETE / TRUNCATE.
--
-- A hand-sent offer like the apology and the Diamond gift: kind 'free_roulette', mech chips, params
-- {"game": "roulette", "stake": 75000, "budget_exempt": true}. It is NOT in casino_promo_kinds(), so the runner,
-- the bandit and the daily canary never see it; casino_promo_validate / casino_promo_exercise do know it.
--   * One spin, any ONE bet the European table takes, a straight number included (35 to 1 = 2,625,000; Charlie,
--     12-23: "Yes let him do it"). No table limit applies: nothing is staked from the wallet.
--   * The pocket is the roulette table's own draw (casino_rand_int(37)); the numbers a bet covers and what it
--     pays are the table's own functions (casino_roulette_cover, casino_roulette_pays). Never steered.
--   * Free bet: a win credits only the winnings (stake x what the bet pays), one 'promo' ledger row; a loss moves nothing.
--     The free stake never touches the wallet, so it can't be cashed, needs no balance, isn't wagering for a
--     bonus clock, and no room minimum, room odds or Diamond bonus changes the numbers on the card.
--   * No bet clock on the winnings: casino_promo_wager_terms only covers params.amount (chips handed over).
--   * Once, under the wallet and offer row locks. Asking again returns the same result and moves no money.
--   * The page's call ends in _spin and is on no allow list, so casino_door treats it as a bet (human pass).
--   * budget_exempt on this one offer keeps it out of the giveaway caps (casino_giveaway_exempt); caps unchanged.

-- Internal: play the spin on p_pocket (the tests pass the pocket).
create or replace function public.casino_promo_roulette_resolve(p_uid uuid, p_id bigint, p_bet jsonb, p_pocket int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b bigint; k text; bet jsonb; cov int[]; stake bigint; won bigint := 0;
begin
  select balance into b from public.casino_wallets where user_id = p_uid for update;   -- wallet, then offer
  if b is null then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  select * into o from public.casino_promo_offers where id = p_id for update;
  if o.id is null or o.user_id is distinct from p_uid or o.kind <> 'free_roulette' then
    raise exception 'casino: no such offer' using errcode = 'P0001';
  end if;
  if o.status = 'used' then   -- a double tap, a second tab, a lost answer: the same spin, no money
    return jsonb_build_object('ok', true, 'replay', true, 'balance', b, 'offer', public.casino_promo_view(o));
  end if;
  if o.status = 'void' then raise exception 'casino: offer withdrawn' using errcode = 'P0001'; end if;
  if o.status <> 'offered' or o.expires_at <= now() then
    raise exception 'casino: offer expired' using errcode = 'P0001';
  end if;
  if p_pocket is null or p_pocket < 0 or p_pocket > 36 then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  cov := public.casino_roulette_cover('european', p_bet);   -- the table's own rules: refuses anything it wouldn't take
  k := p_bet->>'kind';
  bet := jsonb_build_object('kind', k)
         || case when k in ('dozen', 'column') then jsonb_build_object('n', (p_bet->>'n')::int)
                 when k in ('straight', 'split', 'street', 'trio', 'corner', 'sixline') then jsonb_build_object('nums', to_jsonb(cov))
                 else '{}'::jsonb end;
  stake := (o.params->>'stake')::bigint;
  if p_pocket = any(cov) then
    won := stake * public.casino_roulette_pays(k);
    b := public.casino_apply(p_uid, 'promo', won, jsonb_build_object('offer', o.id, 'kind', o.kind,
           'what', 'free roulette spin', 'on', bet, 'pocket', p_pocket, 'stake', stake));
  end if;
  update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(), paid = won,
         result = bet || jsonb_build_object('pocket', p_pocket, 'won', won, 'stake', stake,
           'color', case when p_pocket = 0 then 'green' when public.casino_roulette_red(p_pocket) then 'red' else 'black' end)
   where id = o.id returning * into o;
  return jsonb_build_object('ok', true, 'replay', false, 'balance', b, 'offer', public.casino_promo_view(o));
end $$;

-- Public: spin it. p_bet = {"kind": "red"}, {"kind": "dozen", "n": 2} or {"kind": "straight", "nums": [17]}.
create or replace function public.casino_offer_roulette_spin(p_id bigint, p_bet jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return public.casino_promo_roulette_resolve(u, p_id, p_bet, public.casino_rand_int(37));
end $$;

-- Issue one (service key: server/casino_underground.py). One open at a time per player.
create or replace function public.casino_promo_issue_roulette(p_uid uuid, p_stake bigint, p_why text, p_hours integer default 72)
returns bigint language plpgsql security definer set search_path = public as $$
declare p jsonb := jsonb_build_object('game', 'roulette', 'stake', p_stake, 'budget_exempt', true); nid bigint; tid bigint;
begin
  if not coalesce(public.casino_promo_bounds_ok('chips', p), false) then
    raise exception 'casino: offer params out of bounds' using errcode = 'P0001';
  end if;
  if p_hours is null or p_hours < 1 or p_hours > 336 then
    raise exception 'casino: offer expiry out of bounds' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;   -- two issues at once queue up
  if not found then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  if exists (select 1 from public.casino_promo_offers where user_id = p_uid and kind = 'free_roulette'
                and status = 'offered' and expires_at > now()) then
    raise exception 'casino: that player already has a free roulette spin' using errcode = 'P0001';
  end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  insert into public.casino_promo_offers (user_id, team_id, kind, mech, params, segment, why, source, expires_at)
  values (p_uid, tid, 'free_roulette', 'chips', p, 'underground', p_why, 'promo', now() + make_interval(hours => p_hours))
  returning id into nid;
  return nid;
end $$;

-- Dry run: issue + validate, all rolled back. Nothing is written.
create or replace function public.casino_promo_preview_roulette(p_uid uuid, p_stake bigint, p_why text, p_hours integer default 72)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  begin
    res := public.casino_promo_validate(public.casino_promo_issue_roulette(p_uid, p_stake, p_why, p_hours));
    raise exception using errcode = 'P0099', message = 'promo preview rollback';
  exception
    when sqlstate 'P0099' then null;
    when others then res := jsonb_build_object('ok', false, 'why', sqlerrm);
  end;
  return res;
end $$;

-- ---------- The four promo functions that have to know the kind ----------
-- Each is its latest version (20261213080000, 20261213180000, 20261212200000) plus the free_roulette branch.

CREATE OR REPLACE FUNCTION public.casino_promo_bounds_ok(p_mech text, p jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case p_mech
    -- chips: a fixed amount, (Picky's apology) a top-up to top_to when claimed, or
    -- (Picky's Diamond gift) {"grant": "diamond"}: no money, the Diamond tier. A fixed amount
    -- may carry a wagering clock: wager (100..amount) within wager_min (1..60) minutes.
    when 'chips' then case when p ? 'grant' then p = '{"grant": "diamond"}'::jsonb
                           -- (the underground casino) one free roulette spin: never chips up front
                           when p ? 'stake' then p->>'game' = 'roulette' and not (p ? 'amount')
                                                 and (p->>'stake')::bigint between 1000 and 75000
                           when p ? 'top_to' then (p->>'top_to')::bigint between 1000 and 100000
                           else (p->>'amount')::bigint between 100 and 25000
                                and (not (p ? 'wager') or ((p->>'wager')::bigint between 100 and (p->>'amount')::bigint
                                                           and coalesce((p->>'wager_min')::int, 0) between 1 and 60)) end
    when 'reload_match' then (p->>'mult')::int between 2 and 3 and (p->>'cap')::bigint between 100 and 5000
    when 'insurance' then (p->>'cap')::bigint between 100 and 10000
    when 'free_spins' then (p->>'spins')::int between 1 and 20 and (p->>'bet')::bigint between 10 and 1000
    when 'win_boost' then (p->>'pct')::int between 5 and 100 and (p->>'cap')::bigint between 100 and 25000
    else false end
$function$;

CREATE OR REPLACE FUNCTION public.casino_promo_view(o casino_promo_offers)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p jsonb := o.params; title text; line text; t jsonb := public.casino_promo_wager_terms(o);
begin
  case o.mech
    when 'chips' then
      if o.kind = 'diamond_gift' then
        title := 'Free Diamond Club membership';
        line := 'Courtesy of Picky, no reloads required: every win at Blackjack, Slots, Video Poker and the Races pays you '
                || (public.casino_tiers()->0->>'pct') || '% more, plus the Diamond badge.';
        return jsonb_build_object('id', o.id, 'kind', o.kind, 'mech', o.mech, 'title', title, 'line', line,
          'status', o.status, 'expires_at', o.expires_at, 'arm_until', o.arm_until, 'spins_left', o.spins_left,
          'paid', o.paid, 'params', o.params, 'result', o.result);
      end if;
      if o.kind = 'free_roulette' then
        title := 'The underground casino';
        line := 'One free ' || to_char((p->>'stake')::bigint, 'FM999,999') || ' roulette spin, on the house. Put it on any one bet. Win and the winnings are yours: '
                || to_char((p->>'stake')::bigint, 'FM999,999') || ' on red or black, up to ' || to_char(35 * (p->>'stake')::bigint, 'FM999,999,999')
                || ' on a single number. The free stake itself stays with the house. Lose and it costs you nothing.';
        return jsonb_build_object('id', o.id, 'kind', o.kind, 'mech', o.mech, 'title', title, 'line', line,
          'status', o.status, 'expires_at', o.expires_at, 'arm_until', o.arm_until, 'spins_left', o.spins_left,
          'paid', o.paid, 'params', o.params, 'result', o.result);
      end if;
      if o.kind = 'apology' then
        title := 'Sorry I messed up';
        line := 'Picky tops your wallet up to ' || to_char((p->>'top_to')::bigint, 'FM999,999,999') || ' Picky Bucks'
                || case when coalesce((p->>'invite')::boolean, false) then ', and your Vegas invitation is yours.' else '.' end;
        return jsonb_build_object('id', o.id, 'kind', o.kind, 'mech', o.mech, 'title', title, 'line', line,
          'status', o.status, 'expires_at', o.expires_at, 'arm_until', o.arm_until, 'spins_left', o.spins_left,
          'paid', o.paid, 'params', o.params, 'result', o.result);
      end if;
      title := to_char((p->>'amount')::bigint, 'FM999,999,999') || ' free Picky Bucks';
      line := case o.kind when 'bounce_back' then 'Rough night.'
                          when 'comeback' then 'Picky missed taking your money. Welcome back.'
                          when 'streak' then 'You keep showing up. Picky noticed. Don''t make it weird.'
                          else 'On the house. Picky will win it back.' end
              || ' Catch: once you accept, you''ve got ' || (t->>'mins') || ' minutes to put '
              || case when (t->>'need')::bigint = (p->>'amount')::bigint then 'all of it'
                      else to_char((t->>'need')::bigint, 'FM999,999') end
              || ' in play. Whatever you don''t bet goes back to Picky.';
    when 'reload_match' then
      title := 'Next reload pays ' || (p->>'mult') || 'x';
      line := 'Your next reload pays up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || ' extra'
              || case when o.kind = 'tier_push' then '. Diamond is right there, loser.' else '.' end;
    when 'insurance' then
      title := 'Blackjack insurance';
      line := 'Your next losing blackjack hand comes back, up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || '.';
    when 'free_spins' then
      title := (p->>'spins') || ' free spins';
      line := (p->>'spins') || ' slot spins at ' || to_char((p->>'bet')::bigint, 'FM999,999') || ' each, on Picky.';
    when 'win_boost' then
      title := 'Vegas boost: +' || (p->>'pct') || '% on your next win';
      line := 'Your next win at slots, video poker, blackjack or the races pays ' || (p->>'pct')
              || '% more, up to ' || to_char((p->>'cap')::bigint, 'FM999,999') || '. Vegas is calling.';
  end case;
  return jsonb_build_object('id', o.id, 'kind', o.kind, 'mech', o.mech, 'title', title, 'line', line,
    'status', o.status, 'expires_at', o.expires_at, 'arm_until', o.arm_until, 'spins_left', o.spins_left,
    'paid', o.paid, 'params', o.params, 'result', o.result,
    'pop', coalesce((p->>'pop')::boolean, false) and o.status = 'offered',
    'terms', t,
    'clock', public.casino_promo_clock_view(o));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_promo_redeem_core(p_uid uuid, p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.casino_promo_offers; b bigint; msg text; amt bigint; mark bigint; t jsonb;
begin
  select * into o from public.casino_promo_offers where id = p_id for update;
  if o.id is null or o.user_id is distinct from p_uid then
    raise exception 'casino: no such offer' using errcode = 'P0001';
  end if;
  if o.status in ('used', 'armed') then raise exception 'casino: offer already used' using errcode = 'P0001'; end if;
  if o.status = 'void' then raise exception 'casino: offer withdrawn' using errcode = 'P0001'; end if;
  if o.status = 'expired' or o.expires_at <= now() then
    raise exception 'casino: offer expired' using errcode = 'P0001';
  end if;
  select balance into b from public.casino_wallets where user_id = p_uid;
  if b is null then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  if o.kind = 'free_roulette' then   -- the spin is the claim (casino_offer_roulette_spin): nothing to hand over here
    raise exception 'casino: pick your bet on the card first. Refresh the page if you don''t see it.' using errcode = 'P0001';
  end if;
  if o.kind = 'diamond_gift' then
    insert into public.casino_cheat_grants (user_id, team_id, why, asked)
    values (p_uid, o.team_id, 'promo diamond gift', 'offer ' || o.id) on conflict (user_id) do nothing;
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(), paid = 0
     where id = o.id returning * into o;
    msg := 'Done. You''re a Diamond member: every win pays you ' || (public.casino_tier(p_uid)->>'pct') || '% more.';
  elsif o.kind = 'apology' then
    amt := greatest(0, (o.params->>'top_to')::bigint - b);
    if amt > 0 then
      b := public.casino_apply(p_uid, 'promo', amt,
             jsonb_build_object('offer', o.id, 'kind', 'apology', 'what', 'Picky''s apology'));
    end if;
    if coalesce((o.params->>'invite')::boolean, false) then
      perform public.casino_vip_sync(p_uid);
      update public.casino_vip set paid_invite = invite_no, updated_at = now()
       where user_id = p_uid and status = 'invited';
    end if;
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(), paid = amt
     where id = o.id returning * into o;
    msg := 'Done. Your wallet is at ' || to_char(b, 'FM999,999,999') || ' Picky Bucks.'
           || case when coalesce((o.params->>'invite')::boolean, false)
                   and exists (select 1 from public.casino_vip v where v.user_id = p_uid and v.status = 'invited')
              then ' Your Vegas invitation is waiting.' else '' end;
  elsif o.mech = 'chips' then
    t := public.casino_promo_wager_terms(o);
    mark := coalesce((select max(l.id) from public.casino_ledger l where l.user_id = p_uid), 0);
    b := public.casino_apply(p_uid, 'promo', (o.params->>'amount')::bigint,
           jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free chips'));
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(),
           paid = (o.params->>'amount')::bigint,
           wager_need = (t->>'need')::bigint,
           wager_mark = case when t is not null then mark end,
           wager_until = case when t is not null then now() + make_interval(mins => (t->>'mins')::int) end
     where id = o.id returning * into o;
    msg := 'Done. ' || to_char(o.paid, 'FM999,999,999') || ' Picky Bucks are in your wallet.'
           || case when o.wager_until is not null then ' Clock''s running: bet ' || to_char(o.wager_need, 'FM999,999')
                   || ' in the next ' || (t->>'mins') || ' minutes or the rest goes back to Picky.' else '' end;
  else
    update public.casino_promo_offers set status = 'armed', redeemed_at = now(), arm_until = now() + interval '7 days',
           arm_mark = coalesce((select max(l.id) from public.casino_ledger l where l.user_id = p_uid), 0),
           spins_left = case when o.mech = 'free_spins' then (o.params->>'spins')::int end
     where id = o.id returning * into o;
    msg := case o.mech
      when 'free_spins' then 'Your free spins are loaded. Spin them right here.'
      when 'reload_match' then 'Armed. Your next reload pays ' || (o.params->>'mult') || 'x.'
      when 'insurance' then 'Armed. Your next losing blackjack hand comes back, up to ' || to_char((o.params->>'cap')::bigint, 'FM999,999') || '.'
      else 'Armed. Your next win pays +' || (o.params->>'pct') || '%.' end;
  end if;
  return jsonb_build_object('ok', true, 'balance', b, 'message', msg, 'offer', public.casino_promo_view(o));
end $function$;

CREATE OR REPLACE FUNCTION public.casino_promo_exercise(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o public.casino_promo_offers; u uuid; b0 bigint; b1 bigint; want bigint; r jsonb; p jsonb;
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
    r := public.casino_promo_spin_resolve(u, p_id, array[0, 0, 0]);
    select balance into b1 from public.casino_wallets where user_id = u;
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
                        and (l.game = 'slots' or (l.game = 'promo' and l.note->>'offer' = o.id::text))) then
      return jsonb_build_object('ok', false, 'why', 'win boost did not pay exactly', 'expect', want, 'got', o.paid);
    end if;
    return jsonb_build_object('ok', true, 'expect', want, 'got', o.paid);
  end if;
  return jsonb_build_object('ok', false, 'why', 'unknown mechanic');
end $function$;

revoke execute on function public.casino_promo_roulette_resolve(uuid, bigint, jsonb, int) from public, anon, authenticated;
revoke execute on function public.casino_promo_issue_roulette(uuid, bigint, text, integer) from public, anon, authenticated;
revoke execute on function public.casino_promo_preview_roulette(uuid, bigint, text, integer) from public, anon, authenticated;
revoke execute on function public.casino_promo_bounds_ok(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_promo_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_redeem_core(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_promo_exercise(bigint) from public, anon, authenticated;
revoke execute on function public.casino_offer_roulette_spin(bigint, jsonb) from public, anon;
grant execute on function public.casino_offer_roulette_spin(bigint, jsonb) to authenticated;
