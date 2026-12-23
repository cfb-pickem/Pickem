-- THE COMMISSIONER CAN BE THE LORD (Charlie, 2026-12-23: "if I have the most points I should be eligible to be the
-- lord like anyone else").
--
-- casino_lord_crown and casino_lord_sync skipped the commissioner (Chuck P). Same bodies as 20261212140000 without
-- those two lines: he is crowned, holds the crown and loses it by the rules everybody plays by. No crowning here: if
-- he is the richest when this lands, the next casino transaction hands the crown over the normal way.
-- casino_lord_admin (view / reset) is unchanged.
--
-- Additive: create or replace only. No DROP / DELETE / TRUNCATE.

-- The first crossing of the era crowns; after that the crown only moves by casino_lord_sync.
create or replace function public.casino_lord_crown(p_uid uuid, p_balance bigint)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare tid bigint; nm text; r bigint;
begin
  if p_uid is null or p_balance is null or p_balance < 1000000 then return false; end if;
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

revoke execute on function public.casino_lord_crown(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_lord_sync() from public, anon, authenticated;
