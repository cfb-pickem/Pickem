-- Bounce-back = 20,000 with a 10-minute wagering clock (Charlie, 2026-12-12 21:21 correction).
-- Additive and re-runnable: add column if not exists, create or replace, guarded cron.schedule.
-- No DROP / DELETE / TRUNCATE anywhere, including function bodies.
--
-- The offer itself is claimable for the normal promo expiry (days). Tapping ACCEPT pays the
-- 20,000 and starts a clock: the player has wager_min (10) minutes to WAGER at least `wager`
-- (20,000) in total: every stake row (delta < 0) at blackjack, slots, video poker, the races,
-- craps or roulette written after the credit and before the clock ran out. Hold'em buy-ins
-- don't count: they come straight back on cash-out, so buy in + stand up would clear it. If they haven't, the unwagered part goes back:
-- claw = least(wager - wagered, balance), a normal 'promo' ledger row (note.what
-- 'unwagered bonus'), never below 0.
--
-- params (chips mech): amount, wager, wager_min, plus optional
--   until_visit  the offer has no real expiry until the player next opens the casino; that
--                first visit gives it the normal 72 h (Charlie: "keep Steve's offer open till
--                he comes next")
--   pop          the page pops it up to accept on every visit until it's claimed
--   budget_exempt  Charlie-ordered: outside the house giveaway budget (casino_giveaway_exempt)
--
-- Settling (casino_promo_wager_settle) is server-side and happens:
--   * on the player's next bet: casino_apply settles a run-out clock BEFORE the stake moves,
--     so a bet after the buzzer can't spend chips that are being taken back;
--   * when the page asks (casino_offers / casino_offer_clock), which also closes a clock
--     early once the full 20,000 is wagered;
--   * every minute (pg_cron 'casino-promo-wager-settle'), plus the runner's sweep.
-- Lock order everywhere: wallet, then offer.

alter table public.casino_promo_offers add column if not exists wager_need  bigint;
alter table public.casino_promo_offers add column if not exists wager_mark  bigint;
alter table public.casino_promo_offers add column if not exists wager_until timestamptz;
alter table public.casino_promo_offers add column if not exists wagered     bigint;
alter table public.casino_promo_offers add column if not exists clawed      bigint;
alter table public.casino_promo_offers add column if not exists settled_at  timestamptz;
create index if not exists casino_promo_offers_wager_idx on public.casino_promo_offers (user_id, wager_until)
  where wager_until is not null and settled_at is null;

-- The 'test' params the canary uses for bounce_back follow the new rule.
create or replace function public.casino_promo_kinds()
returns jsonb language sql immutable as $$
  select '{
    "free_chips":   {"mech": "chips",        "label": "Free chips",        "test": {"amount": 2500}},
    "comeback":     {"mech": "chips",        "label": "Comeback bonus",    "test": {"amount": 5000}},
    "streak":       {"mech": "chips",        "label": "Streak bonus",      "test": {"amount": 3000}},
    "bounce_back":  {"mech": "chips",        "label": "Bounce-back",       "test": {"amount": 20000, "loss": 75000, "wager": 20000, "wager_min": 10}},
    "reload_match": {"mech": "reload_match", "label": "Reload match",      "test": {"mult": 2, "cap": 1000}},
    "tier_push":    {"mech": "reload_match", "label": "Diamond push",      "test": {"mult": 3, "cap": 2000}},
    "insurance":    {"mech": "insurance",    "label": "Blackjack insurance","test": {"cap": 5000}},
    "free_spins":   {"mech": "free_spins",   "label": "Free spins",        "test": {"spins": 3, "bet": 500}},
    "vegas_teaser": {"mech": "win_boost",    "label": "Vegas boost",       "test": {"pct": 25, "cap": 10000}}
  }'::jsonb
$$;

