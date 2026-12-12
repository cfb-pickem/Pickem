-- Picky's Losers Casino, real-casino depth (1 of 6): secure randomness, the
-- casino-wide progressive jackpot, and per-game result history.
--
-- RANDOMNESS. casino_rand_int(n) is uniform on 0..n-1 by rejection sampling on
-- 32 bits of gen_random_uuid() (pg_strong_random under the hood), so no modulo
-- bias. casino_shuffle(n) is a Fisher-Yates permutation of 0..n-1 on top of it.
-- Every new game draws only through these two (and casino_secure_roll).
--
-- THE PROGRESSIVE. One shared pool with four tiers (Mini, Minor, Major, Grand),
-- fed by a slice of EVERY slot and video poker bet (casino_jp_contribute). The
-- slice is part of the bet, not extra: a machine's documented RTP is what its
-- paytable returns; the slice comes back to players through the jackpots.
--   Mini   seed   1,000  must hit by   2,500   0.30% of each bet
--   Minor  seed  10,000  must hit by  25,000   0.25%
--   Major  seed 100,000  4 crowns on a slot line (or 3 off-center on Neon 7s)  0.20%
--   Grand  seed 500,000  5 crowns on a slot line, 3 on Neon's center line, or a
--                        Royal Flush on max coins in video poker               0.25%
-- Mini / Minor are "mystery" must-hit-by jackpots: at every reset the server
-- draws a hidden hit point between the seed and the must-hit-by amount; the bet
-- whose slice pushes the meter to that point wins it. Major / Grand need the
-- symbols AND a bet of at least casino_jp_cfg().min_bet (slots: 100) / max coins
-- at min_vp_coin or more (video poker: 5 x 1,000), shown on every machine.
-- Amounts are numeric (exact slices); a winner gets floor(meter), the fraction
-- stays on the meter after the reset. Ledger: the win is casino_apply(uid,
-- 'jackpot', amount) (no odds modifier: casino_diamond_bonus ignores 'jackpot').
-- Bookkeeping that never drifts: amount = seeded + contributed - paid, per tier.
--
-- RACE SAFETY. Every contribution and every award locks the four tier rows in
-- one order (select ... order by ord for update). Two winners at once: the
-- second waits on the row lock, then sees the meter already reset and wins the
-- reset amount. Nobody can collect the same pot twice.
--
-- HISTORY. casino_results: one row per settled play of the new games (slot spin,
-- video poker hand, roulette spin, craps roll, blackjack hand). casino_history(game)
-- returns the caller's last 20. RLS on, no policies: read through the RPC only.
--
-- Additive only (create if not exists / create or replace / grants). No DELETE,
-- DROP or TRUNCATE.

-- ---------------------------------------------------------------- randomness
create or replace function public.casino_rand_int(p_n int)
returns int language plpgsql volatile set search_path = public as $$
declare lim bigint; x bigint;
begin
  if p_n is null or p_n < 1 then raise exception 'casino: bad range' using errcode = 'P0001'; end if;
  if p_n = 1 then return 0; end if;
  lim := 4294967296 - (4294967296 % p_n);
  loop
    x := ('x' || substr(gen_random_uuid()::text, 1, 8))::bit(32)::bigint;
    if x < 0 then x := x + 4294967296; end if;
    exit when x < lim;
  end loop;
  return (x % p_n)::int;
end $$;

create or replace function public.casino_shuffle(p_n int)
returns int[] language plpgsql volatile set search_path = public as $$
declare a int[]; i int; j int; t int;
begin
  a := array(select g from generate_series(0, p_n - 1) g);
  for i in reverse p_n .. 2 loop
    j := public.casino_rand_int(i) + 1;
    t := a[i]; a[i] := a[j]; a[j] := t;
  end loop;
  return a;
end $$;

