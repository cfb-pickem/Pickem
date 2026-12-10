-- Picky's Losers Casino: the wallet.
--
-- Members who missed the pool's playoffs get a play-money casino. "Missed the
-- playoffs" is read straight from public.playoffs (the seeds the autopilot or
-- the commissioner wrote) for the current season (max(all_games.cfb_season)).
-- Nobody is a loser until the seeds exist.
--
-- THE BROWSER DECIDES NOTHING. Balances live in casino_wallets, which members
-- can read (their own row only) and never write. Every chip that moves goes
-- through casino_apply(), a security-definer function the API roles cannot
-- call directly; the game RPCs (separate migrations, one per game) call it.
-- The balance has a CHECK (balance >= 0) and casino_apply refuses any delta
-- that would cross it, so a bet bigger than the bankroll fails in Postgres no
-- matter what the page sends.
--
-- Additive only: tables, an index, policies, functions. Safe to re-run.

create table if not exists public.casino_wallets (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  balance      bigint not null default 0 check (balance >= 0),
  broke_grants integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.casino_ledger (
  id            bigserial primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  game          text not null,
  delta         bigint not null,
  balance_after bigint not null,
  note          jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists casino_ledger_user_idx on public.casino_ledger (user_id, id desc);

-- Hidden game state (shuffled decks, dealer hole cards, race cards). RLS on and
-- no policies at all: only the security-definer game functions touch it.
create table if not exists public.casino_rounds (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  game       text not null,
  status     text not null default 'open' check (status in ('open', 'done')),
  bet        bigint not null default 0 check (bet >= 0),
  payout     bigint,
  state      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists casino_rounds_one_open
  on public.casino_rounds (user_id, game) where status = 'open';


-- MULTIPLAYER TABLES (Charlie, 2026-12-10): blackjack, hold'em and racing are
-- played at shared tables of 1 to 6 seats. A solo table is a private table with
-- one seat. Seats never get deleted: leaving stamps left_at, and the partial
-- unique indexes below only count seats still occupied.
--
-- casino_seats.riding is money that has left the wallet and is on the felt (a
-- blackjack bet, a hold'em stack, a race ticket). The broke refill refuses while
-- any of it is out, the same as an open solo round.
create table if not exists public.casino_tables (
  id         bigserial primary key,
  game       text not null,
  private    boolean not null default false,
  max_seats  integer not null default 6 check (max_seats between 1 and 6),
  phase      text not null default 'waiting',
  phase_at   timestamptz not null default now(),
  hand_no    integer not null default 0,
  state      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists casino_tables_game_idx on public.casino_tables (game, private);

create table if not exists public.casino_seats (
  id         bigserial primary key,
  table_id   bigint not null references public.casino_tables(id) on delete cascade,
  seat       integer not null check (seat between 1 and 6),
  game       text not null,
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null,
  riding     bigint not null default 0 check (riding >= 0),
  state      jsonb not null default '{}'::jsonb,
  joined_at  timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  left_at    timestamptz
);
create unique index if not exists casino_seats_taken
  on public.casino_seats (table_id, seat) where left_at is null;
create unique index if not exists casino_seats_one_per_game
  on public.casino_seats (user_id, game) where left_at is null;
create index if not exists casino_seats_table_idx on public.casino_seats (table_id) where left_at is null;

alter table public.casino_wallets enable row level security;
alter table public.casino_ledger  enable row level security;
alter table public.casino_rounds  enable row level security;
alter table public.casino_tables  enable row level security;
alter table public.casino_seats   enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
                  and tablename = 'casino_wallets' and policyname = 'casino_wallets_read_own') then
    create policy casino_wallets_read_own on public.casino_wallets
      for select to authenticated using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public'
                  and tablename = 'casino_ledger' and policyname = 'casino_ledger_read_own') then
    create policy casino_ledger_read_own on public.casino_ledger
      for select to authenticated using (user_id = auth.uid());
  end if;
end $$;

-- Read your own row; never write. (RLS already has no write policy; this is the
-- second lock on the same door.)
revoke all on public.casino_wallets from public, anon, authenticated;
revoke all on public.casino_ledger  from public, anon, authenticated;
revoke all on public.casino_rounds from public, anon, authenticated;
revoke all on public.casino_tables from public, anon, authenticated;
revoke all on public.casino_seats  from public, anon, authenticated;
revoke all on sequence public.casino_tables_id_seq from public, anon, authenticated;
revoke all on sequence public.casino_seats_id_seq  from public, anon, authenticated;
grant select on public.casino_wallets to authenticated;
grant select on public.casino_ledger  to authenticated;
revoke all on sequence public.casino_ledger_id_seq from public, anon, authenticated;
revoke all on sequence public.casino_rounds_id_seq from public, anon, authenticated;

-- Where does this user stand? 'signed_out' | 'no_team' | 'no_playoffs' |
-- 'playoff' | 'eliminated' | 'commissioner'. Any one of a user's teams holding a
-- seed makes them a playoff user. Picky's exhibition team never counts.
--
-- COMMISSIONER OVERRIDE (Charlie, 2026-12-10): the commissioner gets in whatever
-- his standing, by the site's own role (teams.commissioner, the same rule as
-- is_commissioner()). Every other playoff user stays out.
--
-- Allowed in: 'eliminated' and 'commissioner' (casino_allowed()).
create or replace function public.casino_standing(p_uid uuid)
returns text
language sql stable security definer set search_path = public
as $$
  with s as (select max(g.cfb_season) as season from public.all_games g),
       mine as (select t.team_id from public.teams t
                 where p_uid is not null and t.user_id = p_uid
                   and not coalesce(t.is_exhibition, false))
  select case
    when p_uid is null then 'signed_out'
    when exists (select 1 from public.teams t where t.user_id = p_uid and t.commissioner is true) then 'commissioner'
    when not exists (select 1 from mine) then 'no_team'
    when not exists (select 1 from public.playoffs p, s where p.season = s.season) then 'no_playoffs'
    when exists (select 1 from public.playoffs p, s, mine
                  where p.season = s.season and p.team_id = mine.team_id) then 'playoff'
    else 'eliminated'
  end;
$$;

create or replace function public.casino_allowed(p_standing text)
returns boolean language sql immutable as $$
  select p_standing in ('eliminated', 'commissioner');
$$;

-- Move chips. The ONLY writer of casino_wallets.balance (with casino_enter's
-- insert of an empty wallet). Refuses to go below zero; logs every move.
create or replace function public.casino_apply(p_uid uuid, p_game text, p_delta bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare v bigint;
begin
  update public.casino_wallets
     set balance = balance + p_delta, updated_at = now()
   where user_id = p_uid and balance + p_delta >= 0
  returning balance into v;
  if v is null then
    if not exists (select 1 from public.casino_wallets where user_id = p_uid) then
      raise exception 'casino: no wallet yet' using errcode = 'P0001';
    end if;
    raise exception 'casino: not enough Picky Bucks' using errcode = 'P0001';
  end if;
  if p_delta <> 0 then
    insert into public.casino_ledger (user_id, game, delta, balance_after, note)
    values (p_uid, p_game, p_delta, v, p_note);
  end if;
  return v;
end $$;

-- Take a bet: a whole number from 1 to 1,000,000 that the wallet can cover.
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
begin
  if p_bet is null or p_bet < 1 or p_bet > 1000000 then
    raise exception 'casino: bets are 1 to 1,000,000 Picky Bucks' using errcode = 'P0001';
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $$;

-- Gate for every game RPC: signed in, eliminated, wallet exists. Returns the uid.
create or replace function public.casino_require_loser()
returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text;
begin
  s := public.casino_standing(u);
  if s = 'signed_out' then raise exception 'casino: sign in first' using errcode = 'P0001'; end if;
  if not public.casino_allowed(s) then raise exception 'casino: losers only' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.casino_wallets where user_id = u) then
    raise exception 'casino: no wallet yet' using errcode = 'P0001';
  end if;
  return u;
end $$;


-- Display name in the casino: the user's team name.
create or replace function public.casino_name(p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select t.team_name from public.teams t
                    where t.user_id = p_uid and not coalesce(t.is_exhibition, false)
                    order by t.team_id limit 1), 'A loser');
$$;

-- Money of this user's that is out on the felt (seats) or riding a solo round.
create or replace function public.casino_riding(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select sum(riding) from public.casino_seats where user_id = p_uid and left_at is null), 0)
       + coalesce((select sum(bet) from public.casino_rounds where user_id = p_uid and status = 'open'), 0);
