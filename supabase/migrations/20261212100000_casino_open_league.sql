-- Open Picky's Losers Casino to the whole league (Charlie, 2026-12-12): any
-- league member with a team gets in, seeded or not, and before the seeds are
-- set. The commissioner override stays. Signed-out visitors and users with no
-- (non-exhibition) team stay out. casino_standing() is unchanged: the standing
-- still says where a member is in the pool; it just no longer decides entry.
create or replace function public.casino_allowed(p_standing text)
returns boolean language sql immutable as $$
  select p_standing in ('eliminated', 'playoff', 'no_playoffs', 'commissioner');
$$;
revoke execute on function public.casino_allowed(text) from public, anon, authenticated;

-- Gate for every game RPC: signed in, a league member, wallet exists. Returns the uid.
-- (Name kept so the game RPCs that call it don't change.)
create or replace function public.casino_require_loser()
returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text;
begin
  s := public.casino_standing(u);
  if s = 'signed_out' then raise exception 'casino: sign in first' using errcode = 'P0001'; end if;
  if not public.casino_allowed(s) then raise exception 'casino: league members only' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_wallets where user_id = u) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  return u;
end $$;
revoke execute on function public.casino_require_loser() from public, anon, authenticated;
