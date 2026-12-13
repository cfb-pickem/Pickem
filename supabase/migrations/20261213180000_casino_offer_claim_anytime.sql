-- Every Picky offer is claim-anytime; the 10-minute clock starts at CLAIM (Charlie, 2026-12-12, repeated 12-13 11:28).
-- Additive and re-runnable: create or replace, drop-free trigger guard. No DROP / DELETE / TRUNCATE.
--
-- Charlie's bounce-back (#84, 12-13 09:34) expired 10 minutes after the DM because the runner then
-- live (cf24969) shortened expires_at to delivery + 10. That code is gone (947c88f), but the rule is
-- now enforced here for every offer type:
--   1. No offer can be given a minutes-long claim window. A still-open promo offer's expiry can't be
--      set to less than an hour away (past = "expire it now" stays allowed, the canary uses that;
--      source 'test' offers are exempt). Normal expiries are days (72 h runner, 168 h Diamond gift).
--   2. Every chip bonus (free_chips, comeback, streak, bounce_back, any future chips kind with an
--      amount) gets the wagering clock at claim: bet the whole amount within 10 minutes or the
--      unbet part goes back (casino_promo_wager_settle, unchanged). params.wager / wager_min still
--      override. Not chips to bet, so no clock: apology top-ups, Diamond gifts, and the armed kinds
--      (reload match, insurance, free spins, win boost: those arm for 7 days on claim, as before).
--   3. The view carries `terms` ({need, mins}) so the page can say "Claim anytime; 10 min to bet
--      once you claim" before the claim.

-- The bet clock an offer gets when claimed, or null.
create or replace function public.casino_promo_wager_terms(o public.casino_promo_offers)
returns jsonb language sql stable as $$
  select case when o.mech = 'chips' and o.kind not in ('apology', 'diamond_gift') and o.params ? 'amount'
    then jsonb_build_object('need', coalesce((o.params->>'wager')::bigint, (o.params->>'amount')::bigint),
                            'mins', coalesce((o.params->>'wager_min')::int, 10)) end
$$;

-- 1. the guard
create or replace function public.casino_promo_claim_guard()
returns trigger language plpgsql as $$
begin
  if new.status = 'offered' and new.source = 'promo'
     and new.expires_at > now() and new.expires_at < now() + interval '1 hour'
     and (tg_op = 'INSERT' or new.expires_at is distinct from old.expires_at) then
    raise exception 'casino: offers are claim-anytime (no claim window under an hour; the 10-minute clock starts at claim)'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_promo_claim_guard'
                   and tgrelid = 'public.casino_promo_offers'::regclass) then
    create trigger casino_promo_claim_guard before insert or update of expires_at, status
      on public.casino_promo_offers for each row execute function public.casino_promo_claim_guard();
  end if;
end $$;

-- 3. the view (as 20261213080000, plus terms; chip lines say when the clock starts)
create or replace function public.casino_promo_view(o public.casino_promo_offers)
returns jsonb language plpgsql stable security definer set search_path = public as $$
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
end $$;

-- 2. the claim (as 20261213080000; the chips branch takes its clock from casino_promo_wager_terms)
create or replace function public.casino_promo_redeem_core(p_uid uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;

revoke execute on function public.casino_promo_wager_terms(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_claim_guard() from public, anon, authenticated;
revoke execute on function public.casino_promo_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_redeem_core(uuid, bigint) from public, anon, authenticated;