$$;

-- The caller's live seat for a game (null if not seated). Internal.
create or replace function public.casino_my_seat(p_uid uuid, p_game text)
returns public.casino_seats language sql stable security definer set search_path = public as $$
  select * from public.casino_seats where user_id = p_uid and game = p_game and left_at is null;
$$;

-- Take a seat. p_solo: a fresh private one-seat table. p_table: that table or
-- 'casino: table full'. Neither: the busiest public table with a free seat, or
-- a new table when every one is full (so player 7 starts table two).
create or replace function public.casino_sit(p_game text, p_solo boolean default false, p_table bigint default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; t public.casino_tables; free_seat int;
begin
  u := public.casino_require_loser();
  if p_game not in ('blackjack', 'holdem', 'race') then
    raise exception 'casino: no such table game' using errcode = 'P0001';
  end if;
  if p_solo and p_game = 'holdem' then
    raise exception 'casino: hold''em needs at least two players' using errcode = 'P0001';
  end if;
  -- ONE SEATING AT A TIME PER GAME. Six phones tapping Join together must land
  -- at one table: without this, a join that found the table row locked by
  -- another join skipped it and opened a second table (seen live 2026-12-10).
  -- Seating takes milliseconds, so serializing it costs nothing.
  perform pg_advisory_xact_lock(hashtext('casino_sit:' || p_game));
  me := public.casino_my_seat(u, p_game);
  if me.id is not null then
    if (p_table is not null and p_table <> me.table_id)
       or (p_solo and not (select private from public.casino_tables where id = me.table_id))
       or (not p_solo and p_table is null and (select private from public.casino_tables where id = me.table_id)) then
      raise exception 'casino: leave your table first' using errcode = 'P0001';
    end if;
    update public.casino_seats set last_seen = now() where id = me.id;
    return jsonb_build_object('table_id', me.table_id, 'seat', me.seat, 'solo',
      (select private from public.casino_tables where id = me.table_id));
  end if;

  if p_solo then
    insert into public.casino_tables (game, private, max_seats) values (p_game, true, 1) returning * into t;
  elsif p_table is not null then
    select * into t from public.casino_tables where id = p_table and game = p_game for update;
    if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
    if t.private or (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      raise exception 'casino: table full' using errcode = 'P0001';
    end if;
  else
    select tt.* into t from public.casino_tables tt
     where tt.game = p_game and not tt.private
       and (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) < tt.max_seats
     order by (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) desc, tt.id
     limit 1
     for update of tt;
    if t.id is not null
       and (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      t := null;   -- filled up between the pick and the lock
    end if;
    if t.id is null then
      insert into public.casino_tables (game, private, max_seats) values (p_game, false, 6) returning * into t;
    end if;
  end if;

  select min(n) into free_seat from generate_series(1, t.max_seats) n
   where not exists (select 1 from public.casino_seats s where s.table_id = t.id and s.seat = n and s.left_at is null);
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, free_seat, p_game, u, public.casino_name(u));
  update public.casino_tables set updated_at = now() where id = t.id;
  return jsonb_build_object('table_id', t.id, 'seat', free_seat, 'solo', t.private);
end $$;

-- Stand up. Refused while money is still on the felt; each game settles or
-- cashes out its own seat first.
create or replace function public.casino_leave(p_game text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats;
begin
  u := public.casino_require_loser();
  select * into me from public.casino_seats where user_id = u and game = p_game and left_at is null for update;
  if me.id is null then return jsonb_build_object('ok', true); end if;
  if me.riding > 0 then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_seats set left_at = now() where id = me.id;
  return jsonb_build_object('ok', true);
end $$;

-- Wallet -> felt: take a bet (or a buy-in) for a seat. Returns the wallet balance.
create or replace function public.casino_seat_stake(p_seat_id bigint, p_amount bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare s public.casino_seats; b bigint;
begin
  select * into s from public.casino_seats where id = p_seat_id and left_at is null for update;
  if s.id is null then raise exception 'casino: not seated' using errcode = 'P0001'; end if;
  b := public.casino_take_bet(s.user_id, s.game, p_amount, p_note);
  update public.casino_seats set riding = riding + p_amount where id = s.id;
  return b;
end $$;

-- Felt -> wallet: release p_release of the seat's riding money and pay p_payout
-- (the total returned, stake included) into the wallet. Works on a seat that has
-- since left, so a walk-away still gets paid. Returns the wallet balance.
create or replace function public.casino_seat_settle(p_seat_id bigint, p_release bigint, p_payout bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare s public.casino_seats; b bigint;
begin
  select * into s from public.casino_seats where id = p_seat_id for update;
  if s.id is null then raise exception 'casino: no such seat' using errcode = 'P0001'; end if;
  if p_release < 0 or p_release > s.riding or p_payout < 0 then
    raise exception 'casino: bad settlement' using errcode = 'P0001';
  end if;
  update public.casino_seats set riding = riding - p_release where id = s.id;
  b := public.casino_apply(s.user_id, s.game, p_payout, p_note);
  return b;
end $$;

-- Who else is in here: a short feed of the casino's recent moments (big wins,
-- welcome gifts, the phrase), for everyone allowed in.
create or replace function public.casino_feed()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', public.casino_name(l.user_id), 'game', l.game,
                                        'delta', l.delta, 'at', l.created_at) order by l.id desc)
      from (select * from public.casino_ledger
             where game in ('welcome', 'broke')
                -- a big payout (stake included). Hold'em credits are cash-outs
                -- of a stack, not wins, so they stay off the feed.
                or (delta >= 1000 and game <> 'holdem')
             order by id desc limit 15) l), '[]'::jsonb);
