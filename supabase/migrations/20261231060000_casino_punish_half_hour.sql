-- Picky Punishment, the second way in (Charlie, 2026-12-27: "Wife trigger should also go if they've been playing for 30 mins
-- straight"). docs/casino.md, "Picky Punishment". The sixth refill of a night works as before (20261229000000).
-- 30 minutes from the first bet to the latest one, with no pause over 5 minutes. Timed from the bets the server took, so a reload,
-- another game or a second tab changes nothing. No limit a night: every punishment starts the clock over.
-- Still a picture and a clock: no bet is refused or held up. Same switch: tools/casino/friends.sh off punish.

-- one row a player: since when they've been playing without a break. Starts empty, so nobody is charged for time before this.
create table if not exists public.casino_play_streaks (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz,          -- both null: the clock starts at the next bet
  last_at    timestamptz,
  shown      int not null default 0,
  shown_at   timestamptz);
alter table public.casino_play_streaks enable row level security;
revoke all on public.casino_play_streaks from public, anon, authenticated;
grant all on public.casino_play_streaks to service_role;

create or replace function public.casino_punish_straight() returns interval language sql immutable as $$ select interval '30 minutes' $$;
create or replace function public.casino_play_break() returns interval language sql immutable as $$ select interval '5 minutes' $$;

create or replace function public.casino_play_mark(p_uid uuid, p_at timestamptz) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_uid is null then return; end if;
  insert into casino_play_streaks as s (user_id, started_at, last_at) values (p_uid, p_at, p_at)
    on conflict (user_id) do update set last_at = greatest(s.last_at, p_at),
      started_at = case when s.last_at >= p_at - casino_play_break() then s.started_at else p_at end;
exception when others then raise warning 'casino_play_mark: %', sqlerrm;   -- a joke can never break a bet
end $$;

-- A bet is money in (ledger) or a finished round (results: also a free spin, and any game that comes later).
create or replace function public.casino_play_bet_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform casino_play_mark(new.user_id, new.created_at); return null; end $$;
-- Hold'em buys in once and then plays for an hour: chips into the pot count.
create or replace function public.casino_play_holdem_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform casino_play_mark((select user_id from casino_seats where id = new.seat_id), now()); return null; end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_play_bet' and tgrelid = 'public.casino_ledger'::regclass) then
    create trigger casino_play_bet after insert on public.casino_ledger for each row
      when (new.delta < 0 and new.game in ('blackjack', 'slots', 'poker', 'holdem', 'race', 'roulette', 'craps', 'sportsbook', 'plinko', 'rocket', 'hunt', 'caper'))
      execute function public.casino_play_bet_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_play_round' and tgrelid = 'public.casino_results'::regclass) then
    create trigger casino_play_round after insert on public.casino_results for each row execute function public.casino_play_bet_trg();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'casino_play_holdem' and tgrelid = 'public.casino_holdem_nl_players'::regclass) then
    create trigger casino_play_holdem after update of total on public.casino_holdem_nl_players for each row
      when (new.total > old.total and new.seat_id is not null) execute function public.casino_play_holdem_trg();
  end if;
end $$;

-- In the middle of something: chips on a table, a round open and touched since the last break (craps bets left there for days aren't
-- play), or a hold'em seat at all, because the next hand deals itself and takes a blind.
create or replace function public.casino_mid_round(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from casino_seats where user_id = p_uid and left_at is null and (riding > 0 or game = 'holdem'))
      or exists (select 1 from casino_rounds where user_id = p_uid and status = 'open' and updated_at >= now() - casino_play_break())
$$;

-- Why it's due now: 'broke' (six refills tonight, once a night), 'long' (half an hour straight, still at it, nothing open), or null.
create or replace function public.casino_punish_why(p_uid uuid) returns text language sql stable security definer set search_path = public as $$
  select case
    when not casino_extra_on('punish') then null
    when exists (select 1 from casino_broke_nights n
      where n.user_id = p_uid and n.night = casino_night() and n.refills >= casino_punish_at() and n.shown_at is null) then 'broke'
    when exists (select 1 from casino_play_streaks s
      where s.user_id = p_uid and s.last_at - s.started_at >= casino_punish_straight() and s.last_at >= now() - casino_play_break())
      then case when not casino_mid_round(p_uid) then 'long' end
  end
$$;
create or replace function public.casino_punish_due(p_uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select casino_punish_why(p_uid) is not null
$$;

-- The page asks right before it draws it, and hears why. One tab or phone gets it. Either way the half hour starts over.
create or replace function public.casino_punish_take() returns text language plpgsql volatile security definer set search_path = public as $$
declare u uuid := auth.uid(); why text := casino_punish_why(u);
begin
  if why = 'broke' then
    update casino_broke_nights set shown_at = now() where user_id = u and night = casino_night() and shown_at is null;
    if not found then return null; end if;
    update casino_play_streaks set started_at = null, last_at = null where user_id = u;
  elsif why = 'long' then
    update casino_play_streaks set started_at = null, last_at = null, shown = shown + 1, shown_at = now()
      where user_id = u and last_at - started_at >= casino_punish_straight();
    if not found then return null; end if;
  end if;
  return why;
end $$;
-- a page from before today asks this one
create or replace function public.casino_punish_show() returns boolean language sql volatile security definer set search_path = public as $$
  select casino_punish_take() is not null
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('casino_punish_straight', 'casino_play_break', 'casino_play_mark', 'casino_play_bet_trg', 'casino_play_holdem_trg', 'casino_mid_round',
        'casino_punish_why', 'casino_punish_due', 'casino_punish_take', 'casino_punish_show') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('casino_punish_take', 'casino_punish_show') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
