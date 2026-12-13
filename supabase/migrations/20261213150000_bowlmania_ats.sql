-- Picky's Bowl Mania goes against the spread, and its lock/reveal is the main pool's.
--
-- Charlie (commissioner), 2026-12-13:
--   * "Bowl Mania picks are against the SPREAD. Each bowl's spread LOCKS at 12:00 PM
--     America/Chicago the day BEFORE that game ... after lock the line never changes even
--     if the market moves. Before the lock, show the current line labeled as not final."
--   * "Bowl Mania uses the same pick lock/reveal logic as the main pick'em. Each game's
--     picks lock at that game's kickoff, and at kickoff everyone's picks for that game are
--     revealed to all. Reuse it, don't diverge."
--   * "The $30 buy-in goes to Clam ... REMOVE the paid/unpaid toggle entirely. No payment
--     tracking on the site at all. Leave any existing paid column in place unused."
--
-- WHAT IS REUSED FROM THE MAIN POOL (nothing new invented):
--   * Spread source: all_games.line, the home team's number, written by sync_espn_lines()
--     (ESPN scoreboard, re-signed for OUR home team since 20261202190000). Same column the
--     pool cards read.
--   * Line-lock convention from 20260822010000: before the deadline the line tracks ESPN;
--     at the deadline it freezes; a game with NO line at the deadline takes the first line
--     published afterwards, then freezes. A started game is never touched. Only the
--     deadline differs: Bowl Mania bowls (not pool games) freeze at noon CT the day before
--     kickoff instead of Tuesday 11:00 of the week.
--   * Half-point rule (half_point_line(), 20260825140000), attached to the frozen copy too,
--     so every Bowl Mania line ends in .5 and a push can't happen, exactly as in the pool.
--   * Cover formula from set_winner_on_final(): home covers iff HomePts + line > AwayPts,
--     otherwise the away team (the pool's push branch; unreachable on a .5 line).
--   * Pick lock: picks_open_for_game() (20261201120000). Reveal: picks_revealed_for_game()
--     (20261205020000). Bowls are postseason (week > 15), so both are "this game's own
--     kickoff". The only deliberate difference: the commissioner is NOT exempt here,
--     because he plays Bowl Mania too (nobody sees anyone's pick before kickoff).
--
-- THE FROZEN LINE: bowlmania_games.line, copied from all_games.line by
-- bowlmania_lock_lines() once noon-day-before has passed (run every minute from the
-- existing bowlmania-finalize cron job, no new polling). A trigger refuses any later
-- change. No line by kickoff = a pick'em (0, which the half-point rule turns into a
-- straight-up game). Picks can be made any time until kickoff; every pick is graded
-- against the frozen line, whenever it was made.
--
-- Additive: add column if not exists, create or replace, alter policy, a new pg_cron job.
-- No DROP / DELETE / TRUNCATE. bowlmania_games_state() and bowlmania_paid stay in place,
-- unused. Tests: tools/bowlmania/run.sh.

-- ---------------------------------------------------------------------------
-- The frozen line
-- ---------------------------------------------------------------------------

alter table public.bowlmania_games add column if not exists line numeric;
alter table public.bowlmania_games add column if not exists line_locked_at timestamptz;

comment on column public.bowlmania_games.line is
  'Bowl Mania''s frozen spread, home team''s number (all_games.line convention). Copied once at noon CT the day before kickoff by bowlmania_lock_lines(); never changes after (bowlmania_games_line_frozen).';

-- Noon Central the day before kickoff.
create or replace function public.bowlmania_line_lock_at(p_kickoff timestamp)
returns timestamp language sql immutable as $$
  select (p_kickoff::date - 1)::timestamp + time '12:00';
$$;

create or replace function public.bowlmania_line_frozen()
returns trigger language plpgsql as $$
begin
  if old.line is not null and new.line is distinct from old.line then
    raise exception 'bowlmania: the line for game % locked at % and can''t change', old.game_id, old.line
      using errcode = 'P0001';
  end if;
  if old.line is not null then new.line_locked_at := old.line_locked_at; end if;
  return new;
end $$;

-- Triggers on one event fire in name order: the half-point rounding first, then the freeze.
create or replace trigger bowlmania_games_half_point_line
  before insert or update of line on public.bowlmania_games
  for each row execute function public.half_point_line();
create or replace trigger bowlmania_games_line_frozen
  before update on public.bowlmania_games
  for each row execute function public.bowlmania_line_frozen();

-- Copy all_games.line into the frozen column for every bowl past its line lock.
create or replace function public.bowlmania_lock_lines()
returns integer language plpgsql security definer set search_path = public as $$
declare
  now_ct timestamp := (now() at time zone 'America/Chicago');
  n integer;
begin
  update public.bowlmania_games b
     set line = coalesce(a.line, 0), line_locked_at = now()
    from public.all_games a
   where a."GameId" = b.game_id
     and b.kind = 'bowl'
     and b.line is null
     and a."Start (CT)" is not null
     and now_ct >= public.bowlmania_line_lock_at((a."Start (CT)")::timestamp)
     -- No line yet: wait for the first one, up to kickoff; then it's a pick'em.
     and (a.line is not null or (a."Start (CT)")::timestamp <= now_ct);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- The line sync: same function, Bowl Mania bowls freeze at noon the day before.
-- Body is production's 20261202190000 version; only the "still open" test changed.
-- ---------------------------------------------------------------------------

create or replace function public.sync_espn_lines(
  p_days_back int default 1,
  p_days_ahead int default 13
)
returns table(checked int, updated int)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  d date;
  body jsonb;
  ev jsonb;
  odd jsonb;
  gid bigint;
  sp numeric;
  espn_home jsonb;
  espn_away jsonb;
  ours record;
  home_id int;
  now_ct timestamp := (now() at time zone 'America/Chicago');
  n_checked int := 0;
  n_updated int := 0;
begin
  for d in
    select generate_series(current_date - p_days_back, current_date + p_days_ahead, interval '1 day')::date
  loop
    begin
      select content::jsonb into body
        from extensions.http_get(
          'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard'
          || '?limit=400&groups=80&dates=' || to_char(d, 'YYYYMMDD'));
    exception when others then
      continue;
    end;

    if body is null then continue; end if;

    for ev in select * from jsonb_array_elements(coalesce(body->'events', '[]'::jsonb))
    loop
      begin
        gid := (ev->>'id')::bigint;
      exception when others then continue;
      end;

      odd := ev #> '{competitions,0,odds,0}';
      if odd is null or odd->>'spread' is null then continue; end if;

      begin
        sp := (odd->>'spread')::numeric;
      exception when others then continue;
      end;

      n_checked := n_checked + 1;

      -- ESPN's spread is ESPN's home team's number. Re-sign it for ours.
      select c into espn_home from jsonb_array_elements(ev #> '{competitions,0,competitors}') c
       where c->>'homeAway' = 'home' limit 1;
      select c into espn_away from jsonb_array_elements(ev #> '{competitions,0,competitors}') c
       where c->>'homeAway' = 'away' limit 1;
      select "Home", "Away" into ours from public.all_games where "GameId" = gid;

      home_id := null;
      if found then
        if public.espn_team_is(ours."Home", espn_away->'team')
           and public.espn_team_is(ours."Away", espn_home->'team') then
          sp := -sp;                                   -- ESPN has the sides the other way round
          home_id := (espn_away #>> '{team,id}')::int;
        elsif public.espn_team_is(ours."Home", espn_home->'team') then
          home_id := (espn_home #>> '{team,id}')::int;
        end if;
      end if;

      if home_id is not null then
        update public.all_games
           set home_espn_id = home_id
         where "GameId" = gid
           and home_espn_id is distinct from home_id;
      end if;

      update public.all_games g
         set line = sp
       where g."GameId" = gid
         and g.line is distinct from sp
         and g."Start (CT)" is not null
         -- Never touch a game that has started: a line published mid-game is a
         -- live line, not the number the picks were made against.
         and (g."Start (CT)")::timestamp > now_ct
         and (
              -- No line yet: take the first one ESPN gives us, whenever it lands.
              g.line is null
              -- Otherwise only while the line is still open: Tuesday 11:00 of the
              -- week for pool games, noon the day before for a Bowl Mania bowl
              -- that isn't in the pool (20261213150000).
              or now_ct < case
                   when not coalesce(g.picked, false) and not coalesce(g.tiebreaker, false)
                        and exists (select 1 from public.bowlmania_games b
                                     where b.game_id = g."GameId" and b.kind = 'bowl')
                     then public.bowlmania_line_lock_at((g."Start (CT)")::timestamp)
                   else public.line_lock_at((g."Start (CT)")::timestamp)
                 end
         );

      if found then n_updated := n_updated + 1; end if;
    end loop;
  end loop;

  return query select n_checked, n_updated;
end;
$$;

revoke all on function public.sync_espn_lines(int, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Lock / reveal: the main pool's functions.
-- ---------------------------------------------------------------------------

-- Kept by name (older callers); now exactly "picks are closed" in the pool's sense.
create or replace function public.bowlmania_locked(p_game_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select not coalesce(public.picks_open_for_game(p_game_id), false);
$$;

alter policy bowlmania_picks_hidden_until_kickoff on public.bowlmania_picks
  using (public.owns_team(team_id) or coalesce(public.picks_revealed_for_game(game_id), false));

-- ---------------------------------------------------------------------------
-- Every game of a season, graded against the spread.
-- (Replaces bowlmania_games_state, whose columns can't change without a DROP.)
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_slate(p_season integer)
returns table (game_id bigint, bowl text, kind text, kickoff timestamp, away text, home text,
               away_pts numeric, home_pts numeric, status text,
               line numeric,            -- frozen line once locked, else the current all_games.line
               line_locked boolean,     -- true once the frozen line is stored
               line_lock_at timestamp,  -- noon CT the day before
               is_final boolean,        -- final AND gradable (bowls: frozen line stored)
               winner text,             -- bowls: the side that covered the frozen line; CFP: straight up
               locked boolean,          -- picks closed (picks_open_for_game)
               revealed boolean,        -- picks visible to all (picks_revealed_for_game)
               started boolean,         -- kickoff has passed (best known kickoff)
               pickable boolean, void boolean)
language sql stable security definer set search_path = public as $$
  with g as (
    select b.game_id, b.bowl, b.kind, b.void, b.line as frozen,
           coalesce(a."Start (CT)"::timestamp, b.start_ct) as kickoff,
           nullif(nullif(coalesce(a."Away", b.away), ''), 'TBD') as away,
           nullif(nullif(coalesce(a."Home", b.home), ''), 'TBD') as home,
           a."AwayPts"::numeric as away_pts, a."HomePts"::numeric as home_pts,
           a."Status" as status, a.line as current_line,
           not coalesce(public.picks_open_for_game(b.game_id), false) as locked,
           coalesce(public.picks_revealed_for_game(b.game_id), false) as revealed
      from public.bowlmania_games b
      left join public.all_games a on a."GameId" = b.game_id
     where b.season = p_season),
  s as (
    select g.*, (g.status = 'final' and g.away_pts is not null and g.home_pts is not null) as scored
      from g)
  select s.game_id, s.bowl, s.kind, s.kickoff, s.away, s.home, s.away_pts, s.home_pts, s.status,
         coalesce(s.frozen, s.current_line) as line,
         s.frozen is not null as line_locked,
         case when s.kickoff is not null then public.bowlmania_line_lock_at(s.kickoff) end as line_lock_at,
         s.scored and (s.kind = 'cfp' or s.frozen is not null) as is_final,
         case when not s.scored then null
              when s.kind = 'cfp' then case when s.away_pts > s.home_pts then s.away
                                            when s.home_pts > s.away_pts then s.home end
              when s.frozen is null then null
              -- set_winner_on_final(): home covers iff HomePts + line > AwayPts, else away.
              when s.home_pts + s.frozen > s.away_pts then s.home
              else s.away end as winner,
         s.locked, s.revealed,
         coalesce(s.kickoff <= (now() at time zone 'America/Chicago'), false) as started,
         (s.kind = 'bowl' and not s.void and s.away is not null and s.home is not null and not s.locked) as pickable,
         s.void
    from s;
$$;

-- ---------------------------------------------------------------------------
-- Player RPCs
-- ---------------------------------------------------------------------------

-- Join. p_ack = the member ticked "I've paid Clam the $30 buy-in". Nothing about payment
-- is stored (Charlie, 2026-12-13: no payment tracking on the site).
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
  return jsonb_build_object('ok', true, 'season', s, 'team_id', t);
end $$;

-- Pick (or change) one game, against the spread. Refused once the pool's own lock says so
-- (kickoff). The line can still move until noon the day before; the pick is graded against
-- the frozen line whenever it was made.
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
  select * into g from public.bowlmania_slate(s) x where x.game_id = p_game_id;
  if not found or g.kind <> 'bowl' then raise exception 'bowlmania: not a Bowl Mania game' using errcode = 'P0001'; end if;
  if g.void then raise exception 'bowlmania: this game is off' using errcode = 'P0001'; end if;
  if g.away is null or g.home is null then raise exception 'bowlmania: matchup not set yet' using errcode = 'P0001'; end if;
  if g.locked then raise exception 'bowlmania: this game is locked' using errcode = 'P0001'; end if;
  if p_pick is distinct from g.away and p_pick is distinct from g.home then
    raise exception 'bowlmania: pick one of the two teams' using errcode = 'P0001';
  end if;
  insert into public.bowlmania_picks (season, team_id, game_id, pick, updated_at)
  values (s, t, p_game_id, p_pick, now())
  on conflict (team_id, game_id) do update set pick = excluded.pick, updated_at = now();
  return jsonb_build_object('ok', true, 'game_id', p_game_id, 'pick', p_pick,
                            'line', g.line, 'line_locked', g.line_locked);
end $$;

-- No payment tracking on the site any more: the toggle's RPC is closed to the API.
revoke execute on function public.bowlmania_set_paid(bigint, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- End of season (pg_cron every minute): lock lines first, then the old finalize.
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_finalize(p_season integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s integer := coalesce(p_season, public.bowlmania_season());
  last record;
  v_seed text;
begin
  perform public.bowlmania_lock_lines();
  if exists (select 1 from public.bowlmania_results r where r.season = s) then
    return (select jsonb_build_object('season', r.season, 'seed', r.seed, 'finalized_at', r.finalized_at, 'already', true)
              from public.bowlmania_results r where r.season = s);
  end if;
  if not exists (select 1 from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void) then return null; end if;
  if exists (select 1 from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void and not x.is_final) then return null; end if;
  select x.game_id, x.away_pts, x.home_pts into last
    from public.bowlmania_slate(s) x where x.kind = 'bowl' and not x.void order by x.kickoff desc, x.game_id desc limit 1;
  v_seed := 'bowlmania:' || s || ':' || last.game_id || ':' || last.away_pts::bigint || '-' || last.home_pts::bigint;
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
-- The board
-- ---------------------------------------------------------------------------

create or replace function public.bowlmania_board(p_season integer default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with s as (select coalesce(p_season, public.bowlmania_season()) as season),
  res as (select r.* from public.bowlmania_results r, s where r.season = s.season),
  allg as (select x.* from s, public.bowlmania_slate(s.season) x),
  gs as (select * from allg where kind = 'bowl'),
  me as (select public.bowlmania_my_team() as team_id, public.is_commissioner() as commish),
  ent as (
    select e.*, t.team_name, t.user_id
      from public.bowlmania_entries e join public.teams t on t.team_id = e.team_id, s
     where e.season = s.season),
  pk as (
    select p.team_id, p.game_id, p.pick, g.revealed, g.is_final, g.winner, g.void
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
           -- Max possible: covers so far + every ungraded game still winnable: one you
           -- picked, or one that hasn't kicked off (you can still pick it).
           coalesce(ta.wins, 0) + (select count(*) from gs g
                                    where not g.void and not g.is_final
                                      and (not g.started or exists (select 1 from pk where pk.team_id = ent.team_id and pk.game_id = g.game_id))) as max_wins,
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
    'ats', true,
    'final', (select to_jsonb(res) from res),
    'totals', (select to_jsonb(totals) from totals),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
        'game_id', g.game_id, 'bowl', g.bowl, 'kind', g.kind, 'kickoff', g.kickoff,
        'away', g.away, 'home', g.home, 'away_pts', g.away_pts, 'home_pts', g.home_pts,
        'status', g.status, 'final', g.is_final, 'winner', g.winner, 'locked', g.locked,
        'revealed', g.revealed, 'started', g.started,
        'line', g.line, 'line_locked', g.line_locked, 'line_lock_at', g.line_lock_at,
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
        'picks', coalesce((select jsonb_object_agg(pk.game_id::text, pk.pick) from pk
                            where pk.team_id = r.team_id and (pk.revealed or r.team_id = (select team_id from me))), '{}'::jsonb)
      ) order by case when exists (select 1 from res) then r.rank_final else r.rank_pre end, r.team_name) from ranked r), '[]'::jsonb),
    'me', jsonb_build_object(
        'signed_in', auth.uid() is not null,
        'team_id', (select team_id from me),
        'standing', public.casino_standing(auth.uid()),
        'entered', exists (select 1 from ent where ent.team_id = (select team_id from me)),
        'commissioner', (select commish from me))
  );
$$;

-- ---------------------------------------------------------------------------
-- Grants: internals closed to the API roles.
-- ---------------------------------------------------------------------------
revoke execute on function public.bowlmania_slate(integer) from public, anon, authenticated;
revoke execute on function public.bowlmania_lock_lines() from public, anon, authenticated;
revoke execute on function public.bowlmania_line_frozen() from public, anon, authenticated;
revoke execute on function public.bowlmania_finalize(integer) from public, anon, authenticated;
grant execute on function public.bowlmania_locked(bigint) to anon, authenticated;
grant execute on function public.bowlmania_join(boolean) to authenticated;
grant execute on function public.bowlmania_pick(bigint, text) to authenticated;
grant execute on function public.bowlmania_board(integer) to anon, authenticated;
revoke execute on function public.bowlmania_join(boolean) from public, anon;
revoke execute on function public.bowlmania_pick(bigint, text) from public, anon;

-- A line sync just before the noon lock, so the frozen number is the late-morning market
-- rather than the 6:25 AM run. Today and the next two days only (3 ESPN fetches, once a
-- day). 17:50 UTC = 11:50 CST; bowl season is all CST.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bowlmania-lines-noon', '50 17 * * *', 'select public.sync_espn_lines(0, 2)');
  end if;
end $$;
