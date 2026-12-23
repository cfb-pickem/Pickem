-- Bot play gets you arrested (Charlie, 2026-12-22). Play money only: the casino wallet, nothing else on the site.
-- Additive and re-runnable: create if not exists / create or replace only. No DROP / DELETE / TRUNCATE.
--
--   select public.casino_arrest_seize('<key>', '<user id>', '<charges jsonb>');   -- once per key
--   select public.casino_arrest_undo('<key>');                                    -- gives back exactly what was taken
--
-- A seizure is ONE ledger row (game 'seizure', delta = minus the wallet, note.arrest = the case). Chips already on
-- the felt are left alone: that hand finishes and pays by the normal rules (the amount is kept in `riding`).
-- At 0 the usual rules apply, with one difference: the Players Club does not bail out a seizure by itself
-- (casino_in_custody). The player posts bail the way everyone does, with the statement. The crown moves to whoever is
-- richest (casino_lord_sync), and Picky's promo desk skips the player for 7 days (casino_arrested), so a seizure
-- can't earn a "sorry you crashed" bonus. No ban: picks, standings, entry and login are never touched.

create table if not exists public.casino_arrests (
  id bigint generated always as identity primary key,
  key text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_id bigint, name text not null,
  charges jsonb not null default '{}',           -- what the page prints: numbers from the play log
  seized bigint not null check (seized >= 0),
  riding bigint not null default 0,
  was_lord boolean not null default false,
  vip_before jsonb,                              -- casino_vip as it was, for the undo
  ledger_id bigint,
  arrested_at timestamptz not null default now(),
  evil_only boolean not null default true,       -- from now on Evil Picky's is the only VIP room for him (casino_evil_only)
  undone_at timestamptz,
  undo_ledger_id bigint
);
create table if not exists public.casino_arrest_views (
  arrest_id bigint not null references public.casino_arrests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (arrest_id, user_id)
);
alter table public.casino_arrests enable row level security;
alter table public.casino_arrest_views enable row level security;
revoke all on public.casino_arrests, public.casino_arrest_views from public, anon, authenticated;

-- The last thing that happened to the wallet was a seizure (nothing won, claimed or bailed since).
create or replace function public.casino_in_custody(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select l.game = 'seizure' and l.delta < 0 from public.casino_ledger l
                    where l.user_id = p_uid order by l.id desc limit 1), false)
$$;
create or replace function public.casino_arrested(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.casino_arrests a where a.user_id = p_uid and a.undone_at is null
                    and a.arrested_at > now() - interval '7 days')
$$;
-- "He's only eligible for evil picky moving forward" (Charlie, 12-22). No end date; an undo or evil_only = false ends it.
create or replace function public.casino_evil_only(p_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.casino_arrests a where a.user_id = p_uid and a.undone_at is null and a.evil_only)
$$;
revoke execute on function public.casino_in_custody(uuid), public.casino_arrested(uuid), public.casino_evil_only(uuid) from public, anon, authenticated;

