-- Picky's Bowl Mania (bowlmania.html).
--
-- Charlie (commissioner), 2026-12-12: "Make another page on the site for Picky's
-- Bowl Mania. It's open to anyone, but mostly targeted at the losers (eliminated
-- players). You're NOT automatically signed up; you choose to join. You pick every
-- single bowl game. Tiebreakers at the end: first your total balance in Picky's
-- casino, then a coin flip. $30 buy-in, due to Charlie before joining, winner take
-- all."
--
-- RULES (all enforced here, the page only draws them):
--   * Opt in. bowlmania_join() is the only way in, for a signed-in member with a
--     non-exhibition team (casino_standing not signed_out / no_team).
--   * Every FBS bowl of the season is a row in bowlmania_games (tools/bowlmania/
--     sync.py fills it from the ESPN postseason feed Picky's data desk already
--     caches). Scores and finals come from all_games, the same row the live-scores
--     feed grades for the main pool.
--   * CFP games are NOT in Bowl Mania (Charlie, 2026-12-12: "non-CFP bowls only").
--     They sit in bowlmania_games as kind 'cfp' only so the page can show a
--     "Meanwhile in the Playoff" strip: never pickable, never graded, and the end of
--     the season is the last kind 'bowl' game.
--   * STRAIGHT-UP winners, no spread (the main pool is ATS: all_games.winner is the
--     cover, so Bowl Mania never reads it and compares the points instead).
--   * One pick per entrant per game (primary key). Writes only through
--     bowlmania_pick(), which refuses after the game's own kickoff (Central time,
--     like picks_open_for_game for playoff games).
--   * Others' picks are hidden until that game's kickoff (RLS on bowlmania_picks
--     and the same rule inside bowlmania_board()). Nobody is exempt, the
--     commissioner included, because he can play too.
--   * Standings: wins. Tiebreak 1 = Picky's Casino balance (casino_wallets.balance,
--     live until the last game is final, then the snapshot bowlmania_finalize()
--     takes). Tiebreak 2 = a coin flip anyone can check: sha256(seed || ':' ||
--     team_id), lowest hash wins, where the seed is the season, the last game's id
--     and its final score, so nobody can know it before that game ends. Taken once.
--   * Payment is off-site ($30 to Charlie). The commissioner's paid toggle lives in
--     bowlmania_paid, which only the commissioner can read.
--
-- Additive and re-runnable: create table if not exists, create or replace,
-- guarded policies. No DROP / DELETE / TRUNCATE. Tests: tools/bowlmania/run.sh.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.bowlmania_games (
  game_id    bigint primary key,                 -- ESPN event id = all_games."GameId"
  season     integer not null,
  bowl       text not null,                      -- "Valero Alamo Bowl", "College Football Playoff Semifinal at ..."
  kind       text not null default 'bowl' check (kind in ('bowl', 'cfp')),
  start_ct   timestamp,                          -- ESPN kickoff in Central time; all_games wins when it has one
  away       text,                               -- ESPN names; null until the matchup is set
  home       text,
  void       boolean not null default false,     -- cancelled / no contest: not graded, never blocks the end
  updated_at timestamptz not null default now()
);
create index if not exists bowlmania_games_season_idx on public.bowlmania_games (season, start_ct);

create table if not exists public.bowlmania_entries (
  season        integer not null,
  team_id       bigint not null references public.teams(team_id) on delete cascade,
  joined_at     timestamptz not null default now(),
  final_balance bigint,                          -- tiebreak 1 snapshot, set by bowlmania_finalize()
  coin          text,                            -- tiebreak 2 hash, set by bowlmania_finalize()
  primary key (season, team_id)
);

-- Commissioner-only: who has paid Charlie the $30.
create table if not exists public.bowlmania_paid (
  season     integer not null,
  team_id    bigint not null,
  paid       boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (season, team_id),
  foreign key (season, team_id) references public.bowlmania_entries(season, team_id) on delete cascade
);

create table if not exists public.bowlmania_picks (
  season     integer not null,
  team_id    bigint not null,
  game_id    bigint not null references public.bowlmania_games(game_id),
  pick       text not null,
  updated_at timestamptz not null default now(),
  primary key (team_id, game_id),                -- one pick per game
  foreign key (season, team_id) references public.bowlmania_entries(season, team_id) on delete cascade
);