-- ---------------------------------------------------------------- the progressive
create table if not exists public.casino_jackpots (
  tier        text primary key check (tier in ('mini', 'minor', 'major', 'grand')),
  ord         int not null,
  name        text not null,
  amount      numeric(24, 6) not null,
  seed        bigint not null,
  rate        numeric(10, 6) not null,
  must_hit_by bigint,
  hit_at      numeric(24, 6),
  seeded      numeric(24, 6) not null default 0,
  contributed numeric(24, 6) not null default 0,
  paid        numeric(24, 6) not null default 0,
  hits        int not null default 0,
  last_hit_at timestamptz,
  last_name   text,
  last_amount bigint,
  updated_at  timestamptz not null default now(),
  check (amount >= 0)
);
alter table public.casino_jackpots enable row level security;
revoke all on public.casino_jackpots from public, anon, authenticated;

insert into public.casino_jackpots (tier, ord, name, amount, seed, rate, must_hit_by, hit_at, seeded)
values ('mini', 1, 'Mini', 1000, 1000, 0.0030, 2500, 1001 + public.casino_rand_int(1500), 1000),
       ('minor', 2, 'Minor', 10000, 10000, 0.0025, 25000, 10001 + public.casino_rand_int(15000), 10000),
       ('major', 3, 'Major', 100000, 100000, 0.0020, null, null, 100000),
       ('grand', 4, 'Grand', 500000, 500000, 0.0025, null, null, 500000)
on conflict (tier) do nothing;

create table if not exists public.casino_jackpot_wins (
  id        bigserial primary key,
  tier      text not null,
  user_id   uuid not null,
  name      text,
  amount    bigint not null,
  game      text not null,
  how       text not null,          -- 'mystery' | 'crowns' | 'royal'
  bet       bigint,
  machine   text,
  posted_at timestamptz,            -- Picky's group post (server/casino.py) marks it
  created_at timestamptz not null default now()
);
create index if not exists casino_jackpot_wins_created on public.casino_jackpot_wins (created_at desc);
alter table public.casino_jackpot_wins enable row level security;
revoke all on public.casino_jackpot_wins from public, anon, authenticated;
revoke all on sequence public.casino_jackpot_wins_id_seq from public, anon, authenticated;

-- Eligibility for the symbol jackpots (Major / Grand). STABLE, not IMMUTABLE
-- (an immutable jsonb gets constant-folded into callers).
create or replace function public.casino_jp_cfg()
returns jsonb language sql stable as $$
  select '{"min_bet": 100, "min_vp_coin": 1000, "vp_coins": 5}'::jsonb
$$;

