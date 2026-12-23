-- The escape spin (Charlie, 2026-12-23: "give him 1 spin a day that if he hits he gets out of Picky's casino" and
-- "he can put it on red or black"). For a player whose arrest left him with Evil Picky only (casino_arrests.evil_only).
-- Additive and re-runnable: add column if not exists / create or replace only. No DROP / DELETE / TRUNCATE.
--
--   * One spin per Chicago calendar day: he calls red or black, the roulette table's own draw (casino_rand_int(37), the
--     single-zero wheel) and its own coverage decide. 18 in 37; green loses. Never steered.
--   * No money: no stake, no payout, no ledger row, no wallet change. Nothing to do with the free 75,000 offer spin
--     (casino_offer_roulette_spin): neither uses up the other.
--   * A hit sets evil_only = false in the same transaction as the day's row. The arrest, the seizure and the balance
--     stay as they are. Evil Picky's texts are switched off on the Mac by server/casino_arrest.py (freed_at).
--   * Once a day by the unique key (user_id, day), under the wallet lock. Asked again it returns the day's result.
--   * The page's call ends in _spin and is on no allow list, so casino_door treats it as a bet (human pass).
-- Ships OFF. Switch and undo: tools/casino/door.sh escape-on | escape-off | back <key>.

alter table public.casino_arrests add column if not exists escape_on boolean not null default false;
alter table public.casino_arrests add column if not exists freed_at timestamptz;

create table if not exists public.casino_escape_spins (
  id bigint generated always as identity primary key,
  arrest_id bigint not null references public.casino_arrests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,                                -- America/Chicago
  pick text not null check (pick in ('red', 'black')),
  pocket int not null check (pocket between 0 and 36),
  hit boolean not null,
  created_at timestamptz not null default now(),
  unique (user_id, day)
);
alter table public.casino_escape_spins enable row level security;
revoke all on public.casino_escape_spins from public, anon, authenticated;

create or replace function public.casino_escape_result(s public.casino_escape_spins) returns jsonb
language sql immutable set search_path = public as $$
  select case when s.id is null then null else jsonb_build_object('pick', s.pick, 'pocket', s.pocket, 'hit', s.hit,
    'color', case when s.pocket = 0 then 'green' when public.casino_roulette_red(s.pocket) then 'red' else 'black' end) end
$$;

-- What the card shows; null = no card. After a hit it stays up for the rest of that day.
create or replace function public.casino_escape_view(p_uid uuid, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.casino_arrests; s public.casino_escape_spins; d date := (p_now at time zone 'America/Chicago')::date;
begin
  select * into a from public.casino_arrests
   where user_id = p_uid and undone_at is null and escape_on order by evil_only desc, id desc limit 1;
  if a.id is null then return null; end if;
  select * into s from public.casino_escape_spins where user_id = p_uid and day = d;
  if not a.evil_only and not coalesce(s.hit, false) then return null; end if;
  return jsonb_build_object('day', d, 'free', not a.evil_only, 'result', public.casino_escape_result(s),
    'next_at', ((d + 1)::timestamp at time zone 'America/Chicago'));
end $$;

create or replace function public.casino_escape_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.casino_allowed(public.casino_standing(auth.uid())) then public.casino_escape_view(auth.uid()) end
$$;

-- Out of (or back to) Evil Picky's: no VIP room is his right now. Over the line he holds an invitation (gold when
-- free, black when not), with no new gift for it. Chips on a live hand are left alone.
create or replace function public.casino_escape_leave_rooms(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.casino_vip set status = 'invited', updated_at = now() where user_id = p_uid and status in ('vegas', 'evil');
  if not found then return; end if;
  update public.casino_seats s set left_at = now() from public.casino_tables t
   where t.id = s.table_id and s.user_id = p_uid and s.left_at is null and s.riding = 0 and t.room in ('vegas', 'evil');
  update public.casino_wallets set room = 'main' where user_id = p_uid and room in ('vegas', 'evil');
end $$;

-- Internal: the day's spin on p_pocket (the tests pass the pocket and the clock). p_day is the day on his card, so a
-- retry after midnight gets yesterday's answer instead of quietly using today's spin.
create or replace function public.casino_escape_resolve(p_uid uuid, p_day date, p_pick text, p_pocket int, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.casino_arrests; s public.casino_escape_spins; won boolean;
begin
  perform 1 from public.casino_wallets where user_id = p_uid for update;   -- one at a time per player
  select * into s from public.casino_escape_spins where user_id = p_uid and day = p_day;
  if s.id is not null then   -- a double tap, a second tab, a lost answer: the same spin
    return jsonb_build_object('ok', true, 'replay', true, 'result', public.casino_escape_result(s),
                              'escape', public.casino_escape_view(p_uid, p_now));
  end if;
  select * into a from public.casino_arrests
   where user_id = p_uid and undone_at is null and escape_on and evil_only order by id desc limit 1 for update;
  if a.id is null then raise exception 'casino: no escape spin for you' using errcode = 'P0001'; end if;
  if p_day is distinct from (p_now at time zone 'America/Chicago')::date then
    raise exception 'casino: that was another day''s spin. Refresh the page.' using errcode = 'P0001';
  end if;
  if p_pick is null or p_pick not in ('red', 'black') then
    raise exception 'casino: call red or black' using errcode = 'P0001';
  end if;
  if p_pocket is null or p_pocket < 0 or p_pocket > 36 then raise exception 'casino: bad pocket' using errcode = 'P0001'; end if;
  won := p_pocket = any(public.casino_roulette_cover('european', jsonb_build_object('kind', p_pick)));
  insert into public.casino_escape_spins (arrest_id, user_id, day, pick, pocket, hit)
  values (a.id, p_uid, p_day, p_pick, p_pocket, won) returning * into s;
  if won then
    update public.casino_arrests set evil_only = false, freed_at = clock_timestamp()
     where user_id = p_uid and undone_at is null and evil_only;
    perform public.casino_escape_leave_rooms(p_uid);
  end if;
  return jsonb_build_object('ok', true, 'replay', false, 'result', public.casino_escape_result(s),
                            'escape', public.casino_escape_view(p_uid, p_now));
end $$;

create or replace function public.casino_escape_spin(p_day date, p_pick text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return public.casino_escape_resolve(u, p_day, p_pick, public.casino_rand_int(37));
end $$;

-- Undo a hit (service only): back to Evil Picky's, and the daily spin starts again the next day.
create or replace function public.casino_escape_back(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.casino_arrests;
begin
  select * into a from public.casino_arrests where key = p_key and undone_at is null;
  if a.id is null then raise exception 'casino: no such arrest' using errcode = 'P0001'; end if;
  perform 1 from public.casino_wallets where user_id = a.user_id for update;
  select * into a from public.casino_arrests where id = a.id for update;
  if not a.evil_only then
    update public.casino_arrests set evil_only = true, freed_at = null where id = a.id;
    perform public.casino_escape_leave_rooms(a.user_id);
  end if;
  return jsonb_build_object('ok', true, 'already', a.evil_only, 'name', a.name);
end $$;

revoke execute on function public.casino_escape_result(public.casino_escape_spins), public.casino_escape_view(uuid, timestamptz),
  public.casino_escape_leave_rooms(uuid), public.casino_escape_resolve(uuid, date, text, int, timestamptz),
  public.casino_escape_back(text) from public, anon, authenticated;
revoke execute on function public.casino_escape_state(), public.casino_escape_spin(date, text) from public, anon;
grant execute on function public.casino_escape_state(), public.casino_escape_spin(date, text) to authenticated;
