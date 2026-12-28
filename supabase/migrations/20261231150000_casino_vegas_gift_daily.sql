-- The Las Vegas gift: at most once every 24 hours, for everybody (Charlie, 2026-12-28), counted from the last one paid. It was once a
-- player, ever, for a night (20261231130000); before that it came with every climb over 100,000, which was farmed.
-- It still takes an invitation, earned the usual way. Whether it's due is worked out when he looks and when he accepts.
set local lock_timeout = '5s';

update public.casino_vip v set gift_at = g.at   -- the last one, not the first
  from (select user_id, max(created_at) as at from public.casino_ledger where game = 'vegas' and note ? 'vegas_gift' group by user_id) g
 where g.user_id = v.user_id and g.at is distinct from v.gift_at;

create or replace function public.casino_vip_gift_due(p_at timestamptz) returns boolean
language sql stable set search_path = public as $$ select p_at is null or p_at <= now() - interval '24 hours' $$;
revoke all on function public.casino_vip_gift_due(timestamptz) from public, anon, authenticated;

-- An invitation isn't marked as paid any more just because he had a gift before.
drop trigger if exists casino_vip_gift_limit on public.casino_vip;

-- As 20261231140000, but for when the gift is due. Accepting uses the invitation up, gift or not.
create or replace function public.casino_vip_accept()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
  if public.casino_evil_locked(u) is not null then raise exception 'casino: You can''t leave Evil Picky''s Casino until %.', public.casino_evil_when(u) using errcode = 'P0001', hint = 'evil_lock'; end if;
  -- same order as a bet (seats, wallet), so a bet still going in lands first and is seen below
  perform 1 from public.casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from public.casino_wallets where user_id = u for update;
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
      update public.casino_wallets set room = 'evil' where user_id = u;
    end if;
    return jsonb_build_object('ok', true, 'evil', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                              'diamond', public.casino_diamond_view(u));
  end if;
  update public.casino_vip
     set status = 'vegas', trips = trips + 1, paid_invite = v.invite_no, club_at = coalesce(club_at, now()), updated_at = now()
   where user_id = u;
  if v.paid_invite < v.invite_no and public.casino_vip_gift_due(v.gift_at) then
    update public.casino_vip set gift_at = now() where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $function$;

create or replace function public.casino_vip_view(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb := public.casino_vip_cfg(); v public.casino_vip; tot bigint; nm text; auto jsonb; rob jsonb; lk jsonb;
begin
  if not exists (select 1 from public.casino_wallets where user_id = p_uid) then return null; end if;
  select * into v from public.casino_vip where user_id = p_uid;
  tot := public.casino_total(p_uid);
  lk := public.casino_evil_lock_view(p_uid);
  nm := public.casino_name(p_uid);
  select jsonb_build_object('id', l.id, 'amount', l.delta, 'club', l.note->>'club') into auto
    from public.casino_ledger l where l.user_id = p_uid and l.game = 'broke' and l.note ? 'auto'
   order by l.id desc limit 1;
  select jsonb_build_object('id', r.id, 'kick_no', r.kick_no, 'success', r.success, 'seized', r.balance_before,
           'loot', case when r.success then (c->>'rob_loot')::bigint end) into rob
    from public.casino_rob_log r where r.user_id = p_uid order by r.id desc limit 1;
  return jsonb_build_object(
    'status', coalesce(v.status, 'none'), 'invite_no', coalesce(v.invite_no, 0),
    'paid', coalesce(v.invite_no, 0) > 0 and (v.paid_invite >= v.invite_no or not public.casino_vip_gift_due(v.gift_at)),
    'trips', coalesce(v.trips, 0), 'at', (c->>'at')::bigint, 'gift', (c->>'gift')::bigint,
    'vegas_pct', (c->>'vegas_pct')::int, 'evil_pct', (c->>'evil_pct')::int,
    'club', v.club_at is not null, 'club_name', c->>'club_name',
    'evil_club', v.evil_club_at is not null, 'evil_club_name', c->>'evil_club_name',
    'club_reload', (c->>'club_reload')::bigint,
    'kick', jsonb_build_object('no', coalesce(v.kick_no, 0), 'from', v.kick_from,
              'unseen', coalesce(v.kick_no, 0) > coalesce(v.kick_seen_no, 0),
              'curb', coalesce(v.status = 'out' and v.kick_no > v.curb_done_no, false),
              'can_rob', coalesce(v.status = 'out' and v.kick_no > v.robbed_kick, false) and not public.casino_bailout_run(p_uid)),
    'rob_loot', (c->>'rob_loot')::bigint, 'last_rob', rob,
    'last_auto', auto,
    'tenm', tot >= (c->>'tenm_at')::bigint, 'tenm_at', (c->>'tenm_at')::bigint, 'tenm_min', (c->>'tenm_min')::bigint,
    'evil_only', public.casino_evil_only(p_uid),
    'total', tot, 'name', nm,
    'last_name', coalesce(nullif(regexp_replace(trim(nm), '^.*\s', ''), ''), nm))
    || case when lk is null then '{}'::jsonb else jsonb_build_object('lock', lk, 'status', 'evil', 'tenm', false,
         'kick', jsonb_build_object('no', coalesce(v.kick_no, 0), 'from', v.kick_from, 'unseen', false, 'curb', false, 'can_rob', false)) end;
end $function$;