-- Internal: pay one tier to p_uid under the row lock the caller already holds.
create or replace function public.casino_jp_pay(p_uid uuid, p_tier text, p_game text, p_how text, p_bet bigint, p_machine text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.casino_jackpots; amt bigint; nm text := public.casino_name(p_uid);
begin
  select * into j from public.casino_jackpots where tier = p_tier for update;
  amt := floor(j.amount)::bigint;
  update public.casino_jackpots
     set amount = j.amount - amt + j.seed,
         seeded = j.seeded + j.seed,
         paid = j.paid + amt,
         hits = j.hits + 1,
         hit_at = case when j.must_hit_by is not null
                       then j.seed + 1 + public.casino_rand_int((j.must_hit_by - j.seed)::int) end,
         last_hit_at = now(), last_name = nm, last_amount = amt, updated_at = now()
   where tier = p_tier;
  insert into public.casino_jackpot_wins (tier, user_id, name, amount, game, how, bet, machine)
  values (p_tier, p_uid, nm, amt, p_game, p_how, p_bet, p_machine);
  if amt > 0 then
    perform public.casino_apply(p_uid, 'jackpot', amt,
      jsonb_build_object('tier', p_tier, 'how', p_how, 'from', p_game, 'machine', p_machine, 'what', j.name || ' Progressive'));
  end if;
  return jsonb_build_object('tier', p_tier, 'name', j.name, 'amount', amt, 'how', p_how);
end $$;

-- Internal: a bet's slice into every meter, then any mystery tier it pushed over
-- its hidden hit point, then (optional) the symbol tier p_award. Returns the
-- wins, biggest last: [{tier, name, amount, how}].
create or replace function public.casino_jp_contribute(p_uid uuid, p_game text, p_bet bigint,
                                                       p_award text default null, p_how text default null,
                                                       p_machine text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.casino_jackpots; wins jsonb := '[]'::jsonb;
begin
  if p_bet is null or p_bet < 1 then return wins; end if;
  -- one lock order for everyone: mini, minor, major, grand
  perform 1 from public.casino_jackpots order by ord for update;
  -- (a WHERE on purpose: Supabase's safeupdate refuses an UPDATE without one)
  update public.casino_jackpots
     set amount = amount + p_bet * rate, contributed = contributed + p_bet * rate, updated_at = now()
   where tier is not null;
  for j in select * from public.casino_jackpots where must_hit_by is not null and amount >= hit_at order by ord loop
    wins := wins || public.casino_jp_pay(p_uid, j.tier, p_game, 'mystery', p_bet, p_machine);
  end loop;
  if p_award is not null then
    wins := wins || public.casino_jp_pay(p_uid, p_award, p_game, coalesce(p_how, 'crowns'), p_bet, p_machine);
  end if;
  return wins;
end $$;

-- Internal: a symbol award with no slice (video poker's royal lands after the
-- deal's slice already went in).
create or replace function public.casino_jp_award(p_uid uuid, p_tier text, p_game text, p_how text, p_bet bigint, p_machine text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.casino_jackpots order by ord for update;
  return jsonb_build_array(public.casino_jp_pay(p_uid, p_tier, p_game, p_how, p_bet, p_machine));
end $$;

-- Public (anyone signed in, like the Leaderboard): the meters and recent winners.
-- Never the hidden hit points.
create or replace function public.casino_jackpots_view()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tiers', coalesce((select jsonb_agg(jsonb_build_object(
               'tier', j.tier, 'name', j.name, 'amount', floor(j.amount)::bigint, 'exact', round(j.amount, 2),
               'seed', j.seed, 'must_hit_by', j.must_hit_by, 'rate', j.rate, 'hits', j.hits,
               'last', case when j.last_hit_at is null then null
                            else jsonb_build_object('name', j.last_name, 'amount', j.last_amount, 'at', j.last_hit_at) end)
               order by j.ord) from public.casino_jackpots j), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('tier', w.tier, 'name', w.name, 'amount', w.amount,
               'game', w.game, 'how', w.how, 'machine', w.machine, 'at', w.created_at) order by w.id desc)
               from (select * from public.casino_jackpot_wins order by id desc limit 8) w), '[]'::jsonb),
    'cfg', public.casino_jp_cfg(),
    'at', now())
$$;

-- Internal (service role, for Picky's group post): wins not posted yet.
create or replace function public.casino_jackpot_unposted()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'tier', w.tier, 'name', w.name, 'amount', w.amount,
           'game', w.game, 'how', w.how, 'machine', w.machine, 'at', w.created_at,
           'team_id', (select t.team_id from public.teams t where t.user_id = w.user_id
                        and not coalesce(t.is_exhibition, false) order by t.team_id limit 1)) order by w.id), '[]'::jsonb)
    from public.casino_jackpot_wins w
   where w.posted_at is null and w.tier in ('minor', 'major', 'grand') and w.created_at > now() - interval '2 days'
$$;
create or replace function public.casino_jackpot_mark_posted(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.casino_jackpot_wins set posted_at = coalesce(posted_at, now()) where id = p_id
$$;

-- ---------------------------------------------------------------- history
create table if not exists public.casino_results (
  id         bigserial primary key,
  user_id    uuid not null,
  game       text not null,
  kind       text,
  bet        bigint not null,
  payout     bigint not null,
  summary    jsonb,
  created_at timestamptz not null default now()
);
create index if not exists casino_results_user_game on public.casino_results (user_id, game, id desc);
alter table public.casino_results enable row level security;
revoke all on public.casino_results from public, anon, authenticated;
revoke all on sequence public.casino_results_id_seq from public, anon, authenticated;

create or replace function public.casino_result_log(p_uid uuid, p_game text, p_kind text, p_bet bigint, p_payout bigint, p_summary jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.casino_results (user_id, game, kind, bet, payout, summary)
  values (p_uid, p_game, p_kind, coalesce(p_bet, 0), coalesce(p_payout, 0), p_summary)
$$;

-- Public: the caller's last 20 results in one game (newest first).
create or replace function public.casino_history(p_game text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u uuid;
begin
  u := public.casino_require_loser();
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'bet', r.bet, 'payout', r.payout,
           'net', r.payout - r.bet, 'summary', r.summary, 'at', r.created_at) order by r.id desc)
      from (select * from public.casino_results where user_id = u and game = p_game order by id desc limit 20) r), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- odds modifier: new games
