-- Picky's casino: the daily login bonus (with a streak) and ONE house-wide giveaway budget.
-- Charlie 2026-12-12: "Make sure none of them get out of control and give away too much
-- money. Picky is already losing money, I don't want it too juiced."
--
-- GIVEAWAY BUDGET. Every free-money source pays through casino_apply under one of three
-- ledger games: 'daily' (login bonus), 'bowl' (live bowl room bonuses) and 'promo' (the
-- promo engine: free chips, bounce-back, reload match, win boost, insurance, free spins).
-- casino_giveaway_left(uid) = what is still free to give: the least of
--   day_cap        - every giveaway row today (America/Chicago day), all players
--   week_cap       - every giveaway row in the last 7 Chicago days, all players
--   player_day_cap - this player's giveaway rows today
-- A BEFORE INSERT trigger on casino_ledger refuses any giveaway row bigger than that
-- ("Picky's tapped out"), which rolls the whole payout back: a promo claim is refused and
-- the offer stays claimable, an armed promo simply doesn't fire this time (its trigger
-- already swallows errors), a free spin is refused. The login bonus and bowl bonuses ask
-- first and pause politely instead. Not budgeted on purpose: the welcome gift, the broke
-- reload / Players Club reload (the floor that keeps everyone playing), Charlie's hand-made
-- apology top-ups, and the promo canary's throwaway test offers (always rolled back).
-- Caps live in casino_giveaway_cfg (a row per value; change one with an UPDATE).
--
-- DAILY LOGIN BONUS. First visit each Chicago day offers one claim. Day n of an unbroken
-- streak pays daily_<n> (day 7 and later pay daily_7); a missed day starts over at day 1.
-- casino_daily_claim() is once per (user, day) by primary key, so a double tap pays once
-- and both taps get the same answer. When the budget can't cover it the day still counts
-- (streak kept) and pays 0 with a "tapped out" line.
--
-- Additive only: create table if not exists, create or replace, insert ... on conflict.

create table if not exists public.casino_giveaway_cfg (
  key        text primary key,
  value      bigint not null check (value >= 0),
  note       text,
  updated_at timestamptz not null default now()
);
alter table public.casino_giveaway_cfg enable row level security;
revoke all on public.casino_giveaway_cfg from anon, authenticated;

insert into public.casino_giveaway_cfg (key, value, note) values
  ('day_cap',        50000, 'free chips the whole house gives per Chicago day (login + bowl + promos)'),
  ('week_cap',      250000, 'free chips the whole house gives over the last 7 Chicago days'),
  ('player_day_cap', 25000, 'free chips one player can get per Chicago day'),
  ('daily_1',          500, 'login bonus, streak day 1'),
  ('daily_2',         1000, 'login bonus, streak day 2'),
  ('daily_3',         1500, 'login bonus, streak day 3'),
  ('daily_4',         2500, 'login bonus, streak day 4'),
  ('daily_5',         3500, 'login bonus, streak day 5'),
  ('daily_6',         5000, 'login bonus, streak day 6'),
  ('daily_7',         7500, 'login bonus, streak day 7 and every day after')
on conflict (key) do nothing;

-- STABLE, not IMMUTABLE: an immutable one gets constant-folded into callers.
create or replace function public.casino_giveaway_cfg(p_key text)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.casino_giveaway_cfg where key = p_key), 0)
$$;

create or replace function public.casino_chicago_day()
returns date language sql stable as $$
  select (now() at time zone 'America/Chicago')::date
$$;

create index if not exists casino_ledger_giveaway_idx on public.casino_ledger (created_at)
  where game in ('promo', 'daily', 'bowl') and delta > 0;

-- Rows that don't count against the budget (see the header).
create or replace function public.casino_giveaway_exempt(p_game text, p_note jsonb)
returns boolean language sql stable security definer set search_path = public as $$
  select p_game = 'promo' and (
           coalesce(p_note->>'kind', '') = 'apology'
        or exists (select 1 from public.casino_promo_offers o
                    where p_note ? 'offer' and o.id = (p_note->>'offer')::bigint
                      and (o.source = 'test' or coalesce(o.params->>'budget_exempt', '') = 'true')))
$$;

-- Free chips still available to give p_uid right now. Takes the budget lock, so the answer
-- holds until this transaction commits (two claims at once queue up and see each other).
create or replace function public.casino_giveaway_left(p_uid uuid)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare d0 timestamptz; w0 timestamptz; day_used bigint; week_used bigint; me_used bigint;
begin
  perform pg_advisory_xact_lock(hashtext('casino_giveaway_budget'));
  d0 := (public.casino_chicago_day()::timestamp) at time zone 'America/Chicago';
  w0 := ((public.casino_chicago_day() - 6)::timestamp) at time zone 'America/Chicago';
  select coalesce(sum(delta) filter (where l.created_at >= d0), 0),
         coalesce(sum(delta), 0),
         coalesce(sum(delta) filter (where l.created_at >= d0 and l.user_id = p_uid), 0)
    into day_used, week_used, me_used
    from public.casino_ledger l
   where l.game in ('promo', 'daily', 'bowl') and l.delta > 0 and l.created_at >= w0
     and not public.casino_giveaway_exempt(l.game, l.note);
  return greatest(0, least(public.casino_giveaway_cfg('day_cap') - day_used,
                           public.casino_giveaway_cfg('week_cap') - week_used,
                           public.casino_giveaway_cfg('player_day_cap') - me_used));