create or replace function public.casino_promo_bounds_ok(p_mech text, p jsonb)
returns boolean language sql immutable as $$
  select case p_mech
    -- chips: a fixed amount, (Picky's apology) a top-up to top_to when claimed, or
    -- (Picky's Diamond gift) {"grant": "diamond"}: no money, the Diamond tier. A fixed amount
    -- may carry a wagering clock: wager (100..amount) within wager_min (1..60) minutes.
    when 'chips' then case when p ? 'grant' then p = '{"grant": "diamond"}'::jsonb
                           when p ? 'top_to' then (p->>'top_to')::bigint between 1000 and 100000
                           else (p->>'amount')::bigint between 100 and 25000
                                and (not (p ? 'wager') or ((p->>'wager')::bigint between 100 and (p->>'amount')::bigint
                                                           and coalesce((p->>'wager_min')::int, 0) between 1 and 60)) end
    when 'reload_match' then (p->>'mult')::int between 2 and 3 and (p->>'cap')::bigint between 100 and 5000
    when 'insurance' then (p->>'cap')::bigint between 100 and 10000
    when 'free_spins' then (p->>'spins')::int between 1 and 20 and (p->>'bet')::bigint between 10 and 1000
    when 'win_boost' then (p->>'pct')::int between 5 and 100 and (p->>'cap')::bigint between 100 and 25000
    else false end
$$;

-- What counts as wagering: a stake at a house game (not a hold'em buy-in, see the header).
create or replace function public.casino_promo_wager_game(p_game text)
returns boolean language sql immutable as $$
  select p_game in ('blackjack', 'slots', 'poker', 'race', 'craps', 'roulette')
$$;

-- Wagered so far on one clock (stakes after the credit, up to the buzzer).
create or replace function public.casino_promo_wagered(o public.casino_promo_offers)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(-l.delta), 0)::bigint from public.casino_ledger l
   where l.user_id = o.user_id and l.id > o.wager_mark and l.delta < 0
     and public.casino_promo_wager_game(l.game) and l.created_at <= o.wager_until
$$;

-- Close clocks: run-out ones claw back the unwagered part; with p_early, ones already fully
-- wagered close as kept. p_uid null = everyone (the cron / sweep). Returns clocks closed.
create or replace function public.casino_promo_wager_settle(p_uid uuid default null, p_early boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; o public.casino_promo_offers; w bigint; b bigint; claw bigint; n int := 0;
begin
  for r in select x.id, x.user_id from public.casino_promo_offers x
            where x.wager_until is not null and x.settled_at is null
              and (p_uid is null or x.user_id = p_uid)
              and (x.wager_until <= now() or p_early)
            order by x.id loop
    perform 1 from public.casino_wallets where user_id = r.user_id for update;   -- wallet first
    select * into o from public.casino_promo_offers where id = r.id for update;
    continue when o.settled_at is not null;
    w := public.casino_promo_wagered(o);
    if o.wager_until > now() and w < o.wager_need then continue; end if;   -- still running
    select balance into b from public.casino_wallets where user_id = o.user_id;
    claw := greatest(0, least(o.wager_need - least(w, o.wager_need), coalesce(b, 0)));
    if claw > 0 then
      perform public.casino_apply(o.user_id, 'promo', -claw,
        jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'unwagered bonus',
                           'wagered', least(w, o.wager_need), 'need', o.wager_need));
    end if;
    update public.casino_promo_offers
       set wagered = least(w, o.wager_need), clawed = claw, settled_at = now(),
           paid = paid - claw,
           result = coalesce(result, '{}'::jsonb) || jsonb_build_object('wagered', least(w, o.wager_need), 'clawed', claw)
     where id = o.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- THE ONE CHOKE POINT. Same as before, plus: a stake from a player whose bonus clock has run
-- out settles that clock first, so the claw-back sees the wallet before the bet.
create or replace function public.casino_apply(p_uid uuid, p_game text, p_delta bigint, p_note jsonb DEFAULT NULL::jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v bigint; bonus bigint := 0;
begin
  if p_delta < 0 and p_game <> 'promo'
     and exists (select 1 from public.casino_promo_offers x
                  where x.user_id = p_uid and x.wager_until is not null and x.settled_at is null
                    and x.wager_until <= now()) then
    perform public.casino_promo_wager_settle(p_uid);
  end if;
  if p_delta > 0 then
    bonus := public.casino_diamond_bonus(p_uid, p_game, p_delta, p_note);
    if bonus <> 0 then
      p_delta := p_delta + bonus;
      p_note := coalesce(p_note, '{}'::jsonb) || jsonb_build_object('diamond_bonus', bonus,
                  'room', public.casino_my_room(p_uid));
    end if;
  end if;
  update public.casino_wallets
     set balance = balance + p_delta, updated_at = now()
   where user_id = p_uid and balance + p_delta >= 0
  returning balance into v;
  if v is null then
    if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
      raise exception 'casino: no wallet yet' using errcode = 'P0001';
    end if;
    raise exception 'casino: not enough Picky Bucks' using errcode = 'P0001';
  end if;
  if p_delta <> 0 then
    insert into public.casino_ledger (user_id, game, delta, balance_after, note)
    values (p_uid, p_game, p_delta, v, p_note);
  end if;
  return v;
end $$;

-- The clock as the page sees it.
create or replace function public.casino_promo_clock_view(o public.casino_promo_offers)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when o.wager_until is null then null else jsonb_build_object(
    'offer', o.id, 'need', o.wager_need, 'until', o.wager_until, 'amount', (o.params->>'amount')::bigint,
    'wagered', coalesce(o.wagered, least(public.casino_promo_wagered(o), o.wager_need)),
    'settled', o.settled_at is not null, 'clawed', o.clawed, 'settled_at', o.settled_at) end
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
      line := case when p ? 'wager' then
                     'Rough night. Catch: once you accept, you''ve got ' || (p->>'wager_min') || ' minutes to put '
                     || case when (p->>'wager')::bigint = (p->>'amount')::bigint then 'all of it'
                             else to_char((p->>'wager')::bigint, 'FM999,999') end
                     || ' in play. Whatever you don''t bet goes back to Picky.'
                   when o.kind = 'comeback' then 'Picky missed taking your money. Welcome back.'
                   when o.kind = 'streak' then 'You keep showing up. Picky noticed. Don''t make it weird.'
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
    'paid', o.paid, 'params', o.params, 'result', o.result,
    'pop', coalesce((p->>'pop')::boolean, false) and o.status = 'offered',
    'clock', public.casino_promo_clock_view(o));
end $$;

create or replace function public.casino_promo_redeem_core(p_uid uuid, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.casino_promo_offers; b bigint; msg text; amt bigint; mark bigint;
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
    mark := coalesce((select max(l.id) from public.casino_ledger l where l.user_id = p_uid), 0);
    b := public.casino_apply(p_uid, 'promo', (o.params->>'amount')::bigint,
           jsonb_build_object('offer', o.id, 'kind', o.kind, 'what', 'free chips'));
    update public.casino_promo_offers set status = 'used', redeemed_at = now(), used_at = now(),
           paid = (o.params->>'amount')::bigint,
           wager_need = case when o.params ? 'wager' then (o.params->>'wager')::bigint end,
           wager_mark = case when o.params ? 'wager' then mark end,
           wager_until = case when o.params ? 'wager' then now() + make_interval(mins => (o.params->>'wager_min')::int) end
     where id = o.id returning * into o;
    msg := 'Done. ' || to_char(o.paid, 'FM999,999,999') || ' Picky Bucks are in your wallet.'
           || case when o.wager_until is not null then ' Clock''s running: bet ' || to_char(o.wager_need, 'FM999,999')
                   || ' in the next ' || (o.params->>'wager_min') || ' minutes or the rest goes back to Picky.' else '' end;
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

-- The running clock (and one that just closed, for the result line). Also settles.
create or replace function public.casino_promo_clock_of(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.casino_promo_wager_settle(p_uid, true);
  return (select public.casino_promo_clock_view(o) from public.casino_promo_offers o
           where o.user_id = p_uid and o.wager_until is not null
             and (o.settled_at is null or o.settled_at > now() - interval '2 minutes')
           order by (o.settled_at is null) desc, o.id desc limit 1);
end $$;

create or replace function public.casino_offer_clock()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return jsonb_build_object('clock', public.casino_promo_clock_of(u),
    'balance', (select balance from public.casino_wallets where user_id = u));
end $$;

-- The page's Offers inbox: plus the wagering clock, and an until_visit offer gets its normal
-- 72 h from this first visit.
create or replace function public.casino_offers()
returns jsonb language plpgsql security definer set search_path = public as $$
declare u uuid; clk jsonb;
begin
  u := public.casino_require_loser();
  update public.casino_promo_offers
     set expires_at = now() + interval '72 hours', opened_at = coalesce(opened_at, now()),
         params = params - 'until_visit'
   where user_id = u and status = 'offered' and coalesce((params->>'until_visit')::boolean, false);
  perform public.casino_promo_expire(u);
  begin
    perform public.casino_promo_insure(u);
  exception when others then raise warning 'casino promo insure failed: %', sqlerrm;
  end;
  clk := public.casino_promo_clock_of(u);
  return jsonb_build_object(
    'offers', coalesce((select jsonb_agg(public.casino_promo_view(o) order by o.id desc)
                          from public.casino_promo_offers o
                         where o.user_id = u and o.source = 'promo'
                           and (o.status in ('offered', 'armed')
                                or (o.status = 'used' and o.used_at > now() - interval '3 days'))), '[]'::jsonb),
    'clock', clk,
    'balance', (select balance from public.casino_wallets where user_id = u),
    'opted_out', coalesce((select out from public.casino_promo_optout where user_id = u), false),
    'commissioner', public.casino_standing(u) = 'commissioner');
end $$;

create or replace function public.casino_promo_sweep()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; u uuid; paid bigint := 0; clocks int;
begin
  n := public.casino_promo_expire(null);
  for u in select distinct user_id from public.casino_promo_offers where status = 'armed' and mech = 'insurance' loop
    begin
      paid := paid + public.casino_promo_insure(u);
    exception when others then raise warning 'casino promo insure failed: %', sqlerrm;
    end;
  end loop;
  clocks := public.casino_promo_wager_settle(null);
  return jsonb_build_object('expired', n, 'insurance_paid', paid, 'clocks_settled', clocks, 'killed', public.casino_promo_killed(),
    'paused', coalesce((select jsonb_agg(kind) from public.casino_promo_paused where paused), '[]'::jsonb));
end $$;

revoke execute on function public.casino_promo_wager_game(text) from public, anon, authenticated;
revoke execute on function public.casino_promo_wagered(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_wager_settle(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.casino_promo_clock_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_clock_of(uuid) from public, anon, authenticated;
revoke execute on function public.casino_promo_bounds_ok(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_promo_view(public.casino_promo_offers) from public, anon, authenticated;
revoke execute on function public.casino_promo_redeem_core(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_promo_sweep() from public, anon, authenticated;
revoke execute on function public.casino_promo_kinds() from public, anon, authenticated;
revoke execute on function public.casino_apply(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_offer_clock() from public, anon;
grant execute on function public.casino_offer_clock() to authenticated;
revoke execute on function public.casino_offers() from public, anon;
grant execute on function public.casino_offers() to authenticated;

-- Every minute: close run-out clocks for players who walked away.
-- (Nested and dynamic so a database without pg_cron, like the test one, never parses cron.*.)
do $$ declare have boolean; begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute 'select exists (select 1 from cron.job where jobname = ''casino-promo-wager-settle'')' into have;
    if not have then
      execute 'select cron.schedule(''casino-promo-wager-settle'', ''* * * * *'', ''select public.casino_promo_wager_settle(null)'')';
    end if;
  end if;
end $$;