create or replace function public.casino_arrest_seize(p_key text, p_uid uuid, p_charges jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.casino_arrests; bal bigint; lid bigint; tid bigint;
begin
  perform pg_advisory_xact_lock(hashtext('casino_arrest:' || p_key));
  select * into a from public.casino_arrests where key = p_key;
  if a.id is not null then
    return jsonb_build_object('ok', true, 'already', true, 'id', a.id, 'seized', a.seized, 'riding', a.riding, 'ledger_id', a.ledger_id);
  end if;
  perform 1 from public.casino_wallets where user_id = p_uid for update;
  if not found then raise exception 'casino: no wallet yet' using errcode = 'P0001'; end if;
  perform public.casino_promo_wager_settle(p_uid);   -- an expired bonus clock settles first, not inside the seizure
  select balance into bal from public.casino_wallets where user_id = p_uid;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  insert into public.casino_arrests (key, user_id, team_id, name, charges, seized, riding, was_lord, vip_before)
  values (p_key, p_uid, tid, public.casino_name(p_uid), coalesce(p_charges, '{}'), bal, public.casino_riding(p_uid),
          exists (select 1 from public.casino_lord l where l.active and l.user_id = p_uid),
          (select to_jsonb(v) from public.casino_vip v where v.user_id = p_uid))
  returning * into a;
  if bal > 0 then
    perform public.casino_apply(p_uid, 'seizure', -bal, jsonb_build_object('what', 'seized for bot play', 'arrest', a.id, 'key', p_key));
    select max(id) into lid from public.casino_ledger where user_id = p_uid and game = 'seizure';
    update public.casino_arrests set ledger_id = lid where id = a.id;
  end if;
  return jsonb_build_object('ok', true, 'already', false, 'id', a.id, 'seized', bal, 'riding', a.riding,
                            'was_lord', a.was_lord, 'ledger_id', lid);
end $$;

create or replace function public.casino_arrest_undo(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.casino_arrests; v public.casino_vip; lid bigint; old text;
begin
  select * into a from public.casino_arrests where key = p_key for update;
  if a.id is null then raise exception 'casino: no such arrest' using errcode = 'P0001'; end if;
  if a.undone_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'returned', a.seized, 'ledger_id', a.undo_ledger_id);
  end if;
  if a.seized > 0 then
    perform public.casino_apply(a.user_id, 'seizure', a.seized,
      jsonb_build_object('what', 'seizure undone', 'arrest', a.id, 'key', p_key, 'refund', true));
    select max(id) into lid from public.casino_ledger where user_id = a.user_id and game = 'seizure';
    -- Back over the Vegas line only because the money came back: the old standing, not a new invitation and gift.
    old := a.vip_before->>'status';
    select * into v from public.casino_vip where user_id = a.user_id for update;
    if v.status in ('none', 'out') and old in ('invited', 'vegas', 'evil')
       and public.casino_total(a.user_id) >= (public.casino_vip_cfg()->>'at')::bigint then
      update public.casino_vip set status = old, kick_no = (a.vip_before->>'kick_no')::int,
             kick_from = a.vip_before->>'kick_from', kicked_at = (a.vip_before->>'kicked_at')::timestamptz, updated_at = now()
       where user_id = a.user_id;
    end if;
  end if;
  update public.casino_arrests set undone_at = now(), undo_ledger_id = lid where id = a.id;
  return jsonb_build_object('ok', true, 'already', false, 'returned', a.seized, 'ledger_id', lid,
    'balance', (select balance from public.casino_wallets where user_id = a.user_id));
end $$;
revoke execute on function public.casino_arrest_seize(text, uuid, jsonb), public.casino_arrest_undo(text) from public, anon, authenticated;

-- The page: the case on show (the latest one not undone, for two weeks), and whether I've watched it.
create or replace function public.casino_arrest() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'is_me', a.user_id = auth.uid(), 'seized', a.seized,
      'was_lord', a.was_lord, 'charges', a.charges, 'at', a.arrested_at,
      'seen', exists (select 1 from public.casino_arrest_views s where s.arrest_id = a.id and s.user_id = auth.uid()))
    from public.casino_arrests a
   where a.undone_at is null and a.arrested_at > now() - interval '14 days'
     and public.casino_allowed(public.casino_standing(auth.uid()))
   order by a.id desc limit 1
