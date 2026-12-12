-- THE LORD, LIVE (Charlie, 2026-12-12).
--
-- The first wallet to cross 1,000,000 is still crowned the moment it crosses (the
-- big coronation; casino_lord_crowning, unchanged). From then on the Lord is
-- always whoever holds the most Picky Bucks right now (wallet + money on the
-- felt, so a bet never moves the crown; losing it can). casino_lord_sync() runs
-- after every casino transaction (the deferred VIP trigger calls it) and hands
-- the crown over: a new reign with moved = true, which the page shows as the
-- smaller "the crown has changed hands" moment. The reload statement and Picky
-- follow casino_lord, so they always name the current Lord. The commissioner
-- never wears it and keeps view / reset; after a reset the next crossing of
-- 1,000,000 crowns (and the spectacle) again.
--
-- Additive: add column if not exists, create or replace. No DROP / DELETE / TRUNCATE.

alter table public.casino_lord add column if not exists moved boolean not null default false;
alter table public.casino_lord_reigns add column if not exists moved boolean not null default false;
grant select (id, team_id, team_name, balance_at_crowning, crowned_at, reign, active, moved) on public.casino_lord to anon, authenticated;

-- The reign number the current era started after (0, or the last reset).
create or replace function public.casino_lord_era()
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select max(reign) from public.casino_lord_reigns where kind = 'reset'), 0)
$$;

-- The first crossing of the era crowns; after that the crown only moves by casino_lord_sync.
create or replace function public.casino_lord_crown(p_uid uuid, p_balance bigint)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare tid bigint; nm text; r bigint;
begin
  if p_uid is null or p_balance is null or p_balance < 1000000 then return false; end if;
  if public.casino_standing(p_uid) = 'commissioner' then return false; end if;
  perform pg_advisory_xact_lock(hashtext('casino_lord_crown'));   -- two crossings at once: one after the other
  if exists (select 1 from public.casino_lord_reigns where kind = 'crowned' and reign > public.casino_lord_era()) then
    return false;
  end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  nm := public.casino_name(p_uid);
  insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance, moved)
  values ('crowned', p_uid, tid, nm, p_balance, false) returning reign into r;
  insert into public.casino_lord (id, user_id, team_id, team_name, balance_at_crowning, crowned_at, reign, active, moved)
  values (true, p_uid, tid, nm, p_balance, now(), r, true, false)
  on conflict (id) do update
     set user_id = excluded.user_id, team_id = excluded.team_id, team_name = excluded.team_name,
         balance_at_crowning = excluded.balance_at_crowning, crowned_at = excluded.crowned_at,
         reign = excluded.reign, active = true, moved = false;
  return true;
end $$;

-- Hand the crown to the richest league member (once the era has a Lord). Never raises.
create or replace function public.casino_lord_sync()
returns void language plpgsql security definer set search_path = public as $$
declare cur public.casino_lord; top_u uuid; top_t bigint; tid bigint; nm text; r bigint;
begin
  if not exists (select 1 from public.casino_lord_reigns where kind = 'crowned' and reign > public.casino_lord_era()) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('casino_lord_crown'));
  select * into cur from public.casino_lord where id;
  select w.user_id, public.casino_total(w.user_id) into top_u, top_t
    from public.casino_wallets w
   where exists (select 1 from public.teams t where t.user_id = w.user_id and not coalesce(t.is_exhibition, false))
     and not exists (select 1 from public.teams t where t.user_id = w.user_id and t.commissioner is true)
   order by public.casino_total(w.user_id) desc,
            (cur.active and w.user_id = cur.user_id) desc nulls last,   -- a tie keeps the crown where it is
            w.updated_at asc
   limit 1;
  if top_u is null or (cur.active and cur.user_id = top_u) then return; end if;
  select t.team_id into tid from public.teams t
   where t.user_id = top_u and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  nm := public.casino_name(top_u);
  insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance, moved)
  values ('crowned', top_u, tid, nm, top_t, true) returning reign into r;
  update public.casino_lord
     set user_id = top_u, team_id = tid, team_name = nm, balance_at_crowning = top_t, crowned_at = now(),
         reign = r, active = true, moved = true
   where id;
exception when others then
  raise warning 'casino_lord_sync: %', sqlerrm;
end $$;

-- The deferred trigger behind every wallet / seat / round change: VIP status, then the crown.
create or replace function public.casino_vip_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.casino_vip_sync(new.user_id);
  perform public.casino_lord_sync();
  return null;
end $$;

-- The Lord as the page sees it, now with the live balance and whether the crown moved
-- (moved = the small "changed hands" moment; false = the full coronation).
create or replace function public.casino_lord_view(p_uid uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('team_id', l.team_id, 'name', l.team_name, 'balance', public.casino_total(l.user_id),
                            'crowned_at', l.crowned_at, 'reign', l.reign, 'moved', l.moved,
                            'is_me', p_uid is not null and l.user_id = p_uid,
                            'seen', coalesce((select w.lord_seen_reign >= l.reign from public.casino_wallets w
                                               where w.user_id = p_uid), true))
    from public.casino_lord l where l.active;
$$;

revoke execute on function public.casino_lord_era() from public, anon, authenticated;
revoke execute on function public.casino_lord_crown(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_lord_sync() from public, anon, authenticated;
revoke execute on function public.casino_vip_trg() from public, anon, authenticated;
revoke execute on function public.casino_lord_view(uuid) from public, anon, authenticated;
