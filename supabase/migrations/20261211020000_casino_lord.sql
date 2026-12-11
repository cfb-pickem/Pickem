-- Picky's Losers Casino: THE NEW LORD (Charlie, 2026-12-10).
--
-- The first player whose casino wallet reaches 1,000,000 Picky Bucks is crowned
-- "the new Lord". First-ever only: once a lord is crowned it never changes (one
-- singleton row, never updated). The commissioner (Chuck P, the old lord) can't
-- crown himself: the new lord is the one who deposes him.
--
-- WHERE IT HAPPENS: a trigger on casino_wallets, after any balance increase that
-- lands at 1,000,000 or more. casino_apply is the only writer of the balance, so
-- every credit path (a game payout, casino_seat_settle, a hold'em cash-out) goes
-- through it, inside the same transaction: a rolled-back win crowns nobody.
--
-- RACE-SAFE: the row's primary key is a constant (id = true), and the insert is
-- ON CONFLICT DO NOTHING. Two players crossing at once: the second insert waits
-- on the first's uncommitted key, then does nothing. Exactly one lord.
--
-- NOT CLIENT-CALLABLE: casino_lord_crown and the trigger function have EXECUTE
-- revoked from the API roles; casino_lord is select-only for anon/authenticated
-- (RLS read policy + column grants that leave out user_id). The page learns the
-- lord from casino_status() / casino_enter() ('lord', with is_me).
--
-- Additive and re-runnable: create table if not exists, guarded policy, create or
-- replace function / trigger. No DROP / DELETE / TRUNCATE.

create table if not exists public.casino_lord (
  id                  boolean primary key default true check (id),
  user_id             uuid not null,
  team_id             bigint,
  team_name           text not null,
  balance_at_crowning bigint not null,
  crowned_at          timestamptz not null default now()
);

alter table public.casino_lord enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
                  and tablename = 'casino_lord' and policyname = 'casino_lord_read') then
    create policy casino_lord_read on public.casino_lord for select to anon, authenticated using (true);
  end if;
end $$;
revoke all on public.casino_lord from public, anon, authenticated;
grant select (id, team_id, team_name, balance_at_crowning, crowned_at) on public.casino_lord to anon, authenticated;

-- Crown p_uid if nobody has been crowned yet and the balance is 1,000,000+.
-- Internal (the trigger calls it). Returns true only for the call that crowned.
create or replace function public.casino_lord_crown(p_uid uuid, p_balance bigint)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare tid bigint; won boolean;
begin
  if p_uid is null or p_balance is null or p_balance < 1000000 then return false; end if;
  if exists (select 1 from public.casino_lord) then return false; end if;
  if public.casino_standing(p_uid) = 'commissioner' then return false; end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  insert into public.casino_lord (id, user_id, team_id, team_name, balance_at_crowning)
  values (true, p_uid, tid, public.casino_name(p_uid), p_balance)
  on conflict (id) do nothing
  returning true into won;
  return coalesce(won, false);
end $$;

create or replace function public.casino_lord_on_wallet()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.casino_lord_crown(new.user_id, new.balance);
  return null;
end $$;

create or replace trigger casino_lord_crowning
  after update of balance on public.casino_wallets
  for each row when (new.balance >= 1000000 and new.balance > old.balance)
  execute function public.casino_lord_on_wallet();

-- The lord as the page sees it: null, or {team_id, name, balance, crowned_at, is_me}.
create or replace function public.casino_lord_view(p_uid uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('team_id', l.team_id, 'name', l.team_name, 'balance', l.balance_at_crowning,
                            'crowned_at', l.crowned_at, 'is_me', p_uid is not null and l.user_id = p_uid)
    from public.casino_lord l;
$$;

-- casino_status / casino_enter: unchanged, plus 'lord'.
create or replace function public.casino_status()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text; b bigint;
begin
  s := public.casino_standing(u);
  if public.casino_allowed(s) then
    select balance into b from public.casino_wallets where user_id = u;
  end if;
  return jsonb_build_object('standing', s, 'allowed', public.casino_allowed(s), 'balance', b,
    'riding', public.casino_riding(u), 'name', public.casino_name(u), 'lord', public.casino_lord_view(u));
end $$;

create or replace function public.casino_enter()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text; created boolean := false; b bigint;
begin
  s := public.casino_standing(u);
  if not public.casino_allowed(s) then
    return jsonb_build_object('standing', s, 'allowed', false);
  end if;
  insert into public.casino_wallets (user_id, balance) values (u, 0)
  on conflict (user_id) do nothing
  returning true into created;
  if coalesce(created, false) then
    b := public.casino_apply(u, 'welcome', 10000, null);
  else
    select balance into b from public.casino_wallets where user_id = u;
  end if;
  return jsonb_build_object('standing', s, 'allowed', true, 'first_visit', coalesce(created, false), 'balance', b,
    'name', public.casino_name(u), 'lord', public.casino_lord_view(u));
end $$;

revoke execute on function public.casino_lord_crown(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_lord_on_wallet() from public, anon, authenticated;
revoke execute on function public.casino_lord_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_status() from public;
revoke execute on function public.casino_enter() from public, anon;
grant execute on function public.casino_status() to anon, authenticated;
grant execute on function public.casino_enter() to authenticated;