-- One row per season, written once by bowlmania_finalize().
create table if not exists public.bowlmania_results (
  season       integer primary key,
  finalized_at timestamptz not null default now(),
  seed         text not null
);

alter table public.bowlmania_games   enable row level security;
alter table public.bowlmania_entries enable row level security;
alter table public.bowlmania_paid    enable row level security;
alter table public.bowlmania_picks   enable row level security;
alter table public.bowlmania_results enable row level security;

-- Supabase hands ALL on new tables to the API roles by default. Take it back:
-- reads only, and writes only through the functions below.
revoke all on public.bowlmania_games, public.bowlmania_entries, public.bowlmania_paid,
              public.bowlmania_picks, public.bowlmania_results from anon, authenticated;
grant select on public.bowlmania_games, public.bowlmania_entries, public.bowlmania_paid,
                public.bowlmania_picks, public.bowlmania_results to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_season()
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select max(season) from public.bowlmania_games),
                  (select max(cfb_season) from public.all_games));
$$;

-- Kickoff in Central time: all_games (kept current by the schedule feed) first.
create or replace function public.bowlmania_kickoff(p_game_id bigint)
returns timestamp language sql stable security definer set search_path = public as $$
  select coalesce(a."Start (CT)"::timestamp, b.start_ct)
    from public.bowlmania_games b
    left join public.all_games a on a."GameId" = b.game_id
   where b.game_id = p_game_id;
$$;

-- Locked (and revealed) once its kickoff has passed. Unknown kickoff = locked.
create or replace function public.bowlmania_locked(p_game_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.bowlmania_kickoff(p_game_id) <= (now() at time zone 'America/Chicago'), true);
$$;

-- Every game of a season with its live state. Straight-up winner from the points.
create or replace function public.bowlmania_games_state(p_season integer)
returns table (game_id bigint, bowl text, kind text, kickoff timestamp, away text, home text,
               away_pts numeric, home_pts numeric, status text, is_final boolean, winner text,
               locked boolean, pickable boolean, void boolean)
language sql stable security definer set search_path = public as $$
  with g as (
    select b.game_id, b.bowl, b.kind, b.void,
           coalesce(a."Start (CT)"::timestamp, b.start_ct) as kickoff,
           nullif(nullif(coalesce(a."Away", b.away), ''), 'TBD') as away,
           nullif(nullif(coalesce(a."Home", b.home), ''), 'TBD') as home,
           a."AwayPts"::numeric as away_pts, a."HomePts"::numeric as home_pts,
           a."Status" as status
      from public.bowlmania_games b
      left join public.all_games a on a."GameId" = b.game_id
     where b.season = p_season)
  select g.game_id, g.bowl, g.kind, g.kickoff, g.away, g.home, g.away_pts, g.home_pts, g.status,
         (g.status = 'final' and g.away_pts is not null and g.home_pts is not null
            and g.away_pts <> g.home_pts) as is_final,
         case when g.status = 'final' and g.away_pts > g.home_pts then g.away
              when g.status = 'final' and g.home_pts > g.away_pts then g.home end as winner,
         coalesce(g.kickoff <= (now() at time zone 'America/Chicago'), true) as locked,
         (g.kind = 'bowl' and not g.void and g.away is not null and g.home is not null
            and coalesce(g.kickoff > (now() at time zone 'America/Chicago'), false)) as pickable,
         g.void
    from g;
$$;

create or replace function public.bowlmania_my_team()
returns bigint language sql stable security definer set search_path = public as $$
  select t.team_id from public.teams t
   where auth.uid() is not null and t.user_id = auth.uid() and not coalesce(t.is_exhibition, false)
   order by t.team_id limit 1;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bowlmania_games' and policyname = 'bowlmania_games_read') then
    create policy bowlmania_games_read on public.bowlmania_games for select to anon, authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bowlmania_entries' and policyname = 'bowlmania_entries_read') then
    create policy bowlmania_entries_read on public.bowlmania_entries for select to anon, authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bowlmania_results' and policyname = 'bowlmania_results_read') then
    create policy bowlmania_results_read on public.bowlmania_results for select to anon, authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bowlmania_paid' and policyname = 'bowlmania_paid_commissioner') then
    create policy bowlmania_paid_commissioner on public.bowlmania_paid for select to authenticated using (public.is_commissioner());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bowlmania_picks' and policyname = 'bowlmania_picks_hidden_until_kickoff') then
    create policy bowlmania_picks_hidden_until_kickoff on public.bowlmania_picks for select to anon, authenticated
      using (public.owns_team(team_id) or public.bowlmania_locked(game_id));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Player RPCs