end $$;

-- Page load: who am I to the casino, and what's my balance (null = no wallet).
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
    'riding', public.casino_riding(u), 'name', public.casino_name(u));
end $$;

-- First visit: create the wallet and credit the 10,000 welcome gift exactly
-- once (the insert's ON CONFLICT makes a double-click or a second tab a no-op).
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
    'name', public.casino_name(u));
end $$;

-- Broke: type the phrase, get 1,000. Only at exactly zero, and not while a bet
-- is still riding on an open hand.
create or replace function public.casino_broke(p_phrase text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; b bigint;
begin
  u := public.casino_require_loser();
  select balance into b from public.casino_wallets where user_id = u for update;
  if lower(btrim(coalesce(p_phrase, ''), E' \t\r\n')) <> 'chuck p is the smartest cfb genius i have ever met' then
    return jsonb_build_object('ok', false, 'reason', 'phrase', 'balance', b);
  end if;
  if b <> 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_broke', 'balance', b);
  end if;
  if public.casino_riding(u) > 0 then
    return jsonb_build_object('ok', false, 'reason', 'open_hand', 'balance', b);
  end if;
  b := public.casino_apply(u, 'broke', 1000, null);
  update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = u;
  return jsonb_build_object('ok', true, 'balance', b);
end $$;

-- Supabase grants EXECUTE on new functions to the API roles by default. The
-- internals must not be callable from the browser.
revoke execute on function public.casino_standing(uuid) from public, anon, authenticated;
revoke execute on function public.casino_apply(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_take_bet(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_require_loser() from public, anon, authenticated;
revoke execute on function public.casino_allowed(text) from public, anon, authenticated;
revoke execute on function public.casino_name(uuid) from public, anon, authenticated;
revoke execute on function public.casino_riding(uuid) from public, anon, authenticated;
revoke execute on function public.casino_my_seat(uuid, text) from public, anon, authenticated;
revoke execute on function public.casino_seat_stake(bigint, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_seat_settle(bigint, bigint, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_sit(text, boolean, bigint) from public, anon;
revoke execute on function public.casino_leave(text) from public, anon;
revoke execute on function public.casino_feed() from public, anon;
grant execute on function public.casino_sit(text, boolean, bigint) to authenticated;
grant execute on function public.casino_leave(text) to authenticated;
grant execute on function public.casino_feed() to authenticated;
revoke execute on function public.casino_status() from public;
revoke execute on function public.casino_enter() from public, anon;
revoke execute on function public.casino_broke(text) from public, anon;
grant execute on function public.casino_status() to anon, authenticated;
grant execute on function public.casino_enter() to authenticated;
grant execute on function public.casino_broke(text) to authenticated;