-- Roulette pays against the whole spin's bet (note.bet); craps against every
-- stake that left the felt on that roll (note.stake), so hedges (pass + don't)
-- can't farm the boost. Everything else is as 20261210170100.
create or replace function public.casino_feed_net(p_row public.casino_ledger)
returns bigint
language sql stable security definer set search_path = public
as $$
  select p_row.delta - coalesce(case p_row.game
    when 'slots' then (p_row.note->>'bet')::bigint
    when 'roulette' then (p_row.note->>'bet')::bigint
    when 'craps' then (p_row.note->>'stake')::bigint
    when 'poker' then (select r.bet from public.casino_rounds r
                        where p_row.note ? 'round_id' and r.id = (p_row.note->>'round_id')::bigint)
                      -- video poker double up: only the hand's own win counts (bonus_cap)
                      + greatest(0, p_row.delta - coalesce((p_row.note->>'bonus_cap')::bigint, p_row.delta))
    when 'blackjack' then (select -sum(x.delta) from public.casino_ledger x
                            where x.user_id = p_row.user_id and x.game = 'blackjack' and x.id < p_row.id
                              and x.note->>'table' = p_row.note->>'table' and x.note->>'hand' = p_row.note->>'hand')
    when 'race' then (select -sum(x.delta) from public.casino_ledger x
                       where x.user_id = p_row.user_id and x.game = 'race' and x.id < p_row.id
                         and x.note->>'table_id' = p_row.note->>'table_id' and x.note->>'race_no' = p_row.note->>'race_no')
  end, 0)
$$;

-- As 20261212130000 (tier + room odds on a winning payout), with roulette and craps added.
create or replace function public.casino_diamond_bonus(p_uid uuid, p_game text, p_delta bigint, p_note jsonb)
returns bigint
language plpgsql stable security definer set search_path = public
as $$
declare net bigint; pct int;
begin
  if p_delta is null or p_delta <= 0 or p_game is null
     or p_game not in ('slots', 'poker', 'blackjack', 'race', 'roulette', 'craps') then
    return 0;
  end if;
  if coalesce(p_note->>'refund' = 'true', false) then return 0; end if;
  pct := coalesce((public.casino_tier(p_uid)->>'pct')::int, 0) + public.casino_room_pct(public.casino_my_room(p_uid));
  if pct = 0 then return 0; end if;
  net := public.casino_feed_net(row(9223372036854775807, p_uid, p_game, p_delta, 0, p_note, now())::public.casino_ledger);
  if net is null or net <= 0 then return 0; end if;
  if pct > 0 then return ceil(net * pct / 100.0)::bigint; end if;
  return -least(net, floor(net * (-pct) / 100.0)::bigint);
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on function public.casino_rand_int(int) from public, anon, authenticated;
revoke execute on function public.casino_shuffle(int) from public, anon, authenticated;
revoke execute on function public.casino_jp_cfg() from public, anon, authenticated;
revoke execute on function public.casino_jp_pay(uuid, text, text, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.casino_jp_contribute(uuid, text, bigint, text, text, text) from public, anon, authenticated;
revoke execute on function public.casino_jp_award(uuid, text, text, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.casino_jackpot_unposted() from public, anon, authenticated;
revoke execute on function public.casino_jackpot_mark_posted(bigint) from public, anon, authenticated;
revoke execute on function public.casino_result_log(uuid, text, text, bigint, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_feed_net(public.casino_ledger) from public, anon, authenticated;
revoke execute on function public.casino_diamond_bonus(uuid, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.casino_jackpots_view() from public, anon;
grant execute on function public.casino_jackpots_view() to authenticated;
revoke execute on function public.casino_history(text) from public, anon;
grant execute on function public.casino_history(text) to authenticated;
grant execute on function public.casino_jackpot_unposted() to service_role;
grant execute on function public.casino_jackpot_mark_posted(bigint) to service_role;
