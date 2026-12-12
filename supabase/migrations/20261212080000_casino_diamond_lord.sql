-- Picky's Losers Casino (Charlie, 2026-12-12): DIAMOND TIER, PLAY COUNTS and
-- THE LORD TAKEOVER.
--
-- DIAMOND TIERS, an easter egg. Two tiers, set in ONE place (casino_tiers()):
--
--   Diamond        225 Chuck P refills (casino_wallets.broke_grants, the counter
--                  casino_broke already keeps): 5% better odds + one-tap reload.
--   Black Diamond  500 refills: 10% better odds (not 15: the boost doesn't stack),
--                  everything Diamond gets, and the High Roller Room.
--
--   Better odds: every win at slots, video poker, blackjack and the races pays
--      the tier's percent more. The bonus is that percent of what the win paid ON
--      TOP of its stake (rounded up): at 10% a 1:1 blackjack win pays 1.1:1, 3:2
--      pays 1.65:1, a 5-1 horse pays 5.5-1, a 10x slot line pays 10.9x; at 5% they
--      are 1.05:1, 1.575:1, 5.25-1, 10.45x. Pushes, refunds, losses and hold'em
--      (players against players, no house) get nothing extra. Folded into the
--      payout's own ledger row inside casino_apply (note.diamond_bonus = the
--      extra), so the balance every game RPC returns already has it, and biggest
--      win / the feed / the house card all count it with no other change.
--   Instant reload: one tap on the certification statement itself (the page's
--      button IS the statement), no typing. casino_broke_tap(p_phrase) refuses
--      anyone below Diamond, then runs casino_broke with exactly that statement:
--      same rules (only at 0, nothing riding), same ledger row.
--
-- BET CAP + HIGH ROLLER ROOM (Charlie, 2026-12-12). Every bet in the casino is
-- capped at 50,000 (casino_take_bet, the one place every game takes a bet), except
-- in the High Roller Room, which has no max (the wallet is the limit). The room is
-- casino_wallets.room ('main' | 'high'); table games seat players only with their
-- own room (casino_tables.room). casino_room('high') lets in Black Diamonds, the
-- current Lord and the commissioner; it refuses with money on a table. Losing the
-- pass (a dethroned Lord) puts the 50,000 cap straight back.
--
-- Each unlock popup shows once: casino_diamond_seen() stamps
-- casino_wallets.diamond_seen_at / black_seen_at when the player closes it.
--
-- casino_status / casino_enter / casino_broke now carry 'diamond' (see
-- casino_diamond_view); casino_leaderboard rows carry 'diamond' (boolean) and
-- 'tier' ('diamond' | 'black' | null).
--
-- casino_table_diamonds() (public): the Diamond members seated at the caller's
-- shared tables (not the caller), so the page can give the others a short
-- "A Diamond member has joined" moment. Public tables only, names only.
--
-- PLAY COUNTS (Charlie, 2026-12-12): leaderboard rows carry 'plays', how many
-- times each player has played each game, counted from the ledger's stake rows
-- (no new counter; every bet has always been logged):
--   slots      spins          one stake row per pull
--   poker      video poker hands   stake rows with note.what = 'deal'
--   blackjack  hands          distinct (table, hand) staked on (a double or a
--                             split adds a row, not a hand)
--   race       races          distinct (table_id, race_no) with a ticket
--   holdem     tables         distinct tables bought in at (hands at a hold'em
--                             table aren't kept per player)
--
-- THE LORD TAKEOVER. Replaces the first-ever-only rule of 20261211020000:
--   * the LATEST player to cross 1,000,000 Picky Bucks (a balance going from
--     under to 1,000,000+) takes the crown, every time. The commissioner, Chuck P,
--     still can't crown himself: he's the fallen king.
--   * casino_lord stays the one current-lord row (updated in place, never
--     deleted) plus reign (the coronation number) and active (false after a
--     commissioner reset). casino_lord_reigns keeps every coronation and reset.
--   * the reload statement flips to the Lord: "<Lord> is the smartest CFB Genius
--     I have ever met" (casino_reload_phrase()); casino_broke accepts only the
--     current one, and every answer carries 'phrase' so the page can update.
--   * the coronation shows once to every player: casino_wallets.lord_seen_reign,
--     stamped by casino_lord_seen(reign) when they close it. A wallet opened after
--     the crowning starts out having seen it.
--   * casino_lord_admin('view' | 'reset'): commissioner only. Reset ends the
--     current reign (active = false); the statement goes back to Chuck P.
--
-- Additive and re-runnable: add column if not exists, create table if not
-- exists, create or replace function / trigger, grants. No DROP / DELETE /
-- TRUNCATE.

alter table public.casino_wallets add column if not exists diamond_seen_at timestamptz;
alter table public.casino_wallets add column if not exists black_seen_at timestamptz;

-- THE TIERS. The one place the thresholds and the odds boost live.
create or replace function public.casino_tiers()
returns jsonb language sql immutable as $$
  select '[{"key": "diamond", "name": "Diamond", "at": 225, "pct": 5},
           {"key": "black", "name": "Black Diamond", "at": 500, "pct": 10}]'::jsonb