$$;
create or replace function public.casino_arrest_seen(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.casino_arrest_views (arrest_id, user_id)
  select a.id, public.casino_require_loser() from public.casino_arrests a where a.id = p_id
  on conflict do nothing;
end $$;
revoke execute on function public.casino_arrest(), public.casino_arrest_seen(bigint) from public, anon;
grant execute on function public.casino_arrest(), public.casino_arrest_seen(bigint) to authenticated;

-- As 20261212130000, except: no automatic Players Club bail for a seizure (and Evil Picky's own reload is on him).
create or replace function public.casino_vip_sync(p_uid uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; bal bigint; rid bigint;
        at_ bigint := (c->>'at')::bigint; which text;
begin
  select balance into bal from public.casino_wallets where user_id = p_uid;
  if bal is null then return; end if;
  rid := public.casino_riding(p_uid);
  tot := bal + rid;
  select * into v from public.casino_vip where user_id = p_uid for update;
  if v.user_id is null then
    if tot < at_ then return; end if;   -- nothing to track yet
    insert into public.casino_vip (user_id) values (p_uid) on conflict (user_id) do nothing;
    select * into v from public.casino_vip where user_id = p_uid for update;
  end if;
  if tot >= at_ then
    if v.status in ('none', 'out') then
      update public.casino_vip set status = 'invited', invite_no = invite_no + 1, updated_at = now() where user_id = p_uid;
    end if;
  else
    if v.status = 'invited' then
      update public.casino_vip set status = 'none', updated_at = now() where user_id = p_uid;
    elsif v.status in ('vegas', 'evil') then
      update public.casino_vip
         set status = 'out', kick_no = kick_no + 1, kick_from = v.status, kicked_at = now(), updated_at = now()
       where user_id = p_uid;
      -- off the VIP floor: empty VIP seats go, the room is the main floor again
      update public.casino_seats s set left_at = now()
        from public.casino_tables t
       where t.id = s.table_id and s.user_id = p_uid and s.left_at is null and s.riding = 0
         and t.room in ('vegas', 'evil');
      update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
    end if;
    -- the Players Clubs: broke (0, nothing riding) -> 1,000 by itself, counted as a reload
    if bal = 0 and rid = 0 and (v.club_at is not null or v.evil_club_at is not null)
       and not public.casino_in_custody(p_uid) then
      which := case when v.club_at is not null and not public.casino_evil_only(p_uid) then 'players' else 'evil' end;
      perform public.casino_apply(p_uid, 'broke', (c->>'club_reload')::bigint,
        jsonb_build_object('auto', 'players club auto-reload', 'club', which));
      update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = p_uid;
    end if;
  end if;
exception when others then
  raise warning 'casino_vip_sync(%): %', p_uid, sqlerrm;
end $$;

-- As 20261213060000, except: the promo desk skips a player arrested in the last 7 days.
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
    'allowed', public.casino_allowed(public.casino_standing(w.user_id)) and not public.casino_arrested(w.user_id),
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

-- As 20261213034500, plus evil_only (the page swaps the gold invitation).
create or replace function public.casino_vip_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; nm text; auto jsonb; rob jsonb;
begin
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then return null; end if;
  select * into v from public.casino_vip where user_id = p_uid;
  tot := public.casino_total(p_uid);
  nm := public.casino_name(p_uid);
  select jsonb_build_object('id', l.id, 'amount', l.delta, 'club', l.note->>'club') into auto
    from public.casino_ledger l where l.user_id = p_uid and l.game = 'broke' and l.note ? 'auto'
   order by l.id desc limit 1;
  select jsonb_build_object('id', r.id, 'kick_no', r.kick_no, 'success', r.success, 'seized', r.balance_before,
           'loot', case when r.success then (c->>'rob_loot')::bigint end) into rob
    from public.casino_rob_log r where r.user_id = p_uid order by r.id desc limit 1;
  return jsonb_build_object(
    'status', coalesce(v.status, 'none'), 'invite_no', coalesce(v.invite_no, 0),
    'paid', coalesce(v.paid_invite, 0) >= coalesce(v.invite_no, 0) and coalesce(v.invite_no, 0) > 0,
    'trips', coalesce(v.trips, 0), 'at', (c->>'at')::bigint, 'gift', (c->>'gift')::bigint,
    'vegas_pct', (c->>'vegas_pct')::int, 'evil_pct', (c->>'evil_pct')::int,
    'club', v.club_at is not null, 'club_name', c->>'club_name',
    'evil_club', v.evil_club_at is not null, 'evil_club_name', c->>'evil_club_name',
    'club_reload', (c->>'club_reload')::bigint,
    'kick', jsonb_build_object('no', coalesce(v.kick_no, 0), 'from', v.kick_from,
              'unseen', coalesce(v.kick_no, 0) > coalesce(v.kick_seen_no, 0),
              'curb', coalesce(v.status = 'out' and v.kick_no > v.curb_done_no, false),
              'can_rob', coalesce(v.status = 'out' and v.kick_no > v.robbed_kick, false)),
    'rob_loot', (c->>'rob_loot')::bigint, 'last_rob', rob,
    'last_auto', auto,
    'tenm', tot >= (c->>'tenm_at')::bigint, 'tenm_at', (c->>'tenm_at')::bigint, 'tenm_min', (c->>'tenm_min')::bigint,
    'evil_only', public.casino_evil_only(p_uid),
    'total', tot, 'name', nm,
    'last_name', coalesce(nullif(regexp_replace(trim(nm), '^.*\s', ''), ''), nm));
end $function$;

-- As 20261212130000, except: a player on evil_only goes to Evil Picky's Casino, with no gift.
create or replace function public.casino_vip_accept()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
  perform public.casino_vip_sync(u);
  select * into v from public.casino_vip where user_id = u for update;
  if v.user_id is null or v.status <> 'invited' then
    raise exception 'casino: no invitation right now' using errcode = 'P0001';
  end if;
  if public.casino_evil_only(u) then   -- no jet, no gift: Evil Picky's, for life
    update public.casino_vip
       set status = 'evil', evil_club_at = coalesce(evil_club_at, now()), paid_invite = v.invite_no, updated_at = now()
     where user_id = u;
    if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
      update public.casino_seats set left_at = now() where user_id = u and left_at is null;
      update public.casino_wallets set room = 'evil' where user_id = u;
    end if;
    return jsonb_build_object('ok', true, 'evil', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                              'diamond', public.casino_diamond_view(u));
  end if;
  update public.casino_vip
     set status = 'vegas', trips = trips + 1, club_at = coalesce(club_at, now()), updated_at = now()
   where user_id = u;
  if v.paid_invite < v.invite_no then
    update public.casino_vip set paid_invite = v.invite_no where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_seats set left_at = now() where user_id = u and left_at is null;
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $function$;
