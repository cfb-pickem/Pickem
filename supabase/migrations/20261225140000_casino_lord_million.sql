-- THE CROWN TAKES A MILLION (Charlie, 2026-12-24: "you should have to at least hit 1m to get the lord crown", and "even
-- if I had 1m and go bk I shouldn't lose it if the next guy doesn't have 1m").
--
-- The first crowning already needed 1,000,000; the hand-overs after it went to whoever was richest, at any amount. Now
-- the crown only ever moves to a player holding 1,000,000 or more (wallet + felt, the figure it ranks by). Until there
-- is one richer than the Lord, the Lord keeps it, broke or not. Same for everybody.
-- One exception, as before: a Lord arrested for bot play (casino_in_custody) loses it. With nobody at 1,000,000 to take
-- it, that reign ends like a commissioner reset: no Lord, and the next player to cross 1,000,000 gets the coronation.
-- Nothing moves when this lands: whoever wears the crown now keeps it by the same rule.
--
-- Same body as 20261223200000 plus the `top_t < 1000000` block. Additive: create or replace only.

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
  if top_t < 1000000 then   -- nobody has a million: the Lord keeps it, unless he was just arrested
    if cur.active and public.casino_in_custody(cur.user_id) then
      insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance)
      values ('reset', cur.user_id, cur.team_id, cur.team_name, cur.balance_at_crowning);
      update public.casino_lord set active = false where id;
    end if;
    return;
  end if;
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

revoke execute on function public.casino_lord_sync() from public, anon, authenticated;