$$;

create or replace function public.casino_diamond_at()
returns integer language sql immutable as $$ select (public.casino_tiers()->0->>'at')::int $$;

create or replace function public.casino_black_at()
returns integer language sql immutable as $$ select (public.casino_tiers()->1->>'at')::int $$;

-- The highest tier this many refills reaches, or null.
create or replace function public.casino_tier_of(p_grants bigint)
returns jsonb language sql immutable as $$
  select t from jsonb_array_elements(public.casino_tiers()) t
   where (t->>'at')::bigint <= coalesce(p_grants, 0)
   order by (t->>'at')::bigint desc limit 1
$$;

create or replace function public.casino_tier(p_uid uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select public.casino_tier_of((select w.broke_grants from public.casino_wallets w where w.user_id = p_uid));
$$;

create or replace function public.casino_is_black(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select w.broke_grants >= public.casino_black_at()
                     from public.casino_wallets w where w.user_id = p_uid), false);
$$;

create or replace function public.casino_is_diamond(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select w.broke_grants >= public.casino_diamond_at()
                     from public.casino_wallets w where w.user_id = p_uid), false);
$$;

-- The Diamond extra on a credit about to be written (internal). 0 unless: the
-- player is a Diamond, it's a house game payout, not a refund, and it won more
-- than its stake. The stake is found exactly the way casino_feed_net finds it
-- (the row isn't inserted yet, so it gets the largest id: every earlier row of
-- the same hand / race counts toward the stake).
create or replace function public.casino_diamond_bonus(p_uid uuid, p_game text, p_delta bigint, p_note jsonb)
returns bigint
language plpgsql stable security definer set search_path = public
as $$
declare net bigint; pct int;
begin
  if p_delta is null or p_delta <= 0 or p_game is null or p_game not in ('slots', 'poker', 'blackjack', 'race') then
    return 0;
  end if;
  if coalesce(p_note->>'refund' = 'true', false) then return 0; end if;
  pct := (public.casino_tier(p_uid)->>'pct')::int;
  if pct is null then return 0; end if;
  net := public.casino_feed_net(row(9223372036854775807, p_uid, p_game, p_delta, 0, p_note, now())::public.casino_ledger);
  if net is null or net <= 0 then return 0; end if;
  return ceil(net * pct / 100.0)::bigint;
end $$;