end $$;

create or replace function public.casino_giveaway_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.casino_giveaway_exempt(new.game, new.note) then return new; end if;
  if new.delta > public.casino_giveaway_left(new.user_id) then
    raise exception 'casino: Picky''s tapped out on free chips today. They''re back tomorrow.' using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'casino_giveaway_guard') then
    create trigger casino_giveaway_guard before insert on public.casino_ledger
      for each row when (new.game in ('promo', 'daily', 'bowl') and new.delta > 0)
      execute function public.casino_giveaway_guard();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Daily login bonus
-- ---------------------------------------------------------------------------

create table if not exists public.casino_daily_claims (
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        date not null,                      -- America/Chicago
  streak     integer not null check (streak >= 1),
  amount     bigint not null default 0 check (amount >= 0),
  paused     boolean not null default false,     -- budget was out: streak kept, paid 0
  claimed_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.casino_daily_claims enable row level security;
revoke all on public.casino_daily_claims from anon, authenticated;

create or replace function public.casino_daily_amount(p_streak integer)
returns bigint language sql stable security definer set search_path = public as $$
  select case when p_streak is null or p_streak < 1 then 0
              else public.casino_giveaway_cfg('daily_' || least(p_streak, 7)) end
$$;

create or replace function public.casino_daily_view(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := public.casino_chicago_day(); t public.casino_daily_claims; y public.casino_daily_claims;
        streak integer; nxt integer;
begin
  select * into t from public.casino_daily_claims where user_id = p_uid and day = d;
  select * into y from public.casino_daily_claims where user_id = p_uid and day = d - 1;
  streak := case when t.day is not null then t.streak when y.day is not null then y.streak else 0 end;
  nxt := case when t.day is null then coalesce(y.streak, 0) + 1 else t.streak + 1 end;
  return jsonb_build_object(
    'day', d,
    'claimed', t.day is not null,
    'amount', t.amount,
    'paused', coalesce(t.paused, false),
    'streak', streak,
    'next_streak', nxt,
    'next_amount', public.casino_daily_amount(nxt),
    'ladder', (select jsonb_agg(public.casino_daily_amount(i) order by i) from generate_series(1, 7) i));
end $$;

-- Public: today's state for the header flame and the claim card.
create or replace function public.casino_daily()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_daily_view(public.casino_require_loser());
end $$;

-- Internal: the claim itself (tests call it with a uid).
create or replace function public.casino_daily_claim_core(p_uid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d date := public.casino_chicago_day(); prev integer; st integer; amt bigint; paused boolean := false;
        b bigint; ins integer; row public.casino_daily_claims; msg text;
begin
  select streak into prev from public.casino_daily_claims where user_id = p_uid and day = d - 1;
  st := coalesce(prev, 0) + 1;
  amt := public.casino_daily_amount(st);
  if amt > public.casino_giveaway_left(p_uid) then
    amt := 0; paused := true;
  end if;
  insert into public.casino_daily_claims (user_id, day, streak, amount, paused)
  values (p_uid, d, st, amt, paused)
  on conflict (user_id, day) do nothing;
  get diagnostics ins = row_count;
  select * into row from public.casino_daily_claims where user_id = p_uid and day = d;
  if ins = 0 then
    -- second tap (or a second tab): same answer, nothing paid
    select balance into b from public.casino_wallets where user_id = p_uid;
    return public.casino_daily_view(p_uid) || jsonb_build_object('ok', true, 'already', true, 'balance', b,
             'message', 'Already claimed today. Come back tomorrow for day ' || (row.streak + 1) || '.');
  end if;
  if amt > 0 then
    b := public.casino_apply(p_uid, 'daily', amt, jsonb_build_object('streak', st, 'day', d));
    msg := 'Day ' || st || ' streak: ' || to_char(amt, 'FM999,999') || ' Picky Bucks.';
  else
    select balance into b from public.casino_wallets where user_id = p_uid;
    msg := 'Picky''s tapped out on free chips today. Your day ' || st || ' streak still counts.';
  end if;
  return public.casino_daily_view(p_uid) || jsonb_build_object('ok', true, 'already', false, 'balance', b,
           'paid', amt, 'message', msg);
end $$;

create or replace function public.casino_daily_claim()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.casino_daily_claim_core(public.casino_require_loser());
end $$;

-- Supabase hands EXECUTE on every new function to the API roles. Internals: take it back.
revoke execute on function public.casino_chicago_day() from public, anon, authenticated;
revoke execute on function public.casino_giveaway_cfg(text) from public, anon, authenticated;
revoke execute on function public.casino_giveaway_exempt(text, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_giveaway_left(uuid) from public, anon, authenticated;
revoke execute on function public.casino_giveaway_guard() from public, anon, authenticated;
revoke execute on function public.casino_daily_amount(integer) from public, anon, authenticated;
revoke execute on function public.casino_daily_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_daily_claim_core(uuid) from public, anon, authenticated;
revoke execute on function public.casino_daily() from public, anon;
revoke execute on function public.casino_daily_claim() from public, anon;
grant execute on function public.casino_daily() to authenticated;
grant execute on function public.casino_daily_claim() to authenticated;
grant execute on function public.casino_giveaway_left(uuid) to service_role;
