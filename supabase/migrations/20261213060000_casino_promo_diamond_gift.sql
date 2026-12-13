-- Picky's Diamond gift (Charlie, 2026-12-12: "Send Brian and TG a promo for free diamond
-- club"). Additive and re-runnable: create or replace only. No DROP / DELETE / TRUNCATE.
--
-- A one-off claimable offer (kind 'diamond_gift', mech chips, params {"grant": "diamond"}).
-- Claiming writes the same casino_cheat_grants row the cheat easter egg does (why =
-- 'promo diamond gift'), so Diamond comes from the one grant mechanism: 5% better odds,
-- the Leaderboard badge, and the full unlock takeover on the next status check
-- (diamond_seen_at is still null). No reload counts are faked and no money moves. Like the
-- apology, it sits outside the runner's weekly cap (casino_promo_stats). The diamond view
-- now carries granted_why so the takeover can say why Picky made them a Diamond.

create or replace function public.casino_diamond_view(p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare w public.casino_wallets; t jsonb; rm text;
begin
  select * into w from public.casino_wallets where user_id = p_uid;
  if w.user_id is null then return null; end if;
  t := public.casino_tier(p_uid);
  rm := public.casino_my_room(p_uid);
  return jsonb_build_object(
    'unlocked', t is not null,
    'tier', t->>'key',
    'name', t->>'name',
    'pct', (t->>'pct')::int,
    'seen', case t->>'key' when 'black' then w.black_seen_at is not null else w.diamond_seen_at is not null end,
    'reloads', w.broke_grants,
    'granted', public.casino_diamond_granted(p_uid),
    'granted_why', (select g.why from public.casino_cheat_grants g where g.user_id = p_uid),
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', rm,
    'room_pct', public.casino_room_pct(rm),
    'high_ok', public.casino_high_ok(p_uid),
    'max_bet', case when rm in ('high', 'tenm', 'vegas', 'evil') then null else public.casino_bet_cap() end,
    'min_bet', case when rm = 'tenm' then (public.casino_vip_cfg()->>'tenm_min')::bigint
                    when rm in ('vegas', 'evil') then (public.casino_vip_cfg()->>'vip_min')::bigint else 1 end,
    'vip', public.casino_vip_view(p_uid),
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end);
end $$;

create or replace function public.casino_promo_bounds_ok(p_mech text, p jsonb)
returns boolean language sql immutable as $$
  select case p_mech
    -- chips: a fixed amount, (Picky's apology) a top-up to top_to when claimed, or
    -- (Picky's Diamond gift) {"grant": "diamond"}: no money, the Diamond tier
    when 'chips' then case when p ? 'grant' then p = '{"grant": "diamond"}'::jsonb
                           when p ? 'top_to' then (p->>'top_to')::bigint between 1000 and 100000
                           else (p->>'amount')::bigint between 100 and 25000 end
    when 'reload_match' then (p->>'mult')::int between 2 and 3 and (p->>'cap')::bigint between 100 and 5000
    when 'insurance' then (p->>'cap')::bigint between 100 and 10000
    when 'free_spins' then (p->>'spins')::int between 1 and 20 and (p->>'bet')::bigint between 10 and 1000
    when 'win_boost' then (p->>'pct')::int between 5 and 100 and (p->>'cap')::bigint between 100 and 25000
    else false end
$$;

create or replace function public.casino_promo_view(o public.casino_promo_offers)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p jsonb := o.params; title text; line text;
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
      line := case o.kind when 'comeback' then 'Picky missed taking your money. Welcome back.'
                          when 'streak' then 'You keep showing up. Picky noticed. Don''t make it weird.'
                          else 'On the house. Picky will win it back.' end;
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
    'paid', o.paid, 'params', o.params, 'result', o.result);
end $$;

create or replace function public.casino_promo_redeem_core(p_uid uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b bigint; msg text; amt bigint;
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
    -- Picky's Diamond gift: the same grant row the cheat easter egg writes (casino_cheat_grants
    -- is the diamond-granted flag), so the tier math, the 5%, the badge and the unlock
    -- takeover (diamond_seen_at still null) all follow. Reloads are never faked. Already a
    -- Diamond (earned or granted): nothing changes.
    insert into public.casino_cheat_grants (user_id, team_id, why, asked)
    values (p_uid, o.team_id, 'promo diamond gift', 'offer ' || o.id) on conflict (user_id) do nothing;
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(), paid = 0
     where id = o.id returning * into o;
    msg := 'Done. You''re a Diamond member: every win pays you ' || (public.casino_tier(p_uid)->>'pct') || '% more.';
  elsif o.kind = 'apology' then
    -- Picky's apology: top the wallet up to top_to (nothing if already there), and
    -- when it says so, the Vegas invitation with its 50,000 already counted as paid.
    amt := greatest(0, (o.params->>'top_to')::bigint - b);
    if amt > 0 then
      b := public.casino_apply(p_uid, 'promo', amt,
             jsonb_build_object('offer', o.id, 'kind', 'apology', 'what', 'Picky''s apology'));
    end if;
    if coalesce((o.params->>'invite')::boolean, false) then
      perform public.casino_vip_sync(p_uid);   -- the invite now, not at commit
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
    b := public.casino_apply(p_uid, 'promo', (o.params->>'amount')::bigint,
           jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free chips'));
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(),
           paid = (o.params->>'amount')::bigint
     where id = o.id returning * into o;
    msg := 'Done. ' || to_char(o.paid, 'FM999,999,999') || ' Picky Bucks are in your wallet.';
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

create or replace function public.casino_promo_stats()
returns jsonb language sql stable security definer set search_path = public as $$
  with plays as (
    select l.user_id, l.game, l.created_at from public.casino_ledger l
     where l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race') and l.delta < 0
       and l.created_at > now() - interval '30 days')
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', w.user_id, 'team_id', t.team_id, 'team', t.team_name,
    'balance', w.balance, 'total', public.casino_total(w.user_id), 'broke_grants', w.broke_grants,
    'tier', public.casino_tier(w.user_id)->>'key',
    'vip', coalesce((select v.status from public.casino_vip v where v.user_id = w.user_id), 'none'),
    'vip_at', (public.casino_vip_cfg()->>'at')::bigint,
    'allowed', public.casino_allowed(public.casino_standing(w.user_id)),
    'wallet_at', w.created_at,
    'last_play', (select max(l.created_at) from public.casino_ledger l where l.user_id = w.user_id
                    and l.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')),
    'plays_30d', coalesce((select jsonb_object_agg(g, n) from (select p.game g, count(*) n from plays p
                             where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'plays_7d', (select count(*) from plays p where p.user_id = w.user_id and p.created_at > now() - interval '7 days'),
    'days_14', coalesce((select jsonb_agg(d order by d desc) from (select distinct (p.created_at at time zone 'America/Chicago')::date d
                          from plays p where p.user_id = w.user_id and p.created_at > now() - interval '14 days') x), '[]'::jsonb),
    'hours', coalesce((select jsonb_object_agg(h, n) from (select extract(hour from p.created_at at time zone 'America/Chicago')::int h, count(*) n
                         from plays p where p.user_id = w.user_id group by 1) x), '{}'::jsonb),
    'optout', coalesce((select o.out from public.casino_promo_optout o where o.user_id = w.user_id), false),
    'promos_7d', (select count(*) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and o.sent_at > now() - interval '7 days'),
    'last_promo', (select max(o.sent_at) from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')),
    'open_offer', exists (select 1 from public.casino_promo_offers o where o.user_id = w.user_id and o.source = 'promo' and o.kind not in ('apology', 'diamond_gift')
                    and ((o.status = 'offered' and o.expires_at > now() and o.sent_at is not null)
                         or (o.status = 'armed' and o.arm_until > now())))
  )), '[]'::jsonb)
  from public.casino_wallets w
  left join lateral (select t.team_id, t.team_name from public.teams t
                      where t.user_id = w.user_id and not coalesce(t.is_exhibition, false)
                      order by t.team_id limit 1) t on true
$$;

-- Issue one (internal; run by hand, never by the runner). Refuses a player who is already a
-- Diamond or has no wallet.
create or replace function public.casino_promo_issue_diamond_gift(p_uid uuid, p_why text, p_hours integer default 168)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint; tid bigint;
begin
  if p_hours is null or p_hours < 1 or p_hours > 336 then
    raise exception 'casino: offer expiry out of bounds' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  if public.casino_is_diamond(p_uid) then
    raise exception 'casino: already a Diamond' using errcode = 'P0001';
  end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  insert into public.casino_promo_offers (user_id, team_id, kind, mech, params, segment, why, source, expires_at)
  values (p_uid, tid, 'diamond_gift', 'chips', '{"grant": "diamond"}'::jsonb, 'gift', p_why, 'promo',
          now() + make_interval(hours => p_hours))
  returning id into nid;
  return nid;
end $$;

revoke execute on function public.casino_promo_issue_diamond_gift(uuid, text, integer) from public, anon, authenticated;
revoke execute on function public.casino_diamond_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_promo_bounds_ok(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_promo_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_redeem_core(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_promo_stats() from public, anon, authenticated;