-- Move chips. The ONLY writer of casino_wallets.balance (with casino_enter's
-- insert of an empty wallet). Refuses to go below zero; logs every move.
-- Unchanged except a Diamond's winning payout gets its tier's boost folded in.
create or replace function public.casino_apply(p_uid uuid, p_game text, p_delta bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare v bigint; bonus bigint := 0;
begin
  if p_delta > 0 then
    bonus := public.casino_diamond_bonus(p_uid, p_game, p_delta, p_note);
    if bonus > 0 then
      p_delta := p_delta + bonus;
      p_note := coalesce(p_note, '{}'::jsonb) || jsonb_build_object('diamond_bonus', bonus);
    end if;
  end if;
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

-- What the page needs: {unlocked, tier, name, pct, seen (this tier's popup), reloads,
-- at, black_at, tiers, room, high_ok, max_bet (null = no max), last_bonus: {id, amount, game} | null}.
-- plpgsql so it can call the room helpers defined further down.
create or replace function public.casino_diamond_view(p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare w public.casino_wallets; t jsonb;
begin
  select * into w from public.casino_wallets where user_id = p_uid;
  if w.user_id is null then return null; end if;
  t := public.casino_tier_of(w.broke_grants);
  return jsonb_build_object(
    'unlocked', t is not null,
    'tier', t->>'key',
    'name', t->>'name',
    'pct', (t->>'pct')::int,
    'seen', case t->>'key' when 'black' then w.black_seen_at is not null else w.diamond_seen_at is not null end,
    'reloads', w.broke_grants,
    'at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'tiers', public.casino_tiers(),
    'room', public.casino_my_room(p_uid),
    'high_ok', public.casino_high_ok(p_uid),
    'max_bet', case when public.casino_my_room(p_uid) = 'high' then null else public.casino_bet_cap() end,
    'last_bonus', case when t is not null then (
      select jsonb_build_object('id', c.id, 'amount', (c.note->>'diamond_bonus')::bigint, 'game', c.game)
        from public.casino_ledger c
       where c.user_id = w.user_id and c.note ? 'diamond_bonus'
       order by c.id desc limit 1) end);
end $$;

-- The player closed the unlock popup: never show it again.
create or replace function public.casino_diamond_seen()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  update public.casino_wallets
     set diamond_seen_at = coalesce(diamond_seen_at, now()),
         black_seen_at = case when broke_grants >= public.casino_black_at() then coalesce(black_seen_at, now()) end
   where user_id = u and broke_grants >= public.casino_diamond_at();
  return jsonb_build_object('ok', true, 'diamond', public.casino_diamond_view(u));
end $$;


-- ======================================================== THE LORD TAKEOVER
alter table public.casino_lord add column if not exists reign bigint;
alter table public.casino_lord add column if not exists active boolean not null default true;
alter table public.casino_wallets add column if not exists lord_seen_reign bigint not null default 0;

create table if not exists public.casino_lord_reigns (
  reign     bigserial primary key,
  kind      text not null default 'crowned' check (kind in ('crowned', 'reset')),
  user_id   uuid,
  team_id   bigint,
  team_name text,
  balance   bigint,
  by_user   uuid,
  at        timestamptz not null default now()
);
alter table public.casino_lord_reigns enable row level security;
revoke all on public.casino_lord_reigns from public, anon, authenticated;
revoke all on sequence public.casino_lord_reigns_reign_seq from public, anon, authenticated;
grant select (id, team_id, team_name, balance_at_crowning, crowned_at, reign, active) on public.casino_lord to anon, authenticated;

-- A lord crowned under the old rule becomes reign 1.
do $$
declare r bigint;
begin
  if exists (select 1 from public.casino_lord where reign is null) then
    insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance, at)
    select 'crowned', l.user_id, l.team_id, l.team_name, l.balance_at_crowning, l.crowned_at from public.casino_lord l
    returning reign into r;
    update public.casino_lord set reign = r where id and reign is null;
  end if;
end $$;

-- The reload statement: Chuck P until a Lord is crowned, then the Lord.
create or replace function public.casino_reload_phrase()
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((select l.team_name from public.casino_lord l where l.active), 'Chuck P')
         || ' is the smartest CFB Genius I have ever met';
$$;

-- How a typed (or tapped) statement is compared: case, runs of spaces, a
-- non-breaking space, a curly apostrophe and a trailing . or ! don't matter.
create or replace function public.casino_phrase_norm(p text)
returns text language sql immutable as $$
  select regexp_replace(btrim(regexp_replace(lower(replace(replace(coalesce(p, ''), E' ', ' '), E'’', '''')),
                                             '\s+', ' ', 'g')), '[.!]+$', '');
$$;

-- Crown p_uid (internal; the wallet trigger calls it). Returns true when it crowned.
create or replace function public.casino_lord_crown(p_uid uuid, p_balance bigint)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare tid bigint; nm text; r bigint;
begin
  if p_uid is null or p_balance is null or p_balance < 1000000 then return false; end if;
  if public.casino_standing(p_uid) = 'commissioner' then return false; end if;
  perform pg_advisory_xact_lock(hashtext('casino_lord_crown'));   -- two crossings at once: one after the other
  if exists (select 1 from public.casino_lord where active and user_id = p_uid) then return false; end if;
  select t.team_id into tid from public.teams t
   where t.user_id = p_uid and not coalesce(t.is_exhibition, false) order by t.team_id limit 1;
  nm := public.casino_name(p_uid);
  insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance)
  values ('crowned', p_uid, tid, nm, p_balance) returning reign into r;
  insert into public.casino_lord (id, user_id, team_id, team_name, balance_at_crowning, crowned_at, reign, active)
  values (true, p_uid, tid, nm, p_balance, now(), r, true)
  on conflict (id) do update
     set user_id = excluded.user_id, team_id = excluded.team_id, team_name = excluded.team_name,
         balance_at_crowning = excluded.balance_at_crowning, crowned_at = excluded.crowned_at,
         reign = excluded.reign, active = true;
  return true;
end $$;

-- Every crossing from under 1,000,000 to 1,000,000+ (casino_apply is the only
-- balance writer, so every win path lands here, inside its transaction).
create or replace trigger casino_lord_crowning
  after update of balance on public.casino_wallets
  for each row when (new.balance >= 1000000 and old.balance < 1000000)
  execute function public.casino_lord_on_wallet();

-- The Lord as the page sees it: null, or {team_id, name, balance, crowned_at, reign, is_me, seen}.
create or replace function public.casino_lord_view(p_uid uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('team_id', l.team_id, 'name', l.team_name, 'balance', l.balance_at_crowning,
                            'crowned_at', l.crowned_at, 'reign', l.reign,
                            'is_me', p_uid is not null and l.user_id = p_uid,
                            'seen', coalesce((select w.lord_seen_reign >= l.reign from public.casino_wallets w
                                               where w.user_id = p_uid), true))
    from public.casino_lord l where l.active;
$$;

-- The player closed the coronation: don't show this reign again.
create or replace function public.casino_lord_seen(p_reign bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; cur bigint;
begin
  u := public.casino_require_loser();
  select l.reign into cur from public.casino_lord l where l.active;
  update public.casino_wallets set lord_seen_reign = greatest(lord_seen_reign, least(coalesce(p_reign, 0), coalesce(cur, 0)))
   where user_id = u;
  return jsonb_build_object('ok', true, 'lord', public.casino_lord_view(u));
end $$;

-- Commissioner only: see the Lord and the reign history, or reset (end the reign).
create or replace function public.casino_lord_admin(p_action text default 'view')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from public.teams t where t.user_id = u and t.commissioner is true) then
    raise exception 'casino: commissioner only' using errcode = 'P0001';
  end if;
  if p_action = 'reset' then
    insert into public.casino_lord_reigns (kind, user_id, team_id, team_name, balance, by_user)
    select 'reset', l.user_id, l.team_id, l.team_name, l.balance_at_crowning, u from public.casino_lord l where l.active;
    update public.casino_lord set active = false where id and active;
  elsif coalesce(p_action, '') <> 'view' then
    raise exception 'casino: view or reset' using errcode = 'P0001';
  end if;
  return jsonb_build_object('lord', public.casino_lord_view(u), 'phrase', public.casino_reload_phrase(),
    'history', coalesce((select jsonb_agg(jsonb_build_object('reign', h.reign, 'kind', h.kind, 'name', h.team_name,
                                                             'balance', h.balance, 'at', h.at) order by h.reign desc)
                           from (select * from public.casino_lord_reigns order by reign desc limit 20) h), '[]'::jsonb));
end $$;

-- ================================================ BET CAP + HIGH ROLLER ROOM
alter table public.casino_wallets add column if not exists room text not null default 'main';
alter table public.casino_tables add column if not exists room text not null default 'main';

create or replace function public.casino_bet_cap()
returns bigint language sql immutable as $$ select 50000::bigint $$;

-- Who may use the High Roller Room: Black Diamonds, the current Lord, the commissioner.
create or replace function public.casino_high_ok(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_uid is not null and (
    public.casino_is_black(p_uid)
    or exists (select 1 from public.casino_lord l where l.active and l.user_id = p_uid)
    or exists (select 1 from public.teams t where t.user_id = p_uid and t.commissioner is true));
$$;

-- The room a player is really in: 'high' only while they still hold a pass.
create or replace function public.casino_my_room(p_uid uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case when (select w.room from public.casino_wallets w where w.user_id = p_uid) = 'high'
                   and public.casino_high_ok(p_uid) then 'high' else 'main' end;
$$;

-- Take a bet: a whole number the wallet can cover, at most 50,000 outside the
-- High Roller Room (no max inside it). Every game's stake comes through here.
create or replace function public.casino_take_bet(p_uid uuid, p_game text, p_bet bigint, p_note jsonb default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
begin
  if p_bet is null or p_bet < 1
     or (p_bet > public.casino_bet_cap() and public.casino_my_room(p_uid) <> 'high') then
    raise exception 'casino: bets are 1 to 50,000 Picky Bucks (no max in the High Roller Room)' using errcode = 'P0001';
  end if;
  return public.casino_apply(p_uid, p_game, -p_bet, p_note);
end $$;

-- Take a seat: as 20261210150000, but only at a table in the player's own room.
create or replace function public.casino_sit(p_game text, p_solo boolean default false, p_table bigint default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; me public.casino_seats; t public.casino_tables; free_seat int; rm text;
begin
  u := public.casino_require_loser();
  if p_game not in ('blackjack', 'holdem', 'race') then
    raise exception 'casino: no such table game' using errcode = 'P0001';
  end if;
  if p_solo and p_game = 'holdem' then
    raise exception 'casino: hold''em needs at least two players' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('casino_sit:' || p_game));
  rm := public.casino_my_room(u);
  me := public.casino_my_seat(u, p_game);
  if me.id is not null then
    if (p_table is not null and p_table <> me.table_id)
       or (p_solo and not (select private from public.casino_tables where id = me.table_id))
       or (not p_solo and p_table is null and (select private from public.casino_tables where id = me.table_id)) then
      raise exception 'casino: leave your table first' using errcode = 'P0001';
    end if;
    update public.casino_seats set last_seen = now() where id = me.id;
    return jsonb_build_object('table_id', me.table_id, 'seat', me.seat, 'solo',
      (select private from public.casino_tables where id = me.table_id),
      'room', (select room from public.casino_tables where id = me.table_id));
  end if;

  if p_solo then
    insert into public.casino_tables (game, private, max_seats, room) values (p_game, true, 1, rm) returning * into t;
  elsif p_table is not null then
    select * into t from public.casino_tables where id = p_table and game = p_game for update;
    if t.id is null then raise exception 'casino: no such table' using errcode = 'P0001'; end if;
    if t.room <> rm then raise exception 'casino: that table is in the other room' using errcode = 'P0001'; end if;
    if t.private or (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      raise exception 'casino: table full' using errcode = 'P0001';
    end if;
  else
    select tt.* into t from public.casino_tables tt
     where tt.game = p_game and not tt.private and tt.room = rm
       and (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) < tt.max_seats
     order by (select count(*) from public.casino_seats s where s.table_id = tt.id and s.left_at is null) desc, tt.id
     limit 1
     for update of tt;
    if t.id is not null
       and (select count(*) from public.casino_seats s where s.table_id = t.id and s.left_at is null) >= t.max_seats then
      t := null;
    end if;
    if t.id is null then
      insert into public.casino_tables (game, private, max_seats, room) values (p_game, false, 6, rm) returning * into t;
    end if;
  end if;

  select min(n) into free_seat from generate_series(1, t.max_seats) n
   where not exists (select 1 from public.casino_seats s where s.table_id = t.id and s.seat = n and s.left_at is null);
  insert into public.casino_seats (table_id, seat, game, user_id, name)
  values (t.id, free_seat, p_game, u, public.casino_name(u));
  update public.casino_tables set updated_at = now() where id = t.id;
  return jsonb_build_object('table_id', t.id, 'seat', free_seat, 'solo', t.private, 'room', t.room);
end $$;

-- Walk into (or out of) the High Roller Room. Stands the player up from every
-- table first; refused while money is still out on one.
create or replace function public.casino_room(p_room text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if p_room is null or p_room not in ('main', 'high') then
    raise exception 'casino: no such room' using errcode = 'P0001';
  end if;
  if p_room = 'high' and not public.casino_high_ok(u) then
    raise exception 'casino: Black Diamond only: 500 reloads' using errcode = 'P0001';
  end if;
  perform 1 from public.casino_wallets where user_id = u for update;
  if exists (select 1 from public.casino_seats where user_id = u and left_at is null and riding > 0) then
    raise exception 'casino: finish your hand first' using errcode = 'P0001';
  end if;
  update public.casino_seats set left_at = now() where user_id = u and left_at is null;
  update public.casino_wallets set room = p_room where user_id = u;
  return jsonb_build_object('ok', true, 'room', public.casino_my_room(u), 'diamond', public.casino_diamond_view(u));
end $$;

-- ================================================ BLACKJACK SPLIT FIX
-- Split only a true pair: the same RANK (K-K, J-J, 10-10, 8-8), not just the same
-- value (K-J, 10-Q are no pair). Card c's rank is c % 13. Every blackjack table
-- (solo, shared, High Roller) asks this one function, both for the Split button
-- and when the move comes in.
create or replace function public.casino_bj_can_split(p_cards int[])
returns boolean language sql immutable set search_path = public as $$
  select coalesce(cardinality(p_cards), 0) = 2 and p_cards[1] % 13 = p_cards[2] % 13
$$;
revoke execute on function public.casino_bj_can_split(int[]) from public, anon, authenticated;

-- casino_status / casino_enter / casino_broke: plus 'diamond' and the Lord's 'phrase'.
create or replace function public.casino_status()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u uuid := auth.uid(); s text; b bigint; d jsonb;
begin
  s := public.casino_standing(u);
  if public.casino_allowed(s) then
    select balance into b from public.casino_wallets where user_id = u;
    d := public.casino_diamond_view(u);
  end if;
  return jsonb_build_object('standing', s, 'allowed', public.casino_allowed(s), 'balance', b,
    'riding', public.casino_riding(u), 'name', public.casino_name(u), 'lord', public.casino_lord_view(u),
    'diamond', d, 'phrase', public.casino_reload_phrase());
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
    update public.casino_wallets
       set lord_seen_reign = coalesce((select l.reign from public.casino_lord l where l.active), 0) where user_id = u;
    b := public.casino_apply(u, 'welcome', 10000, null);
  else
    select balance into b from public.casino_wallets where user_id = u;
  end if;
  return jsonb_build_object('standing', s, 'allowed', true, 'first_visit', coalesce(created, false), 'balance', b,
    'name', public.casino_name(u), 'lord', public.casino_lord_view(u), 'diamond', public.casino_diamond_view(u),
    'phrase', public.casino_reload_phrase());
end $$;

-- Broke: certify the statement, get 1,000. Only at exactly zero, and not while
-- a bet is still riding on an open hand. The statement is the current Lord's
-- (casino_reload_phrase); 'diamond' and 'phrase' ride on every answer.
create or replace function public.casino_broke(p_phrase text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; b bigint; want text := public.casino_reload_phrase();
begin
  u := public.casino_require_loser();
  select balance into b from public.casino_wallets where user_id = u for update;
  if public.casino_phrase_norm(p_phrase) <> public.casino_phrase_norm(want) then
    return jsonb_build_object('ok', false, 'reason', 'phrase', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  if b <> 0 then
    return jsonb_build_object('ok', false, 'reason', 'not_broke', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  if public.casino_riding(u) > 0 then
    return jsonb_build_object('ok', false, 'reason', 'open_hand', 'balance', b, 'phrase', want,
                              'diamond', public.casino_diamond_view(u));
  end if;
  b := public.casino_apply(u, 'broke', 1000, null);
  update public.casino_wallets set broke_grants = broke_grants + 1 where user_id = u;
  return jsonb_build_object('ok', true, 'balance', b, 'phrase', want, 'diamond', public.casino_diamond_view(u));
end $$;

-- Diamond one-tap reload: the button is the statement; tapping it certifies it.
-- Diamonds only (checked here, not just hidden on the page), then exactly the
-- typed path.
create or replace function public.casino_broke_tap(p_phrase text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  if not public.casino_is_diamond(u) then
    raise exception 'casino: Diamond members only' using errcode = 'P0001';
  end if;
  return public.casino_broke(p_phrase);
end $$;

-- The Leaderboard: as 20261211040000, plus 'diamond' and 'plays' per player; the lord is the active one.
create or replace function public.casino_leaderboard()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with lord as (select l.user_id from public.casino_lord l where l.active),
  boss as (select distinct t.user_id from public.teams t where t.commissioner is true and t.user_id is not null),
  wins as (
    select c.user_id, max(public.casino_feed_net(c)) as best
      from public.casino_ledger c
     where c.delta > 0 and c.game in ('slots', 'poker', 'blackjack', 'race')
       and not coalesce(c.note->>'refund' = 'true', false)
     group by c.user_id),
  peaks as (select c.user_id, max(c.balance_after) as peak from public.casino_ledger c group by c.user_id),
  plays as (
    select c.user_id, jsonb_build_object(
        'blackjack', count(distinct case when c.game = 'blackjack' then (c.note->>'table') || ':' || (c.note->>'hand') end),
        'slots', count(*) filter (where c.game = 'slots'),
        'poker', count(*) filter (where c.game = 'poker' and coalesce(c.note->>'what', 'deal') = 'deal'),
        'holdem', count(distinct case when c.game = 'holdem' then coalesce(c.note->>'table', c.id::text) end),
        'race', count(distinct case when c.game = 'race' then (c.note->>'table_id') || ':' || (c.note->>'race_no') end)) as n
      from public.casino_ledger c
     where c.delta < 0 and c.game in ('blackjack', 'slots', 'poker', 'holdem', 'race')
     group by c.user_id),
  rows as (
    select w.user_id, w.balance, w.broke_grants,
           greatest(w.balance, coalesce(p.peak, 0)) as peak,
           greatest(coalesce(x.best, 0), 0) as best,
           coalesce(pl.n, '{"blackjack": 0, "slots": 0, "poker": 0, "holdem": 0, "race": 0}'::jsonb) as plays,
           public.casino_name(w.user_id) as name,
           (select t.team_id from public.teams t
             where t.user_id = w.user_id and not coalesce(t.is_exhibition, false) order by t.team_id limit 1) as team_id
      from public.casino_wallets w
      left join peaks p on p.user_id = w.user_id
      left join wins x on x.user_id = w.user_id
      left join plays pl on pl.user_id = w.user_id)
  select jsonb_build_object(
    'lord_at', 1000000,
    'diamond_at', public.casino_diamond_at(),
    'black_at', public.casino_black_at(),
    'lord', public.casino_lord_view(auth.uid()),
    'house', public.casino_house(),
    'players', coalesce(jsonb_agg(jsonb_build_object(
        'rank', r.rk, 'team_id', r.team_id, 'name', r.name, 'balance', r.balance, 'peak', r.peak,
        'broke', r.broke_grants, 'biggest_win', r.best,
        'progress', least(100, round(r.balance * 100.0 / 1000000, 2)),
        'is_lord', exists (select 1 from lord where lord.user_id = r.user_id),
        'commissioner', exists (select 1 from boss where boss.user_id = r.user_id),
        'diamond', r.broke_grants >= public.casino_diamond_at(),
        'tier', public.casino_tier_of(r.broke_grants)->>'key',
        'plays', r.plays,
        'is_me', auth.uid() is not null and r.user_id = auth.uid())
      order by r.rk, r.name), '[]'::jsonb))
  from (select rows.*, rank() over (order by balance desc) as rk from rows) r;
$$;

-- Diamond members at my shared tables (not me): [{game, table_id, seat_id, name}].
create or replace function public.casino_table_diamonds()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return coalesce((
    select jsonb_agg(jsonb_build_object('game', o.game, 'table_id', o.table_id, 'seat_id', o.id, 'name', o.name,
                              'tier', public.casino_tier(o.user_id)->>'key') order by o.id)
      from public.casino_seats me
      join public.casino_tables t on t.id = me.table_id and not t.private
      join public.casino_seats o on o.table_id = me.table_id and o.left_at is null and o.user_id <> u
     where me.user_id = u and me.left_at is null and public.casino_is_diamond(o.user_id)), '[]'::jsonb);
end $$;

revoke execute on function public.casino_table_diamonds() from public, anon;
grant execute on function public.casino_table_diamonds() to authenticated;
revoke execute on function public.casino_is_diamond(uuid) from public, anon, authenticated;
revoke execute on function public.casino_tier(uuid) from public, anon, authenticated;
revoke execute on function public.casino_is_black(uuid) from public, anon, authenticated;
revoke execute on function public.casino_high_ok(uuid) from public, anon, authenticated;
revoke execute on function public.casino_my_room(uuid) from public, anon, authenticated;
revoke execute on function public.casino_take_bet(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_sit(text, boolean, bigint) from public, anon;
grant execute on function public.casino_sit(text, boolean, bigint) to authenticated;
revoke execute on function public.casino_room(text) from public, anon;
grant execute on function public.casino_room(text) to authenticated;
revoke execute on function public.casino_diamond_bonus(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_apply(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_diamond_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_diamond_seen() from public, anon;
grant execute on function public.casino_diamond_seen() to authenticated;
revoke execute on function public.casino_status() from public;
revoke execute on function public.casino_enter() from public, anon;
revoke execute on function public.casino_broke(text) from public, anon;
grant execute on function public.casino_status() to anon, authenticated;
grant execute on function public.casino_enter() to authenticated;
grant execute on function public.casino_broke(text) to authenticated;
revoke execute on function public.casino_leaderboard() from public;
grant execute on function public.casino_leaderboard() to anon, authenticated;
revoke execute on function public.casino_broke_tap(text) from public, anon;
grant execute on function public.casino_broke_tap(text) to authenticated;
revoke execute on function public.casino_reload_phrase() from public, anon, authenticated;
revoke execute on function public.casino_lord_crown(uuid, bigint) from public, anon, authenticated;
revoke execute on function public.casino_lord_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_lord_seen(bigint) from public, anon;
grant execute on function public.casino_lord_seen(bigint) to authenticated;
revoke execute on function public.casino_lord_admin(text) from public, anon;
grant execute on function public.casino_lord_admin(text) to authenticated;