-- ---------------------------------------------------------------------------

-- Join. p_ack = the member ticked "I'll pay Charlie the $30 buy-in".
create or replace function public.bowlmania_join(p_ack boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s integer := public.bowlmania_season();
  t bigint := public.bowlmania_my_team();
begin
  if auth.uid() is null then raise exception 'bowlmania: sign in first' using errcode = 'P0001'; end if;
  if t is null then raise exception 'bowlmania: league members only' using errcode = 'P0001'; end if;
  if not coalesce(p_ack, false) then
    raise exception 'bowlmania: agree to the $30 buy-in first' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bowlmania_results r where r.season = s) then
    raise exception 'bowlmania: it''s over for this season' using errcode = 'P0001';
  end if;
  insert into public.bowlmania_entries (season, team_id) values (s, t) on conflict do nothing;
  insert into public.bowlmania_paid (season, team_id) values (s, t) on conflict do nothing;
  return jsonb_build_object('ok', true, 'season', s, 'team_id', t);
end $$;

-- Pick (or change) one game. Refused after its kickoff.
create or replace function public.bowlmania_pick(p_game_id bigint, p_pick text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s integer := public.bowlmania_season();
  t bigint := public.bowlmania_my_team();
  g record;
begin
  if t is null or not exists (select 1 from public.bowlmania_entries e where e.season = s and e.team_id = t) then
    raise exception 'bowlmania: join Bowl Mania first' using errcode = 'P0001';
  end if;
  select * into g from public.bowlmania_games_state(s) x where x.game_id = p_game_id;
  if not found or g.kind <> 'bowl' then raise exception 'bowlmania: not a Bowl Mania game' using errcode = 'P0001'; end if;
  if g.locked then raise exception 'bowlmania: this game is locked' using errcode = 'P0001'; end if;
  if not g.pickable then raise exception 'bowlmania: matchup not set yet' using errcode = 'P0001'; end if;
  if p_pick is distinct from g.away and p_pick is distinct from g.home then
    raise exception 'bowlmania: pick one of the two teams' using errcode = 'P0001';
  end if;
  insert into public.bowlmania_picks (season, team_id, game_id, pick, updated_at)
  values (s, t, p_game_id, p_pick, now())
  on conflict (team_id, game_id) do update set pick = excluded.pick, updated_at = now();
  return jsonb_build_object('ok', true, 'game_id', p_game_id, 'pick', p_pick);
end $$;

-- ---------------------------------------------------------------------------
-- Commissioner RPCs
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_set_paid(p_team_id bigint, p_paid boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s integer := public.bowlmania_season();
begin
  if not public.is_commissioner() then raise exception 'bowlmania: commissioner only' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.bowlmania_entries e where e.season = s and e.team_id = p_team_id) then
    raise exception 'bowlmania: not an entrant' using errcode = 'P0001';
  end if;
  insert into public.bowlmania_paid (season, team_id, paid, updated_at) values (s, p_team_id, coalesce(p_paid, false), now())
  on conflict (season, team_id) do update set paid = excluded.paid, updated_at = now();
  return jsonb_build_object('ok', true, 'team_id', p_team_id, 'paid', coalesce(p_paid, false));
end $$;

create or replace function public.bowlmania_set_void(p_game_id bigint, p_void boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_commissioner() then raise exception 'bowlmania: commissioner only' using errcode = 'P0001'; end if;
  if exists (select 1 from public.bowlmania_results r join public.bowlmania_games b on b.season = r.season
              where b.game_id = p_game_id) then
    raise exception 'bowlmania: already final' using errcode = 'P0001';
  end if;
  update public.bowlmania_games set void = coalesce(p_void, false), updated_at = now() where game_id = p_game_id;
  return jsonb_build_object('ok', found, 'game_id', p_game_id, 'void', coalesce(p_void, false));
end $$;

-- ---------------------------------------------------------------------------
-- End of season: tiebreak snapshot + coin flip, once. Internal (pg_cron).
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_coin(p_seed text, p_team_id bigint)
returns text language sql immutable as $$
  select encode(sha256(convert_to(p_seed || ':' || p_team_id::text, 'UTF8')), 'hex');
$$;

create or replace function public.bowlmania_finalize(p_season integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s integer := coalesce(p_season, public.bowlmania_season());
  last record;
  v_seed text;
begin
  if exists (select 1 from public.bowlmania_results r where r.season = s) then
    return (select jsonb_build_object('season', r.season, 'seed', r.seed, 'finalized_at', r.finalized_at, 'already', true)
              from public.bowlmania_results r where r.season = s);
  end if;
  if not exists (select 1 from public.bowlmania_games_state(s) x where x.kind = 'bowl' and not x.void) then return null; end if;
  if exists (select 1 from public.bowlmania_games_state(s) x where x.kind = 'bowl' and not x.void and not x.is_final) then return null; end if;
  select x.game_id, x.away_pts, x.home_pts into last
    from public.bowlmania_games_state(s) x where x.kind = 'bowl' and not x.void order by x.kickoff desc, x.game_id desc limit 1;
  v_seed := 'bowlmania:' || s || ':' || last.game_id || ':' || last.away_pts::bigint || '-' || last.home_pts::bigint;
  -- Lock the row first so two runs can't both snapshot.
  insert into public.bowlmania_results (season, seed) values (s, v_seed) on conflict do nothing;
  if not found then return jsonb_build_object('season', s, 'already', true); end if;
  update public.bowlmania_entries e
     set final_balance = coalesce((select w.balance from public.teams t join public.casino_wallets w on w.user_id = t.user_id
                                    where t.team_id = e.team_id), 0),
         coin = public.bowlmania_coin(v_seed, e.team_id)
   where e.season = s;
  return jsonb_build_object('season', s, 'seed', v_seed, 'finalized', true);
end $$;

-- ---------------------------------------------------------------------------
-- The board: games, entrants, standings, picks (revealed ones only), me.
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_board(p_season integer default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with s as (select coalesce(p_season, public.bowlmania_season()) as season),
  res as (select r.* from public.bowlmania_results r, s where r.season = s.season),
  allg as (select x.* from s, public.bowlmania_games_state(s.season) x),
  gs as (select * from allg where kind = 'bowl'),
  me as (select public.bowlmania_my_team() as team_id, public.is_commissioner() as commish),
  ent as (
    select e.*, t.team_name, t.user_id
      from public.bowlmania_entries e join public.teams t on t.team_id = e.team_id, s
     where e.season = s.season),
  pk as (
    select p.team_id, p.game_id, p.pick, g.locked, g.is_final, g.winner, g.void
      from public.bowlmania_picks p join gs g on g.game_id = p.game_id
      join ent on ent.team_id = p.team_id),
  tally as (
    select ent.team_id,
           count(*) filter (where p.is_final and not p.void and p.pick = p.winner) as wins,
           count(p.*) filter (where not p.void) as picked
      from ent left join pk p on p.team_id = ent.team_id
     group by ent.team_id),
  totals as (
    select count(*) filter (where not void) as games,
           count(*) filter (where not void and is_final) as done,
           count(*) filter (where not void and not is_final) as remaining
      from gs),
  rows as (
    select ent.team_id, ent.team_name, ent.joined_at, ent.coin,
           coalesce(ta.wins, 0) as wins, coalesce(ta.picked, 0) as picked,
           tot.done - coalesce(ta.wins, 0) as losses,
           coalesce(ta.wins, 0) + (select count(*) from gs g
                                    where not g.void and not g.is_final
                                      and (not g.locked or exists (select 1 from pk where pk.team_id = ent.team_id and pk.game_id = g.game_id))) as max_wins,
           case when exists (select 1 from res) then coalesce(ent.final_balance, 0)
                else coalesce((select w.balance from public.casino_wallets w where w.user_id = ent.user_id), 0) end as balance
      from ent left join tally ta on ta.team_id = ent.team_id, totals tot),
  ranked as (
    select r.*,
           rank() over (order by r.wins desc, r.balance desc) as rank_pre,
           row_number() over (order by r.wins desc, r.balance desc, r.coin asc nulls last, r.team_id) as rank_final
      from rows r)
  select jsonb_build_object(
    'season', (select season from s),
    'now_ct', (now() at time zone 'America/Chicago'),
    'final', (select to_jsonb(res) from res),
    'totals', (select to_jsonb(totals) from totals),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kind', g.kind, 'kickoff', g.kickoff,
        'away', g.away, 'home', g.home, 'away_pts', g.away_pts, 'home_pts', g.home_pts,
        'status', g.status, 'final', g.is_final, 'winner', g.winner, 'locked', g.locked,
        'pickable', g.pickable, 'void', g.void) order by g.kickoff nulls last, g.game_id) from gs g), '[]'::jsonb),
    -- "Meanwhile in the Playoff": CFP games, shown for fun, never picked or graded.
    'playoff', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kickoff', g.kickoff, 'away', g.away, 'home', g.home,
        'away_pts', g.away_pts, 'home_pts', g.home_pts, 'status', g.status, 'final', g.is_final,
        'winner', g.winner) order by g.kickoff nulls last, g.game_id) from allg g where g.kind = 'cfp'), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'team_id', r.team_id, 'name', r.team_name, 'wins', r.wins, 'losses', r.losses, 'picked', r.picked,
        'max_wins', r.max_wins, 'balance', r.balance,
        'rank', case when exists (select 1 from res) then r.rank_final else r.rank_pre end,
        'coin', r.coin,
        'is_me', r.team_id = (select team_id from me),
        'paid', case when (select commish from me) then
                  coalesce((select p.paid from public.bowlmania_paid p, s where p.season = s.season and p.team_id = r.team_id), false) end,
        'picks', coalesce((select jsonb_object_agg(pk.game_id::text, pk.pick) from pk
                            where pk.team_id = r.team_id and (pk.locked or r.team_id = (select team_id from me))), '{}'::jsonb)
      ) order by case when exists (select 1 from res) then r.rank_final else r.rank_pre end, r.team_name) from ranked r), '[]'::jsonb),
    'me', jsonb_build_object(
        'signed_in', auth.uid() is not null,
        'team_id', (select team_id from me),
        'standing', public.casino_standing(auth.uid()),
        'entered', exists (select 1 from ent where ent.team_id = (select team_id from me)),
        'commissioner', (select commish from me))
  );
