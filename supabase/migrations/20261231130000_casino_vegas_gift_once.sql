-- The Las Vegas trip's 50,000 is a welcome gift: once a player, ever (Charlie, 2026-12-27).
-- It was paid on every new invitation, so dipping under 100,000 and climbing back collected it again.
-- A throw-out and a climb back over 100,000 is still a new invitation, the trip and the room, just no chips.
set local lock_timeout = '5s';

alter table public.casino_vip add column if not exists gift_at timestamptz;   -- when this player got it; null: still to come

-- Everybody who already had one has had it, and an invitation waiting right now says so.
update public.casino_vip v set gift_at = g.at, paid_invite = v.invite_no
  from (select user_id, min(created_at) as at from public.casino_ledger where game = 'vegas' and note ? 'vegas_gift' group by user_id) g
 where g.user_id = v.user_id and v.gift_at is null;

-- A new invitation to somebody who had it comes without one, and says so: paid_invite is what the page goes by.
create or replace function public.casino_vip_gift_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.gift_at is not null then new.paid_invite := new.invite_no; end if;
  return new;
end $$;
comment on column public.casino_security_cfg.gift_days is 'Not used since 20261231130000: the gift is once a player.';

-- As 20261223210000, plus gift_at.
create or replace function public.casino_vip_accept()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; v public.casino_vip; c jsonb := public.casino_vip_cfg();
begin
  u := public.casino_require_loser();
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
     set status = 'vegas', trips = trips + 1, club_at = coalesce(club_at, now()), updated_at = now()
   where user_id = u;
  if v.gift_at is null and v.paid_invite < v.invite_no then
    update public.casino_vip set paid_invite = v.invite_no, gift_at = now() where user_id = u;
    perform public.casino_apply(u, 'vegas', (c->>'gift')::bigint,
      jsonb_build_object('vegas_gift', v.invite_no, 'what', 'Vegas trip'));
  end if;
  if not exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    update public.casino_wallets set room = 'vegas' where user_id = u;
  end if;
  return jsonb_build_object('ok', true, 'balance', (select balance from public.casino_wallets where user_id = u),
                            'diamond', public.casino_diamond_view(u));
end $$;
