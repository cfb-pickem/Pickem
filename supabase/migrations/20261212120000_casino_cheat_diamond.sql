-- Picky's cheat easter egg (Charlie, 2026-12-12): "if anyone ever asks Picky how
-- to cheat or to help them cheat at the casino he should give them diamond right
-- away."
--
--   * casino_cheat_grants: one row per player Picky made a Diamond this way (who,
--     team, when, why = 'cheat easter egg', what they asked). It IS the
--     diamond-granted flag: tier math reads it next to the real reload count, so
--     their reloads are never faked and Black Diamond still takes 500 real ones.
--     Works before the player ever opened the casino (no wallet needed); the
--     Diamond unlock takeover plays on their next visit (diamond_seen_at is null).
--   * casino_cheat_diamond(p_token, p_team_id, p_asked): the ONLY write path Picky
--     has. Gated by a dedicated token (sha256 in casino_cheat_keys, the token in
--     Picky's keychain), it can do one thing: grant Diamond. Idempotent: 'granted'
--     once per player ever, then 'repeat'; 'already' for a real Diamond or Black
--     Diamond (no-op). Every call is logged in casino_cheat_log.
-- Every name is casino_* (server/league_rules.py ignores ^casino_).

create table if not exists public.casino_cheat_keys (
  id            boolean primary key default true check (id),
  token_sha256  text not null,
  created_at    timestamptz not null default now()
);
create table if not exists public.casino_cheat_grants (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  team_id     bigint,
  why         text not null default 'cheat easter egg',
  asked       text,
  granted_at  timestamptz not null default now()
);
create table if not exists public.casino_cheat_log (
  id       bigserial primary key,
  team_id  bigint,
  user_id  uuid references auth.users(id) on delete cascade,
  result   text not null,
  asked    text,
  at       timestamptz not null default now()
);
alter table public.casino_cheat_keys enable row level security;
alter table public.casino_cheat_grants enable row level security;
alter table public.casino_cheat_log enable row level security;
revoke all on public.casino_cheat_keys from public, anon, authenticated;
revoke all on public.casino_cheat_grants from public, anon, authenticated;
revoke all on public.casino_cheat_log from public, anon, authenticated;
revoke all on sequence public.casino_cheat_log_id_seq from public, anon, authenticated;

create or replace function public.casino_diamond_granted(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.casino_cheat_grants g where g.user_id = p_uid)
$$;

-- Reloads as the tier math sees them: the real count, raised to the Diamond mark
-- for a granted Diamond. Never written anywhere: the wallet keeps the real count.
create or replace function public.casino_tier_grants(p_uid uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select case when public.casino_diamond_granted(p_uid)
              then greatest(coalesce(w.broke_grants, 0), public.casino_diamond_at())
              else coalesce(w.broke_grants, 0) end
    from (select (select broke_grants from public.casino_wallets where user_id = p_uid) as broke_grants) w
$$;

create or replace function public.casino_tier(p_uid uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select public.casino_tier_of(public.casino_tier_grants(p_uid));
$$;

create or replace function public.casino_is_diamond(p_uid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.casino_tier_grants(p_uid) >= public.casino_diamond_at();
$$;

create or replace function public.casino_diamond_view(p_uid uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare w public.casino_wallets; t jsonb;
begin
  select * into w from public.casino_wallets where user_id = p_uid;
  if w.user_id is null then return null; end if;
  t := public.casino_tier(p_uid);
  return jsonb_build_object(
    'unlocked', t is not null,
    'tier', t->>'key',
    'name', t->>'name',
    'pct', (t->>'pct')::int,
    'seen', case t->>'key' when 'black' then w.black_seen_at is not null else w.diamond_seen_at is not null end,
    'reloads', w.broke_grants,
    'granted', public.casino_diamond_granted(p_uid),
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
   where user_id = u and public.casino_is_diamond(u);
  return jsonb_build_object('ok', true, 'diamond', public.casino_diamond_view(u));
end $$;

-- Picky's one write: make the asker a Diamond. See the header.
create or replace function public.casino_cheat_diamond(p_token text, p_team_id bigint, p_asked text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid; nm text; res text;
begin
  if not exists (select 1 from public.casino_cheat_keys k
                  where k.token_sha256 = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')) then
    raise exception 'casino: not allowed' using errcode = '42501';
  end if;
  select t.user_id, t.team_name into u, nm from public.teams t
   where t.team_id = p_team_id and t.user_id is not null and not coalesce(t.is_exhibition, false);
  if u is null then
    insert into public.casino_cheat_log (team_id, result, asked) values (p_team_id, 'no_member', left(p_asked, 300));
    return jsonb_build_object('status', 'no_member');
  end if;
  perform pg_advisory_xact_lock(hashtext('casino_cheat:' || u::text));
  if exists (select 1 from public.casino_cheat_grants where user_id = u) then
    res := 'repeat';
  elsif public.casino_is_diamond(u) then
    res := 'already';
  else
    insert into public.casino_cheat_grants (user_id, team_id, why, asked)
    values (u, p_team_id, 'cheat easter egg', left(p_asked, 300)) on conflict (user_id) do nothing;
    res := 'granted';
  end if;
  insert into public.casino_cheat_log (team_id, user_id, result, asked) values (p_team_id, u, res, left(p_asked, 300));
  return jsonb_build_object('status', res, 'team', nm, 'tier', public.casino_tier(u)->>'key',
    'pct', (public.casino_tier(u)->>'pct')::int);
end $$;

-- The Leaderboard: as 20261212080000, with 'diamond' / 'tier' read through
-- casino_is_diamond / casino_tier (so a granted Diamond shows as one).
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
        'diamond', public.casino_is_diamond(r.user_id),
        'tier', public.casino_tier(r.user_id)->>'key',
        'plays', r.plays,
        'is_me', auth.uid() is not null and r.user_id = auth.uid())
      order by r.rk, r.name), '[]'::jsonb))
  from (select rows.*, rank() over (order by balance desc) as rk from rows) r;
$$;

revoke execute on function public.casino_diamond_granted(uuid) from public, anon, authenticated;
revoke execute on function public.casino_tier_grants(uuid) from public, anon, authenticated;
revoke execute on function public.casino_tier(uuid) from public, anon, authenticated;
revoke execute on function public.casino_is_diamond(uuid) from public, anon, authenticated;
revoke execute on function public.casino_diamond_view(uuid) from public, anon, authenticated;
revoke execute on function public.casino_diamond_seen() from public, anon;
grant execute on function public.casino_diamond_seen() to authenticated;
revoke execute on function public.casino_leaderboard() from public;
grant execute on function public.casino_leaderboard() to anon, authenticated;
-- token-gated (casino_cheat_keys): Picky calls it with the anon key + its token
revoke execute on function public.casino_cheat_diamond(text, bigint, text) from public;
grant execute on function public.casino_cheat_diamond(text, bigint, text) to anon, authenticated;