$$;

-- Small status call for the nav nudge ("You're out of the playoffs ...").
create or replace function public.bowlmania_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'standing', public.casino_standing(auth.uid()),
    'entered', exists (select 1 from public.bowlmania_entries e
                        where e.season = public.bowlmania_season() and e.team_id = public.bowlmania_my_team()),
    'open', not exists (select 1 from public.bowlmania_results r where r.season = public.bowlmania_season())
            and exists (select 1 from public.bowlmania_games b where b.season = public.bowlmania_season() and b.kind = 'bowl'));
$$;

-- ---------------------------------------------------------------------------
-- Grants. Default privileges hand EXECUTE to the API roles: take it back from
-- the internals.
-- ---------------------------------------------------------------------------
revoke execute on function public.bowlmania_finalize(integer) from public, anon, authenticated;
revoke execute on function public.bowlmania_games_state(integer) from public, anon, authenticated;
revoke execute on function public.bowlmania_kickoff(bigint) from public, anon, authenticated;
revoke execute on function public.bowlmania_my_team() from public, anon, authenticated;
revoke execute on function public.bowlmania_season() from public, anon, authenticated;
revoke execute on function public.bowlmania_coin(text, bigint) from public, anon, authenticated;
-- bowlmania_locked is called by the picks read policy, so the API roles keep it.
grant execute on function public.bowlmania_locked(bigint) to anon, authenticated;
grant execute on function public.bowlmania_join(boolean) to authenticated;
grant execute on function public.bowlmania_pick(bigint, text) to authenticated;
grant execute on function public.bowlmania_set_paid(bigint, boolean) to authenticated;
grant execute on function public.bowlmania_set_void(bigint, boolean) to authenticated;
grant execute on function public.bowlmania_board(integer) to anon, authenticated;
grant execute on function public.bowlmania_status() to anon, authenticated;
-- Signed-in only: PUBLIC holds EXECUTE by default, and anon inherits it.
revoke execute on function public.bowlmania_join(boolean) from public, anon;
revoke execute on function public.bowlmania_pick(bigint, text) from public, anon;
revoke execute on function public.bowlmania_set_paid(bigint, boolean) from public, anon;
revoke execute on function public.bowlmania_set_void(bigint, boolean) from public, anon;

-- Finalize every minute once the season's games are all final (no-op until then,
-- and a no-op forever after it has run once). Only where pg_cron exists.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bowlmania-finalize', '* * * * *', 'select public.bowlmania_finalize()');
  end if;
end $$;
