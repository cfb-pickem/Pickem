-- The way out of Evil Picky's lock (Charlie, 2026-12-28: "Offer them a chance to kidnap Mrs Picky and get all their sanctions away. It
-- should be 100% success if they do it"). Only for a lock with "offer" on, only while it's running, once. It ends the lock and with it
-- the ads, now. No chips move, and the Las Vegas gift's 24 hours (casino_vip.gift_at) aren't touched.
set local lock_timeout = '5s';

alter table public.casino_evil_locks add column if not exists offer boolean not null default false;
alter table public.casino_evil_locks add column if not exists kidnap_at timestamptz;

-- As 20261231140000, plus the offer.
create or replace function public.casino_evil_lock_view(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'until', until, 'left_s', ceil(extract(epoch from until - now()))::int, 'why', why, 'say', say, 'seen', seen_at is not null,
      'ads_every', case when casino_extra_on('punish') and casino_ad_on(p_uid) then (extract(epoch from casino_ad_every(p_uid)) / 60)::int end)
      || case when offer then '{"offer": true}'::jsonb else '{}'::jsonb end
    from casino_evil_locks where user_id = p_uid and until > now() and freed_at is null order by until desc limit 1 $$;

create or replace function public.casino_evil_kidnap() returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := casino_require_loser(); k casino_evil_locks;
begin
  -- same order as a bet (seats, wallet)
  perform 1 from casino_seats where user_id = u and left_at is null order by id for update;
  perform 1 from casino_wallets where user_id = u for update;
  select * into k from casino_evil_locks where user_id = u and offer and locked_at is not null order by locked_at desc limit 1 for update;
  if k.id is null or (k.kidnap_at is null and (k.freed_at is not null or k.until <= now())) then
    raise exception 'casino: You''re already free to go.' using errcode = 'P0001';
  end if;
  update casino_evil_locks set kidnap_at = now(), freed_at = now(), seen_at = coalesce(seen_at, now()) where id = k.id and kidnap_at is null;   -- a second tap changes nothing
  return jsonb_build_object('ok', true, 'diamond', casino_diamond_view(u));
end $$;
revoke all on function public.casino_evil_kidnap() from public, anon, authenticated;
grant execute on function public.casino_evil_kidnap() to authenticated;
