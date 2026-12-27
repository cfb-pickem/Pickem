-- Picky Punishment (Charlie, 2026-12-26: "if they go broke 6 times in 1 night" Picky sends them to talk to their wife for three
-- minutes. "Don't actually make them wait", "don't send more than once in a day"). docs/casino.md, "Picky Punishment".
-- A picture and a clock, nothing else: no refill is ever refused, held up or changed. Off: tools/casino/friends.sh off punish.

create table if not exists public.casino_extras_cfg (part text primary key check (part in ('punish', 'margin', 'club100', 'bailout', 'grudge', 'call')), enabled boolean not null default false);
insert into public.casino_extras_cfg (part) values ('punish'), ('margin'), ('club100'), ('bailout'), ('grudge'), ('call') on conflict (part) do nothing;
create or replace function public.casino_extra_on(p_part text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from casino_extras_cfg where part = p_part), false)
$$;

-- one row a player a night that they went broke: how often, and when Picky told them
create table if not exists public.casino_broke_nights (
  user_id  uuid not null references auth.users(id) on delete cascade,
  night    date not null,
  refills  int not null default 0,
  shown_at timestamptz,
  primary key (user_id, night));
do $$ declare t text; begin
  foreach t in array array['casino_extras_cfg', 'casino_broke_nights'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- a night runs noon to noon Chicago: midnight doesn't start a new one
create or replace function public.casino_night(p_at timestamptz default now()) returns date language sql stable as $$
  select ((p_at at time zone 'America/Chicago') - interval '12 hours')::date
$$;
create or replace function public.casino_punish_at() returns int language sql stable as $$ select 6 $$;

-- Every refill is a 'broke' row in the ledger: the typed one, the Diamond's tap and the Players Clubs' own.
create or replace function public.casino_broke_night_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into casino_broke_nights as n (user_id, night, refills) values (new.user_id, casino_night(new.created_at), 1)
      on conflict (user_id, night) do update set refills = n.refills + 1;
  exception when others then raise warning 'casino_broke_night_trg: %', sqlerrm;   -- a joke can never break a refill
  end;
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_broke_night' and tgrelid = 'public.casino_ledger'::regclass) then
    create trigger casino_broke_night after insert on public.casino_ledger for each row when (new.game = 'broke' and new.delta > 0) execute function public.casino_broke_night_trg();
  end if;
end $$;
-- tonight so far
insert into public.casino_broke_nights (user_id, night, refills)
  select l.user_id, public.casino_night(), count(*) from public.casino_ledger l
   where l.game = 'broke' and l.delta > 0 and public.casino_night(l.created_at) = public.casino_night() group by 1
  on conflict (user_id, night) do nothing;

create or replace function public.casino_punish_due(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_extra_on('punish') and exists (select 1 from casino_broke_nights n
    where n.user_id = p_uid and n.night = casino_night() and n.refills >= casino_punish_at() and n.shown_at is null)
$$;
-- The page asks right before it draws it. True once a night, whichever tab or phone asks first.
create or replace function public.casino_punish_show() returns boolean language plpgsql volatile security definer set search_path = public as $$
begin
  if not casino_punish_due(auth.uid()) then return false; end if;
  update casino_broke_nights set shown_at = now() where user_id = auth.uid() and night = casino_night() and shown_at is null;
  return found;
end $$;

-- As 20261213060000, plus 'punish': every balance the page reads carries this view, so no new call.
-- what the extras add to every answer that carries the diamond view (punish now, margin and the $100M Club in their own files)
create or replace function public.casino_extras_view(p_uid uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('punish', casino_punish_due(p_uid))
$$;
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
       order by c.id desc limit 1) end) || public.casino_extras_view(p_uid);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('casino_extra_on', 'casino_night', 'casino_punish_at', 'casino_broke_night_trg', 'casino_punish_due', 'casino_punish_show', 'casino_extras_view', 'casino_diamond_view') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'casino_punish_show' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
